import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, Button, Platform, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { getAuthSessionSnapshot } from "../lib/store";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { remaining, verifyPreview, type Card, type ReviewSource } from "../lib/artifactPreview";
import { draftReviewCopy } from "../lib/draftReviewCopy";
import { drawnLines } from "../lib/bidi";
import { reordered, visible } from "../lib/visibleText";
import { computerReviewCopy } from "../lib/computerReviewCopy";
import { openArtifact, type ArtifactGrant } from "../lib/artifactDecision";
import type { ApprovalDecision } from "../lib/approvalDecision";

// Provided by DraftReviewPanel alone, from the authenticated phone session.
export const ArtifactSource = createContext<ReviewSource | ArtifactGrant | null>(null);
type Verified = NonNullable<Awaited<ReturnType<typeof verifyPreview>>>;
/** `onSending`: the person answered. `onAnswer`: what the server confirmed, null when it is not known, "unsent" when nothing left this
 * phone; also after this view is gone. `onUnavailable`: the text could not be read or checked, so nothing can be answered. */
type Answering = { onSending?: () => void; onAnswer?: (decision: ApprovalDecision | "unsent" | null) => void; onUnavailable?: () => void };

export function ArtifactPreview({ card, ...answering }: { card: Card } & Answering) {
  const context = useContext(ArtifactSource);
  const grant = context && "phone" in context ? context : null;
  const source = context && "response" in context ? context : null;
  const navigation = useNavigation();
  const { colors } = useTheme();
  const t = useT();
  const [result, setResult] = useState<{ source: ReviewSource; preview: Verified } | null>(null);
  useLayoutEffect(() => {
    setResult(null);
    if (!source || !navigation.isFocused() || AppState.currentState !== "active") return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
      active = false;
      clearTimeout(timer);
      setResult(null);
    };
    const off = navigation.addListener("blur", clear);
    const background = AppState.addEventListener("change", state => { if (state !== "active") clear(); });
    source.signal.addEventListener("abort", clear);
    void verifyPreview(source, card, getAuthSessionSnapshot).then(preview => {
      if (!preview || !active || !navigation.isFocused()) return;
      const ms = remaining(source, card, getAuthSessionSnapshot());
      if (!ms) return;
      timer = setTimeout(clear, ms);
      setResult({ source, preview });
    });
    return () => {
      active = false;
      clearTimeout(timer);
      source.signal.removeEventListener("abort", clear);
      background.remove();
      off();
    };
  }, [source, navigation, card]);

  if (grant) return <SignedReview grant={grant} card={card} {...answering} />;
  const preview = source && result?.source === source && remaining(source, card, getAuthSessionSnapshot())
    ? result.preview : null;
  if (!preview) return <Text style={{ color: colors.textSecondary }}>{t("drafts.previewUnavailable")}</Text>;
  return (
    <View style={{ gap: 8, marginTop: 12 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontWeight: "600" }}>
        {preview.kind} · {t("approvals.previewOnly")}
      </Text>
      <Text style={{ color: colors.textSecondary, writingDirection: "ltr" }}>{drawnLines(preview.revision)}</Text>
      <Text style={{ color: colors.textSecondary, writingDirection: "ltr" }}>SHA-256 {preview.digest}</Text>
      <Text style={{ color: colors.textPrimary, fontSize: 16, lineHeight: 24 }}>{drawnLines(preview.text, "auto")}</Text>
    </View>
  );
}

// The digest covers characters that show nothing. Lines, tabs and spaces stay as they are; the rest is named in its place.
const layout: Record<string, string> = { "↵": "", "⇥": "\t", "␣": " " };
const shown = (text: string) => visible(text).map(piece => piece.mark ? layout[piece.text] ?? piece.text : piece.text).join("");
// Each line left to right in the order it is signed. As in ComputerReview, the direction signs are ours: a text that has its own is refused.
const inOrder = (text: string) => shown(text).replace(/[^\n]+/g, line => `\u200e\u202d${line}\u202c`);

type Review = NonNullable<Awaited<ReturnType<typeof openArtifact>>>;
type Phase = "ready" | "sending" | "unknown" | ApprovalDecision;

function SignedReview({ grant, card, onSending, onAnswer, onUnavailable }: { grant: ArtifactGrant; card: Card } & Answering) {
  const navigation = useNavigation();
  const { colors } = useTheme();
  const t = useT();
  const [state, set] = useState<{ grant: ArtifactGrant; card: Card; review: Review; phase: Phase } | null>(null);
  const signing = useRef(false);
  const [opening, setOpening] = useState(true);
  const failed = useRef(onUnavailable);
  useEffect(() => { failed.current = onUnavailable; }, [onUnavailable]);
  useLayoutEffect(() => {
    if (!navigation.isFocused() || AppState.currentState !== "active") return;
    const view = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
      clearTimeout(timer);
      if (view.signal.aborted) return;
      view.abort();
      set(null);
    };
    const off = navigation.addListener("blur", clear);
    const background = AppState.addEventListener("change", status => {
      // Face ID makes iOS inactive for a moment. The app shield covers the text meanwhile.
      if (status !== "active" && !(signing.current && status === "inactive" && Platform.OS === "ios")) clear();
    });
    const ms = remaining({ ...grant, response: null }, card, getAuthSessionSnapshot());
    timer = setTimeout(clear, ms);
    void openArtifact(grant, card, getAuthSessionSnapshot, view.signal).then(review => {
      if (view.signal.aborted) return;
      setOpening(false);
      if (!review?.live() || !navigation.isFocused() || AppState.currentState !== "active") { failed.current?.(); return; }
      review.signal.addEventListener("abort", clear);
      set({ grant, card, review, phase: "ready" });
    });
    return () => {
      clearTimeout(timer);
      view.abort();
      off();
      background.remove();
    };
  }, [grant, card, navigation]);

  if (!state || state.grant !== grant || state.card !== card || !state.review.live())
    return <Text style={{ color: colors.textSecondary }}>{t(opening ? "common.loading" : "drafts.previewUnavailable")}</Text>;
  const { review, phase } = state;
  const { preview } = review;
  const submit = async (choice: ApprovalDecision) => {
    if (phase !== "ready" || !review.canSubmit() || !navigation.isFocused() || AppState.currentState !== "active") return;
    // decide consumes the grant synchronously before another press can run.
    signing.current = true;
    onSending?.();
    const pending = review.decide(choice);
    set(prev => prev?.review === review ? { ...prev, phase: "sending" } : prev);
    const receipt = await pending;
    signing.current = false;
    onAnswer?.(receipt?.decision ?? (review.posted() ? null : "unsent"));
    if (review.live()) set(prev => prev?.review === review ? { ...prev, phase: receipt?.decision ?? "unknown" } : prev);
  };
  return (
    <View style={{ gap: 8, marginTop: 12 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary }}>{draftReviewCopy(preview.kind === "PLAN" ? "plan" : "spec")}</Text>
      <Text style={{ color: colors.textSecondary, writingDirection: "ltr" }}>{drawnLines(preview.revision)}</Text>
      <Text style={{ color: colors.textSecondary, writingDirection: "ltr" }}>SHA-256 {preview.digest}</Text>
      <Text style={{ color: colors.textPrimary, fontSize: 16, lineHeight: 24 }}>{drawnLines(shown(preview.text), "auto")}</Text>
      {reordered(preview.text) && <>
        <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{computerReviewCopy("order")}</Text>
        <Text style={{ color: colors.textPrimary, fontSize: 16, lineHeight: 24, writingDirection: "ltr" }}>{inOrder(preview.text)}</Text>
      </>}
      {phase === "ready" ? <>
        <Button title={t("approvals.approve")} onPress={() => void submit("APPROVED")} />
        <Button title={t("approvals.reject")} onPress={() => void submit("REJECTED")} />
      </> : <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>
        {t(phase === "APPROVED" ? "approvals.approved" : phase === "REJECTED" ? "approvals.rejected" :
          phase === "sending" ? "common.loading" : "inbox.receipt.unverifiedHint")}
      </Text>}
    </View>
  );
}
