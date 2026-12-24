// ONY-15: the exact agreement statement of a sealed relay session (platform
// docs/relay-sealed-envelope.md, "Keys"), after the word and this phone's key id:
// agreement key, session, epoch. Every other signed input starts with "[", so
// this one can never be read as a decision, a Stop or a pairing step.
// PhoneKey.swift and RelayInput.java carry this exact pattern (tested).
export const relayTail = /^[A-Za-z0-9_-]{43}\nsess_[A-Za-z0-9_-]{1,64}\n[1-9][0-9]{0,9}$/;

/** This phone's key id on a sealed session. */
export const relayKid = (deviceId: string, keyId: string) => `device.${deviceId}.${keyId}`;

export function isRelayInput(input: string, deviceId: string, keyId: string) {
  const prefix = `braavo.relay.agreement.v1\n${relayKid(deviceId, keyId)}\n`;
  return input.length <= 1152 && input.startsWith(prefix) && relayTail.test(input.slice(prefix.length));
}
