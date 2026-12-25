import { useCallback, useRef, useState } from "react";
import { AppState, Button, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import type { AuthSessionSnapshot } from "../lib/api";
import { advanceBuilder, type Draft } from "../lib/companyBuilder";
import { builderCopy } from "../lib/companyBuilderCopy";
import { useLocale, useT } from "../lib/i18n";
import { connectPhoneText } from "../lib/phoneProofCopy";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "../lib/store";
import { useKeptText } from "../lib/useKeptText";
import { useTheme } from "../lib/useTheme";
import { ExactText } from "./ExactText";
import { Input } from "./Input";

export function CompanyBuilder({ owner, onCreated }: { owner: AuthSessionSnapshot; onCreated: () => void }) {
  const [start, prompt, preview, answer, next, confirm, retry, created] = builderCopy[useLocale()];
  const t = useT();
  const { colors } = useTheme();
  const style = { color: colors.textPrimary };
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [text, setText] = useState("");
  // The first description only: a later answer belongs to a question that is gone.
  useKeptText(open && !draft ? "company-builder" : null, text, setText);
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const rendered = generation.current;
  const visit = useRef<object | null>(null);
  useFocusEffect(useCallback(() => {
    visit.current = {};
    const listener = AppState.addEventListener("change", state => {
      visit.current = state === "active" ? {} : null;
    });
    return () => { visit.current = null; listener.remove(); };
  }, []));

  if (process.env.EXPO_PUBLIC_MOCK === "1") return null;
  const ready = draft?.status === "ready";
  const disabled = busy || (!ready && text.trim().length < (draft ? 1 : 10));
  function discard(close: boolean) {
    if (pending.current || generation.current !== rendered) return;
    generation.current++;
    setOpen(!close);
    setDraft(undefined);
    setNotice(undefined);
    setText("");
  }
  async function submit() {
    const key = visit.current;
    const current = () => key !== null && visit.current === key && AppState.currentState === "active" &&
      isAuthSessionCurrent(owner) && getAuthSessionSnapshot().token === owner.token;
    if (generation.current !== rendered || pending.current || disabled || !owner.token || !current()) return;
    generation.current++;
    pending.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await advanceBuilder(owner.token, text, current, draft);
      if (!current()) throw new Error("Inactive");
      setDraft(result ?? undefined);
      setText("");
      if (!result) {
        setOpen(false);
        setNotice(created);
        onCreated();
      }
    } catch (e) {
      setDraft(undefined);
      if (draft) setText("");
      setNotice(connectPhoneText((e as { code?: unknown } | null)?.code) ?? retry);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <View style={{ gap: 10, marginBottom: 12 }}>
    {notice && <Text accessibilityRole="alert" style={style}>{notice}</Text>}
    {!open ? <Button title={start} onPress={() => { setOpen(true); setNotice(undefined); }} /> : <>
      {ready ? <>
        <ExactText line text={draft.companySpec.name} />
        <ExactText text={draft.companySpec.description} />
        {draft.companySpec.agents.map((agent, i) =>
          <ExactText key={i} line text={[agent.name, ...agent.tools].join(" · ")} />)}
        {draft.companySpec.pipelines.map(({ name, trigger, steps, schedulePreview: p }, i) =>
          <View key={i}>
            <ExactText line text={`${name} · ${trigger}`} />
            {p && <Text selectable style={style}>{[p.pattern, next, p.timeZone, p.nextFireLocal, "UTC", p.nextFireAt].join("\n")}</Text>}
            {[...steps].sort((a, b) => a.order - b.order).map((step, index) =>
              <ExactText key={index} line text={`${step.order}. ${step.name} · ${step.agentRole}`} />)}
          </View>)}
      </> : <>
        <Text style={style}>{draft?.message ?? prompt}</Text>
        <Input accessibilityLabel={draft ? answer : prompt} value={text} onChangeText={setText} editable={!busy} />
      </>}
      <Button title={busy ? "…" : ready ? confirm : draft ? answer : preview} disabled={disabled} onPress={submit} />
      {ready && <Button title={t("approvals.reject")} disabled={busy} onPress={() => discard(false)} />}
      <Button title={t("common.cancel")} disabled={busy} onPress={() => discard(true)} />
    </>}
  </View>;
}
