import { useTheme } from "../../lib/useTheme";
import { rejectKeepsRun } from "../../lib/decisionConsequences";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Alert, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useNavigation, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore, getAuthSessionSnapshot } from "../../lib/store";
import { useKeptText } from "../../lib/useKeptText";
import { approvalAccessDenied, useTabApprovalDecision } from "../../lib/useTabApprovalDecision";
import { decisionHint } from "../../lib/decisionSpeech";
import { api, type Approval, type JobReceipt } from "../../lib/api";
import { saidHandoff, withServerText } from "../../lib/refusal";
import {
  INBOX_BUCKETS, approvalAmount, outsideBills, countApprovals, mergeApprovalGroups, mergeById, rejectedHistory, receiptFailureKind, receiptVerified, removeApproval, totalAmount,
  type InboxApprovalGroup, type InboxBucket, type InboxRun,
  contentCut,
  isGuessed,
} from "../../lib/inboxModel";
import {
  ANSWER_MAX_CHARS,
  answerCounter,
  approvalCardKind,
  approvalExpiry,
  checkAnswer,
  decideFailureKey,
  decideFailureKind,
  refusalKey,
  expiryAnnouncement,
  expiryLabel,
  expiryStage,
  refreshExpiry,
  type ExpiryLabel,
  type ExpiryStage,
  type ApprovalCardKind,
  type ApprovalExpiry,
} from "../../lib/decisionQueue";
import { RunPlace } from "../../components/RunPlace";
import { ApprovalDetailsBlock } from "../../components/ApprovalDetailsBlock";
import { ConsequencesBlock } from "../../components/ConsequencesBlock";
import { ExactLine, ExactText, own } from "../../components/ExactText";
import { OutsideAskBlock } from "../../components/OutsideAskBlock";
import { isOutside, jobName, outsideQuestion, takenBack } from "../../lib/outsideAsk";
import { ScrollBox } from "../../components/ScrollBox";
import { KeptMediaBox } from "../../components/KeptMedia";
import { mediaIdOf } from "../../lib/keptMedia";
import { asText } from "../../lib/exactText";
import { askedAbout, controlTitle } from "../../lib/controlWords";
import { APPROVAL_EXPIRY_HISTORY } from "../../lib/approvalTarget";
import { ArtifactPreview } from "../../components/ArtifactPreview";
import { ARTIFACT_PREVIEW, DECISION_QUEUE_V2, INBOX_OBSERVATIONS } from "../../lib/decisionQueueConfig";
import { radii } from "../../lib/theme";
import { buttonRow, wordSize } from "../../lib/buttonRow";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { smallCurrency } from "../../lib/format";
import { timeAgo } from "../../lib/timeAgo";
import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { OrderedReviewsNotice } from "../../components/OrderedReviews";
import { SegmentedTabs } from "../../components/SegmentedTabs";
import { GlassCard } from "../../components/GlassCard";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { formatDate, useT, errorMessage } from "../../lib/i18n";
import { askedAgainKey, blockedKey, goneKey, waitingDate, waitingLines } from "../../lib/approvalOpen";
import { externalControlView, type ExternalControlView } from "../../lib/externalAutomation";
import { ExternalAutomationPanel, HeldControls } from "../../components/ExternalAutomationPanel";
import { useHeldControls } from "../../lib/externalDecisionState";
import { SiteQuestionButton, useOnlyNo } from "../../components/SiteQuestionButton";

type Load<T, Cursor = string> =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; data: T; cursor: Cursor | null; more: boolean; moreError: boolean; paged?: boolean };
type HistoryCursor = { regular: string | null; expired: string | null };
type HistoryStatus = "APPROVED" | "REJECTED";
type ReceiptState = { status: "loading" } | { status: "none" } | { status: "error" } | { status: "ready"; receipt: JobReceipt };

const NO_EXPIRY: ApprovalExpiry = { kind: "none" };

const BUCKET_LABEL: Record<InboxBucket, string> = {
  working: "inbox.bucket.working",
  needs_approval: "inbox.bucket.needs_approval",
  done: "inbox.bucket.done",
  stuck: "inbox.bucket.stuck",
};
const EMPTY_KEY: Record<InboxBucket, string> = {
  working: "inbox.emptyWorking",
  needs_approval: "inbox.emptyNeedsApproval",
  done: "inbox.emptyDone",
  stuck: "inbox.emptyStuck",
};

export default function ApprovalsScreen() {
  const { colors } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  // Large text: the header and the filters scroll with the list, as on the home screen.
  const largeText = fontScale >= 1.5;
  const t = useT();
  const router = useRouter();
  const token = useAppStore((s) => s.token);
  const sessionGeneration = useAppStore((s) => s.sessionGeneration);
  const aiConsentAt = useAppStore((s) => s.aiConsentAt);
  const setConsentSheetVisible = useAppStore((s) => s.setConsentSheetVisible);

  const [tab, setTab] = useState<InboxBucket>("needs_approval");
  const [runPage, setRuns] = useState<Load<InboxRun[]> & { generation?: number; bucket?: InboxBucket }>({ status: "loading" });
  const runs = runPage.status === "ready" && (runPage.generation !== sessionGeneration || runPage.bucket !== tab)
    ? { status: "loading" as const } : runPage;
  const [stuck, setStuck] = useState<{ generation: number; count: number } | null>(null);
  const stuckSeq = useRef(0);
  const [groupState, setGroups] = useState<Load<InboxApprovalGroup[]> & { generation?: number }>({ status: "loading" });
  const groups = groupState.status === "ready" && groupState.generation !== sessionGeneration
    ? { status: "loading" as const } : groupState;
  const [receipts, setReceipts] = useState<Record<string, ReceiptState>>({});
  useEffect(() => { setReceipts({}); }, [sessionGeneration]);
  // Answered here, the result unknown, and not in the list any more: only the card can look, so it stays above the list.
  const held = useHeldControls(sessionGeneration, groups.status === "ready" ? groups.data.flatMap(g => g.approvals) : []);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<{ generation: number; id: string } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyStatus, setHistoryStatus] = useState<HistoryStatus>("APPROVED");
  const [historyState, setHistory] = useState<Load<Approval[], HistoryCursor> & { generation?: number }>({ status: "loading" });
  const history = historyState.status === "ready" && historyState.generation !== sessionGeneration
    ? { status: "error" as const } : historyState;
  const runsSeq = useRef(0);
  const groupsSeq = useRef(0);
  const historySeq = useRef(0);
  const [historyVersion, setHistoryVersion] = useState(0);
  const navigation = useNavigation();
  const historyMounted = useRef(false);
  const retireHistory = useCallback(() => {
    setHistoryVersion(++historySeq.current);
    setHistoryOpen(false);
    setHistory({ status: "loading" });
  }, []);
  useEffect(() => {
    historyMounted.current = true;
    const off = navigation.addListener("blur", () => {
      retireHistory();
      setReceipts({});
      stuckSeq.current++;
      setStuck(null);
    });
    return () => { historyMounted.current = false; off(); };
  }, [navigation, retireHistory]);
  const canLoadHistory = useCallback(() => !!token && tab === "needs_approval" &&
    historyMounted.current && historyVersion === historySeq.current && navigation.isFocused() &&
    getAuthSessionSnapshot().generation === sessionGeneration,
  [token, tab, historyVersion, navigation, sessionGeneration]);

  // Pending-approval IDs seen on the previous poll — `null` until the first load
  // so opening the screen doesn't buzz for existing items.
  const knownPendingIdsRef = useRef<Set<string> | null>(null);

  const loadRuns = useCallback(async (bucket: InboxBucket, cursor: string | null) => {
    if (!token || getAuthSessionSnapshot().generation !== sessionGeneration) return;
    const seq = ++runsSeq.current;
    if (cursor) setRuns((p) => (p.status === "ready" ? { ...p, more: true, moreError: false } : p));
    try {
      const page = await api.inboxRuns(token, bucket, cursor);
      if (seq !== runsSeq.current || getAuthSessionSnapshot().generation !== sessionGeneration) return;
      setRuns((p) => ({
        status: "ready",
        generation: sessionGeneration, bucket,
        data: cursor && p.status === "ready" && p.generation === sessionGeneration && p.bucket === bucket ? mergeById(p.data, page.runs) : page.runs,
        cursor: page.nextCursor,
        more: false,
        moreError: false,
      }));
    } catch (error) {
      if (seq !== runsSeq.current || getAuthSessionSnapshot().generation !== sessionGeneration) return;
      if (approvalAccessDenied(error) || (INBOX_OBSERVATIONS && !cursor)) {
        setRuns({ status: "error" });
        setReceipts({});
        return;
      }
      // Honest error: never collapse a failure into an empty list.
      setRuns((p) => (p.status === "ready" ? (cursor ? { ...p, more: false, moreError: true } : p) : { status: "error" }));
    }
  }, [token, sessionGeneration]);

  const observeStuck = useCallback(async () => {
    if (!INBOX_OBSERVATIONS || !token || tab !== "needs_approval" || !navigation.isFocused() ||
        getAuthSessionSnapshot().generation !== sessionGeneration) return;
    const seq = ++stuckSeq.current;
    let count = 0;
    try {
      const page = await api.inboxRuns(token, "stuck", null);
      if (!page.missingCursor && page.nextCursor === null &&
          page.runs.every(row => row.bucket === "stuck" && row.id.trim()) &&
          new Set(page.runs.map(row => row.id)).size === page.runs.length) count = page.runs.length;
    } catch { /* a failed read provides no total */ }
    if (seq === stuckSeq.current && navigation.isFocused() && getAuthSessionSnapshot().generation === sessionGeneration) {
      setStuck(count ? { generation: sessionGeneration, count } : null);
    }
  }, [token, sessionGeneration, tab, navigation]);

  // Flag on: a server-expired card is not waiting for anyone, so it is not in the tab count.
  const isClosed = (a: Approval) => a.status === "EXPIRED";
  // One predicate feeds the tab count and the header total; flag off keeps every row as before.
  const skip = DECISION_QUEUE_V2 ? isClosed : undefined;
  const pendingCount = groups.status === "ready" ? countApprovals(groups.data, skip) : undefined;
  const allPending = groups.status === "ready" ? groups.data.flatMap((g) => g.approvals).filter((a) => !skip?.(a)) : [];

  const onBackground = useCallback(() => {
    groupsSeq.current++;
    setGroups({ status: "loading" });
  }, []);
  const { prepareDecision, reconcile, pendingOnly, look } = useTabApprovalDecision(tab === "needs_approval" ? allPending : [], {
    onBusy: (id, active) => setBusy(previous => active ? { id, generation: sessionGeneration } : previous?.id === id ? null : previous),
    onBackground,
    onSettled: (id, expired) => {
      setGroups((p) => (p.status === "ready" ? { ...p, data: expired
        ? p.data.map(g => ({ ...g, approvals: g.approvals.map(a => a.id === id ? { ...a, status: "EXPIRED" as const } : a) }))
        : removeApproval(p.data, id) } : p));
    },
    onCommit: () => { void loadRuns(tab, null); },
    onLook: (card, closed, text) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      if (closed) {
        Alert.alert(t("tab.approvals"), text);
        void loadGroups(null, true);
        void loadRuns(tab, null);
        return;
      }
      setGroups((p) => (p.status === "ready" ? { ...p, data: p.data.map(g => ({ ...g, approvals: g.approvals.map(a => a.id === card.id ? card : a) })) } : p));
    },
    onSuccess: () => { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); },
    onBlocked: (reason, why) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t("common.error"), saidHandoff(reason, why) ?? withServerText(t("approvals.handoffIncomplete", { reason: t("approvals.handoffNeedsAttention") }), reason));
    },
    onError: (e) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      // BRA-241 PR-2 (flag on): the server's 409 answers become one clear message; anything else keeps its own text.
      const failureKey = refusalKey(e) ?? (DECISION_QUEUE_V2 ? decideFailureKey(decideFailureKind(e)) : null);
      Alert.alert(t("common.error"), failureKey ? t(failureKey) : errorMessage(e, t("approvals.decideFailed")));
      // 409/403 etc.: the approval may already be decided elsewhere; refresh now instead of waiting for the poll.
      void loadGroups(null, true);
      void loadRuns(tab, null);
    },
  });

  const loadGroups = useCallback(async (cursor: string | null, reset = false) => {
    if (!token || getAuthSessionSnapshot().generation !== sessionGeneration) return;
    const seq = ++groupsSeq.current;
    if (cursor) setGroups((p) => (p.status === "ready" && p.generation === sessionGeneration ? { ...p, more: true, moreError: false } : p));
    try {
      const page = await api.inboxApprovalGroups(token, cursor);
      if (seq !== groupsSeq.current || getAuthSessionSnapshot().generation !== sessionGeneration) return;
      const pendingGroups = page.groups
        .map(group => ({ ...group, approvals: pendingOnly(group.approvals) }))
        .filter(group => group.approvals.length > 0);
      const incoming = pendingGroups.flatMap((g) => g.approvals);
      reconcile(incoming, !!cursor || (!reset && groups.status === "ready" && !!groups.paged && !!page.nextCursor));
      if (!cursor) {
        const prevIds = knownPendingIdsRef.current;
        if (prevIds && incoming.some((a) => !prevIds.has(a.id))) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
        knownPendingIdsRef.current = new Set(incoming.map((a) => a.id));
      }
      setGroups((p) => {
        // An overlapping page owns the latest version of each returned approval.
        const replaced = new Set(incoming.map(a => a.id));
        const retained = p.status === "ready" && p.generation === sessionGeneration
          ? p.data.map(g => ({ ...g, approvals: g.approvals.filter(a => !replaced.has(a.id)) })).filter(g => g.approvals.length)
          : [];
        if (cursor && p.status === "ready" && p.generation === sessionGeneration) {
          return { status: "ready", generation: sessionGeneration, data: mergeApprovalGroups(retained, pendingGroups), cursor: page.nextCursor, more: false, moreError: false, paged: true };
        }
        // Poll while "Load more" pages are on screen: refresh the first page in place, keep the loaded pages + cursor.
        if (!cursor && !reset && page.nextCursor && p.status === "ready" && p.generation === sessionGeneration && p.paged) {
          return { status: "ready", generation: sessionGeneration, data: mergeApprovalGroups(pendingGroups, retained), cursor: p.cursor, more: false, moreError: false, paged: true };
        }
        return { status: "ready", generation: sessionGeneration, data: pendingGroups, cursor: page.nextCursor, more: false, moreError: false };
      });
    } catch (error) {
      if (seq !== groupsSeq.current || getAuthSessionSnapshot().generation !== sessionGeneration) return;
      if (!cursor || approvalAccessDenied(error)) {
        retireHistory();
        reconcile([]);
        setGroups({ status: "error" });
        return;
      }
      setGroups((p) => (p.status === "ready" && p.generation === sessionGeneration ? (cursor ? { ...p, more: false, moreError: true } : p) : { status: "error" }));
    }
  }, [token, sessionGeneration, groups, reconcile, pendingOnly, retireHistory]);

  const loadHistory = useCallback(async (status: HistoryStatus, cursor: HistoryCursor | null) => {
    if (!token || !canLoadHistory() || (cursor && (history.status !== "ready" || history.more))) return;
    const seq = ++historySeq.current;
    setHistoryVersion(seq);
    const current = () => historyMounted.current && seq === historySeq.current && getAuthSessionSnapshot().generation === sessionGeneration;
    const previous = cursor && history.status === "ready" ? history.data : [];
    if (cursor) setHistory((p) => (p.status === "ready" ? { ...p, more: true, moreError: false } : p));
    try {
      // Page both authorized streams independently. Never restart an exhausted stream.
      const includeExpiry = APPROVAL_EXPIRY_HISTORY && status === "REJECTED";
      const results = await Promise.allSettled([
        !cursor || cursor.regular ? api.listApprovalsPage(token, status, cursor?.regular ?? null) : null,
        includeExpiry && (!cursor || cursor.expired) ? api.listApprovalsPage(token, "EXPIRED", cursor?.expired ?? null) : null,
      ]);
      if (!current()) return;
      for (const result of results) {
        if (result.status === "rejected" && approvalAccessDenied(result.reason)) throw result.reason;
      }
      const [page, expiry] = results.map(result => {
        if (result.status === "rejected") throw result.reason;
        return result.value;
      });
      const regular = page?.nextCursor ?? null;
      const expired = expiry?.nextCursor ?? null;
      const rows = page?.approvals ?? [];
      setHistory({
        status: "ready", generation: sessionGeneration,
        data: includeExpiry ? rejectedHistory(previous, rows, expiry?.approvals ?? []) : mergeById(previous, rows),
        cursor: regular || expired ? { regular, expired } : null,
        more: false, moreError: false,
      });
    } catch (error) {
      if (!current()) return;
      setHistory((p) => (p.status === "ready" && cursor && !approvalAccessDenied(error) ? { ...p, more: false, moreError: true } : { status: "error" }));
    }
  }, [token, sessionGeneration, history, canLoadHistory]);

  const load = useCallback(async (reset: boolean) => {
    await Promise.all([loadRuns(tab, null), loadGroups(null, reset), observeStuck()]);
  }, [loadRuns, loadGroups, tab, observeStuck]);
  const poll = useCallback(() => load(false), [load]);

  // Switching bucket loads that bucket right away (not on the next poll tick). Each load takes a new
  // request id (runsSeq), so a late response for the previous bucket can never overwrite the new one.
  useEffect(() => {
    void loadRuns(tab, null);
  }, [tab, loadRuns]);

  const changeTab = (b: InboxBucket) => {
    if (b === tab) return;
    retireHistory();
    reconcile([]);
    stuckSeq.current++;
    setStuck(null);
    setRuns({ status: "loading" });
    setReceipts({});
    setTab(b);
  };

  const openHistory = () => {
    if (!canLoadHistory()) return;
    const next = !historyOpen;
    setHistoryOpen(next);
    if (!next) retireHistory();
    if (next) {
      setHistory({ status: "loading" });
      void loadHistory(historyStatus, null);
    }
  };
  const pickHistory = (st: HistoryStatus) => {
    if (!canLoadHistory() || st === historyStatus) return;
    setHistoryStatus(st);
    setHistory({ status: "loading" });
    void loadHistory(st, null);
  };

  useFocusPoll(poll, { intervalMs: tab === "needs_approval" ? 10000 : 60000 });

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
  }, [load]);

  const toggleReceipt = async (runId: string) => {
    const owner = getAuthSessionSnapshot();
    if (!token || sessionGeneration !== owner.generation || !navigation.isFocused()) return;
    if (receipts[runId]) {
      setReceipts(({ [runId]: _drop, ...rest }) => rest);
      return;
    }
    const request = { status: "loading" } as const;
    setReceipts((r) => ({ ...r, [runId]: request }));
    try {
      const receipt = await api.runReceipt(token, runId);
      if (receipt.runId !== runId || !owner.tenantId || receipt.tenantId !== owner.tenantId ||
          getAuthSessionSnapshot().generation !== owner.generation) throw new Error("Receipt mismatch");
      setReceipts((s) => (s[runId] === request ? { ...s, [runId]: { status: "ready", receipt } } : s));
    } catch (e) {
      setReceipts((s) => (s[runId] === request ? { ...s, [runId]: { status: receiptFailureKind(e) } } : s));
    }
  };

  const decide = (id: string, decision: "APPROVED" | "REJECTED") => {
    // The dialog names what it asks about: the card can be out of sight behind it.
    const row = allPending.find((row) => row.id === id);
    const what = askedAbout(row, t("approvals.reasonFallback"), t);
    Alert.alert(
      decision === "APPROVED" ? t("approvals.approveTitle") : t("approvals.rejectTitle"),
      row && isOutside(row) ? outsideQuestion(row, decision, t)
        : `${decision === "APPROVED" ? t("approvals.approveBody") : t(rejectKeepsRun(row?.type) ?? "approvals.rejectBody")}\n\n${what}`,
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: decision === "APPROVED" ? t("approvals.approve") : t("approvals.reject"),
          style: decision === "APPROVED" ? "default" : "destructive",
          onPress: prepareDecision(id, decision),
        },
      ],
    );
  };

  // BRA-241 PR-1: an agent question (INPUT) is answered with text (the answer is the `note` of an
  // APPROVED decision, as on the run screen). Answering feeds new user text to the running agent,
  // so it is gated on AI consent (Apple 5.1.2(i)); Approve/Deny decisions are control decisions, not gated.
  const answer = (approval: Approval, text: string) => {
    if (approvalCardKind(approval) !== "answer" || contentCut(approval)) return;
    const checked = checkAnswer(text);
    if (!checked.ok) return;
    if (aiConsentAt === null) {
      setConsentSheetVisible(true);
      return;
    }
    void prepareDecision(approval.id, "APPROVED", checked.note)();
  };

  const moreButton = (loading: boolean, failed: boolean, onPress: () => void) => (
    <View style={{ alignItems: "center", marginTop: 12 }}>
      {failed && (
        <Text style={{ color: colors.danger, fontSize: 12, marginBottom: 6, fontFamily: "Inter_400Regular" }}>
          {t("inbox.loadMoreError")}
        </Text>
      )}
      <Button variant="ghost" onPress={onPress} disabled={loading}>
        {loading ? t("inbox.loadingMore") : t("inbox.loadMore")}
      </Button>
    </View>
  );

  const top = (
    <>
      <Header
        expanded={largeText}
        titleSize={wordSize(t("tab.approvals"), 26, width - 40, fontScale)}
        title={t("tab.approvals")}
        subtitle={
          tab === "needs_approval" && allPending.length > 0 && totalAmount(allPending) > 0
            ? t("approvals.awaitingCall", { amount: smallCurrency(totalAmount(allPending)) })
            : t("approvals.subtitle")
        }
      />
      <SegmentedTabs<InboxBucket>
        value={tab}
        onChange={changeTab}
        options={INBOX_BUCKETS.map((b) => ({
          value: b,
          label: t(BUCKET_LABEL[b]),
          count: b === "needs_approval" ? pendingCount : undefined,
        }))}
      />
    </>
  );

  return (
    // Same keyboard handling as the run screen: the answer field of a question card must stay visible.
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <MeshBackground />
      {!largeText && top}
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text2} />}
      >
        {largeText && <View style={{ marginHorizontal: -16 }}>{top}</View>}
        {tab === "needs_approval" && <OrderedReviewsNotice key={sessionGeneration} />}
        {INBOX_OBSERVATIONS && tab === "needs_approval" && stuck?.generation === sessionGeneration && (
          <Pressable cssInterop={false} testID="observed-stuck" accessibilityRole="button"
            accessibilityLabel={`${t("inbox.jobsTitle")} · ${t("inbox.bucket.stuck")} · ${stuck.count}`}
            onPress={() => changeTab("stuck")}
            style={{ minHeight: 44, justifyContent: "center", marginBottom: 12 }}>
            <Text style={{ color: colors.textPrimary }}>
              {`${t("inbox.jobsTitle")} · ${t("inbox.bucket.stuck")} · ${stuck.count}`}
            </Text>
          </Pressable>
        )}
        {tab === "needs_approval" && (
          <View style={{ marginBottom: 20 }}>
            <SectionTitle>{t("inbox.approvalsTitle")}</SectionTitle>
            {groups.status !== "loading" && held.length > 0 ? (
              <View style={{ gap: 12, marginBottom: 12 }}><HeldControls controls={held} onSettled={() => void load(true)} /></View>
            ) : null}
            {groups.status === "loading" ? (
              <Skeleton height={170} radius={radii.md} />
            ) : groups.status === "error" ? (
              // Never "Caught up" on a failure: explicit error + retry.
              <ConnErrorCard title={t("inbox.approvalsErrorTitle")} body={t("inbox.errorBody")} onRetry={() => void loadGroups(null, true)} />
            ) : groups.data.length === 0 && !groups.cursor ? held.length > 0 ? null : (
              <GlassCard padding={0}>
                <EmptyState icon="check_circle" title={t("approvals.emptyPendingTitle")} description={t("approvals.emptyPendingDesc")} />
              </GlassCard>
            ) : (
              <View style={{ gap: 12 }}>
                {groups.data.map((g) => (
                  <View key={g.runId} style={{ gap: 8 }}>
                    {/* An outside program has no job here: the card itself says who asks. */}
                    {g.approvals.every(isOutside) ? null : <Text style={{ color: colors.textSecondary, fontSize: 12, fontFamily: "Inter_500Medium" }} numberOfLines={1}>
                      {jobName(g.runTitle, t) ?? t("inbox.jobUntitled")}
                    </Text>}
                    {g.approvals.map((a) => {
                      // BRA-241 PR-2: flag off = the PR-1 card; on = remaining time, and no decision once it expired.
                      // Only the server (status EXPIRED, or a 409 on a decision) closes it; the phone clock only warns.
                      const expiry: ApprovalExpiry = DECISION_QUEUE_V2 ? approvalExpiry(a, Date.now()) : NO_EXPIRY;
                      const decidable = expiry.kind !== "server-expired";
                      return (
                        <ApprovalCard
                          key={a.id}
                          approval={a}
                          look={look?.id === a.id ? t(look.key) : null}
                          kind={approvalCardKind(a)}
                          expiry={expiry}
                          showActions
                          disabled={busy?.generation === sessionGeneration && busy.id === a.id}
                          onDecide={decidable && (approvalCardKind(a) === "decide" || contentCut(a)) ? (d) => decide(a.id, d) : undefined}
                          onAnswer={decidable && approvalCardKind(a) === "answer" ? (text) => answer(a, text) : undefined}
                          onOpen={() => router.push(`/runs/${a.runId}`)}
                          externalView={externalControlView(a)}
                          onExternalSettled={() => void load(true)}
                        />
                      );
                    })}
                  </View>
                ))}
                {groups.cursor ? moreButton(groups.more, groups.moreError, () => void loadGroups(groups.cursor)) : null}
              </View>
            )}
          </View>
        )}

        {tab === "needs_approval" && <SectionTitle>{t("inbox.jobsTitle")}</SectionTitle>}
        {runs.status === "loading" ? (
          <View style={{ gap: 12 }}>
            {[1, 2].map((i) => <Skeleton key={i} height={90} radius={radii.md} />)}
          </View>
        ) : runs.status === "error" ? (
          <ConnErrorCard title={t("inbox.errorTitle")} body={t("inbox.errorBody")} onRetry={() => void loadRuns(tab, null)} />
        ) : runs.data.length === 0 ? (
          <GlassCard padding={0}>
            <EmptyState icon="inbox" title={t(EMPTY_KEY[tab])} description="" />
          </GlassCard>
        ) : (
          <View style={{ gap: 12 }}>
            {runs.data.map((r) => (
              <RunCard key={r.id} run={r}
                outcome={INBOX_OBSERVATIONS && r.bucket === tab && r.state === r.status &&
                  ((tab === "stuck" && r.state === "FAILED") || (tab === "done" && (r.state === "COMPLETED" || r.state === "CANCELLED")))
                  ? t(`inbox.state.${r.state}`) : undefined}
                receipt={receipts[r.id] ?? null} onReceipt={() => void toggleReceipt(r.id)} />
            ))}
            {runs.cursor ? moreButton(runs.more, runs.moreError, () => void loadRuns(tab, runs.cursor)) : null}
          </View>
        )}

        {tab === "needs_approval" && (
          <View style={{ marginTop: 24 }}>
            <Pressable
              cssInterop={false}
              testID="history-toggle"
              onPress={openHistory}
              accessibilityRole="button"
              accessibilityState={{ expanded: historyOpen }}
              style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8 })}
            >
              <Icon name={historyOpen ? "expand_less" : "expand_more"} size={18} color={colors.textSecondary} />
              <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: "700", fontFamily: "Inter_600SemiBold" }}>{t("inbox.history")}</Text>
            </Pressable>
            {historyOpen && (
              <View style={{ gap: 12 }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {(["APPROVED", "REJECTED"] as const).map((st) => (
                    <Pressable
                      key={st}
                      cssInterop={false}
                      testID={`history-filter-${st}`}
                      onPress={() => pickHistory(st)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: historyStatus === st }}
                      style={({ pressed }) => ({
                        opacity: pressed ? 0.7 : 1, borderRadius: radii.pill, borderWidth: 1, minHeight: 44, justifyContent: "center", paddingHorizontal: 14,
                        borderColor: historyStatus === st ? colors.textPrimary : colors.glassBorder,
                      })}
                    >
                      <Text style={{ color: historyStatus === st ? colors.textPrimary : colors.textSecondary, fontSize: 12, fontFamily: "Inter_600SemiBold" }}>
                        {st === "APPROVED" ? t("approvals.approved") : t("approvals.rejected")}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                {history.status === "loading" ? (
                  <Skeleton height={90} radius={radii.md} />
                ) : history.status === "error" ? (
                  <ConnErrorCard title={t("inbox.historyErrorTitle")} body={t("inbox.errorBody")} onRetry={() => void loadHistory(historyStatus, null)} />
                ) : history.data.length === 0 && !history.cursor ? (
                  <GlassCard padding={0}>
                    <EmptyState
                      icon={historyStatus === "APPROVED" ? "verified_user" : "block"}
                      title={historyStatus === "APPROVED" ? t("approvals.emptyApprovedTitle") : t("approvals.emptyRejectedTitle")}
                      description={historyStatus === "APPROVED" ? t("approvals.emptyApprovedDesc") : t("approvals.emptyRejectedDesc")}
                    />
                  </GlassCard>
                ) : (
                  <View style={{ gap: 12 }}>
                    {history.data.map((a) => (
                      <ApprovalCard key={a.id} approval={a} kind="decide" showActions={false} disabled onOpen={() => {}} />
                    ))}
                    {history.cursor ? moreButton(history.more, history.moreError, () => void loadHistory(historyStatus, history.cursor)) : null}
                  </View>
                )}
              </View>
            )}
          </View>
        )}

        {tab === "needs_approval" && groups.status === "ready" && (
          <Text style={{ textAlign: "center", marginTop: 20, fontSize: 11, fontFamily: "Inter_400Regular", color: colors.textFaint }}>
            {t("approvals.pollingNote")}
          </Text>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function SectionTitle({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: "700", marginBottom: 8, fontFamily: "Inter_600SemiBold" }}>
      {children}
    </Text>
  );
}

/** Koşu satırı: yalnız OKU (başlat/duraklat/durdur yok) + makbuz. */
function RunCard({ run, receipt, onReceipt, outcome }: { run: InboxRun; outcome?: string; receipt: ReceiptState | null; onReceipt: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  const cost = run.costUsd === null || run.costUsd === undefined || run.costUsd === "" || !Number.isFinite(Number(run.costUsd)) ? null : Number(run.costUsd);
  const meta = [
    run.pipeline?.company?.name,
    outcome ? t("inbox.receipt.outcome", { value: outcome }) : null,
    cost !== null ? t("inbox.cost", { value: smallCurrency(cost) }) : null,
    run.updatedAt ? t("inbox.updated", { value: timeAgo(run.updatedAt) }) : null,
  ].filter(Boolean).join(" · ");
  return (
    <View style={{ borderRadius: radii.md, backgroundColor: colors.surface, padding: 14 }}>
      <Text style={{ color: colors.textPrimary, fontSize: 14, fontFamily: "Inter_500Medium" }}>
        {jobName(run.pipeline?.name, t) ?? t("inbox.jobUntitled")}
      </Text>
      {meta ? <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 3, fontFamily: "Inter_400Regular" }}>{meta}</Text> : null}
      <RunPlace run={run} />
      <View style={{ flexDirection: "row", marginTop: 10 }}>
        <Pressable
          cssInterop={false}
          onPress={onReceipt}
          accessibilityRole="button"
          accessibilityState={{ expanded: receipt !== null }}
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, borderRadius: radii.pill, minHeight: 44, justifyContent: "center", paddingHorizontal: 14 })}
        >
          <Text style={{ color: colors.textPrimary, fontSize: 12, fontFamily: "Inter_600SemiBold" }}>
            {receipt ? t("inbox.receipt.hide") : t("inbox.receipt.title")}
          </Text>
        </Pressable>
      </View>
      {receipt ? <ReceiptPanel state={receipt} /> : null}
    </View>
  );
}

function ReceiptPanel({ state }: { state: ReceiptState }) {
  const { colors } = useTheme();
  const t = useT();
  const muted = { color: colors.textSecondary, fontSize: 12, fontFamily: "Inter_400Regular" } as const;
  let body: ReactNode;
  if (state.status === "loading") body = <Text style={muted}>{t("inbox.receipt.loading")}</Text>;
  else if (state.status === "none") body = <Text style={muted}>{t("inbox.receipt.none")}</Text>;
  else if (state.status === "error") body = <Text style={{ ...muted, color: colors.danger }}>{t("inbox.receipt.error")}</Text>;
  else {
    const r = state.receipt;
    const v = receiptVerified(r);
    const outcome = r.outcome === "COMPLETED" || r.outcome === "FAILED" || r.outcome === "CANCELLED" ? t(`inbox.state.${r.outcome}`) : t("status.unknown");
    const line = [
      t("inbox.receipt.outcome", { value: outcome }),
      r.costUsd !== null && r.costUsd !== undefined ? t("inbox.cost", { value: smallCurrency(r.costUsd) }) : null,
      timeAgo(r.createdAt),
    ].filter(Boolean).join(" · ");
    body = (
      <View style={{ gap: 4 }}>
        <Text style={{ color: v === true ? colors.textPrimary : colors.textPrimary, fontSize: 13, fontWeight: "700", fontFamily: "Inter_600SemiBold" }}>
          {v === true ? t("inbox.receipt.verified") : v === false ? t("inbox.receipt.unverified") : t("inbox.receipt.noStatus")}
        </Text>
        {v !== null ? <Text style={muted}>{v ? t("inbox.receipt.verifiedHint") : t("inbox.receipt.unverifiedHint")}</Text> : null}
        <Text style={muted}>{line}</Text>
        {r.evidence.length === 0 ? (
          <Text style={muted}>{t("inbox.receipt.noEvidence")}</Text>
        ) : (
          r.evidence.map((e, i) => (
            <Text key={`${e.kind}-${e.ref}-${i}`} style={muted}>
              {e.kind} {e.ref}{e.ok === true ? ` · ${t("inbox.receipt.passed")}` : e.ok === false ? ` · ${t("inbox.receipt.failed")}` : ""}
            </Text>
          ))
        )}
      </View>
    );
  }
  return (
    <View accessibilityLiveRegion="polite" style={{ marginTop: 10, padding: 10, borderRadius: radii.sm, }}>
      {body}
    </View>
  );
}

function ApprovalCard({
  approval,
  kind,
  showActions,
  disabled,
  onDecide,
  onAnswer,
  onOpen,
  onExternalSettled,
  externalView = null,
  expiry = NO_EXPIRY,
  look = null,
}: {
  approval: Approval;
  /** Why the last yes was not sent, and what to do. */
  look?: string | null;
  kind: ApprovalCardKind;
  showActions: boolean;
  disabled: boolean;
  expiry?: ApprovalExpiry;
  onDecide?: (d: "APPROVED" | "REJECTED") => void;
  onAnswer?: (text: string) => void;
  onOpen: () => void;
  onExternalSettled?: () => void;
  externalView?: ExternalControlView | null;
}) {
  const { colors } = useTheme();
  const t = useT();
  const onlyNo = useOnlyNo(approval);
  const { fontScale, width } = useWindowDimensions();
  const { below, labelSize } = buttonRow([t("approvals.approve"), t("approvals.deny")], true, width, fontScale);
  const [answerText, setAnswerText] = useState("");
  useKeptText(`inbox-answer:${approval.id}`, answerText, setAnswerText);
  // BRA-539: the card keeps its own clock (flag on, countdown only) so the text moves by itself; the phone clock
  // can warn ("probably expired") but never closes a decision: only a server-expired card hides the buttons.
  const [, setTick] = useState(0);
  const lastStage = useRef<ExpiryStage | null>(null);
  const nowMs = Date.now();
  const shown = DECISION_QUEUE_V2 ? refreshExpiry(expiry, nowMs) : expiry;
  // Keyed on primitives: ticks only while the countdown is running; stops once the card turns clock-expired.
  const counting = DECISION_QUEUE_V2 && shown.kind === "active";
  const expiresAt = shown.kind === "active" ? shown.expiresAt : "";
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, [counting, expiresAt]);
  const expired = shown.kind === "server-expired";
  const labelText = (l: ExpiryLabel | null) => (!l ? null : l.key === "approvals.expiresIn" ? t(l.key, { time: t(l.unitKey, { n: l.n }) }) : t(l.key));
  const expiryText = labelText(expiryLabel(shown, nowMs));
  // iOS VoiceOver ignores accessibilityLiveRegion: announce once when the countdown crosses a boundary.
  const stage = expiryStage(shown, nowMs);
  useEffect(() => {
    const spoken = DECISION_QUEUE_V2 && Platform.OS === "ios" ? labelText(expiryAnnouncement(lastStage.current, stage, shown, Date.now())) : null;
    lastStage.current = stage;
    if (spoken) AccessibilityInfo.announceForAccessibility(spoken);
  }, [stage]);
  // A recent draft that nothing ties to this approval is not drawn as what goes with it.
  const media = mediaIdOf(approval.artifact && !isGuessed(approval.artifact) ? approval.artifact : null);
  // Computer clicks never fall through to generic text or decision controls.
  if (approval.id.startsWith("p16_") || approval.metadata?.toolName === "computer.click.v1") {
    const { ComputerPreview } = require("../../components/ComputerPreview") as typeof import("../../components/ComputerPreview");
    return (
      <View style={{ backgroundColor: colors.surface, borderRadius: 14, padding: 16 }}>
        {showActions && !disabled && !expired && approval.status === "PENDING"
          ? <ComputerPreview card={approval} />
          : <Text style={{ color: colors.textSecondary }}>{t("drafts.previewUnavailable")}</Text>}
      </View>
    );
  }
  // Never substitute generic approval text or an artifact body for a cleared review.
  if (ARTIFACT_PREVIEW && showActions && (approval.type === "PLAN" || approval.type === "SPEC")) {
    return (
      <View style={{ backgroundColor: colors.surface, borderRadius: 14, padding: 16, gap: 12 }}>
        {approval.status === "PENDING" && !expired && <ArtifactPreview card={approval} />}
        <Button variant="ghost" onPress={onOpen}>{t("approvals.openDetails")}</Button>
      </View>
    );
  }
  // Pick a contextual icon by reason keyword.
  const outside = isOutside(approval);
  const asked = asText(approval.description);
  // The app's own words are not drawn as a foreign text.
  const ours = outside ? t("approvals.outside.title") : controlTitle(approval, t) ?? (asked ? null : t("approvals.reasonFallback"));
  const reason = ours ?? asked;
  const icon =
    /email|mail/i.test(reason)
      ? "mail"
      : /publish|blog|content/i.test(reason)
      ? "campaign"
      : /purchase|buy|pay/i.test(reason)
      ? "shopping_cart"
      : "verified_user";

  const company = asText(approval.run?.pipeline?.company?.name);
  const amount = approvalAmount(approval);
  const what = { fontSize: 14, fontWeight: "500", color: colors.textPrimary, fontFamily: "Inter_500Medium", lineHeight: 20 } as const;

  return (
    // Ilık Grafit M7: borderless tonal card; pending state is the ◆ mark + word.
    <View
      style={{
        borderRadius: 14,
        backgroundColor: colors.surface,
        overflow: "hidden",
      }}
    >
      <View style={{ padding: 16 }}>
        {showActions && !expired ? (
          <Text
            accessibilityLabel={t("approvals.awaitingDecision")}
            style={{ fontSize: 12.5, fontFamily: "Inter_600SemiBold", color: colors.approval, marginBottom: 8 }}
          >
            {`◆ ${t("approvals.awaitingDecision")}`}
          </Text>
        ) : null}
        {/* WHAT — white, 14px medium */}
        {ours !== null ? <ExactLine parts={[own(ours)]} style={what} /> : <ExactText emoji text={reason} style={what} />}

        {/* WHY — agent/context + time, text-mid 12px */}
        {company ? <ExactText line text={company} style={{ fontSize: 12, color: colors.textSecondary, marginTop: 3, fontFamily: "Inter_400Regular", lineHeight: 17 }} /> : null}
        <Text
          style={{
            fontSize: 12,
            color: colors.textSecondary,
            marginTop: 3,
            fontFamily: "Inter_400Regular",
            lineHeight: 17,
          }}
        >
          {(showActions ? waitingLines(approval, (at) => formatDate(at, waitingDate), t) : null)?.join("\n") ?? timeAgo(approval.createdAt)}
        </Text>
        {askedAgainKey(approval) ? (
          <Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.warning, fontFamily: "Inter_500Medium", marginTop: 6 }}>{t(askedAgainKey(approval)!)}</Text>
        ) : null}

        {/* BRA-241 PR-2 (DECISION_QUEUE_V2): when it is rejected automatically, or that it already was. */}
        {showActions && expiryText ? (
          <Text
            accessibilityLiveRegion="polite"
            style={{
              fontSize: 12,
              color: shown.kind === "server-expired" ? colors.danger : colors.textSecondary,
              marginTop: 3,
              fontFamily: shown.kind !== "active" ? "Inter_600SemiBold" : "Inter_400Regular",
              lineHeight: 17,
            }}
          >
            {expiryText}
          </Text>
        ) : null}

        {/* DRAFT ARTIFACT (D5) — when the approval is about generated content,
            show the real draft (subject + body) so the user reviews the work
            before approving. Spend-only approvals have no artifact. */}
        {approval.artifact?.body ? (
          <View
            style={{
              marginTop: 10,
              borderRadius: 12,
              backgroundColor: colors.selected,
              overflow: "hidden",
            }}
          >
            {/* Only the latest draft of the workspace: said first, so that it is not read as what is approved. */}
            {isGuessed(approval.artifact) ? (
              <Text style={{ paddingHorizontal: 11, paddingTop: 9, fontSize: 12.5, lineHeight: 18, color: colors.warning, fontFamily: "Inter_500Medium" }}>
                {t("approvals.artifactGuessed")}
              </Text>
            ) : null}
            {/* Header row: kind + AI-generated label */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 11,
                paddingVertical: 8,
              }}
            >
              <Icon
                name={
                  approval.artifact.kind === "email"
                    ? "mail"
                    : approval.artifact.kind === "social_post"
                    ? "campaign"
                    : approval.artifact.kind === "message"
                    ? "forum"
                    : "draft"
                }
                size={14}
                color={colors.textPrimary}
              />
              <Text
                style={{
                  fontSize: 11,
                  color: colors.textPrimary,
                  fontFamily: "Inter_500Medium",
                  flex: 1,
                }}
              >
                {t(`approvals.artifactKind.${approval.artifact.kind}`)}
              </Text>
              <Text
                style={{
                  fontSize: 9,
                  color: colors.textFaint,
                  fontFamily: "Inter_400Regular",
                  textTransform: "uppercase",
                  letterSpacing: 0,
                }}
              >
                {t("approvals.artifactAiLabel")}
              </Text>
            </View>

            {/* Subject / title */}
            {approval.artifact.title ? (
              <ExactText
                line
                prose
                text={approval.artifact.title}
                style={{
                  fontSize: 13,
                  fontWeight: "600",
                  color: colors.textPrimary,
                  fontFamily: "Inter_500Medium",
                  paddingHorizontal: 11,
                  paddingTop: 9,
                }}
              />
            ) : null}

            {/* Body — scrollable, capped height */}
            <ScrollBox maxHeight={180}>
              <ExactText
                prose
                text={approval.artifact.body}
                style={{
                  fontSize: 12,
                  lineHeight: 18,
                  color: colors.textSecondary,
                  fontFamily: "Inter_400Regular",
                }}
              />
            </ScrollBox>
          </View>
        ) : null}

        {/* The kept picture or video that goes with it. Its room is there before the file is, so no button moves. */}
        {media ? <View style={{ marginTop: 10 }}><KeptMediaBox key={media} id={media} /></View> : null}

        {/* DETAILS (BRA-UX-MOB-01) — risk / yetki / veri / geri alınabilirlik; kaynak yoksa "Bilinmiyor". */}
        {outside ? <OutsideAskBlock approval={approval} open={showActions && !expired && approval.status === "PENDING"} /> : <ApprovalDetailsBlock approval={approval} full />}

        {/* CONSEQUENCES (BRA-241 / MOB-08, DECISION_QUEUE_V2): what approve and reject will do, before the choice. */}
        {DECISION_QUEUE_V2 && showActions && kind === "decide" && !expired && approval.status === "PENDING" ? (
          <ConsequencesBlock approval={approval} />
        ) : null}

        {approval.status === "PENDING" && outsideBills(approval) ? (
          <Text style={{ marginTop: 8, fontSize: 12, lineHeight: 17, color: colors.warning, fontFamily: "Inter_500Medium" }}>{t("approvals.outsideBill")}</Text>
        ) : null}

        {/* AMT — ember display font, 24px bold — the focal number.
            Only render the dollar line for spend approvals (costUsd > 0) so a
            content-only approval doesn't show a misleading "$0.00". */}
        {amount !== null ? (
          <Text
            style={{
              fontSize: 24,
              color: colors.textPrimary,
              fontFamily: "SpaceGrotesk_700Bold",
              fontWeight: "700",
              letterSpacing: 0,
              marginTop: 8,
              marginBottom: showActions ? 12 : 0,
            }}
          >
            {smallCurrency(amount)}
          </Text>
        ) : showActions ? (
          <View style={{ height: 12 }} />
        ) : null}

        {/* QUESTION (BRA-241 PR-1) — agent ask_user: answer with text; "Open details" goes to the run. */}
        {showActions && kind === "answer" && !expired && contentCut(approval) && (
          <View style={{ gap: 8 }}>
            <Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.warning, fontFamily: "Inter_500Medium" }}>{t("approvals.artifactCut")}</Text>
            <Button variant="ghost" onPress={() => onDecide?.("REJECTED")} disabled={disabled} icon="close" fullWidth accessibilityHint={decisionHint(approval, "REJECTED")}>
              {t("approvals.deny")}
            </Button>
          </View>
        )}
        {showActions && kind === "answer" && !expired && !contentCut(approval) && (
          <View style={{ gap: 8 }}>
            <TextInput
              value={answerText}
              onChangeText={setAnswerText}
              placeholder={t("runDetail.answerPlaceholder")}
              placeholderTextColor={colors.textFaint}
              accessibilityLabel={t("runDetail.askUserTitle")}
              editable={!disabled}
              maxLength={ANSWER_MAX_CHARS}
              multiline
              style={{
                backgroundColor: colors.surfaceVariant,
                borderRadius: radii.sm,
                padding: 12,
                color: colors.textPrimary,
                fontFamily: "Inter_400Regular",
                fontSize: 13,
                minHeight: 64,
                textAlignVertical: "top",
              }}
            />
            {answerCounter(answerText) ? (
              <Text
                accessibilityLiveRegion="polite"
                style={{
                  alignSelf: "flex-end",
                  fontSize: 11.5,
                  fontFamily: "Inter_400Regular",
                  color: answerText.length >= ANSWER_MAX_CHARS ? colors.danger : colors.textFaint,
                }}
              >
                {answerCounter(answerText)}
              </Text>
            ) : null}
            <Button
              variant="primary"
              onPress={() => onAnswer?.(answerText)}
              disabled={disabled || answerText.trim().length === 0}
              icon="send"
              fullWidth
            >
              {t("runDetail.sendAnswer")}
            </Button>
            <Button variant="ghost" onPress={onOpen} icon="open_in_new" fullWidth>
              {t("approvals.openDetails")}
            </Button>
          </View>
        )}

        {showActions && !expired && look ? <Text accessibilityLiveRegion="polite" style={{ fontSize: 12.5, lineHeight: 18, color: colors.warning, fontFamily: "Inter_500Medium", marginBottom: 8 }}>{look}</Text> : null}
        {/* UNKNOWN TYPE — nothing to decide here: only open the run. */}
        {/* EXPIRED (flag on): no decision or answer is offered; the run can still be opened. */}
        {showActions && (kind === "open" || expired) && (
          <Button variant="ghost" onPress={onOpen} icon="open_in_new" fullWidth>
            {t("approvals.openDetails")}
          </Button>
        )}

        {/* MOB-14 (flag OFF): RETRY/STOP of one n8n execution, own decision path. */}
        {showActions && !expired && externalView ? (
          <ExternalAutomationPanel view={externalView} card={approval} onSettled={() => onExternalSettled?.()} />
        ) : null}

        {/* ACTIONS — Approve is the single primary button; Deny is secondary. */}
        {showActions && kind === "decide" && !expired && !externalView && (
          <View style={{ gap: 8 }}>
          {onlyNo ? (
            <Text accessibilityLiveRegion="polite" style={{ fontSize: 12.5, lineHeight: 18, color: colors.warning, fontFamily: "Inter_500Medium" }}>{t(blockedKey(onlyNo))}</Text>
          ) : contentCut(approval) && !outside ? (
            <Text style={{ fontSize: 12.5, lineHeight: 18, color: colors.warning, fontFamily: "Inter_500Medium" }}>{t(approval.artifact?.changed ? "approvals.artifactChanged" : "approvals.artifactCut")}</Text>
          ) : null}
          <SiteQuestionButton card={approval} />
          <View testID="approval-buttons" style={{ flexDirection: below ? "column" : "row", gap: 8 }}>
            {contentCut(approval) ? null : <Button
              variant="primary"
              accessibilityHint={decisionHint(approval, "APPROVED")}
              onPress={() => onDecide?.("APPROVED")}
              disabled={disabled}
              icon="check"
              style={below ? undefined : { flex: 1 }}
              labelSize={labelSize}
              fullWidth
            >
              {t("approvals.approve")}
            </Button>}
            <Button
              variant="ghost"
              accessibilityHint={decisionHint(approval, "REJECTED")}
              onPress={() => onDecide?.("REJECTED")}
              disabled={disabled}
              icon="close"
              style={below ? undefined : { flex: 1 }}
              labelSize={labelSize}
              fullWidth
            >
              {t("approvals.deny")}
            </Button>
          </View>
          </View>
        )}

        {/* Resolved-state badge for non-pending tabs */}
        {!showActions && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 }}>
            <Text
              style={{
                fontSize: 12.5,
                fontFamily: "Inter_600SemiBold",
                color: approval.status === "APPROVED" || takenBack(approval) || goneKey(approval) ? colors.text3 : colors.errorTone,
              }}
            >
              {approval.status === "EXPIRED" ? t("approvals.expired") : approval.status === "APPROVED" ? `✓ ${t("approvals.approved")}` : takenBack(approval) ? t("approvals.outside.takenBack") : goneKey(approval) ? t(goneKey(approval)!) : `■ ${t("approvals.rejected")}`}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

// ─── Connection-error states (molten/ember per Ilık Grafit) ───────────────────────

/** Full error card — load failed and there's nothing cached to show. */
function ConnErrorCard({ title, body, onRetry }: { title: string; body: string; onRetry: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <GlassCard padding={0} borderColor={colors.danger + "59"}>
      <View style={{ alignItems: "center", paddingVertical: 48, paddingHorizontal: 24 }}>
        <View
          style={{
            width: 72,
            height: 72,
            borderRadius: 22,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.surface,
            marginBottom: 20,
            shadowColor: colors.danger,
            shadowOpacity: 0.06,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 0 },
            elevation: 1,
          }}
        >
          <Icon name="cloud_off" size={36} color={colors.danger} />
        </View>
        <Text
          style={{
            fontSize: 18,
            fontWeight: "700",
            color: colors.textPrimary,
            fontFamily: "SpaceGrotesk_700Bold",
            letterSpacing: 0,
            textAlign: "center",
            marginBottom: 8,
          }}
        >
          {title}
        </Text>
        <Text
          style={{
            fontSize: 13,
            color: colors.textMuted,
            textAlign: "center",
            lineHeight: 20,
            maxWidth: 260,
            fontFamily: "Inter_400Regular",
          }}
        >
          {body}
        </Text>
        <Pressable
          cssInterop={false}
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={t("common.retry")}
          style={({ pressed }) => ({
            opacity: pressed ? 0.7 : 1,
            marginTop: 20,
            flexDirection: "row",
            alignItems: "center",
            gap: 7,
            borderRadius: radii.pill,
            backgroundColor: colors.surface,
            paddingVertical: 10,
            paddingHorizontal: 22,
          })}
        >
          <Icon name="refresh" size={16} color={colors.warning} />
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: colors.warning,
              fontFamily: "Inter_600SemiBold",
            }}
          >
            {t("common.retry")}
          </Text>
        </Pressable>
      </View>
    </GlassCard>
  );
}

export { ApprovalCard };
