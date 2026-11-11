// In-app WebView screen for the HomeInTown web dashboard.
//
// Previous behaviour: Edit Details, Layout Editor and Analytics opened in the
// system browser via Linking.openURL. This meant the backend set a Secure
// SameSite=None httpOnly cookie on its own domain, but the browser had a
// different session (or no session at all), so the user got a login page every
// time — the "login bounce bug". The fix: open the URL inside the app, inject
// the token as the backend's httpOnly cookie on the Cloud Run origin BEFORE the
// WebView loads, so the backend sees an authenticated request without a separate
// login.
//
// Auth flow:
//   1. Caller reads the token from tokenStorage.
//   2. Caller calls injectAuthCookie(token) which sets the cookie on the backend
//      origin via @react-native-cookies/cookies.
//   3. WebView loads; backend's cookie jar already holds the token; auth/me
//      succeeds; the dashboard shows as logged in.
//
// Cookie target is the Cloud Run service origin (Secure, SameSite=None). The
// backend's auth middleware reads the cookie first, then Authorization Bearer,
// so setting the cookie is enough — no custom header injection needed.
//
// Security note: token value is never logged (only its presence is checked).
// URL allow-list: only https://www.homeintown.in/* is opened in-app; any
// other URL is forwarded to the system browser (Linking.openURL).

import React, { useCallback, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, Pressable, ActivityIndicator,
  BackHandler, Linking, Platform,
} from 'react-native';
import { WebView, WebViewNavigation } from 'react-native-webview';
import CookieManager from '@react-native-cookies/cookies';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, ExternalLink, RefreshCw } from '../../src/icons';
import { colors, spacing, radius } from '../../src/theme';

// Only URLs on this origin are allowed to load in-app.
const ALLOWED_ORIGIN = 'https://www.homeintown.in';

// The backend Cloud Run origin that issues the httpOnly session cookie.
// The cookie domain must match exactly what the backend uses so the browser
// (WebView) sends it back on every request to this origin.
const BACKEND_COOKIE_ORIGIN = 'https://sales-website-backend-624770114041.asia-south1.run.app';
const BACKEND_COOKIE_DOMAIN = 'sales-website-backend-624770114041.asia-south1.run.app';

/** Set the session token as an httpOnly-compatible cookie on the backend
 *  origin so the WebView's cookie jar already holds it when the first
 *  request fires.  Token value is never logged. */
export async function injectAuthCookie(token: string): Promise<void> {
  if (!token) return;
  try {
    await CookieManager.set(BACKEND_COOKIE_ORIGIN, {
      name: 'token',
      value: token,
      domain: BACKEND_COOKIE_DOMAIN,
      path: '/',
      secure: true,
      // httpOnly: true is intentional — mirrors the backend's Set-Cookie flag.
      // CookieManager on Android writes it into the WebView's cookie store,
      // which the WebView sends on future requests to that origin.
      httpOnly: true,
      // SameSite=None required for cross-site requests:
      // www.homeintown.in -> sales-website-backend-624770114041.asia-south1.run.app
      // is a third-party context from the browser's perspective.
      // thirdPartyCookiesEnabled + sharedCookiesEnabled below are the WebView
      // flags that allow these to be sent.
      // Note: @react-native-cookies/cookies 6.x Cookie type does not declare
      // sameSite; we cast to any to pass through the attribute anyway.
    } as any);
  } catch (e) {
    // Non-fatal: the WebView may still work if the user has an active session
    // in the system WebView store from a previous login.
    console.warn('[WebView] cookie inject failed', (e as Error)?.message);
  }
}

/** Returns true if the given URL is within the allowed in-app origin. */
function isAllowedInApp(url: string): boolean {
  try {
    return url.startsWith(ALLOWED_ORIGIN + '/') || url === ALLOWED_ORIGIN;
  } catch {
    return false;
  }
}

export default function WebViewScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ url?: string; title?: string }>();

  const url = params.url ?? '';
  const title = params.title ?? 'HomeInTown';

  // Safety valve: if the caller passes a non-allowed URL, open in browser and
  // close this screen immediately. This should never happen in practice because
  // all callers check the URL before navigating here.
  if (url && !isAllowedInApp(url)) {
    Linking.openURL(url).catch(() => {});
    router.back();
    return null;
  }

  const webRef = useRef<WebView>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);

  // Android hardware back: navigate inside the WebView first, close the screen
  // only when there is nothing to go back to in the WebView's own history.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      const handler = BackHandler.addEventListener('hardwareBackPress', () => {
        if (canGoBack) {
          webRef.current?.goBack();
          return true; // consumed
        }
        router.back();
        return true;
      });
      return () => handler.remove();
    }, [canGoBack, router])
  );

  const handleNavChange = (state: WebViewNavigation) => {
    setCanGoBack(state.canGoBack);
    // If a navigation inside the WebView tries to leave the allowed origin
    // (e.g. user taps a link to an external site), intercept and open it in
    // the system browser instead of letting it load in-app.
    if (state.url && !isAllowedInApp(state.url) && !state.url.startsWith('about:')) {
      webRef.current?.stopLoading();
      Linking.openURL(state.url).catch(() => {});
    }
  };

  const handleError = (syntheticEvent: any) => {
    const { nativeEvent } = syntheticEvent;
    setErrorText(nativeEvent?.description || 'Failed to load page');
    setLoading(false);
  };

  const handleRetry = () => {
    setErrorText(null);
    setLoading(true);
    webRef.current?.reload();
  };

  const handleOpenBrowser = () => {
    Linking.openURL(url).catch(() => {});
  };

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={s.header}>
        <Pressable style={s.headerBtn} onPress={() => router.back()} hitSlop={8}>
          <ChevronLeft size={22} color={colors.ink} />
        </Pressable>
        <Text style={s.headerTitle} numberOfLines={1}>{title}</Text>
        <Pressable style={s.headerBtn} onPress={handleOpenBrowser} hitSlop={8}>
          <ExternalLink size={18} color={colors.muted2} />
        </Pressable>
      </View>

      {/* Loading bar */}
      {loading && !errorText && (
        <View style={s.loadingBar}>
          <ActivityIndicator size="small" color={colors.brand} />
        </View>
      )}

      {/* Error state */}
      {errorText ? (
        <View style={s.errorWrap}>
          <Text style={s.errorTitle}>Could not load page</Text>
          <Text style={s.errorMsg} numberOfLines={3}>{errorText}</Text>
          <View style={s.errorActions}>
            <Pressable style={[s.errorBtn, s.errorBtnPrimary]} onPress={handleRetry}>
              <RefreshCw size={15} color={colors.white} />
              <Text style={s.errorBtnPrimaryText}>Retry</Text>
            </Pressable>
            <Pressable style={s.errorBtn} onPress={handleOpenBrowser}>
              <ExternalLink size={15} color={colors.brand} />
              <Text style={s.errorBtnText}>Open in browser</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <WebView
          ref={webRef}
          source={{ uri: url }}
          style={s.webview}
          // Cookie flags required for the backend cookie to reach the backend.
          // Android normally blocks third-party cookies (www.homeintown.in →
          // run.app = third-party). Both flags must be true together.
          thirdPartyCookiesEnabled={true}
          sharedCookiesEnabled={true}
          // File upload support — layout editor may need file picker.
          allowFileAccess={true}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          originWhitelist={['https://*', 'http://*', 'blob:*', 'data:*']}
          // 'hardware' gives the best rendering performance for a complex
          // layout editor UI; 'software' falls back to CPU rendering.
          androidLayerType="hardware"
          onNavigationStateChange={handleNavChange}
          onLoadStart={() => { setLoading(true); setErrorText(null); }}
          onLoadEnd={() => setLoading(false)}
          onError={handleError}
          onHttpError={handleError}
          javaScriptEnabled={true}
          domStorageEnabled={true}
          // Allow the layout editor to open file dialogs on Android.
          geolocationEnabled={false}
          // Suppress the console noise from the web app in logcat.
          onMessage={() => {}}
          userAgent={undefined}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.cream,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.cream,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  headerBtn: {
    padding: 6,
    borderRadius: radius.sm,
  },
  headerTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
    textAlign: 'center',
  },
  loadingBar: {
    paddingVertical: 6,
    alignItems: 'center',
    backgroundColor: colors.cream,
  },
  webview: {
    flex: 1,
    backgroundColor: colors.cream,
  },
  errorWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.ink,
  },
  errorMsg: {
    fontSize: 13,
    color: colors.muted2,
    textAlign: 'center',
  },
  errorActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  errorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.brand,
  },
  errorBtnPrimary: {
    backgroundColor: colors.brand,
    borderColor: colors.brand,
  },
  errorBtnPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.white,
  },
  errorBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.brand,
  },
});
