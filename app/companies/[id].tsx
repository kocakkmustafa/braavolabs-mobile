import { useCallback, useEffect, useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { useAppStore } from "../../lib/store";
import { api, type ActivityLog, type Company, type Pipeline } from "../../lib/api";
import { colors, gradients } from "../../lib/theme";
import { initials } from "../../lib/format";
import { MeshBackground } from "../../components/MeshBackground";
import { BackHeader } from "../../components/BackHeader";
import { GlassCard } from "../../components/GlassCard";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { StatusDot } from "../../components/StatusDot";
import { Pill } from "../../components/Pill";
import { ActivityRow } from "../../components/ActivityRow";
import { PipelineRow } from "../../components/PipelineRow";
import { Skeleton } from "../../components/Skeleton";
import { EmptyState } from "../../components/EmptyState";
import { SectionHead } from "../../components/SectionHead";
import { useT } from "../../lib/i18n";

export default function CompanyDetail() {
  const t = useT();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const token = useAppStore((s) => s.token);

  const [company, setCompany] = useState<
    (Company & { agents: any[]; pipelines: Pipeline[] }) | null
  >(null);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [acting, setActing] = useState(false);

  const load = useCallback(async () => {
    if (!token || !id) return;
    await Promise.all([
      api.getCompany(token, id).then(setCompany).catch(() => {}),
      api
        .companyActivity(token, id, 10)
        .then((d) => setLogs(d.logs ?? []))
        .catch(() => {}),
    ]);
    setLoaded(true);
  }, [token, id]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const setStatus = async (next: "ACTIVE" | "PAUSED") => {
    if (!token || !id || acting) return;
    setActing(true);
    try {
      const updated = await api.setCompanyStatus(token, id, next);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setCompany((prev) => (prev ? { ...prev, status: updated.status } : prev));
    } catch (e) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert("Error", e instanceof Error ? e.message : "Failed to update status");
    } finally {
      setActing(false);
    }
  };

  const archive = () => {
    if (!token || !id) return;
    Alert.alert(
      "Archive company?",
      "Pipelines won't trigger and the company will be hidden. Restore from the web dashboard.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Archive",
          style: "destructive",
          onPress: async () => {
            setActing(true);
            try {
              await api.archiveCompany(token, id);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
              router.back();
            } catch (e) {
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
              Alert.alert("Error", e instanceof Error ? e.message : "Failed to archive");
            } finally {
              setActing(false);
            }
          },
        },
      ],
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.voidBase }}>
      <MeshBackground />
      <BackHeader
        trailing={
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              backgroundColor: "rgba(255,255,255,0.04)",
              borderWidth: 1,
              borderColor: "rgba(255,255,255,0.06)",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="more_horiz" size={20} color={colors.textSecondary} />
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: 32,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.cyanBright}
          />
        }
      >
        {!loaded ? (
          <Skeleton height={140} radius={20} style={{ marginBottom: 16 }} />
        ) : !company ? (
          <EmptyState icon="workspaces" title={t("companies.notFound")} />
        ) : (
          <>
            {/* Hero — centered xl avatar + name + meta */}
            <View
              style={{
                alignItems: "center",
                paddingTop: 8,
                paddingBottom: 20,
              }}
            >
              <LinearGradient
                colors={[gradients.brand[0], gradients.brand[1], gradients.brand[2]]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{
                  width: 88,
                  height: 88,
                  borderRadius: 24,
                  alignItems: "center",
                  justifyContent: "center",
                  shadowColor: colors.cyanBright,
                  shadowOpacity: 0.3,
                  shadowRadius: 32,
                  shadowOffset: { width: 0, height: 0 },
                  elevation: 10,
                }}
              >
                <Text
                  style={{
                    fontSize: 32,
                    fontWeight: "700",
                    color: colors.voidDeepest,
                    fontFamily: "SpaceGrotesk_700Bold",
                  }}
                >
                  {initials(company.name)}
                </Text>
              </LinearGradient>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  marginTop: 14,
                }}
              >
                <Text
                  style={{
                    fontSize: 24,
                    fontWeight: "700",
                    color: colors.textPrimary,
                    fontFamily: "SpaceGrotesk_700Bold",
                    letterSpacing: -0.5,
                  }}
                >
                  {company.name}
                </Text>
                <StatusDot
                  status={company.status === "ACTIVE" ? "running" : "paused"}
                  ping={company.status === "ACTIVE"}
                  size={9}
                />
              </View>
              <Text
                style={{
                  fontSize: 12,
                  color: colors.textMuted,
                  marginTop: 4,
                  fontFamily: "Inter_400Regular",
                }}
              >
                {company.status} · {company.pipelines?.length ?? 0} pipelines
              </Text>
            </View>

            {/* Description card + primitives */}
            {company.description && (
              <GlassCard style={{ marginBottom: 12 }}>
                <Text
                  style={{
                    fontSize: 13,
                    color: colors.textSecondary,
                    lineHeight: 20,
                    fontFamily: "Inter_400Regular",
                  }}
                >
                  {company.description}
                </Text>
                {company.primitives?.length > 0 && (
                  <View
                    style={{
                      flexDirection: "row",
                      flexWrap: "wrap",
                      gap: 6,
                      marginTop: 12,
                    }}
                  >
                    {company.primitives.map((p, i) => (
                      <Pill key={p} tone={i === 0 ? "cyan" : i === 1 ? "purple" : "muted"}>
                        {p}
                      </Pill>
                    ))}
                  </View>
                )}
              </GlassCard>
            )}

            {/* Action buttons */}
            {company.status !== "ARCHIVED" && (
              <View
                style={{
                  flexDirection: "row",
                  gap: 10,
                  paddingBottom: 16,
                }}
              >
                {company.status === "ACTIVE" ? (
                  <Button
                    variant="ghost"
                    onPress={() => setStatus("PAUSED")}
                    icon="pause"
                    loading={acting}
                    style={{ flex: 1 }}
                    fullWidth
                  >
                    Pause
                  </Button>
                ) : (
                  <Button
                    onPress={() => setStatus("ACTIVE")}
                    icon="play_arrow"
                    loading={acting}
                    style={{ flex: 1 }}
                    fullWidth
                  >
                    Resume
                  </Button>
                )}
                <Button
                  variant="danger"
                  onPress={archive}
                  icon="archive"
                  disabled={acting}
                  style={{ flex: 1 }}
                  fullWidth
                >
                  Archive
                </Button>
              </View>
            )}

            {/* Stats row */}
            <View style={{ flexDirection: "row", gap: 10, marginBottom: 16 }}>
              <Stat
                icon="person"
                value={company.agents?.length ?? 0}
                label="Agents"
                color={colors.cyanLight}
              />
              <Stat
                icon="account_tree"
                value={company.pipelines?.length ?? 0}
                label="Pipelines"
                color={colors.purpleLight}
              />
            </View>

            <SectionHead title={t("companies.workflows")} />
            <GlassCard style={{ marginBottom: 16 }} padding={16}>
              {(company.pipelines ?? []).length === 0 ? (
                <EmptyState icon="account_tree" title="No workflows yet" />
              ) : (
                company.pipelines.map((p, i, arr) => (
                  <PipelineRow
                    key={p.id}
                    pipeline={p}
                    isLast={i === arr.length - 1}
                  />
                ))
              )}
            </GlassCard>

            <SectionHead title="Recent activity" />
            <GlassCard padding={16}>
              {logs.length === 0 ? (
                <EmptyState icon="bolt" title="No recent activity" />
              ) : (
                logs.map((log, i, arr) => (
                  <ActivityRow key={log.id} log={log} isLast={i === arr.length - 1} />
                ))
              )}
            </GlassCard>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Stat({
  icon,
  value,
  label,
  color,
}: {
  icon: string;
  value: number | string;
  label: string;
  color: string;
}) {
  return (
    <GlassCard style={{ flex: 1 }} padding={14}>
      <Icon name={icon} size={18} color={color} />
      <Text
        style={{
          fontSize: 22,
          marginTop: 8,
          color: colors.textPrimary,
          fontFamily: "SpaceGrotesk_700Bold",
          fontWeight: "700",
          letterSpacing: -0.5,
        }}
      >
        {value}
      </Text>
      <Text
        style={{
          fontSize: 11,
          color: colors.textMuted,
          textTransform: "uppercase",
          letterSpacing: 0.6,
          fontFamily: "Inter_600SemiBold",
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </GlassCard>
  );
}
