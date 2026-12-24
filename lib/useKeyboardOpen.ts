import { useEffect, useState } from "react";
import { Keyboard } from "react-native";

/** True while the keyboard is open. */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const subscriptions = [Keyboard.addListener("keyboardDidShow", () => setOpen(true)), Keyboard.addListener("keyboardDidHide", () => setOpen(false))];
    return () => subscriptions.forEach(s => s.remove());
  }, []);
  return open;
}
