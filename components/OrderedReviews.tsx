import { useCallback, useRef, useState, type ReactNode } from "react";
import { AppState, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { ApiError } from "../lib/api";
import { formatDate, useLocale, useT } from "../lib/i18n";
import { agentFacts, asText, signedCount, type ReviewRow, type ReviewState, type ReviewView, type Shown } from "../lib/orderedReviewParse";
import {
  canSign, loadReview, loadReviews, orderedReviewsEnabled, settleOutcome, signReview, type ReviewDecision, type SignOutcome,
} from "../lib/orderedReviews";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { useTheme } from "../lib/useTheme";
import { visible } from "../lib/visibleText";
import { useApprovalPhone } from "./ApprovalPhone";
import { BackHeader } from "./BackHeader";
import { Button } from "./Button";
import { GlassCard } from "./GlassCard";
import { MeshBackground } from "./MeshBackground";

// EKP-08: signed reviews of workflow steps (platform docs/ordered-review.md). Everything the signature covers is on the
// screen before the two buttons, and only what is on the screen can be signed.
type Load<D> = { status: "loading" } | { status: "error" } | { status: "gone" } | { status: "ready"; data: D };
type Read<D> = (token: string, signal: AbortSignal) => Promise<D>;

/** Loads on focus, on a pull and when the app comes back. In the background nothing is kept: it could be old by then. */
function useReviewData<D>(read: Read<D>) {
  const token = useAppStore(s => s.token);
  const [load, setLoad] = useState<Load<D>>({ status: "loading" });
  const pending = useRef<AbortController | null>(null);
  const reload = useCallback(async (): Promise<D | null> => {
    pending.current?.abort();
    if (!token) return null;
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
      if (state === "background") { pending.current?.abort(); setLoad({ status: "loading" }); }
      else if (state === "active") void reload();
    });
    return () => { sub.remove(); pending.current?.abort(); };
  }, [reload]));
  return { load, reload };
}

const useTime = () => {
  useLocale(); // Draws again when the language changes.
  return (at: string) => formatDate(at, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

/** The text as it is. A character that shows nothing or turns the text around it is drawn as a marked sign. */
function Exact({ text }: { text: string }) {
  const { colors } = useTheme();
  return (
    <Text style={{ color: colors.textPrimary, fontSize: 14, lineHeight: 20, writingDirection: "auto" }}>
      {visible(text).map((piece, i) => {
        if (!piece.mark || piece.text === "↵") return piece.mark ? null : piece.text;
        if (piece.text === "␣") return " ";
        if (piece.text === "⇥") return "\t";
        return <Text key={i} style={{ color: colors.warning, fontWeight: "700" }}>{`⁦${piece.text}⁩`}</Text>;
      })}
    </Text>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 15, fontWeight: "700" }}>{title}</Text>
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
      <Text accessibilityRole="alert" style={{ color: colors.textPrimary }}>{t(status === "gone" ? "orderedReviews.unavailable" : "orderedReviews.loadError")}</Text>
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
      accessibilityLabel={[name, row.companyName, row.pipelineName, row.myTurn ? t("orderedReviews.yourTurn") : ""].filter(Boolean).join(" · ")}>
      <GlassCard>
        <View style={{ gap: 4 }}>
          <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: "700" }}>{name}</Text>
          <Text style={small}>{row.companyName} · {row.pipelineName}</Text>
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
  const lines = (items: string[], none: string) => items.length === 0 ? <Text style={small}>{none}</Text>
    : <View style={{ gap: 4 }}>{items.map((line, i) => <Exact key={i} text={line} />)}</View>;
  const value = (title: string, shown: Shown, from?: string) => (
    <Section title={title}>
      {from ? <Text style={small}>{from}</Text> : null}
      {shown.cut ? <Text style={strong}>{say("cut", { shown: shown.text.length, total: shown.length })}</Text> : null}
      {shown.redacted ? <Text style={strong}>{say("redacted")}</Text> : null}
      <Exact text={shown.text} />
      <Text style={small}>{say("fingerprint")}: {`⁦${shown.sha256}⁩`}</Text>
    </Section>
  );
  const name = (p: { name: string | null }) => p.name ?? say("unknownPerson");
  const facts = [
    ...(models.mode ? [models.mode] : []),
    ...(models.localEngine ? [say("modelsLocal")] : []),
    ...models.providers.map(p => [p.provider, p.model, p.endpoint].filter(Boolean).join(" · ")),
    ...(models.autoSelection ? [say("modelsAuto")] : []),
    ...(models.ownerPays ? [say("modelsOwner")] : []),
  ];
  return (
    <>
      <View style={{ gap: 4 }} accessibilityLiveRegion="polite">
        <Text style={strong}>{say(review.outdated ? "outdated" : STATE[review.state])}</Text>
        <Text style={small}>{say("progress", { done: signedCount(review.reviewers), total: review.reviewerCount })}</Text>
        {review.expiresAt && !review.outdated ? <Text style={small}>{say("openUntil", { time: time(review.expiresAt) })}</Text> : null}
        {review.state === "waiting" && review.runStatus === "PAUSED" ? <Text style={{ color: colors.textPrimary }}>{say("paused")}</Text> : null}
        {review.myTurn && !review.outdated ? <Text style={strong}>{say("yourTurn")}</Text> : null}
      </View>
      {review.attempt > 1 ? (
        <Section title={say("attempt", { count: review.attempt })}>
          {lines(review.earlierAttempts.flatMap(a => a.tools.map(tool => `${tool.name} · ${tool.status}${a.endedAt ? ` · ${time(a.endedAt)}` : ""}`)), say("attemptNone"))}
        </Section>
      ) : null}
      <Section title={say("reviewers")}>
        {lines(review.reviewers.map((r, i) => `${i + 1}. ${name(r)} · ${r.decision === null ? say("notSigned")
          : say(r.decision === "APPROVED" ? "approvedAt" : "rejectedAt", { time: r.at ? time(r.at) : "—" })}`), say("none"))}
        <Text style={small}>{say("requester")}: {name(review.requester)}</Text>
      </Section>
      <Section title={`${say("step")}: ${step.name}`}>
        <Text style={small}>{review.companyName} · {say("role")}: {step.agentRole}</Text>
      </Section>
      {value(say("input"), review.input, review.inputFrom.length ? say("inputFrom", { steps: review.inputFrom.join(", ") }) : say("inputRun"))}
      {review.memory.map(m => <View key={m.key}>{value(say("memory", { name: m.key }), m)}</View>)}
      <Section title={say("instructions")}>
        <Exact text={asText(agent.systemPrompt)} />
        {lines(agentFacts(agent), say("none"))}
      </Section>
      <Section title={say("tools")}>{lines(Array.isArray(agent.tools) ? agent.tools.map(String) : [], say("none"))}</Section>
      <Section title={say("connectors")}>{lines(review.connectors.map(c => `${c.name} · ${c.server} · ${c.description}`), say("none"))}</Section>
      <Section title={say("models")}>{lines(facts, say("modelsNone"))}</Section>
      <Section title={say("settings")}><Exact text={asText(step.config)} /></Section>
    </>
  );
}

export function OrderedReviewPage({ runId }: { runId: string }) {
  const { colors } = useTheme();
  const t = useT(), router = useRouter(), phone = useApprovalPhone();
  const read = useCallback<Read<ReviewView>>((token, signal) => loadReview(token, runId, signal), [runId]);
  const { load, reload } = useReviewData(read);
  const [outcome, setOutcome] = useState<SignOutcome | null>(null);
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
    setOutcome(null);
    try {
      const result = await signReview(shown, decision, session, phone, here.signal);
      if (!isAuthSessionCurrent(session)) return;
      setOutcome(result);
      const now = await reload();
      if (now) setOutcome(settleOutcome(result, decision, shown, now));
    } finally {
      lock.current = false;
      setSigning(null);
    }
  };

  const review = load.status === "ready" ? load.data : null;
  const mine = review && review.state === "waiting" && review.myTurn && !review.outdated;
  const ready = canSign(phone, getAuthSessionSnapshot());
  return (
    <Screen title={t("orderedReviews.title")} refresh={reload}>
      {outcome ? (
        <Text accessibilityRole="alert" style={{ color: colors.textPrimary, fontWeight: "700" }}>
          {t(outcome === "signed" ? "orderedReviews.signed" : outcome === "failed" ? "orderedReviews.signFailed" : "orderedReviews.signUnknown")}
        </Text>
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
