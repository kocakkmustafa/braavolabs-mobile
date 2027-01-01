import { useCallback, useRef, useState } from "react";
import { AppState, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import type { AuthSessionSnapshot } from "../lib/api";
import { advanceBuilder, type Draft } from "../lib/companyBuilder";
import { builderCopy } from "../lib/companyBuilderCopy";
import { useLocale, useT } from "../lib/i18n";
import { connectPhoneText } from "../lib/phoneProofCopy";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { useKeptText } from "../lib/useKeptText";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { between, ExactLine, ExactText, own } from "./ExactText";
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
    const consent = useAppStore.getState().aiConsentAt;
    const current = () => key !== null && visit.current === key && AppState.currentState === "active" &&
      isAuthSessionCurrent(owner) && getAuthSessionSnapshot().token === owner.token &&
      useAppStore.getState().aiConsentAt === consent;
    if (generation.current !== rendered || pending.current || disabled || !owner.token || !current()) return;
    // Apple 5.1.2(i): what is typed reaches a model, so consent comes first. The text stays in the field.
    if (!consent) {
      useAppStore.getState().setConsentSheetVisible(true);
      return;
    }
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
      const code = (e as { code?: unknown } | null)?.code;
      setNotice(connectPhoneText(code) ?? (code === "REQUEST_RUNNING" ? t("paid.running")
        : code === "REQUEST_RESULT_GONE" || code === "REQUEST_OUTCOME_UNKNOWN" ? t("paid.before") : retry));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <View style={{ gap: 10, marginBottom: 12 }}>
    {notice && <Text accessibilityRole="alert" style={style}>{notice}</Text>}
    {!open ? <Button variant="ghost" onPress={() => { setOpen(true); setNotice(undefined); }}>{start}</Button> : <>
      {ready ? <>
        <ExactText line text={draft.companySpec.name} />
        <ExactText text={draft.companySpec.description} />
        {draft.companySpec.agents.map((agent, i) =>
          <ExactLine key={i} parts={between([agent.name, ...agent.tools], " · ")} />)}
        {draft.companySpec.pipelines.map(({ name, trigger, steps, schedulePreview: p }, i) =>
          <View key={i}>
            <ExactLine parts={between([name, trigger], " · ")} />
            {p && <Text selectable style={style}>{[p.pattern, next, p.timeZone, p.nextFireLocal, "UTC", p.nextFireAt].join("\n")}</Text>}
            {[...steps].sort((a, b) => a.order - b.order).map((step, index) =>
              <ExactLine key={index} parts={[own(`${step.order}. `), ...between([step.name, step.agentRole], " · ")]} />)}
          </View>)}
      </> : <>
        <Text style={style}>{draft?.message ?? prompt}</Text>
        <Input accessibilityLabel={draft ? answer : prompt} value={text} onChangeText={setText} editable={!busy} />
      </>}
      <Button fullWidth disabled={disabled} onPress={submit}>{busy ? "…" : ready ? confirm : draft ? answer : preview}</Button>
      {ready && <Button fullWidth variant="danger" disabled={busy} onPress={() => discard(false)}>{t("approvals.reject")}</Button>}
      <Button fullWidth variant="ghost" disabled={busy} onPress={() => discard(true)}>{t("common.cancel")}</Button>
    </>}
  </View>;
}
