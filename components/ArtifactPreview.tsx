import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, Platform, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import { getAuthSessionSnapshot } from "../lib/store";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";
import { cleanWords, saysSomething, WORDS_MAX, wordsLength } from "../lib/reviewWords";
import { remaining, verifyPreview, type Card, type ReviewSource } from "../lib/artifactPreview";
import { announceCommand } from "../lib/announceCommand";
import { draftReviewCopy } from "../lib/draftReviewCopy";
import { drawnLines } from "../lib/bidi";
import { openArtifact, type ArtifactGrant } from "../lib/artifactDecision";
import type { ApprovalDecision } from "../lib/approvalDecision";
import { Button } from "./Button";
import { ExactText } from "./ExactText";
import { GrowingTextInput } from "./GrowingTextInput";

// Provided by DraftReviewPanel alone, from the authenticated phone session.
export const ArtifactSource = createContext<ReviewSource | ArtifactGrant | null>(null);
type Verified = NonNullable<Awaited<ReturnType<typeof verifyPreview>>>;
/** `onSending`: the person answered. `onAnswer`: what the server confirmed, null when it is not known, "unsent" when nothing left this
 * phone; also after this view is gone. `onUnavailable`: the text could not be read or checked, so nothing can be answered. */
type Answering = { onSending?: () => void; onAnswer?: (decision: ApprovalDecision | "unsent" | null) => void; onUnavailable?: () => void;
  /** The same text may come again under a new number (KOD-07): it stays readable meanwhile, without buttons. */
  keepText?: boolean;
  /** What the person wrote beside a rejection that is not sent yet, for the draft with this digest. Memory only: it outlives this view. */
  reason?: { current: { digest: string; text: string } | null } };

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
      <ExactText text={preview.text} style={{ fontSize: 16, lineHeight: 24 }} />
    </View>
  );
}

type Review = NonNullable<Awaited<ReturnType<typeof openArtifact>>>;
type Phase = "ready" | "sending" | "unknown" | ApprovalDecision;

function SignedReview({ grant, card, onSending, onAnswer, onUnavailable, keepText = false, reason }: { grant: ArtifactGrant; card: Card } & Answering) {
  const navigation = useNavigation();
  const { colors } = useTheme();
  const t = useT();
  const [state, set] = useState<{ grant: ArtifactGrant; card: Card; review: Review; phase: Phase } | null>(null);
  const { digest } = grant.expected;
  const [words, write] = useState(reason?.current?.digest === digest ? reason.current.text : "");
  // Reject opens the field first. Words that are already there stand open again.
  const [refusing, setRefusing] = useState(words !== "");
  const signing = useRef(false);
  const held = useRef<Verified | null>(null);
  const [opening, setOpening] = useState(true);
  const failed = useRef(onUnavailable);
  useEffect(() => { failed.current = onUnavailable; }, [onUnavailable]);
  useLayoutEffect(() => {
    if (!navigation.isFocused() || AppState.currentState !== "active") return;
    const view = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      clearTimeout(timer);
      if (view.signal.aborted) return;
      view.abort();
      set(null);
    };
    // Left or in the background: the text goes too, not only the signature.
    const clear = () => { held.current = null; end(); };
    const off = navigation.addListener("blur", clear);
    const background = AppState.addEventListener("change", status => {
      // Face ID makes iOS inactive for a moment. The app shield covers the text meanwhile.
      if (status !== "active" && !(signing.current && status === "inactive" && Platform.OS === "ios")) clear();
    });
    const ms = remaining({ ...grant, response: null }, card, getAuthSessionSnapshot());
    timer = setTimeout(end, ms);
    void openArtifact(grant, card, getAuthSessionSnapshot, view.signal).then(review => {
      if (view.signal.aborted) return;
      setOpening(false);
      if (!review?.live() || !navigation.isFocused() || AppState.currentState !== "active") { failed.current?.(); return; }
      review.signal.addEventListener("abort", end);
      held.current = review.preview;
      set({ grant, card, review, phase: "ready" });
    });
    return () => {
      clearTimeout(timer);
      view.abort();
      off();
      background.remove();
    };
  }, [grant, card, navigation]);

  const live = !!state && state.grant === grant && state.card === card && state.review.live();
  const field = <Reason key="reason" text={words} onChange={typed => {
    const next = cleanWords(typed);
    write(next);
    if (reason) reason.current = { digest, text: next };
  }} />;
  const text = keepText && !live && held.current?.digest === grant.expected.digest ? held.current : null;
  if (text) return (
    <View style={{ gap: 8, marginTop: 12 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary }}>{draftReviewCopy(text.kind === "PLAN" ? "plan" : "spec")}</Text>
      <ExactText text={text.text} style={{ fontSize: 16, lineHeight: 24 }} />
      {refusing && !signing.current && field}
      <Text style={{ color: colors.textSecondary }}>{t("common.loading")}</Text>
    </View>
  );
  if (!state || !live)
    return <Text style={{ color: colors.textSecondary }}>{t(opening ? "common.loading" : "drafts.previewUnavailable")}</Text>;
  const { review, phase } = state;
  const { preview } = review;
  const submit = async (choice: ApprovalDecision) => {
    if (phase !== "ready" || !review.canSubmit() || !navigation.isFocused() || AppState.currentState !== "active") return;
    // decide consumes the grant synchronously before another press can run.
    signing.current = true;
    onSending?.();
    // Nothing that can be read: a rejection without words, as from a phone that does not know them.
    const pending = choice === "REJECTED" && preview.words && saysSomething(words) ? review.decide(choice, words) : review.decide(choice);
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
      {/* The digest covers characters that show nothing: they are named in their place. */}
      <ExactText text={preview.text} style={{ fontSize: 16, lineHeight: 24 }} />
      {phase === "ready" && preview.words && refusing ? <>
        {field}
        <Button fullWidth variant="danger" disabled={tooLong(words)} onPress={() => void submit("REJECTED")}>{t("approvals.reject")}</Button>
        <Button fullWidth variant="ghost" onPress={() => setRefusing(false)}>{t("common.cancel")}</Button>
      </> : phase === "ready" ? <>
        <Button fullWidth onPress={() => void submit("APPROVED")}>{t("approvals.approve")}</Button>
        <Button fullWidth variant="danger" onPress={() => { if (!preview.words) return void submit("REJECTED"); setRefusing(true); announceCommand(draftReviewCopy("reason")); }}>{t("approvals.reject")}</Button>
      </> : <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>
        {t(phase === "APPROVED" ? "approvals.approved" : phase === "REJECTED" ? "approvals.rejected" :
          phase === "sending" ? "common.loading" : "inbox.receipt.unverifiedHint")}
      </Text>}
    </View>
  );
}

const tooLong = (words: string) => saysSomething(words) && wordsLength(words) > WORDS_MAX;

/** Why the person says no. What stands in the field is what is signed and sent. */
function Reason({ text, onChange }: { text: string; onChange: (typed: string) => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.textPrimary, fontWeight: "600" }}>{draftReviewCopy("reason")}</Text>
      <View style={{ flexDirection: "row", borderWidth: 1, borderColor: tooLong(text) ? colors.danger : colors.outlineVariant, borderRadius: 14,
        backgroundColor: colors.surface, paddingHorizontal: 14, paddingVertical: 8, minHeight: 48 }}>
        <GrowingTextInput value={text} onChangeText={onChange} accessibilityLabel={draftReviewCopy("reason")} accessibilityHint={draftReviewCopy("reasonNote")} />
      </View>
      <Text accessibilityLiveRegion="polite" style={{ color: tooLong(text) ? colors.danger : colors.textSecondary }}>
        {tooLong(text) ? draftReviewCopy("reasonLong").replace("{n}", String(wordsLength(text))) : draftReviewCopy("reasonNote")}
      </Text>
    </View>
  );
}
