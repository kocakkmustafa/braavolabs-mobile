/**
 * The purchases somebody began here and whose end this app has not seen: the payment may come later, or the app was
 * closed after paying. Only who began it (workspace and person), the product and the time are kept, nothing of the
 * payment. At the next start, or when the app comes back, the same person's purchase is taken up without Restore
 * (lib/iap.ts takeUpOpenPurchase); nobody else's. The store knows only its own account, not who is signed in here: the
 * notes also tell whose a purchase is, so that it is never linked to another person's workspace.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

export interface PurchaseOwner { tenantId: string; userId: string }

const KEY = "braavolabs.open-purchases.v1";
/** Longer than either store waits for a payment. */
const KEPT_MS = 30 * 86_400_000;
/** An Ask to Buy request nobody answers ends after a day; the App Store tells the app nothing of it. */
const ASKED_MS = 86_400_000;
/** The clock of the store and the one of this phone. */
const CLOCK_MS = 10 * 60_000;
interface Note {
  productId: string;
  /** When it was begun; begun again while it is open, the first time counts. */
  at: number;
  /** The last sign of it, for KEPT_MS. */
  last?: number;
  /** The store said that somebody else has to allow it first. */
  askedAt?: number;
  /** Its owner has the plan. Kept, because it still tells whose the purchase is. */
  done?: true;
  /** The finished purchase before this one: closing a new sheet without buying brings it back. */
  before?: Note;
}
type Open = Record<string, Note>;
const nameOf = (owner: PurchaseOwner) => `${owner.tenantId}:${owner.userId}`;

async function read(): Promise<Open> {
  let saved: unknown;
  try { saved = JSON.parse(await AsyncStorage.getItem(KEY) ?? "{}"); } catch { return {}; }
  if (!saved || typeof saved !== "object") return {};
  return Object.fromEntries(Object.entries(saved as Open).filter(([, open]) =>
    typeof open?.productId === "string" && typeof open.at === "number" && (open.last ?? open.at) > Date.now() - KEPT_MS));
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
  const note = (await read())[nameOf(owner)];
  return note && !note.done ? note.productId : null;
}

/** Who still waits for a permission asked for on this phone: this person, somebody else, or nobody. */
export async function askedHere(owner: PurchaseOwner | undefined): Promise<"own" | "other" | null> {
  const asked = Object.entries(await read()).filter(([, note]) => !note.done && (note.askedAt ?? 0) > Date.now() - ASKED_MS);
  if (asked.length === 0) return null;
  return owner && asked.some(([name]) => name === nameOf(owner)) ? "own" : "other";
}

/**
 * Whether a purchase the store lists was begun here by another person or in another workspace, and never reached it.
 * `dates`: the first one of its chain, then its newest; without any, one open note of somebody else is enough. A purchase
 * nobody began here is the server's question, and so is one whose owner has the plan.
 */
export async function begunByOther(productId: string, dates: readonly unknown[], owner: PurchaseOwner | undefined): Promise<boolean> {
  const notes = Object.entries(await read()).flatMap(([name, note]) =>
    [note, ...(note.before ? [note.before] : [])].filter(one => one.productId === productId).map(one => ({ name, note: one })));
  const days = dates.map(Number).filter(date => Number.isFinite(date) && date > 0);
  const foreign = ({ name, note }: { name: string; note: Note }) => !note.done && !(owner && name === nameOf(owner));
  if (days.length === 0) return notes.some(foreign);
  for (const day of days) {
    // The last one begun before it. An older chain that goes on again is asked by its newest date.
    const [begun] = notes.filter(({ note }) => note.at <= day + CLOCK_MS).sort((a, b) => b.note.at - a.note.at);
    if (begun) return foreign(begun);
  }
  return false;
}

/** False = one was open already, so closing the sheet now must not forget that one. */
export const rememberPurchase = (owner: PurchaseOwner, productId: string): Promise<boolean> => change(open => {
  const known = open[nameOf(owner)];
  const isNew = !known || known.done === true || known.productId !== productId;
  open[nameOf(owner)] = !isNew ? { ...known, last: Date.now() }
    : { productId, at: Date.now(), ...(known?.done ? { before: { productId: known.productId, at: known.at, done: true } } : {}) };
  return isNew;
});

const mark = (owner: PurchaseOwner, more: Partial<Note>): Promise<void> => change(open => {
  const note = open[nameOf(owner)];
  if (note) open[nameOf(owner)] = { ...note, ...more, last: Date.now() };
});
/** Written also when the note of the beginning is missing: without it a second request could be made. */
export const askedForPurchase = (owner: PurchaseOwner, productId: string): Promise<void> => change(open => {
  const now = Date.now();
  const known = open[nameOf(owner)];
  open[nameOf(owner)] = known && !known.done ? { ...known, askedAt: now, last: now }
    : { productId, at: now, askedAt: now, ...(known ? { before: known } : {}) };
});
export const finishPurchase = (owner: PurchaseOwner): Promise<void> => mark(owner, { done: true });

export const forgetPurchase = (owner: PurchaseOwner): Promise<void> => change(open => {
  const before = open[nameOf(owner)]?.before;
  if (before) open[nameOf(owner)] = { ...before, last: Date.now() }; else delete open[nameOf(owner)];
});
