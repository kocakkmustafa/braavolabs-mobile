import { submitReview, type Choice, type PostWatch, type VerifiedFields } from "./pairedDecision";
import type { AuthSessionSnapshot } from "./api";
import { phoneMatches, verifyRecipient, type PhoneSession } from "./approvalRecipient";
import { EXECUTION_TOOL, parseExecutionInput, type BoundEffect, type SignedDecision } from "./executionResult";
import { CLICK_TOOL, parseComputerClick } from "./computerClick";
import { parseGrantReview, splitReview } from "./computerReview";
import { APPROVAL_FRAMES } from "./decisionQueueConfig";
import { parsePhoneControl, PHONE_CONTROL_TOOL } from "./phoneControl";
import { parseSitePermission, SITE_PERMISSION_TOOL } from "./sitePermission";
import { hidden } from "./visibleText";

type Reads = Parameters<typeof verifyRecipient>[2] & {
  pairedReview(token: string, id: string, handle: string, signal: AbortSignal): Promise<unknown>;
};

function record(value: unknown, keys: string): value is Record<string, unknown> {
  const expected = keys.split(" ");
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(k => Object.prototype.hasOwnProperty.call(value, k));
}

// Match platform canonicalAction v1. Bound nesting before recursing into tool input.
function canonical(value: unknown, depth = 0): string {
  if (depth > 32 || (typeof value === "number" && !Number.isFinite(value))) throw new Error("Invalid action");
  if (!value || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(item => canonical(item, depth + 1)).join(",") + "]";
  return "{" + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ":" + canonical((value as Record<string, unknown>)[key], depth + 1)).join(",") + "}";
}

/** Every character that shows nothing as its JSON escape. The only line breaks are those between the JSON lines. For display only. */
const escapeHidden = (json: string) => Array.from(json).map(char => char === "\n" || !hidden(char.codePointAt(0)!) ? char
  : char.split("").map(unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0")).join("")).join("");

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function step(input: unknown) {
  return record(input, "gate stepIndex name agentRole tool risk configDigest") &&
    input.gate === "step" && input.stepIndex === 0 &&
    [input.name, input.agentRole].every(v => typeof v === "string" && v.trim()) &&
    [input.tool, input.risk].every(v => v === null || typeof v === "string") &&
    typeof input.configDigest === "string" && /^[0-9a-f]{64}$/.test(input.configDigest);
}

async function verifiedChange(id: string, owner: AuthSessionSnapshot, api: Reads,
  phone: PhoneSession, current: () => boolean, digest: (text: string) => Promise<string>) {
  const handle = phone.handle();
  const credential = phone.credential?.();
  if (!credential) return null;
  const { deviceId, keyId } = credential;
  const live = () => {
    const now = phone.credential?.();
    return current() && phoneMatches(phone, owner) && phone.handle() === handle &&
      now?.deviceId === deviceId && now.keyId === keyId;
  };
  if (!id.startsWith("p16_") || !uuid.test(id.slice(4)) || !owner.token || !handle || !live()) return null;
  const scope = await verifyRecipient(id, owner, api, phone, live);
  if (!scope || !live()) return null;
  const data = await api.pairedReview(owner.token, id, handle, phone.signal);
  // AJS-08: the relay session comes only while the server keeps signed Stop records.
  const relay = !!data && typeof data === "object" && Object.prototype.hasOwnProperty.call(data, "relaySessionId");
  if (!live() || !record(data, "action companyId fields pipelineId surface" + (relay ? " relaySessionId" : "")) ||
      (relay && (typeof data.relaySessionId !== "string" || !/^[A-Za-z0-9_:-]{1,200}$/.test(data.relaySessionId))) ||
      data.companyId !== scope.companyId || data.pipelineId !== scope.pipelineId ||
      (data.surface !== "cli" && data.surface !== "desktop")) return null;
  const { fields: f, action } = data;
  if (!record(f, "actionHash actionId approvalId deviceId expiresAtMs keyId nonce runId sessionId tenantId userId") ||
      f.deviceId !== deviceId || f.keyId !== keyId || f.approvalId !== id || f.runId !== scope.runId || f.tenantId !== owner.tenantId || f.userId !== owner.userId ||
      ![f.sessionId, f.deviceId, f.keyId, f.actionId].every(v => typeof v === "string" && /^[A-Za-z0-9_:-]{1,200}$/.test(v)) ||
      typeof f.nonce !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(f.nonce) ||
      typeof f.expiresAtMs !== "number" || !Number.isSafeInteger(f.expiresAtMs) || f.expiresAtMs <= Date.now() ||
      f.expiresAtMs > Date.now() + 300000 || typeof f.actionId !== "string" ||
      !record(action, "amountUsd input toolName") || action.amountUsd !== null) return null;
  // Step review (#705/#716) on a pr16_ run, or an execution grant (MOB-02 #758)
  // on a separate server-created approval run that binds exactly one effect.
  const review = action.toolName === "pipeline.step.review.v1" && scope.runId.startsWith("pr16_") &&
    uuid.test(scope.runId.slice(5)) && uuid.test(f.actionId) && step(action.input);
  // The grant of a text, keys, a scroll or a command also carries what the person must read (BIL-02 e, EK2-04). A review
  // this version cannot show in full is no review: nothing is shown and nothing can be approved.
  const { grant, review: asked } = splitReview(action.toolName === EXECUTION_TOOL ? action.input : null);
  const computer = asked === undefined ? null : parseGrantReview(asked);
  if (asked !== undefined && !computer) return null;
  const effect = action.toolName === EXECUTION_TOOL
    ? parseExecutionInput(grant, { actionId: f.actionId, approvalRunId: scope.runId }) : null;
  // A site permission (ONY-06 d) asked on the phone, on such a separate run too.
  const site = action.toolName === SITE_PERMISSION_TOOL && owner.tenantId && owner.userId ? parseSitePermission(action.input, {
    tenantId: owner.tenantId, userId: owner.userId, companyId: scope.companyId, approvalRunId: scope.runId }) : null;
  // BIL-05: the point an agent wants to click. Only a build that can show its picture knows it.
  const click = APPROVAL_FRAMES && action.toolName === CLICK_TOOL && data.surface === "desktop" ? parseComputerClick(action.input, {
    approvalId: id, approvalRunId: scope.runId, pipelineId: scope.pipelineId, companyId: scope.companyId, actionId: f.actionId,
    actionHash: String(f.actionHash), expiresAtMs: f.expiresAtMs }) : null;
  // OTO-02: a waiting n8n pause or resume, answered with this phone's key on such a separate run.
  const control = action.toolName === PHONE_CONTROL_TOOL ? parsePhoneControl(action.input, { actionId: f.actionId, approvalRunId: scope.runId }) : null;
  if (!review && !effect && !site && !click && !control) return null;
  // An execution grant names its relay session in the signed bytes too.
  if (relay && (effect || click || control) && (action.input as Record<string, unknown>).relaySessionId !== data.relaySessionId) return null;
  const body = canonical({ v: 1, tenantId: f.tenantId, runId: f.runId, type: "SPEND", ...action });
  if (body.length > 16384 || f.actionHash !== "v1:" + await digest(body) || !live()) return null;
  // Local comparison only. No signature, receipt or execution authority.
  const binding = await digest(canonical(data));
  const again = await verifyRecipient(id, owner, api, phone, live);
  if (!live() || again?.runId !== scope.runId || again.pipelineId !== scope.pipelineId ||
      again.companyId !== scope.companyId || f.expiresAtMs <= Date.now()) return null;
  // Only show data from the verified bytes. Escape directional controls and invisible separators.
  const { toolName, amountUsd, input } = JSON.parse(body);
  const text = escapeHidden(JSON.stringify({
    ...(effect ? { executionGrant: true } : site ? { sitePermission: true } : control ? { externalControl: true } : { reviewOnly: true }), snapshot: "At request time", surface: data.surface,
    companyId: scope.companyId, pipelineId: scope.pipelineId, runId: scope.runId,
    approvalId: id, actionId: f.actionId, toolName, amountUsd,
    // Shown in full above the details, with its invisible characters marked.
    input: computer ? splitReview(input).grant : click ? { ...input, windowTitle: undefined } : input,
  }, null, 2));
  return { text, expiresAtMs: f.expiresAtMs, binding, effect, site, click, control, computer: computer && parseGrantReview(splitReview(input).review), fields: Object.freeze({ ...f }) as VerifiedFields,
    relaySessionId: relay ? data.relaySessionId as string : null };
}

export async function readPairedChange(...args: Parameters<typeof verifiedChange>) {
  const original = await verifiedChange(...args);
  if (!original) return null;
  const [id, owner, , phone, current] = args;
  const { text, expiresAtMs, binding, effect, site, computer, click, control, fields, relaySessionId } = original;
  return {
    text, expiresAtMs, binding,
    // The effect the signed bytes bind (execution grant only), for the result read.
    execution: effect as BoundEffect | null,
    // The site and duration the signed bytes allow (site permission only).
    site,
    // The automation the signed bytes pause or resume (OTO-02 only).
    control,
    // What the computer will type, press, scroll or run (readable execution grant only).
    computer,
    // Where the computer will click. A yes needs its picture on the screen.
    click,
    // The verified delivery binding, for the signed Stop record (AJS-08). Without
    // a relay session there is nothing to compare, so no Stop is held for it.
    // An execution grant hangs on its own approval run; the run that works is the
    // one its signed bytes name, and that is the one a person stops.
    delivery: Object.freeze({ ...fields, relaySessionId, executingRunId: effect?.runId ?? click?.runId ?? null }),
    decide(choice: Choice, visible: () => boolean, onReceipt?: (receipt: SignedDecision) => void, watch?: PostWatch) {
      const live = () => visible() && current() && Date.now() < expiresAtMs;
      return submitReview(id, choice, owner, phone, live, async () => {
        const fresh = await verifiedChange(...args);
        return live() && fresh?.binding === binding && fresh.text === text ? fresh.fields : null;
      }, onReceipt, watch);
    },
  };
}
