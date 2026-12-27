// ONY-05 (BRA-230): the server's Stop for the whole team, a company or an agent (`/governance/scope-stop`). The server
// decides who may stop and release and when running work ends; the phone shows its answer. "Stop everything" in the
// settings is a different thing: it stops the runs of this moment one by one and leaves nothing behind.
import { apiFetch, ApiError } from "./api";

/** Build-time opt-in; without it nothing is shown and no request leaves. */
export const scopeStopEnabled = () => process.env.EXPO_PUBLIC_ONY05_SCOPE_STOP === "1";

export type StopScope = "tenant" | "company" | "agent";
export type StopTarget = { scope: StopScope; id: string; name: string };
export const WHOLE_TEAM: StopTarget = { scope: "tenant", id: "", name: "" };
export interface Latch {
  id: string; scope: StopScope; targetId: string; targetName: string | null;
  reason: string | null; engagedBy: string; engagedByName: string | null; engagedAt: string;
}
export type ChangeResult =
  | { kind: "stopped"; stopped: number; failed: number }
  | { kind: "released"; count: number }
  /** The server said no; nothing changed. `error`: its answer, for lib/refusal.ts. */
  | { kind: "refused"; error: ApiError }
  /** No clear answer: the change may or may not have happened. */
  | { kind: "unclear" };

const PATH = "/governance/scope-stop";
/** The server's cap for lists without pages. */
const LIST_CAP = 100;
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);
const orNull = (v: unknown): string | null => (text(v) ? v : null);

/** One entry that cannot be read makes the whole state unknown: a stop must not vanish from the list. */
export function readLatches(body: any): Latch[] {
  if (!Array.isArray(body?.latches)) throw new ApiError(502, "Unexpected list");
  return body.latches.map((l: any) => {
    if (!text(l?.id) || !text(l.targetId) || !text(l.engagedBy) || !text(l.engagedAt) || Number.isNaN(Date.parse(l.engagedAt))
      || !["tenant", "company", "agent"].includes(l.scope)) throw new ApiError(502, "Unexpected entry");
    return { id: l.id, scope: l.scope, targetId: l.targetId, targetName: orNull(l.targetName), reason: orNull(l.reason),
      engagedBy: l.engagedBy, engagedByName: orNull(l.engagedByName), engagedAt: l.engagedAt };
  });
}

/** "off": the server does not offer it (404). "unknown": the state could not be read. */
export async function loadStops(token: string): Promise<Latch[] | "off" | "unknown"> {
  try {
    return readLatches(await apiFetch<unknown>(PATH, { token, cache: "no-store" }));
  } catch (err) {
    return err instanceof ApiError && err.status === 404 ? "off" : "unknown";
  }
}

export type Choices = { rows: StopTarget[]; complete: boolean };
/** To choose from. `complete` is false when a part is missing; the whole team can be stopped without any list. */
async function choices(token: string, path: string, scope: StopScope): Promise<Choices> {
  try {
    const body = await apiFetch<unknown>(path, { token, cache: "no-store" });
    if (!Array.isArray(body)) return { rows: [], complete: false };
    return {
      rows: body.filter((r: any) => text(r?.id)).map((r: any) => ({ scope, id: r.id, name: text(r.name) ? r.name : r.id })),
      complete: body.length < LIST_CAP,
    };
  } catch { return { rows: [], complete: false }; }
}
export const loadCompanies = (token: string) => choices(token, "/companies", "company");
export const loadAgents = (token: string, companyId: string) => choices(token, `/companies/${encodeURIComponent(companyId)}/agents`, "agent");

export async function changeStop(token: string, kind: "stop" | "release", target: StopTarget): Promise<ChangeResult> {
  let body: any;
  try {
    body = await apiFetch<unknown>(kind === "release" ? `${PATH}/release` : PATH, {
      method: "POST", token, body: JSON.stringify(target.scope === "tenant" ? { scope: "tenant" } : { scope: target.scope, id: target.id }),
    });
  } catch (err) {
    return err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408
      ? { kind: "refused", error: err } : { kind: "unclear" };
  }
  if (body?.scope !== target.scope) return { kind: "unclear" };
  if (kind === "release") return body.success === true && ids(body.released) ? { kind: "released", count: body.released.length } : { kind: "unclear" };
  return text(body.latchId) && ids(body.stopped) && ids(body.failed)
    ? { kind: "stopped", stopped: body.stopped.length, failed: body.failed.length } : { kind: "unclear" };
}
