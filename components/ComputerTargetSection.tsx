import { useState } from "react";
import { I18nManager, Platform, Text, TextInput, View } from "react-native";
import { announceCommand } from "../lib/announceCommand";
import { computerRows } from "../lib/codeTaskChoice";
import { codeTaskShown, codeTaskSpoken } from "../lib/codeTaskSpoken";
import { computerName } from "../lib/computerTarget";
import { useT } from "../lib/i18n";
import type { ComputerTarget, NameProblem } from "../lib/useComputerTarget";
import { useKeptText } from "../lib/useKeptText";
import { useTheme } from "../lib/useTheme";
import { Button } from "./Button";
import { CodeTaskPicker } from "./CodeTaskPicker";
import { ExactText } from "./ExactText";
import { Skeleton } from "./Skeleton";

/** KOD-02: on a workflow that runs on a computer, which one, and a name for a computer that has none. Starts nothing. */
export function ComputerTargetSection({ target, disabled }: { target: ComputerTarget; disabled: boolean }) {
  const { colors } = useTheme();
  const t = useT();
  const { computers, choice, setChoice, reload, rename, work } = target;
  if (computers === undefined) return <Skeleton height={96} radius={12} style={{ marginBottom: 12 }} />;
  const rows = computerRows(computers) ?? [];
  return (
    <View style={{ marginBottom: 4 }}>
      {work ? (
        <View style={{ gap: 6, marginBottom: 12 }}>
          <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 13 }}>{t("codeTask.workTitle")}</Text>
          {/* Whole, never cut: this is what the start agrees to. React Native swaps left and right in a right-to-left layout. */}
          <ExactText dir="ltr" strict text={work.text} style={{ textAlign: I18nManager.isRTL ? "right" : "left", color: colors.textSecondary, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontSize: 12, lineHeight: 18 }} />
        </View>
      ) : null}
      <CodeTaskPicker computers={computers} choice={choice} onChange={setChoice} disabled={disabled} />
      {computers === null ? (
        <Button variant="ghost" onPress={() => { void reload(); }} disabled={disabled} style={{ marginBottom: 12 }}>{t("common.retry")}</Button>
      ) : null}
      {rows.map((row, index) => !row.usable && row.reason === "unnamed" && row.shortId && computers ? (
        <ComputerNameForm key={computers[index].computerId} computerId={computers[index].computerId} shortId={row.shortId} rename={rename} disabled={disabled} />
      ) : null)}
      <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 18, marginBottom: 12 }}>{t("codeTask.approveLater")}</Text>
    </View>
  );
}

function ComputerNameForm({ computerId, shortId, rename, disabled }: {
  computerId: string; shortId: string; rename: ComputerTarget["rename"]; disabled: boolean;
}) {
  const { colors } = useTheme();
  const t = useT();
  const [text, setText] = useState("");
  useKeptText(`computer-name:${computerId}`, text, setText);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<NameProblem | null>(null);
  const tell = (key: NameProblem) => {
    setProblem(key);
    // iOS VoiceOver does not read a new alert by itself.
    if (Platform.OS === "ios") announceCommand(t(`codeTask.${key}`));
  };
  const save = async () => {
    if (busy || disabled) return;
    if (computerName(text) === null) { tell("nameRefused"); return; }
    setBusy(true);
    setProblem(null);
    const refused = await rename(computerId, text);
    // A saved name makes this form go away with the next list.
    setBusy(false);
    if (refused) tell(refused);
  };
  return (
    <View style={{ gap: 8, marginBottom: 12 }}>
      <Text accessibilityLabel={codeTaskSpoken("nameHelp", { id: shortId })} style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 20 }}>
        {t("codeTask.nameHelp", codeTaskShown({ id: shortId }))}
      </Text>
      <TextInput
        value={text}
        onChangeText={(next) => { setText(next); setProblem(null); }}
        editable={!busy && !disabled}
        maxLength={64}
        autoCorrect={false}
        returnKeyType="done"
        onSubmitEditing={() => { void save(); }}
        accessibilityLabel={codeTaskSpoken("nameLabel", { id: shortId })}
        placeholder={t("codeTask.namePlaceholder")}
        placeholderTextColor={colors.textMuted}
        style={{ color: colors.textPrimary, borderColor: problem ? colors.warning : colors.outline, borderWidth: 1, borderRadius: 10, minHeight: 48, padding: 10, fontSize: 16 }}
      />
      {problem ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: colors.warning, fontSize: 12, lineHeight: 18 }}>{t(`codeTask.${problem}`)}</Text> : null}
      <Button variant="ghost" onPress={() => { void save(); }} loading={busy} disabled={disabled || !text.trim()}>{t("codeTask.nameSave")}</Button>
    </View>
  );
}
