import { create } from "zustand";
import type { ChatMessage } from "./chat";
import { dropUnansweredCommands } from "./companion";

/**
 * A session that the server ended (signed out from another place, or its renewal refused). The person did not ask for
 * it, so the sign-in screen says it in one sentence, and what they were typing comes back when the SAME account signs
 * in to the same workspace. Memory only: a phone whose session was ended keeps none of it on the disk. Signing out by
 * hand, a closed account or any other account drops it.
 */
type Owner = { userId: string | null; tenantId: string | null };
type Field = { slot: string; text: string; generation: number };
export type Kept = Owner & { texts: Map<string, string>; thread: ChatMessage[] };

export const useSessionEnded = create<{ ended: boolean }>(() => ({ ended: false }));
export function dismissSessionEnded(): void {
  if (useSessionEnded.getState().ended) useSessionEnded.setState({ ended: false });
}

const fields = new Set<Field>();
let kept: Kept | null = null;

/** A mounted field, for as long as it is mounted. The caller keeps `text` current. */
export function addField(field: Field): () => void {
  fields.add(field);
  return () => { fields.delete(field); };
}

/**
 * Taken before the session is cleared: afterwards the screens are gone, and so are the words that still wait for a screen
 * the same account did not open again since its last ended session. They wait on; a newer text of the same field wins.
 */
export function collectTyped(owner: Owner & { generation: number }, thread: ChatMessage[]): Kept {
  const texts = new Map(kept && owns(owner) ? kept.texts : []);
  for (const { slot, text, generation } of fields) if (generation === owner.generation && text.trim()) texts.set(slot, text);
  return { userId: owner.userId, tenantId: owner.tenantId, texts, thread };
}

export function sessionEnded(typed: Kept): void {
  kept = typed.userId ? typed : null;
  dropUnansweredCommands();
  useSessionEnded.setState({ ended: true });
}

export function dropTyped(): void {
  kept = null;
  dropUnansweredCommands();
  dismissSessionEnded();
}

const owns = (owner: Owner) => kept !== null && kept.userId === owner.userId && kept.tenantId === owner.tenantId;

/** A sign-in: the thread for the same account, nothing for another one, whose sign-in also drops the rest. */
export function returnThread(owner: Owner): ChatMessage[] {
  dismissSessionEnded();
  if (!kept || !owns(owner)) { kept = null; return []; }
  const { thread } = kept;
  kept.thread = [];
  return thread;
}

/** Once: a text given back is the field's own again. */
export function takeTyped(slot: string, owner: Owner): string {
  if (!kept || !owns(owner)) return "";
  const text = kept.texts.get(slot) ?? "";
  kept.texts.delete(slot);
  return text;
}
