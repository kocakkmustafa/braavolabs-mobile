import { Text } from "react-native";
import type { RunDetail } from "../lib/api";
import { machineNotice } from "../lib/codeTaskChoice";
import { t } from "../lib/i18n";
import { codeTaskShown, codeTaskSpoken } from "../lib/codeTaskSpoken";
import { useTheme } from "../lib/useTheme";

/**
 * KOD-02 b: whether a launched code task was observed on the computer the person chose. Render it only from a fresh run
 * read. `live` must be the run screen's `computerUntil > Date.now()` (the lease of the computer observation, at most
 * 15 s), not its 60 s `fresh` window. The server, another computer or an unproven one is a warning.
 * Not mounted yet: no launch can name a computer (docs/code-task-dispatch.md).
 */
export function CodeTaskMachineLine({ run, targetId, runId, live }: { run: RunDetail | null | undefined; targetId: string; runId: string; live: boolean }) {
  const { colors } = useTheme();
  const notice = machineNotice(run, targetId, runId, live);
  const values = "shortId" in notice ? { id: notice.shortId } : "seenShortId" in notice ? { id: notice.seenShortId } : {};
  const good = notice.kind === "match" || notice.kind === "lastMatch";
  const calm = good || notice.kind === "waiting";
  return (
    <Text
      accessibilityRole={calm ? undefined : "alert"}
      accessibilityLabel={codeTaskSpoken(notice.kind, values)}
      style={{ color: good ? colors.textPrimary : calm ? colors.textMuted : colors.warning, marginBottom: 12, fontSize: 13, lineHeight: 20 }}
    >
      {t(`codeTask.${notice.kind}`, codeTaskShown(values))}
    </Text>
  );
}
