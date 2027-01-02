import type { PhoneSession } from "./approvalRecipient";
import type { ProvisionedPhone } from "./pairingEnrollment";
import { artifactPrefix, isArtifactInput, isArtifactWordsInput } from "./artifactSigner";
import { isOrderedInput, orderedPrefix } from "./orderedSigner";
import { enrollmentPrefix, isEnrollmentInput } from "./watchEnrollment";
import { isRelayInput } from "./relaySigner";
import { isInstallationApproval } from "./callerStatement";
import { isStopInput, StopNotAsked, stopPrefix } from "./stopSigner";

type Result = (value: unknown) => void;
export type PhoneBridge = {
  open(ticket: string, tenant: string, user: string, result: Result): void;
  sign(ticket: string, input: string, title: string, cancel: string, result: Result): void;
  // KOD-07 dedicated operation: accepts only the #638 artifact-review.v1 input.
  signArtifact?(ticket: string, input: string, title: string, cancel: string, result: Result): void;
  // KOD-07 version 2 dedicated operation: accepts only a rejection with the digest of its words. An older build does not have it.
  signArtifactWords?(ticket: string, input: string, title: string, cancel: string, result: Result): void;
  // EKP-08 dedicated operation: accepts only the input of one ordered review.
  signOrdered?(ticket: string, input: string, title: string, cancel: string, result: Result): void;
  // AJS-08 b dedicated operation: accepts only the braavo.signed-stop v1 input.
  // Answers false when no prompt could be shown (the app did not have focus).
  signStop?(ticket: string, input: string, title: string, cancel: string, result: Result): void;
  // MOB-12 dedicated operation, iPhone only: accepts only the braavo.watch-enrollment v1 input.
  signWatch?(ticket: string, input: string, title: string, cancel: string, result: Result): void;
  // ONY-15 dedicated operation: accepts only the agreement statement of a sealed relay session.
  // Answers false like signStop.
  signRelay?(ticket: string, input: string, title: string, cancel: string, result: Result): void;
  // EK1-06 dedicated operation: accepts only the braavo.phone-installation input. false as for signStop.
  signInstallation?(ticket: string, input: string, title: string, cancel: string, result: Result): void;
  close(ticket: string): void;
};

export type NativePhone = ProvisionedPhone & { authenticating(): boolean };

// Each registration gets fresh, unrelated identifiers. No session credential,
// private key or serialized key reference crosses this interface.
// The signed decision after its account and key: origin session, approval run, approval, action, hash,
// nonce, expiry, choice. The run is a step review (pr16_) or the approval run that the server makes for
// one computer step or one site permission (pex_). The same pattern stands in both natives (checked by test).
export const decisionTail = /^"[A-Za-z0-9_:-]{1,200}","(?:pr16|pex)_[0-9a-f-]{36}","p16_[0-9a-f-]{36}","[0-9a-f-]{36}","v1:[a-f0-9]{64}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12},"(APPROVED|REJECTED)"\]$/;

export async function openPhoneKey(bridge: PhoneBridge, session: PhoneSession, ticket: string,
  lifetime: AbortSignal, labels: { proof: string; enroll: string; cancel: string; stop?: string; watch?: string; relay?: string; approve?: string; reject?: string; approveDraft?: string; rejectDraft?: string; rejectDraftWords?: string },
  foreground: (signal: AbortSignal) => Promise<void>): Promise<NativePhone> {
  const { userId, tenantId, generation } = session;
  let released = false;
  const live = () => !released && !session.signal.aborted && session.active() &&
    (!lifetime.aborted || session.enrolled());
  const denied = () => new Error("Phone verification unavailable");
  if (session.enrolled() || !live() || !/^[a-f0-9]{32}$/.test(ticket) ||
      ![userId, tenantId].every(id => /^[A-Za-z0-9_:-]{1,200}$/.test(id))) throw denied();
  const release = () => {
    released = true;
    session.signal.removeEventListener("abort", release);
    lifetime.removeEventListener("abort", leave);
    try { bridge.close(ticket); } catch { /* no fallback */ }
  };
  session.signal.addEventListener("abort", release);
  // Transfer cleanup to the phone session only after server enrollment.
  function leave() { if (!session.enrolled()) release(); }
  lifetime.addEventListener("abort", leave);

  function request(signal: AbortSignal, send: (result: Result) => void) {
    return new Promise<string>((resolve, reject) => {
      const signals = new Set([lifetime, session.signal, signal]);
      function stop() { complete(null); }
      let done = false;
      function complete(value: unknown) {
        if (done) return;
        done = true;
        signals.forEach(s => s.removeEventListener("abort", stop));
        const usable = live() && !signal.aborted;
        if (usable && typeof value === "string") resolve(value);
        else reject(usable && value === false ? new StopNotAsked("Not asked") : denied());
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
    let step: "proof" | "optional" | "enroll" | "done" = "proof";
    let intent = "";
    let challenge = "";
    const deviceId = "phone:" + ticket;
    const keyId = "key:" + ticket;
    function expected(input: string) {
      const fields = input.split('"');
      if (step === "optional" && fields.length === 15 &&
          [fields[11], fields[13]].every(s => /^[a-f0-9]{64}$/.test(s)) &&
          input === JSON.stringify(["braavo.push-destination", 1, "ES256", intent, deviceId, keyId, fields[11], fields[13]])) {
        return true;
      }
      if (step !== "proof") return input === JSON.stringify(["braavo.device-pairing", 1, "ES256",
        tenantId, userId, challenge, deviceId, keyId, true]);
      const parts = fields;
      if (parts.length !== 15 || ![parts[5], parts[7], parts[13]].every(s => /^[a-f0-9]{64}$/.test(s))) return false;
      intent = parts[5];
      challenge = parts[7];
      return input === JSON.stringify(["braavo.device-possession", 1, "ES256",
        parts[5], challenge, deviceId, keyId, parts[13]]);
    }
    async function confirm(valid: boolean, signal: AbortSignal, send: (result: Result) => void) {
      if (step !== "done" || !session.enrolled() || !live() || busy || signal.aborted || !valid) throw denied();
      busy = true;
      try {
        const signature = await request(signal, send);
        await foreground(signal);
        if (!live() || !session.enrolled() || signal.aborted || !/^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature)) throw denied();
        return signature;
      } finally { busy = false; }
    }
    return Object.freeze({
      userId, tenantId, generation, deviceId, keyId, publicKey,
      signal: session.signal, authenticating: () => busy,
      async confirmDecision(input: string, signal: AbortSignal) {
        const prefix = JSON.stringify(["braavo.signed-approval", 1, "ES256", tenantId, userId, deviceId, keyId]).slice(0, -1) + ",";
        const valid = input.startsWith(prefix) && decisionTail.test(input.slice(prefix.length));
        const approved = input.endsWith('"APPROVED"]');
        // A pex_ run allows something to happen, so its prompt never says "review only".
        const title = !/","pex_[0-9a-f-]{36}","p16_/.test(input) ? approved ? "Approve review only" : "Reject review"
          : approved ? labels.approve ?? "Approve" : labels.reject ?? "Reject";
        return confirm(valid, signal, cb => bridge.sign(ticket, input, title, labels.cancel, cb));
      },
      // Separate from confirmDecision which keeps its own shape (decisionTail) only.
      async confirmArtifact(input: string, signal: AbortSignal) {
        const valid = !!bridge.signArtifact && isArtifactInput(input, artifactPrefix(tenantId, userId, deviceId, keyId));
        const title = input.endsWith('"APPROVED"]') ? labels.approveDraft ?? "Approve plan or spec" : labels.rejectDraft ?? "Reject plan or spec";
        return confirm(valid, signal, cb => bridge.signArtifact!(ticket, input, title, labels.cancel, cb));
      },
      // Absent without the native operation, so that nobody is asked for words this build cannot sign.
      ...(bridge.signArtifactWords ? { async confirmArtifactWords(input: string, signal: AbortSignal) {
        const valid = isArtifactWordsInput(input, artifactPrefix(tenantId, userId, deviceId, keyId, 2));
        return confirm(valid, signal, cb => bridge.signArtifactWords!(ticket, input, labels.rejectDraftWords ?? "Reject plan or spec with your reason", labels.cancel, cb));
      } } : {}),
      // One ordered review of a workflow step: it lets the step run, so the prompt never says "review only".
      async confirmOrdered(input: string, signal: AbortSignal) {
        const valid = !!bridge.signOrdered && isOrderedInput(input, orderedPrefix(tenantId, userId, deviceId, keyId));
        const title = input.endsWith('"APPROVED"]') ? labels.approve ?? "Approve" : labels.reject ?? "Reject";
        return confirm(valid, signal, cb => bridge.signOrdered!(ticket, input, title, labels.cancel, cb));
      },
      // Only braavo.signed-stop v1: no decision operation accepts it, and it accepts no decision.
      async confirmStop(input: string, signal: AbortSignal) {
        const { stop } = labels;
        const valid = !!bridge.signStop && !!stop && isStopInput(input, stopPrefix(tenantId, userId, deviceId, keyId), Date.now());
        return confirm(valid, signal, cb => bridge.signStop!(ticket, input, stop!, labels.cancel, cb));
      },
      // Only braavo.watch-enrollment v1: it lets a Watch key decide, and decides nothing itself.
      async confirmWatch(input: string, signal: AbortSignal) {
        const { watch } = labels;
        const valid = !!bridge.signWatch && !!watch && isEnrollmentInput(input, enrollmentPrefix(tenantId, userId, deviceId, keyId), Date.now());
        return confirm(valid, signal, cb => bridge.signWatch!(ticket, input, watch!, labels.cancel, cb));
      },
      // Only the agreement statement of a sealed relay session, bound to this phone's own key id.
      async confirmRelay(input: string, signal: AbortSignal) {
        const { relay } = labels;
        const valid = !!bridge.signRelay && !!relay && isRelayInput(input, deviceId, keyId);
        return confirm(valid, signal, cb => bridge.signRelay!(ticket, input, relay!, labels.cancel, cb));
      },
      // EK1-06: only the text that vouches for the lasting key of this phone.
      async confirmInstallation(input: string, title: string, signal: AbortSignal) {
        const valid = !!bridge.signInstallation && !!title && isInstallationApproval(input, { tenantId, userId, deviceId, keyId }, Date.now());
        return confirm(valid, signal, cb => bridge.signInstallation!(ticket, input, title, labels.cancel, cb));
      },
      async signES256(input: string, signal: AbortSignal) {
        if (session.enrolled() || !live() || busy || step === "done" || signal.aborted || input.length > 768 || !expected(input)) throw denied();
        const destination = step === "optional" && input.startsWith('["braavo.push-destination"');
        const title = step === "proof" || destination ? labels.proof : labels.enroll;
        step = step === "proof" ? "optional" : destination ? "enroll" : "done";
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
          step = "done";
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
