/** Pure model for the "Şu an" layer (Ilık Grafit M3). Data comes only from existing run buckets. */
import type { InboxRun } from "./inboxModel";

export type NowKind = "approval" | "error" | "working";
export const NOW_ORDER: readonly NowKind[] = ["approval", "error", "working"];
export const NOW_GLYPH: Record<NowKind, string> = { approval: "◆", error: "■", working: "●" };
export const NOW_ROW_CAP = 5;

export interface NowRow {
  id: string;
  kind: NowKind;
  title: string | null;
  company: string | null;
}
export interface NowSection {
  kind: NowKind;
  total: number;
  rows: NowRow[];
}

export interface NowInput {
  needs_approval: readonly InboxRun[];
  stuck: readonly InboxRun[];
  working: readonly InboxRun[];
}

const toRow = (kind: NowKind) => (run: InboxRun): NowRow => ({
  id: run.id,
  kind,
  title: run.pipeline?.name?.trim() || null,
  company: run.pipeline?.company?.name?.trim() || null,
});

/** Approval first, then error, then working; empty sections omitted. */
export function buildNowSections(input: NowInput): NowSection[] {
  const byKind: Record<NowKind, readonly InboxRun[]> = {
    approval: input.needs_approval,
    error: input.stuck,
    working: input.working,
  };
  return NOW_ORDER.flatMap((kind) => {
    const runs = byKind[kind];
    if (runs.length === 0) return [];
    return [{ kind, total: runs.length, rows: runs.slice(0, NOW_ROW_CAP).map(toRow(kind)) }];
  });
}

/** Where a row leads: approvals live in the approvals screen, everything else in the run page. */
export function nowRowRoute(row: NowRow): string {
  return row.kind === "approval" ? "/(tabs)/approvals" : `/runs/${encodeURIComponent(row.id)}`;
}
