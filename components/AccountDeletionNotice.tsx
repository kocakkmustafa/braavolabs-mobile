import { useReducedMotion } from "../lib/useReducedMotion";
import { useEffect, useRef } from "react";
import { Alert, Modal, ScrollView, Text, View } from "react-native";
import { Button } from "./Button";
import { useT, useLocale } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { openExternalUrl } from "../lib/safeOpenUrl";
import { APPLE_ACCESS_REMOVAL_URL, dismissAccountDeletionNotice, useAccountDeletionNotice } from "../lib/accountDeletionNotice";

/** Rendered by login, so auth cleanup or repeated login redirects cannot lose it. */
export function AccountDeletionNotice() {
  const notice = useAccountDeletionNotice((state) => state);
  const required = notice.appleAccessRemovalRequired;
  const attempt = useRef<{ owner: typeof notice; pending: boolean } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const t = useT();
  const locale = useLocale();
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  if (required === null) return null;
  // A new notice can have the same boolean outcome. Compare the store
  // snapshot so a detached action cannot dismiss or reopen its successor.
  const current = () => mounted.current && useAccountDeletionNotice.getState() === notice;
  const dismiss = () => { if (current()) dismissAccountDeletionNotice(); };
  const openHelp = async () => {
    if (!required || !current() || (attempt.current?.owner === notice && attempt.current.pending)) return;
    const request = { owner: notice, pending: true };
    attempt.current = request;
    try {
      const opened = await openExternalUrl(APPLE_ACCESS_REMOVAL_URL);
      if (opened || !current()) return;
      Alert.alert(t("deleteAccount.appleAccessLink"), t("common.linkFailed"), [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("common.retry"), onPress: () => {
          if (attempt.current === request) return openHelp();
        } },
      ]);
    } finally {
      request.pending = false;
    }
  };
  const direction = locale === "ar" ? "rtl" : "ltr";
  return (
    <Modal transparent animationType={reduced ? "none" : "fade"} visible onRequestClose={dismiss}>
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
              <Button fullWidth onPress={openHelp}>
                {t("deleteAccount.appleAccessLink")}
              </Button>
            )}
            <Button fullWidth variant="ghost" onPress={dismiss}>
              {t("deleteAccount.dismissResult")}
            </Button>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
