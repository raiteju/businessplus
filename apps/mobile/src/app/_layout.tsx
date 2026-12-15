import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { CityProvider } from '@/context/city';
import { SessionProvider, useSession } from '@/context/session';

// Keep the BusinessPlus splash screen up until we know whether the user is signed in.
void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <SessionProvider>
      <CityProvider>
        <SplashGate />
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerShown: false }} />
      </CityProvider>
    </SessionProvider>
  );
}

function SplashGate() {
  const { state } = useSession();
  useEffect(() => {
    if (state.status !== 'loading') void SplashScreen.hideAsync();
  }, [state.status]);
  return null;
}
