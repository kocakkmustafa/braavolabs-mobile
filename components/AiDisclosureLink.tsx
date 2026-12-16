import { Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Icon } from "./Icon";
import { useTheme } from "../lib/useTheme";
import { useT } from "../lib/i18n";
import { useNavigation } from "expo-router";
import { useDisclosureLink } from "../lib/useDisclosureLink";

/**
 * AI-usage disclosure link.
 *
 * Apple's Nov 2025 App Review update (Guideline 5.1.2(i)) requires
 * apps that share user input with third-party generative-AI providers
 * to disclose this prominently on entry to the experience — i.e. the
 * auth screens, not buried in a privacy doc.
 *
 * Tap opens braavolabs.com/privacy in the in-app browser (via the
 * hostname-allowlisted opener), which has the AI-handling section.
 *
 * Visual weight is deliberately low — small caption-style row below
 * the sign-in form, not a hard banner. The goal is disclosure, not
 * friction.
 */
export function AiDisclosureLink({ onOpenPrivacy }: { onOpenPrivacy?: () => Promise<void> } = {}) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const t = useT();
  const { openPrivacy } = useDisclosureLink(useNavigation());
  return (
    <Pressable
      cssInterop={false}
      onPress={onOpenPrivacy ?? openPrivacy}
      accessibilityRole="link"
      accessibilityLabel={t("auth.aiDisclosure")}
      style={({ pressed }) => ({
        marginTop: 18,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
        }}
      >
        <Icon name="auto_awesome" size={12} color={colors.textMuted} />
        <Text
          key={Platform.OS === "android" ? `ai-disclosure-${fontScale}` : undefined}
          style={{
            fontSize: 11,
            color: colors.textMuted,
            fontFamily: "Inter_400Regular",
            textAlign: "center",
          }}
        >
          {t("auth.aiDisclosure")}
        </Text>
      </View>
    </Pressable>
  );
}
