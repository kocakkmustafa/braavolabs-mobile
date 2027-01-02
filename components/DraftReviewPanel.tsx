import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { announceCommand } from "../lib/announceCommand";
import type { ApprovalDecision } from "../lib/approvalDecision";
import { waitingDraft, type WaitingDraft } from "../lib/draftReview";
import { draftReviewCopy } from "../lib/draftReviewCopy";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { useTheme } from "../lib/useTheme";
import { useT } from "../lib/i18n";
import { useApprovalPhone } from "./ApprovalPhone";
import { ArtifactPreview, ArtifactSource } from "./ArtifactPreview";

const POLL_MS = 4_000;
/** The computer sends an unanswered draft again when its time is over: so many polls its text stays without buttons. */
const GAP_POLLS = 5;
/** The time of this signature is over; the question itself can come again. */
const over = ({ grant }: WaitingDraft) => grant.serverNowMs + performance.now() - grant.requestStarted >= grant.expected.expiresAtMs;
type Shown = WaitingDraft & { stop: AbortController };
type Notice = "none" | "failed" | "sending" | "unsent" | "unknown" | ApprovalDecision;

/**
 * KOD-07: under the pairing controls. While this phone's session is live and the screen is in front it asks whether the linked
 * computer sent a plan or spec, shows all of it and lets the enrolled key sign the answer. One answer per draft; nothing is sent twice.
 */
export function DraftReviewPanel({ generation }: { generation: number }) {
  const { colors } = useTheme();
  const t = useT();
  const phone = useApprovalPhone();
  const linked = !!phone?.enrolled() && phone.generation === generation;
  const [shown, setShown] = useState<Shown | null>(null);
  const [notice, setNotice] = useState<Notice>("none");
  const current = useRef<Shown | null>(null);
  /** Drafts this screen already answered, with what is known about the answer. */
  const answered = useRef(new Map<string, Notice>());
  /** The key's own prompt makes iOS inactive: the draft must outlive that, and nothing else. */
  const signing = useRef(false);
  const gap = useRef(0);
  /** Words beside a rejection, until the server confirmed an answer: a cancelled signature or a new number loses none. */
  const reason = useRef<{ digest: string; text: string } | null>(null);

  const show = useCallback((next: Shown | null) => {
    gap.current = 0;
    if (current.current !== next) current.current?.stop.abort();
    current.current = next;
    setShown(next);
  }, []);

  useFocusEffect(useCallback(() => {
    if (!phone || !linked) return;
    const visit = new AbortController();
    let busy = false;
    const poll = async () => {
      const owner = getAuthSessionSnapshot();
      if (busy || signing.current || visit.signal.aborted || AppState.currentState !== "active" || owner.generation !== generation) return;
      busy = true;
      const stop = new AbortController();
      const leave = () => stop.abort();
      visit.signal.addEventListener("abort", leave);
      let kept = false;
      try {
        const next = await waitingDraft(owner, phone, stop.signal);
        // An answer started, or the screen or sign-in changed, while this was read.
        if (stop.signal.aborted || signing.current || !isAuthSessionCurrent(owner) || AppState.currentState !== "active") return;
        const id = next?.card.id;
        if (!next && current.current && over(current.current) && gap.current++ < GAP_POLLS) return;
        if (!next || !id) {
          show(null);
          setNotice(was => was === "failed" ? "none" : was);
        } else if (answered.current.has(id)) {
          show(null);
          setNotice(answered.current.get(id)!);
        } else if (current.current?.card.id !== id) {
          kept = true;
          show({ ...next, stop });
          setNotice("none");
        } else setNotice("none");
      } catch {
        // What is on the screen stays: its own time limit and every server check still hold.
        if (!stop.signal.aborted && !current.current) setNotice(was => was === "none" ? "failed" : was);
      } finally {
        busy = false;
        if (!kept) visit.signal.removeEventListener("abort", leave);
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    const sub = AppState.addEventListener("change", state => {
      if (state === "active") void poll();
      else if (!(signing.current && state === "inactive" && Platform.OS === "ios")) show(null);
    });
    return () => { visit.abort(); clearInterval(timer); sub.remove(); show(null); };
  }, [phone, linked, generation, show]));

  const say = useCallback((next: Notice) => {
    setNotice(next);
    // Android reads the live region below.
    if (Platform.OS === "ios" && next !== "none" && next !== "sending") announceCommand(draftReviewCopy(next));
  }, []);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const id = shown?.card.id;
  const onSending = useCallback(() => {
    if (!id) return;
    signing.current = true;
    answered.current.set(id, "unknown");
    setNotice("sending");
  }, [id]);
  const onAnswer = useCallback((decision: ApprovalDecision | "unsent" | null) => {
    if (!id) return;
    signing.current = false;
    const result = decision ?? "unknown";
    answered.current.set(id, result);
    if (decision === "APPROVED" || decision === "REJECTED") reason.current = null;
    if (!mounted.current) return;
    show(null);
    say(result);
  }, [id, show, say]);

  // Asked for again by the next poll, with a new grant.
  const onUnavailable = useCallback(() => {
    if (!mounted.current || current.current?.card.id !== id) return;
    show(null);
    setNotice("failed");
  }, [id, show]);

  if (!linked && (notice === "none" || notice === "failed")) return null;
  const line = shown ? null : notice === "none" ? draftReviewCopy("none") : draftReviewCopy(notice);
  return (
    <View style={{ gap: 10, marginBottom: 12 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontWeight: "600" }}>{draftReviewCopy("title")}</Text>
      {/* Stays mounted, so that a change of its text is read out. */}
      <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary }}>{line ?? draftReviewCopy("read")}</Text>
      {shown && <Text style={{ color: colors.textSecondary }}>{t("approvals.waiting.asLongAsOpen")}</Text>}
      {shown && (
        <ArtifactSource.Provider value={shown.grant}>
          <ArtifactPreview key={`${shown.grant.expected.sessionId}:${shown.grant.expected.kind}:${shown.grant.expected.digest}`} keepText reason={reason} card={shown.card} onSending={onSending} onAnswer={onAnswer} onUnavailable={onUnavailable} />
        </ArtifactSource.Provider>
      )}
    </View>
  );
}
