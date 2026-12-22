import { Text } from "react-native";
import type { RunDetail } from "../lib/api";
import { hostLabelKey } from "../lib/templateLaunch";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

/** MOB-06 b: where the run was OBSERVED to execute. An absent or unreadable field reads "Unknown", never a place or a success.
 *  `computerLive` is false once the assignment's own ttlMs has run out: "computer" then reads Unknown (KOD-02 b2). */
export function RunHostLine({ run, computerLive }: { run: RunDetail | null | undefined; computerLive: boolean }) {
  const { colors } = useTheme();
  const t = useT();
  const host = hostLabelKey(run, computerLive);
  const value = t(host === "computer" ? "launch.hostComputer" : host === "server" ? "launch.hostServer" : "launch.hostUnknown");
  return (
    <Text accessibilityLabel={`${t("launch.hostLabel")}: ${value}`} style={{ color: host === "unknown" ? colors.textMuted : colors.textPrimary, marginBottom: 12 }}>
      {t("launch.hostLabel")}: {value}
    </Text>
  );
}
