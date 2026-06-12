import { useCallback, useRef, useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type Approval } from "../../lib/api";
import { colors, radii } from "../../lib/theme";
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
import { useT } from "../../lib/i18n";

type Tab = "PENDING" | "APPROVED" | "REJECTED";

// Ember (#FF7A1A) — the FORGE "running / energy" accent, used as the
// approval-card border and amount display color per the mock.
const EMBER = "#FF7A1A";
const EMBER_BG = "rgba(255,122,26,0.08)";
const EMBER_BORDER = "rgba(255,122,26,0.35)";

export default function ApprovalsScreen() {
  const t = useT();
  const token = useAppStore((s) => s.token);

  const [tab, setTab] = useState<Tab>("PENDING");
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loaded, setLoaded] = useState(false);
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
    } catch {
      // surface silently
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

  const decide = (id: string, decision: "APPROVED" | "REJECTED") => {
    Alert.alert(
      decision === "APPROVED" ? "Approve action?" : "Reject action?",
      decision === "APPROVED"
        ? "The pipeline will continue and any spend will be debited."
        : "The pipeline will halt. You can review the audit trail later.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: decision === "APPROVED" ? "Approve" : "Reject",
          style: decision === "APPROVED" ? "default" : "destructive",
          onPress: async () => {
            if (!token) return;
            setBusy(id);
            try {
              await api.decideApproval(token, id, decision);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              setApprovals((prev) => prev.filter((a) => a.id !== id));
              setPendingCount((c) => Math.max(0, c - 1));
            } catch (e) {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
              Alert.alert("Error", e instanceof Error ? e.message : "Failed to decide");
            } finally {
              setBusy(null);
            }
          },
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
            ? `${currency(totalPending)} awaiting your call`
            : "Spend gates and risk decisions"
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
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cyanBright}
          />
        }
      >
        {!loaded ? (
          <View style={{ gap: 12 }}>
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} height={170} radius={radii.md} />
            ))}
          </View>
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
                  ? "Caught up"
                  : tab === "APPROVED"
                  ? "No approved actions yet"
                  : "No rejections"
              }
              description={
                tab === "PENDING"
                  ? "Nothing waiting on you. We'll ping you when something needs a decision."
                  : tab === "APPROVED"
                  ? "Approved actions roll up here for the audit trail."
                  : "Anything you've blocked appears here for the audit trail."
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
              fontFamily: "JetBrainsMono_400Regular",
              color: colors.textFaint,
              letterSpacing: 0.2,
            }}
          >
            Polling every 10s · haptic on new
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
  // Pick a contextual icon by reason keyword.
  const reason = approval.reason ?? "Approval required";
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
        borderColor: EMBER_BORDER,
        backgroundColor: EMBER_BG,
        overflow: "hidden",
        // metal gradient base beneath ember tint
        shadowColor: EMBER,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.12,
        shadowRadius: 12,
        elevation: 3,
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
              backgroundColor: "rgba(11,13,18,0.55)",
              borderWidth: 1,
              borderColor: "rgba(255,255,255,0.04)",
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

        {/* AMT — ember display font, 24px bold — the focal number */}
        <Text
          style={{
            fontSize: 24,
            color: EMBER,
            fontFamily: "SpaceGrotesk_700Bold",
            fontWeight: "700",
            letterSpacing: -0.5,
            marginTop: 8,
            marginBottom: showActions ? 12 : 0,
          }}
        >
          {currency(Number(approval.costUsd ?? 0), 2)}
        </Text>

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
              Approve
            </Button>
            <Button
              variant="ghost"
              onPress={() => onDecide("REJECTED")}
              disabled={disabled}
              icon="close"
              style={{ flex: 1 }}
              fullWidth
            >
              Deny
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
                letterSpacing: 0.5,
              }}
            >
              {approval.status === "APPROVED" ? "Approved" : "Rejected"}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}
