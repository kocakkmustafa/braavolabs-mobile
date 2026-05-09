import { Tabs } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../../components/Icon";
import { colors, gradients } from "../../lib/theme";
import { useAuthGuard } from "../../lib/useAuthGuard";

const TABS = [
  { name: "index", label: "Home", icon: "space_dashboard" },
  { name: "companies", label: "Companies", icon: "workspaces" },
  { name: "workflows", label: "Workflows", icon: "account_tree" },
  { name: "approvals", label: "Approvals", icon: "verified_user" },
  { name: "more", label: "More", icon: "menu" },
] as const;

export default function TabsLayout() {
  const { hydrated, token } = useAuthGuard();
  const insets = useSafeAreaInsets();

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
              const meta = TABS.find((t) => t.name === route.name);
              if (!meta) return null;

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
                    {meta.label}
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
