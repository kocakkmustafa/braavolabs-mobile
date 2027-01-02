import type { Entry, SavedSource } from "./savedMemory";

export const MEMORY_EDIT_RECOVERY = process.env.EXPO_PUBLIC_MEMORY_EDIT_RECOVERY === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
export type RecoveryPort = {
  pending(query: { companyId: string; cursor?: string }, signal: AbortSignal): Promise<unknown>;
  previous(id: string, query: { companyId: string }, signal: AbortSignal): Promise<unknown>;
};
export type PendingPage = {
  items: { id: string; candidateId: string }[];
  nextCursor: string | null;
};

export function recoveryPort(source: SavedSource) {
  const port = source.edits;
  return source.membership === "OWNER" && (port?.tenantRole === "OWNER" || port?.tenantRole === "ADMIN")
    ? port.recovery : undefined;
}

function id(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(value);
}
export function exact(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(key => Object.prototype.hasOwnProperty.call(value, key));
}

// The backend uses the last candidate ID as the exclusive next cursor.
// Only the current page is held. Never retain text or accept a user-supplied cursor.
export function pendingPage(raw: unknown, cursor?: string): PendingPage {
  if (!exact(raw, ["version", "items", "nextCursor"]) || raw.version !== "memory-edit.v1" ||
      !Array.isArray(raw.items) || raw.items.length > 50) throw new Error("Invalid pending page");
  let last = cursor ?? "";
  const parents = new Set<string>();
  const items = Array.from(raw.items, row => {
    if (!exact(row, ["id", "candidateId", "status"]) || row.status !== "CANDIDATE" ||
        !id(row.id) || !id(row.candidateId) || row.id === row.candidateId ||
        parents.has(row.id) || row.candidateId <= last) throw new Error("Invalid pending row");
    last = row.candidateId;
    parents.add(row.id);
    return { id: row.id, candidateId: row.candidateId };
  });
  const { nextCursor } = raw;
  if (nextCursor !== null && (items.length !== 50 || nextCursor !== last)) throw new Error("Invalid pending cursor");
  return { items, nextCursor };
}

export function safeReplacement(content: unknown, parent: Entry): content is string {
  return typeof content === "string" && !!content.trim() && content !== parent.content &&
    !/[\u0000\ud800-\udfff\u202a-\u202e\u2066-\u2069]/u.test(content);
}

export function previousVersion(raw: unknown, parent: Entry) {
  if (!exact(raw, ["version", "id", "updatedAt", "previous"]) || raw.version !== "memory-edit.v1" ||
      raw.id !== parent.id || raw.updatedAt !== parent.updatedAt) throw new Error("Changed parent");
  const old = raw.previous;
  if (!exact(old, ["id", "updatedAt", "content"]) || !id(old.id) || old.id === parent.id ||
      typeof old.updatedAt !== "string" || new Date(old.updatedAt).toISOString() !== old.updatedAt ||
      !safeReplacement(old.content, parent)) throw new Error("Invalid previous version");
  return { id: old.id, updatedAt: old.updatedAt, content: old.content };
}
