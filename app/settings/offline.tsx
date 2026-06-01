import { ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { colors } from "../../lib/theme";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Toggle } from "../../components/Toggle";
import { useT } from "../../lib/i18n";
import {
  ON_DEVICE_MODELS,
  DEFAULT_ON_DEVICE_MODEL,
  isOnDeviceAvailable,
  unloadOnDevice,
} from "../../lib/onDeviceLLM";

/**
 * Settings → Offline / On-device (Phase 4 · Pillar 6).
 *
 * Toggles the device-level `offlineMode` preference. The preference is wired
 * and persisted now; the actual on-device model binding ships with the
 * standalone EAS build (see docs/PHASE4-ONDEVICE.md) — until then
 * `isOnDeviceAvailable()` is false and we show an honest "installs with the
 * app build" state instead of pretending the model is present.
 */
export default function OfflineSettings() {
  const t = useT();
  const offlineMode = useAppStore((s) => s.offlineMode);
  const setOfflineMode = useAppStore((s) => s.setOfflineMode);
  const available = isOnDeviceAvailable();

  const onToggle = (v: boolean) => {
    Haptics.selectionAsync();
    setOfflineMode(v);
    if (!v) void unloadOnDevice();
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader title={t("offline.title")} />

      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}>
        <Text
          style={{
            fontSize: 13,
            color: colors.textMuted,
            paddingHorizontal: 4,
            paddingBottom: 16,
            lineHeight: 19,
            fontFamily: "Inter_400Regular",
          }}
        >
          {t("offline.intro")}
        </Text>

        {/* Master toggle */}
        <GlassCard padding={0} style={{ marginBottom: 16 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              paddingHorizontal: 14,
              paddingVertical: 14,
            }}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                backgroundColor: "rgba(0,209,255,0.10)",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="cloud_off" size={18} color="#a4e6ff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 14,
                  fontWeight: "600",
                  color: colors.textPrimary,
                  fontFamily: "Inter_600SemiBold",
                }}
              >
                {t("offline.toggleLabel")}
              </Text>
              <Text
                style={{
                  fontSize: 11,
                  color: colors.textMuted,
                  marginTop: 2,
                  fontFamily: "Inter_400Regular",
                }}
              >
                {t("offline.toggleSubtitle")}
              </Text>
            </View>
            <Toggle value={offlineMode} onValueChange={onToggle} />
          </View>
        </GlassCard>

        {/* Availability state — honest about the device-build requirement. */}
        <GlassCard
          tint={available ? "rgba(52,211,153,0.06)" : "rgba(251,191,36,0.06)"}
          borderColor={available ? "rgba(52,211,153,0.30)" : "rgba(251,191,36,0.30)"}
          padding={12}
          style={{ marginBottom: 16, flexDirection: "row", alignItems: "center", gap: 10 }}
        >
          <Icon
            name={available ? "check_circle" : "download"}
            size={18}
            color={available ? colors.success : colors.warning}
          />
          <Text
            style={{
              flex: 1,
              fontSize: 12,
              color: colors.textSecondary,
              fontFamily: "Inter_400Regular",
              lineHeight: 17,
            }}
          >
            {available ? t("offline.ready") : t("offline.unavailable")}
          </Text>
        </GlassCard>

        {/* On-device model catalogue */}
        <Text
          style={{
            fontSize: 11,
            fontWeight: "600",
            color: colors.textMuted,
            letterSpacing: 0.5,
            paddingHorizontal: 4,
            paddingBottom: 8,
            fontFamily: "Inter_600SemiBold",
          }}
        >
          {t("offline.modelsHeader")}
        </Text>
        <GlassCard padding={0}>
          {ON_DEVICE_MODELS.map((m, i) => (
            <View
              key={m.id}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingHorizontal: 14,
                paddingVertical: 13,
                borderBottomWidth: i === ON_DEVICE_MODELS.length - 1 ? 0 : 1,
                borderBottomColor: "rgba(255,255,255,0.04)",
              }}
            >
              <Icon name="memory" size={18} color="#e0b6ff" />
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: "600",
                    color: colors.textPrimary,
                    fontFamily: "Inter_600SemiBold",
                  }}
                >
                  {m.label}
                  {m.id === DEFAULT_ON_DEVICE_MODEL.id ? `  ·  ${t("offline.defaultTag")}` : ""}
                </Text>
                <Text
                  style={{
                    fontSize: 11,
                    color: colors.textMuted,
                    marginTop: 2,
                    fontFamily: "Inter_400Regular",
                  }}
                >
                  {t("offline.downloadSize", { mb: m.sizeMb })}
                </Text>
              </View>
            </View>
          ))}
        </GlassCard>

        <Text
          style={{
            color: colors.textFaint,
            fontSize: 11,
            marginTop: 16,
            textAlign: "center",
            fontFamily: "Inter_400Regular",
            lineHeight: 16,
          }}
        >
          {t("offline.footer")}
        </Text>
      </ScrollView>
    </View>
  );
}
