import { useEffect, useMemo, useRef, type ComponentRef } from "react";
import { Keyboard, Platform, TextInput, type LayoutChangeEvent, type ScrollView } from "react-native";

/**
 * Android scrolls to the focused field by itself when the scroll view gets shorter (ScrollView.onSizeChanged) or a field takes
 * the focus: 250 ms, one position per frame, and the last writer wins. JS hears of the new height first, and Fabric runs view
 * commands before it mounts that height, so a scrollTo sent at once starts before Android's own scroll and is overwritten by it.
 * This wait puts ours last.
 */
export const AFTER_OWN_SCROLL_MS = 300;
/** Room above the field for its own box and a bit of its label. */
const GAP = 24;

/**
 * Android: keeps one whole section of a scroll view (fields with their button) above the open keyboard. The scroll view
 * sits in a KeyboardAvoidingView and gets shorter; Android then shows the field itself, but not the button below it. While a
 * field of the section has the focus, its lower edge is scrolled to the lower edge of the scroll view, but never so far that
 * the field leaves the upper edge. Does nothing on iOS.
 */
export function useRevealAboveKeyboard() {
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const { cancel, ...handlers } = useMemo(() => {
    let height = 0, bottom = 0;
    // The section's own field. Compared with the field focused now: one removed while focused may never send a blur.
    let field: ReturnType<typeof TextInput.State.currentlyFocusedInput> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => { clearTimeout(timer); timer = undefined; };
    const reveal = () => {
      timer = undefined;
      const scroll = scrollRef.current, content = scroll?.getInnerViewRef();
      if (!content || !field || field !== TextInput.State.currentlyFocusedInput() || height === 0 || bottom <= height) return;
      field.measureLayout(content, (_x, top) => scroll?.scrollTo({ y: Math.max(0, Math.min(bottom - height, top - GAP)), animated: true }));
    };
    const revealLater = () => {
      cancel();
      if (Platform.OS === "android" && field) timer = setTimeout(reveal, AFTER_OWN_SCROLL_MS);
    };
    return {
      cancel,
      /** Whoever scrolls by hand is not moved. */
      onScrollBeginDrag: () => cancel(),
      onScrollLayout: (e: LayoutChangeEvent) => {
        const next = e.nativeEvent.layout.height;
        const before = height;
        height = next;
        if (next < before) revealLater();
        else if (next > before && timer !== undefined) {
          // A keyboard may also get a little shorter (its suggestion strip goes) without closing.
          if (Keyboard.isVisible()) revealLater(); else cancel();
        }
      },
      /** For the View around the section, a direct child of the scroll content. Focus events bubble up from the field. */
      section: {
        onLayout: (e: LayoutChangeEvent) => {
          const before = bottom;
          bottom = e.nativeEvent.layout.y + e.nativeEvent.layout.height;
          if (bottom > before && Keyboard.isVisible()) revealLater(); // A message in the section pushed its end down.
        },
        onFocus: () => { field = TextInput.State.currentlyFocusedInput(); if (Keyboard.isVisible()) revealLater(); },
        onBlur: () => { field = undefined; cancel(); },
      },
    };
  }, []);
  useEffect(() => cancel, [cancel]);
  return { scrollRef, ...handlers };
}
