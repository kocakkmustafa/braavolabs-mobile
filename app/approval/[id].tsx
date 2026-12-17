import { useCallback, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Redirect, useNavigation, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { ApprovalCard } from "../(tabs)/approvals";
import { BackHeader } from "../../components/BackHeader";
import { Button } from "../../components/Button";
import { APPROVAL_PUSH_DETAIL, findApprovalTarget, validTarget } from "../../lib/approvalTarget";
import { api, type Approval } from "../../lib/api";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../../lib/store";
import { useDisclosureLink } from "../../lib/useDisclosureLink";
import { useTheme } from "../../lib/useTheme";
import { useT } from "../../lib/i18n";

export default function ApprovalRoute() {
  const { id } = useLocalSearchParams();
  const [owner] = useState(getAuthSessionSnapshot);
  const generation = useAppStore(s => s.sessionGeneration);
  if (!APPROVAL_PUSH_DETAIL || !validTarget(id) || !owner.token || generation !== owner.generation) {
    return <Redirect href="/(tabs)/approvals" />;
  }
  return <Target key={id} id={id} owner={owner} />;
}

function Target({ id, owner }: { id: string; owner: ReturnType<typeof getAuthSessionSnapshot> }) {
  const { colors } = useTheme();
  const t = useT();
  const router = useRouter();
  const { isCurrentVisit } = useDisclosureLink(useNavigation());
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Approval | "loading" | "error" | "missing">("loading");
  const visible = useRef<Approval | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    const current = () => active && isAuthSessionCurrent(owner);
    setResult("loading");
    void findApprovalTarget(id, (status, cursor) =>
      api.listApprovalsPage(getAuthSessionSnapshot().token!, status, cursor, 100), current)
      .then(row => {
        if (!current()) return;
        visible.current = row;
        setResult(row ?? "missing");
      }).catch(() => { if (current()) setResult("error"); });
    return () => { active = false; visible.current = null; setResult("loading"); };
  }, [id, owner, retry]));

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
              if (isCurrentVisit() && visible.current === result && isAuthSessionCurrent(owner)) router.push(`/runs/${result.runId}`);
            }} />
        )}
        {result === "error" && <Button variant="primary" onPress={() => { if (isCurrentVisit()) setRetry(n => n + 1); }}>{t("common.retry")}</Button>}
        <Button variant="ghost" onPress={() => { if (isCurrentVisit()) router.replace("/(tabs)/approvals"); }}>{t("tab.approvals")}</Button>
      </ScrollView>
    </View>
  );
}
