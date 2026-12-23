import { create } from "zustand";
import { base64Decode } from "./companion";

export const ACCOUNT_CLOSED = "ACCOUNT_CLOSED";

/**
 * Support closed the account because the person is under 18. `pass` comes with the refused sign-in and opens two
 * things only: export the own data and delete the account. Without a pass (an open session was ended) the person is
 * asked to sign in again. Memory only: never persisted, never a session.
 */
export const useClosedAccount = create<{ open: boolean; pass: string | null }>(() => ({ open: false, pass: null }));

/** Several requests of an ended session can report this at once; none of them may take away a pass. */
export function showClosedAccount(pass: string | null): void {
  useClosedAccount.setState(state => ({ open: true, pass: pass ?? state.pass }));
}

export function dismissClosedAccount(): void {
  useClosedAccount.setState({ open: false, pass: null });
}

/** Whose pass this is, so that an export of anybody else is refused. The API verifies the signature. */
export function closedAccountOwner(pass: string) {
  try {
    const claims: unknown = JSON.parse(base64Decode(pass.split(".")[1] ?? ""));
    if (claims && typeof claims === "object" && "userId" in claims && "tenantId" in claims &&
      typeof claims.userId === "string" && typeof claims.tenantId === "string") {
      return { generation: -1, token: pass, userId: claims.userId, tenantId: claims.tenantId };
    }
  } catch { /* Unreadable: nothing is exported. */ }
  return { generation: -1, token: null, userId: null, tenantId: null };
}
