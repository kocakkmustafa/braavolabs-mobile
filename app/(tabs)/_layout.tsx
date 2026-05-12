import { Tabs } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../../components/Icon";
import { colors, gradients } from "../../lib/theme";
import { useAuthGuard } from "../../lib/useAuthGuard";
import { useT } from "../../lib/i18n";

const TAB_DEFS = [
  { name: "index", labelKey: "tab.dashboard", icon: "space_dashboard" },
  { name: "companies", labelKey: "tab.companies", icon: "workspaces" },
  { name: "workflows", labelKey: "tab.workflows", icon: "account_tree" },
  { name: "approvals", labelKey: "tab.approvals", icon: "verified_user" },
  { name: "more", labelKey: "tab.more", icon: "menu" },
] as const;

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
            paddingBottom: insets.bottom,
            borderTopWidth: 1,
            borderTopColor: "rgba(255,255,255,0.05)",
            backgroundColor: "rgba(10,13,20,0.7)",
            overflow: "hidden",
          }}
        >
          <BlurView
            tint="dark"
            intensity={50}
            style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
          />
          <View
            style={{
              flexDirection: "row",
              paddingTop: 8,
              paddingHorizontal: 12,
              paddingBottom: 12,
            }}
          >
            {state.routes.map((route, idx) => {
              const focused = state.index === idx;
              const meta = TAB_DEFS.find((d) => d.name === route.name);
              if (!meta) return null;
              const label = t(meta.labelKey);

              return (
                <Pressable
                  key={route.key}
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
                    justifyContent: "center",
                    paddingVertical: 6,
                    gap: 3,
                    position: "relative",
                  }}
                >
                  {focused && (
                    <LinearGradient
                      colors={[gradients.tabActive[0], gradients.tabActive[1]]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={{
                        position: "absolute",
                        top: 0,
                        bottom: 0,
                        left: 6,
                        right: 6,
                        borderRadius: 12,
                      }}
                    />
                  )}
                  <Icon
                    name={meta.icon}
                    size={22}
                    color={focused ? colors.cyanLight : colors.textMuted}
                  />
                  <Text
                    style={{
                      fontSize: 10,
                      fontWeight: "500",
                      fontFamily: "Inter_500Medium",
                      letterSpacing: 0.2,
                      color: focused ? colors.cyanLight : colors.textMuted,
                    }}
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
