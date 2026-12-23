import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { api, ApiError } from "../lib/api";
import { PLAYBOOKS_PHONE } from "../lib/decisionQueueConfig";
import { useT } from "../lib/i18n";
import { saveRefusal } from "../lib/playbooks";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";

/** EK1-08: "Save as playbook" on a finished run. Drawn only when this server offers playbooks. */
export function SavePlaybookSection({ token, runId, status }: { token: string; runId: string; status: string }) {
  if (!PLAYBOOKS_PHONE || status !== "COMPLETED") return null;
  return <SaveBody key={runId} token={token} runId={runId} />;
}

function SaveBody({ token, runId }: { token: string; runId: string }) {
  const { colors } = useTheme();
  const t = useT();
  const [offered, setOffered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ key: string; done: boolean } | null>(null);
  const alive = useRef(true);
  const sending = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    api.listPlaybooks(token).then(page => { if (alive.current) setOffered(page !== null); }, () => {});
  }, [token]);

  async function save() {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setAnswer(null);
    let next: { key: string; done: boolean };
    try {
      await api.savePlaybook(token, runId);
      next = { key: "playbook.saved", done: true };
    } catch (e) {
      next = saveRefusal(e instanceof ApiError ? e.code : undefined); // a repeat is safe: a run is saved once
    }
    sending.current = false;
    if (!alive.current) return;
    setBusy(false);
    setAnswer(next);
  }

  if (!offered) return null;
  return (
    <View style={{ gap: 8, marginTop: 12 }}>
      <Button variant="ghost" loading={busy} disabled={busy || answer?.done} onPress={() => void save()}>{t("playbook.save")}</Button>
      {answer && (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
          style={{ color: answer.done ? colors.textSecondary : colors.warning, fontSize: 13, lineHeight: 20 }}>
          {t(answer.key)}
        </Text>
      )}
    </View>
  );
}
