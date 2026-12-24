import React from 'react';
import { View, ActivityIndicator, Text } from 'react-native';
import { Redirect } from 'expo-router';
import { useAuth } from '../src/lib/authContext';
import { colors } from '../src/theme';
import BrandName from '../src/components/BrandName';
import OfflineRetryScreen from '../src/components/OfflineRetryScreen';
import { homeRouteForRole } from '../src/lib/roleRouting';

// Entry route — redirects to the role-appropriate home tab.
export default function Index() {
  const { status, user, checkAuth } = useAuth();

  if (status === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.cream }}>
        <BrandName style={{ fontSize: 21, fontWeight: 'bold', color: colors.brand, marginBottom: 12 }} />
        <ActivityIndicator size="large" color={colors.brand} />
      </View>
    );
  }

  // D3: server unreachable after bounded retries. Not a logout, so no /login.
  if (status === 'offline') {
    return <OfflineRetryScreen onRetry={checkAuth} />;
  }

  if (status === 'unauthenticated') {
    return <Redirect href="/login" />;
  }

  // Role-based home screen (roleRouting.ts, tested): all 4 roles → Overview.
  return <Redirect href={homeRouteForRole(user?.role) as any} />;
}
