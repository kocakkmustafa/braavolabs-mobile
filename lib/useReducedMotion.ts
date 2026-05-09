import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * Tracks the OS-level "Reduce Motion" preference (iOS Settings →
 * Accessibility → Motion; Android: Developer Options → Animator
 * duration scale at 0). Components that loop visual animations should
 * skip them when this returns `true` — required for both App Store
 * Guideline 4.1.5 and Material Design accessibility guidelines.
 *
 * Subscribes to changes so the value updates live if the user toggles
 * the setting while the app is open.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => {
      if (mounted) setReduced(v);
    });
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (v) => setReduced(v),
    );
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  return reduced;
}
