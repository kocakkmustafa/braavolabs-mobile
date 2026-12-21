import { useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Button } from "./Button";
import { useTheme } from "../lib/useTheme";
import { radii } from "../lib/theme";
import { getAuthSessionSnapshot } from "../lib/store";
import { verifyOwner } from "../lib/useTabApprovalDecision";
import { externalCopy } from "../lib/externalAutomationCopy";
import {
  UNKNOWN_HEALTH, buildDecisionBody, fetchHealth, postExternalDecision, readApprovalStatus, resolveUncertain, sendDecision,
  type ExternalControlView, type HealthView, type Resolved,
} from "../lib/externalAutomation";

type Phase =
  | { k: "idle" } | { k: "sending" } | { k: "need_reason" }
  | { k: "done"; r: "approved" | "rejected" | "expired" | "refused" | "uncertain" | "not_recorded" };

/** MOB-14 (flag-gated by the caller): health of the connection plus the RETRY/STOP decision for one execution. */
export function ExternalAutomationPanel({ view, onSettled }: { view: ExternalControlView; onSettled: () => void }) {
  const { colors } = useTheme();
  const [health, setHealth] = useState<HealthView>(UNKNOWN_HEALTH);
  const [reason, setReason] = useState("");
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const busy = useRef(false); // one POST per tap; no double submit while one is in flight
  const owner = useRef(getAuthSessionSnapshot());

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

  const settle = (r: Resolved | { state: "refused" } ) => {
    if (r.state === "recorded") setPhase({ k: "done", r: r.decision === "APPROVED" ? "approved" : "rejected" });
    else if (r.state === "expired") setPhase({ k: "done", r: "expired" });
    else if (r.state === "refused") setPhase({ k: "done", r: "refused" });
    else if (r.state === "not_recorded") setPhase({ k: "done", r: "not_recorded" });
    else setPhase({ k: "done", r: "uncertain" });
  };

  // Read-only: looks at the approval again. Never sends a decision.
  const recheck = async () => {
    const snap = getAuthSessionSnapshot();
    if (busy.current || !snap.token || snap.generation !== owner.current.generation) return;
    busy.current = true;
    try {
      const final = await resolveUncertain(() => readApprovalStatus(snap.token as string, view.approvalId));
      // Second look still PENDING: the server guards single use, so the person may decide again on a fresh review.
      if (final.state === "not_recorded") { setPhase({ k: "idle" }); onSettled(); return; }
      settle(final);
      if (final.state === "recorded" || final.state === "expired") onSettled();
    } finally { busy.current = false; }
  };

  const submit = async (decision: "APPROVED" | "REJECTED") => {
    if (busy.current) return;
    const body = buildDecisionBody(view, decision, reason);
    if (!body) { setPhase({ k: "need_reason" }); return; }
    const snap = getAuthSessionSnapshot();
    if (!snap.token || snap.generation !== owner.current.generation) return;
    busy.current = true;
    try {
      if (decision === "APPROVED" && !(await verifyOwner())) { setPhase({ k: "idle" }); return; }
      if (getAuthSessionSnapshot().generation !== owner.current.generation) { setPhase({ k: "idle" }); return; }
      setPhase({ k: "sending" });
      const out = await sendDecision(() => postExternalDecision(snap.token as string, view.approvalId, body), decision);
      let final: Resolved | { state: "refused" };
      if (out.state === "uncertain") {
        // One read, never a second send.
        final = await resolveUncertain(() => readApprovalStatus(snap.token as string, view.approvalId));
      } else final = out;
      settle(final);
      // Keep the card (and its UNCERTAIN note) on screen unless the server shows the approval closed.
      // not_recorded also reloads the list so a stale review (409) returns fresh; the card keeps its "unknown" note.
      if (final.state === "recorded" || final.state === "expired" || final.state === "not_recorded") onSettled();
    } finally { busy.current = false; }
  };

  const verdictColor = health.verdict === "OK" ? colors.text3 : colors.errorTone;
  const done = phase.k === "done" ? phase.r : null;
  const doneKey = done === "approved" ? "approved" : done === "rejected" ? "rejected" : done === "expired" ? "expired"
    : done === "refused" ? "refused" : "uncertain";
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <View accessibilityLiveRegion="polite" style={{ padding: 10, borderRadius: radii.sm, gap: 4 }}>
        <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 13, color: colors.textPrimary }}>
          {externalCopy(view.action === "RETRY" ? "retry" : "stop")}
        </Text>
        <Text style={{ fontSize: 12, color: colors.textSecondary }} numberOfLines={1}>{view.targetId}</Text>
        <Text style={{ fontSize: 12.5, color: verdictColor }}>{externalCopy(health.verdict)}</Text>
        {health.basis === "started" ? <Text style={{ fontSize: 12, color: colors.textSecondary }}>{externalCopy("started")}</Text> : null}
        {health.pollError ? <Text style={{ fontSize: 12, color: colors.textSecondary }}>{externalCopy("pollError")}</Text> : null}
      </View>
      {done ? (
        <View accessibilityLiveRegion="polite" style={{ padding: 10, borderRadius: radii.sm, gap: 4 }}>
          <Text style={{ fontSize: 13, color: done === "uncertain" ? colors.errorTone : colors.textPrimary }}>{externalCopy(doneKey)}</Text>
          {done === "approved" || done === "uncertain" ? <Text style={{ fontSize: 12, color: colors.textSecondary }}>{externalCopy("unconfirmed")}</Text> : null}
          {done === "uncertain" ? (
            <Button variant="ghost" onPress={() => void recheck()} disabled={busy.current}>{externalCopy("check")}</Button>
          ) : null}
        </View>
      ) : (
        <>
          {view.needsReason ? (
            <TextInput
              value={reason} onChangeText={setReason} multiline maxLength={4000} editable={phase.k !== "sending"}
              placeholder={externalCopy("reason")} placeholderTextColor={colors.textSecondary}
              accessibilityLabel={externalCopy("reason")}
              style={{ minHeight: 64, padding: 10, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.textSecondary, color: colors.textPrimary }}
            />
          ) : null}
          {phase.k === "need_reason" ? <Text style={{ fontSize: 12.5, color: colors.errorTone }}>{externalCopy("reasonNeeded")}</Text> : null}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button variant={view.action === "STOP" ? "danger" : "primary"} icon="check" style={{ flex: 1 }} fullWidth
              disabled={phase.k === "sending"} onPress={() => void submit("APPROVED")}>
              {phase.k === "sending" ? externalCopy("sending") : externalCopy("approve")}
            </Button>
            <Button variant="ghost" icon="close" style={{ flex: 1 }} fullWidth
              disabled={phase.k === "sending"} onPress={() => void submit("REJECTED")}>
              {externalCopy("reject")}
            </Button>
          </View>
        </>
      )}
    </View>
  );
}
