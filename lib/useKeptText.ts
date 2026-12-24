import { useEffect, useRef } from "react";
import { addField, takeTyped } from "./endedSession";
import { getAuthSessionSnapshot, useAppStore } from "./store";

/**
 * A text field whose words survive a session that the server ended. `slot` names the field and what it belongs to (null:
 * no field now); `give` puts the words back, only into an empty field and only for the account that typed them. Not for
 * passwords, keys, amounts or confirmations. Call it after the effects that empty the field.
 */
export function useKeptText(slot: string | null, text: string, give: (text: string) => void): void {
  const generation = useAppStore((s) => s.sessionGeneration);
  const latest = useRef({ text, give });
  latest.current = { text, give };
  const field = useRef<{ slot: string; text: string; generation: number } | null>(null);
  useEffect(() => {
    if (slot === null) return;
    const { text: now, give: put } = latest.current;
    const owner = getAuthSessionSnapshot();
    const back = !now && owner.token !== null ? takeTyped(slot, owner) : "";
    const mine = { slot, text: back || now, generation };
    field.current = mine;
    const remove = addField(mine);
    if (back) put(back);
    return () => { remove(); if (field.current === mine) field.current = null; };
  }, [slot, generation]);
  useEffect(() => { if (field.current) field.current.text = text; }, [text]);
}
