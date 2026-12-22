import { useMemo, useRef, type ComponentRef } from "react";
import { Keyboard, Platform, TextInput, type LayoutChangeEvent, type ScrollView } from "react-native";

/**
 * Android: keeps one whole section of a scroll view (a field with its Save button) above the open keyboard. The scroll view
 * sits in a KeyboardAvoidingView and gets shorter; Android then shows the field itself, but not the button below it. While a
 * field of the section has the focus, its lower edge is scrolled to the lower edge of the scroll view. Does nothing on iOS.
 */
export function useRevealAboveKeyboard() {
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const handlers = useMemo(() => {
    let height = 0, bottom = 0;
    // The section's own field. Compared with the field focused now: one removed while focused may never send a blur.
    let field: ReturnType<typeof TextInput.State.currentlyFocusedInput>;
    const reveal = () => {
      if (Platform.OS !== "android" || !field || field !== TextInput.State.currentlyFocusedInput() || height === 0 || bottom <= height) return;
      scrollRef.current?.scrollTo({ y: bottom - height, animated: true });
    };
    return {
      onScrollLayout: (e: LayoutChangeEvent) => {
        const next = e.nativeEvent.layout.height;
        const shorter = next < height;
        height = next;
        if (shorter) reveal();
      },
      /** For the View around the section, a direct child of the scroll content. Focus events bubble up from the field. */
      section: {
        onLayout: (e: LayoutChangeEvent) => { bottom = e.nativeEvent.layout.y + e.nativeEvent.layout.height; },
        onFocus: () => { field = TextInput.State.currentlyFocusedInput(); if (Keyboard.isVisible()) reveal(); },
        onBlur: () => { field = undefined; },
      },
    };
  }, []);
  return { scrollRef, ...handlers };
}
