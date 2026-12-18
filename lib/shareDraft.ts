export const SHARE_DRAFT = false;

export type DraftPort = {
  arm(reply: (token: string) => void): void;
  cancel(token: string): void;
  take(token: string, reply: (text: string) => void): void;
};
export type ReceiveState = "idle" | "waiting" | "ready" | "failed";

export function receiveDraft(port: DraftPort, current: () => boolean, apply: (text: string) => void,
  show: (state: ReceiveState) => void) {
  let rev = 0;
  let token = "";
  let busy = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let opened = 0;
  function clear(next: ReceiveState = "idle") {
    rev++;
    clearTimeout(timer);
    const previous = token;
    token = "";
    busy = false;
    if (previous) port.cancel(previous);
    show(next);
  }
  function valid(ticket: number) {
    if (rev !== ticket) return false;
    const age = Date.now() - opened;
    if (current() && age >= 0 && age < 120_000) return true;
    clear("failed");
    return false;
  }
  function arm() {
    if (busy || token || !current()) return;
    const ticket = ++rev;
    opened = Date.now();
    busy = true;
    show("waiting");
    timer = setTimeout(() => clear("failed"), 120_000);
    try {
      port.arm(value => {
        if (!valid(ticket)) { if (value) port.cancel(value); return; }
        if (!value) return clear("failed");
        token = value;
        busy = false;
        show("ready");
      });
    } catch { clear("failed"); }
  }
  function take() {
    if (busy || !token || !valid(rev)) return;
    busy = true;
    const ticket = rev;
    show("waiting");
    try {
      port.take(token, text => {
        if (!valid(ticket)) return;
        if (typeof text !== "string" || !text.trim() || text.length > 4000 || text.includes("\0")) return clear("failed");
        clear();
        apply(text);
      });
    } catch { clear("failed"); }
  }
  return { arm, take, cancel: () => clear() };
}
