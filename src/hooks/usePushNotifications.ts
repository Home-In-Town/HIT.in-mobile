// Mounted once inside the signed-in dashboard: registers the phone for push and opens the right
// group when a notification is tapped (from the background, or the one that launched the app).
import { useEffect, useRef } from 'react';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { registerForPush, watchTokenRefresh } from '../lib/pushRegistration';
import { resolvePushTap } from '../lib/pushRoute';

export function usePushNotifications(enabled: boolean): void {
  const router = useRouter();
  // The launch notification is also returned by getLastNotificationResponseAsync on every later
  // call; remembering handled ids stops the same tap from re-opening the group.
  const handled = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;

    const open = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const id = response.notification.request.identifier;
      if (handled.current.has(id)) return;
      const target = resolvePushTap(response.notification.request.content.data);
      if (!target) return;
      handled.current.add(id);
      const nonce = String(Date.now());
      // crm.tsx reads these params. The nonce makes a second tap on the same target fire again.
      if (target.kind === 'room') {
        // openUniversal -> Lead Match tab, otherwise My Group with the room opened.
        router.navigate({
          pathname: '/(dashboard)/crm',
          params: { openRoom: target.roomId, openUniversal: target.isUniversal ? '1' : '0', openNonce: nonce },
        } as any);
      } else if (target.kind === 'tab') {
        router.navigate({ pathname: '/(dashboard)/crm', params: { openTab: target.tab, openNonce: nonce } } as any);
      } else {
        router.navigate(target.path as any);
      }
    };

    registerForPush().catch(() => {});
    const stopRefresh = watchTokenRefresh();
    const tapSub = Notifications.addNotificationResponseReceivedListener(open);
    Notifications.getLastNotificationResponseAsync()
      .then((r) => { if (!cancelled) open(r); })
      .catch(() => {});

    return () => {
      cancelled = true;
      stopRefresh();
      tapSub.remove();
    };
  }, [enabled, router]);
}
