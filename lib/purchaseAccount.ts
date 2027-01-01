/**
 * Whose a store purchase is, carried by the purchase itself. The store knows only its own account; the notes of
 * lib/openPurchases.ts know what was begun on this phone. This token goes with the purchase to every phone and to the
 * server: a UUID made from the workspace and the person, which says neither to anybody who does not know both.
 *
 * The server can make the same: SHA-256 of "braavo.purchase-account.v1\n<tenantId>\n<userId>", the first 16 bytes as a
 * version 8 UUID in lower case. The stores call it appAccountToken (Apple) and obfuscatedAccountId (Google).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import type { PurchaseOwner } from "./openPurchases";
import { encodeText } from "./sealedCompanion";

/** Build flag, OFF unless exactly "1". Off: no purchase carries a token and none is read. */
export const purchaseAccountToken = (): boolean => process.env.EXPO_PUBLIC_PURCHASE_ACCOUNT_TOKEN === "1";

export function accountTokenOf(owner: PurchaseOwner): string {
  const bytes = sha256(encodeText(`braavo.purchase-account.v1\n${owner.tenantId}\n${owner.userId}`)).slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return [...bytes].map((b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0")).join("");
}

/** What the purchase says of `owner`. Null: it says nothing, like every purchase made without a token. */
export function carriedOwner(purchase: object, owner: PurchaseOwner | undefined): "own" | "other" | null {
  if (!purchaseAccountToken() || !owner) return null;
  const { appAccountToken, obfuscatedAccountIdAndroid } = purchase as { appAccountToken?: unknown; obfuscatedAccountIdAndroid?: unknown };
  const token = appAccountToken || obfuscatedAccountIdAndroid;
  if (typeof token !== "string" || !token) return null;
  // Apple gives a UUID back in capitals.
  return token.toLowerCase() === accountTokenOf(owner) ? "own" : "other";
}
