import { describe, expect, it } from "vitest";
import {
  canDecideDraft,
  canSendDraft,
  draftContent,
  draftExtras,
  draftTime,
  draftDecisionConfirmed,
  isOutboundEmailUiEnabled,
  OUTBOUND_EMAIL_UI_ENABLED,
} from "./draftPresentation";

describe("production Draft JSON presentation", () => {
  it("shows the body and every hashtag, however many and as they are stored", () => {
    const hashtags = Array.from({ length: 12 }, (_, i) => `#tag${i % 11}`);
    expect(draftContent({ body: "Launch note ", hashtags })).toEqual({ text: `Launch note \n${hashtags.join(" ")}`, rest: null });
  });

  it("leaves out nothing: tags that do not read as tags, other fields and other shapes are exact JSON", () => {
    const hashtags = ["#brand", "news", "#brand", 7, "two words"];
    const mixed = draftContent({ body: "Launch note", hashtags });
    expect(mixed.text).toBe("Launch note");
    expect(JSON.parse(mixed.rest!)).toEqual({ hashtags });
    const mail = { to: "someone@example.invalid", subject: "Hello", body: "Text", cta: { url: "https://example.invalid" } };
    expect(draftContent(mail).text).toBe("Text");
    expect(JSON.parse(draftContent(mail).rest!)).toEqual({ to: mail.to, subject: mail.subject, cta: mail.cta });
    expect(mail.body).toBe("Text"); // the draft itself is untouched
    for (const odd of [{ body: { private: "value" }, hashtags: [null, {}] }, ["untrusted"], 7, false, "", { body: "" }]) {
      const { text, rest } = draftContent(odd);
      expect(text).toBeNull();
      expect(JSON.parse(rest!)).toEqual(odd);
    }
  });

  it("draws tags stored without a # as they are, and nothing for an empty list", () => {
    expect(draftContent({ body: "Launch note", hashtags: [] })).toEqual({ text: "Launch note", rest: null });
    expect(draftContent({ hashtags: [] })).toEqual({ text: null, rest: null });
    expect(draftContent({ body: "Launch note", hashtags: ["release"] })).toEqual({ text: "Launch note", tags: "release", rest: null });
    expect(draftContent({ hashtags: ["#brand", "news", "a#b"] })).toEqual({ text: null, tags: "#brand news a#b", rest: null });
    for (const hashtags of [["two words"], ["a", ""], ["a b"], ["x".repeat(66)], "news"]) {
      const { tags, rest } = draftContent({ hashtags });
      expect(tags).toBeUndefined();
      expect(JSON.parse(rest!)).toEqual({ hashtags });
    }
  });

  it("keeps legacy text sign for sign and says when there is nothing", () => {
    expect(draftContent("  Legacy draft  ")).toEqual({ text: "  Legacy draft  ", rest: null });
    for (const none of [null, undefined, {}]) expect(draftContent(none)).toEqual({ text: null, rest: null });
  });

  it("shows what was stored with a draft, a time or channel it cannot draw as such, and nothing when there is nothing", () => {
    for (const none of [{}, { scheduledAt: null, metadata: {} }, { metadata: null }]) expect(draftExtras(none)).toBeNull();
    const at = "2026-12-24T10:00:00.000Z";
    expect(draftTime({ scheduledAt: at })).toBe(at);
    expect(JSON.parse(draftExtras({ scheduledAt: at, metadata: { link: "x" } })!)).toEqual({ metadata: { link: "x" } });
    expect(draftTime({ scheduledAt: "soon" })).toBeNull();
    const channel = "c".repeat(101);
    expect(JSON.parse(draftExtras({ scheduledAt: "soon", channel })!)).toEqual({ scheduledAt: "soon", channel });
    expect(JSON.parse(draftExtras({ metadata: "odd" })!)).toEqual({ metadata: "odd" });
  });

  it("enables only pending actions in active workspaces", () => {
    expect(canDecideDraft("PENDING", "ACTIVE")).toBe(true);
    expect(canDecideDraft("PENDING", "DRAFT")).toBe(false);
    expect(canDecideDraft("PENDING", "PAUSED")).toBe(false);
    expect(canDecideDraft("PENDING", "ARCHIVED")).toBe(false);
    expect(canDecideDraft("PENDING", undefined)).toBe(false);
    expect(canDecideDraft("ARCHIVED", "ACTIVE")).toBe(false);
    expect(canDecideDraft("APPROVED", "ACTIVE")).toBe(false);
  });

  it("permits external delivery only for active pending email drafts when outbound email is enabled", () => {
    const draft = { status: "PENDING", type: "EMAIL" } as Parameters<typeof canSendDraft>[0];
    expect(canSendDraft(draft, "ACTIVE", true)).toBe(true);
    for (const type of ["SOCIAL_POST", "BLOG_POST", "AD_COPY", "VIDEO_SCRIPT"] as const) {
      expect(canSendDraft({ ...draft, type }, "ACTIVE", true)).toBe(false);
    }
    expect(canSendDraft(draft, "PAUSED", true)).toBe(false);
    expect(canSendDraft({ ...draft, status: "APPROVED" }, "ACTIVE", true)).toBe(false);
  });

  it("hides outbound email sending by default (B-06) while approve-only stays available", () => {
    const draft = { status: "PENDING", type: "EMAIL" } as Parameters<typeof canSendDraft>[0];
    expect(process.env.EXPO_PUBLIC_OUTBOUND_EMAIL).toBeUndefined();
    expect(OUTBOUND_EMAIL_UI_ENABLED).toBe(false);
    expect(canSendDraft(draft, "ACTIVE")).toBe(false);
    expect(canSendDraft(draft, "ACTIVE", false)).toBe(false);
    expect(canDecideDraft(draft.status, "ACTIVE")).toBe(true);
  });

  it("re-enables outbound email only for the literal build value \"true\"", () => {
    expect(isOutboundEmailUiEnabled("true")).toBe(true);
    for (const value of [undefined, "", "1", "TRUE", "True", "yes", "false", " true"]) {
      expect(isOutboundEmailUiEnabled(value)).toBe(false);
    }
  });

  it("does not report a send as confirmed when the server only approved the draft", () => {
    expect(draftDecisionConfirmed(true, "PUBLISHED")).toBe(true);
    expect(draftDecisionConfirmed(true, "APPROVED")).toBe(false);
    expect(draftDecisionConfirmed(false, "APPROVED")).toBe(true);
    expect(draftDecisionConfirmed(false, "PUBLISHED")).toBe(false);
  });
});
