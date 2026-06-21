import { Pill, type PillTone } from "./Pill";
import { StatusDot } from "./StatusDot";
import { useT } from "../lib/i18n";

const STATUS_TONE: Record<string, PillTone> = {
  running: "cyan",
  active: "cyan",
  completed: "green",
  approved: "green",
  paused: "amber",
  pending: "amber",
  medium: "amber",
  failed: "red",
  rejected: "red",
  high: "red",
  cancelled: "purple",
  draft: "muted",
  archived: "muted",
  low: "cyan",
};

const STATUS_DOT_NAME: Record<string, Parameters<typeof StatusDot>[0]["status"]> = {
  active: "running",
  pending: "paused",
  approved: "completed",
  rejected: "failed",
};

// Known status words we have localized labels for. Anything outside this
// set is treated as raw backend data and shown verbatim.
const KNOWN_STATUSES = new Set([
  "running",
  "active",
  "completed",
  "approved",
  "paused",
  "pending",
  "medium",
  "failed",
  "rejected",
  "high",
  "cancelled",
  "draft",
  "archived",
  "low",
]);

interface StatusPillProps {
  status: string;
  /** Show the leading dot. Default: true. */
  showDot?: boolean;
}

/** Pill + status dot in one — the canonical way to label a row's state. */
export function StatusPill({ status, showDot = true }: StatusPillProps) {
  const t = useT();
  const lower = status.toLowerCase();
  const tone = STATUS_TONE[lower] ?? "muted";
  const dotName = STATUS_DOT_NAME[lower] ?? (lower as never);
  const label = KNOWN_STATUSES.has(lower) ? t(`status.${lower}`) : status;
  return (
    <Pill
      tone={tone}
      leading={showDot ? <StatusDot status={dotName} size={6} /> : undefined}
    >
      {label}
    </Pill>
  );
}
