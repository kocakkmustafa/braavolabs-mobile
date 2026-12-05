import { describe, expect, it } from "vitest";
import { ANSWER_COUNTER_FROM, ANSWER_MAX_CHARS, answerCounter, approvalCardKind, checkAnswer } from "./decisionQueue";

// BRA-241 PR-1: the approvals queue must treat an agent question (INPUT) as a
// question to answer, never as a plain Approve/Deny card, and must not offer a
// decision on a type this build does not know.
describe("approvalCardKind", () => {
  it.each(["SPEND", "EXTERNAL_CONTROL", "HANDOFF", "SANDBOX_ESCAPE"])("%s is decided with Approve/Deny", (type) => {
    expect(approvalCardKind({ type })).toBe("decide");
  });

  it("INPUT (ask_user) is answered, not approved", () => {
    expect(approvalCardKind({ type: "INPUT" })).toBe("answer");
  });

  it("a missing type is a legacy server payload and keeps the old Approve/Deny card", () => {
    expect(approvalCardKind({})).toBe("decide");
    expect(approvalCardKind({ type: null })).toBe("decide");
    expect(approvalCardKind({ type: "" })).toBe("decide");
  });

  it.each(["FUTURE_KIND", "input", "Spend", " INPUT", "UNKNOWN"])("unknown type %j only opens the details", (type) => {
    expect(approvalCardKind({ type })).toBe("open");
  });
});

describe("checkAnswer", () => {
  it("trims the text and returns it as the note", () => {
    expect(checkAnswer("  yes, go ahead \n")).toEqual({ ok: true, note: "yes, go ahead" });
  });

  it.each(["", "   ", "\n\t "])("rejects an empty answer %j", (text) => {
    expect(checkAnswer(text)).toEqual({ ok: false, reason: "empty" });
  });

  it("accepts exactly the server limit and rejects one more", () => {
    expect(ANSWER_MAX_CHARS).toBe(4000);
    expect(checkAnswer("a".repeat(ANSWER_MAX_CHARS)).ok).toBe(true);
    expect(checkAnswer("a".repeat(ANSWER_MAX_CHARS + 1))).toEqual({ ok: false, reason: "too_long" });
  });

  it("measures the limit after trimming", () => {
    expect(checkAnswer(`  ${"a".repeat(ANSWER_MAX_CHARS)}  `).ok).toBe(true);
  });
});

// PR #64 review: an overlong answer must not vanish silently. The field is capped at the server limit
// and a used/limit counter shows up near it, so the user sees the limit instead of a dead button.
describe("answerCounter", () => {
  it("is hidden for ordinary answers", () => {
    expect(answerCounter("")).toBeNull();
    expect(answerCounter("a".repeat(ANSWER_COUNTER_FROM - 1))).toBeNull();
  });

  it("shows used/limit from the warning point up to the limit", () => {
    expect(ANSWER_COUNTER_FROM).toBe(3600);
    expect(answerCounter("a".repeat(ANSWER_COUNTER_FROM))).toBe("3600/4000");
    expect(answerCounter("a".repeat(ANSWER_MAX_CHARS))).toBe("4000/4000");
  });
});
