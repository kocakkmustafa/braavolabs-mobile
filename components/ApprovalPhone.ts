import { useSyncExternalStore } from "react";
import { createApprovalPhone } from "../lib/approvalPhone";
import { getAuthSessionSnapshot, useAppStore } from "../lib/store";

export const approvalPhone = createApprovalPhone(getAuthSessionSnapshot, fn => useAppStore.subscribe(fn));

export function useApprovalPhone() {
  useSyncExternalStore(approvalPhone.subscribe, () => approvalPhone.read()?.enrolled() ?? false, () => false);
  return useSyncExternalStore(approvalPhone.subscribe, approvalPhone.read, () => null);
}
