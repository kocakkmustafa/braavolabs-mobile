import type { Alert, AlertButton } from "react-native";

type Raise = typeof Alert.alert;
type Waiting = { alert: Parameters<Raise>; owner: string | null };
type Phone = {
  android: boolean;
  app: { currentState?: string | null; addEventListener: (type: "change", listener: (state: string) => void) => unknown };
  /** Who is signed in, and a call after each time that may have changed. */
  owner: () => string | null;
  onOwner: (listener: () => void) => unknown;
};

/**
 * One alert at a time: the next is raised only after the person closed the one on screen.
 * Android has a single alert window, so a second alert takes the first away unread; and neither phone shows an alert
 * that is raised while the app is away. Waiting alerts belong to the app, not to a screen: leaving the screen keeps them.
 * They stand in memory only (they may carry a person's words) and end with the app's process.
 */
export function alertsInTurn(raise: Raise, { android, app, owner, onOwner }: Phone): Raise {
  const waiting: Waiting[] = [];
  let open: Waiting | null = null;
  let turn = 0; // an answer from an earlier raising of the same alert says nothing any more
  const away = () => app.currentState === "background" || app.currentState === "inactive";

  const next = () => {
    for (let at = 0; !open && !away() && at < waiting.length;) {
      const item = waiting[at]!;
      const [, , buttons, options] = item.alert;
      const now = owner();
      // The sign-in ended by itself: a notice waits until its person is back, not for whoever holds the phone.
      if (item.owner && !now && !buttons?.length) { at++; continue; }
      waiting.splice(at, 1);
      if (!item.owner || item.owner === now) show(item);
      else options?.onDismiss?.(); // somebody else's, or a question of a sign-in that is over
    }
  };
  const show = (item: Waiting) => {
    const mine = ++turn;
    open = item;
    const [title, message, buttons, options] = item.alert;
    const close = <T>(then?: () => T) => {
      if (mine !== turn || !open) return;
      open = null;
      // First what the button does, so that a question it asks keeps its place behind those already waiting.
      try { return then?.(); } finally { next(); }
    };
    // A button without a text gets the system's own "OK", as an alert without buttons does.
    const closing = (buttons?.length ? buttons : [{} as AlertButton]).map(button => ({
      ...button, onPress: (value?: string) => close(() => (button.onPress as ((value?: string) => void) | undefined)?.(value)),
    }));
    try {
      // While the app is away the system took the window down, not the person.
      raise(title, message, closing, { ...options, onDismiss: () => { if (!away()) close(options?.onDismiss); } });
    } catch (error) {
      open = null;
      throw error;
    }
  };

  app.addEventListener("change", state => {
    if (state !== "active") return;
    // Android may have ended the window meanwhile, or dropped it in the moment the app went away, and says neither.
    // Raised again it takes its own place there; on the iPhone the open one stands and a second would lie over it.
    if (android && open) {
      waiting.unshift(open);
      open = null;
    }
    next();
  });
  onOwner(next);

  return (...alert) => {
    waiting.push({ alert, owner: owner() });
    next();
  };
}
