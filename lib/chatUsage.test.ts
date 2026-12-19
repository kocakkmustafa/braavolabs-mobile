import { it, expect } from "vitest";
import { answerMeta, chatUsageLine, replyPrice, type ChatMessage } from "./chat";

const message: ChatMessage = { role: "assistant", text: "ok", id: "1", at: 4, meta: "$92" };
const response = { answer: "ok", totalCostUsd: 0.000001, attempts: [{ costUsd: 1 }, { costUsd: 1 }] };
const receipt = { owner: 3, message, price: replyPrice(response) };

it("uses only the response amount once, never a chat total", () => {
  expect(chatUsageLine("en", 3, message, receipt)).toBe("Last reply $0.000001\nChat total · Cost and tokens unknown");
  expect(answerMeta(response)).toBe("$0.000001");
  expect(answerMeta({ totalCostUsd: -1 })).toBe("—");
  expect(answerMeta({ totalCostUsd: 1e-7 })).toBe("<$0.000001");
  expect(replyPrice({ answer: "ok", totalCostUsd: 0 })).toBe("$0");
});
it("drops stale, restored or cleared observations", () => {
  for (const line of [chatUsageLine("tr", 4, message, receipt), chatUsageLine("tr", 3, { ...message }, receipt),
    chatUsageLine("tr", 3, undefined, receipt), chatUsageLine("tr", 3, message, null)]) {
    expect(line).toBe("Sohbet toplamı · Tutar ve token bilinmiyor");
  }
});
it.each([-1, NaN, Infinity, "0", null])("rejects %j", totalCostUsd => {
  expect(replyPrice({ answer: "ok", totalCostUsd })).toBeNull();
});
