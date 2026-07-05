import { useEffect, useRef } from "react";
import { Animated, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import Svg, { Path as SvgPath } from "react-native-svg";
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

// Animated SVG Path — lets Animated.Value-driven colour strings drive fill/stroke
const AnimatedPath = Animated.createAnimatedComponent(SvgPath);

/**
 * Settings → Offline / On-device.
 *
 * Toggles the device-level `offlineMode` preference. The preference is wired
 * and persisted now; the actual on-device model binding ships with the
 * standalone EAS build (see docs/on-device-inference.md) — until then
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

  // Animated glow for the shield when offlineMode is on
  const glowAnim = useRef(new Animated.Value(offlineMode ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(glowAnim, {
      toValue: offlineMode ? 1 : 0,
      duration: 400,
      useNativeDriver: false,
    }).start();
  }, [offlineMode, glowAnim]);

  const shieldFill = glowAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ["rgba(20,23,31,0.60)", "rgba(59,130,246,0.12)"],
  });
  const shieldStroke = glowAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [colors.steelHighlight, colors.cobaltGlow],
  });
  const shieldGlow = glowAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 16],
  });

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
            <Animated.View
              style={{
                shadowColor: colors.cobaltGlow,
                shadowOpacity: glowAnim as unknown as number,
                shadowRadius: shieldGlow as unknown as number,
                shadowOffset: { width: 0, height: 0 },
              }}
            >
              <Svg width={88} height={102} viewBox="0 0 88 102">
                <AnimatedPath
                  d="M44 4 L80 18 V50 C80 76 64 92 44 98 C24 92 8 76 8 50 V18 Z"
                  fill={shieldFill as unknown as string}
                  stroke={shieldStroke as unknown as string}
                  strokeWidth={1.5}
                />
              </Svg>
            </Animated.View>

            <Text
              style={{
                fontFamily: "SpaceMono_400Regular",
                fontSize: 11,
                color:
                  offlineMode && available
                    ? colors.cyanBright
                    : colors.textSecondary,
                marginTop: 14,
                letterSpacing: 0.4,
              }}
            >
              {/* Only claim on-device when a native backend is actually
                  registered — otherwise requests still route via cloud. */}
              {offlineMode && available ? t("offline.statusLocal") : t("offline.statusCloud")}
            </Text>
          </View>

          {/* Divider */}
          <View
            style={{
              height: 1,
              backgroundColor: "rgba(35,40,51,0.5)",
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

        {/* Honest availability banner — the on-device backend only links
            into the standalone build; until then the preference is saved
            but requests keep routing via cloud. */}
        {!available && (
          <GlassCard
            tint="rgba(255,122,26,0.06)"
            borderColor="rgba(255,122,26,0.35)"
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
              {offlineMode ? t("offline.stillCloudRouting") : t("offline.unavailable")}
            </Text>
          </GlassCard>
        )}

        {/* On-device model catalogue */}
        {ON_DEVICE_MODELS.length > 0 && (
          <>
            <Text
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: colors.textFaint,
                letterSpacing: 0.5,
                paddingHorizontal: 4,
                paddingBottom: 8,
                fontFamily: "Inter_600SemiBold",
                textTransform: "uppercase",
              }}
            >
              {t("offline.modelsHeader")}
            </Text>
            <GlassCard padding={0} style={{ marginBottom: 16 }}>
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
                    borderBottomColor: "rgba(35,40,51,0.5)",
                  }}
                >
                  {/* Memory chip icon placeholder */}
                  <View
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      backgroundColor: "rgba(59,130,246,0.08)",
                      alignItems: "center",
                      justifyContent: "center",
                      borderWidth: 1,
                      borderColor: "rgba(59,130,246,0.18)",
                    }}
                  >
                    <Text
                      style={{
                        fontFamily: "SpaceMono_400Regular",
                        fontSize: 10,
                        color: colors.cyanLight,
                        letterSpacing: -0.5,
                      }}
                    >
                      AI
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 13.5,
                        fontWeight: "600",
                        color: colors.textPrimary,
                        fontFamily: "Inter_600SemiBold",
                      }}
                    >
                      {m.label}
                      {m.id === DEFAULT_ON_DEVICE_MODEL.id ? (
                        <Text
                          style={{
                            fontWeight: "400",
                            color: colors.cyanBright,
                            fontSize: 11.5,
                            fontFamily: "Inter_400Regular",
                          }}
                        >
                          {`  ·  ${t("offline.defaultTag")}`}
                        </Text>
                      ) : null}
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        color: colors.textFaint,
                        marginTop: 2,
                        fontFamily: "Inter_400Regular",
                      }}
                    >
                      {t("offline.downloadSize", { mb: m.sizeMb })}
                    </Text>
                  </View>
                  {/* availability dot */}
                  <View
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 4,
                      backgroundColor: available ? colors.cobaltGlow : colors.steelHighlight,
                    }}
                  />
                </View>
              ))}
            </GlassCard>
          </>
        )}

        {/* Footer note — mirrors .note from the mock */}
        <Text
          style={{
            fontFamily: "SpaceMono_400Regular",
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

