import { Text, TextInput, View } from "react-native";
import { parseBudgetInput } from "../lib/templateLaunch";
import { launchCopy } from "../lib/launchBudgetCopy";
import { LTR_TEXT } from "../lib/bidi";
import { useTheme } from "../lib/useTheme";

/**
 * MOB-06 b: optional per-launch job budget (USD) on the workflow launch sheet. Controlled by the screen, which
 * parses the text with parseBudgetInput right before the start: empty means none, an invalid value never starts a run.
 * The server enforces the budget; this field only carries the number.
 */
export function LaunchBudgetField({ value, onChange, editable = true }: { value: string; onChange: (text: string) => void; editable?: boolean }) {
  const { colors } = useTheme();
  const invalid = parseBudgetInput(value).kind === "invalid";
  return (
    <View style={{ gap: 6, marginBottom: 12 }}>
      <Text style={{ color: colors.textPrimary, fontFamily: "Inter_600SemiBold", fontSize: 13 }}>{launchCopy("budgetLabel")}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        editable={editable}
        keyboardType="decimal-pad"
        autoCorrect={false}
        autoCapitalize="none"
        maxLength={16}
        accessibilityLabel={launchCopy("budgetLabel")}
        accessibilityHint={launchCopy("budgetHint")}
        placeholder="0.00"
        placeholderTextColor={colors.textMuted}
        style={{ ...LTR_TEXT, color: colors.textPrimary, borderColor: invalid ? colors.warning : colors.glassBorder, borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 16 }}
      />
      <Text accessibilityRole={invalid ? "alert" : undefined} style={{ color: invalid ? colors.warning : colors.textMuted, fontSize: 12, lineHeight: 18 }}>
        {invalid ? launchCopy("budgetInvalid") : launchCopy("budgetHint")}
      </Text>
    </View>
  );
}
