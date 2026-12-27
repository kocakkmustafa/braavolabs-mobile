import { useTheme } from "../../lib/useTheme";
import { View } from "react-native";
import { Slot } from "expo-router";

import { useAuthGuard } from "../../lib/useAuthGuard";
import { DrawerHost } from "../../components/DrawerHost";
import { StatusBarCover } from "../../components/StatusBarCover";

/**
 * v2 shell (design "Mobile v2", comp 07): the tab bar is RETIRED —
 * navigation lives in a left drawer behind a floating hamburger. The drawer
 * itself (hamburger, panel, scrim, DRAWER_ITEMS rows) now lives in
 * components/DrawerHost.tsx, shared with the three drawer destinations that
 * render outside this (tabs) group (chat, companion, settings) so they get
 * the same navigation surface. This file keeps only what is specific to the
 * shell: gating Slot behind auth, same as before.
 */
export default function ShellLayout() {
  const { colors } = useTheme();
  const { hydrated, token } = useAuthGuard();

  if (!hydrated || !token) {
    return <View style={{ flex: 1, backgroundColor: colors.background }} />;
  }

  return (
    <DrawerHost>
      <Slot />
      {/* For every tab whose header scrolls; under the menu button and the drawer. */}
      <StatusBarCover />
    </DrawerHost>
  );
}
