import type { AuthSessionSnapshot } from "./api";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import { registerRemoteFrame, type Binding, type SyntheticReview } from "./computerPreview";

// BIL-05: loads one redacted approval frame (platform approval-frame.v1,
// POST /approval-frames/v1/:approvalId/frame) for the claimed phone session and
// hands it to openComputerPreview() as a verified source. Fails closed: any
// shape, hash, size, id, scope or time mismatch returns null.

type Reads = {
  approvalFrame(token: string, id: string, handle: string, signal: AbortSignal): Promise<unknown>;
};
export type Sha256 = (bytes: Uint8Array) => Promise<string>;

const MAX_PNG = 512 * 1024;
const MAX_B64 = Math.ceil((MAX_PNG * 4) / 3) + 4;
const bindingKeys = [
  "ownerSessionId", "phoneSessionId", "nonce", "tenantId", "userId", "deviceId", "keyId",
  "approvalId", "runId", "pipelineId", "companyId", "relaySessionId", "computerSessionId",
  "localTaskId", "localActionId", "computerId", "connectionId", "sessionId", "assignmentRunId",
  "stepId", "attemptMs", "assignmentRevision", "revision", "windowId", "capturedAtMs",
  "expiresAtMs", "grantExpiresAtMs", "bundleId", "actionHash", "pngSha256", "x", "y",
  "pointsWidth", "pointsHeight", "op", "windowTitle", "background",
];

function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.prototype.hasOwnProperty.call(value, k))
  );
}
const int = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const hex = /^[a-f0-9]{64}$/;

function decode(b64: unknown): Uint8Array | null {
  if (typeof b64 !== "string" || b64.length < 8 || b64.length > MAX_B64 || b64.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.length <= MAX_PNG ? out : null;
  } catch {
    return null;
  }
}
const be32 = (a: Uint8Array, i: number) => ((a[i] << 24) | (a[i + 1] << 16) | (a[i + 2] << 8) | a[i + 3]) >>> 0;

export async function loadApprovalFrame(input: {
  approvalId: string;
  owner: () => AuthSessionSnapshot;
  phone: PhoneSession | null;
  api: Reads;
  sha256: Sha256;
  signal?: AbortSignal;
}): Promise<SyntheticReview | null> {
  const { approvalId, owner, phone, api, sha256 } = input;
  try {
    const start = owner();
    if (
      !/^p16_[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(approvalId) ||
      !start.token ||
      !phoneMatches(phone, start)
    )
      return null;
    const handle = phone.handle();
    if (typeof handle !== "string" || !hex.test(handle) || handle === start.token) return null;
    const alive = () => {
      try {
        const now = owner();
        return (
          !phone.signal.aborted &&
          !input.signal?.aborted &&
          phoneMatches(phone, now) &&
          phone.handle() === handle &&
          now.token === start.token &&
          now.generation === start.generation
        );
      } catch {
        return false;
      }
    };
    const requestStarted = performance.now();
    // The request ends with the phone session or the caller's signal.
    const ctl = new AbortController();
    const end = () => ctl.abort();
    phone.signal.addEventListener("abort", end);
    input.signal?.addEventListener("abort", end);
    let data: unknown;
    try {
      data = await api.approvalFrame(start.token, approvalId, handle, ctl.signal);
    } finally {
      phone.signal.removeEventListener("abort", end);
      input.signal?.removeEventListener("abort", end);
    }
    if (!alive()) return null;
    if (!exact(data, ["version", "serverNowMs", "frame", "binding", "scope"])) return null;
    if (data.version !== "approval-frame.v1" || !int(data.serverNowMs)) return null;
    // Display evidence only, but the server must have verified both.
    if (
      !exact(data.scope, ["pairedSession", "assignment"]) ||
      data.scope.pairedSession !== "verified" ||
      data.scope.assignment !== "live"
    )
      return null;
    const f = data.frame;
    if (!exact(f, ["mediaType", "pngBase64", "pngSha256", "width", "height", "expiresAtMs"])) return null;
    if (
      f.mediaType !== "image/png" ||
      typeof f.pngSha256 !== "string" ||
      !hex.test(f.pngSha256) ||
      !int(f.width) ||
      !int(f.height) ||
      f.width > 2048 ||
      f.height > 2048 ||
      !int(f.expiresAtMs) ||
      f.expiresAtMs <= data.serverNowMs
    )
      return null;
    if (!exact(data.binding, bindingKeys)) return null;
    const binding = Object.freeze({ ...data.binding }) as unknown as Binding;
    if (binding.approvalId !== approvalId || binding.pngSha256 !== f.pngSha256) return null;
    const png = decode(f.pngBase64);
    if (!png) return null;
    if (png.length < 33) {
      png.fill(0);
      return null;
    }
    // IHDR dimensions must agree with the stated size, before any hashing.
    if (be32(png, 16) !== f.width || be32(png, 20) !== f.height) {
      png.fill(0);
      return null;
    }
    // The hash of the exact bytes must equal the digest in the signed binding.
    const digest = await sha256(png);
    if (digest !== binding.pngSha256 || !alive()) {
      png.fill(0);
      return null;
    }
    // The overlay uses points; a stretched image would misplace the click.
    const skew = Math.abs(f.width * binding.pointsHeight - f.height * binding.pointsWidth);
    if (skew > 0.01 * f.width * binding.pointsHeight) {
      png.fill(0);
      return null;
    }
    const length = png.length;
    let held: Uint8Array | null = png;
    const source: SyntheticReview = {
      phone,
      signal: input.signal ?? phone.signal,
      serverNowMs: data.serverNowMs,
      requestStarted,
      secureTransport: (p, phoneSessionId) =>
        p === phone && phoneSessionId === binding.phoneSessionId && alive(),
      current: () => (alive() ? binding : null),
      take: () => {
        const bytes = held;
        held = null;
        return bytes && alive() ? { binding: { ...binding }, png: bytes } : (bytes?.fill(0), null);
      },
    };
    registerRemoteFrame(source, { width: f.width, height: f.height, length, expiresAtMs: f.expiresAtMs });
    return source;
  } catch {
    return null;
  }
}
