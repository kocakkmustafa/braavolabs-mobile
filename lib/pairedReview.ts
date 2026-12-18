import type { AuthSessionSnapshot } from "./api";
import { phoneMatches, verifyRecipient, type PhoneSession } from "./approvalRecipient";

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

export async function readPairedChange(id: string, owner: AuthSessionSnapshot, api: Reads,
  phone: PhoneSession, current: () => boolean, digest: (text: string) => Promise<string>) {
  const handle = phone.handle();
  const credential = phone.credential?.();
  if (!credential) return null;
  const live = () => current() && phoneMatches(phone, owner) && phone.handle() === handle;
  if (!/^p16_[a-f0-9-]{36}$/.test(id) || !owner.token || !handle || !live()) return null;
  const scope = await verifyRecipient(id, owner, api, phone, live);
  if (!scope || !live()) return null;
  const data = await api.pairedReview(owner.token, id, handle, phone.signal);
  if (!live() || !record(data, "action companyId fields pipelineId surface") ||
      data.companyId !== scope.companyId || data.pipelineId !== scope.pipelineId ||
      (data.surface !== "cli" && data.surface !== "desktop")) return null;
  const { fields: f, action } = data;
  if (!record(f, "actionHash actionId approvalId deviceId expiresAtMs keyId nonce runId sessionId tenantId userId") ||
      f.deviceId !== credential.deviceId || f.keyId !== credential.keyId || f.approvalId !== id || f.runId !== scope.runId || f.tenantId !== owner.tenantId || f.userId !== owner.userId ||
      ![f.sessionId, f.deviceId, f.keyId, f.actionId].every(v => typeof v === "string" && /^[A-Za-z0-9_:-]{1,200}$/.test(v)) ||
      typeof f.nonce !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(f.nonce) ||
      typeof f.expiresAtMs !== "number" || !Number.isSafeInteger(f.expiresAtMs) || f.expiresAtMs <= Date.now() ||
      !record(action, "amountUsd input toolName") || typeof action.toolName !== "string" || !action.toolName.trim() ||
      !(action.amountUsd === null || (typeof action.amountUsd === "number" && action.amountUsd >= 0 &&
        Number(action.amountUsd.toFixed(2)) === action.amountUsd))) return null;
  const body = canonical({ v: 1, tenantId: f.tenantId, runId: f.runId, type: "SPEND", ...action });
  if (body.length > 16384 || f.actionHash !== "v1:" + await digest(body) || !live()) return null;
  const again = await verifyRecipient(id, owner, api, phone, live);
  if (!live() || again?.runId !== scope.runId || again.pipelineId !== scope.pipelineId ||
      again.companyId !== scope.companyId || f.expiresAtMs <= Date.now()) return null;
  // Only show data from the verified bytes. Escape directional controls and invisible separators.
  const { toolName, amountUsd, input } = JSON.parse(body);
  const text = JSON.stringify({ surface: data.surface, toolName, amountUsd, input }, null, 2)
    .replace(/[\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  return { text, expiresAtMs: f.expiresAtMs, scope };
}
