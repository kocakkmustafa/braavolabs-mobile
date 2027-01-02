import { receiveChallenge, type PushChallenge } from "./pushChallenge";
import { apiFetch, type AuthSessionSnapshot } from "./api";
import type { PhoneSession } from "./approvalRecipient";
import type { Delegation, Phone } from "./pairingReview";

// Only an authenticated provider may supply this capability. Revocation
// aborts its lifetime. Private key material never enters the JS adapter.
export type ProvisionedPhone = Readonly<Phone & {
  generation: number;
  tenantId: string;
  userId: string;
  signal: AbortSignal;
  confirmDecision?(input: string, signal: AbortSignal): Promise<string>;
  confirmArtifact?(input: string, signal: AbortSignal): Promise<string>;
  confirmArtifactWords?(input: string, signal: AbortSignal): Promise<string>;
  confirmOrdered?(input: string, signal: AbortSignal): Promise<string>;
  confirmStop?(input: string, signal: AbortSignal): Promise<string>;
  confirmWatch?(input: string, signal: AbortSignal): Promise<string>;
  confirmRelay?(input: string, signal: AbortSignal): Promise<string>;
  confirmInstallation?(input: string, title: string, signal: AbortSignal): Promise<string>;
  signES256(input: string, signal: AbortSignal): Promise<string>;
}>;

export function enrollmentPort(session: PhoneSession, owner: AuthSessionSnapshot, key: ProvisionedPhone,
  accept: () => void, retire: (failed: boolean) => void,
  push?: PushChallenge, revokeFailed?: () => void): Delegation {
  const { userId, tenantId, generation, token } = owner;
  const { deviceId, keyId, publicKey, signal: lifetime } = key;
  const controller = new AbortController();
  const { signal } = controller;
  let enrolled = false;
  const original = session.handle();
  const revision = push && token ? push.revision(token) : null;
  let attempted = false;
  let proven = false;
  let fresh = () => true;
  function check() {
    if (!token || !original || session.handle() !== original || !fresh() ||
        (push && (revision === null || push.revision(token) !== revision)) || signal.aborted || lifetime.aborted || !session.active() || session.signal.aborted ||
        userId !== session.userId || tenantId !== session.tenantId || generation !== session.generation ||
        key.userId !== userId || key.tenantId !== tenantId || key.generation !== generation ||
        key.deviceId !== deviceId || key.keyId !== keyId || key.publicKey !== publicKey || key.signal !== lifetime)
      throw new Error("Inactive pairing");
  }
  const revoke = () => retire(false);
  const abort = () => {
    lifetime.removeEventListener("abort", revoke);
    controller.abort();
  };
  lifetime.addEventListener("abort", revoke);
  session.signal.addEventListener("abort", abort, { once: true });

  async function post<T>(path: string, body: object, fields: string[], expectedStatus = 200): Promise<T> {
    check();
    const handle = session.handle();
    if (!handle || !token || handle === token || !/^[a-f0-9]{64}$/.test(handle)) throw new Error("Invalid session");
    const result = await apiFetch<T>("/device-pairing/v1/" + path, {
      method: "POST", token, signal, expectedStatus, skipAuthRefresh: true, cache: "no-store", redirect: "error",
      headers: { "X-Braavo-Pairing-Handle": handle, "Cache-Control": "no-store" },
      body: JSON.stringify(body),
    });
    check();
    if (session.handle() !== handle || !result || typeof result !== "object" || Array.isArray(result) ||
        Object.keys(result).length !== fields.length || fields.some(field => !Object.prototype.hasOwnProperty.call(result, field)))
      throw new Error("Invalid pairing response");
    return result;
  }

  async function sign(input: string, eligible: () => boolean) {
    check();
    if (!eligible()) throw new Error("Expired");
    const signature = await key.signES256(input, signal);
    check();
    if (!eligible() || typeof signature !== "string" || !/^[A-Za-z0-9_-]{85}[AQgw]$/.test(signature))
      throw new Error("Invalid proof");
    return signature;
  }

  // This cleanup outlives enrollment, without retaining the signing capability.
  function armRevoke(intentId: string) {
    const headers = { "X-Braavo-Pairing-Handle": original!, "Cache-Control": "no-store" };
    session.signal.addEventListener("abort", () => {
      void apiFetch<{ revoked: boolean }>("/device-pairing/v1/destination/revoke", {
        method: "POST", token, headers, expectedStatus: 200, skipAuthRefresh: true,
        cache: "no-store", redirect: "error", body: JSON.stringify({ intentId, confirmed: true }),
      }).then(result => {
        if (result?.revoked !== true || Object.keys(result).length !== 1) revokeFailed?.();
      }, revokeFailed);
    }, { once: true });
  }

  return {
    begin: ({ qrText }) => post("delegation/begin", { qrText, deviceId, keyId, publicKey }, ["intentId", "expiresAtMs"]),
    async prove(intentId, input, eligible) {
      const signature = await sign(input, eligible);
      if (!eligible()) throw new Error("Expired");
      return post("delegation/prove", { intentId, signature }, ["intentId", "fingerprint"]);
    },
    destination: push ? async (intentId, eligible) => {
      check();
      if (attempted || !eligible()) throw Error("Inactive destination");
      attempted = true;
      armRevoke(intentId);
      const challenge = await receiveChallenge(push, signal, () =>
        post("destination/begin", { intentId }, ["challengeId", "expiresAtMs"], 202));
      const { challengeId, nonce } = challenge;
      fresh = challenge.valid;
      const signature = await sign(JSON.stringify(["braavo.push-destination", 1, "ES256",
        intentId, deviceId, keyId, challengeId, nonce]), eligible);
      if (!eligible()) throw Error("Expired");
      const result = await post<Pick<Phone, "deviceId" | "keyId">>("destination/prove",
        { challengeId, nonce, signature }, ["deviceId", "keyId"]);
      if (!eligible() || result.deviceId !== deviceId || result.keyId !== keyId) throw Error("Invalid destination");
      proven = true;
    } : undefined,
    async enroll(qrText, input, eligible) {
      if (push && !proven) throw Error("Missing destination");
      const signature = await sign(input, eligible);
      if (!eligible()) throw new Error("Expired");
      const result = await post<Pick<Phone, "deviceId" | "keyId">>("enroll", { confirmed: true, qrText, deviceId, keyId, signature }, ["deviceId", "keyId"]);
      check();
      if (!eligible() || result.deviceId !== deviceId || result.keyId !== keyId) throw new Error("Enrollment rejected");
      enrolled = true;
      accept();
    },
    dispose(failed) {
      controller.abort();
      if (!enrolled) retire(failed);
    },
  };
}
