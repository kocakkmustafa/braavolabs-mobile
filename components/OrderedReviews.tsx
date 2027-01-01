import { useCallback, useRef, useState, type ReactNode } from "react";
import { AppState, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { ApiError } from "../lib/api";
import { spokenText } from "../lib/exactText";
import { formatDate, useLocale, useT } from "../lib/i18n";
import { agentFacts, asText, signedCount, type ReviewRow, type ReviewState, type ReviewView, type Shown } from "../lib/orderedReviewParse";
import {
  canSign, loadReview, loadReviews, orderedReviewsEnabled, settleOutcome, signReview, type ReviewDecision, type SignOutcome,
} from "../lib/orderedReviews";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { useTheme } from "../lib/useTheme";
import { useApprovalPhone } from "./ApprovalPhone";
import { BackHeader } from "./BackHeader";
import { Button } from "./Button";
import { around, between, ExactLine, ExactText as Exact, own, type LinePart } from "./ExactText";
import { GlassCard } from "./GlassCard";
import { MeshBackground } from "./MeshBackground";
import { SaidLine } from "./SaidLine";

// EKP-08: signed reviews of workflow steps (platform docs/ordered-review.md). Everything the signature covers is on the
// screen before the two buttons, and only what is on the screen can be signed.
type Load<D> = { status: "loading" } | { status: "error" } | { status: "gone" } | { status: "ready"; data: D };
type Read<D> = (token: string, signal: AbortSignal) => Promise<D>;

/** Loads on focus, on a pull and when the app comes back. In the background nothing is kept: it could be old by then. */
function useReviewData<D>(read: Read<D>) {
  const token = useAppStore(s => s.token);
  const [held, setHeld] = useState<{ token: string | null; load: Load<D> }>({ token: null, load: { status: "loading" } });
  // What one session read is never drawn for the next one.
  const load: Load<D> = held.token === token ? held.load : { status: "loading" };
  const pending = useRef<AbortController | null>(null);
  const reload = useCallback(async (): Promise<D | null> => {
    pending.current?.abort();
    if (!token) return null;
    const setLoad = (next: Load<D>) => setHeld({ token, load: next });
    const request = pending.current = new AbortController();
    const session = getAuthSessionSnapshot();
    const mine = () => !request.signal.aborted && isAuthSessionCurrent(session);
    try {
      const data = await read(token, request.signal);
      if (!mine()) return null;
      setLoad({ status: "ready", data });
      return data;
    } catch (e) {
      // An old card is not kept: it could be taken for what is signed now.
      if (mine()) setLoad({ status: e instanceof ApiError && e.status === 404 ? "gone" : "error" });
      return null;
    }
  }, [token, read]);
  useFocusEffect(useCallback(() => {
    void reload();
    const sub = AppState.addEventListener("change", state => {
      if (state === "background") { pending.current?.abort(); setHeld({ token, load: { status: "loading" } }); }
      else if (state === "active") void reload();
    });
    return () => { sub.remove(); pending.current?.abort(); };
  }, [reload, token]));
  return { load, reload };
}

const useTime = () => {
  useLocale(); // Draws again when the language changes.
  return (at: string) => formatDate(at, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

/** `title`: the app's own words, or a line that also names something foreign. */
function Section({ title, children }: { title: string | LinePart[]; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <ExactLine header parts={typeof title === "string" ? [own(title)] : title} style={{ color: colors.textPrimary, fontSize: 15, fontWeight: "700" }} />
      {children}
    </View>
  );
}

function Screen({ title, refresh, children }: { title: string; refresh: () => Promise<unknown>; children: ReactNode }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const pull = async () => { setBusy(true); try { await refresh(); } finally { setBusy(false); } };
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader title={title} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40, gap: 20 }}
        refreshControl={<RefreshControl refreshing={busy} onRefresh={pull} tintColor={colors.text2} />}>
        {children}
      </ScrollView>
    </View>
  );
}

function Waiting({ status, retry }: { status: "loading" | "error" | "gone"; retry: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  if (status === "loading") return <Text style={{ color: colors.textSecondary }}>{t("common.loading")}</Text>;
  return (
    <View style={{ gap: 12 }}>
      <SaidLine>{t(status === "gone" ? "orderedReviews.unavailable" : "orderedReviews.loadError")}</SaidLine>
      <Button variant="ghost" onPress={retry}>{t("common.retry")}</Button>
    </View>
  );
}

function Row({ row, onPress }: { row: ReviewRow; onPress: () => void }) {
  const { colors } = useTheme();
  const t = useT(), time = useTime();
  const small = { color: colors.textSecondary, fontSize: 13 } as const;
  const name = row.stepName ?? `${t("orderedReviews.step")} ${row.stepIndex + 1}`;
  return (
    <Pressable cssInterop={false} accessibilityRole="button" onPress={onPress}
      accessibilityLabel={[...[name, row.companyName, row.pipelineName].map(text => spokenText(text, t, { line: true })), t("orderedReviews.progress", { done: row.position, total: row.reviewerCount }),
        row.expiresAt ? t("orderedReviews.openUntil", { time: time(row.expiresAt) }) : "", row.runStatus === "PAUSED" ? t("orderedReviews.paused") : "",
        row.myTurn ? t("orderedReviews.yourTurn") : "", row.requester ? t("orderedReviews.youAnswer") : ""].filter(Boolean).join(" · ")}>
      <GlassCard>
        <View style={{ gap: 4 }}>
          <ExactLine parts={[row.stepName ?? own(name)]} style={{ color: colors.textPrimary, fontSize: 16, fontWeight: "700" }} />
          <ExactLine parts={between([row.companyName, row.pipelineName], " · ")} style={small} />
          <Text style={small}>{t("orderedReviews.progress", { done: row.position, total: row.reviewerCount })}</Text>
          {row.expiresAt ? <Text style={small}>{t("orderedReviews.openUntil", { time: time(row.expiresAt) })}</Text> : null}
          {row.runStatus === "PAUSED" ? <Text style={small}>{t("orderedReviews.paused")}</Text> : null}
          {row.myTurn ? <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>{t("orderedReviews.yourTurn")}</Text> : null}
          {row.requester ? <Text style={small}>{t("orderedReviews.youAnswer")}</Text> : null}
        </View>
      </GlassCard>
    </Pressable>
  );
}

export function OrderedReviewList() {
  const { colors } = useTheme();
  const t = useT(), router = useRouter();
  const { load, reload } = useReviewData(loadReviews);
  return (
    <Screen title={t("orderedReviews.title")} refresh={reload}>
      <Text style={{ color: colors.textSecondary }}>{t("orderedReviews.intro")}</Text>
      {load.status !== "ready" ? <Waiting status={load.status} retry={() => void reload()} />
        : load.data.items.length === 0 ? <Text style={{ color: colors.textPrimary }}>{t("orderedReviews.empty")}</Text>
          : <View style={{ gap: 12 }}>
            {load.data.items.map(row => <Row key={`${row.runId}:${row.stepIndex}`} row={row}
              onPress={() => router.push({ pathname: "/reviews/[runId]", params: { runId: row.runId } })} />)}
            {load.data.more ? <Text style={{ color: colors.textSecondary }}>{t("orderedReviews.more", { count: load.data.items.length })}</Text> : null}
          </View>}
    </Screen>
  );
}

const STATE: Record<ReviewState, string> = { waiting: "stateWaiting", approved: "stateApproved", rejected: "stateRejected", used: "stateUsed", expired: "stateExpired" };

function Body({ review }: { review: ReviewView }) {
  const { colors } = useTheme();
  const t = useT(), time = useTime();
  const say = (key: string, vars?: Record<string, string | number>) => t(`orderedReviews.${key}`, vars);
  const small = { color: colors.textSecondary, fontSize: 13 } as const;
  const strong = { color: colors.textPrimary, fontWeight: "700" } as const;
  const { step, agent, models } = review;
  const tools: unknown[] = Array.isArray(agent.tools) ? agent.tools : agent.tools == null ? [] : [agent.tools];
  const lines = (items: LinePart[][], none: string) => items.length === 0 ? <Text style={small}>{none}</Text>
    : <View style={{ gap: 4 }}>{items.map((parts, i) => <ExactLine key={i} parts={parts} />)}</View>;
  const value = (title: string | LinePart[], shown: Shown, from?: LinePart[], dir?: "ltr") => (
    <Section title={title}>
      {from ? <ExactLine parts={from} style={small} /> : null}
      {shown.cut ? <Text style={strong}>{say("cut", { shown: shown.text.length, total: shown.length })}</Text> : null}
      {shown.redacted ? <Text style={strong}>{say("redacted")}</Text> : null}
      <Exact dir={dir} text={shown.text} />
      {/* Only of a value that is not hidden: nothing could tell whether a hidden one has it (lib/orderedSignedText.ts). */}
      {shown.sha256 && !shown.redacted ? <Text style={small}>{say("fingerprint")}: {`⁦${shown.sha256}⁩`}</Text> : null}
    </Section>
  );
  const name = (p: { name: string | null }): LinePart => p.name ?? own(say("unknownPerson"));
  const facts: LinePart[][] = [
    ...(models.mode ? [[models.mode]] : []),
    ...(models.localEngine ? [[own(say("modelsLocal"))]] : []),
    ...models.providers.map(p => between([p.provider, p.model, p.endpoint].filter((part): part is string => !!part), " · ")),
    ...(models.autoSelection ? [[own(say("modelsAuto"))]] : []),
    ...(models.ownerProviders.length ? [[own(`${say("modelsOwner")} `), ...between(models.ownerProviders, ", ")]] : []),
  ];
  return (
    <>
      <View style={{ gap: 4 }} accessibilityLiveRegion="polite">
        <Text style={strong}>{say(review.outdated ? "outdated" : STATE[review.state])}</Text>
        <Text style={small}>{say("progress", { done: signedCount(review.reviewers), total: review.reviewerCount })}</Text>
        {review.expiresAt && !review.outdated ? <Text style={small}>{say("openUntil", { time: time(review.expiresAt) })}</Text> : null}
        {review.changed ? <Text style={strong}>{say("changed")}</Text> : null}
        {review.state === "waiting" && review.runStatus === "PAUSED" ? <Text style={{ color: colors.textPrimary }}>{say("paused")}</Text> : null}
        {review.myTurn && !review.outdated ? <Text style={strong}>{say("yourTurn")}</Text> : null}
      </View>
      {review.attempt > 1 ? (
        <Section title={say("attempt", { count: review.attempt })}>
          {lines(review.earlierAttempts.flatMap(a => a.tools.map(tool => [...between([tool.name, tool.status], " · "), ...(a.endedAt ? [own(` · ${time(a.endedAt)}`)] : [])])), say("attemptNone"))}
        </Section>
      ) : null}
      <Section title={say("reviewers")}>
        {lines(review.reviewers.map((r, i) => [own(`${i + 1}. `), name(r), own(` · ${r.decision === null ? say("notSigned")
          : say(r.decision === "APPROVED" ? "approvedAt" : "rejectedAt", { time: r.at ? time(r.at) : "—" })}`)]), say("none"))}
        <ExactLine parts={[own(`${say("requester")}: `), name(review.requester)]} style={small} />
      </Section>
      <Section title={[own(`${say("step")}: `), step.name]}>
        <ExactLine parts={[review.companyName, own(` · ${say("role")}: `), step.agentRole]} style={small} />
      </Section>
      {value(say("input"), review.input, review.inputFrom.length ? around(steps => say("inputFrom", { steps }), between(review.inputFrom, ", ")) : [own(say("inputRun"))])}
      {review.memory.map(m => <View key={m.key}>{value(around(name => say("memory", { name }), [m.key]), m)}</View>)}
      <Section title={say("instructions")}>
        <Exact text={asText(agent.systemPrompt)} />
        {lines(agentFacts(agent).map(fact => [fact]), say("none"))}
      </Section>
      <Section title={say("tools")}>{lines(tools.map(tool => [typeof tool === "string" ? tool : JSON.stringify(tool)]), say("none"))}</Section>
      <Section title={say("connectors")}>{lines(review.connectors.map(c => between([c.name, c.server, c.title, c.description], " · ")), say("none"))}</Section>
      {review.connectors.map((c, i) => <View key={i}>{value([own(`${say("connectors")}: `), c.name], c.parameters, undefined, "ltr")}</View>)}
      <Section title={say("models")}>{lines(facts, say("modelsNone"))}</Section>
      <Section title={say("settings")}><Exact dir="ltr" text={asText(step.config)} /></Section>
    </>
  );
}

export function OrderedReviewPage({ runId }: { runId: string }) {
  const { colors } = useTheme();
  const t = useT(), router = useRouter(), phone = useApprovalPhone();
  const read = useCallback<Read<ReviewView>>((token, signal) => loadReview(token, runId, signal), [runId]);
  const { load, reload } = useReviewData(read);
  const [answer, setAnswer] = useState<{ result: SignOutcome; decision: ReviewDecision; shown: ReviewView; session: ReturnType<typeof getAuthSessionSnapshot> } | null>(null);
  const [signing, setSigning] = useState<ReviewDecision | null>(null);
  // A ref, not state: two presses in the same frame must not ask for two signatures.
  const lock = useRef(false);
  const visit = useRef<AbortController | null>(null);
  useFocusEffect(useCallback(() => {
    const here = visit.current = new AbortController();
    return () => here.abort();
  }, []));

  const sign = async (shown: ReviewView, decision: ReviewDecision) => {
    const here = visit.current, session = getAuthSessionSnapshot();
    if (lock.current || !here || here.signal.aborted) return;
    lock.current = true;
    setSigning(decision);
    setAnswer(null);
    try {
      const result = await signReview(shown, decision, session, phone, here.signal);
      if (!isAuthSessionCurrent(session)) return;
      setAnswer({ result, decision, shown, session });
      await reload();
    } finally {
      lock.current = false;
      setSigning(null);
    }
  };

  const review = load.status === "ready" ? load.data : null;
  // Asked of every card that is read, not only of the first one after the answer: that one can fail too.
  const outcome = !answer || !isAuthSessionCurrent(answer.session) ? null : review ? settleOutcome(answer.result, answer.decision, answer.shown, review) : answer.result;
  const mine = review && review.state === "waiting" && review.myTurn && !review.outdated;
  const ready = canSign(phone, getAuthSessionSnapshot());
  return (
    <Screen title={t("orderedReviews.title")} refresh={reload}>
      {outcome ? (
        <SaidLine strong>
          {t(outcome === "signed" ? "orderedReviews.signed" : outcome === "failed" ? "orderedReviews.signFailed" : outcome === "unknown" ? "orderedReviews.signUnknown" : outcome)}
        </SaidLine>
      ) : null}
      {review ? <Body review={review} /> : <Waiting status={load.status as "loading" | "error" | "gone"} retry={() => void reload()} />}
      {mine && ready ? (
        <View style={{ gap: 12 }}>
          <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>{t("orderedReviews.readAll")}</Text>
          <Button fullWidth loading={signing === "APPROVED"} disabled={signing !== null} onPress={() => void sign(review, "APPROVED")}>
            {t("orderedReviews.approve")}
          </Button>
          <Button fullWidth variant="danger" loading={signing === "REJECTED"} disabled={signing !== null} onPress={() => void sign(review, "REJECTED")}>
            {t("orderedReviews.reject")}
          </Button>
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{t(signing ? "orderedReviews.signing" : "orderedReviews.rejectNote")}</Text>
        </View>
      ) : null}
      {mine && !ready ? (
        <View style={{ gap: 12 }}>
          <Text style={{ color: colors.textPrimary }}>{t("orderedReviews.keyNeeded")}</Text>
          <Button variant="ghost" onPress={() => router.push("/settings")}>{t("orderedReviews.openSettings")}</Button>
        </View>
      ) : null}
      <Button variant="ghost" onPress={() => router.push({ pathname: "/runs/[id]", params: { id: runId } })}>{t("orderedReviews.openRun")}</Button>
    </Screen>
  );
}

/** The way in from the approvals tab and from one run. OFF: no request and nothing drawn. Nothing waits: nothing drawn. */
export function OrderedReviewsNotice({ runId }: { runId?: string }) {
  return orderedReviewsEnabled() ? <Notice runId={runId} /> : null;
}

function Notice({ runId }: { runId?: string }) {
  const { colors } = useTheme();
  const t = useT(), router = useRouter();
  const { load } = useReviewData(loadReviews);
  if (load.status !== "ready") return null;
  const items = load.data.items.filter(r => !runId || r.runId === runId);
  if (items.length === 0) return null;
  const text = [runId ? t("orderedReviews.title") : t("orderedReviews.waitingCount", { count: items.length }),
    ...(items.some(r => r.myTurn) ? [t("orderedReviews.yourTurn")] : [])].join(" · ");
  return (
    <Pressable cssInterop={false} testID="ordered-reviews-notice" accessibilityRole="button" accessibilityLabel={text}
      onPress={() => runId ? router.push({ pathname: "/reviews/[runId]", params: { runId } }) : router.push("/reviews")}
      style={{ minHeight: 44, justifyContent: "center", marginBottom: 12 }}>
      <Text style={{ color: colors.textPrimary, fontWeight: "600" }}>{text}</Text>
    </Pressable>
  );
}
