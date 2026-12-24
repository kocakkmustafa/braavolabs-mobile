import { Text } from "react-native";
import type { RunDetail } from "../lib/api";
import { computerAsleepSince } from "../lib/computerAsleep";
import { hostLabelKey } from "../lib/templateLaunch";
import { useLocale, useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

/** MOB-06 b: where the run was OBSERVED to execute. An absent or unreadable field reads "Unknown", never a place or a success.
 *  `computerLive` is false once the assignment's own ttlMs has run out: "computer" then reads Unknown (KOD-02 b2).
 *  A computer that said it goes to sleep is named asleep, with the time (MOB-05). */
export function RunHostLine({ run, computerLive }: { run: RunDetail | null | undefined; computerLive: boolean }) {
  const { colors } = useTheme();
  const t = useT();
  const locale = useLocale();
  const asleep = computerAsleepSince(run);
  const host = hostLabelKey(run, computerLive);
  const value = asleep ? t("launch.hostAsleep", { time: new Date(asleep).toLocaleString(locale) }) : t(host === "computer" ? "launch.hostComputer" : host === "server" ? "launch.hostServer" : "launch.hostUnknown");
  const line = asleep ? value : `${t("launch.hostLabel")}: ${value}`;
  return (
    <Text accessibilityLabel={line} style={{ color: host === "unknown" ? colors.textMuted : colors.textPrimary, marginBottom: 12 }}>
      {line}
    </Text>
  );
}
