import type { RunDetail } from "./api";

// Internal consumer only. No production issuer, transport, push handler or UI.
// A future authenticated server reader must bind the full route to the same
// live MOB-04 report and independently verify the recipient. Neither a run
// detail, a paired phone nor matching JSON authenticates a route or event.
type Route = {
  tenantId: string;
  userId: string;
  deviceId: string;
  keyId: string;
  assignmentId: string;
  computerId: string;
  connectionId: string;
  runId: string;
  stepId: string;
  startedAt: string;
  sessionId: string;
  revision: number;
};
export type State = "sleep" | "disconnected" | "running";

// Closed until there is a trusted transport. Never call methods on input.
// Issue each snapshot once, with its original monotonic request start and
// server sequence cursor. A disconnect ends that assignment permanently.
export function takeAssignment(_input: unknown): {
  run: RunDetail;
  requestStart: number;
  lease: Route & { sequence: number };
} | null {
  return null;
}

export function readReport(_input: unknown): (Route & { sequence: number; state: State }) | null {
  return null;
}
