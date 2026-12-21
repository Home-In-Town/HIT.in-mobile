import React, { useEffect, useState } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { View, Text, ScrollView } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { AuthProvider, useAuth } from '../src/lib/authContext';
import { ToastProvider } from '../src/components/Toast';
import {
  useFonts,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import { colors } from '../src/theme';
import { applyFontScaling } from '../src/lib/fontScale';

// Font sizes follow the phone's screen width (see src/lib/fontScale.ts).
applyFontScaling();

// Keep the splash visible until we're mounted, then hide it. If this throws
// (e.g. already hidden), ignore it — never let it block startup.
SplashScreen.preventAutoHideAsync().catch(() => {});

// expo-router automatically renders this when any render throws, instead of a
// blank white screen. Turns a silent crash into a readable message.
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.cream, padding: 24, justifyContent: 'center' }}>
      <Text style={{ fontSize: 17, fontWeight: 'bold', color: colors.brand, marginBottom: 8 }}>
        Something went wrong
      </Text>
      <ScrollView style={{ maxHeight: 300 }}>
        <Text style={{ fontSize: 12, color: colors.ink }}>{error?.message}</Text>
        {!!error?.stack && (
          <Text style={{ fontSize: 10, color: colors.muted2, marginTop: 12 }}>{error.stack}</Text>
        )}
      </ScrollView>
      <Text onPress={retry} style={{ marginTop: 20, fontSize: 14, fontWeight: 'bold', color: colors.brand }}>
        Tap to retry
      </Text>
    </View>
  );
}

function RootNavigator() {
  const { status } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);

  // Wait one render so the navigator is mounted before we navigate
  // (avoids the "navigate before mounting the Root Layout" error).
  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (!mounted || status === 'loading') return;

    const inLogin = segments[0] === 'login';
    const inDashboard = segments[0] === '(dashboard)';

    if (status === 'unauthenticated' && inDashboard) {
      // Logged out while inside the dashboard → back to login
      router.replace('/login');
    } else if (status === 'authenticated' && inLogin) {
      // Logged in while on login screen → into the dashboard, via '/' so
      // app/index.tsx does the role routing.
      router.replace('/');
    }
  }, [mounted, status, segments, router]);

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.cream } }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="login" />
      {/* Referral App Link landing (www.homeintown.in/join?ref=...). */}
      <Stack.Screen name="join" />
      {/* Dashboard is the app's permanent home — gesture swipe-back from here
          closes the app (nothing to go back to). gestureEnabled/fullScreen both
          disabled so Android gesture navigation does not trigger an app exit. */}
      <Stack.Screen name="(dashboard)" options={{ gestureEnabled: false, fullScreenGestureEnabled: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  const fontsReady = fontsLoaded || !!fontError;
  useEffect(() => {
    // Hide the splash only once Inter is loaded (previously on mount), so no
    // text flashes in the system font first. A font load error still hides it
    // so the app is never stuck on the splash; text then falls back to System.
    if (fontsReady) SplashScreen.hideAsync().catch(() => {});
  }, [fontsReady]);
  if (!fontsReady) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.cream }}>
      <SafeAreaProvider>
        <ToastProvider>
          <AuthProvider>
            <StatusBar style="dark" />
            <RootNavigator />
          </AuthProvider>
        </ToastProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
