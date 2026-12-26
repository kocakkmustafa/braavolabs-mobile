import { useEffect, useRef, useState } from "react";
import { Text } from "react-native";
import { useNavigation, usePathname, useRouter } from "expo-router";
import { useApprovalPhone } from "./ApprovalPhone";
import { Button } from "./Button";
import type { Approval } from "../lib/api";
import { bindApprovalTap } from "../lib/approvalTarget";
import { externalCopy } from "../lib/externalAutomationCopy";
import { askPhoneSite, canSignSite, siteOnlyNo } from "../lib/phoneSite";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { telegramCopy } from "../lib/telegramCopy";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

/** Why this card can only be refused here, or null. Drawn again when the session of this phone starts or ends. */
export function useOnlyNo(card: Approval): string | null {
  return siteOnlyNo(card, useApprovalPhone(), getAuthSessionSnapshot());
}

/** OTO-02: a site question that waits for this phone. Opening decides nothing; the site is read and signed on the approval screen. */
export function SiteQuestionButton({ card }: { card: Approval }) {
  const { colors } = useTheme();
  const t = useT();
  const phone = useApprovalPhone();
  const router = useRouter();
  const navigation = useNavigation();
  const onApproval = usePathname().startsWith("/approval/");
  const owner = useRef(getAuthSessionSnapshot());
  const [state, setState] = useState<"no" | "asking" | "notNow">("no");
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // The card says why (`useOnlyNo`); the password and the pairing are both in Settings.
  if (siteOnlyNo(card, phone, getAuthSessionSnapshot()) === "phone_password") return (
    <Button variant="primary" icon="key" fullWidth onPress={() => router.push("/settings")}>{telegramCopy("password")}</Button>
  );
  if (!canSignSite(card, phone, getAuthSessionSnapshot())) return null;

  const open = async () => {
    const snap = getAuthSessionSnapshot();
    if (state === "asking" || snap.generation !== owner.current.generation || !canSignSite(card, phone, snap)) return;
    setState("asking");
    const granted = await askPhoneSite(card.id, snap, phone);
    if (!mounted.current) return;
    if (!granted || !isAuthSessionCurrent(snap)) { setState("notNow"); return; }
    setState("no");
    // The person went somewhere else meanwhile: nothing opens over it. Asked again, the same grant comes back.
    if (!navigation.isFocused()) return;
    const tap = bindApprovalTap(granted, snap);
    if (!tap) return;
    const to = { pathname: "/approval/[id]", params: { id: granted, tap } } as const;
    if (onApproval) router.replace(to); else router.push(to);
  };
  return (
    <>
      {state === "notNow" ? (
        <Text accessibilityLiveRegion="polite" style={{ fontSize: 12.5, lineHeight: 18, color: colors.textSecondary }}>{t("approvals.waiting.site_not_now")}</Text>
      ) : null}
      <Button variant="primary" icon="key" fullWidth disabled={state === "asking"} loading={state === "asking"} onPress={() => void open()}>
        {externalCopy("signOnPhone")}
      </Button>
    </>
  );
}
