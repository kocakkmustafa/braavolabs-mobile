import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Modal, Platform, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { Button } from "./Button";
import { showAccountDeletionNotice } from "../lib/accountDeletionNotice";
import { api, ApiError } from "../lib/api";
import { closedAccountOwner, dismissClosedAccount, useClosedAccount } from "../lib/closedAccount";
import { useLocale, useT } from "../lib/i18n";
import { exportPersonalData, type NextPart } from "../lib/personalExport";
import { useReducedMotion } from "../lib/useReducedMotion";
import { useTheme } from "../lib/useTheme";

/** Why the account is closed, and the two things that stay open: export the data, delete the account. */
export function ClosedAccountNotice() {
  const { open, pass } = useClosedAccount((state) => state);
  // A new pass starts with fresh controls: nothing of an earlier person stays on the screen.
  return open ? <ClosedAccountDialog key={pass ?? ""} pass={pass} /> : null;
}

export function ClosedAccountDialog({ pass }: { pass: string | null }) {
  const t = useT();
  const locale = useLocale();
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const work = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<"export" | "delete" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [expired, setExpired] = useState(false);
  const [next, setNext] = useState<NextPart | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => () => work.current?.abort(), []);

  const text = { writingDirection: locale === "ar" ? "rtl" : "ltr", textAlign: locale === "ar" ? "right" : "left" } as const;
  const part = next?.part ?? 1;
  const usable = !!pass && !expired;

  function say(value: string) {
    setMessage(value);
    // TalkBack uses the live region below; VoiceOver needs an explicit announcement.
    if (value && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(value);
  }

  async function exportData() {
    if (!pass || work.current) return;
    const controller = new AbortController();
    work.current = controller;
    setBusy("export");
    say(t("export.progress", { part }));
    const result = await exportPersonalData(closedAccountOwner(pass), controller.signal, next ?? undefined, true);
    if (controller.signal.aborted) return;
    work.current = null;
    setBusy(null);
    if (typeof result === "object") {
      setNext(result);
      say(`${t("export.partDone", { part })} ${t("export.more")}`);
    } else if (result === "passEnded") {
      setExpired(true);
      say(t("closedAccount.expired"));
    } else {
      if (result === "expired" || result === "complete") setNext(null);
      say(t(`export.${result}`, { part }));
    }
  }

  async function deleteAccount() {
    if (!pass || work.current) return;
    const controller = new AbortController();
    work.current = controller;
    setBusy("delete");
    say(t("closedAccount.deleting"));
    try {
      const result = await api.deleteClosedAccount(pass);
      if (controller.signal.aborted) return;
      dismissClosedAccount();
      // The sign-in screen shows the outcome, including access that Apple still lists.
      showAccountDeletionNotice(result.appleAccessRemovalRequired === true);
      router.replace("/(auth)/login");
    } catch (error) {
      if (controller.signal.aborted) return;
      work.current = null;
      setBusy(null);
      setConfirming(false);
      const ended = error instanceof ApiError && error.status === 401;
      setExpired(ended);
      say(t(ended ? "closedAccount.expired" : "closedAccount.failed"));
    }
  }

  // A deletion on its way is not abandoned by the back gesture: its outcome must be seen.
  const close = () => { if (busy !== "delete") dismissClosedAccount(); };

  return (
    <Modal transparent animationType={reduced ? "none" : "fade"} visible onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: "center", padding: 24, backgroundColor: colors.overlay }}>
        <View accessibilityViewIsModal style={{ maxHeight: "85%", backgroundColor: colors.surface, borderRadius: 20, padding: 24 }}>
          <ScrollView contentContainerStyle={{ gap: 16 }}>
            <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 22, fontWeight: "700", ...text }}>
              {t("closedAccount.title")}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: 15, lineHeight: 23, ...text }}>{t("closedAccount.body")}</Text>
            {!pass && (
              <Text style={{ color: colors.textSecondary, fontSize: 15, lineHeight: 23, ...text }}>{t("closedAccount.signInFirst")}</Text>
            )}
            {confirming && !busy && (
              <Text accessibilityRole="alert" style={{ color: colors.textPrimary, fontSize: 15, lineHeight: 23, ...text }}>
                {t("closedAccount.deleteConfirm")}
              </Text>
            )}
            <Text accessible={!!message} accessibilityLiveRegion="polite"
              style={{ color: colors.textPrimary, fontSize: 15, lineHeight: 23, ...text, ...(message ? {} : { height: 0 }) }}>
              {message}
            </Text>
            {usable && !confirming && (
              <>
                {Platform.OS !== "web" && (
                  <Button fullWidth onPress={exportData} loading={busy === "export"} disabled={busy === "delete"}>
                    {next ? t("export.next", { part }) : t("export.title")}
                  </Button>
                )}
                <Button fullWidth variant="danger" disabled={!!busy} onPress={() => { say(""); setConfirming(true); }}>
                  {t("closedAccount.delete")}
                </Button>
              </>
            )}
            {usable && confirming && (
              <>
                <Button fullWidth variant="danger" loading={busy === "delete"} onPress={deleteAccount}>
                  {t("closedAccount.deleteYes")}
                </Button>
                <Button fullWidth variant="ghost" disabled={!!busy} onPress={() => setConfirming(false)}>
                  {t("common.cancel")}
                </Button>
              </>
            )}
            {!confirming && (
              <Button fullWidth variant="ghost" onPress={close}>{t("closedAccount.back")}</Button>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
