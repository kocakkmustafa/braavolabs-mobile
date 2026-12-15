import { useEffect, useState } from "react";
import { AppState, AppStateStatus, StyleSheet, View } from "react-native";
import { useTheme } from "../lib/useTheme";
import { HelmetLogo } from "./HelmetLogo";

/**
 * Privacy overlay shown whenever the app leaves the "active" state.
 *
 * iOS snapshots every app the moment it transitions to `inactive`
 * (the brief state before `background`) and uses that snapshot in
 * the app switcher. Without a shield, a user pulling up the app
 * switcher in a coffee shop reveals their full Braavolabs dashboard
 * — running totals, approval queues, draft content — to anyone
 * shoulder-surfing.
 *
 * Reacting on `inactive` (not `background`) is critical: by the time
 * iOS reports `background`, the snapshot has already been taken. The
 * `inactive` event lets us swap to a brand-color overlay before the
 * frame is captured.
 *
 * Android shows the most recent rendered frame in the Recents view
 * by default; the same overlay protects there as well. For
 * additional Android coverage you could set `FLAG_SECURE` on the
 * activity (blocks both screenshots and Recents thumbnails), but
 * that's a heavier UX trade-off — we keep the soft overlay for now.
 */
export function BackgroundShield() {
  const { colors } = useTheme();
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const onChange = (state: AppStateStatus) => {
      // 'inactive' fires on iOS just before the system snapshot.
      // 'background' covers Android. 'active' clears the shield.
      setHidden(state !== "active");
    };
    const sub = AppState.addEventListener("change", onChange);
    return () => sub.remove();
  }, []);

  if (!hidden) return null;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.overlay, { backgroundColor: colors.background }]}
    >
      <HelmetLogo size={72} />
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
    zIndex: 99999,
    elevation: 99999,
    alignItems: "center",
    justifyContent: "center",
  },
});
