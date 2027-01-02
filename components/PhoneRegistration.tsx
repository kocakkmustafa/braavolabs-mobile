import { useCallback, useRef, useState } from "react";
import { AppState, NativeModules, Platform, Text } from "react-native";
import { randomUUID } from "expo-crypto";
import { useFocusEffect, useNavigation } from "expo-router";
import { draftReviewCopy } from "../lib/draftReviewCopy";
import { watchCopy } from "../lib/watchCopy";
import { useT } from "../lib/i18n";
import { openPhoneKey, type NativePhone, type PhoneBridge } from "../lib/phoneKey";
import { PAIRING_INTAKE } from "../lib/pairingIntake";
import { approvalPhone, useApprovalPhone } from "./ApprovalPhone";
import { PairingReview } from "./PairingReview";
import { Button } from "./Button";

function foreground(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const sub = AppState.addEventListener("change", check);
    function check() {
      if (!signal.aborted && AppState.currentState === "inactive" && Platform.OS === "ios") return;
      sub.remove();
      signal.removeEventListener("abort", check);
      if (signal.aborted || AppState.currentState !== "active") reject(new Error("Inactive"));
      else resolve();
    }
    signal.addEventListener("abort", check);
    check();
  });
}

export function PhoneRegistration({ generation }: { generation: number }) {
  const session = useApprovalPhone();
  const navigation = useNavigation();
  const t = useT();
  const [phone, setPhone] = useState<NativePhone | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const ready = useRef(false);
  const visit = useRef<AbortController | null>(null);
  const enrolled = session?.enrolled();
  useFocusEffect(useCallback(() => {
    if (!session || enrolled) return;
    const reset = () => {
      visit.current?.abort();
      visit.current = null;
      setBusy(false);
      setFailed(false);
      setPhone(null);
    };
    const sub = AppState.addEventListener("change", state => {
      // Once the review is mounted it owns the scanner and authentication lifecycle.
      if (state !== "active" && !ready.current) reset();
    });
    return () => { sub.remove(); reset(); ready.current = false; };
  }, [session, enrolled]));
  if (!PAIRING_INTAKE || !session?.active() || session.generation !== generation || enrolled) return null;
  if (phone?.signal === session.signal) return <PairingReview phone={phone} />;

  async function prepare() {
    if (!session || visit.current || !navigation.isFocused() || AppState.currentState !== "active" ||
        approvalPhone.read() !== session || session.enrolled()) return;
    const attempt = visit.current = new AbortController();
    setBusy(true);
    setFailed(false);
    try {
      const bridge: PhoneBridge = NativeModules.BraavoPhoneKey;
      if (!bridge || (Platform.OS !== "android" && Platform.OS !== "ios")) throw new Error("Unavailable");
      const key = await openPhoneKey(bridge, session, randomUUID().replaceAll("-", ""), attempt.signal,
        { proof: t("pair.send"), enroll: t("pair.enroll"), cancel: t("common.cancel"), stop: t("signedStop.sign"), watch: watchCopy("sign"), relay: t("sealed.sign"),
          approve: t("approvals.approve"), reject: t("approvals.reject"),
          approveDraft: draftReviewCopy("signApprove"), rejectDraft: draftReviewCopy("signReject"), rejectDraftWords: draftReviewCopy("signRejectWords") }, foreground);
      if (attempt.signal.aborted || approvalPhone.read() !== session || !session.active()) return;
      ready.current = true;
      setPhone(key);
    } catch {
      if (!attempt.signal.aborted) { visit.current = null; setFailed(true); }
    } finally {
      if (!attempt.signal.aborted) setBusy(false);
    }
  }
  return <>
    {failed && <Text role="alert">{t("common.error")}</Text>}
    <Button variant="ghost" loading={busy} onPress={prepare}>{t("pair.prepare")}</Button>
  </>;
}
