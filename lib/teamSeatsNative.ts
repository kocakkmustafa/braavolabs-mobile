import { requireOptionalNativeModule } from "expo";

/** EK4-04: the StoreKit calls of modules/team-seats. An app binary without the module answers like an old iOS. */
export interface SeatOffer {
  productId: string;
  period: "monthly" | "yearly";
  /** Price of one seat from this seat number on, as the store writes it. */
  tiers: { from: number; price: string }[];
  /** totals[n - 1] is the store's price for n seats per period. */
  totals: string[];
}
export interface StoreChain { transactionId: string; productId: string; active: boolean }
export type StoreSale =
  | { outcome: "purchased"; transactionId: string; productId: string }
  | { outcome: "pending" | "cancelled" | "refused" | "unknown" };

interface NativeTeamSeats {
  supported: boolean;
  offers(productIds: string[]): Promise<unknown>;
  chains(): Promise<unknown>;
  purchase(productId: string, seats: number): Promise<unknown>;
  finish(transactionId: string): Promise<void>;
}

const READ_TIMEOUT_MS = 20_000;
const native = () => requireOptionalNativeModule<NativeTeamSeats>("TeamSeats");
const row = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
const filled = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

async function bounded<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([read, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("The store did not answer")), READ_TIMEOUT_MS);
    })]);
  } finally { clearTimeout(timer); }
}

export function seatStoreSupported(): boolean {
  return native()?.supported === true;
}

export async function readSeatOffers(productIds: readonly string[]): Promise<SeatOffer[]> {
  const module = native();
  if (!module) return [];
  const rows = await bounded(module.offers([...productIds]));
  if (!Array.isArray(rows)) throw new Error("Unreadable store offers");
  return rows.map(row).filter((o): o is Record<string, unknown> & SeatOffer =>
    productIds.includes(o.productId as string) && (o.period === "monthly" || o.period === "yearly") &&
    Array.isArray(o.totals) && o.totals.length > 0 && o.totals.every(filled) &&
    Array.isArray(o.tiers) && o.tiers.length > 0 && o.tiers.every(t => Number.isSafeInteger(row(t).from) && filled(row(t).price)));
}

export async function readStoreChains(): Promise<StoreChain[]> {
  const module = native();
  if (!module) throw new Error("No store");
  const rows = await bounded(module.chains());
  // One unreadable row could be the subscription that matters.
  if (!Array.isArray(rows) || !rows.every(r => filled(row(r).transactionId) && filled(row(r).productId) && typeof row(r).active === "boolean")) {
    throw new Error("Unreadable store history");
  }
  return rows as StoreChain[];
}

export async function buySeats(productId: string, seats: number): Promise<StoreSale> {
  const module = native();
  if (!module) return { outcome: "refused" };
  // From here on money may move: an error or an answer we cannot read is "unknown", never "nothing happened".
  try {
    const sale = row(await module.purchase(productId, seats));
    if (sale.outcome === "purchased" && filled(sale.transactionId) && filled(sale.productId)) return sale as StoreSale;
    if (sale.outcome === "pending" || sale.outcome === "cancelled" || sale.outcome === "refused") return { outcome: sale.outcome };
  } catch { /* below */ }
  return { outcome: "unknown" };
}

/** Never throws: an unfinished purchase is only offered to us again and finished by the next restore. */
export async function finishSeatSale(transactionId: string): Promise<void> {
  try { await native()?.finish(transactionId); } catch { console.warn("[iap] seat_transaction_acknowledgement_failed"); }
}
