// No transport or writes. Only an authenticated PREVIEW may supply the response.
// The adapter must abort the previous source on replacement, loss of
// authority or disconnect. The review MAC is opaque and only the server checks it.
export const MEMORY_CONSENT_PREVIEW = process.env.EXPO_PUBLIC_MEMORY_CONSENT === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
type Owner = {
  tenantId: string | null; userId: string | null; generation: number; token: string | null;
};
type Scope = {
  tenantId: string; userId: string; generation: number; role: "OWNER" | "ADMIN";
  companyId: string; companyName: string; itemId: string; updatedAt: string;
  serverNowMs: number; requestStarted: number; signal: AbortSignal;
};
export type MemoryCompany = { id: string; name: string };
export type MemoryChoice = "APPROVE" | "REJECT";

function exact(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(k => Object.prototype.hasOwnProperty.call(value, k));
}
function safeText(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\u202a-\u202e\u2066-\u2069]/u.test(value);
}
function identifier(value: unknown): value is string {
  return safeText(value) && value.length <= 200 && value === value.trim();
}

// Take a snapshot, never keep mutable response fields or expose the review token to the UI.
export function memoryReview(response: unknown, scope: Scope) {
  if (!exact(response, ["version", "expiresAtMs", "review", "item"]) ||
      response.version !== "memory-consent.v1" || typeof response.review !== "string" ||
      !/^[a-f0-9]{64}$/.test(response.review)) return null;
  const { item, expiresAtMs } = response;
  const { companyId, companyName, userId, tenantId, role, generation, signal, serverNowMs, requestStarted } = scope;
  if (!exact(item, ["id", "companyId", "type", "content", "confidence", "updatedAt"]) ||
      !identifier(companyId) || !identifier(userId) || !identifier(tenantId) || !identifier(item.id) ||
      item.id !== scope.itemId || item.companyId !== companyId || !safeText(companyName) ||
      (role !== "ADMIN" && role !== "OWNER") || !Number.isSafeInteger(generation) ||
      (item.type !== "EPISODIC" && item.type !== "SEMANTIC" && item.type !== "PROCEDURAL") ||
      !safeText(item.content) || typeof item.confidence !== "number" || !Number.isFinite(item.confidence) ||
      item.confidence < 0 || item.confidence > 1 || typeof item.updatedAt !== "string" ||
      item.updatedAt !== scope.updatedAt || !Number.isFinite(Date.parse(item.updatedAt)) ||
      new Date(item.updatedAt).toISOString() !== item.updatedAt || Date.parse(item.updatedAt) > serverNowMs) return null;
  if (!signal || signal.aborted !== false || !Number.isSafeInteger(serverNowMs) || serverNowMs <= 0 ||
      typeof expiresAtMs !== "number" || !Number.isSafeInteger(expiresAtMs) ||
      expiresAtMs <= serverNowMs || expiresAtMs - serverNowMs > 300_000 ||
      !Number.isFinite(requestStarted) || requestStarted < 0) return null;
  const ttl = expiresAtMs - serverNowMs;
  const candidate = Object.freeze({ content: item.content, companyId, companyName });
  let retired = false;
  const cancel = () => { retired = true; };
  function read(owner: Owner, company: MemoryCompany) {
    // Monotonic elapsed time includes request latency. Never extend a server lease.
    const elapsed = Math.ceil(performance.now() - requestStarted);
    const remaining = ttl - elapsed;
    if (retired || signal.aborted || !owner.token || owner.tenantId !== tenantId ||
        owner.userId !== userId || owner.generation !== generation ||
        company.id !== companyId || company.name !== companyName ||
        !Number.isFinite(elapsed) || elapsed < 0 || remaining <= 0) return null;
    return { candidate, remaining };
  }
  return Object.freeze({ read, cancel, signal, key: Symbol() });
}
export type MemoryReview = NonNullable<ReturnType<typeof memoryReview>>;
