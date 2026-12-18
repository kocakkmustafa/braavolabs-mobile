import { useSyncExternalStore } from "react";
import { createApprovalPhone } from "../lib/approvalPhone";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";

// Enable only with the protected single-registration sender.
const DESTINATION_PROOF = false;
export const approvalPhone = createApprovalPhone(getAuthSessionSnapshot, fn => useAppStore.subscribe(fn),
  DESTINATION_PROOF ? (require("../lib/notifications") as typeof import("../lib/notifications")).pairingPush : undefined);

export function useApprovalPhone() {
  useSyncExternalStore(approvalPhone.subscribe, approvalPhone.failure, () => undefined);
  useSyncExternalStore(approvalPhone.subscribe, () => approvalPhone.read()?.enrolled() ?? false, () => false);
  return useSyncExternalStore(approvalPhone.subscribe, approvalPhone.read, () => null);
}
