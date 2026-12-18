import { CryptoDigestAlgorithm, digest, digestStringAsync } from "expo-crypto";
import type { createPairingIntake } from "./pairingIntake";

export type Phone = { deviceId: string; keyId: string; publicKey: string };
export type ReviewState = {
  phase: "waiting" | "consent" | "checking" | "compare" | "error" | "enrolled";
  fingerprint?: string;
  cancel(): void;
  enroll?: () => void;
  confirm?: () => void;
  paste?: (text: string) => void;
  resumeWaiting?: () => boolean;
};

// The provisioned adapter owns the key. It must check eligible before
// invoking the key and again before sending. A proof is not enrollment.
export type Delegation = {
  dispose?(failed: boolean): void;
  destination?(intentId: string, eligible: () => boolean): Promise<void>;
  enroll?(qrText: string, input: string, eligible: () => boolean): Promise<void>;
  begin(request: Phone & { qrText: string }): Promise<{ intentId: string; expiresAtMs: number }>;
  prove(intentId: string, input: string, eligible: () => boolean): Promise<{ intentId: string; fingerprint: string }>;
};

export function reviewPairing(
  intake: ReturnType<typeof createPairingIntake>,
  identity: Phone & { tenantId: string; userId: string },
  port: Delegation,
  current: () => boolean,
  show: (state: ReviewState | null) => void,
  now = Date.now,
) {
  const { deviceId, keyId, publicKey } = identity;
  const opened = now();
  let until = opened + 120_000;
  const started = performance.now();
  let pending: { qrText: string; input: string } | undefined;
  let active = true;
  let leave = () => {};
  let timer: ReturnType<typeof setTimeout>;
  const valid = () => active && current() && now() >= opened && now() < until && performance.now() - started < until - opened;
  function close(failed = false) {
    if (!active) return;
    active = false;
    pending = undefined;
    port.dispose?.(failed);
    clearTimeout(timer);
    leave();
  }
  function cancel() {
    if (!active) return;
    close();
    if (current()) show(null);
  }
  function fail() {
    if (!active) return;
    close(current());
    if (current()) show({ phase: "error", cancel: () => { if (current()) show(null); } });
  }

  async function enroll() {
    if (!pending || !port.enroll) return;
    if (!valid()) return fail();
    const request = pending;
    pending = undefined;
    show({ phase: "checking", cancel });
    try {
      await port.enroll(request.qrText, request.input, valid);
      if (!valid()) return fail();
      close();
      show({ phase: "enrolled", cancel: () => { if (current()) show(null); } });
    } catch { fail(); }
  }

  async function begin(qrText: string, enrollmentInput: string) {
    if (!valid()) return fail();
    show({ phase: "checking", cancel });
    try {
      const bytes = new Uint8Array(publicKey.match(/../g)!.map(pair => parseInt(pair, 16)));
      const [hash, challenge] = await Promise.all([
        digest(CryptoDigestAlgorithm.SHA256, bytes),
        digestStringAsync(CryptoDigestAlgorithm.SHA256, qrText),
      ]);
      const local = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
      if (!valid() || !/^[a-f0-9]{64}$/.test(challenge) || local.length !== 64) return fail();
      const { intentId, expiresAtMs } = await port.begin({ deviceId, keyId, publicKey, qrText });
      if (typeof intentId !== "string" || !/^[a-f0-9]{64}$/.test(intentId) || !Number.isSafeInteger(expiresAtMs)) return fail();
      until = Math.min(until, expiresAtMs);
      if (!valid()) return fail();
      clearTimeout(timer);
      timer = setTimeout(fail, until - now());
      const input = JSON.stringify(["braavo.device-possession", 1, "ES256", intentId, challenge, deviceId, keyId, local]);
      const proof = await port.prove(intentId, input, valid);
      if (!valid() || proof.intentId !== intentId || proof.fingerprint !== local) return fail();
      if (port.destination) await port.destination(intentId, valid);
      if (!valid()) return fail();
      if (port.enroll) pending = { qrText, input: enrollmentInput };
      show({ phase: "compare", fingerprint: local, cancel, enroll: port.enroll ? enroll : undefined });
    } catch {
      fail();
    }
  }

  if (!valid() || typeof publicKey !== "string" || !/^04[a-f0-9]{128}$/.test(publicKey)) {
    fail();
    return close;
  }
  timer = setTimeout(fail, until - opened);
  let waiting = true;
  leave = intake.arm(identity, valid, card => {
    waiting = false;
    if (valid()) show({ phase: "consent", cancel, confirm: card.confirm });
  }, (qrText, input) => { void begin(qrText, input); });
  show({ phase: "waiting", cancel, resumeWaiting() {
    // A system scanner can outlive the review timer while the app is
    // inactive. Its old cancel/paste closures must never be reused.
    if (!waiting || !current()) return false;
    if (valid()) return true;
    close();
    show(null);
    return false;
  }, paste(text) {
    if (waiting && valid()) void intake.receive(text).catch(fail);
  } });
  return close;
}
