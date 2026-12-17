import approved from "../assets/brand/approved-motion.json";
import type { ChatMessage } from "./chat";
import type { SessionEvent } from "./companion";

export const COMPANY_MASCOT = false;

export type BrandMotionState = "idle" | "thinking" | "success" | "attention" | "error";

/** Visual state only: no requests, controls or invented progress. */
export function runMotion(
  status?: string | null,
  pendingApproval = false,
  hasError = false,
): BrandMotionState {
  if (hasError || status === "FAILED") return "error";
  const states = approved.runStates as Record<string, BrandMotionState>;
  if (status === "COMPLETED" || status === "CANCELLED" || status === "ROLLED_BACK") {
    return states[status];
  }
  if (pendingApproval && status === "RUNNING") {
    return "attention";
  }
  return status && Object.prototype.hasOwnProperty.call(states, status) ? states[status] : "idle";
}

/** Relay requests are history, not an authoritative current approval queue. */
export function companionMotionStatus(events: readonly SessionEvent[], initialStatus?: string): string | undefined {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (event.type === "status") return event.state;
  }
  return initialStatus;
}

export function companionMotion(status: string | null | undefined, ended: boolean): BrandMotionState {
  if (ended || status === "ended") return "idle";
  return status === "running" ? "thinking" : "idle";
}

/** The caller supplies only a result observed during this mounted chat. */
export function chatMotion(
  busy: boolean,
  result: Pick<ChatMessage, "role" | "text"> | null,
): BrandMotionState {
  if (busy) return "thinking";
  if (!result || result.role === "user") return "idle";
  return result.role === "assistant" && result.text.trim() ? "success" : "error";
}

export function motionSequence(state: BrandMotionState) {
  return approved.states[state];
}

export function motionFrame(state: BrandMotionState, elapsedMs: number, animate: boolean): number {
  const { frames, delays } = motionSequence(state);
  if (!animate) return frames[frames.length - 1];
  let elapsed = 0;
  for (let index = 0; index < delays.length; index++) {
    elapsed += delays[index];
    if (elapsedMs < elapsed) return frames[index];
  }
  return frames[frames.length - 1];
}

export function shouldAnimateMotion(reduced: boolean, appState: string | null | undefined, focused: boolean): boolean {
  return !reduced && appState === "active" && focused;
}

/** One finite sequence, one outstanding timeout; cleanup is idempotent. */
export function startBrandMotion(state: BrandMotionState, animate: boolean, render: (frame: number) => void) {
  const { frames, delays } = motionSequence(state);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  render(animate ? frames[0] : frames[frames.length - 1]);
  const schedule = (index: number) => {
    if (stopped || index >= delays.length) return;
    timer = setTimeout(() => {
      if (stopped) return;
      render(frames[index + 1]);
      schedule(index + 1);
    }, delays[index]);
  };
  if (animate) schedule(0);
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
  };
}

/**
 * Remember actual state transitions across visibility/preference changes.
 * Interrupted or hidden gestures are consumed, so returning cannot celebrate
 * the same result twice. A genuinely new state can play its own gesture.
 */
export function createBrandMotionPlayer(render: (state: BrandMotionState, frame: number) => void) {
  let currentState: BrandMotionState | undefined;
  let stopPlayback = () => {};
  return {
    update(state: BrandMotionState, animate: boolean) {
      const changed = currentState !== state;
      currentState = state;
      stopPlayback();
      stopPlayback = startBrandMotion(state, changed && animate, (frame) => render(state, frame));
    },
    stop() {
      stopPlayback();
    },
  };
}
