import type { PhoneSession } from "./approvalRecipient";
import type { ProvisionedPhone } from "./pairingEnrollment";

type Result = (value: unknown) => void;
export type PhoneBridge = {
  open(ticket: string, tenant: string, user: string, result: Result): void;
  sign(ticket: string, input: string, title: string, cancel: string, result: Result): void;
  close(ticket: string): void;
};

export type NativePhone = ProvisionedPhone & { authenticating(): boolean };

// Each registration gets fresh, unrelated identifiers. No session credential,
// private key or serialized key reference crosses this interface.
export async function openPhoneKey(bridge: PhoneBridge, session: PhoneSession, ticket: string,
  lifetime: AbortSignal, labels: { proof: string; enroll: string; cancel: string },
  foreground: (signal: AbortSignal) => Promise<void>): Promise<NativePhone> {
  const { userId, tenantId, generation } = session;
  const live = () => !lifetime.aborted && !session.signal.aborted && session.active() && !session.enrolled();
  const denied = () => new Error("Phone verification unavailable");
  if (!live() || !/^[a-f0-9]{32}$/.test(ticket) ||
      ![userId, tenantId].every(id => /^[A-Za-z0-9_:-]{1,200}$/.test(id))) throw denied();
  const release = () => {
    session.signal.removeEventListener("abort", release);
    lifetime.removeEventListener("abort", release);
    try { bridge.close(ticket); } catch { /* no fallback */ }
  };
  session.signal.addEventListener("abort", release);
  lifetime.addEventListener("abort", release);

  function request(signal: AbortSignal, send: (result: Result) => void) {
    return new Promise<string>((resolve, reject) => {
      const signals = new Set([lifetime, session.signal, signal]);
      function stop() { complete(null); }
      let done = false;
      function complete(value: unknown) {
        if (done) return;
        done = true;
        signals.forEach(s => s.removeEventListener("abort", stop));
        if (live() && !signal.aborted && typeof value === "string") resolve(value);
        else reject(denied());
      }
      if (!live() || signal.aborted) return stop();
      signals.forEach(s => s.addEventListener("abort", stop));
      try { send(complete); } catch { stop(); }
    });
  }

  try {
    const publicKey = await request(lifetime, cb => bridge.open(ticket, tenantId, userId, cb));
    if (!live() || !/^04[0-9a-f]{128}$/.test(publicKey)) throw denied();
    let busy = false;
    let step = 0;
    let challenge = "";
    const deviceId = "phone:" + ticket;
    const keyId = "key:" + ticket;
    function expected(input: string) {
      if (step === 1) return input === JSON.stringify(["braavo.device-pairing", 1, "ES256",
        tenantId, userId, challenge, deviceId, keyId, true]);
      const parts = input.split('"');
      if (parts.length !== 15 || ![parts[5], parts[7], parts[13]].every(s => /^[a-f0-9]{64}$/.test(s))) return false;
      challenge = parts[7];
      return input === JSON.stringify(["braavo.device-possession", 1, "ES256",
        parts[5], challenge, deviceId, keyId, parts[13]]);
    }
    return Object.freeze({
      userId, tenantId, generation, deviceId, keyId, publicKey,
      signal: session.signal, authenticating: () => busy,
      async signES256(input: string, signal: AbortSignal) {
        if (!live() || busy || step >= 2 || signal.aborted || input.length > 768 || !expected(input)) throw denied();
        const title = step++ === 0 ? labels.proof : labels.enroll;
        busy = true;
        try {
          // Face ID can report denial before iOS resumes. Keep both outcomes
          // pending until foreground so the current session sees its error.
          const signature = await request(signal, cb => bridge.sign(ticket, input, title, labels.cancel, cb))
            .catch(() => null);
          if (!live() || signal.aborted) throw denied();
          await foreground(signal);
          if (!live() || signal.aborted || !signature || !/^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature)) throw denied();
          return signature;
        } catch {
          step = 2;
          release();
          throw denied();
        } finally { busy = false; }
      },
    });
  } catch {
    release();
    throw denied();
  }
}
