import { useTheme } from "../../lib/useTheme";
import { rejectKeepsRun } from "../../lib/decisionConsequences";
import { useCallback, useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { useNavigation, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import { useAppStore, getAuthSessionSnapshot } from "../../lib/store";
import { approvalAccessDenied, useTabApprovalDecision } from "../../lib/useTabApprovalDecision";
import { decisionHint } from "../../lib/decisionSpeech";
import { useDisclosureLink } from "../../lib/useDisclosureLink";
import { openExternalUrl } from "../../lib/safeOpenUrl";
import { workspaceEmptyState } from "../../lib/workspaceEmptyState";
import {
  api,
  ApiError,
  isCanonicalPaidPlan,
  type ActivityLog,
  type Approval,
  type Company,
  type FinanceData,
  type HealthData,
  type Run,
  type UsageData,
  type UserMe,
} from "../../lib/api";
import { radii } from "../../lib/theme";
import { buttonRow, wordSize } from "../../lib/buttonRow";
import { figureSize } from "../../lib/tileRow";
import { currency, smallCurrency } from "../../lib/format";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { timeAgo } from "../../lib/timeAgo";
import { formatDate, useT, errorMessage } from "../../lib/i18n";
import { askedAgainKey, blockedKey, waitingDate, waitingLines } from "../../lib/approvalOpen";
import { LinearGradient } from "expo-linear-gradient";

const WEB_DASHBOARD_URL = "https://app.braavolabs.com/dashboard";

import { RunPlace } from "../../components/RunPlace";
import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { GlassCard } from "../../components/GlassCard";
import { CompanyRow } from "../../components/CompanyRow";
import { ActivityRow } from "../../components/ActivityRow";
import { filterActivity } from "../../lib/activity";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { StatusDot } from "../../components/StatusDot";
import { ExternalAutomationPanel, HeldControls } from "../../components/ExternalAutomationPanel";
import { useHeldControls } from "../../lib/externalDecisionState";
import { SiteQuestionButton, useOnlyNo } from "../../components/SiteQuestionButton";
import { externalControlView, type ExternalControlView } from "../../lib/externalAutomation";
import { Button } from "../../components/Button";
import { ApprovalDetailsBlock } from "../../components/ApprovalDetailsBlock";
import { ConsequencesBlock } from "../../components/ConsequencesBlock";
import { ExactLine, ExactText, own } from "../../components/ExactText";
import { isOutside, outsideAsk, outsideQuestion } from "../../lib/outsideAsk";
import { asText, brief, spokenText } from "../../lib/exactText";
import { askedAbout, controlLine, controlTitle } from "../../lib/controlWords";
import { APPROVAL_PUSH_DETAIL, bindApprovalTap } from "../../lib/approvalTarget";
import { phoneMatches } from "../../lib/approvalRecipient";
import { useApprovalPhone } from "../../components/ApprovalPhone";
import { Icon } from "../../components/Icon";
import { initials } from "../../lib/format";
import { approvalAmount, contentCut, escapeTexts, hiddenFields, normalizeApprovalDetails, outsideBills } from "../../lib/inboxModel";
import {
  approvalActionLabel,
  homeExpiryKey,
  homeApprovalCards,
  homeCardMode,
  homeDecideErrorKey,
  refusalKey,
  type ApprovalCardKind,
} from "../../lib/decisionQueue";
import { boundPendingCount, listCut } from "../../lib/lockPending";
import { LockStatusControl } from "../../components/LockStatusControl";
import type { LockSample, LockUnanswered } from "../../lib/lockStatus";
import { DECISION_QUEUE_V2 } from "../../lib/decisionQueueConfig";
import { saidHandoff, withServerText } from "../../lib/refusal";

// ─── KPI tile (2-col grid) ─────────────────────────────────────────────

interface KpiTileProps {
  label: string;
  value: string | number;
  dotStatus?: "running" | "ok" | "risk";
  warn?: boolean;
  loaded?: boolean;
  largeText?: boolean;
}

function KpiTile({
  label,
  value,
  dotStatus,
  warn,
  loaded = true,
  largeText = false,
}: KpiTileProps) {
  const { colors } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const row = width - 32;
  const room = (largeText ? row : (row - 10) / 2) - 28;
  return (
    <GlassCard
      padding={14}
      style={{ flex: 1 }}
    >
      {/* label row with status dot */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 }}>
        {dotStatus && (
          <StatusDot
            status={
              dotStatus === "running"
                ? "running"
                : dotStatus === "risk"
                  ? "failed"
                  : "completed"
            }
            ping={dotStatus === "running"}
            size={7}
          />
        )}
        <Text
          style={{
            // flex so the label wraps inside the tile instead of being
            // clipped by it.
            flex: 1,
            fontFamily: "SpaceGrotesk_700Bold",
            fontSize: wordSize(label, 9.5, room - (dotStatus ? 13 : 0), fontScale),
            letterSpacing: 0,
            textAlign: Platform.OS === "web" ? undefined : "left",
            color: colors.textFaint,
          }}
          // At accessibility sizes one line reduced every tile to
          // "AKTIVE… / AUSGAB… / OFFENE… / ARBEITS…" — four unreadable
          // labels above four numbers with nothing to name them.
          numberOfLines={largeText ? undefined : 2}
        >
          {label}
        </Text>
      </View>
      {/* value */}
      {!loaded ? (
        <Skeleton width={60} height={28} />
      ) : (
        <Text
          style={{
            fontFamily: "SpaceGrotesk_700Bold",
            fontSize: figureSize(String(value), 26, room, fontScale),
            fontWeight: "600",
            lineHeight: 28,
            color: warn ? colors.warning : colors.textPrimary,
            letterSpacing: 0,
          }}
        >
          {value}
        </Text>
      )}
    </GlassCard>
  );
}

// ─── section label (mono, translated case, dim) ────────────────────────

interface SectLabelProps {
  dotStatus?: "running" | "ok";
  children: string;
  action?: string;
  onAction?: () => void;
}

function SectLabel({ dotStatus, children, action, onAction }: SectLabelProps) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        marginTop: 18,
        marginBottom: 10,
      }}
    >
      {dotStatus && (
        <StatusDot
          status={dotStatus === "running" ? "running" : "completed"}
          ping={dotStatus === "running"}
          size={7}
        />
      )}
      <Text
        style={{
          fontFamily: "SpaceGrotesk_700Bold",
          fontSize: 10,
          letterSpacing: 0,
          textAlign: Platform.OS === "web" ? undefined : "left",
          color: colors.textFaint,
          flex: 1,
        }}
      >
        {children}
      </Text>
      {action && (
        <Pressable hitSlop={8} onPress={onAction} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center" }}>
          <Text
            style={{
              fontFamily: "SpaceGrotesk_700Bold",
              fontSize: 11,
              color: colors.primary,
            }}
          >
            {action}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

// ─── run row (mrun in mock) ─────────────────────────────────────────────

interface ActiveRunRowProps {
  run: Run;
  onPress: () => void;
}

function ActiveRunRow({ run, onPress }: ActiveRunRowProps) {
  const { colors } = useTheme();

  return (
    <Pressable
      cssInterop={false}
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1 })}
    >
      <GlassCard
        padding={0}
        style={{ marginBottom: 10 }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 11,
            paddingHorizontal: 15,
            paddingVertical: 13,
          }}
        >
          <StatusDot status="running" ping size={9} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{
                fontFamily: "SpaceGrotesk_700Bold",
                fontSize: 14,
                fontWeight: "500",
                color: colors.textPrimary,
              }}
            >
              {/* Still the short run id here: this section only lists RUNNING
                  runs (usually none), and naming them would cost the dashboard
                  another polled request purely for a label. Workflows → Recent
                  runs shows the workflow name, where pipelines are already
                  loaded. */}
              {`run_${run.id.slice(0, 8)}`}
            </Text>
            <Text
              style={{
                fontFamily: "SpaceGrotesk_700Bold",
                fontSize: 10.5,
                color: colors.textFaint,
                marginTop: 2,
              }}
            >
              {timeAgo(run.startedAt)}
            </Text>
            <RunPlace run={run} />
          </View>
          <Text
            style={{
              fontFamily: "SpaceGrotesk_700Bold",
              fontSize: 12,
              color: colors.textSecondary,
            }}
          >
            {currency(run.costUsd, 2)}
          </Text>
        </View>
      </GlassCard>
    </Pressable>
  );
}

// ─── approval card (mappr in mock) ─────────────────────────────────────

interface ApprovalCardProps {
  approval: Approval;
  /** BRA-312: same pure model as the Approvals tab (lib/decisionQueue.ts). */
  kind: ApprovalCardKind;
  /** Only for kind "decide": a question or an unknown type is never decided from this card. */
  onApprove?: (id: string) => void;
  onDeny?: (id: string) => void;
  onOpen: () => void;
  /** The Approvals tab, where the whole approval is drawn. */
  onReadAll: () => void;
  /** A signed review (`p16_`): its own screen, where it is read and signed. Absent when this phone cannot open it. */
  onOpenSigned?: () => void;
  /** BRA-539: the note to show (server-expired, or "probably expired" from the phone clock, flag on only). */
  expiryKey?: "approvals.expired" | "approvals.expiredProbably" | null;
  /** MOB-14 (flag OFF): a control the server pinned to one review is decided with that review, as on the Approvals tab. */
  externalView?: ExternalControlView | null;
  onExternalSettled?: () => void;
  /** Why the last yes was not sent, and what to do. */
  look?: string | null;
}

function ApprovalCard({ approval, kind, onApprove, onDeny, onOpen, onReadAll, onOpenSigned, expiryKey = null, externalView = null, onExternalSettled, look = null }: ApprovalCardProps) {
  const { colors } = useTheme();
  const t = useT();
  const outside = isOutside(approval);
  const ask = outsideAsk(approval);
  const program = ask?.program;
  // It came without who asks or what: there is no more to read anywhere. The same words as on Approvals.
  const empty = outside && !ask;
  const control = controlLine(approval, t);
  const asked = asText(approval.description);
  const { text, whole } = brief(outside ? t("approvals.outside.title") : control ?? (asked || t("dashboard.approvalRequired")));
  const line = whole ? text : `${text}…`;
  // The details below name the whole target; without them the title does.
  const named = control && !outside ? controlTitle(approval, t)! : null;
  const lead = `${named} · `;
  // The app's own words are not drawn as a foreign text; the target in the same line still is.
  const ours = outside || !asked || approval.type === "SITE_PERMISSION" ? [own(line)]
    : named !== null && kind === "decide" && approval.details ? [own(named)]
    : named !== null && line.startsWith(lead) ? [own(lead), line.slice(lead.length)] : null;
  const heading = { fontFamily: "SpaceGrotesk_700Bold", fontSize: 14, fontWeight: "500", color: colors.textPrimary } as const;
  const spoken = spokenText(line, t, { emoji: true });
  const company = asText(approval.run?.pipeline?.company?.name);
  const decides = kind === "decide";
  // A signed review is approved and denied only with this phone's signature, on its own screen.
  const signed = approval.id.startsWith("p16_");
  const click = approval.metadata?.toolName === "computer.click.v1";
  const escape = escapeTexts(approval);
  // Approve covers all of the approval. What this card does not draw is read on the full card first.
  const readFirst = decides && (outside || !whole || contentCut(approval) || !!approval.artifact || signed || click || hiddenFields(approval) !== null ||
    !!escape.target || !!escape.agentText || !!normalizeApprovalDetails(approval.details).cut);
  const readText = signed ? (onOpenSigned ? "approvals.signedOpen" : "approvals.signedElsewhere") : empty ? "approvals.outside.missing" : click ? "approvals.clickOnly" : "approvals.readAll";
  const openFull = signed ? onOpenSigned : onReadAll;
  const waiting = waitingLines(approval, (at) => formatDate(at, waitingDate), t);
  const again = askedAgainKey(approval);
  const closed = useOnlyNo(approval);
  const { fontScale, width } = useWindowDimensions();
  const { below, labelSize } = buttonRow([t("approvals.approve"), t("dashboard.deny")], false, width, fontScale);
  const onlyNo = closed ? t(blockedKey(closed)) : null;
  const deny = (
    <Button
      variant="ghost"
      fullWidth
      labelSize={labelSize}
      accessibilityLabel={approvalActionLabel(t("dashboard.deny"), spoken)}
      accessibilityHint={decisionHint(approval, "REJECTED")}
      onPress={() => {
        Haptics.selectionAsync();
        onDeny?.(approval.id);
      }}
    >
      {t("dashboard.deny")}
    </Button>
  );
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: colors.warning + "59",
        borderRadius: radii.md,
        backgroundColor: colors.surface,
        padding: 15,
        marginBottom: 12,
        shadowColor: colors.warning,
        shadowOpacity: 0.06,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 0 },
      }}
    >
      {/* what */}
      {ours ? <ExactLine emoji parts={ours} style={heading} /> : <ExactText emoji text={line} style={heading} />}
      {/* why / agent */}
      {company ? <ExactText line text={company} style={{ fontFamily: "SpaceGrotesk_700Bold", fontSize: 12, lineHeight: 17, color: colors.textSecondary, marginTop: 3 }} /> : null}
      <Text
        style={{
          fontFamily: "SpaceGrotesk_700Bold",
          fontSize: 12,
          color: colors.textSecondary,
          marginTop: 3,
        }}
        numberOfLines={waiting ? undefined : 1}
      >
        {waiting?.join("\n") ?? timeAgo(approval.createdAt)}
      </Text>
      {again ? <Text style={{ fontFamily: "Inter_500Medium", fontSize: 12.5, lineHeight: 18, color: colors.warning, marginTop: 6 }}>{t(again)}</Text> : null}
      {expiryKey ? (
        <Text style={{ fontFamily: "SpaceGrotesk_700Bold", fontSize: 12, color: expiryKey === "approvals.expired" ? colors.danger : colors.textSecondary, marginTop: 4 }}>
          {t(expiryKey)}
        </Text>
      ) : null}
      {program ? <ExactText line text={program} style={{ fontFamily: "Inter_500Medium", fontSize: 13, lineHeight: 18, color: colors.textPrimary, marginTop: 6 }} /> : null}
      {decides && !outside && approval.details ? <ApprovalDetailsBlock approval={approval} /> : null}
      {/* MOB-08 (DECISION_QUEUE_V2): what approve and deny will do, before the choice. */}
      {DECISION_QUEUE_V2 && kind === "decide" && approval.status === "PENDING" ? <ConsequencesBlock approval={approval} /> : null}
      {approval.status === "PENDING" && outsideBills(approval) ? (
        <Text style={{ marginTop: 8, fontSize: 12, lineHeight: 17, color: colors.warning, fontFamily: "Inter_500Medium" }}>{t("approvals.outsideBill")}</Text>
      ) : null}
      {/* amount */}
      {approvalAmount(approval) !== null ? (
        <Text
          style={{
            fontFamily: "SpaceGrotesk_700Bold",
            fontSize: 24,
            fontWeight: "600",
            color: colors.warning,
            marginTop: 8,
            marginBottom: 12,
            letterSpacing: 0,
          }}
        >
          {smallCurrency(approvalAmount(approval))}
        </Text>
      ) : (
        <View style={{ height: 12 }} />
      )}
      {/* actions */}
      {onlyNo ?? look ? <Text accessibilityLiveRegion="polite" style={{ fontFamily: "Inter_400Regular", fontSize: 12.5, lineHeight: 18, color: colors.warning, marginBottom: 8 }}>{onlyNo ?? look}</Text> : null}
      {readFirst ? (
        <View style={{ gap: 8 }}>
          <Text style={{ fontFamily: "Inter_400Regular", fontSize: 12.5, lineHeight: 18, color: colors.textSecondary }}>{onlyNo ? null : t(readText)}</Text>
          {openFull && !onlyNo ? (
            <Button variant="primary" fullWidth onPress={openFull} accessibilityLabel={approvalActionLabel(t("approvals.openDetails"), spoken)}>
              {t("approvals.openDetails")}
            </Button>
          ) : null}
          <SiteQuestionButton card={approval} />
          {externalView || signed ? null : deny}
        </View>
      ) : decides && externalView ? (
        <ExternalAutomationPanel view={externalView} card={approval} onSettled={() => onExternalSettled?.()} />
      ) : decides ? (
        <View testID="approval-buttons" style={{ flexDirection: below ? "column" : "row", gap: 8 }}>
          <View style={below ? undefined : { flex: 1 }}>
            <Button
              variant="primary"
              fullWidth
              labelSize={labelSize}
              accessibilityLabel={approvalActionLabel(t("approvals.approve"), spoken)}
              accessibilityHint={decisionHint(approval, "APPROVED")}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                onApprove?.(approval.id);
              }}
            >
              {t("approvals.approve")}
            </Button>
          </View>
          <View style={below ? undefined : { flex: 1 }}>{deny}</View>
        </View>
      ) : kind === "answer" ? (
        // An agent question: the answer is typed on the run screen (consent gate, keyboard handling live there).
        <Button variant="primary" fullWidth icon="reply" onPress={onOpen} accessibilityLabel={approvalActionLabel(t("approvals.answerQuestion"), spoken)}>
          {t("approvals.answerQuestion")}
        </Button>
      ) : (
        // A type this build does not know: nothing to decide here, only open the run.
        <Button variant="ghost" fullWidth icon="open_in_new" onPress={onOpen} accessibilityLabel={approvalActionLabel(t("approvals.openDetails"), spoken)}>
          {t("approvals.openDetails")}
        </Button>
      )}
    </View>
  );
}

// ─── Connection-error states (molten/ember per Ilık Grafit) ───────────────────────

/** Full error card — load failed and there's nothing cached to show. */
function ConnErrorCard({ onRetry }: { onRetry: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <GlassCard padding={0} borderColor={colors.danger + "59"} style={{ marginTop: 8 }}>
      <View style={{ alignItems: "center", paddingVertical: 48, paddingHorizontal: 24 }}>
        <View
          style={{
            width: 72,
            height: 72,
            borderRadius: 22,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.danger + "40",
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
          {t("common.connError")}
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
          {t("common.connErrorSub")}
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
            borderWidth: 1,
            borderColor: colors.warning + "73",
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

/** Slim ember banner — load failed but cached data is still on screen. */
function StaleBanner({ onRetry }: { onRetry: () => void }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        borderRadius: radii.sm,
        borderWidth: 1,
        borderColor: colors.warning + "59",
        backgroundColor: colors.surface,
        paddingVertical: 8,
        paddingHorizontal: 12,
        marginTop: 8,
        marginBottom: 4,
      }}
    >
      <Icon name="cloud_off" size={15} color={colors.warning} />
      <Text
        numberOfLines={2}
        style={{
          flex: 1,
          fontSize: 11.5,
          color: colors.warning,
          fontFamily: "Inter_500Medium",
        }}
      >
        {t("common.staleData")}
      </Text>
      <Pressable
        cssInterop={false}
        onPress={onRetry}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={t("common.retry")}
        style={({ pressed }) => ({
          opacity: pressed ? 0.7 : 1,
          borderRadius: radii.pill,
          borderWidth: 1,
          borderColor: colors.warning + "73",
          minHeight: 44,
          justifyContent: "center",
          paddingHorizontal: 10,
        })}
      >
        <Text
          style={{
            fontSize: 11,
            fontWeight: "600",
            color: colors.warning,
            fontFamily: "Inter_600SemiBold",
          }}
        >
          {t("common.retry")}
        </Text>
      </Pressable>
    </View>
  );
}

// ─── MAIN SCREEN ─────────────────────────────────────────────────────────────

function validRunId(id: unknown): id is string {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
}

export default function DashboardScreen() {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.5;
  const { openWithRetry, isCurrentVisit, updateLinkContext } = useDisclosureLink(useNavigation());
  const router = useRouter();
  const token = useAppStore((s) => s.token);
  const sessionGeneration = useAppStore((s) => s.sessionGeneration);
  const user = useAppStore((s) => s.user);
  const t = useT();

  const [health, setHealth] = useState<HealthData | null>(null);
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [finance, setFinance] = useState<FinanceData | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [me, setMe] = useState<UserMe | null>(null);
  const [runPage, setRunPage] = useState<{ generation: number; rows: Run[] } | null>(null);
  const liveRuns = runPage?.generation === sessionGeneration ? runPage.rows : [];
  // Revoke detached links as each response arrives, even before React paints
  // or slower dashboard requests finish.
  const runLinks = useRef<Run[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  // The same conditions as the screen of a signed review: without them it only leads back to the Approvals tab.
  const phone = useApprovalPhone();
  const signsHere = APPROVAL_PUSH_DETAIL && phoneMatches(phone, getAuthSessionSnapshot());
  const [approvalStale, setApprovalStale] = useState(false);
  const approvalLinks = useRef<Approval[]>([]);
  const publishApprovals = useCallback((rows: Approval[]) => {
    approvalLinks.current = rows;
    setApprovals(rows);
  }, []);

  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [approvalGeneration, setApprovalGeneration] = useState<number | null>(null);
  const [listUnavailable, setListUnavailable] = useState(false);
  const [activityUnavailable, setActivityUnavailable] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const approvalSeq = useRef(0);
  // undefined: put away with the screen in the background, not refused by a read.
  const [lockSample, setLockSample] = useState<((LockSample | LockUnanswered) & { generation: number }) | null | undefined>(null);

  // Approve/Deny spend money (or halt a pipeline), so confirm first —
  // the same guard the Approvals tab uses. A single mis-tap on the
  // dashboard card must not debit a spend or stop a run silently.
  const cards = loaded && approvals.length && approvalGeneration === sessionGeneration
    ? homeApprovalCards(approvals, Date.now(), 3) : [];
  // Answered here, the result unknown, and not among the cards any more: only the card can look.
  const heldControls = useHeldControls(sessionGeneration, cards.map(c => c.approval));
  const held = loaded ? heldControls : [];
  const onBackground = useCallback(() => {
    approvalSeq.current++;
    publishApprovals([]);
    setLockSample(undefined);
  }, [publishApprovals]);
  const { prepareDecision, reconcile, pendingOnly, look } = useTabApprovalDecision(approvalStale ? [] : cards.map(c => c.approval), {
    onBackground,
    onSettled: (id, expired) => publishApprovals(expired
      ? approvalLinks.current.map(a => a.id === id ? { ...a, status: "EXPIRED" as const } : a)
      : approvalLinks.current.filter(a => a.id !== id)),
    onLook: (card, closed, text) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      if (closed) {
        Alert.alert(t("tab.approvals"), text);
        void fetchAll().catch(() => { /* retain the dashboard error state */ });
      } else publishApprovals(approvalLinks.current.map(a => a.id === card.id ? card : a));
    },
    onBlocked: (reason, why) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t("common.error"), saidHandoff(reason, why) ?? withServerText(t("approvals.handoffIncomplete", { reason: t("approvals.handoffNeedsAttention") }), reason));
    },
    onError: (e) => {
      void fetchAll().catch(() => { /* retain the dashboard error state */ });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      // BRA-322 (any flag state): the server's 409 answers become one clear message; anything else keeps its own text.
      const failureKey = refusalKey(e) ?? homeDecideErrorKey(e);
      Alert.alert(t("common.error"), failureKey ? t(failureKey) : errorMessage(e, t("dashboard.decideFailed")));
    },
  });

  const fetchAll = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    // Each fetch keeps whatever is already on screen when it fails and
    // reports success/failure so we can surface an honest error state
    // instead of rendering happy empty states off missing data.
    const seq = ++approvalSeq.current;
    const started = Date.now();
    // Access can be revoked while an unrelated dashboard request is pending.
    // Invalidate before the aggregate await, even on an aborted poll.
    // A connection that broke (status 0) is no refusal, nor is a sign-in token that could not be renewed now (401; a refused
    // renewal signs out by itself): LockStatusControl tells them apart. Without an error the answer
    // itself is not usable; that is judged where it arrives, because an aborted poll does not reach the end.
    let unanswered = false, refused = false;
    const invalidateLockSample = (error?: unknown) => {
      if (error instanceof ApiError && (error.status === 0 || error.status === 401)) unanswered = true; else refused = true;
      if (seq === approvalSeq.current && getAuthSessionSnapshot().generation === sessionGeneration) {
        setLockSample(refused ? null : { generation: sessionGeneration, unanswered: true });
      }
    };
    const bound: { rows: Approval[] | null; cut: boolean } = { rows: null, cut: false };
    const results = await Promise.all([
      api.health(token).then(answer => {
        if (boundPendingCount(answer?.activeRuns, [], 0, false) === null || boundPendingCount(answer?.pendingApprovals, [], 0, false) === null) invalidateLockSample();
        return answer;
      }).catch((error: unknown) => {
        invalidateLockSample(error);
        return null;
      }),
      api.usage(token).catch(() => null),
      api.finance(token).catch(() => null),
      api.listCompanies(token).then(rows => Array.isArray(rows) ? rows : null).catch(() => null),
      api
        // Fetch a wider page than we render: the audit log includes the
        // app's own reads, so filtering a 10-row page left almost nothing.
        // filterActivity drops read-shaped verbs — see lib/activity.ts.
        .activityLog(token, 40, 0)
        .then(d => Array.isArray(d.logs) ? filterActivity(d.logs, 10) : null)
        .catch(() => null),
      api.me(token).then(profile => profile?.tenant?.plan?.trim() ? profile : null).catch(() => null),
      api
        .listRuns(token, 10, 0)
        .then(d => {
          if (seq !== approvalSeq.current || getAuthSessionSnapshot().generation !== sessionGeneration) return false;
          const rows = d.runs.filter(r => r.status === "RUNNING" && validRunId(r.id) &&
            d.runs.filter(other => other.id === r.id).length === 1).slice(0, 3);
          runLinks.current = rows;
          setRunPage({ generation: sessionGeneration, rows });
          return true;
        })
        .catch((error: unknown) => {
          invalidateLockSample(error);
          if (seq === approvalSeq.current && getAuthSessionSnapshot().generation === sessionGeneration && approvalAccessDenied(error)) {
            runLinks.current = [];
            setRunPage(null);
          }
          return false;
        }),
      api
        .listApprovals(token, "PENDING", headers => { bound.cut = listCut(headers); })
        .then((list) => {
          if (seq !== approvalSeq.current || getAuthSessionSnapshot().generation !== sessionGeneration) return false;
          const rows = pendingOnly(list ?? []);
          bound.rows = Array.isArray(list) ? rows.filter(row => row.status === "PENDING") : null;
          if (boundPendingCount(0, bound.rows, Date.now(), bound.cut) === null) invalidateLockSample();
          reconcile(homeApprovalCards(rows, Date.now(), 3).map(c => c.approval));
          setApprovalStale(false);
          publishApprovals(rows);
          setApprovalGeneration(sessionGeneration);
          return true;
        })
        .catch((error: unknown) => {
          invalidateLockSample(error);
          if (seq === approvalSeq.current && getAuthSessionSnapshot().generation === sessionGeneration) {
            reconcile([]);
            setApprovalStale(true);
            if (approvalAccessDenied(error)) publishApprovals([]);
          }
          return false;
        }),
    ]);
    if (seq !== approvalSeq.current || getAuthSessionSnapshot().generation !== sessionGeneration) return;
    const [metrics, consumption, costs, rows, activity, profile, runsOK, approvalsOK] = results;
    if (!signal?.aborted) {
      // Lock-screen pending is bound to the authenticated pending list (MOB-11).
      const pending = metrics && bound.rows ? boundPendingCount(metrics.pendingApprovals, bound.rows, Date.now(), bound.cut) : null;
      setLockSample(refused ? null : metrics && runsOK && approvalsOK && pending !== null ? {
        generation: sessionGeneration, active: metrics.activeRuns, pending, started,
      } : unanswered ? { generation: sessionGeneration, unanswered: true } : null);
    }
    if (metrics) setHealth(metrics);
    if (consumption) setUsage(consumption);
    if (costs) setFinance(costs);
    if (activity) setLogs(activity);
    setActivityUnavailable(!activity);
    // Decide onboarding from the same refresh, never from a previous plan.
    updateLinkContext(rows?.length === 0 && profile ? profile.tenant.plan : null);
    if (rows) setCompanies(rows);
    setListUnavailable(!rows);
    setMe(profile);
    setLoaded(true);
    const okCount = results.filter(Boolean).length;
    setLoadError(okCount < results.length);
    if (okCount === 0) throw new Error("Braavolabs API unreachable");
    // Manual refreshes bypass the poll timer. Stamp only the applied result.
    if (!signal?.aborted) setLastUpdated(new Date());
  }, [token, sessionGeneration, reconcile, pendingOnly, updateLinkContext, publishApprovals]);

  useFocusPoll(fetchAll, { intervalMs: 15000 });

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    try {
      await fetchAll();
    } catch {
      // Total connectivity failure — already surfaced via loadError.
    } finally {
      setRefreshing(false);
    }
  }, [fetchAll]);

  // The dialog names what it asks about: the card can be out of sight behind it.
  const question = useCallback((id: string, decision: "APPROVED" | "REJECTED", body: string) => {
    const row = approvals.find(row => row.id === id);
    return row && isOutside(row) ? outsideQuestion(row, decision, t)
      : `${body}\n\n${askedAbout(row, t("dashboard.approvalRequired"), t)}`;
  }, [approvals, t]);

  const handleApprove = useCallback(
    (id: string) => {
      if (!token) return;
      Alert.alert(t("dashboard.confirmApproveTitle"), question(id, "APPROVED", t("dashboard.confirmApproveBody")), [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("approvals.approve"), style: "default", onPress: prepareDecision(id, "APPROVED") },
      ]);
    },
    [token, prepareDecision, question, t],
  );

  const handleDeny = useCallback(
    (id: string) => {
      if (!token) return;
      const keeps = rejectKeepsRun(approvals.find(row => row.id === id)?.type);
      Alert.alert(t("dashboard.confirmDenyTitle"), question(id, "REJECTED", t(keeps ?? "dashboard.confirmDenyBody")), [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("dashboard.deny"), style: "destructive", onPress: prepareDecision(id, "REJECTED") },
      ]);
    },
    [token, prepareDecision, question, approvals, t],
  );

  // Greeting line matching mock: "X runs streaming · Y approvals waiting"
  const greetParts: string[] = [];
  const activeRunCount = health?.activeRuns ?? 0;
  const pendingCount = health?.pendingApprovals ?? 0;
  if (activeRunCount > 0)
    greetParts.push(t("dashboard.runsStreaming", { n: activeRunCount }));
  if (pendingCount > 0)
    greetParts.push(t("dashboard.approvalsWaiting", { n: pendingCount }));
  const greetLine =
    greetParts.length > 0 ? greetParts.join(" · ") : (lastUpdated ? t("dashboard.updatedAt", { time: timeAgo(lastUpdated.toISOString()) }) : t("dashboard.syncing"));

  const spendValue = finance?.totalCostUsd;
  const spendDisplay = currency(spendValue, 0);
  // Warn if spend is non-trivial (> $200 threshold as a proxy for the "warn ember" state)
  const spendWarn = spendValue != null && Number(spendValue) > 200;

  // Error-vs-empty: with NOTHING fetched yet, zeros / "Quiet day" /
  // the welcome funnel would be fabrications — show the error card
  // instead. With cached data on screen, keep it visible and show the
  // slim stale-data banner only (poll blips never blank the screen).
  const hasData =
    !!health ||
    !!usage ||
    !!finance ||
    !!me ||
    companies.length > 0 ||
    logs.length > 0 ||
    liveRuns.length > 0 ||
    approvals.length > 0;
  const showConnError = loaded && loadError && !hasData;
  const showStaleBanner = loaded && loadError && hasData;

  const header = (
    <Header
      expanded={largeText}
      title={t("nav.commandCenter")}
      showLogo
      live
      subtitle={
        lastUpdated
          ? t("dashboard.liveUpdated", { time: timeAgo(lastUpdated.toISOString()) })
          : t("dashboard.liveSyncing")
      }
      trailing={
        <Pressable
          cssInterop={false}
          hitSlop={6}
          onPress={() => router.push("/settings")}
          accessibilityRole="button"
          accessibilityLabel={t("drawer.settings")}
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        >
          <View
            style={{
              minWidth: 44,
              minHeight: 44,
              padding: 4,
              borderRadius: radii.sm,
              backgroundColor: colors.surfaceVariant,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <LinearGradient
              colors={[colors.primary, colors.primary, colors.primary]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{
                minWidth: 32,
                minHeight: 32,
                padding: 4,
                borderRadius: 9,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  color: colors.sidebar,
                  fontWeight: "700",
                  fontSize: 12,
                  fontFamily: "SpaceGrotesk_700Bold",
                }}
              >
                {initials(user?.name ?? user?.email ?? "U")}
              </Text>
            </LinearGradient>
          </View>
        </Pressable>
      }
    />
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />

      {/* ── Header ── */}
      {!largeText && header}

      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === "android"}>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: 32,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {largeText && <View style={{ marginHorizontal: -16 }}>{header}</View>}
        {/* ── Offline / unreachable states ── */}
        {showStaleBanner && <StaleBanner onRetry={onRefresh} />}
        {showConnError && <ConnErrorCard onRetry={onRefresh} />}

        {/* ── Greeting status line (mono, dim) ── */}
        {loaded && !showConnError && (
          <Text
            key={largeText ? "greet-large" : "greet-compact"}
            style={{
              fontFamily: "SpaceGrotesk_700Bold",
              fontSize: 12,
              color: colors.textSecondary,
              marginTop: 4,
              marginBottom: 14,
              letterSpacing: 0,
              textAlign: Platform.OS === "web" ? undefined : "left",
            }}
          >
            {greetLine}
          </Text>
        )}

        {/* ── 2-col KPI grid (hidden when unreachable with no cache:
            zeros would be fabricated, not observed) ── */}
        {!showConnError && (
          <View
            key={largeText ? "kpi-large" : "kpi-compact"}
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 10,
              marginBottom: 4,
            }}
          >
            {/* Active runs — ember dot */}
            <View style={{ flexBasis: largeText ? "100%" : "48%", flexGrow: 1 }}>
              <KpiTile
                largeText={largeText}
                label={t("dashboard.kpiActiveRuns")}
                value={health?.activeRuns ?? "—"}
                dotStatus={health?.activeRuns == null ? undefined : "running"}
                loaded={loaded}
              />
            </View>
            {/* Spend — warn with ember value if above threshold */}
            <View style={{ flexBasis: largeText ? "100%" : "48%", flexGrow: 1 }}>
              <KpiTile
                largeText={largeText}
                label={t("dashboard.kpiSpend")}
                value={spendDisplay}
                dotStatus={spendValue == null || spendDisplay === "—" ? undefined : "risk"}
                warn={spendWarn}
                loaded={loaded}
              />
            </View>
            {/* Approvals — arc dot */}
            <View style={{ flexBasis: largeText ? "100%" : "48%", flexGrow: 1 }}>
              <KpiTile
                largeText={largeText}
                label={t("dashboard.pendingApprovals")}
                value={health?.pendingApprovals ?? "—"}
                dotStatus={health?.pendingApprovals == null ? undefined : "ok"}
                loaded={loaded}
              />
            </View>
            {/* Connected workspaces — arc dot */}
            <View style={{ flexBasis: largeText ? "100%" : "48%", flexGrow: 1 }}>
              <KpiTile
                largeText={largeText}
                label={t("dashboard.kpiWorkspaces")}
                value={listUnavailable && !companies.length ? "—" : companies.length}
                dotStatus={listUnavailable ? undefined : "ok"}
                loaded={loaded}
              />
            </View>
          </View>
        )}

        {token && <LockStatusControl generation={sessionGeneration}
          sample={lockSample?.generation === sessionGeneration ? lockSample : lockSample === undefined ? undefined : null}
          refresh={() => { void fetchAll().catch(() => {}); }} />}

        {/* ── Live runs section ── */}
        {(loaded ? liveRuns.length > 0 : true) && (
          <>
            <SectLabel
              dotStatus="running"
              action={t("dashboard.viewArrow")}
              onAction={() => {
                Haptics.selectionAsync();
                router.replace("/(tabs)/companies");
              }}
            >
              {t("dashboard.liveRuns")}
            </SectLabel>
            {!loaded ? (
              <View style={{ gap: 10 }}>
                <Skeleton height={78} radius={radii.lg} />
                <Skeleton height={78} radius={radii.lg} />
              </View>
            ) : (
              liveRuns.slice(0, 3).map((run) => (
                <ActiveRunRow
                  key={run.id}
                  run={run}
                  onPress={() => {
                    if (!isCurrentVisit() || runLinks.current !== liveRuns) return;
                    Haptics.selectionAsync();
                    router.push(`/runs/${run.id}`);
                  }}
                />
              ))
            )}
          </>
        )}

        {/* ── Awaiting you — ember approval cards ── */}
        {cards.length + held.length > 0 && (
          <>
            <SectLabel dotStatus="running">{t("dashboard.awaitingYou")}</SectLabel>
            {held.length > 0 ? (
              <View style={{ gap: 12, marginBottom: 12 }}>
                <HeldControls controls={held} onSettled={() => { void fetchAll().catch(() => { /* retain the dashboard error state */ }); }} />
              </View>
            ) : null}
            {cards.map(({ approval: appr, kind: rawKind, serverExpired, clockExpired }) => {
              const flags = { serverExpired, clockExpired, v2: DECISION_QUEUE_V2 };
              const kind = approvalStale ? "open" : homeCardMode(rawKind, flags);
              return (
                <ApprovalCard
                  key={appr.id}
                  approval={appr}
                  look={look?.id === appr.id ? t(look.key) : null}
                  kind={kind}
                  expiryKey={homeExpiryKey(flags)}
                  onApprove={kind === "decide" ? handleApprove : undefined}
                  onDeny={kind === "decide" ? handleDeny : undefined}
                  externalView={externalControlView(appr)}
                  onExternalSettled={() => { void fetchAll().catch(() => { /* retain the dashboard error state */ }); }}
                  onOpen={() => {
                    if (!isCurrentVisit() || approvalLinks.current !== approvals || !validRunId(appr.runId) ||
                        approvals.filter(row => row.id === appr.id).length !== 1) return;
                    router.push(`/runs/${appr.runId}`);
                  }}
                  onReadAll={() => { if (isCurrentVisit()) router.push("/(tabs)/approvals"); }}
                  onOpenSigned={signsHere && appr.id.startsWith("p16_") ? () => {
                    const tap = isCurrentVisit() ? bindApprovalTap(appr.id, getAuthSessionSnapshot()) : null;
                    if (tap) router.push({ pathname: "/approval/[id]", params: { id: appr.id, tap } });
                  } : undefined}
                />
              );
            })}
          </>
        )}

        {/* ── Workspaces + Activity (hidden when unreachable with no
            cache: the welcome funnel / "Quiet day" would be lies) ── */}
        {!showConnError && (
          <>
            <SectLabel
              action={t("dashboard.viewAll")}
              onAction={() => router.replace("/(tabs)/companies")}
            >
              {t("home.yourCompanies")}
            </SectLabel>
            <GlassCard style={{ marginBottom: 16 }} padding={16}>
              {!loaded ? (
                <View style={{ gap: 8 }}>
                  {[1, 2, 3].map((i) => (
                    <Skeleton key={i} height={56} radius={radii.sm} />
                  ))}
                </View>
              ) : !companies.length && (listUnavailable || !me) ? (
                <ConnErrorCard onRetry={onRefresh} />
              ) : companies.length === 0 ? (
                (() => {
                  const planActive = !!me && isCanonicalPaidPlan(me.tenant.plan);
                  const cta = workspaceEmptyState({ platform: Platform.OS, planActive });
                  const secondary = cta.secondary;
                  const runEmptyAction = (target: "web" | "plans") => {
                    if (!isCurrentVisit()) return;
                    if (target === "web") return openWithRetry("empty.openWeb", () => openExternalUrl(WEB_DASHBOARD_URL));
                    else router.push("/settings/plans");
                  };
                  return (
                    <EmptyState
                      icon="workspaces"
                      title={t("empty.workspaceTitle")}
                      description={t(cta.descriptionKey)}
                      actionLabel={t(cta.primary.labelKey)}
                      onAction={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        return runEmptyAction(cta.primary.target);
                      }}
                      secondaryActionLabel={secondary ? t(secondary.labelKey) : undefined}
                      onSecondaryAction={
                        secondary
                          ? () => {
                              Haptics.selectionAsync();
                              return runEmptyAction(secondary.target);
                            }
                          : undefined
                      }
                    />
                  );
                })()
              ) : (
                <View>
                  {companies.slice(0, 4).map((c, i, arr) => (
                    <CompanyRow key={c.id} company={c} isLast={i === arr.length - 1} />
                  ))}
                </View>
              )}
            </GlassCard>

            {/* ── Activity ── */}
            <SectLabel>{t("home.activity")}</SectLabel>
            <GlassCard padding={16}>
              {!loaded ? (
                <View style={{ gap: 6 }}>
                  {[1, 2, 3, 4, 5].map((i) => (
                    <Skeleton key={i} height={42} radius={8} />
                  ))}
                </View>
              ) : activityUnavailable && !logs.length ? (
                <ConnErrorCard onRetry={onRefresh} />
              ) : logs.length === 0 ? (
                <EmptyState
                  icon="bolt"
                  title={t("home.quietDay")}
                  description={t("home.noActivity")}
                />
              ) : (
                <View>
                  {logs.map((log, i, arr) => (
                    <ActivityRow key={log.id} log={log} isLast={i === arr.length - 1} />
                  ))}
                </View>
              )}
            </GlassCard>
          </>
        )}
      </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
