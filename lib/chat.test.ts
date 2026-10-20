import { describe, it, expect } from "vitest";
import {
  answerMeta,
  chatErrorText,
  formatCost,
  toAssistantMessage,
} from "./chat";

const TEXTS = {
  noProvider: "NO_PROVIDER",
  offline: "OFFLINE",
  rateLimited: "RATE",
  generic: "GENERIC",
};

describe("formatCost", () => {
  it("keeps sub-cent costs visible instead of rounding to $0.00", () => {
    expect(formatCost(0.0012)).toBe("$0.0012");
    expect(formatCost(0.42)).toBe("$0.42");
  });
  it("switches to cent precision at exactly $0.01 (boundary is documented, not accidental)", () => {
    expect(formatCost(0.00999)).toBe("$0.0100"); // still sub-cent branch
    expect(formatCost(0.01)).toBe("$0.01");
    expect(formatCost(0.012)).toBe("$0.01"); // cents round, as money reads
  });
  it("distinguishes real zero, invalid and signed amounts", () => {
    expect(formatCost(0)).toBe("$0");
    expect(formatCost(Number.NaN)).toBe("—");
    expect(formatCost(-1)).toBe("-$1.00");
  });
});

describe("answerMeta", () => {
  it("joins provider · model · cost", () => {
    expect(answerMeta({ provider: "anthropic", model: "haiku", totalCostUsd: 0.004 })).toBe(
      "anthropic · haiku · $0.0040",
    );
    expect(answerMeta({ provider: "openai", model: "gpt-5", totalCostUsd: 0.42 })).toBe(
      "openai · gpt-5 · $0.42",
    );
  });
  it("keeps missing cost unavailable instead of claiming the request was free", () => {
    expect(answerMeta({})).toBe("—");
    expect(answerMeta({ model: "gpt-5" })).toBe("gpt-5 · —");
  });
  it("accepts numeric DB strings and ignores non-string provider/model junk", () => {
    expect(answerMeta({ provider: 42, model: null, totalCostUsd: "1.00" } as never)).toBe("$1.00");
    expect(answerMeta({ totalCostUsd: {} })).toBe("—");
  });
});

describe("toAssistantMessage", () => {
  it("maps a real answer with its meta line", () => {
    const m = toAssistantMessage(
      { answer: "Ship the auth fix first.", provider: "anthropic", model: "sonnet", totalCostUsd: 0.012 },
      1000,
      "EMPTY",
    );
    expect(m.role).toBe("assistant");
    expect(m.text).toBe("Ship the auth fix first.");
    expect(m.meta).toBe("anthropic · sonnet · $0.01");
    expect(m.at).toBe(1000);
  });

  it("turns an empty or whitespace answer into an ERROR row, never a blank bubble", () => {
    expect(toAssistantMessage({ answer: "" }, 1, "EMPTY").role).toBe("error");
    expect(toAssistantMessage({ answer: "   " }, 1, "EMPTY").text).toBe("EMPTY");
    expect(toAssistantMessage({}, 1, "EMPTY").role).toBe("error");
  });
});

describe("chatErrorText", () => {
  it("maps the cascade's no-BYOK 400 to actionable text", () => {
    expect(
      chatErrorText(
        { status: 400, message: "Cascade requires at least one configured AI provider with a usable key." },
        TEXTS,
      ),
    ).toBe("NO_PROVIDER");
    expect(chatErrorText({ status: 400, message: "no usable KEY found" }, TEXTS)).toBe("NO_PROVIDER");
  });

  it("distinguishes rate-limit, transport failure and everything else", () => {
    expect(chatErrorText({ status: 429, message: "slow down" }, TEXTS)).toBe("RATE");
    expect(chatErrorText({ status: 0, message: "network" }, TEXTS)).toBe("OFFLINE");
    expect(chatErrorText(null, TEXTS)).toBe("OFFLINE");
    expect(chatErrorText({ status: 500, message: "boom" }, TEXTS)).toBe("GENERIC");
  });

  it("a 400 that is NOT about providers stays generic", () => {
    expect(chatErrorText({ status: 400, message: "prompt too long" }, TEXTS)).toBe("GENERIC");
  });
});
