import { Text } from "react-native";
import type { RunDetail } from "../lib/api";
import { hostLabelKey } from "../lib/templateLaunch";
import { launchCopy } from "../lib/launchBudgetCopy";
import { useTheme } from "../lib/useTheme";

/** MOB-06 b: where the run was OBSERVED to execute. An absent or unreadable field reads "Unknown", never a place or a success. */
export function RunHostLine({ run }: { run: RunDetail | null | undefined }) {
  const { colors } = useTheme();
  const host = hostLabelKey(run);
  const value = launchCopy(host === "computer" ? "hostComputer" : host === "server" ? "hostServer" : "hostUnknown");
  return (
    <Text accessibilityLabel={`${launchCopy("hostLabel")}: ${value}`} style={{ color: host === "unknown" ? colors.textMuted : colors.textPrimary, marginBottom: 12 }}>
      {launchCopy("hostLabel")}: {value}
    </Text>
  );
}
