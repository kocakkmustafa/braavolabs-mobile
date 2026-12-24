import { useEffect, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { usePathname } from "expo-router";
import { leaveSignIn, useSecondStep } from "../lib/secondStep";
import { SecondStep } from "./SecondStep";

/**
 * Around every sign-in screen: the question for a code stands over the screen that began the sign-in, which stays
 * mounted and waits. Not a route, because a route parameter is a link, and not a Modal, because the closed-account
 * notice must be able to open over it.
 */
export function SignInFrame({ children }: { children: ReactNode }) {
  const asked = useSecondStep(state => state.id);
  const path = usePathname();
  // Another screen, or none: the sign-in that was begun here is over.
  useEffect(() => leaveSignIn, [path]);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }} accessibilityElementsHidden={asked !== null}
        importantForAccessibility={asked !== null ? "no-hide-descendants" : "auto"}>
        {children}
      </View>
      {asked !== null && <View style={StyleSheet.absoluteFill}><SecondStep key={asked} id={asked} /></View>}
    </View>
  );
}
