import { base64Decode } from "./companion";

export interface PushOwner {
  generation: number;
  token: string | null;
  userId: string | null;
  tenantId: string | null;
  refreshToken?: string | null;
}
export interface PushRevisionStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}
export interface PushRegistrationPayload {
  token: string; platform: string; deviceName: string | null; osVersion: string | null;
}
interface Lease { owner: PushOwner; sessionId: string; revision: number }
const STORAGE_KEY = "braavolabs-push-revision";
const MAX_REVISION = 2147483647;
let storage: PushRevisionStorage | null = null;
let getOwner: (() => PushOwner) | null = null;
let reservation: Promise<unknown> = Promise.resolve();
let accepted: (Lease & { pushToken: string }) | null = null;
let latest: { sessionId: string; revision: number } | null = null;
const retired = new Set<string>();
const revocations = new Map<string, Promise<{ success: boolean }>>();

export class PushAuthorityUnavailableError extends Error {
  readonly status = 428;
  constructor() { super("push-authority-unavailable"); this.name = "PushAuthorityUnavailableError"; }
}

/** Correlation only. The API verifies the JWT signature and owns authority. */
export function pushSessionId(token: string | null | undefined): string | null {
  try {
    const pieces = token?.split(".");
    if (!pieces || pieces.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(pieces[1])) return null;
    const claims: unknown = JSON.parse(base64Decode(pieces[1]));
    const id = claims && typeof claims === "object" && "pushSessionId" in claims ? claims.pushSessionId : null;
    return typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ? id : null;
  } catch { return null; }
}

/** Storage is injected by the auth store; API-only imports stay RN-free. */
export function configurePushOwnership(nextStorage: PushRevisionStorage, accessor: () => PushOwner): void {
  storage = nextStorage;
  getOwner = accessor;
}
function current(owner: PushOwner, sessionId: string): boolean {
  const state = getOwner?.();
  return !!state?.token && !retired.has(sessionId) && state.generation === owner.generation &&
    state.userId === owner.userId && state.tenantId === owner.tenantId && pushSessionId(state.token) === sessionId;
}
function leaseCurrent(lease: Lease): boolean {
  return current(lease.owner, lease.sessionId) && latest?.sessionId === lease.sessionId && latest.revision === lease.revision;
}
async function reserve(authToken: string): Promise<Lease> {
  const owner = getOwner?.();
  const sessionId = pushSessionId(authToken);
  if (!storage || !owner?.token || !owner.userId || !owner.tenantId || !sessionId || !current(owner, sessionId)) {
    throw new PushAuthorityUnavailableError();
  }
  const capturedStorage = storage;
  const capturedOwner = { ...owner };
  const task = reservation.catch(() => {}).then(async () => {
    if (!current(capturedOwner, sessionId)) throw new PushAuthorityUnavailableError();
    const key = `${STORAGE_KEY}-${sessionId}`;
    const raw = await capturedStorage.getItem(key);
    if (!current(capturedOwner, sessionId)) throw new PushAuthorityUnavailableError();
    let previous = 0;
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || !("sessionId" in parsed) || !("revision" in parsed) ||
          typeof parsed.sessionId !== "string" || !Number.isInteger(parsed.revision) ||
          (parsed.revision as number) < 1 || (parsed.revision as number) > MAX_REVISION) {
        throw new Error("Invalid persisted push revision; sign in again to establish fresh push authority");
      }
      if (parsed.sessionId !== sessionId) throw new Error("Persisted push session mismatch");
      previous = parsed.revision as number;
    }
    if (previous >= MAX_REVISION) throw new Error("Push revision exhausted; sign in again");
    const revision = previous + 1;
    // Never dispatch an unpersisted counter, including after a storage failure.
    await capturedStorage.setItem(key, JSON.stringify({ sessionId, revision }));
    if (!current(capturedOwner, sessionId)) throw new PushAuthorityUnavailableError();
    latest = { sessionId, revision };
    return { owner: capturedOwner, sessionId, revision };
  });
  reservation = task;
  return task;
}

export async function registerOwnedPushToken(
  authToken: string,
  payload: PushRegistrationPayload,
  send: (body: PushRegistrationPayload & { revision: number }) => Promise<{ success: boolean; revision?: number }>,
): Promise<{ success: boolean; revision?: number }> {
  const lease = await reserve(authToken);
  if (!leaseCurrent(lease)) return { success: false };
  const body = { ...payload, revision: lease.revision };
  let result: { success: boolean; revision?: number };
  try { result = await send(body); }
  catch (error) {
    if (!leaseCurrent(lease)) return { success: false };
    // Retry only transport/no-response failures with the same idempotency body.
    if (!error || typeof error !== "object" || !("status" in error) || error.status !== 0) throw error;
    try { result = await send(body); }
    catch (retryError) { if (!leaseCurrent(lease)) return { success: false }; throw retryError; }
  }
  if (!leaseCurrent(lease)) return { success: false };
  if (result.success !== true || result.revision !== lease.revision) return { success: false };
  accepted = { ...lease, pushToken: payload.token };
  return { success: true, revision: lease.revision };
}

export function acceptedPushRevision(authToken: string, pushToken: string): number | null {
  const entry = accepted;
  return entry && entry.pushToken === pushToken && pushSessionId(authToken) === entry.sessionId &&
    leaseCurrent(entry) ? entry.revision : null;
}
export function capturedPushRefreshToken(authToken: string): string | undefined {
  const owner = getOwner?.();
  const sid = pushSessionId(authToken);
  return owner && sid && current(owner, sid) ? owner.refreshToken ?? undefined : undefined;
}
export function isPushOwnerRetired(authToken: string): boolean {
  const id = pushSessionId(authToken);
  return !!id && retired.has(id);
}

/** Called synchronously at an owner boundary, before any deferred cleanup. */
export function retirePushOwner(authToken: string): void {
  const id = pushSessionId(authToken);
  if (id) {
    retired.add(id);
    if (retired.size > 32) retired.delete(retired.values().next().value!);
  }
  if (accepted?.sessionId === id) accepted = null;
  if (latest?.sessionId === id) latest = null;
}

/** Deduplicates immediate UI cleanup and the store's same-owner boundary hook. */
export function revokeOwnedPushSession(
  authToken: string,
  refreshToken: string | undefined,
  send: (capturedRefreshToken: string | undefined) => Promise<{ success: boolean }>,
): Promise<{ success: boolean }> {
  const id = pushSessionId(authToken) ?? pushSessionId(refreshToken);
  retirePushOwner(authToken);
  if (id) retired.add(id);
  if (id) {
    const pending = revocations.get(id);
    if (pending) return pending;
  }
  const task = Promise.resolve().then(() => send(refreshToken)).finally(() => {
    if (id && revocations.get(id) === task) revocations.delete(id);
  });
  if (id) revocations.set(id, task);
  return task;
}

/** Isolate synthetic fixtures; production never resets an ownership boundary. */
export function resetPushOwnershipForTests(): void {
  storage = null; getOwner = null; reservation = Promise.resolve(); accepted = null; latest = null;
  retired.clear(); revocations.clear();
}
