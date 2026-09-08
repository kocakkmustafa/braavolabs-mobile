import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Icon } from "./Icon";
import { useTheme } from "../lib/useTheme";
import { api } from "../lib/api";
import { useT } from "../lib/i18n";

/**
 * Email verification reminder.
 *
 * Soft gate — the user can use the app even with `emailVerifiedAt`
 * null, but Settings shows this card with a "Resend link" action so
 * the verification is one tap away.
 *
 * Hidden by default; the parent only mounts it when
 * `me.emailVerifiedAt == null`. OAuth-only signups (Apple/Google/
 * GitHub) come pre-verified so this never renders for them.
 */
export function EmailVerifyBanner({
  token,
  email,
}: {
  token: string;
  email: string;
}) {
  const { colors } = useTheme();
  const t = useT();
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">(
    "idle",
  );

  const handleResend = async () => {
    if (state === "sending") return;
    setState("sending");
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await api.resendVerifyEmail(token);
      setState("sent");
    } catch {
      setState("error");
    }
  };

  return (
    <View
      style={{
        marginBottom: 16,
        padding: 14,
        borderRadius: 14,
        backgroundColor: colors.selected,
        borderWidth: 1,
        borderColor: colors.glassBorder,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          marginBottom: 6,
        }}
      >
        <Icon name="mark_email_read" size={18} color={colors.warning} />
        <Text
          style={{
            color: colors.warning,
            fontSize: 13,
            fontWeight: "600",
            fontFamily: "Inter_600SemiBold",
          }}
        >
          {t("verifyBanner.title")}
        </Text>
      </View>
      <Text
        style={{
          fontSize: 12,
          color: colors.textSecondary,
          lineHeight: 18,
          fontFamily: "Inter_400Regular",
          marginBottom: 10,
        }}
      >
        {t("verifyBanner.body", { email })}
      </Text>
      <Pressable
        cssInterop={false}
        onPress={handleResend}
        disabled={state === "sending" || state === "sent"}
        style={({ pressed }) => ({
          alignSelf: "flex-start",
          paddingVertical: 6,
          paddingHorizontal: 12,
          borderRadius: 8,
          backgroundColor: colors.selected,
          borderWidth: 1,
          borderColor: colors.glassBorder,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Text
          style={{
            color: colors.warning,
            fontSize: 12,
            fontWeight: "600",
            fontFamily: "Inter_600SemiBold",
          }}
        >
          {state === "idle" && t("verifyBanner.cta")}
          {state === "sending" && t("verifyBanner.sending")}
          {state === "sent" && t("verifyBanner.sent")}
          {state === "error" && t("verifyBanner.error")}
        </Text>
      </Pressable>
    </View>
  );
}
