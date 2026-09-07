import { useTheme } from "../../lib/useTheme";
import { ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import Svg, { Path as SvgPath } from "react-native-svg";
import { useAppStore } from "../../lib/store";

import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Toggle } from "../../components/Toggle";
import { useT } from "../../lib/i18n";
import { unloadOnDevice } from "../../lib/onDeviceLLM";

/** Controls new AI requests; account and workspace network access remains available. */
export default function OfflineSettings() {
  const { colors } = useTheme();
  const t = useT();
  const offlineMode = useAppStore((s) => s.offlineMode);
  const setOfflineMode = useAppStore((s) => s.setOfflineMode);

  const onToggle = (v: boolean) => {
    Haptics.selectionAsync();
    setOfflineMode(v);
    if (!v) void unloadOnDevice();
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader title={t("offline.title")} />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Shield hero — mirrors .oshield from the mock */}
        <GlassCard padding={0} style={{ marginBottom: 16 }}>
          {/* Shield centrepiece */}
          <View style={{ alignItems: "center", paddingTop: 28, paddingBottom: 8 }}>
            <View>
              <Svg width={88} height={102} viewBox="0 0 88 102">
                <SvgPath
                  d="M44 4 L80 18 V50 C80 76 64 92 44 98 C24 92 8 76 8 50 V18 Z"
                  fill={offlineMode ? colors.selected : colors.surface}
                  stroke={offlineMode ? colors.primary : colors.glassBorder}
                  strokeWidth={1.5}
                />
              </Svg>
            </View>

            <Text
              style={{
                fontFamily: "Inter_400Regular",
                fontSize: 11,
                color: offlineMode ? colors.cyanBright : colors.textSecondary,
                marginTop: 14,
                letterSpacing: 0,
              }}
            >
              {offlineMode ? t("offline.statusBlocked") : t("offline.statusAllowed")}
            </Text>
          </View>

          {/* Divider */}
          <View
            style={{
              height: 1,
              backgroundColor: colors.surfaceVariant,
              marginHorizontal: 14,
            }}
          />

          {/* Toggle row — mirrors .mtgrow from the mock */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              paddingHorizontal: 14,
              paddingVertical: 14,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 13.5,
                  fontWeight: "600",
                  color: colors.textPrimary,
                  fontFamily: "Inter_600SemiBold",
                }}
              >
                {t("offline.toggleLabel")}
              </Text>
              <Text
                style={{
                  fontSize: 11.5,
                  color: colors.textFaint,
                  marginTop: 3,
                  fontFamily: "Inter_400Regular",
                  lineHeight: 16,
                }}
              >
                {t("offline.toggleSubtitle")}
              </Text>
            </View>
            <Toggle
              value={offlineMode}
              onValueChange={onToggle}
              accessibilityLabel={t("offline.toggleLabel")}
            />
          </View>
        </GlassCard>

        {/* This release has no native inference; explain the actual setting. */}
        <GlassCard
          tint={colors.surface}
          borderColor={colors.warning + "59"}
          padding={13}
          style={{
            marginBottom: 16,
            flexDirection: "row",
            alignItems: "flex-start",
            gap: 10,
          }}
        >
          <Icon name="info_outline" size={17} color={colors.warning} />
          <Text
            style={{
              flex: 1,
              fontSize: 12,
              color: colors.textSecondary,
              fontFamily: "Inter_400Regular",
              lineHeight: 18,
            }}
          >
            {t("offline.intro")}{"\n\n"}{t("offline.unavailable")}
          </Text>
        </GlassCard>
        {/* Footer note — mirrors .note from the mock */}
        <Text
          style={{
            fontFamily: "Inter_400Regular",
            fontSize: 12,
            color: colors.textFaint,
            textAlign: "center",
            paddingHorizontal: 10,
            lineHeight: 19,
          }}
        >
          {t("offline.footer")}
        </Text>
      </ScrollView>
    </View>
  );
}
