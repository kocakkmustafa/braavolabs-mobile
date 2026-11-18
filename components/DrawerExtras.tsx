import { useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Icon } from "./Icon";
import { ValarIcon } from "./ValarIcon";
import { useAppStore } from "../lib/store";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { filterConversations, groupConversations, valarThreadEntry } from "../lib/drawerGroups";

interface ExtrasProps {
  /** Route currently shown, to light the matching destination tab. */
  pathname: string;
  /** Close the drawer and push the route. */
  onNavigate: (route: string) => void;
}

const TABS = [
  { key: "chat", route: "/chat", match: "/chat", icon: "chat_bubble_outline", labelKey: "drawer.tabChat" },
  { key: "company", route: "/(tabs)/companies", match: "/companies", icon: "business", labelKey: "drawer.tabCompany" },
  { key: "code", route: "/companion", match: "/companion", icon: "code", labelKey: "drawer.tabCode" },
] as const;

/**
 * Drawer top block (Ilık Grafit M2): search, Chat/Company/Code tabs, the Valar
 * entry and the conversation list grouped by recency. The only conversation
 * this phone stores is the persisted Valar thread, so that is all it lists.
 */
export function DrawerExtras({ pathname, onNavigate }: ExtrasProps) {
  const { colors } = useTheme();
  const t = useT();
  const [query, setQuery] = useState("");
  const messages = useAppStore((s) => s.chatMessages);
  const groups = useMemo(() => {
    const entries = filterConversations(valarThreadEntry(messages, t("drawer.untitledChat")), query);
    return groupConversations(entries, Date.now());
  }, [messages, query, t]);

  return (
    <View style={{ gap: 8, marginTop: 6 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: 44,
          paddingHorizontal: 12,
          borderRadius: 12,
          backgroundColor: colors.selected,
        }}
      >
        <Icon name="search" size={18} color={colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("drawer.search")}
          placeholderTextColor={colors.textMuted}
          accessibilityLabel={t("drawer.search")}
          returnKeyType="search"
          style={{ flex: 1, fontFamily: "Inter_400Regular", fontSize: 15, color: colors.textPrimary, paddingVertical: 0 }}
        />
      </View>

      <View style={{ flexDirection: "row", gap: 6 }}>
        {TABS.map((tab) => {
          const active = pathname === tab.match || pathname.startsWith(`${tab.match}/`);
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityLabel={t(tab.labelKey)}
              accessibilityState={{ selected: active }}
              onPress={() => onNavigate(tab.route)}
              style={{
                flex: 1,
                minHeight: 44,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: active ? colors.selected : "transparent",
              }}
            >
              <Icon name={tab.icon} size={21} color={active ? colors.textPrimary : colors.textMuted} />
            </Pressable>
          );
        })}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("valar.name")}
        onPress={() => onNavigate("/chat")}
        style={{
          minHeight: 52,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: 12,
          borderRadius: 14,
          backgroundColor: colors.selected,
        }}
      >
        <ValarIcon size={32} tile />
        <Text style={{ flex: 1, fontFamily: "Inter_600SemiBold", fontSize: 15.5, color: colors.textPrimary }}>
          {t("valar.name")}
        </Text>
      </Pressable>

      {groups.length === 0 && query.trim() ? (
        <Text style={{ fontFamily: "Inter_400Regular", fontSize: 13, color: colors.textMuted, paddingHorizontal: 12, paddingTop: 8 }}>
          {t("drawer.searchEmpty")}
        </Text>
      ) : (
        groups.map((group) => (
          <View key={group.key} style={{ gap: 2 }}>
            <Text style={{ fontFamily: "Inter_400Regular", fontSize: 12.5, color: colors.textMuted, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4 }}>
              {t(`drawer.group.${group.key}`)}
            </Text>
            {group.items.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={item.title}
                onPress={() => onNavigate("/chat")}
                style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 12 }}
              >
                <Text numberOfLines={1} style={{ fontFamily: "Inter_400Regular", fontSize: 15.5, color: colors.textSecondary }}>
                  {item.title}
                </Text>
              </Pressable>
            ))}
          </View>
        ))
      )}
    </View>
  );
}

/** Settings gear for the drawer footer: icon only, name carried by the label. */
export function DrawerSettingsButton({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("drawer.settings")}
      onPress={onPress}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name="settings" size={22} color={colors.textSecondary} />
    </Pressable>
  );
}
