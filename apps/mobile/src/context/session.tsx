import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { AuthResult, LoginInput, PublicUser, RegisterInput } from '@businessplus/shared-types';

import { ApiError, onSessionExpired, refreshSession } from '@/lib/api';
import * as authApi from '@/lib/auth';
import { clearTokens, saveTokens } from '@/lib/tokens';

export type SessionState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; user: PublicUser }
  /** A saved session exists but the server could not be reached at launch. */
  | { status: 'offline' };

type SessionContextValue = {
  state: SessionState;
  user: PublicUser | null;
  signIn: (input: LoginInput) => Promise<void>;
  signUp: (input: RegisterInput) => Promise<void>;
  signOut: () => Promise<void>;
  /** Replaces the signed-in user's details after a profile change (e.g. a new photo). */
  updateUser: (user: PublicUser) => void;
  /** Tries to restore the saved session again (used by the offline screen). */
  retry: () => void;
  /**
   * True while a signed-out visitor browses services without an account
   * (Welcome → "Browse services without an account"), like visitors on the
   * website. Cleared by signing in, signing up or signing out.
   */
  guest: boolean;
  browseAsGuest: () => void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'loading' });
  const [guest, setGuest] = useState(false);

  const restore = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const result = await refreshSession();
      setState(result ? { status: 'signedIn', user: result.user } : { status: 'signedOut' });
    } catch (err) {
      setState(err instanceof ApiError && err.isConnectionProblem ? { status: 'offline' } : { status: 'signedOut' });
    }
  }, []);

  useEffect(() => {
    void restore();
  }, [restore]);

  // A request found the session no longer valid (e.g. password changed on the website).
  useEffect(
    () =>
      onSessionExpired(() => {
        void clearTokens();
        setGuest(false);
        setState({ status: 'signedOut' });
      }),
    [],
  );

  const applyResult = useCallback(async (result: AuthResult) => {
    await saveTokens(result.tokens);
    setGuest(false);
    setState({ status: 'signedIn', user: result.user });
  }, []);

  const signIn = useCallback(
    async (input: LoginInput) => {
      await applyResult(await authApi.login(input));
    },
    [applyResult],
  );

  const signUp = useCallback(
    async (input: RegisterInput) => {
      await applyResult(await authApi.register(input));
    },
    [applyResult],
  );

  const signOut = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Signing out on the phone must work even if the server is unreachable.
    }
    await clearTokens();
    setGuest(false);
    setState({ status: 'signedOut' });
  }, []);

  const updateUser = useCallback((user: PublicUser) => {
    setState((current) => (current.status === 'signedIn' ? { status: 'signedIn', user } : current));
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      state,
      user: state.status === 'signedIn' ? state.user : null,
      signIn,
      signUp,
      signOut,
      updateUser,
      retry: () => void restore(),
      guest: guest && state.status === 'signedOut',
      browseAsGuest: () => setGuest(true),
    }),
    [state, guest, signIn, signUp, signOut, updateUser, restore],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}
