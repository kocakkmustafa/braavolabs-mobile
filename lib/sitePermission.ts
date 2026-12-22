import { t } from "./i18n";

// BRA-474 ONY-06. A site permission asked on the phone (platform
// phone-permission.ts, tool site.permission.v1): one agent may read one HTTPS
// site once, or until its task ends. The phone signs its own grant; the platform
// copies the verdict onto the question. Never a standing permission.
export const SITE_PERMISSION_TOOL = "site.permission.v1";

export type SitePermission = Readonly<{ origin: string; duration: "once" | "task" }>;

const id = /^[a-zA-Z0-9_:-]{1,200}$/;
const isId = (v: unknown): v is string => typeof v === "string" && id.test(v);
// What the sentence promises, with a little room for the clock of this phone.
const longest = { once: 15 * 60_000, task: 24 * 60 * 60_000 + 5 * 60_000 };
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
// A plain ASCII origin: what is shown is exactly what is allowed.
const site = /^https:\/\/[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:[1-9][0-9]{0,4})?$/;

function exact(value: unknown, keys: string): value is Record<string, unknown> {
  const expected = keys.split(" ");
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(k => Object.prototype.hasOwnProperty.call(value, k));
}

/** The permission the signed bytes ask for, or null for anything but the exact shape bound to this review. */
export function parseSitePermission(input: unknown, bound: {
  tenantId: string; userId: string; companyId: string; approvalRunId: string;
}): SitePermission | null {
  if (!exact(input, "approvalId authority choice op") || input.op !== "allow-site" ||
      !isId(input.approvalId) || input.approvalId.startsWith("p16_")) return null;
  const { authority: a, choice: c } = input;
  if (!exact(a, "agentId authorizationRevision baseline companyId costMicros mode origin planVersion policyRevision " +
      "restriction role runId tenantId thresholdMicros toolName userId") ||
      a.tenantId !== bound.tenantId || a.userId !== bound.userId || a.companyId !== bound.companyId ||
      !isId(a.agentId) || !isId(a.runId) || a.runId === bound.approvalRunId || bound.approvalRunId.startsWith("pr16_") ||
      !isId(a.authorizationRevision) || !isId(a.policyRevision) || !count(a.planVersion) || a.planVersion < 1 ||
      !["OWNER", "ADMIN", "MEMBER"].includes(a.role as string) || a.toolName !== "browser.read" ||
      ![a.baseline, a.restriction].every(v => v === "inherit" || v === "require-approval") ||
      (a.mode !== "auto" && a.mode !== "ask") || a.costMicros !== 0 || !count(a.thresholdMicros) || a.thresholdMicros < 0 ||
      typeof a.origin !== "string" || !site.test(a.origin)) return null;
  if (!exact(c, "actionHash duration expiresAt surface") || c.surface !== "phone" ||
      (c.duration !== "once" && c.duration !== "task") || !count(c.expiresAt) || c.expiresAt <= Date.now() || c.expiresAt > Date.now() + longest[c.duration] ||
      typeof c.actionHash !== "string" || !/^v1:[0-9a-f]{64}$/.test(c.actionHash)) return null;
  return Object.freeze({ origin: a.origin, duration: c.duration });
}

/** The question in the user's language (lib/i18n.ts). The site is isolated, so it reads left to right in every language. */
export function sitePermissionCopy({ origin, duration }: SitePermission): string {
  return t(duration === "once" ? "pair.siteOnce" : "pair.siteTask", { site: `\u2066${origin}\u2069` });
}
