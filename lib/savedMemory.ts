import { pendingPage, recoveryPort, type PendingPage } from "./memoryRecovery";
import { memoryEditor, type EditPort, type EditView } from "./memoryEdit";
import type { AuthSessionSnapshot } from "./api";

export const SAVED_MEMORY_READ = process.env.EXPO_PUBLIC_MEMORY_CONSENT === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";

// The future authenticated adapter must replace this immutable source and abort
// its signal on membership loss. Never infer membership from the tenant role.
export type SavedSource = Readonly<{
  tenantId: string; userId: string; generation: number; companyId: string;
  membership: "MEMBER" | "OWNER"; signal: AbortSignal;
  edits?: EditPort;
  list(query: { companyId: string; status: "APPROVED" }, signal: AbortSignal): Promise<unknown>;
  detail(id: string, query: { companyId: string }, signal: AbortSignal): Promise<unknown>;
}>;
export type Entry = Readonly<{
  id: string; type: "EPISODIC" | "SEMANTIC" | "PROCEDURAL"; content: string; updatedAt: string;
}>;
export type SavedView =
  | { state: "closed" | "loading" | "error" }
  | ({ state: "pending" } & PendingPage)
  | { state: "list"; rows: Entry[]; editFailed?: boolean }
  /** `editFailed`: the editor has ended without success, and the entry stays for the choice of roles that is open beside it. */
  | { state: "detail"; entry: Entry; editor?: EditView; editFailed?: boolean };

function entry(raw: unknown): Entry {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      Object.keys(raw).sort().join(",") !== "content,id,type,updatedAt") throw new Error("Invalid projection");
  const { id, type, content, updatedAt } = raw as Record<string, unknown>;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(id) ||
      (type !== "EPISODIC" && type !== "SEMANTIC" && type !== "PROCEDURAL") ||
      typeof content !== "string" || !content.trim() || /[\u0000\ud800-\udfff\u202a-\u202e\u2066-\u2069]/u.test(content) ||
      typeof updatedAt !== "string" || !Number.isFinite(Date.parse(updatedAt)) ||
      new Date(updatedAt).toISOString() !== updatedAt) throw new Error("Invalid saved item");
  return { id, type, content, updatedAt };
}

export function member(source: SavedSource, owner: AuthSessionSnapshot, companyId: string) {
  return !!owner.token && !!owner.tenantId && !!owner.userId && !!companyId &&
    source.signal.aborted === false && (source.membership === "OWNER" || source.membership === "MEMBER") &&
    source.tenantId === owner.tenantId && source.userId === owner.userId &&
    source.generation === owner.generation && source.companyId === companyId;
}

// A single visible view, never persisted. All transitions discard the previous
// contents. A detached row cannot initiate a read on a subsequent visit.
export function savedReader(source: SavedSource, companyId: string, owner: () => AuthSessionSnapshot,
  focused: () => boolean, publish: (view: SavedView) => void, editing = false, recovery = false) {
  const history = editing && recovery ? recoveryPort(source) : undefined;
  const page = Symbol();
  let editor: ReturnType<typeof memoryEditor>;
  let request: AbortController | null = null;
  let disposed = false;
  /** A choice of agent roles is open beside the entry that is shown. */
  let choosing = false;
  let view: SavedView = { state: "closed" };
  const valid = () => !disposed && focused() && member(source, owner(), companyId);
  function close() {
    editor?.dispose();
    editor = undefined;
    request?.abort();
    request = null;
    view = { state: "closed" };
    if (!disposed) publish(view);
  }
  source.signal.addEventListener("abort", close);
  async function read(from: SavedView, id?: string | typeof page, failed = false) {
    if (disposed || from !== view || view.state === "loading") return;
    if (!valid()) return close();
    const candidate = from.state === "pending" ? from.items.find(item => item.id === id) : undefined;
    if (id === page || candidate) {
      if (!history || history !== recoveryPort(source)) return close();
      if (from.state !== "list" && from.state !== "pending") return;
      if (id === page && from.state === "pending" && !from.nextCursor) return;
    } else if (id !== undefined && (view.state !== "list" || !view.rows.some(row => row.id === id))) return;
    editor?.dispose();
    editor = undefined;
    choosing = false;
    const current = new AbortController();
    request = current;
    publish(view = { state: "loading" });
    try {
      if (id === page && history) {
        const cursor = from.state === "pending" ? from.nextCursor ?? undefined : undefined;
        const raw = await history.pending(cursor ? { companyId, cursor } : { companyId }, current.signal);
        if (request !== current) return;
        if (!valid() || history !== recoveryPort(source)) return close();
        view = { state: "pending", ...pendingPage(raw, cursor) };
        request = null;
        publish(view);
        return;
      }
      if (id === page) return close();
      const result = id === undefined
        ? await source.list({ companyId, status: "APPROVED" }, current.signal)
        : await source.detail(id, { companyId }, current.signal);
      if (request !== current) return;
      if (!valid()) return close();
      if (id !== undefined) {
        const detail = entry(result);
        if (detail.id !== id) throw new Error("Wrong item");
        if (editing) {
          editor = memoryEditor(source, detail, valid,
            next => publish(view = { state: "detail", entry: detail, editor: next }),
            error => {
              if (error && choosing && valid()) publish(view = { state: "detail", entry: detail, editFailed: true });
              else void read(view, undefined, error);
            }, !!history, () => choosing);
        }
        if (candidate) {
          if (!editor?.recover || recoveryPort(source) !== history) return close();
          request = null;
          await editor.recover(candidate.candidateId);
          return;
        }
        view = { state: "detail", entry: detail, editor: editor?.initial };
      } else {
        if (!Array.isArray(result) || result.length > 50) throw new Error("Invalid list");
        const rows = Array.from(result, entry);
        if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("Duplicate item");
        view = failed ? { state: "list", rows, editFailed: true } : { state: "list", rows };
      }
    } catch {
      if (request !== current) return;
      if (!valid()) return close();
      view = { state: "error" };
    }
    request = null;
    publish(view);
  }
  return {
    initial: view, read, close, pending: history && ((from: SavedView) => read(from, page)),
    setChoosing(open: boolean) { choosing = open; },
    /** Something about the entry is on its way, and the entry may be closed by it. */
    busy: () => view.state === "detail" && view.editor?.stage === "busy",
    dispose() {
      disposed = true;
      source.signal.removeEventListener("abort", close);
      close();
    },
  };
}
