import { useSyncExternalStore } from "react";
import { createApprovalPhone } from "../lib/approvalPhone";
import { pairingPush } from "../lib/notifications";
import { destinationProofEnabled } from "../lib/pushChallenge";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";

export const approvalPhone = createApprovalPhone(getAuthSessionSnapshot, fn => useAppStore.subscribe(fn),
  destinationProofEnabled() ? pairingPush : undefined);

export function useApprovalPhone() {
  useSyncExternalStore(approvalPhone.subscribe, approvalPhone.failure, () => undefined);
  useSyncExternalStore(approvalPhone.subscribe, () => approvalPhone.read()?.enrolled() ?? false, () => false);
  return useSyncExternalStore(approvalPhone.subscribe, approvalPhone.read, () => null);
}
