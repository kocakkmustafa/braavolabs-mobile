import { Pill, type PillTone } from "./Pill";
import { StatusDot } from "./StatusDot";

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

interface StatusPillProps {
  status: string;
  /** Show the leading dot. Default: true. */
  showDot?: boolean;
}

/** Pill + status dot in one — the canonical way to label a row's state. */
export function StatusPill({ status, showDot = true }: StatusPillProps) {
  const lower = status.toLowerCase();
  const tone = STATUS_TONE[lower] ?? "muted";
  const dotName = STATUS_DOT_NAME[lower] ?? (lower as never);
  return (
    <Pill
      tone={tone}
      leading={showDot ? <StatusDot status={dotName} size={6} /> : undefined}
    >
      {status}
    </Pill>
  );
}
