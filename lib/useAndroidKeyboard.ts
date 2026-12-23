import { useEffect, useState } from "react";
import { Keyboard, Platform } from "react-native";

/** True while the keyboard is open on Android. Always false on iOS, without a listener. */
export function useAndroidKeyboard(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscriptions = [Keyboard.addListener("keyboardDidShow", () => setOpen(true)), Keyboard.addListener("keyboardDidHide", () => setOpen(false))];
    return () => subscriptions.forEach(s => s.remove());
  }, []);
  return open;
}
