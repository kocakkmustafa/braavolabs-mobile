import { Text } from "react-native";
import type { RunDetail } from "../lib/api";
import { machineNotice } from "../lib/codeTaskChoice";
import { codeTaskCopy, codeTaskSpoken } from "../lib/codeTaskCopy";
import { useTheme } from "../lib/useTheme";

/**
 * KOD-02 b: whether a launched code task was observed on the computer the person chose. Render it only from a fresh run
 * read (like RunHostLine). Only an exact match reads as good; the server, another computer or an unproven one is a warning.
 * Not mounted yet: no launch can name a computer (docs/code-task-dispatch.md).
 */
export function CodeTaskMachineLine({ run, targetId, runId }: { run: RunDetail | null | undefined; targetId: string; runId: string }) {
  const { colors } = useTheme();
  const notice = machineNotice(run, targetId, runId);
  const values = notice.kind === "match" ? { id: notice.shortId } : notice.kind === "other" ? { id: notice.seenShortId } : {};
  const calm = notice.kind === "match" || notice.kind === "waiting";
  return (
    <Text
      accessibilityRole={calm ? undefined : "alert"}
      accessibilityLabel={codeTaskSpoken(notice.kind, values)}
      style={{ color: notice.kind === "match" ? colors.textPrimary : calm ? colors.textMuted : colors.warning, marginBottom: 12, fontSize: 13, lineHeight: 20 }}
    >
      {codeTaskCopy(notice.kind, values)}
    </Text>
  );
}
