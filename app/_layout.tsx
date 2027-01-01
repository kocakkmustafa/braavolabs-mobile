import "../global.css";
import { useEffect, useState } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import * as SplashScreen from "expo-splash-screen";
import { useFonts } from "expo-font";
import { Geist_400Regular, Geist_500Medium, Geist_600SemiBold } from "@expo-google-fonts/geist";
import { GeistMono_400Regular } from "@expo-google-fonts/geist-mono";
import { AppState, Platform, Pressable, Text, View } from "react-native";
import * as Notifications from "expo-notifications";
import { useTheme } from "../lib/useTheme";
import { useAppearanceStore } from "../lib/appearanceStore";
import { usePushNotifications } from "../lib/usePushNotifications";
import { captureException } from "../lib/observability";
import { followCrashConsent } from "../lib/crashReports";
import { ensureIapReady } from "../lib/iap";
import { silentRestoreAtStartup, takeUpPurchase, takeUpPurchaseAtStartup } from "../lib/silentRestore";
import { cleanInterruptedExports } from "../lib/personalExport";
import { cleanKeptMedia } from "../lib/keptMediaFile";
import { api } from "../lib/api";
import { createTimeZoneSync } from "../lib/phoneTimeZone";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { isConsentTimestamp, useConsentDecision } from "../lib/aiConsentDecision";
import { AIConsentSheet } from "../components/AIConsentSheet";
import { ClosedAccountNotice } from "../components/ClosedAccountNotice";
import { initI18n, t } from "../lib/i18n";
import { BackgroundShield } from "../components/BackgroundShield";
import { useReducedMotion } from "../lib/useReducedMotion";
import { OpenMessageNotice } from "../components/OpenMessageNotice";
import { FindingBanner } from "../components/FindingBanner";
import { HomeWidgetSync } from "../components/HomeWidget";
import "../components/PhoneInstallation";
import "../lib/installAlertQueue";

SplashScreen.preventAutoHideAsync().catch(() => {});
// Once at cold start, before any route can start a share. Never on foreground.
cleanInterruptedExports();
cleanKeptMedia();

// Fire-and-forget — noop unless EXPO_PUBLIC_SENTRY_DSN is set, in
// which case @sentry/react-native is dynamically required + init'd.
followCrashConsent();

// Locale resolution: stored override → OS locale → English.
// Keep the splash visible until the stored/device locale has resolved.
const localeReady = initI18n().catch(() => {});

const syncTimeZone = createTimeZoneSync({
  owner: getAuthSessionSnapshot, read: token => api.getNotificationPrefs(token), write: (token, prefs) => api.updateNotificationPrefs(token, prefs),
  zone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
});

export default function RootLayout() {
  const [localeHydrated, setLocaleHydrated] = useState(false);
  useEffect(() => {
    let mounted = true;
    localeReady.then(() => { if (mounted) setLocaleHydrated(true); });
    return () => { mounted = false; };
  }, []);
  const { colors, isDark } = useTheme();
  const authHydrated = useAppStore(state => state.hydrated);
  const generation = useAppStore(state => state.sessionGeneration);
  const userId = useAppStore(state => state.user?.id ?? null);
  const tenantId = useAppStore(state => state.tenantId);
  // Reset every retained route's local state on a new owner, never on bearer rotation.
  const navigationOwner = JSON.stringify([generation, userId, tenantId]);
  const appearanceHydrated = useAppearanceStore((state) => state.hydrated);
  useEffect(() => { void useAppearanceStore.getState().hydrate(); }, []);
  const [fontsLoaded, fontError] = useFonts({
    // Ilık Grafit: Geist is registered under the legacy family keys so every
    // existing fontFamily reference re-skins at once (UI-05 renames per screen).
    Inter_400Regular: Geist_400Regular,
    Inter_500Medium: Geist_500Medium,
    Inter_600SemiBold: Geist_600SemiBold,
    Inter_700Bold: Geist_600SemiBold,
    SpaceGrotesk_500Medium: Geist_500Medium,
    SpaceGrotesk_700Bold: Geist_600SemiBold,
    JetBrainsMono_400Regular: GeistMono_400Regular,
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    GeistMono_400Regular,
    GoogleSans_500Medium: require("../assets/fonts/GoogleSans-Medium.ttf"),
  });

  useEffect(() => {
    if ((fontsLoaded || fontError) && appearanceHydrated && localeHydrated && authHydrated) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, fontError, appearanceHydrated, localeHydrated, authHydrated]);

  // Open the store connection and attach the purchase listeners at launch.
  // The listeners only handle the purchase the user just started on the
  // Plans screen (an orphan store event is skipped, lib/iap.ts). They do
  // NOT finish interrupted purchases, Ask-to-Buy approvals or renewals:
  // interrupted/approved purchases wait in the store queue and are taken up
  // below at the next start or return, or by Restore; renewals are applied by the
  // server's store notifications, not by this client.
  // Native stores only — must never crash app boot.
  useEffect(() => {
    const os = Platform.OS;
    if (os !== "ios" && os !== "android") return;
    try {
      ensureIapReady(os).catch((e) => {
        console.warn("[iap] launch init failed:", e);
      });
    } catch (e) {
      console.warn("[iap] launch init failed:", e);
    }
  }, []);

  // Separate from manual Restore. First what this person began here and paid
  // for; after it only known Apple chains may be rechecked.
  useEffect(() => {
    if (!authHydrated || !userId || !tenantId) return;
    void takeUpPurchaseAtStartup(Platform.OS).then(() => silentRestoreAtStartup(Platform.OS));
    // Approved or paid while the app only slept.
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") void takeUpPurchase(Platform.OS); });
    return () => sub.remove();
  }, [authHydrated, generation, userId, tenantId]);

  // Clear the app-icon badge whenever the app comes to the foreground —
  // the user is looking at the freshest state, so a stale count would
  // just mislead. (No badge API on web.)
  useEffect(() => {
    if (Platform.OS === "web") return;
    const clearBadge = () => {
      Notifications.setBadgeCountAsync(0).catch(() => {});
    };
    clearBadge(); // cold launch starts in the foreground
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") clearBadge();
    });
    return () => sub.remove();
  }, []);

  // OTO-02: the zone of this phone for the daily reminder, at sign-in and when it changed while the app was away.
  useEffect(() => {
    if (Platform.OS === "web" || !authHydrated || !userId) return;
    void syncTimeZone();
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") void syncTimeZone(); });
    return () => sub.remove();
  }, [authHydrated, generation, userId]);

  if ((!fontsLoaded && !fontError) || !appearanceHydrated || !localeHydrated || !authHydrated) {
    return <View style={{ flex: 1, backgroundColor: colors.background }} />;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.background }}>
      <SafeAreaProvider>
        <StatusBar style={isDark ? "light" : "dark"} />
        <RootStack key={navigationOwner} />
        <AIConsentGate />
        <ClosedAccountNotice />
        <OpenMessageNotice />
        <HomeWidgetSync />
        {/* Privacy overlay — must be the LAST child so it sits on top of
            everything else when the app is sent to the background. */}
        <BackgroundShield />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Expo Router automatically renders this exported `ErrorBoundary` whenever
 * any route in the tree throws during render — replacing the white/fatal
 * screen with a recoverable, localized card. Mounted at the root layout so
 * it catches errors from EVERY screen (a single global boundary). The error
 * is forwarded to Sentry (no-op unless EXPO_PUBLIC_SENTRY_DSN is set) so we
 * find these crashes without the user ever seeing a blank screen.
 *
 * Kept dependency-free: it uses the non-hook `t()` lookup and plain RN
 * primitives, so it renders even if a provider/context above it is the very
 * thing that threw.
 */
export function ErrorBoundary({
  error,
  retry,
}: {
  error: Error;
  retry: () => Promise<void>;
}) {
  const { colors } = useTheme();
  useEffect(() => {
    captureException(error, { source: "expo-router.ErrorBoundary" });
  }, [error]);

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.background,
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <Text
        style={{
          color: colors.textPrimary,
          fontSize: 18,
          fontWeight: "700",
          textAlign: "center",
          marginBottom: 8,
        }}
      >
        {t("errorBoundary.title")}
      </Text>
      <Text
        style={{
          color: colors.textSecondary,
          fontSize: 14,
          lineHeight: 20,
          textAlign: "center",
          marginBottom: 24,
        }}
      >
        {t("errorBoundary.body")}
      </Text>
      <Pressable
        cssInterop={false}
        onPress={() => {
          retry().catch(() => {});
        }}
        accessibilityRole="button"
        accessibilityLabel={t("errorBoundary.retry")}
        style={({ pressed }) => ({
          backgroundColor: colors.buttonPrimary,
          paddingHorizontal: 24,
          paddingVertical: 14,
          borderRadius: 12,
          opacity: pressed ? 0.8 : 1,
        })}
      >
        <Text style={{ color: colors.onPrimary, fontSize: 16, fontWeight: "700" }}>
          {t("errorBoundary.retry")}
        </Text>
      </Pressable>
    </View>
  );
}

/**
 * Apple 5.1.2(i) gate — refresh the server-side consent state once per
 * authed session and surface the consent sheet on first sign-in. The
 * sheet itself is also re-opened by run-triggering surfaces when the
 * user previously chose "Not now".
 */
function AIConsentGate() {
  const token = useAppStore((s) => s.token);
  const generation = useAppStore((s) => s.sessionGeneration);
  const setAiConsentAt = useAppStore((s) => s.setAiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);

  useEffect(() => {
    if (!token) return;
    const session = getAuthSessionSnapshot();
    const decision = useConsentDecision.getState();
    if (session.generation !== generation || session.token !== token || decision.owner === generation) return;
    let cancelled = false;
    api.me(token).then((me) => {
      // Claims and releases each replace the snapshot, even if the same
      // user finished a decision before this older profile arrived.
      if (cancelled || !isAuthSessionCurrent(session) || decision !== useConsentDecision.getState()) return;
      const confirmed = isConsentTimestamp(me.aiConsentAt) ? me.aiConsentAt : null;
      setAiConsentAt(confirmed);
      setConsentSheetVisible(!confirmed);
    }).catch(() => {
      /* offline — keep the cached value; gates re-prompt when needed */
    });
    return () => { cancelled = true; };
  }, [token, generation, setAiConsentAt, setConsentSheetVisible]);

  return <AIConsentSheet />;
}

/**
 * Inner stack — split out so we can call hooks that need the router
 * context (push notification deep-linking) without breaking the rule
 * that hooks only run inside a navigator.
 */
function RootStack() {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  usePushNotifications();
  return (
    <>
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: reduced ? "none" : "fade",
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen
        name="companies/[id]"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="workflows/[id]"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="drafts/index"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="playbooks/index"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="risks/index"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="reviews/index"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="reviews/[runId]"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="analytics/index"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="companion/index"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="companion/[id]"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="companion/chat/[id]"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="companion/company/[id]"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/index"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/notifications"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/ai-data"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/provider-keys"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/plans"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/export-data"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/delete-account"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/offline"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/language"
        options={{ presentation: "card", animation: reduced ? "none" : "slide_from_right" }}
      />
    </Stack>
    {/* FK-14: daemon chat findings banner — inside the router context so a
        tap can open the chat; above the stack so it overlays any screen. */}
    <FindingBanner />
    </>
  );
}
