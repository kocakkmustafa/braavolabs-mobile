import { Tabs } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { Svg, Rect, Path, Circle } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "../../lib/theme";
import { useAuthGuard } from "../../lib/useAuthGuard";
import { useT } from "../../lib/i18n";

// FORGE palette constants
const ARC_BRIGHT = "#60A5FA"; // active tab label + rim line
const ARC = "#3B82F6";        // rim line gradient end
const PLASMA = "#7DD3FC";     // rim line gradient end glow
const EMBER = "#FF7A1A";      // indicator dot on Approve tab
const TEXT_DIM = colors.textFaint; // inactive tab label (AA-compliant #8A93A4, ref: F-09)
const STEEL_BAR_BG = "rgba(20,23,31,0.82)"; // blurred steel bar surface

// Line SVG icons matching mobile.html tab bar (stroke, no fill)
function IconCommand({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Rect x="3" y="3" width="7" height="9" rx="1.5" stroke={color} strokeWidth={1.8} />
      <Rect x="14" y="3" width="7" height="5" rx="1.5" stroke={color} strokeWidth={1.8} />
      <Rect x="14" y="12" width="7" height="9" rx="1.5" stroke={color} strokeWidth={1.8} />
      <Rect x="3" y="16" width="7" height="5" rx="1.5" stroke={color} strokeWidth={1.8} />
    </Svg>
  );
}

function IconSpaces({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Rect x="3" y="3" width="18" height="18" rx="2" stroke={color} strokeWidth={1.8} />
      <Path d="M3 9h18M9 21V9" stroke={color} strokeWidth={1.8} />
    </Svg>
  );
}

function IconFlows({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Circle cx="6" cy="6" r="2.5" stroke={color} strokeWidth={1.8} />
      <Circle cx="18" cy="6" r="2.5" stroke={color} strokeWidth={1.8} />
      <Circle cx="12" cy="18" r="2.5" stroke={color} strokeWidth={1.8} />
      <Path d="M6 8.5v3a3 3 0 0 0 3 3M18 8.5v3a3 3 0 0 1-3 3" stroke={color} strokeWidth={1.8} />
    </Svg>
  );
}

function IconApprove({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path d="M20 6L9 17l-5-5" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function IconMore({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Circle cx="5" cy="12" r="1.6" fill={color} />
      <Circle cx="12" cy="12" r="1.6" fill={color} />
      <Circle cx="19" cy="12" r="1.6" fill={color} />
    </Svg>
  );
}

type TabName = "index" | "companies" | "workflows" | "approvals" | "more";

const TAB_DEFS: ReadonlyArray<{
  name: TabName;
  labelKey: string;
  hasEmberDot?: boolean;
  Icon: (props: { color: string }) => React.JSX.Element;
}> = [
  { name: "index",     labelKey: "tab.dashboard", Icon: IconCommand },
  { name: "companies", labelKey: "tab.companies", Icon: IconSpaces },
  { name: "workflows", labelKey: "tab.workflows", Icon: IconFlows },
  { name: "approvals", labelKey: "tab.approvals", Icon: IconApprove, hasEmberDot: true },
  { name: "more",      labelKey: "tab.more",      Icon: IconMore },
];

export default function TabsLayout() {
  const { hydrated, token } = useAuthGuard();
  const insets = useSafeAreaInsets();
  const t = useT();

  if (!hydrated || !token) {
    return <View style={{ flex: 1, backgroundColor: colors.voidBase }} />;
  }

  return (
    <Tabs
      tabBar={({ state, navigation }) => (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            // Account for home indicator / safe area
            paddingBottom: insets.bottom,
            // Blurred steel bar — matches .tabbar in forge-mobile.css
            backgroundColor: STEEL_BAR_BG,
            borderTopWidth: 1,
            borderTopColor: "rgba(58,65,80,0.45)", // steel-hi translucent
            overflow: "hidden",
          }}
        >
          {/* Blur layer — dark + saturated, like the topbar in forge.css */}
          <BlurView
            tint="dark"
            intensity={60}
            style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
          />

          {/* Tab row — matches .tabbar flex layout */}
          <View
            style={{
              flexDirection: "row",
              paddingTop: 8,
              paddingHorizontal: 16,
              paddingBottom: 10,
            }}
          >
            {state.routes.map((route, idx) => {
              const focused = state.index === idx;
              const meta = TAB_DEFS.find((d) => d.name === route.name);
              if (!meta) return null;

              // Localized tab label — keys exist in all 6 bundled locales
              const label = t(meta.labelKey);
              const iconColor = focused ? ARC_BRIGHT : TEXT_DIM;

              return (
                <Pressable
                  key={route.key}
                  accessibilityRole="tab"
                  accessibilityLabel={t(meta.labelKey)}
                  accessibilityState={{ selected: focused }}
                  onPress={() => {
                    const event = navigation.emit({
                      type: "tabPress",
                      target: route.key,
                      canPreventDefault: true,
                    });
                    if (!focused && !event.defaultPrevented) {
                      navigation.navigate(route.name as never);
                    }
                  }}
                  style={{
                    flex: 1,
                    alignItems: "center",
                    justifyContent: "flex-start",
                    paddingTop: 6,
                    gap: 4,
                    position: "relative",
                  }}
                >
                  {/* Arc rim line above active tab — matches .tab.on::before in forge-mobile.css */}
                  {focused && (
                    <View
                      style={{
                        position: "absolute",
                        top: -8,
                        width: 22,
                        height: 2,
                        borderRadius: 2,
                        // gradient arc → plasma simulated with arc-bright tint
                        backgroundColor: ARC,
                        shadowColor: ARC,
                        shadowOffset: { width: 0, height: 0 },
                        shadowOpacity: 0.9,
                        shadowRadius: 6,
                        elevation: 4,
                      }}
                    />
                  )}

                  {/* Icon + ember indicator dot wrapper */}
                  <View style={{ position: "relative" }}>
                    <meta.Icon color={iconColor} />

                    {/* Ember dot on Approve tab — matches .tab .dotind in forge-mobile.css */}
                    {meta.hasEmberDot && (
                      <View
                        style={{
                          position: "absolute",
                          top: 0,
                          right: -3,
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: EMBER,
                          shadowColor: EMBER,
                          shadowOffset: { width: 0, height: 0 },
                          shadowOpacity: 1,
                          shadowRadius: 5,
                          elevation: 3,
                        }}
                      />
                    )}
                  </View>

                  {/* Micro label — 9px. Uses SpaceGrotesk (loaded in the
                      root layout's useFonts); the previous "SpaceMono_400Regular"
                      was never loaded and silently fell back to the system font. */}
                  <Text
                    style={{
                      fontSize: 9,
                      fontFamily: "SpaceGrotesk_500Medium",
                      letterSpacing: 0.4,
                      color: focused ? ARC_BRIGHT : TEXT_DIM,
                    }}
                    numberOfLines={1}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.voidBase },
      }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="companies" />
      <Tabs.Screen name="workflows" />
      <Tabs.Screen name="approvals" />
      <Tabs.Screen name="more" />
    </Tabs>
  );
}
