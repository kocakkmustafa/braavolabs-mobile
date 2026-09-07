import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { createBrandMotionPlayer, motionFrame, shouldAnimateMotion, type BrandMotionState } from "./brandMotion";
import { useReducedMotion } from "./useReducedMotion";

/** Local visual lifecycle only; never changes polling or request lifetimes. */
export function useBrandMotion(state: BrandMotionState) {
  const reduced = useReducedMotion();
  const [appState, setAppState] = useState(AppState.currentState);
  const [focused, setFocused] = useState(false);
  const [pose, setPose] = useState(() => ({ state, frame: motionFrame(state, 0, false) }));
  const player = useRef<ReturnType<typeof createBrandMotionPlayer> | null>(null);
  if (player.current === null) {
    player.current = createBrandMotionPlayer((nextState, frame) => setPose({ state: nextState, frame }));
  }

  useEffect(() => {
    const subscription = AppState.addEventListener("change", setAppState);
    return () => subscription.remove();
  }, []);

  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));

  const animate = shouldAnimateMotion(reduced, appState, focused);
  useEffect(() => {
    player.current!.update(state, animate);
    return () => player.current!.stop();
  }, [state, animate]);

  return {
    animate,
    frame: !animate || pose.state !== state ? motionFrame(state, 0, animate) : pose.frame,
  };
}
