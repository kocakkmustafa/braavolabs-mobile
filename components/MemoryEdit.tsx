import { useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { changed, type EditView } from "../lib/memoryEdit";
import { useT } from "../lib/i18n";
import { useKeptText } from "../lib/useKeptText";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { ExactText } from "./ExactText";

function Draft({ original, editor }: { original: string; editor: Extract<EditView, { stage: "draft" }> }) {
  const [text, setText] = useState(original);
  const latest = useRef(original);
  useKeptText(`memory:${original}`, changed(original, text) ? text : "", value => { latest.current = value; setText(value); });
  const { colors } = useTheme();
  const t = useT();
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.textSecondary }}>{t("memory.editNote")}</Text>
      <TextInput multiline value={text} onChangeText={value => { latest.current = value; setText(value); }} accessibilityLabel={t("memory.propose")}
        autoCorrect={false} spellCheck={false} autoComplete="off" importantForAutofill="no"
        style={{ color: colors.textPrimary, padding: 12, minHeight: 96, borderWidth: 1, borderColor: colors.textMuted, borderRadius: 10 }} />
      <Text style={{ color: colors.textSecondary }}>{text.length} / 8000</Text>
      <Button disabled={!changed(original, text)} onPress={() => editor.propose(text)}>{t("memory.propose")}</Button>
      {editor.previous && (
        <Button variant="ghost" disabled={text !== original}
          onPress={() => { if (latest.current === original) editor.previous?.(); }}>
          {t("memory.previous")}
        </Button>
      )}
    </View>
  );
}

/** `held`: nothing that closes the entry can be decided now. */
export function MemoryEdit({ original, editor, held = false }: { original: string; editor: EditView; held?: boolean }) {
  const { colors } = useTheme();
  const t = useT();
  if (editor.stage === "draft") return <Draft original={original} editor={editor} />;
  if (editor.stage === "busy") return <Text style={{ color: colors.textSecondary }}>{t("common.loading")}</Text>;
  const labels = {
    RESTORE: t("memory.restore"), PROPOSE: t("memory.propose"), UNDO: t("memory.withdraw"),
    APPROVE: t("memory.replace"), REJECT: t("memory.rejectEdit"),
  };
  return (
    <View style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={{ color: colors.textSecondary }}>{t(editor.stage === "confirm" && editor.action === "RESTORE" ? "memory.previous" : "memory.proposed")}</Text>
      <ExactText text={editor.content} style={{ fontSize: 16, lineHeight: 24 }} />
      {editor.stage === "pending" && <>
        <Button onPress={editor.preview}>{t("memory.reviewEdit")}</Button>
        <Button variant="ghost" disabled={held} onPress={editor.withdraw}>{labels.UNDO}</Button>
      </>}
      {editor.stage === "review" && <>
        {editor.withdraw && <Button variant="ghost" disabled={held} onPress={editor.withdraw}>{labels.UNDO}</Button>}
        <Button disabled={held} onPress={() => editor.choose("APPROVE")}>{labels.APPROVE}</Button>
        <Button variant="ghost" disabled={held} onPress={() => editor.choose("REJECT")}>{labels.REJECT}</Button>
      </>}
      {editor.stage === "confirm" && <>
        <Text style={{ color: colors.textSecondary }}>{t("memory.confirmEdit")}</Text>
        <Button disabled={held} onPress={editor.confirm}>{labels[editor.action]}</Button>
        <Button variant="ghost" onPress={editor.cancel}>{t("common.cancel")}</Button>
      </>}
    </View>
  );
}
