/** In memory only. Replace at every login boundary, keep on token refresh. */
export function createTabDecisions() {
  const listeners = new Set<(id: string) => void>();
  const settled = new Set<string>();
  const expired = new Set<string>();
  return {
    expired,
    inFlight: new Set<string>(),
    settled,
    commit(id: string, serverExpired = false) {
      if (serverExpired) expired.add(id);
      settled.add(id);
      for (const listener of listeners) listener(id);
    },
    subscribe(listener: (id: string) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
