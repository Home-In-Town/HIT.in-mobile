// Push notification setup: permission, Android channel, FCM token, and telling the server.
//
// Everything here is best-effort. A phone without Google Play services, a denied permission, or a
// build without google-services.json must never break login or the dashboard, so each step
// swallows its own failure and reports false instead of throwing.
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { pushApi } from './api';

/** Must match `default_notification_channel_id` in AndroidManifest.xml and the server payload. */
export const MESSAGES_CHANNEL_ID = 'messages';

let registeredToken: string | null = null;

// Why registration did or did not work, shown in Settings. A failed registration used to be
// invisible (only a console warning in a release build), so "no notification" had no explanation.
let lastStatus = 'not started';
export function getPushStatus(): string {
  return lastStatus;
}

// While the app is open the chat already updates live over the socket, so a banner on top of it
// would just be a duplicate. Tapped/background notifications are unaffected by this handler.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

async function ensureChannel(): Promise<void> {
  await Notifications.setNotificationChannelAsync(MESSAGES_CHANNEL_ID, {
    name: 'Messages',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#3155E7',
  });
}

/** Asks for the Android 13+ permission once; true when notifications are allowed. */
async function ensurePermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  const asked = await Notifications.requestPermissionsAsync();
  return asked.granted;
}

async function sendToServer(token: string): Promise<void> {
  await pushApi.registerToken(token, Constants.expoConfig?.version);
  registeredToken = token;
}

/** Registers this phone for push. Returns true when the server now knows the token. */
export async function registerForPush(): Promise<boolean> {
  if (Platform.OS !== 'android') { lastStatus = 'not android'; return false; }
  try {
    await ensureChannel();
    if (!(await ensurePermission())) { lastStatus = 'notification permission is off'; return false; }
    // The raw FCM token, because the server sends through Firebase directly (not Expo's push service).
    const t = await Notifications.getDevicePushTokenAsync();
    const token = typeof t.data === 'string' ? t.data : '';
    if (!token) { lastStatus = 'Firebase returned no token'; return false; }
    await sendToServer(token);
    lastStatus = 'ok';
    return true;
  } catch (e) {
    // Typical: google-services.json missing from the build, or no Play services on the phone.
    lastStatus = String((e as any)?.message || e).slice(0, 160);
    console.warn('[push] registration skipped:', lastStatus);
    return false;
  }
}

/** FCM rotates tokens now and then; the new one must reach the server or pushes stop. */
export function watchTokenRefresh(): () => void {
  const sub = Notifications.addPushTokenListener((t) => {
    const token = typeof t.data === 'string' ? t.data : '';
    if (token) sendToServer(token).catch(() => {});
  });
  return () => sub.remove();
}

/**
 * Call before logging out, while the auth token is still valid: removes this phone from the
 * account so the next person signing in here does not receive the previous user's pushes.
 */
export async function unregisterCurrentPushToken(): Promise<void> {
  const token = registeredToken;
  if (!token) return;
  try {
    await pushApi.unregisterToken(token);
  } catch {
    /* the server also re-points a token to the next user who registers it */
  }
  registeredToken = null;
}
