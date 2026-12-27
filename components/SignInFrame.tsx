import { useEffect, useRef, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePathname } from "expo-router";
import { announceCommand } from "../lib/announceCommand";
import { useSessionEnded } from "../lib/endedSession";
import { useLocale, useT } from "../lib/i18n";
import { leaveSignIn, useSecondStep } from "../lib/secondStep";
import { useTheme } from "../lib/useTheme";
import { SecondStep } from "./SecondStep";
import { StatusBarCover } from "./StatusBarCover";

/** Why the sign-in screen is here although nobody signed out. Goes with the next sign-in that begins. */
function SessionEndedNotice() {
  const t = useT();
  const rtl = useLocale() === "ar";
  const { colors } = useTheme();
  const { top } = useSafeAreaInsets();
  const sentence = t("auth.sessionEnded");
  useEffect(() => { announceCommand(sentence); }, [sentence]);
  return (
    <View style={{ paddingTop: top + 12, paddingBottom: 12, paddingHorizontal: 24, backgroundColor: colors.surface }}>
      <Text style={{ color: colors.textPrimary, fontSize: 14, lineHeight: 20, fontFamily: "Inter_400Regular", textAlign: "center", writingDirection: rtl ? "rtl" : "ltr" }}>
        {sentence}
      </Text>
    </View>
  );
}

/** The screens of app/(auth), as the router names them. */
const SIGN_IN_SCREENS = ["/login", "/register", "/forgot-password"];

/**
 * Around every sign-in screen: the question for a code stands over the screen that began the sign-in, which stays
 * mounted and waits. Not a route, because a route parameter is a link, and not a Modal, because the closed-account
 * notice must be able to open over it.
 */
export function SignInFrame({ children }: { children: ReactNode }) {
  const asked = useSecondStep(state => state.id);
  const ended = useSessionEnded(state => state.ended);
  const path = usePathname();
  const shown = useRef<string | null>(null);
  // Another sign-in screen: the person left the one that began the sign-in. A link that leads out of the group and is led
  // back by the guard is no leave: the screen under it stays mounted and the person still waits.
  useEffect(() => {
    if (!SIGN_IN_SCREENS.includes(path)) return;
    if (shown.current !== null && shown.current !== path) leaveSignIn();
    shown.current = path;
  }, [path]);
  useEffect(() => leaveSignIn, []);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} accessibilityElementsHidden={asked !== null}
        importantForAccessibility={asked !== null ? "no-hide-descendants" : "auto"}>
        {ended && <SessionEndedNotice />}
        <View style={{ flex: 1 }}>{children}</View>
      </View>
      {asked !== null && <View style={StyleSheet.absoluteFill}><SecondStep key={asked} id={asked} /></View>}
      {/* These pages scroll as a whole. The notice above them has its own room and its own colour. */}
      {(!ended || asked !== null) && <StatusBarCover />}
    </View>
  );
}
