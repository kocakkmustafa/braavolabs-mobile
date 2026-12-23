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
 *  3. acknowledgement: the user confirmed the machine's short id.
 *
 * The execution grant is NOT part of the launch: it names one dispatched effect and its computer, so it can only be asked
 * after the server dispatched (platform modules/run/computer-target.md). The server hands the effect to the computer only
 * after this phone's signed yes to exactly that effect.
 *
 * After the launch `verifyObservedMachine` compares where the run was OBSERVED
 * (GET /runs/:id via `computerLocation`: last 12 hex of the computer id) with the
 * chosen target. Anything but an exact match is never success.
 *
 * This is a CLIENT-SIDE pre-check, not authority: it compares values the caller
 * passes in and cannot tell that they came from the server. The server enforces.
 *
 * The list, the launch and their switch (OFF): lib/computerTarget.ts, lib/useComputerTarget.ts.
 * Read-only access or a connected device is never execution authority.
 */
import type { Pipeline, RunDetail } from "./api";
import { computerLocation } from "./computerLocation";
import { launchBlockKey, type LaunchScope } from "./templateLaunch";

export const CODE_TASK_AUTHORITY = Object.freeze({
  targetChosenByUser: true,
  targetFromServerListOnly: true,
  grantAfterDispatch: true,
  spendAuthority: "none",
} as const);

/** A computer the server lists for this owner. Only these fields are read. */
export interface EnrolledComputer {
  computerId: string; // uuid
  label: string;
  /** Must be exactly false: a missing or non-boolean value is treated as unknown, i.e. refused. */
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
  | "not_acknowledged";

export interface CodeTaskInput {
  fresh: Pipeline | null | undefined;
  scope: LaunchScope;
  computers: readonly EnrolledComputer[] | null | undefined;
  targetId: string | null | undefined;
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

/** A date, a time or an IPv4 address standing on its own (not a part of "12:34:56:ab:cd:ef"): digits everybody reads as such, never as a computer id. */
const WRITTEN_NUMBER = new RegExp(`(?<![\\p{L}\\p{N}][-:./]?)(?:${[
  "(?:19|20)\\d\\d([-./])(?:0?[1-9]|1[0-2])\\1(?:0?[1-9]|[12]\\d|3[01])",
  "(?:0?[1-9]|[12]\\d|3[01])([-./])(?:0?[1-9]|1[0-2])\\2(?:19|20)\\d\\d",
  "(?:0?[1-9]|1[0-2])/(?:0?[1-9]|[12]\\d|3[01])/(?:19|20)\\d\\d",
  "(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)){3}",
  "(?:[01]?\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?",
].join("|")})(?![-:./]?[\\p{L}\\p{N}])`, "gu");

/** "٣" and "३" read as 3: every script writes its ten digits in one row, zero first. */
const asciiDigit = (c: string) => {
  let value = 0;
  while (value < 9 && /\p{Nd}/u.test(String.fromCodePoint(c.codePointAt(0)! - value - 1))) value++;
  return String(value);
};

/**
 * Display label without control, bidi, zero-width and blank filler characters, whitespace collapsed, 80 code points.
 * Empty when nothing readable is left, or when the text looks like a computer id (12 hex, also spaced out or full-width):
 * a name must not pass for an id. A screen must still show the computed short id separately from this text.
 */
export function safeLabel(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const clean = raw.replace(/[\p{Cc}\p{Cf}\u2028\u2029\u115f\u1160\u2800\u3164\uffa0]/gu, " ").replace(/\s+/g, " ").trim();
  const label = Array.from(clean).slice(0, 80).join("");
  // Compared without combining marks and with the Cyrillic twins of a, c, d, e read as Latin; other lookalikes are not covered.
  const plain = label.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[асԁе]/g, (c) => ({ "а": "a", "с": "c", "ԁ": "d", "е": "e" })[c] ?? c)
    .replace(/\p{Nd}/gu, asciiDigit);
  // Dates, times and addresses leave a letter behind that is no hex digit, so what stands around them never joins up.
  const rest = plain.replace(WRITTEN_NUMBER, " x ");
  // From the start of EVERY word, also inside another match ("2026 12345678abcd"); spaced-out digits alone are fine, 12 in a row are not.
  const idLike = /\d{12}/.test(plain) ||
    Array.from(rest.matchAll(/(?<![\p{L}\p{N}])(?=((?:[0-9a-f][^\p{L}\p{N}]*){12}))/gu)).some((m) => /[a-f]/.test(m[1]));
  // The whole name is 12 hex once a "time" or "address" in it is counted again ("12:34 56ab cdef"); "Cafe 2024-12-22" is not meant.
  const bare = plain.replace(/[^\p{L}\p{N}]/gu, "");
  const left = rest.replace(/ x /g, " ").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const wholeId = /^[0-9a-f]{12}$/.test(bare) && /[a-f]/.test(bare) && (left.length > 1 || /\d/.test(left[0] ?? ""));
  return /[\p{L}\p{N}]/u.test(label) && !idLike && !wholeId ? label : "";
}

export function planCodeTask(input: CodeTaskInput): CodeTaskPlan {
  const no = (block: CodeTaskBlock): CodeTaskPlan => ({ ok: false, block });
  if (!input || typeof input !== "object" || !input.scope) return no("no_target");
  const scopeKey = launchBlockKey(input.fresh, input.scope);
  if (scopeKey) return no({ reason: "scope", key: scopeKey });
  const found = checkTarget(input.computers, input.targetId);
  if (!found.ok) return found;
  if (input.acknowledgedShortId !== found.shortId) return no("not_acknowledged");
  return found;
}

/** The target part of the gate alone (step 2 above): one listed, usable, unmistakable computer. Shared with the picker. */
export function checkTarget(list: readonly EnrolledComputer[] | null | undefined, target: string | null | undefined): CodeTaskPlan {
  const no = (block: CodeTaskBlock): CodeTaskPlan => ({ ok: false, block });
  if (!Array.isArray(list) || list.length === 0) return no("no_computers");
  if (typeof target !== "string" || !target) return no("no_target");
  if (!UUID.test(target)) return no("target_malformed");
  const hits = list.filter((c) => c?.computerId === target);
  if (hits.length === 0) return no("target_unlisted");
  if (hits.length > 1) return no("target_ambiguous");
  const chosen = hits[0];
  if (chosen.revoked !== false) return no("target_revoked");
  // The short id must not belong to another listed computer, else the
  // post-launch comparison could not tell them apart.
  const short = target.slice(-12);
  if (list.some((c) => c !== chosen && typeof c?.computerId === "string" && c.computerId.slice(-12).toLowerCase() === short)) {
    return no("target_ambiguous");
  }
  const label = safeLabel(chosen.label);
  if (!label) return no("target_malformed");
  return { ok: true, computerId: target, label, shortId: short };
}

export type MachineCheck = "match" | "pending" | "unproven" | "wrong_host" | "other_computer";

/**
 * Where the run was observed versus the chosen target. "match" only when the
 * server's live assignment names the target, for the run the caller launched
 * (`expectedRunId`). The match is on the 12-hex short id the server exposes, so
 * it is only as strong as that id (the pre-launch check rules out collisions
 * among this owner's listed computers only). A server-side run, a different
 * computer or an unproven computer claim is never "match". "pending" means no
 * observation yet: wait, do not assume.
 */
export function verifyObservedMachine(detail: RunDetail, target: string, expectedRunId: string): MachineCheck {
  const short = shortComputerId(target);
  if (!short || !expectedRunId || detail?.id !== expectedRunId) return "other_computer";
  const seen = computerLocation(detail);
  if (seen) return seen.computer === short ? "match" : "other_computer";
  if (detail.executionHost === "server") return "wrong_host";
  // A computer claim the snapshot does not prove is never a match: "unproven"
  // while RUNNING, "pending" when not (yet or no longer) observable.
  if (detail.executionHost === "computer") return detail.status === "RUNNING" ? "unproven" : "pending";
  return "pending";
}
