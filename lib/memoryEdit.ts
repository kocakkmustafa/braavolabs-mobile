import { previousVersion, safeReplacement, type RecoveryPort } from "./memoryRecovery";
import type { Entry, SavedSource } from "./savedMemory";

export const SAVED_MEMORY_EDIT = process.env.EXPO_PUBLIC_MEMORY_EDIT === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
const version = "memory-edit.v1";
const replacement = "memory-replacement.v1";
type Edit = { version: typeof version; companyId: string; confirmed: true } & (
  | { action: "PROPOSE"; updatedAt: string; content: string }
  | { action: "RESTORE"; updatedAt: string; previousId: string; previousUpdatedAt: string }
  | { action: "UNDO"; candidateId: string });
type Decision = "APPROVE" | "REJECT";
type Consent = { version: typeof replacement; companyId: string; confirmed: true; action: Decision;
  review: string; expiresAtMs: number };

// No live implementation. A future adapter must bind the current tenant role
// independently of company membership and retire the source on either change.
export type EditPort = Readonly<{
  recovery?: RecoveryPort;
  tenantRole: "OWNER" | "ADMIN";
  edit(id: string, body: Edit, signal: AbortSignal): Promise<unknown>;
  preview(id: string, body: { action: "PREVIEW"; companyId: string }, signal: AbortSignal):
    Promise<{ response: unknown; serverNowMs: number }>;
  decide(id: string, body: Consent, signal: AbortSignal): Promise<unknown>;
}>;

export type EditView =
  | { stage: "draft"; previous?: () => void; propose(content: string): void }
  | { stage: "busy" }
  | { stage: "pending"; content: string; withdraw(): void; preview(): void }
  | { stage: "review"; withdraw?: () => void; content: string; choose(decision: Decision): void }
  | { stage: "confirm"; action: Edit["action"] | Decision; content: string; confirm(): void; cancel(): void };

/** What ends with the entry closed. */
const closes = (action: Edit["action"] | Decision) => action === "UNDO" || action === "APPROVE" || action === "REJECT";
/** A decision that closes the entry can be made here. */
export const decides = (view: EditView) => view.stage === "pending" || view.stage === "review" || (view.stage === "confirm" && closes(view.action));

export function changed(original: string, content: string) {
  return typeof content === "string" && content !== original && content.length <= 8000 &&
    !!content.trim() && !/[\u0000\ud800-\udfff\u202a-\u202e\u2066-\u2069]/u.test(content);
}
function shape(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(value, k));
}

function checkPreview(raw: unknown, parent: Entry, id: string, companyId: string, expected: string | undefined, now: number) {
  if (!shape(raw, ["version", "item", "review", "expiresAtMs", "replaces"]) || raw.version !== replacement ||
      typeof raw.review !== "string" || !/^[a-f0-9]{64}$/.test(raw.review) ||
      !Number.isSafeInteger(now) || now <= 0 || typeof raw.expiresAtMs !== "number" ||
      !Number.isSafeInteger(raw.expiresAtMs) || raw.expiresAtMs <= now || raw.expiresAtMs - now > 300000 ||
      !shape(raw.replaces, ["id", "updatedAt"]) || raw.replaces.id !== parent.id ||
      raw.replaces.updatedAt !== parent.updatedAt) throw new Error("Invalid replacement");
  const item = raw.item;
  if (!shape(item, ["id", "companyId", "type", "content", "confidence", "updatedAt"]) ||
      item.id !== id || item.companyId !== companyId || item.type !== parent.type || !safeReplacement(item.content, parent) ||
      (expected !== undefined && item.content !== expected) ||
      typeof item.confidence !== "number" || !Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1 ||
      typeof item.updatedAt !== "string" || new Date(item.updatedAt).toISOString() !== item.updatedAt ||
      Date.parse(item.updatedAt) > now || item.updatedAt < parent.updatedAt) throw new Error("Changed candidate");
  return { content: item.content, proof: { review: raw.review, expiresAtMs: raw.expiresAtMs } };
}

// One editor belongs to one fresh detail. Detached callbacks and delayed
// responses lose their authority even when an identical detail reappears.
// `held`: a choice beside the entry is open, and it would be gone with the entry.
export function memoryEditor(source: SavedSource, parent: Entry, valid: () => boolean,
  publish: (state: EditView) => void, reload: (failed: boolean) => void, recovery = false, held: () => boolean = () => false) {
  const { companyId, edits } = source;
  const allowed = () => valid() && source.membership === "OWNER" && source.edits === edits &&
    (edits?.tenantRole === "OWNER" || edits?.tenantRole === "ADMIN");
  if (!edits || !allowed()) return;
  const port = edits;
  const history = recovery ? edits.recovery : undefined;
  const controller = new AbortController();
  const { signal } = controller;
  let state: EditView;
  const started = performance.now();
  // Local detail freshness bound only. A preview can shorten but never extend it.
  let deadline = started + 300000;
  let timer: ReturnType<typeof setTimeout>;
  function dispose() {
    clearTimeout(timer);
    controller.abort();
  }
  function finish(failed: boolean) {
    if (signal.aborted) return;
    dispose();
    reload(failed);
  }
  function usable(expected: EditView) {
    if (signal.aborted || expected !== state) return false;
    const now = performance.now();
    if (!allowed() || !(now >= started && now < deadline)) {
      finish(true);
      return false;
    }
    return true;
  }
  function display(next: EditView) {
    state = next;
    publish(next);
  }
  async function run(expected: EditView, task: () => Promise<void>) {
    if (!usable(expected)) return;
    display({ stage: "busy" });
    try { await task(); } catch { finish(true); }
  }
  function confirm(action: Edit["action"] | Decision, content: string, task: () => Promise<void>, cancel: () => void) {
    const next: EditView = { stage: "confirm", action, content,
      confirm: () => { if (!(closes(action) && held())) void run(next, task); }, cancel: () => { if (usable(next)) cancel(); } };
    display(next);
  }
  const edit = { version, companyId, confirmed: true } as const;
  function propose(body: Extract<Edit, { action: "PROPOSE" | "RESTORE" }>, content: string) {
    confirm(body.action, content, async () => {
      const result = await port.edit(parent.id, body, signal);
      if (!usable(state)) return;
      if (!shape(result, ["version", "id", "candidateId", "status"]) || result.version !== version ||
          result.id !== parent.id || result.status !== "CANDIDATE" || typeof result.candidateId !== "string" ||
          !/^[A-Za-z0-9_-]{1,200}$/.test(result.candidateId) || result.candidateId === parent.id ||
          (body.action === "RESTORE" && result.candidateId === body.previousId)) return finish(true);
      pending(result.candidateId, content);
    }, () => display(draft()));
  }
  function draft(): EditView {
    const next: EditView = { stage: "draft",
      previous: history && (() => void run(next, async () => {
        const result = await history.previous(parent.id, { companyId }, signal);
        if (!usable(state)) return;
        const old = previousVersion(result, parent);
        // Only server-owned identifiers and revisions go back, never historical text.
        propose({ ...edit, action: "RESTORE", updatedAt: parent.updatedAt,
          previousId: old.id, previousUpdatedAt: old.updatedAt }, old.content);
      })),
      propose(content) {
        if (!usable(next) || !changed(parent.content, content)) return;
        propose({ ...edit, action: "PROPOSE", content, updatedAt: parent.updatedAt }, content);
      },
    };
    return next;
  }
  function withdraw(from: EditView, candidateId: string, content: string) {
    if (!usable(from)) return;
    confirm("UNDO", content, async () => {
      const result = await port.edit(parent.id, { ...edit, action: "UNDO", candidateId }, signal);
      if (usable(state)) finish(!(shape(result, ["version", "id", "candidateId", "status"]) &&
        result.version === version && result.id === parent.id && result.candidateId === candidateId && result.status === "DEPRECATED"));
    }, () => pending(candidateId, content));
  }
  function pending(candidateId: string, content: string) {
    const next: EditView = { stage: "pending", content,
      withdraw: () => withdraw(next, candidateId, content),
      preview: () => void run(next, () => preview(candidateId, content)),
    };
    display(next);
  }
  async function preview(candidateId: string, expected?: string) {
    const sent = performance.now();
    const { response, serverNowMs } = await port.preview(candidateId, { companyId, action: "PREVIEW" }, signal);
    if (!usable(state)) return;
    const { proof, content } = checkPreview(response, parent, candidateId, companyId, expected, serverNowMs);
    deadline = Math.min(deadline, sent + (proof.expiresAtMs - serverNowMs));
    if (!usable(state)) return;
    clearTimeout(timer);
    timer = setTimeout(() => finish(true), deadline - performance.now());
    const review: EditView = { stage: "review", content,
      withdraw: expected === undefined ? () => withdraw(review, candidateId, content) : undefined,
      choose(action) {
        if (!usable(review) || (action !== "APPROVE" && action !== "REJECT")) return;
        confirm(action, content, async () => {
          const result = await port.decide(candidateId, { ...proof, companyId, action, version: replacement, confirmed: true }, signal);
          if (usable(state)) finish(!(shape(result, ["version", "id", "status"]) &&
            result.version === replacement && result.id === candidateId &&
            result.status === (action === "APPROVE" ? "APPROVED" : "DEPRECATED")));
        }, () => pending(candidateId, content));
      },
    };
    display(review);
  }
  timer = setTimeout(() => finish(true), 300000);
  state = draft();
  const initial = state;
  return { initial, dispose, recover: history && ((candidateId: string) => run(initial, () => preview(candidateId))) };
}
