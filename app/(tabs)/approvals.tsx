import { useCallback, useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type Approval } from "../../lib/api";
import { colors } from "../../lib/theme";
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

export default function ApprovalsScreen() {
  const t = useT();
  const token = useAppStore((s) => s.token);

  const [tab, setTab] = useState<Tab>("PENDING");
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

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
      if (tab === "PENDING") {
        setPendingCount(data.length);
      } else if (pending) {
        setPendingCount(pending.length);
      }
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
              <Skeleton key={i} height={170} radius={20} />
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
    <GlassCard padding={16}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 10,
            backgroundColor: "rgba(251,191,36,0.10)",
            borderWidth: 1,
            borderColor: "rgba(251,191,36,0.20)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name={icon} size={18} color={colors.warning} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={{
              fontSize: 14,
              fontWeight: "600",
              color: colors.textPrimary,
              fontFamily: "Inter_600SemiBold",
              lineHeight: 19,
            }}
          >
            {reason}
          </Text>
          <Text
            style={{
              fontSize: 11,
              color: colors.textMuted,
              marginTop: 4,
              fontFamily: "Inter_400Regular",
            }}
          >
            {company ? `${company} · ` : ""}
            {timeAgo(approval.createdAt)}
          </Text>
        </View>
        <Text
          style={{
            fontSize: 22,
            color: colors.warning,
            fontFamily: "SpaceGrotesk_700Bold",
            fontWeight: "700",
            letterSpacing: -0.5,
          }}
        >
          {currency(Number(approval.costUsd ?? 0), 2)}
        </Text>
      </View>

      {Object.keys(approval.payload ?? {}).length > 0 && (
        <View
          style={{
            marginTop: 12,
            padding: 12,
            borderRadius: 12,
            backgroundColor: "rgba(5,8,16,0.5)",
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
                  paddingVertical: 3,
                }}
              >
                <Text
                  style={{
                    color: colors.textMuted,
                    fontSize: 12,
                    fontFamily: "Inter_400Regular",
                  }}
                >
                  {k}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.textSecondary,
                    fontSize: 12,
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

      {showActions && (
        <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
          <Button
            variant="danger"
            onPress={() => onDecide("REJECTED")}
            disabled={disabled}
            icon="close"
            style={{ flex: 1 }}
            fullWidth
          >
            Reject
          </Button>
          <Button
            onPress={() => onDecide("APPROVED")}
            disabled={disabled}
            icon="check"
            style={{ flex: 1 }}
            fullWidth
          >
            Approve
          </Button>
        </View>
      )}
    </GlassCard>
  );
}
