/**
 * Code task dispatch gate (KOD-02, BRA-447) — pure logic, no network, no screen.
 *
 * A coding task may be sent to the user's OWN computer only when ALL of these
 * hold, checked here before any request is made:
 *  1. company scope: a FRESH pipeline read matches what the user was looking at
 *     (reuses the MOB-06 `launchBlockKey`);
 *  2. target: exactly one computer, chosen from a list the SERVER returned for
 *     this owner (never typed, never guessed from connected devices), with a
 *     well-formed id and not revoked;
 *  3. grant: the server's execution grant for this launch is bound to that SAME
 *     computer id (MOB-02 / MOB-04 contract: one dispatched effect, one machine);
 *  4. acknowledgement: the user confirmed the machine's short id.
 *
 * After the launch `verifyObservedMachine` compares where the run was OBSERVED
 * (GET /runs/:id via `computerLocation`: last 12 hex of the computer id) with the
 * chosen target. Anything but an exact match is never success.
 *
 * Not here (blocked on unmerged contracts, see docs/code-task-dispatch.md):
 * the executor HTTP route that lists enrolled computers (MOB-04 #755), the
 * signed execution grant (MOB-02 #758), and any request. A caller has no source
 * for `computers` or `grantedComputerId` on main today, so every call refuses.
 * Read-only access or a connected device is never execution authority.
 */
import type { Pipeline, RunDetail } from "./api";
import { computerLocation } from "./computerLocation";
import { launchBlockKey, type LaunchScope } from "./templateLaunch";

export const CODE_TASK_AUTHORITY = Object.freeze({
  targetChosenByUser: true,
  targetFromServerListOnly: true,
  grantMustBindSameComputer: true,
  spendAuthority: "none",
} as const);

/** A computer the server lists for this owner. Only these fields are read. */
export interface EnrolledComputer {
  computerId: string; // uuid
  label: string;
  revoked?: boolean;
}

export type CodeTaskBlock =
  | { reason: "scope"; key: string }
  | "no_computers"
  | "no_target"
  | "target_unlisted"
  | "target_ambiguous"
  | "target_revoked"
  | "target_malformed"
  | "no_grant"
  | "grant_other_computer"
  | "not_acknowledged";

export interface CodeTaskInput {
  fresh: Pipeline | null | undefined;
  scope: LaunchScope;
  computers: readonly EnrolledComputer[] | null | undefined;
  targetId: string | null | undefined;
  /** Computer id the server's execution grant is bound to; null when there is no grant. */
  grantedComputerId: string | null | undefined;
  /** What the user confirmed: the exact short id of the machine shown. */
  acknowledgedShortId: string | null | undefined;
}

export type CodeTaskPlan =
  | { ok: true; computerId: string; label: string; shortId: string }
  | { ok: false; block: CodeTaskBlock };

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

/** The 12 hex the server shows for a computer (right 12 of its id). Display only. */
export function shortComputerId(computerId: string): string | null {
  return UUID.test(computerId) ? computerId.slice(-12) : null;
}

export function planCodeTask(input: CodeTaskInput): CodeTaskPlan {
  const no = (block: CodeTaskBlock): CodeTaskPlan => ({ ok: false, block });
  const scopeKey = launchBlockKey(input.fresh, input.scope);
  if (scopeKey) return no({ reason: "scope", key: scopeKey });
  const list = input.computers;
  if (!Array.isArray(list) || list.length === 0) return no("no_computers");
  const target = input.targetId;
  if (typeof target !== "string" || !target) return no("no_target");
  if (!UUID.test(target)) return no("target_malformed");
  const hits = list.filter((c) => c?.computerId === target);
  if (hits.length === 0) return no("target_unlisted");
  if (hits.length > 1) return no("target_ambiguous");
  const chosen = hits[0];
  if (chosen.revoked !== undefined && chosen.revoked !== false) return no("target_revoked");
  // The short id must not belong to another listed computer, else the
  // post-launch comparison could not tell them apart.
  const short = target.slice(-12);
  if (list.some((c) => c !== chosen && typeof c?.computerId === "string" && c.computerId.slice(-12) === short)) {
    return no("target_ambiguous");
  }
  if (typeof input.grantedComputerId !== "string" || !input.grantedComputerId) return no("no_grant");
  if (input.grantedComputerId !== target) return no("grant_other_computer");
  if (input.acknowledgedShortId !== short) return no("not_acknowledged");
  if (typeof chosen.label !== "string" || !chosen.label.trim()) return no("target_malformed");
  return { ok: true, computerId: target, label: chosen.label.trim().slice(0, 80), shortId: short };
}

export type MachineCheck = "match" | "pending" | "wrong_host" | "other_computer";

/**
 * Where the run was observed versus the chosen target. "match" only when the
 * server's live assignment names the target. A server-side run, a different
 * computer, or an unproven computer claim is never "match". "pending" means no
 * observation yet: wait, do not assume.
 */
export function verifyObservedMachine(detail: RunDetail, target: string): MachineCheck {
  const short = shortComputerId(target);
  if (!short) return "other_computer";
  const seen = computerLocation(detail);
  if (seen) return seen.computer === short ? "match" : "other_computer";
  if (detail.executionHost === "server" || detail.executionHost === "computer") return "wrong_host";
  return "pending";
}
