// BIL-02 e: what a person reads before a computer types, presses keys or scrolls (platform
// effect-review.ts, "Readable review" in execution-grant.md). It is a part of the execution grant, so
// the signed action hash covers every character of it. It may be private: it is only drawn.

import { parseCommandReview, type CommandReview } from "./commandReview";
import { APPROVAL_FRAMES } from "./decisionQueueConfig";

/** Every readable review this version shows (EK2-04 added the command), sent with the review read and the
 * decision. Without its name here the server gives and takes neither. A click is named only by a build that
 * can show its picture. */
export const SHOWS = { get "X-Braavo-Shows"() { return `computer.input.v1, computer.command.v1${APPROVAL_FRAMES ? ", computer.click.v1" : ""}`; } };

export type ComputerReview = Readonly<{
  app: string; op: "type" | "key" | "scroll"; value: string; x: number | null; y: number | null;
  target: Readonly<{ appName: string; windowId: number; windowTitle: string; field: Readonly<{ role: string; label: string }> | null;
    /** BIL-07: only when the input reaches the app without bringing it to the front. */
    background?: true }>;
}>;

function exact(value: unknown, keys: string): value is Record<string, unknown> {
  const expected = keys.split(" ");
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(k => Object.prototype.hasOwnProperty.call(value, k));
}
const text = (v: unknown): v is string => typeof v === "string";
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** Null for anything but the exact shape: a part this version cannot show must not be approved here. */
export function parseComputerReview(input: unknown): ComputerReview | null {
  const behind = !!input && typeof input === "object" && "target" in input && !!input.target && typeof input.target === "object" &&
    Object.prototype.hasOwnProperty.call(input.target, "background");
  if (!exact(input, "app kind op target value x y") || input.kind !== "computer.input.v1" || !text(input.app) || !input.app ||
      !text(input.value) || !input.value || !exact(input.target, "appName field windowId windowTitle" + (behind ? " background" : "")) ||
      (behind && input.target.background !== true)) return null;
  const { app, op, value, x, y, target: { appName, windowId, windowTitle, field } } = input as { app: string; value: string } & Record<string, unknown> & { target: Record<string, unknown> };
  if (!text(appName) || !text(windowTitle) || !count(windowId) || windowId === 0) return null;
  if (field !== null && (!exact(field, "label role") || !text(field.role) || !field.role || !text(field.label))) return null;
  // A text goes into a named field, a scroll to a point; keys may go to an app that names no field.
  const point = count(x) && count(y), nowhere = x === null && y === null;
  if (!(op === "type" ? nowhere && field !== null : op === "key" ? nowhere : op === "scroll" && point && field === null)) return null;
  return Object.freeze({ app, op: op as ComputerReview["op"], value, x: x as number | null, y: y as number | null,
    target: Object.freeze({ appName, windowId, windowTitle, field: field as { role: string; label: string } | null, ...(behind ? { background: true as const } : {}) }) });
}

/** What the grant shows: input for an app, or one command. Null: this version cannot show it. */
export type GrantReview = ComputerReview | CommandReview;
export const parseGrantReview = (input: unknown): GrantReview | null => parseComputerReview(input) ?? parseCommandReview(input);

/** The grant without its review, for the parser of the effect it binds. */
export function splitReview(input: unknown): { grant: unknown; review: unknown } {
  if (!input || typeof input !== "object" || !("review" in input)) return { grant: input, review: undefined };
  const { review, ...grant } = input as Record<string, unknown>;
  return { grant, review: review ?? null };
}
