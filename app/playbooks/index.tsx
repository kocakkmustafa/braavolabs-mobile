import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BackHeader } from "../../components/BackHeader";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { GlassCard } from "../../components/GlassCard";
import { MeshBackground } from "../../components/MeshBackground";
import { Skeleton } from "../../components/Skeleton";
import { api } from "../../lib/api";
import { PLAYBOOKS_PHONE } from "../../lib/decisionQueueConfig";
import { useT } from "../../lib/i18n";
import { blockedKey, capLines, type Playbook } from "../../lib/playbooks";
import { useAppStore } from "../../lib/store";
import { useTheme } from "../../lib/useTheme";

/** EK1-08: the saved jobs. Never kept across an account change. */
export default function PlaybooksRoute() {
  const generation = useAppStore(s => s.sessionGeneration);
  const tenant = useAppStore(s => s.tenantId);
  const token = useAppStore(s => s.token);
  if (!PLAYBOOKS_PHONE || !token) return null;
  return <PlaybooksScreen key={JSON.stringify([generation, tenant])} token={token} />;
}

function PlaybooksScreen({ token }: { token: string }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const [items, setItems] = useState<Playbook[] | null>(null);
  const [offered, setOffered] = useState(true);
  const [cursor, setCursor] = useState<string | null>(null);
  /** The page that could not be read ("" = the first one). */
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  /** Only the request sent last may draw. */
  const turn = useRef(0);
  useEffect(() => () => { turn.current++; }, []);

  const load = useCallback(async (from = "") => {
    const mine = ++turn.current;
    setBusy(true);
    setFailed(null);
    try {
      const page = await api.listPlaybooks(token, from);
      if (mine !== turn.current) return;
      setOffered(page !== null);
      const got = page?.items ?? [];
      setItems(old => (from ? [...(old ?? []), ...got.filter(p => !old?.some(o => o.id === p.id))] : got));
      setCursor(page?.nextCursor ?? null);
    } catch {
      if (mine !== turn.current) return;
      setFailed(from);
    }
    setBusy(false);
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const small = { color: colors.textSecondary, fontSize: 13, lineHeight: 20 } as const;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <MeshBackground />
      <BackHeader title={t("playbook.title")} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, paddingTop: 4, gap: 12 }}
        refreshControl={<RefreshControl refreshing={busy && items !== null} onRefresh={() => void load()} tintColor={colors.primary} />}>
        <Text style={small}>{t("playbook.note")}</Text>
        {items === null && failed === null && <Skeleton height={96} />}
        {items?.map(p => {
          const blocked = p.refusal !== null;
          return (
            <Pressable key={p.id} disabled={blocked} accessibilityRole={blocked ? undefined : "button"}
              accessibilityState={{ disabled: blocked }} onPress={() => router.push(`/workflows/${p.id}`)}>
              <GlassCard style={{ gap: 4 }}>
                <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: "600" }}>{p.name}</Text>
                <Text style={small}>
                  {[t("playbook.steps", { value: p.stepCount }), ...capLines(p.cap).map(([k, value]) => t(k, { value }))].join(" · ")}
                </Text>
                {p.imported && <Text style={small}>{t("playbook.imported")}</Text>}
                {p.refusal !== null && <Text style={{ ...small, color: colors.warning }}>{t(blockedKey(p.refusal))}</Text>}
              </GlassCard>
            </Pressable>
          );
        })}
        {items?.length === 0 && failed === null && <EmptyState title={t(offered ? "playbook.empty" : "playbook.notOffered")} />}
        {failed !== null && (
          <View style={{ gap: 8 }}>
            <Text accessibilityRole="alert" style={{ ...small, color: colors.warning }}>{t("playbook.loadFailed")}</Text>
            <Button variant="ghost" onPress={() => void load(failed)}>{t("common.retry")}</Button>
          </View>
        )}
        {cursor !== null && failed === null && (
          <Button variant="ghost" loading={busy} disabled={busy} onPress={() => void load(cursor)}>{t("playbook.more")}</Button>
        )}
      </ScrollView>
    </View>
  );
}
