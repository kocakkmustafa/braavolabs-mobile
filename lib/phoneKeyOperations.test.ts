// All operations of the enrolled phone key side by side, through the real session and the real key wiring:
// each text is signed by its own native operation under its own title, and by no other one.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApprovalPhone } from "./approvalPhone";
import { openPhoneKey, type PhoneBridge } from "./phoneKey";
import { enrollmentInput, WATCH_VALID_SEC } from "./watchEnrollment";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));
const send = vi.fn<typeof fetch>();
beforeEach(() => { send.mockReset(); vi.stubGlobal("fetch", send); });
afterEach(() => vi.unstubAllGlobals());

const signature = "A".repeat(86), digest = "a".repeat(64), publicKey = "04" + "ab".repeat(64);
const ticket = "c".repeat(32), uuid = "403e6e5c-9ad6-46e2-b643-6f244f89bb32";
const binding = ["phone:" + ticket, "key:" + ticket];
const statement = (kind: string, ...rest: unknown[]) => JSON.stringify(["braavo." + kind, 1, "ES256", "tenant", "user", ...binding, ...rest]);

it("signs each text only through its own native operation and under its own title", async () => {
  const owner = { token: "test-only", generation: 1, tenantId: "tenant", userId: "user" };
  const phone = createApprovalPhone(() => ({ ...owner }), () => () => {});
  send.mockResolvedValueOnce(Response.json({ handle: digest }, { status: 201 }));
  expect(await phone.start("synthetic", new AbortController().signal)).toBe(true);
  const session = phone.read()!;
  const native = vi.fn();
  const operation = (name: string) => (_id: string, input: string, title: string, _cancel: string, done: (value: unknown) => void) => { native(name, input, title); done(signature); };
  const key = await openPhoneKey({
    open: (_id, _tenant, _user, done) => done(publicKey), close: () => {}, sign: operation("sign"), signArtifact: operation("signArtifact"), signArtifactWords: operation("signArtifactWords"),
    signOrdered: operation("signOrdered"), signStop: operation("signStop"), signWatch: operation("signWatch"), signRelay: operation("signRelay"),
    signInstallation: operation("signInstallation"),
  } satisfies Required<PhoneBridge>, session, ticket, new AbortController().signal, { proof: "proof", enroll: "enroll", cancel: "cancel", stop: "stop",
    watch: "watch", relay: "relay", approve: "approve", reject: "reject", approveDraft: "draft yes", rejectDraft: "draft no", rejectDraftWords: "draft no, with words" }, async () => {});
  await key.signES256(JSON.stringify(["braavo.device-possession", 1, "ES256", digest, digest, ...binding, digest]), session.signal);
  const port = phone.pairing(session, key)!;
  send.mockResolvedValueOnce(Response.json({ deviceId: binding[0], keyId: binding[1] }));
  await port.enroll!("qr", JSON.stringify(["braavo.device-pairing", 1, "ES256", "tenant", "user", digest, ...binding, true]), () => true);
  native.mockClear();
  expect(session.signsArtifactWords!()).toBe(true);

  const soon = Date.now() + 60_000;
  const decided = (run: string, approval: string, action: string, nonce = ticket) => statement("signed-approval", "origin", run, approval, action, "v1:" + digest, nonce, soon, "APPROVED");
  const operations = {
    signRelay: [`braavo.relay.agreement.v1\ndevice.${binding.join(".")}\n${"A".repeat(43)}\nsess_1\n1`, "relay", key.confirmRelay!, session.confirmRelay!],
    sign: [decided("pex_" + uuid, "p16_" + uuid, uuid), "approve", key.confirmDecision!, session.confirmDecision!],
    signArtifact: [decided("run", uuid, uuid), "draft yes", key.confirmArtifact!, session.confirmArtifact!],
    signArtifactWords: [decided("run", uuid, uuid).replace(",1,", ",2,").replace('"APPROVED"]', `"REJECTED","${digest}"]`), "draft no, with words",
      key.confirmArtifactWords!, session.confirmArtifactWords!],
    signOrdered: [decided("run", "ordered-review:" + uuid, "step:0:0"), "approve", key.confirmOrdered!, session.confirmOrdered!],
    signStop: [statement("signed-stop", "origin", "run", "relay", ticket, soon), "stop", key.confirmStop!, session.confirmStop!],
    signWatch: [enrollmentInput({ tenantId: "tenant", userId: "user", phoneDeviceId: binding[0]!, phoneKeyId: binding[1]!, watchDeviceId: "watch:" + ticket,
      watchKeyId: "wkey:" + ticket, publicKey, validForSec: WATCH_VALID_SEC, expiresAtMs: soon }), "watch", key.confirmWatch!, session.confirmWatch!],
    signInstallation: [statement("phone-installation", uuid.replace("-46e2-", "-86e2-"), uuid, publicKey, Date.now()), "vouch",
      (input: string, signal: AbortSignal) => key.confirmInstallation!(input, "vouch", signal), (input: string, signal: AbortSignal) => session.confirmInstallation!(input, "vouch", signal)],
  } as const;
  for (const [own, [input, title, , throughSession]] of Object.entries(operations)) {
    for (const [name, [, , confirm]] of Object.entries(operations)) {
      if (name !== own) await expect(confirm(input, session.signal), `${name} given the text of ${own}`).rejects.toThrow();
    }
    expect(native, own).not.toHaveBeenCalled();
    expect(await throughSession(input, session.signal), own).toBe(signature);
    expect(native).toHaveBeenCalledExactlyOnceWith(own, input, title);
    native.mockClear();
  }
  // The end of the session retires every one of them.
  phone.end();
  expect(session.signsArtifactWords!()).toBe(false);
  for (const [own, [input, , , throughSession]] of Object.entries(operations)) await expect(throughSession(input, new AbortController().signal), own).rejects.toThrow();
  expect(native).not.toHaveBeenCalled();
});
