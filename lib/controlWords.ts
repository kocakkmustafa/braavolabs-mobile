/**
 * The approval of an n8n or Make control in words. The server's line ("PAUSE N8N · connection · target · run", "PAUSE MAKE
 * webhook id", 'PAUSE MAKE automation "name"') is not a title for a person. The same rule and words as on the web
 * (platform `packages/ui/lib/approvalReading.ts`). Pure: no react-native, no i18n.
 */
import { asText, named } from "./exactText";
import { PLATFORMS } from "./outsideAsk";

type Row = { type?: string | null; description?: string | null; details?: unknown };
type Say = (key: string) => string;
const ACTIONS: ReadonlySet<string> = new Set(["PAUSE", "RESUME", "RETRY", "STOP", "TRIGGER"]);

/** The ids behind a name that somebody gave: two connections can have the same name. */
function idsOf(details: unknown): string {
  const s = (details as { dataTransferStructured?: Record<string, unknown> | null } | null | undefined)?.dataTransferStructured;
  return s?.kind === "external_control" ? [s.connectionId, s.targetId].filter((id) => typeof id === "string" && id).map((id) => ` · ${id}`).join("") : "";
}

/** Null for every other approval and for a form this version does not know: then the line itself is shown. */
export function externalControl(a: Row): { action: string; platform: string; target: string } | null {
  if (a.type !== "EXTERNAL_CONTROL" || typeof a.description !== "string") return null;
  const [, action, name, rest] = /^([A-Z]+) ([A-Z0-9]+) (.+)$/s.exec(a.description) ?? [];
  const platform = PLATFORMS.get(name ?? "");
  if (!rest || !platform || !ACTIONS.has(action!)) return null;
  const webhook = /^webhook (.+)$/s.exec(rest)?.[1];
  const label = /^automation (".+")$/s.exec(rest)?.[1];
  const target = /^· (.+ · .+) · [^·]+$/s.exec(rest)?.[1] ?? webhook ?? (label && label + idsOf(a.details));
  return target ? { action: action === "TRIGGER" && webhook ? "TRIGGER_WEBHOOK" : action!, platform, target } : null;
}

/** The title this app writes itself, above the whole target if there is one, or null: then the approval carries its own. */
export function controlTitle(a: Row, t: Say): string | null {
  // The server sends the same English words for every site question.
  if (a.type === "SITE_PERMISSION") return t("approvals.siteTitle");
  const control = externalControl(a);
  return control ? `${t(`approvals.control.${control.action}`)} · ${control.platform}` : null;
}

/** The same where no target stands below it: two controls must not read alike. */
export function controlLine(a: Row, t: Say): string | null {
  const title = controlTitle(a, t), target = externalControl(a)?.target;
  return title && target ? `${title} · ${target}` : title;
}

/** What the dialog before a decision names: the card can be out of sight behind it. */
export function askedAbout(a: Row | null | undefined, fallback: string, t: Say): string {
  const title = a ? controlTitle(a, t) : null, control = a ? externalControl(a) : null;
  // Isolated: a target does not turn in a sentence that is read from right to left.
  return control ? `${title}\n⁨${named(control.target, 400)}⁩` : title ?? named(asText(a?.description) || fallback);
}
