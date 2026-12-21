// Opened by the Android App Link https://www.homeintown.in/join?ref=HIT-XXXXXX
// (the referral link from the Lead Course screen). Before this route existed the
// link always opened the website, so a referral shared to someone who already
// had the app never reached the app's sign-up form.
//
// Stores the code for the sign-up form, then hands off to '/', which routes by
// auth state. A signed-in user already has an account, so nothing is stored
// for them (it would otherwise prefill Register after a later logout).
import React, { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../src/lib/authContext';
import { setPendingReferral } from '../src/lib/pendingReferral';
import { colors } from '../src/theme';

export default function JoinRoute() {
  const router = useRouter();
  const { ref } = useLocalSearchParams<{ ref?: string }>();
  const { status } = useAuth();

  useEffect(() => {
    if (status === 'loading') return;
    let alive = true;
    (async () => {
      if (status !== 'authenticated' && typeof ref === 'string') await setPendingReferral(ref);
      if (alive) router.replace('/');
    })();
    return () => { alive = false; };
  }, [ref, status, router]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.cream }}>
      <ActivityIndicator color={colors.brand} />
    </View>
  );
}
