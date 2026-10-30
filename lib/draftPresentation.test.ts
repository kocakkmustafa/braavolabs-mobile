import { describe, expect, it } from "vitest";
import {
  canDecideDraft,
  canSendDraft,
  draftContentPreview,
  draftDecisionConfirmed,
  isOutboundEmailUiEnabled,
  OUTBOUND_EMAIL_UI_ENABLED,
} from "./draftPresentation";

describe("production Draft JSON presentation", () => {
  it("shows the body and valid hashtags from a Prisma JSON object", () => {
    expect(draftContentPreview({ body: "Launch note", hashtags: ["#brand", "news", "#brand", 7, "two words"] }))
      .toBe("Launch note\n#brand #news");
  });

  it("accepts legacy text and never stringifies arbitrary objects or arrays", () => {
    expect(draftContentPreview("  Legacy draft  ")).toBe("Legacy draft");
    expect(draftContentPreview({ body: { private: "value" }, hashtags: [null, {}] })).toBeNull();
    expect(draftContentPreview(["untrusted"])).toBeNull();
    expect(draftContentPreview({ to: "private@example.invalid", subject: "Private" })).toBeNull();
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
