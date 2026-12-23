import type { Approval } from "./inboxModel";

// BIL-05: the point an agent wants to click, from the signed bytes (platform `computer.click.v1`).
// The person sees the window it is in, by title and picture, before a yes is possible. The picture is
// loaded apart (approvalFrame.ts) and must be the one these bytes name.
export const CLICK_TOOL = "computer.click.v1";

export type ComputerClick = Readonly<{
  app: string; windowId: number; windowTitle: string; x: number; y: number; pointsWidth: number; pointsHeight: number;
  /** BIL-07: without bringing the window to the front. */
  background: boolean;
  pngSha256: string; actionHash: string;
  /** The run the click belongs to. The question itself hangs on a run of its own. */
  runId: string;
  /** What the picture is matched to: only values this phone has verified. */
  card: Approval;
}>;
export type ClickView = Pick<ComputerClick, "app" | "windowId" | "windowTitle" | "x" | "y" | "pointsWidth" | "pointsHeight" | "background" | "pngSha256" | "actionHash">;
const shown = ["app", "windowId", "windowTitle", "x", "y", "pointsWidth", "pointsHeight", "background", "pngSha256", "actionHash"] as const;
/** Whether a picture is the picture of this very question. */
export const sameClick = (a: ClickView, b: ClickView) => shown.every(key => a[key] === b[key]);

const id = /^[A-Za-z0-9_:-]{1,200}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const count = (v: unknown): v is number => whole(v) && v > 0;
const text = (v: unknown, shape: RegExp): v is string => typeof v === "string" && shape.test(v);
function exact(value: unknown, keys: string): value is Record<string, unknown> {
  const expected = keys.split(" ");
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(k => Object.prototype.hasOwnProperty.call(value, k));
}

/** Null for anything but the exact shape: a part this version cannot show must not be approved here. */
export function parseComputerClick(input: unknown, bound: {
  approvalId: string; approvalRunId: string; pipelineId: string; companyId: string; actionId: string; actionHash: string;
  expiresAtMs: number;
}): ComputerClick | null {
  const background = !!input && typeof input === "object" && Object.prototype.hasOwnProperty.call(input, "background");
  if (!exact(input, "op relaySessionId localTaskId localActionId computerSessionId bundleId windowId windowTitle revision assignment " +
      "pngSha256 pointsWidth pointsHeight x y capturedAtMs expiresAtMs" + (background ? " background" : "")) ||
      input.op !== "click" || (background && input.background !== true)) return null;
  const a = input.assignment;
  if (!exact(a, "computerId connectionId sessionId runId stepId attemptMs revision") ||
      ![a.computerId, a.connectionId, a.sessionId, input.localTaskId].every(v => text(v, uuid)) ||
      ![a.runId, a.stepId, input.computerSessionId, input.relaySessionId].every(v => text(v, id)) ||
      !count(a.attemptMs) || !count(a.revision) || a.runId === bound.approvalRunId || bound.approvalRunId.startsWith("pr16_") ||
      input.localActionId !== bound.actionId) return null;
  const { bundleId, windowId, windowTitle, pngSha256, pointsWidth, pointsHeight, x, y, capturedAtMs, expiresAtMs } = input;
  if (!text(bundleId, /^[A-Za-z0-9_.-]{1,255}$/) || !count(windowId) || windowId > 0xffffffff || !count(input.revision) ||
      typeof windowTitle !== "string" || windowTitle.length > 500 || !text(pngSha256, /^[a-f0-9]{64}$/) ||
      !count(pointsWidth) || !count(pointsHeight) || pointsWidth > 16384 || pointsHeight > 16384 ||
      !whole(x) || !whole(y) || x >= pointsWidth || y >= pointsHeight || !count(capturedAtMs) || !count(expiresAtMs) ||
      expiresAtMs <= capturedAtMs || expiresAtMs - capturedAtMs > 60000 || bound.expiresAtMs > expiresAtMs) return null;
  return Object.freeze({ app: bundleId, windowId, windowTitle, x, y, pointsWidth, pointsHeight, background, pngSha256,
    actionHash: bound.actionHash, runId: a.runId as string,
    card: Object.freeze({ id: bound.approvalId, runId: bound.approvalRunId, type: "SPEND", status: "PENDING" as const, description: null, amountUsd: null,
      createdAt: "", expiresAt: new Date(bound.expiresAtMs).toISOString(), metadata: { toolName: CLICK_TOOL },
      run: { id: bound.approvalRunId, pipeline: { id: bound.pipelineId, company: { id: bound.companyId } } } }) });
}
