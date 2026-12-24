import { AnimatedView } from "./NativeAnimated";
import { ReactNode, createContext, useContext, useEffect, useRef, useState } from "react";
import {
  Animated,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { usePathname, useRouter } from "expo-router";
import { Svg, Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../lib/useTheme";
import { useLocale, useT } from "../lib/i18n";
import { layoutIsRtl } from "../lib/layoutDirection";
import { useAppStore } from "../lib/store";
import { LTR_TEXT } from "../lib/bidi";
import { useQueueBadge } from "../lib/useQueueBadge";
import { useReducedMotion } from "../lib/useReducedMotion";
import { DRAWER_LIST_ITEMS, isItemActive, isRouteActive } from "../lib/drawer";
import { initials } from "../lib/format";
import { DrawerExtras, DrawerSettingsButton } from "./DrawerExtras";

/**
 * v2 shell (design "Ilık Grafit Mobile v2", comp 07): the tab bar is RETIRED —
 * navigation lives in a left drawer behind a floating hamburger. Originally
 * this lived inline in app/(tabs)/_layout.tsx, but three PRIMARY drawer
 * destinations (Chat, Code, Settings) render outside the (tabs) group, so
 * they had no hamburger and no drawer — leaving them meant Chat → Code cost
 * a back-then-reopen-drawer round trip. Extracted here so every drawer
 * destination can mount the same host. Text-first drawer: plain rows,
 * hairline dividers, one accent, no framed cards.
 *
 * RTL: lib/i18n.ts flips I18nManager.forceRTL for Arabic (iOS: effective after an
 * app restart, see `language.rtlNote`; Android turns the layout at once, so the
 * direction used here comes from lib/layoutDirection.ts). Flexbox rows mirror automatically; native labels use
 * explicit leading alignment while web keeps its default. The floating
 * button's screen-edge anchor and the panel's slide
 * transform are physical values RN does NOT mirror on its own, so both are
 * derived from `isRTL` below (logical `start`/`end` where the style system
 * supports them, a hand-computed sign for the Animated translateX, which has
 * no logical equivalent).
 */

/**
 * Footprint the floating hamburger claims on its edge: 14 inset + 44 button
 * + 8 breathing room. BackHeader reserves this so a title can never run
 * underneath the button — see DrawerChromeContext below.
 */
export const DRAWER_BUTTON_INSET = 66;

/**
 * Published so BackHeader knows a floating hamburger is overhead and which
 * edge it sits on. Without this the header lays its title out across the
 * full row and the (absolutely positioned) button paints on top of it.
 * Invisible in LTR — a short title starts at the leading edge and never
 * reaches the trailing-edge button — but in RTL the title flows straight
 * into it: Arabic "الإعدادات" rendered with its middle hidden behind the
 * button and its tail poking out the far side (seen live 2026-07-26).
 */
export const DrawerChromeContext = createContext<{ side: "left" | "right" } | null>(null);

export function useDrawerChrome() {
  return useContext(DrawerChromeContext);
}

const PANEL_MIN_W = 272;

function IconMenu({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path d="M4 7h16M4 12h16M4 17h10" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
    </Svg>
  );
}

function IconClose({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path d="M6 6l12 12M18 6L6 18" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
    </Svg>
  );
}

interface DrawerHostProps {
  children: ReactNode;
  /**
   * Which edge the floating hamburger sits on (LTR terms; RTL mirrors it
   * automatically via `start`/`end`, see `isRTL` below). The (tabs) shell
   * has no other floating chrome, so it keeps the default "left". Chat,
   * Code (companion) and Settings render their own BackHeader with a back
   * arrow on the left, so they pass "right" to keep the two controls from
   * overlapping.
   */
  side?: "left" | "right";
}

export function DrawerHost({ children, side = "left" }: DrawerHostProps) {
  const { colors } = useTheme();
  const PANEL_BG = colors.sidebar;
  const ROW_ACTIVE = colors.selected;
  const TEXT_SOFT = colors.textSecondary;
  const insets = useSafeAreaInsets();
  const { width: screenW } = useWindowDimensions();
  // At accessibility text sizes every label wraps, so a fixed 272pt panel
  // turned "Einstellungen" into "Einstellu / ngen" and pushed the account
  // footer off-screen entirely. Grow with the screen but never cover it
  // completely — the scrim has to stay tappable to close the drawer.
  const panelW = Math.max(PANEL_MIN_W, Math.min(screenW * 0.86, 360));
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const user = useAppStore((s) => s.user);
  const reduceMotionPref = useAppStore((s) => s.reduceMotionPref);
  const osReduced = useReducedMotion();
  const motionOff = osReduced || reduceMotionPref;
  // Read at every drawing, and drawn again when the language changes: on Android the layout turns at once, while
  // `I18nManager.isRTL` keeps the value of the start (see lib/layoutDirection.ts).
  const isRTL = layoutIsRtl(useLocale());

  const [open, setOpen] = useState(false);
  // MOB-08: approvals waiting for a decision (null = no badge; always null while DECISION_QUEUE_V2 is off).
  const badge = useQueueBadge();
  const withBadge = (label: string) => badge === null ? label : `${label}, ${t("dashboard.pendingApprovals")}: ${badge}`;
  // 0 = closed, 1 = open. Drives both the panel slide and the scrim fade.
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (motionOff) {
      anim.setValue(open ? 1 : 0);
      return;
    }
    Animated.timing(anim, {
      toValue: open ? 1 : 0,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [open, motionOff, anim]);

  // Android back closes the drawer before it navigates.
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [open]);

  const go = (route: string, active: boolean) => {
    setOpen(false);
    // Tapping the destination you are already on just closes the drawer.
    // Without this it navigates to itself: for a pushed route (chat /
    // companion / settings) that stacks an identical screen and adds a
    // back-stack entry the user has to press through — the same duplication
    // trap the shell's Slot stack had.
    if (active) return;
    // Shell-internal surfaces are peers → replace. Routes OUTSIDE the (tabs)
    // shell (chat, companion, settings) are pushed instead — their
    // BackHeader arrow then really returns here.
    if (route.startsWith("/(tabs)")) router.replace(route as never);
    else router.push(route as never);
  };

  // translateX is a raw pixel transform — it has no logical start/end
  // equivalent, so the closed-state offset sign is picked by hand: closed
  // pushes the panel fully past whichever screen edge it is anchored to.
  const translateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [isRTL ? panelW : -panelW, 0],
  });

  const workspace = DRAWER_LIST_ITEMS;

  const row = (item: (typeof DRAWER_LIST_ITEMS)[number]) => {
    const active = isItemActive(pathname, item);
    const waiting = item.key === "approvals" ? badge : null;
    return (
      <Pressable
        key={item.key}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityLabel={waiting === null ? t(item.labelKey) : withBadge(t(item.labelKey))}
        onPress={() => go(item.route, active)}
        style={{
          minHeight: 48,
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 12,
          // Vertical padding, not a fixed height: at accessibility sizes a
          // label takes two lines, and without room to grow the rows
          // collided and the active row's second line fell outside its
          // own highlight.
          paddingVertical: 10,
          borderRadius: 12,
          backgroundColor: active ? ROW_ACTIVE : "transparent",
        }}
      >
        <Text
          // flex so the label wraps inside the row instead of overflowing it.
          style={{
            textAlign: Platform.OS === "web" ? undefined : "left",
            flex: 1,
            fontSize: 15,
            fontFamily: active ? "Inter_600SemiBold" : "Inter_400Regular",
            color: active ? colors.textPrimary : TEXT_SOFT,
          }}
        >
          {t(item.labelKey)}
        </Text>
        {waiting !== null && (
          <View testID="queue-badge" style={{ borderRadius: 12, borderWidth: 1, borderColor: colors.warning, paddingHorizontal: 8, paddingVertical: 2, marginStart: 8 }}>
            <Text style={{ ...LTR_TEXT, fontSize: 12, fontFamily: "Inter_600SemiBold", color: colors.warning }}>{waiting}</Text>
          </View>
        )}
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {/* Screens read this to keep their own chrome clear of the floating
          button overhead (BackHeader reserves DRAWER_BUTTON_INSET). */}
      <DrawerChromeContext.Provider value={{ side }}>{children}</DrawerChromeContext.Provider>

      {/* Floating hamburger — the only chrome the host adds over screens. */}
      {!open && (
        <View
          style={{
            position: "absolute",
            top: insets.top + 8,
            ...(side === "left" ? { start: 14 } : { end: 14 }),
            borderRadius: 22,
            overflow: "hidden",
          }}
        >
          <View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={withBadge(t("drawer.menuA11y"))}
              onPress={() => setOpen(true)}
              style={{
                width: 44,
                height: 44,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "transparent",
                borderRadius: 22,
              }}
            >
              <IconMenu color={colors.textSecondary} />
              {badge !== null && (
                <View testID="queue-badge-dot" style={{ position: "absolute", top: 8, end: 8, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.warning }} />
              )}
            </Pressable>
          </View>
        </View>
      )}

      {/* Scrim — tap to close. Kept mounted for the fade-out. Covers the
          full screen symmetrically, so it needs no RTL handling. */}
      <AnimatedView
        pointerEvents={open ? "auto" : "none"}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: colors.overlay,
          opacity: anim,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("drawer.closeA11y")}
          onPress={() => setOpen(false)}
          style={{ flex: 1 }}
        />
      </AnimatedView>

      {/* Drawer panel — anchored to the leading edge (start), slides in from
          there; both mirror automatically under RTL. */}
      <AnimatedView
        pointerEvents={open ? "auto" : "none"}
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          start: 0,
          width: panelW,
          backgroundColor: PANEL_BG,
          paddingTop: insets.top + 4,
          paddingHorizontal: 14,
          paddingBottom: Math.max(insets.bottom, 14),
          transform: [{ translateX }],
          // Wrapped labels used to paint outside the panel — visible as a
          // sliver of text at the screen edge while the drawer was CLOSED.
          overflow: "hidden",
        }}
      >
        <View style={{ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("drawer.closeA11y")}
            onPress={() => setOpen(false)}
            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", marginLeft: -10 }}
          >
            <IconClose color={colors.textSecondary} />
          </Pressable>
          <Text
            // One line: at accessibility sizes the wordmark wrapped onto a
            // second line and sat on top of the close button.
            numberOfLines={1}
            style={{ flex: 1, fontSize: 14.5, fontFamily: "Inter_600SemiBold", color: colors.textPrimary }}
          >
            Braavolabs
          </Text>
        </View>

        {/* Scrollable nav so the account footer stays reachable when every
            label wraps — at XXXL it used to be pushed off-screen, leaving no
            way to see which account you were in. */}
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 8 }}
          showsVerticalScrollIndicator={false}
        >
          <DrawerExtras pathname={pathname} onNavigate={(route) => go(route, isRouteActive(pathname, route))} />

          <Text
            style={{
              textAlign: Platform.OS === "web" ? undefined : "left",
              fontSize: 13,
              color: colors.textFaint,
              fontFamily: "Inter_400Regular",
              paddingHorizontal: 12,
              paddingTop: 16,
              paddingBottom: 6,
            }}
          >
            {t("drawer.workspace")}
          </Text>
          <View style={{ gap: 2 }}>{workspace.map(row)}</View>
        </ScrollView>

        {/* Account footer — real identity from the store, no invented data.
            Pinned outside the ScrollView above so it stays visible no matter
            how tall the nav list grows. */}
        <View
          style={{
            minHeight: 56,
            flexDirection: "row",
            alignItems: "center",
            gap: 11,
            paddingHorizontal: 12,
          }}
        >
          <View
            style={{
              width: 30,
              height: 30,
              borderRadius: 15,
              backgroundColor: colors.selected,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: 12, fontFamily: "Inter_500Medium", color: colors.primary }}>
              {initials(user?.name || user?.email || "•")}
            </Text>
          </View>
          <Text
            numberOfLines={1}
            style={{ flex: 1, fontSize: 14, color: colors.textPrimary, fontFamily: "Inter_400Regular" }}
          >
            {user?.email ?? ""}
          </Text>
          <DrawerSettingsButton onPress={() => go("/settings", isRouteActive(pathname, "/settings"))} />
        </View>
      </AnimatedView>
    </View>
  );
}
