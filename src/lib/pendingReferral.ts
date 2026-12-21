// Holds a referral code that arrived before the user reached the sign-up form:
// from an App Link (https://www.homeintown.in/join?ref=...) or, on a fresh Play
// Store install, from the Play Install Referrer. The sign-up form prefills it;
// a successful registration clears it.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as Application from 'expo-application';
import { extractReferralCode } from './referralCode';

const PENDING_KEY = 'hit_pending_referral_code';
const INSTALL_CHECKED_KEY = 'hit_install_referrer_checked';

export async function setPendingReferral(raw: string): Promise<string> {
  const code = extractReferralCode(raw);
  if (code) await AsyncStorage.setItem(PENDING_KEY, code).catch(() => {});
  return code;
}

export async function getPendingReferral(): Promise<string> {
  try { return extractReferralCode((await AsyncStorage.getItem(PENDING_KEY)) || ''); } catch { return ''; }
}

export async function clearPendingReferral(): Promise<void> {
  await AsyncStorage.removeItem(PENDING_KEY).catch(() => {});
}

/**
 * Android only, once per install: read the Play Install Referrer. When someone
 * installs from our /join page's Play Store button, the store passes
 * "ref=HIT-XXXXXX" through, so the code survives the install even though the
 * App Link could not open an app that was not installed yet. Never throws;
 * an organic install simply yields no code. An App Link code already stored
 * takes priority and is not overwritten.
 */
export async function captureInstallReferrerOnce(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    if (await AsyncStorage.getItem(INSTALL_CHECKED_KEY)) return;
    await AsyncStorage.setItem(INSTALL_CHECKED_KEY, '1');
    if (await getPendingReferral()) return;
    const referrer = await Application.getInstallReferrerAsync();
    await setPendingReferral(referrer || '');
  } catch {
    // The Install Referrer service can be missing (sideloaded build, no Play
    // Store): referral then only comes from a link or manual entry.
  }
}
