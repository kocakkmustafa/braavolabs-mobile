import { expect, it, vi } from "vitest";
import { listenIOSPairing } from "./iosPairing";
import { receiveChallenge } from "./pushChallenge";

const state = vi.hoisted(() => ({ currentState: "active", addEventListener: vi.fn() }));
vi.mock("react-native", () => ({ AppState: state }));

it("drops inactive, resumed and queued callbacks after removal", () => {
  const receive = vi.fn();
  const remove = vi.fn();
  const receipt = { addListener: vi.fn(() => ({ remove })) };
  state.currentState = "background";
  expect(() => listenIOSPairing(receive, receipt)).toThrow();
  state.currentState = "active";
  state.addEventListener.mockReturnValue({ remove });
  const stop = listenIOSPairing(receive, receipt);
  const [event, emit] = vi.mocked(receipt.addListener).mock.calls[0] as unknown as [
    string,
    (data: unknown) => void,
  ];
  expect(event).toBe("challenge");
  emit("first");
  state.currentState = "inactive";
  emit("inactive");
  state.addEventListener.mock.calls[0][1]("inactive");
  state.currentState = "active";
  emit("resumed");
  stop();
  emit("late");
  expect(receive).toHaveBeenCalledExactlyOnceWith("first");
  expect(remove).toHaveBeenCalledTimes(2);
});

it("correlates an early remote body once and ignores the previous challenge", async () => {
  let emit!: (data: unknown) => void;
  const remove = vi.fn();
  state.addEventListener.mockReturnValue({ remove });
  const source = {
    revision: () => 4,
    listen: (receive: (data: unknown) => void) =>
      listenIOSPairing(receive, {
        addListener(_, callback) {
          emit = callback;
          return { remove };
        },
      }),
  };
  const challengeId = "a".repeat(64);
  const body = { kind: "pairing-challenge", challengeId, nonce: "b".repeat(64) };
  const result = await receiveChallenge(source, new AbortController().signal, async () => {
    emit({ ...body, challengeId: "c".repeat(64), nonce: "d".repeat(64) });
    emit(body);
    emit({ ...body, nonce: "e".repeat(64) });
    return { challengeId, expiresAtMs: Date.now() + 30000 };
  });
  expect(result.nonce).toBe(body.nonce);
  expect(remove).toHaveBeenCalledTimes(2);
});
