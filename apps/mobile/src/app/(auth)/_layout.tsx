import { Redirect, Stack } from 'expo-router';

import { useSession } from '@/context/session';

/** Screens for signed-out users. Signed-in users are sent to the app. */
export default function AuthLayout() {
  const { state } = useSession();
  if (state.status === 'loading') return null;
  if (state.status === 'signedIn') return <Redirect href="/" />;
  return <Stack screenOptions={{ headerShown: false }} />;
}
