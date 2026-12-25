/**
 * OTO-02: the daily reminder about waiting approvals comes at a quiet hour of the person, so the server has to know the time
 * zone of this phone. Told at sign-in and when it changes. A server without the reminder does not name `timeZone`: nothing is sent.
 */
interface Prefs { timeZone?: string | null }
interface Deps {
  owner: () => { token: string | null; generation: number };
  read: (token: string) => Promise<Prefs>;
  write: (token: string, prefs: { timeZone: string }) => Promise<unknown>;
  zone: () => string | undefined;
}

export function createTimeZoneSync({ owner, read, write, zone }: Deps) {
  /** Sign-in and zone that the server already knows, or that it does not ask for. Memory only. */
  let done = "";
  let running = false;
  return async (): Promise<void> => {
    const { token, generation } = owner();
    let here: string | undefined;
    try { here = zone(); } catch { return; }
    const mark = `${generation}:${here}`;
    if (!token || !here || running || done === mark) return;
    running = true;
    try {
      const prefs = await read(token);
      if (owner().generation !== generation) return;
      if (prefs && "timeZone" in prefs && prefs.timeZone !== here) await write(owner().token ?? token, { timeZone: here });
      done = mark;
    } catch { /* Tried again when the app comes to the front. */ } finally { running = false; }
  };
}
