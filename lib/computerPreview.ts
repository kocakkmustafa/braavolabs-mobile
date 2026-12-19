import type { AuthSessionSnapshot } from "./api";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import type { Approval } from "./inboxModel";

// Only this synthetic 16x10 grayscale PNG has a renderer. No decoder, URI,
// clipboard, native image cache or general-purpose screenshot input.
const fixture =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAKCAAAAACY1YFAAAAAGklEQVR4nGNQQAMMGAIP0ABFAgFgQJIAFAAAoJxp4axbWqUAAAAASUVORK5CYII=";
const digest = "660e1211bf0b98ef25b957e5e91c4808905f0000c68123c1b29fd185ce56dda1";
const ids = [
  "ownerSessionId",
  "phoneSessionId",
  "nonce",
  "tenantId",
  "userId",
  "deviceId",
  "keyId",
  "approvalId",
  "runId",
  "pipelineId",
  "companyId",
  "relaySessionId",
  "computerSessionId",
  "localTaskId",
  "localActionId",
  "computerId",
  "connectionId",
  "sessionId",
  "assignmentRunId",
  "stepId",
] as const;
const numbers = [
  "attemptMs",
  "assignmentRevision",
  "revision",
  "windowId",
  "capturedAtMs",
  "expiresAtMs",
  "grantExpiresAtMs",
] as const;
export type Binding = Readonly<
  Record<(typeof ids)[number], string> &
    Record<(typeof numbers)[number], number> & {
      bundleId: string;
      actionHash: string;
      pngSha256: string;
      x: number;
      y: number;
      pointsWidth: number;
      pointsHeight: number;
      op: string;
    }
>;

// Local harness only. The owner supplies an independently authenticated
// live assignment and paired grant, never fields copied from the frame.
// Abort on any replacement, cancellation or loss of secure transport.
export type SyntheticReview = Readonly<{
  phone: PhoneSession;
  signal: AbortSignal;
  serverNowMs: number;
  requestStarted: number;
  secureTransport: (phone: PhoneSession, phoneSessionId: string) => boolean;
  current: () => Binding | null;
  take: () => { binding: Binding; png: Uint8Array } | null;
}>;
const spent = new WeakSet<SyntheticReview>();
const keys = [
  ...ids,
  ...numbers,
  "bundleId",
  "actionHash",
  "pngSha256",
  "x",
  "y",
  "pointsWidth",
  "pointsHeight",
  "op",
] as const;
const matches = (a: Binding, b: Binding) =>
  Object.keys(b).length === keys.length &&
  keys.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
export function openComputerPreview(
  source: SyntheticReview,
  card: Approval,
  owner: () => AuthSessionSnapshot,
) {
  if (spent.has(source)) return null;
  try {
    const proof = source.current();
    if (!proof) return null;
    const b = Object.freeze({ ...proof });
    const { serverNowMs: now, requestStarted, phone, signal } = source;
    if (
      !matches(b, b) ||
      !ids.every((k) => typeof b[k] === "string" && /^[A-Za-z0-9_:-]{1,200}$/.test(b[k])) ||
      !numbers.every((k) => positive(b[k])) ||
      typeof b.bundleId !== "string" ||
      !/^[A-Za-z0-9_.-]{1,255}$/.test(b.bundleId) ||
      typeof b.actionHash !== "string" ||
      !/^v1:[a-f0-9]{64}$/.test(b.actionHash) ||
      !/^p16_[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
        b.approvalId,
      ) ||
      !/^[A-Za-z0-9_-]{32}$/.test(b.nonce) ||
      b.ownerSessionId === b.phoneSessionId ||
      b.windowId > 0xffffffff ||
      b.runId === b.assignmentRunId ||
      b.op !== "click" ||
      b.pngSha256 !== digest ||
      b.pointsWidth !== 16 ||
      b.pointsHeight !== 10 ||
      !Number.isInteger(b.x) ||
      !Number.isInteger(b.y) ||
      b.x < 0 ||
      b.x >= 16 ||
      b.y < 0 ||
      b.y >= 10 ||
      !positive(now) ||
      b.capturedAtMs > now ||
      b.expiresAtMs - b.capturedAtMs > 60000 ||
      b.grantExpiresAtMs > b.expiresAtMs ||
      !Number.isFinite(requestStarted) ||
      requestStarted < 0
    )
      return null;
    function remaining() {
      try {
        const expected = source.current();
        const auth = owner();
        const credential = phone.credential?.();
        const elapsed = performance.now() - requestStarted;
        if (
          source.secureTransport(phone, b.phoneSessionId) !== true ||
          !expected ||
          !matches(b, expected) ||
          signal.aborted !== false ||
          !phoneMatches(phone, auth) ||
          auth.tenantId !== b.tenantId ||
          auth.userId !== b.userId ||
          credential?.deviceId !== b.deviceId ||
          credential.keyId !== b.keyId ||
          (card.type != null && card.type !== "SPEND") ||
          (card.metadata?.toolName != null && card.metadata.toolName !== "computer.click.v1") ||
          card.status !== "PENDING" ||
          card.id !== b.approvalId ||
          card.runId !== b.runId ||
          card.run?.id !== b.runId ||
          card.run.pipeline?.id !== b.pipelineId ||
          card.run.pipeline.company?.id !== b.companyId ||
          !card.expiresAt ||
          Date.parse(card.expiresAt) !== b.grantExpiresAtMs ||
          !Number.isFinite(elapsed) ||
          elapsed < 0
        )
          return 0;
        return Math.max(0, b.grantExpiresAtMs - now - Math.ceil(elapsed));
      } catch {
        return 0;
      }
    }
    if (!remaining()) return null;
    spent.add(source);
    const frame = source.take();
    if (!frame) return null;

    try {
      if (!matches(b, frame.binding)) return null;
      const binary = atob(fixture);
      if (
        !(frame.png instanceof Uint8Array) ||
        frame.png.length !== binary.length ||
        !frame.png.every((byte, i) => byte === binary.charCodeAt(i))
      )
        return null;
    } finally {
      frame.png.fill(0);
    }
    return remaining()
      ? { remaining, x: b.x, y: b.y, bundle: b.bundleId, window: b.windowId }
      : null;
  } catch {
    return null;
  }
}
