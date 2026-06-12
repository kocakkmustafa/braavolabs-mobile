import "../global.css";
import { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import * as SplashScreen from "expo-splash-screen";
import { useFonts } from "expo-font";
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from "@expo-google-fonts/inter";
import {
  SpaceGrotesk_500Medium,
  SpaceGrotesk_700Bold,
} from "@expo-google-fonts/space-grotesk";
import { AppState, Platform, View } from "react-native";
import * as Notifications from "expo-notifications";
import { colors } from "../lib/theme";
import { usePushNotifications } from "../lib/usePushNotifications";
import { initObservability } from "../lib/observability";
import { ensureIapReady } from "../lib/iap";
import { initI18n } from "../lib/i18n";
import { BackgroundShield } from "../components/BackgroundShield";

SplashScreen.preventAutoHideAsync().catch(() => {});

// Fire-and-forget — noop unless EXPO_PUBLIC_SENTRY_DSN is set, in
// which case @sentry/react-native is dynamically required + init'd.
initObservability().catch(() => {});

// Locale resolution: stored override → OS locale → English.
// Awaited at the top so the first render gets the right strings.
initI18n().catch(() => {});

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    SpaceGrotesk_500Medium,
    SpaceGrotesk_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, fontError]);

  // Attach IAP connection + purchase listeners at launch so interrupted
  // purchases, Ask-to-Buy approvals and renewals get finished even when
  // the user never opens the Plans screen. Native stores only — must
  // never crash app boot.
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

  if (!fontsLoaded && !fontError) {
    return <View style={{ flex: 1, backgroundColor: colors.background }} />;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.background }}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        <RootStack />
        {/* Privacy overlay — must be the LAST child so it sits on top of
            everything else when the app is sent to the background. */}
        <BackgroundShield />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Inner stack — split out so we can call hooks that need the router
 * context (push notification deep-linking) without breaking the rule
 * that hooks only run inside a navigator.
 */
function RootStack() {
  usePushNotifications();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "fade",
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen
        name="companies/[id]"
        options={{ presentation: "card", animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="workflows/[id]"
        options={{ presentation: "card", animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="drafts/index"
        options={{ presentation: "card", animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="risks/index"
        options={{ presentation: "card", animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="analytics/index"
        options={{ presentation: "card", animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/index"
        options={{ presentation: "card", animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/notifications"
        options={{ presentation: "card", animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/plans"
        options={{ presentation: "card", animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="settings/delete-account"
        options={{ presentation: "card", animation: "slide_from_right" }}
      />
    </Stack>
  );
}
