import { useCallback, useRef, useState } from "react";
import { AppState, ScrollView, Text, View } from "react-native";
import { Redirect, useNavigation, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { ApprovalCard } from "../(tabs)/approvals";
import { BackHeader } from "../../components/BackHeader";
import { Button } from "../../components/Button";
import { APPROVAL_PUSH_DETAIL, matchesApprovalTap, readApprovalTarget, validTarget } from "../../lib/approvalTarget";
import { api, type Approval } from "../../lib/api";
import { getTabDecisions, getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useDisclosureLink } from "../../lib/useDisclosureLink";
import { useTheme } from "../../lib/useTheme";
import { useT } from "../../lib/i18n";

export default function ApprovalRoute() {
  const { id, tap } = useLocalSearchParams();
  const [owner] = useState(getAuthSessionSnapshot);
  const generation = useAppStore(s => s.sessionGeneration);
  const token = useAppStore(s => s.token);
  const tenant = useAppStore(s => s.tenantId);
  const user = useAppStore(s => s.user?.id);
  if (!APPROVAL_PUSH_DETAIL || !validTarget(id) || typeof tap !== "string" || !matchesApprovalTap(id, owner, tap) ||
      token !== owner.token || generation !== owner.generation || tenant !== owner.tenantId || user !== owner.userId) {
    return <Redirect href="/(tabs)/approvals" />;
  }
  return <Target key={tap} id={id} tap={tap} owner={owner} />;
}

function Target({ id, owner, tap }: { id: string; tap: string; owner: ReturnType<typeof getAuthSessionSnapshot> }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const { isCurrentVisit } = useDisclosureLink(useNavigation());
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Approval | "loading" | "error" | "missing">("loading");
  const visible = useRef<Approval | null>(null);
  useFocusEffect(useCallback(() => {
    let visit = 0;
    const decisions = getTabDecisions();
    const clear = () => {
      visit++;
      visible.current = null;
      setResult("loading");
    };
    function load() {
      clear();
      if (!matchesApprovalTap(id, owner, tap)) {
        setResult("missing");
        return;
      }
      const ticket = visit;
      const current = () => ticket === visit && AppState.currentState === "active" &&
        matchesApprovalTap(id, owner, tap) && isAuthSessionCurrent(owner) && getAuthSessionSnapshot().token === owner.token;
      void readApprovalTarget(id, owner, api, current).then(row => {
        if (!current()) return;
        if (row?.status === "PENDING" && decisions.settled.has(id)) {
          setResult("missing");
          return;
        }
        visible.current = row;
        setResult(row ?? "missing");
      }).catch(() => { if (current()) setResult("error"); });
    }
    const off = decisions.subscribe(changed => {
      if (changed !== id) return;
      clear();
      setResult("missing");
    });
    const sub = AppState.addEventListener("change", state => state === "active" ? load() : clear());
    if (AppState.currentState === "active") load();
    return () => { off(); sub.remove(); clear(); };
  }, [id, owner, tap, retry]));

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <BackHeader title={t("tab.approvals")} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        {typeof result === "string" ? (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>
            {t(result === "loading" ? "common.loading" : result === "missing" ? "common.linkFailed" : "common.error")}
          </Text>
        ) : (
          <ApprovalCard approval={result} kind="open" showActions disabled={false}
            expiry={result.status === "EXPIRED" ? { kind: "server-expired" } : undefined}
            onOpen={() => {
              if (isCurrentVisit() && visible.current === result && AppState.currentState === "active" &&
                  matchesApprovalTap(id, owner, tap) && isAuthSessionCurrent(owner) && getAuthSessionSnapshot().token === owner.token &&
                  (result.status !== "PENDING" || !getTabDecisions().settled.has(id))) router.push(`/runs/${result.runId}`);
            }} />
        )}
        {result === "error" && <Button variant="primary" onPress={() => { if (isCurrentVisit()) setRetry(n => n + 1); }}>{t("common.retry")}</Button>}
        <Button variant="ghost" onPress={() => { if (isCurrentVisit()) router.replace("/(tabs)/approvals"); }}>{t("tab.approvals")}</Button>
      </ScrollView>
    </View>
  );
}
