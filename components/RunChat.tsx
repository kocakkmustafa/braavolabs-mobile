import { useEffect, useReducer, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { mobileRunChat } from "../lib/run-chat-api";
import { useLocale } from "../lib/i18n";
import { useKeptText } from "../lib/useKeptText";
import { connectPhoneText } from "../lib/phoneProofCopy";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "../lib/store";
import { ChatEditor, chatLabels } from "../lib/run-chat";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";

type Props = { id: string; eligible: () => boolean };

export function RunChat({ id, eligible }: Props) {
  const generation = useAppStore(s => s.sessionGeneration);
  const tenant = useAppStore(s => s.tenantId);
  const user = useAppStore(s => s.user?.id);
  return <Panel key={JSON.stringify([id, generation, tenant, user])} id={id} eligible={eligible} />;
}

function Panel({ id, eligible }: Props) {
  const { colors } = useTheme();
  useLocale(); // Draws again when the language changes.
  const labels = chatLabels();
  const [session, setSession] = useState<{ editor: ChatEditor; controller: AbortController }>();
  const visit = useRef(eligible);
  const [, render] = useReducer(x => x + 1, 0);
  useEffect(() => () => session?.controller.abort(), [session]);
  const edited = session?.editor.original;
  useKeptText(edited ? `run-chat:${id}:${edited.id}` : null, edited && session.editor.draft !== edited.content ? session.editor.draft : "",
    value => { session?.editor.setDraft(value); render(); });
  function open() {
    if (!eligible()) return;
    const owner = getAuthSessionSnapshot();
    const controller = new AbortController();
    visit.current = eligible;
    const editor = new ChatEditor(mobileRunChat(id, controller.signal, () =>
      isAuthSessionCurrent(owner) ? getAuthSessionSnapshot().token : null, () => visit.current), labels,
      error => connectPhoneText((error as { code?: unknown } | null)?.code));
    setSession({ editor, controller });
    void editor.act("page").then(render);
  }
  if (!session) return <Button variant="ghost" onPress={open} style={{ marginBottom: 12 }}>{labels.open}</Button>;
  const { editor, controller } = session;
  const shown = editor.conflict;
  function act(action: Parameters<ChatEditor["act"]>[0]) {
    if (!session || !eligible() || editor.busy) return;
    visit.current = eligible;
    void editor.act(action, shown).then(render);
    render();
  }
  const style = { color: colors.textPrimary };
  const action = editor.conflict === null ? "reload" : editor.conflict ? "replace" : "save";
  return <View style={{ gap: 8, paddingVertical: 12 }}>
    <Button variant="ghost" onPress={() => { controller.abort(); setSession(undefined); }}>{labels.close}</Button>
    <Text style={style}>{labels.note}</Text>
    <Text accessibilityLiveRegion="polite" style={style}>{editor.busy ? "…" : editor.status}</Text>
    {editor.original ? <>
      {editor.conflict !== undefined && <Text style={style}>{labels.conflict}</Text>}
      {editor.conflict && <Text style={style}>v{editor.conflict.revision} · {editor.conflict.content}</Text>}
      <TextInput multiline autoCorrect={false} spellCheck={false} autoComplete="off" accessibilityLabel={labels.draft}
        style={{ ...style, borderWidth: 1, borderColor: colors.text2, padding: 10, minHeight: 80 }}
        editable={!editor.busy} value={editor.draft} onChangeText={value => { if (!editor.busy) { editor.setDraft(value); render(); } }} />
      <Button disabled={editor.busy} onPress={() => act(action)}>{labels[action]}</Button>
      <Button variant="ghost" disabled={editor.busy} onPress={() => { editor.select(); render(); }}>{labels.cancel}</Button>
    </> : !editor.busy && <>
      {!editor.rows.length && <Text style={style}>{labels.empty}</Text>}
      {editor.rows.map(row => <Text accessibilityRole="button" style={{ ...style, padding: 12 }} key={row.id}
        onPress={() => { editor.select(row); render(); }}>v{row.revision} · {row.content}</Text>)}
      {(!!editor.next || editor.status === labels.failed) && <Button variant="ghost" onPress={() => act("page")}>{labels.next}</Button>}
    </>}
  </View>;
}
