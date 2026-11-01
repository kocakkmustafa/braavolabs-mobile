import { useReducedMotion } from "../lib/useReducedMotion";
import { Modal, ScrollView, Text, View } from "react-native";
import { Button } from "./Button";
import { useT, useLocale } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { openExternalUrl } from "../lib/safeOpenUrl";
import { APPLE_ACCESS_REMOVAL_URL, dismissAccountDeletionNotice, useAccountDeletionNotice } from "../lib/accountDeletionNotice";

/** Rendered by login, so auth cleanup or repeated login redirects cannot lose it. */
export function AccountDeletionNotice() {
  const required = useAccountDeletionNotice((state) => state.appleAccessRemovalRequired);
  const t = useT();
  const locale = useLocale();
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  if (required === null) return null;
  const direction = locale === "ar" ? "rtl" : "ltr";
  return (
    <Modal transparent animationType={reduced ? "none" : "fade"} visible onRequestClose={dismissAccountDeletionNotice}>
      <View style={{ flex: 1, justifyContent: "center", padding: 24, backgroundColor: colors.overlay }}>
        <View accessibilityViewIsModal style={{ maxHeight: "85%", backgroundColor: colors.surface, borderRadius: 20, padding: 24 }}>
          <ScrollView contentContainerStyle={{ gap: 16 }}>
            <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 22, fontWeight: "700", writingDirection: direction, textAlign: locale === "ar" ? "right" : "left" }}>
              {t("deleteAccount.completedTitle")}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 15, lineHeight: 23, writingDirection: direction, textAlign: locale === "ar" ? "right" : "left" }}>
              {t(required ? "deleteAccount.appleAccessRemoval" : "deleteAccount.completedBody")}
            </Text>
            {required && (
              <Button fullWidth onPress={() => openExternalUrl(APPLE_ACCESS_REMOVAL_URL)}>
                {t("deleteAccount.appleAccessLink")}
              </Button>
            )}
            <Button fullWidth variant="ghost" onPress={dismissAccountDeletionNotice}>
              {t("deleteAccount.dismissResult")}
            </Button>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
