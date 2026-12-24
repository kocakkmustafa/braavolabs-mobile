import { Text } from "react-native";
import type { RunDetail } from "../lib/api";
import { executorLines } from "../lib/executorProof";
import { useT } from "../lib/i18n";
import { useTheme } from "../lib/useTheme";

/** OTO-06: the owner's computer at work, and whether it signed for the result. The run's status says "finished", this line
 *  says "proven"; neither stands for the other. A state of a working run needs a fresh read, the proof of an ended one stays. */
export function RunExecutorLine({ run, fresh, computerLive }: { run: RunDetail | null | undefined; fresh: boolean; computerLive: boolean }) {
  const { colors } = useTheme();
  const t = useT();
  if (!run || (run.status === "RUNNING" && !fresh)) return null;
  const [line] = executorLines(run, computerLive);
  if (!line) return null;
  return (
    <Text style={{ color: line === "executor.proven" || line === "executor.online" ? colors.textPrimary : colors.textMuted, marginBottom: 12 }}>
      {t(line)}
    </Text>
  );
}
