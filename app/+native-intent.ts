import { pairingIntake } from "../lib/pairingIntake";

// Never put a one-time pairing challenge into navigation state. Cold starts
// have no authenticated pairing visit and must not queue it for a later user.
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  if (!/^(?:braavolabs:)?\/*pair(?:[/?#:@]|$)/i.test(path)) return path;
  if (initial) return "/";
  void pairingIntake.receive(path).catch(() => {});
  return null;
}
