import { useSyncExternalStore } from "react";
import { createApprovalPhone } from "../lib/approvalPhone";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";

export const approvalPhone = createApprovalPhone(getAuthSessionSnapshot, fn => useAppStore.subscribe(fn));

export function useApprovalPhone() {
  return useSyncExternalStore(approvalPhone.subscribe, approvalPhone.read, () => null);
}
