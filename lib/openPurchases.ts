/**
 * The purchases somebody began here and whose end this app has not seen: the payment may come later, or the app was
 * closed after paying. Only who began it (workspace and person), the product and the time are kept, nothing of the
 * payment. At the next start the same person's purchase is taken up without Restore (lib/iap.ts takeUpOpenPurchase);
 * nobody else's.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

export interface PurchaseOwner { tenantId: string; userId: string }

const KEY = "braavolabs.open-purchases.v1";
/** Longer than either store waits for a payment. */
const KEPT_MS = 30 * 86_400_000;
type Open = Record<string, { productId: string; at: number }>;
const nameOf = (owner: PurchaseOwner) => `${owner.tenantId}:${owner.userId}`;

async function read(): Promise<Open> {
  let saved: unknown;
  try { saved = JSON.parse(await AsyncStorage.getItem(KEY) ?? "{}"); } catch { return {}; }
  if (!saved || typeof saved !== "object") return {};
  return Object.fromEntries(Object.entries(saved as Open).filter(([, open]) =>
    typeof open?.productId === "string" && typeof open.at === "number" && open.at > Date.now() - KEPT_MS));
}

// One after the other: two writes at once would lose one of them.
let last: Promise<unknown> = Promise.resolve();
function change<T>(edit: (open: Open) => T): Promise<T> {
  const next = last.then(async () => {
    const open = await read();
    const result = edit(open);
    await AsyncStorage.setItem(KEY, JSON.stringify(open));
    return result;
  });
  last = next.catch(() => undefined);
  return next;
}

export async function openPurchaseOf(owner: PurchaseOwner): Promise<string | null> {
  return (await read())[nameOf(owner)]?.productId ?? null;
}

/** False = one was open already, so closing the sheet now must not forget that one. */
export const rememberPurchase = (owner: PurchaseOwner, productId: string): Promise<boolean> => change(open => {
  const isNew = !open[nameOf(owner)];
  open[nameOf(owner)] = { productId, at: Date.now() };
  return isNew;
});

export const forgetPurchase = (owner: PurchaseOwner): Promise<void> => change(open => { delete open[nameOf(owner)]; });
