/**
 * OTO-02: an outside program (n8n, Make or any program that signs its requests) asks a person for an approval.
 * Its words are foreign: they are never a title, never part of a sentence of ours, and nobody approves an ask that is not
 * here whole. The same rule as on the web (platform `packages/ui/lib/approvalReading.ts`). Pure: no react-native, no i18n.
 */
import { named } from "./exactText";

export const OUTSIDE_ASK = "OUTSIDE_ASK";
export interface OutsideAsk { program: string; platform: string; text: string }
type Row = { type?: string | null; outsideAsk?: unknown };
type Say = (key: string, vars?: Record<string, string | number>) => string;

/** Platform names are not translated. */
const PLATFORMS = new Map([["N8N", "n8n"], ["MAKE", "Make"], ["ZAPIER", "Zapier"], ["GENERIC", "REST"]]);

export const isOutside = (a: Row | null | undefined): boolean => a?.type === OUTSIDE_ASK;

/** Who asks and what. Null for every approval of an agent, and for an ask that did not arrive whole. */
export function outsideAsk(a: Row): OutsideAsk | null {
  const raw = isOutside(a) ? a.outsideAsk : null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { program, platform, text } = raw as Record<string, unknown>;
  if (typeof program !== "string" || !program.trim() || typeof platform !== "string" || typeof text !== "string" || !text.trim()) return null;
  return { program, platform: PLATFORMS.get(platform) ?? platform, text };
}

/** The server names the job that carries an outside ask in English: "Outside asks: <name of the connection>". */
export function jobName(name: string | null | undefined, t: Say): string | undefined {
  const label = /^Outside asks: (.+)$/su.exec(name ?? "")?.[1];
  return label ? `${t("approvals.outside.title")}: \u2068${named(label)}\u2069` : name ?? undefined;
}

/** What the dialog before a decision says of an outside ask. Its words stand on one line of their own, behind our label. */
export function outsideQuestion(a: Row, decision: "APPROVED" | "REJECTED", t: Say): string {
  const ask = outsideAsk(a);
  // Isolated: a name or a text that is read from right to left does not turn our label.
  // Runs of spaces are one: they could push a word to the start of a line, where it looks like ours.
  const line = (key: string, value: string) => `${t(key)}: ⁨${named(value.replace(/ {2,}/g, " "))}⁩`;
  return [
    t(decision === "APPROVED" ? "approvals.outside.yes" : "approvals.outside.no"), "",
    t("approvals.outside.title"),
    ...(ask ? [line("approvals.outside.program", ask.program), line("approvals.outside.words", ask.text)] : []),
  ].join("\n");
}

/** Server answers (409) that leave the ask open but take no yes: it can still be denied, so its card stays. */
const ONLY_NO: ReadonlySet<string> = new Set([
  "outside asks are switched off; this one can only be refused",
  "the outside program is no longer connected; this can only be refused",
  "work of this company is stopped; this can only be refused",
]);
export function onlyRefusable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { status, message } = error as { status?: unknown; message?: unknown };
  return status === 409 && typeof message === "string" && ONLY_NO.has(message.trim().toLowerCase());
}
