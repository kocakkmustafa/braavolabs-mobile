import { Platform, Pressable, Text, View } from "react-native";
import { announceCommand } from "../lib/announceCommand";
import type { EnrolledComputer } from "../lib/codeTaskDispatch";
import { computerRows, confirmComputer, pickComputer, readChoice, type ComputerChoice } from "../lib/codeTaskChoice";
import { codeTaskCopy, codeTaskSpoken } from "../lib/codeTaskCopy";
import { LTR_TEXT } from "../lib/bidi";
import { useTheme } from "../lib/useTheme";

/**
 * KOD-02 b: which of the owner's computers a code task goes to. Two separate taps: pick a row, then tap that computer's
 * short id. Nothing is preselected. `computers` must be the server's list for this owner; null means it was not read.
 * The caller passes every newly read list through `settleChoice`. Controlled, sends nothing. Not mounted yet: the platform has no route that lists the computers (docs/code-task-dispatch.md).
 */
export function CodeTaskPicker({ computers, choice, onChange, disabled = false }: {
  computers: readonly EnrolledComputer[] | null;
  choice: ComputerChoice;
  onChange: (choice: ComputerChoice) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const rows = computerRows(computers);
  const state = readChoice(computers, choice);
  const note = { color: colors.textMuted, fontSize: 12, lineHeight: 18 };
  return (
    <View style={{ gap: 8, marginBottom: 12 }}>
      <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 13 }}>{codeTaskCopy("title")}</Text>
      {rows === null ? <Text accessibilityRole="alert" style={{ ...note, color: colors.warning }}>{codeTaskCopy("listUnavailable")}</Text>
        : rows.length === 0 ? <Text style={note}>{codeTaskCopy("listEmpty")}</Text> : null}
      <View accessibilityRole="radiogroup" accessibilityLabel={codeTaskCopy("title")} style={{ gap: 8 }}>
        {(rows ?? []).map((row, index) => {
          const checked = row.usable && state.kind === "picked" && row.computerId === choice.targetId;
          const off = disabled || !row.usable;
          const problem = row.usable ? "" : codeTaskCopy(row.reason === "revoked" ? "rowRevoked" : "rowUnsafe");
          const spoken = [row.label, problem, row.shortId ? codeTaskSpoken("rowId", { id: row.shortId }) : ""].filter(Boolean).join(", ");
          return (
            <Pressable
              key={row.usable ? row.computerId : `unusable-${index}`}
              accessibilityRole="radio"
              accessibilityLabel={spoken}
              accessibilityState={{ checked, disabled: off }}
              disabled={off}
              onPress={() => { if (row.usable && !off) onChange(pickComputer(choice, row.computerId)); }}
              style={{ minHeight: 48, justifyContent: "center", paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: checked ? colors.primary : colors.glassBorder, opacity: off ? 0.5 : 1 }}
            >
              {row.label ? <Text style={{ color: checked ? colors.primary : colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 14 }}>{row.label}</Text> : null}
              {problem ? <Text style={note}>{problem}</Text> : null}
              {row.shortId ? <Text style={note}>{codeTaskCopy("rowId", { id: row.shortId })}</Text> : null}
            </Pressable>
          );
        })}
      </View>
      {state.kind === "gone" && rows !== null ? <Text accessibilityRole="alert" style={{ ...note, color: colors.warning }}>{codeTaskCopy("gone")}</Text> : null}
      {state.kind === "picked" && !state.confirmed ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 20 }}>{codeTaskCopy("confirmPrompt", { label: state.label })}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={codeTaskSpoken("confirmAction", { label: state.label, id: state.shortId })}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => {
              if (disabled) return;
              onChange(confirmComputer(choice, state.shortId));
              // iOS VoiceOver ignores accessibilityLiveRegion, and this button goes away.
              if (Platform.OS === "ios") announceCommand(codeTaskSpoken("confirmed", { label: state.label, id: state.shortId }));
            }}
            style={{ minHeight: 48, alignItems: "center", justifyContent: "center", padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.primary, opacity: disabled ? 0.5 : 1 }}
          >
            <Text style={{ ...LTR_TEXT, color: colors.primary, fontFamily: "Inter_600SemiBold", fontSize: 18 }}>{state.shortId}</Text>
          </Pressable>
        </View>
      ) : null}
      {state.kind === "picked" && state.confirmed ? (
        <Text accessibilityLiveRegion="polite" accessibilityLabel={codeTaskSpoken("confirmed", { label: state.label, id: state.shortId })} style={{ color: colors.textPrimary, fontSize: 13, lineHeight: 20 }}>
          {codeTaskCopy("confirmed", { label: state.label, id: state.shortId })}
        </Text>
      ) : null}
    </View>
  );
}
