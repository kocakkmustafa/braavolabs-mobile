import { expect, it, vi } from "vitest";
import { listenAndroidPairing } from "./androidPairing";

vi.mock("expo-notifications", () => ({ addNotificationReceivedListener: vi.fn() }));

const data = { kind: "pairing-challenge" };
const notification = (trigger: unknown) => ({ request: { trigger, content: { data } } }) as never;

it("passes only remote push receipt to the proof and removes the listener", () => {
  const remove = vi.fn();
  const add = vi.fn((_listener: (n: never) => void) => ({ remove }));
  const receive = vi.fn();
  const stop = listenAndroidPairing(receive, { addNotificationReceivedListener: add } as never);
  const emit = add.mock.calls[0][0];
  emit(notification({ type: "calendar" }));
  emit(notification(null));
  emit(notification({}));
  emit(notification({ type: "push" }));
  stop();
  expect(receive).toHaveBeenCalledExactlyOnceWith(data);
  expect(remove).toHaveBeenCalledOnce();
});
