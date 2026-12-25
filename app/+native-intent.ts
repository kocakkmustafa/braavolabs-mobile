import { pairingIntake } from "../lib/pairingIntake";

// Never put a one-time pairing challenge into navigation state. Cold starts
// have no authenticated pairing visit and must not queue it for a later user.
//
// The browser's answer to a GitHub sign-in is read by the auth session that waits for it (lib/oauth.ts), not by the
// router: it has no screen, and Android tells both. null: the app stays on the screen it is on. When the app was
// started by it, nobody waits any more and the app begins at its start.
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  if (/^(?:braavolabs:)?\/*oauth\/github\/callback(?:[/?#]|$)/i.test(path)) return initial ? "/" : null;
  if (!/^(?:braavolabs:)?\/*pair(?:[/?#:@]|$)/i.test(path)) return path;
  if (initial) return "/";
  void pairingIntake.receive(path).catch(() => {});
  return null;
}
