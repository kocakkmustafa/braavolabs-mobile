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
      windowTitle: string;
      background: boolean;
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
// BIL-05: a platform frame (approval-frame.v1). Registered only by
// lib/approvalFrame.ts after the PNG SHA-256 matched the signed binding.
export type RemoteMeta = Readonly<{ width: number; height: number; length: number; expiresAtMs: number }>;
const remoteMeta = new WeakMap<SyntheticReview, RemoteMeta>();
export function registerRemoteFrame(source: SyntheticReview, meta: RemoteMeta) {
  remoteMeta.set(source, Object.freeze({ ...meta }));
}
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const u32 = (a: Uint8Array, i: number) => ((a[i] << 24) | (a[i + 1] << 16) | (a[i + 2] << 8) | a[i + 3]) >>> 0;
function remoteBytesOk(png: Uint8Array, m: RemoteMeta) {
  return (
    png instanceof Uint8Array &&
    png.length === m.length &&
    png.length >= 33 &&
    png.length <= 512 * 1024 &&
    pngSignature.every((v, i) => png[i] === v) &&
    u32(png, 8) === 13 &&
    String.fromCharCode(png[12], png[13], png[14], png[15]) === "IHDR" &&
    u32(png, 16) === m.width &&
    u32(png, 20) === m.height
  );
}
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
  "windowTitle",
  "background",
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
    const remote = remoteMeta.get(source);
    if (
      remote &&
      !(
        positive(remote.width) &&
        positive(remote.height) &&
        remote.width <= 2048 &&
        remote.height <= 2048 &&
        positive(remote.length) &&
        positive(remote.expiresAtMs) &&
        remote.expiresAtMs > now &&
        remote.expiresAtMs <= b.expiresAtMs &&
        /^[a-f0-9]{64}$/.test(b.pngSha256) &&
        Number.isInteger(b.pointsWidth) &&
        Number.isInteger(b.pointsHeight) &&
        b.pointsWidth > 0 &&
        b.pointsHeight > 0 &&
        b.pointsWidth <= 16384 &&
        b.pointsHeight <= 16384
      )
    )
      return null;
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
      typeof b.windowTitle !== "string" ||
      b.windowTitle.length > 500 ||
      typeof b.background !== "boolean" ||
      (!remote && (b.pngSha256 !== digest || b.pointsWidth !== 16 || b.pointsHeight !== 10)) ||
      !Number.isInteger(b.x) ||
      !Number.isInteger(b.y) ||
      b.x < 0 ||
      b.x >= b.pointsWidth ||
      b.y < 0 ||
      b.y >= b.pointsHeight ||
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
        const end = remote ? Math.min(b.grantExpiresAtMs, remote.expiresAtMs) : b.grantExpiresAtMs;
        return Math.max(0, end - now - Math.ceil(elapsed));
      } catch {
        return 0;
      }
    }
    if (!remaining()) return null;
    spent.add(source);
    const frame = source.take();
    if (!frame) return null;

    let uri: string | undefined;
    try {
      if (!matches(b, frame.binding)) return null;
      if (remote) {
        if (!remoteBytesOk(frame.png, remote)) return null;
        let bin = "";
        for (let i = 0; i < frame.png.length; i += 8192)
          bin += String.fromCharCode(...frame.png.subarray(i, i + 8192));
        uri = "data:image/png;base64," + btoa(bin);
      } else {
        const binary = atob(fixture);
        if (
          !(frame.png instanceof Uint8Array) ||
          frame.png.length !== binary.length ||
          !frame.png.every((byte, i) => byte === binary.charCodeAt(i))
        )
          return null;
      }
    } finally {
      frame.png.fill(0);
    }
    return remaining()
      ? {
          remaining,
          x: b.x,
          y: b.y,
          app: b.bundleId,
          windowId: b.windowId,
          windowTitle: b.windowTitle,
          background: b.background,
          pngSha256: b.pngSha256,
          actionHash: b.actionHash,
          uri,
          pointsWidth: b.pointsWidth,
          pointsHeight: b.pointsHeight,
        }
      : null;
  } catch {
    return null;
  }
}
