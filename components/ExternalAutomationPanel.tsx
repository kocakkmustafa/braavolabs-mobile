import { useEffect, useRef, useState } from "react";
import { AppState, Alert, Platform, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useNavigation, usePathname, useRouter } from "expo-router";
import { useApprovalPhone } from "./ApprovalPhone";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";
import { ExactText } from "./ExactText";
import { useTheme } from "../lib/useTheme";
import { radii } from "../lib/theme";
import { buttonRow } from "../lib/buttonRow";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { announceCommand } from "../lib/announceCommand";
import { decisionKey, holdControl, letGoOfKnown, readDecision, reasonDrafts, useDecision, writeDecision, type DecisionPhase, type HeldControl } from "../lib/externalDecisionState";
import { verifyOwner } from "../lib/useTabApprovalDecision";
import { t } from "../lib/i18n";
import { useKeptText } from "../lib/useKeptText";
import { externalCopy } from "../lib/externalAutomationCopy";
import { decisionHint } from "../lib/decisionSpeech";
import { onlyNoOf, blockedKey, decideCard, type OpenableCard } from "../lib/approvalOpen";
import { api, OfflineBlockedError, type Approval } from "../lib/api";
import { NOT_ALLOWED } from "../lib/approvalDecisionFlow";
import { bindApprovalTap } from "../lib/approvalTarget";
import { askPhoneControl, canSignControl } from "../lib/phoneControl";
import {
  UNKNOWN_HEALTH, buildDecisionBody, externalControlView, fetchHealth, postExternalDecision, readApprovalStatus, resolveUncertain, sendDecision,
  type ExternalControlView, type HealthView, type Resolved,
} from "../lib/externalAutomation";

const ACTION_COPY = { PAUSE: "pause", RESUME: "resume", RETRY: "retry", STOP: "stop" } as const;

/** MOB-14 (flag-gated by the caller): health of the connection plus the decision of one pinned control. */
export function ExternalAutomationPanel({ view, card, onSettled }: { view: ExternalControlView; card: Approval; onSettled: () => void }) {
  const { colors } = useTheme();
  const [health, setHealth] = useState<HealthView>(UNKNOWN_HEALTH);
  const owner = useRef(getAuthSessionSnapshot());
  // Outside the card: it is taken away and drawn again while Face ID is in front.
  const key = decisionKey(owner.current.generation, view.approvalId);
  const phase = useDecision(key);
  const [reason, setReason] = useState(() => reasonDrafts.get(key) ?? "");
  const writeReason = (text: string) => { reasonDrafts.set(key, text); setReason(text); };
  useKeptText(`external:${view.approvalId}`, reason, writeReason);
  const phone = useApprovalPhone();
  const router = useRouter();
  const navigation = useNavigation();
  const onApproval = usePathname().startsWith("/approval/");
  const [signing, setSigning] = useState<"no" | "asking" | "unavailable">("no");
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // What was said about a yes that was not sent belongs to this visit; next time the control is read and opened again.
  useEffect(() => navigation.addListener("blur", () => { if (readDecision(key).k === "look") writeDecision(key, { k: "idle" }); }), [navigation, key]);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const shownCard = useRef(card);
  shownCard.current = card;
  const setPhase = (next: DecisionPhase) => {
    writeDecision(key, next);
    if (next.k === "done" && next.r === "uncertain") holdControl(owner.current.generation, view, shownCard.current);
    // Android reads the live regions below.
    const line = next.k === "need_reason" ? externalCopy("reasonNeeded") : next.k === "unverified" ? t("approvals.decideFailed") : next.k === "look" ? t(next.say)
      : next.k === "done" ? externalCopy(next.r) : null;
    if (line && Platform.OS === "ios" && isAuthSessionCurrent(owner.current)) announceCommand(line);
  };
  /** One request at a time for this approval, whichever card asks. */
  const busy = () => { const { k } = readDecision(key); return k === "sending" || k === "checking"; };

  useEffect(() => {
    let live = true;
    const token = getAuthSessionSnapshot().token;
    if (!token) return;
    const read = () => void fetchHealth(token, view.connectionId).then(h => { if (live) setHealth(h); });
    read();
    // An old read must never keep saying OK: re-read every minute (a failed read becomes UNKNOWN).
    const timer = setInterval(read, 60_000);
    return () => { live = false; clearInterval(timer); };
  }, [view.connectionId]);

  const settle = (r: Resolved | { state: "refused"; seat?: true }) => {
    if (r.state === "recorded" || r.state === "expired") reasonDrafts.delete(key);
    if (r.state === "recorded") setPhase({ k: "done", r: r.decision === "APPROVED" ? "approved" : "rejected" });
    else if (r.state === "expired") setPhase({ k: "done", r: "expired" });
    else if (r.state === "refused" && r.seat) setPhase({ k: "look", say: "approvals.err.seat" });
    else if (r.state === "refused") setPhase({ k: "done", r: "refused" });
    else setPhase({ k: "done", r: "uncertain" });
  };

  // Read-only: looks at the approval again. Never sends a decision.
  const recheck = async () => {
    const snap = getAuthSessionSnapshot();
    if (busy() || !snap.token || snap.generation !== owner.current.generation) return;
    setPhase({ k: "checking" });
    try {
      const final = await resolveUncertain(() => readApprovalStatus(snap.token as string, view.approvalId));
      // Second look still PENDING: the server guards single use, so the person may decide again on a fresh review.
      if (final.state === "not_recorded") { setPhase({ k: "idle" }); settled.current(); return; }
      settle(final);
      if (final.state === "recorded" || final.state === "expired") settled.current();
    } finally { if (busy()) setPhase({ k: "done", r: "uncertain" }); }
  };

  const submit = async (decision: "APPROVED" | "REJECTED") => {
    if (busy()) return;
    if (!buildDecisionBody(view, decision, reason)) { setPhase({ k: "need_reason" }); return; }
    const snap = getAuthSessionSnapshot();
    if (!snap.token || snap.generation !== owner.current.generation) return;
    setPhase({ k: "sending" });
    let sent = false;
    // Opening takes a moment. The owner check never comes up over another screen, and a yes is not sent from there.
    let left = false;
    const offBlur = navigation.addListener("blur", () => { left = true; });
    const background = AppState.addEventListener("change", state => { if (state === "background") left = true; });
    const away = () => decision === "APPROVED" && (left || !navigation.isFocused());
    const notSent = () => { setPhase({ k: "look", say: "approvals.waiting.openAgain" }); return "stopped" as const; };
    try {
      // A yes opens the control first: what is sent is what the server showed then, and only if it reads like this card.
      const answer = await decideCard<OpenableCard, Awaited<ReturnType<typeof sendDecision>> | "stopped">(card, decision,
        (id, shown) => api.openApproval(snap.token as string, id, shown, { canReplayAfterRefresh: () => false }),
        async (now, window) => {
          const opened = window ? externalControlView(now as Approval) : view;
          const body = opened && buildDecisionBody(opened, decision, reason);
          if (away()) return notSent();
          if (!body || (decision === "APPROVED" && !(await verifyOwner()))) { setPhase({ k: "unverified" }); return "stopped"; }
          if (getAuthSessionSnapshot().generation !== owner.current.generation) return "stopped";
          if (away()) return notSent();
          sent = true;
          // It throws only when the server said that nothing was sent; what the second opening answers is about a card still undecided by us.
          return sendDecision(() => postExternalDecision(snap.token as string, view.approvalId, window ? { ...body, window } : body), decision)
            .catch((e: unknown) => { sent = false; throw e; });
        }).catch((e: unknown) => {
        // The opening failed: nothing was sent. The person's own setting, decided elsewhere or no connection; the list says which.
        if (!sent) { setPhase(e instanceof OfflineBlockedError ? { k: "look", say: NOT_ALLOWED } : { k: "unverified" }); settled.current(); }
        return null;
      });
      if (!answer) return;
      if (answer.kind === "look") {
        if (answer.closed) { setPhase({ k: "idle" }); Alert.alert(t("tab.approvals"), t(answer.say)); }
        // Reading the list again would take the reason away before it is read: with only a no left, the card stays as it is.
        else if (answer.card.onlyNo) { setPhase({ k: "look", say: answer.say, onlyNo: shownCard.current }); return; }
        else setPhase({ k: "look", say: answer.say });
        settled.current();
        return;
      }
      const out = answer.result;
      if (out === "stopped") return;
      let final: Resolved | { state: "refused"; seat?: true };
      if (out.state === "uncertain") {
        // One read, never a second send.
        final = await resolveUncertain(() => readApprovalStatus(snap.token as string, view.approvalId));
        if (final.state === "not_recorded" && out.conflict) final = { state: out.conflict === "expired" ? "expired" : "refused" };
      } else final = out;
      settle(final);
      // The list is read again after every known answer: a refused review comes back fresh. The note is kept outside the
      // card. An unknown result keeps its card, because only the card can check it.
      if (final.state !== "uncertain") settled.current();
    } finally { offBlur(); background.remove(); if (busy()) setPhase(sent ? { k: "done", r: "uncertain" } : { k: "idle" }); }
  };

  // OTO-02: the phone's own key. Asking decides nothing; the review and the signature are on the approval screen.
  const sign = async () => {
    const snap = getAuthSessionSnapshot();
    if (busy() || signing === "asking" || snap.generation !== owner.current.generation || !canSignControl(view, phone, snap)) return;
    setSigning("asking");
    const granted = await askPhoneControl(view, snap, phone);
    if (!mounted.current) return;
    if (!granted || busy() || !isAuthSessionCurrent(snap)) { setSigning("unavailable"); return; }
    setSigning("no");
    // The person went somewhere else meanwhile: nothing opens over it. Asked again, the same grant comes back.
    if (!navigation.isFocused()) return;
    const tap = bindApprovalTap(granted, snap);
    if (!tap) return;
    // The new review ends the link of the screen it was asked from, so that screen is not kept behind it.
    const to = { pathname: "/approval/[id]", params: { id: granted, tap } } as const;
    if (onApproval) router.replace(to); else router.push(to);
  };

  const verdictColor = health.verdict === "OK" ? colors.text3 : colors.errorTone;
  const checking = phase.k === "checking";
  const look = phase.k === "look" && (!phase.onlyNo || phase.onlyNo === card) ? phase : null;
  const answered = checking ? "uncertain" : phase.k === "done" ? phase.r : null;
  // A definite no is no end: it is said, and the person may decide again.
  const done = answered === "refused" ? null : answered;
  const note = answered === "refused" ? externalCopy("refused") : phase.k === "need_reason" ? externalCopy("reasonNeeded")
    : phase.k === "unverified" ? t("approvals.decideFailed") : look ? t(look.say) : onlyNoOf(card) ? t(blockedKey(onlyNoOf(card)!)) : null;
  const onlyNo = !!onlyNoOf(card) || !!look?.onlyNo;
  // With the text shown while sending: a press must not move the other button.
  const { fontScale, width } = useWindowDimensions();
  const { below, labelSize } = buttonRow([externalCopy("approve"), externalCopy("sending"), externalCopy("reject")], true, width, fontScale);
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <View accessibilityLiveRegion="polite" style={{ padding: 10, borderRadius: radii.sm, gap: 4 }}>
        <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 13, color: colors.textPrimary }}>
          {externalCopy(ACTION_COPY[view.action])}
        </Text>
        <ExactText dir="ltr" line text={view.targetId} style={{ fontSize: 12, lineHeight: 17, color: colors.textSecondary }} />
        <Text style={{ fontSize: 12.5, color: verdictColor }}>{externalCopy(health.verdict)}</Text>
        {health.basis === "started" ? <Text style={{ fontSize: 12, color: colors.textSecondary }}>{externalCopy("started")}</Text> : null}
        {health.pollError ? <Text style={{ fontSize: 12, color: colors.textSecondary }}>{externalCopy("pollError")}</Text> : null}
      </View>
      {done ? (
        <View accessibilityLiveRegion="polite" style={{ padding: 10, borderRadius: radii.sm, gap: 4 }}>
          <Text style={{ fontSize: 13, color: done === "uncertain" ? colors.errorTone : colors.textPrimary }}>{externalCopy(done)}</Text>
          {done === "approved" || done === "uncertain" ? <Text style={{ fontSize: 12, color: colors.textSecondary }}>{externalCopy("unconfirmed")}</Text> : null}
          {done === "uncertain" ? (
            <Button variant="ghost" onPress={() => void recheck()} disabled={checking} loading={checking}>{externalCopy("check")}</Button>
          ) : null}
        </View>
      ) : (
        <>
          {view.needsReason ? (
            <TextInput
              value={reason} onChangeText={writeReason} multiline maxLength={4000} editable={phase.k !== "sending"}
              placeholder={externalCopy("reason")} placeholderTextColor={colors.textSecondary}
              accessibilityLabel={externalCopy("reason")}
              style={{ minHeight: 64, padding: 10, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.textSecondary, color: colors.textPrimary }}
            />
          ) : null}
          {note ? <Text accessibilityLiveRegion="polite" style={{ fontSize: 12.5, color: colors.errorTone }}>{note}</Text> : null}
          <View testID="control-buttons" style={{ flexDirection: below ? "column" : "row", gap: 8 }}>
            {onlyNo ? null : <Button variant={view.action === "STOP" ? "danger" : "primary"} icon="check" style={below ? undefined : { flex: 1 }} labelSize={labelSize} fullWidth
              disabled={phase.k === "sending"} onPress={() => void submit("APPROVED")} accessibilityHint={decisionHint(card, "APPROVED")}>
              {phase.k === "sending" ? externalCopy("sending") : externalCopy("approve")}
            </Button>}
            <Button variant="ghost" icon="close" style={below ? undefined : { flex: 1 }} labelSize={labelSize} fullWidth
              disabled={phase.k === "sending"} onPress={() => void submit("REJECTED")} accessibilityHint={decisionHint(card, "REJECTED")}>
              {externalCopy("reject")}
            </Button>
          </View>
          {signing === "unavailable" ? (
            <Text accessibilityLiveRegion="polite" style={{ fontSize: 12.5, color: colors.textSecondary }}>{externalCopy("signUnavailable")}</Text>
          ) : canSignControl(view, phone, getAuthSessionSnapshot()) ? (
            <Button variant="ghost" icon="key" fullWidth disabled={phase.k === "sending" || signing === "asking"} loading={signing === "asking"} onPress={() => void sign()}>
              {externalCopy("signOnPhone")}
            </Button>
          ) : null}
        </>
      )}
    </View>
  );
}

/** Controls with an unknown answer whose card the list does not bring any more (lib/externalDecisionState.ts). */
export function HeldControls({ controls, onSettled }: { controls: readonly HeldControl[]; onSettled: () => void }) {
  const navigation = useNavigation();
  useEffect(() => navigation.addListener("blur", letGoOfKnown), [navigation]);
  return (
    <>
      {controls.map(({ key, view, card }) => (
        <GlassCard key={key}>
          {card.description ? <ExactText text={card.description} style={{ fontSize: 13, lineHeight: 18 }} /> : null}
          <ExternalAutomationPanel view={view} card={card} onSettled={onSettled} />
        </GlassCard>
      ))}
    </>
  );
}
