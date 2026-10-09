import { useTheme } from "../../lib/useTheme";
import { useCallback, useRef, useState } from "react";
import { Alert, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAppStore, getAuthSessionSnapshot, isAuthSessionCurrent } from "../../lib/store";
import { useApprovalDecision } from "../../lib/useApprovalDecision";
import { api, type Approval } from "../../lib/api";
import { withOfflineFallback } from "../../lib/offlineFallback";
import { radii } from "../../lib/theme";
import { useFocusPoll } from "../../lib/useFocusPoll";
import { currency } from "../../lib/format";
import { timeAgo } from "../../lib/timeAgo";
import { MeshBackground } from "../../components/MeshBackground";
import { Header } from "../../components/Header";
import { SegmentedTabs } from "../../components/SegmentedTabs";
import { GlassCard } from "../../components/GlassCard";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { EmptyState } from "../../components/EmptyState";
import { Skeleton } from "../../components/Skeleton";
import { useT, errorMessage } from "../../lib/i18n";

type Tab = "PENDING" | "APPROVED" | "REJECTED";

// Ember (#FF7A1A) — the FORGE "running / energy" accent, used as the
// approval-card border and amount display color per the mock.

export default function ApprovalsScreen() {
  const { colors } = useTheme();
  const t = useT();
  const token = useAppStore((s) => s.token);
  const sessionGeneration = useAppStore((s) => s.sessionGeneration);

  const [tab, setTab] = useState<Tab>("PENDING");
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // Pending-approval IDs seen on the previous poll — `null` until the
  // first load so opening the screen doesn't buzz for existing items.
  // Backs the "haptic on new" promise in the footer note.
  const knownPendingIdsRef = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [data, pending] = await Promise.all([
        api.listApprovals(token, tab),
        tab === "PENDING"
          ? Promise.resolve(null)
          : api.listApprovals(token, "PENDING").catch(() => [] as Approval[]),
      ]);
      setApprovals(data);
      const pendingList = tab === "PENDING" ? data : pending ?? [];
      setPendingCount(pendingList.length);

      // Haptic when a brand-new pending approval shows up in a poll.
      const prevIds = knownPendingIdsRef.current;
      if (prevIds && pendingList.some((a) => !prevIds.has(a.id))) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
      knownPendingIdsRef.current = new Set(pendingList.map((a) => a.id));
      setLoadError(false);
    } catch {
      // Keep whatever is already on screen and flag the failure so we
      // render an honest error state instead of a fake "Caught up".
      setLoadError(true);
    } finally {
      setLoaded(true);
    }
  }, [token, tab]);

  useFocusPoll(load, { intervalMs: tab === "PENDING" ? 10000 : 60000 });

  const onRefresh = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const submitDecision = useApprovalDecision({
    scopeKey: sessionGeneration,
    captureSession: getAuthSessionSnapshot,
    isSessionCurrent: (session) => !!session.token && isAuthSessionCurrent(session),
    request: (id, decision) => withOfflineFallback((opts) => api.decideApproval(token!, id, decision, undefined, opts)),
    onBusy: (id, active) => setBusy(active ? id : null),
    onCommit: (id) => {
      setApprovals((prev) => prev.filter((a) => a.id !== id));
      setPendingCount((c) => Math.max(0, c - 1));
    },
    onSuccess: () => { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); },
    onBlocked: (reason) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t("common.error"), t("approvals.handoffIncomplete", { reason: reason ?? t("approvals.handoffNeedsAttention") }));
    },
    onError: (e) => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert(t("common.error"), errorMessage(e, t("approvals.decideFailed")));
    },
  });

  const decide = (id: string, decision: "APPROVED" | "REJECTED") => {
    Alert.alert(
      decision === "APPROVED" ? t("approvals.approveTitle") : t("approvals.rejectTitle"),
      decision === "APPROVED"
        ? t("approvals.approveBody")
        : t("approvals.rejectBody"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: decision === "APPROVED" ? t("approvals.approve") : t("approvals.reject"),
          style: decision === "APPROVED" ? "default" : "destructive",
          onPress: () => submitDecision(id, decision),
        },
      ],
    );
  };

  const totalPending = approvals.reduce(
    (sum, a) => sum + Number(a.costUsd ?? 0),
    0,
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <Header
        title={t("tab.approvals")}
        subtitle={
          tab === "PENDING" && approvals.length > 0
            ? t("approvals.awaitingCall", { amount: currency(totalPending) })
            : t("approvals.subtitle")
        }
      />
      <SegmentedTabs<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: "PENDING", label: t("approvals.pending"), count: pendingCount },
          { value: "APPROVED", label: t("approvals.approved") },
          { value: "REJECTED", label: t("approvals.rejected") },
        ]}
      />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cyanBright}
          />
        }
      >
        {/* Offline with cached approvals still on screen — slim stale banner */}
        {loaded && loadError && approvals.length > 0 && (
          <StaleBanner onRetry={onRefresh} />
        )}

        {!loaded ? (
          <View style={{ gap: 12 }}>
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} height={170} radius={radii.md} />
            ))}
          </View>
        ) : loadError && approvals.length === 0 ? (
          // Connection failed with nothing cached — an honest error card,
          // never a fake "Caught up".
          <ConnErrorCard onRetry={onRefresh} />
        ) : approvals.length === 0 ? (
          <GlassCard padding={0}>
            <EmptyState
              icon={
                tab === "PENDING"
                  ? "check_circle"
                  : tab === "APPROVED"
                  ? "verified_user"
                  : "block"
              }
              title={
                tab === "PENDING"
                  ? t("approvals.emptyPendingTitle")
                  : tab === "APPROVED"
                  ? t("approvals.emptyApprovedTitle")
                  : t("approvals.emptyRejectedTitle")
              }
              description={
                tab === "PENDING"
                  ? t("approvals.emptyPendingDesc")
                  : tab === "APPROVED"
                  ? t("approvals.emptyApprovedDesc")
                  : t("approvals.emptyRejectedDesc")
              }
            />
          </GlassCard>
        ) : (
          <View style={{ gap: 12 }}>
            {approvals.map((a) => (
              <ApprovalCard
                key={a.id}
                approval={a}
                disabled={busy === a.id}
                showActions={tab === "PENDING"}
                onDecide={(d) => decide(a.id, d)}
              />
            ))}
          </View>
        )}

        {/* Footer mono note — matches mock: "Polling every 10s · haptic on new" */}
        {tab === "PENDING" && loaded && (
          <Text
            style={{
              textAlign: "center",
              marginTop: 20,
              fontSize: 11,
              fontFamily: "Inter_400Regular",
              color: colors.textFaint,
              letterSpacing: 0,
            }}
          >
            {t("approvals.pollingNote")}
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

function ApprovalCard({
  approval,
  showActions,
  disabled,
  onDecide,
}: {
  approval: Approval;
  showActions: boolean;
  disabled: boolean;
  onDecide: (d: "APPROVED" | "REJECTED") => void;
}) {
  const { colors } = useTheme();
  const t = useT();
  // Pick a contextual icon by reason keyword.
  const reason = approval.reason ?? t("approvals.reasonFallback");
  const icon =
    /email|mail/i.test(reason)
      ? "mail"
      : /publish|blog|content/i.test(reason)
      ? "campaign"
      : /purchase|buy|pay/i.test(reason)
      ? "shopping_cart"
      : "verified_user";

  const company =
    typeof approval.payload === "object" && approval.payload !== null && "company" in approval.payload
      ? String((approval.payload as { company?: string }).company ?? "")
      : "";

  return (
    // Ember-bordered card per FORGE mock (.mappr):
    // border 1px solid rgba(255,122,26,.35), gradient bg from ember@8% to transparent
    <View
      style={{
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: (colors.warning + "59"),
        backgroundColor: colors.surface,
        overflow: "hidden",
        // metal gradient base beneath ember tint
        shadowColor: colors.warning,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.06,
        shadowRadius: 6,
        elevation: 1,
      }}
    >
      <View style={{ padding: 15 }}>
        {/* WHAT — white, 14px medium */}
        <Text
          style={{
            fontSize: 14,
            fontWeight: "500",
            color: colors.textPrimary,
            fontFamily: "Inter_500Medium",
            lineHeight: 20,
          }}
        >
          {reason}
        </Text>

        {/* WHY — agent/context + time, text-mid 12px */}
        <Text
          style={{
            fontSize: 12,
            color: colors.textSecondary,
            marginTop: 3,
            fontFamily: "Inter_400Regular",
            lineHeight: 17,
          }}
        >
          {company ? `${company} · ` : ""}
          {timeAgo(approval.createdAt)}
        </Text>

        {/* Payload detail rows (collapsed context) */}
        {Object.keys(approval.payload ?? {}).length > 0 && (
          <View
            style={{
              marginTop: 10,
              padding: 10,
              borderRadius: radii.sm,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.glassBorder,
            }}
          >
            {Object.entries(approval.payload)
              .slice(0, 4)
              .map(([k, v]) => (
                <View
                  key={k}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    paddingVertical: 2,
                  }}
                >
                  <Text
                    style={{
                      color: colors.textFaint,
                      fontSize: 11,
                      fontFamily: "Inter_400Regular",
                    }}
                  >
                    {k}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: colors.textSecondary,
                      fontSize: 11,
                      fontFamily: "Inter_400Regular",
                      flexShrink: 1,
                      marginLeft: 12,
                      textAlign: "right",
                    }}
                  >
                    {String(v)}
                  </Text>
                </View>
              ))}
          </View>
        )}

        {/* DRAFT ARTIFACT (D5) — when the approval is about generated content,
            show the real draft (subject + body) so the user reviews the work
            before approving. Spend-only approvals have no artifact. */}
        {approval.artifact?.body ? (
          <View
            style={{
              marginTop: 10,
              borderRadius: radii.sm,
              borderWidth: 1,
              borderColor: colors.glassBorder,
              backgroundColor: colors.selected,
              overflow: "hidden",
            }}
          >
            {/* Header row: kind + AI-generated label */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 11,
                paddingVertical: 8,
                borderBottomWidth: 1,
                borderBottomColor: colors.glassBorder,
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
                color={colors.cyanBright}
              />
              <Text
                style={{
                  fontSize: 11,
                  color: colors.cyanBright,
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
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "600",
                  color: colors.textPrimary,
                  fontFamily: "Inter_500Medium",
                  paddingHorizontal: 11,
                  paddingTop: 9,
                }}
              >
                {approval.artifact.title}
              </Text>
            ) : null}

            {/* Body — scrollable, capped height */}
            <ScrollView
              style={{ maxHeight: 180 }}
              nestedScrollEnabled
              contentContainerStyle={{ paddingHorizontal: 11, paddingVertical: 9 }}
            >
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 18,
                  color: colors.textSecondary,
                  fontFamily: "Inter_400Regular",
                }}
              >
                {approval.artifact.body}
              </Text>
            </ScrollView>
          </View>
        ) : null}

        {/* AMT — ember display font, 24px bold — the focal number.
            Only render the dollar line for spend approvals (costUsd > 0) so a
            content-only approval doesn't show a misleading "$0.00". */}
        {Number(approval.costUsd ?? 0) > 0 ? (
          <Text
            style={{
              fontSize: 24,
              color: colors.warning,
              fontFamily: "SpaceGrotesk_700Bold",
              fontWeight: "700",
              letterSpacing: 0,
              marginTop: 8,
              marginBottom: showActions ? 12 : 0,
            }}
          >
            {currency(Number(approval.costUsd ?? 0), 2)}
          </Text>
        ) : showActions ? (
          <View style={{ height: 12 }} />
        ) : null}

        {/* ACTIONS — Approve (arc pill primary) / Deny (ghost) — flex row */}
        {showActions && (
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              variant="primary"
              onPress={() => onDecide("APPROVED")}
              disabled={disabled}
              icon="check"
              style={{ flex: 1 }}
              fullWidth
            >
              {t("approvals.approve")}
            </Button>
            <Button
              variant="ghost"
              onPress={() => onDecide("REJECTED")}
              disabled={disabled}
              icon="close"
              style={{ flex: 1 }}
              fullWidth
            >
              {t("approvals.deny")}
            </Button>
          </View>
        )}

        {/* Resolved-state badge for non-pending tabs */}
        {!showActions && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 }}>
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 999,
                backgroundColor:
                  approval.status === "APPROVED" ? colors.cobaltGlow : colors.danger,
              }}
            />
            <Text
              style={{
                fontSize: 11,
                fontFamily: "Inter_400Regular",
                color:
                  approval.status === "APPROVED" ? colors.cyanBright : colors.danger,
                textTransform: "uppercase",
                letterSpacing: 0,
              }}
            >
              {approval.status === "APPROVED" ? t("approvals.approved") : t("approvals.rejected")}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

// ─── Connection-error states (molten/ember per FORGE) ───────────────────────

/** Full error card — load failed and there's nothing cached to show. */
function ConnErrorCard({ onRetry }: { onRetry: () => void }) {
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
        marginBottom: 12,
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
          paddingVertical: 4,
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
