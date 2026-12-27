import type { Alert, AlertButton, AlertOptions } from "react-native";

type Raise = typeof Alert.alert;
type Waiting = { title: string; message?: string; buttons?: AlertButton[]; options?: AlertOptions; owner: string | null };
type App = { currentState?: string | null; addEventListener: (type: "change", listener: (state: string) => void) => unknown };

/** Going to the background this soon after raising an alert, Android may have dropped it without telling us. */
const RAISED_JUST_NOW_MS = 1000;

/**
 * One alert at a time: the next is raised only after the person closed the one on screen.
 * Android has a single alert window, so a second alert takes the first away unread, and one raised in the
 * background never appears. Waiting alerts belong to the app, not to a screen: leaving the screen keeps them.
 * They stand in memory only (they may carry a person's words) and end with the app's process.
 */
export function alertsInTurn(raise: Raise, { android, app, owner }: { android: boolean; app: App; owner: () => string | null }): Raise {
  const waiting: Waiting[] = [];
  let open: Waiting | null = null;
  let raisedAt = 0;
  let turn = 0; // an answer from an earlier raising of the same alert says nothing any more
  let again = false; // the open alert went away, or never came, without the person
  const away = () => android && app.currentState === "background";

  const next = () => {
    while (!open && !away() && waiting.length) {
      const item = waiting.shift()!;
      const now = owner();
      // Another person signed in meanwhile: these words are not theirs.
      if (now && item.owner && now !== item.owner) item.options?.onDismiss?.();
      else show(item);
    }
  };
  const show = (item: Waiting) => {
    const mine = ++turn;
    open = item;
    again = false;
    raisedAt = Date.now();
    const close = <T>(then?: () => T) => {
      if (mine !== turn || !open) return;
      open = null;
      // First what the button does, so that a question it asks keeps its place behind those already waiting.
      try { return then?.(); } finally { next(); }
    };
    // A button without a text gets the system's own "OK", as an alert without buttons does.
    const buttons = (item.buttons?.length ? item.buttons : [{} as AlertButton]).map(button => ({
      ...button, onPress: (value?: string) => close(() => (button.onPress as ((value?: string) => void) | undefined)?.(value)),
    }));
    try {
      raise(item.title, item.message, buttons, { ...item.options, onDismiss: () => {
        // The system took the window down with the activity: nobody has read it to the end.
        if (away()) again = again || mine === turn;
        else close(item.options?.onDismiss);
      } });
    } catch (error) {
      open = null;
      throw error;
    }
  };

  if (android) app.addEventListener("change", state => {
    if (state === "background") again = again || (open !== null && Date.now() - raisedAt < RAISED_JUST_NOW_MS);
    if (state !== "active") return;
    if (open && again) {
      waiting.unshift(open);
      open = null;
    }
    next();
  });

  return (title, message, buttons, options) => {
    waiting.push({ title, message, buttons, options, owner: owner() });
    next();
  };
}
