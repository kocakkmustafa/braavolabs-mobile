import { describe, expect, it } from "vitest";
import { canDecideDraft, canSendDraft, draftContentPreview, draftDecisionConfirmed } from "./draftPresentation";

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

  it("permits external delivery only for active pending email drafts", () => {
    const draft = { status: "PENDING", type: "EMAIL" } as Parameters<typeof canSendDraft>[0];
    expect(canSendDraft(draft, "ACTIVE")).toBe(true);
    for (const type of ["SOCIAL_POST", "BLOG_POST", "AD_COPY", "VIDEO_SCRIPT"] as const) {
      expect(canSendDraft({ ...draft, type }, "ACTIVE")).toBe(false);
    }
    expect(canSendDraft(draft, "PAUSED")).toBe(false);
    expect(canSendDraft({ ...draft, status: "APPROVED" }, "ACTIVE")).toBe(false);
  });

  it("does not report a send as confirmed when the server only approved the draft", () => {
    expect(draftDecisionConfirmed(true, "PUBLISHED")).toBe(true);
    expect(draftDecisionConfirmed(true, "APPROVED")).toBe(false);
    expect(draftDecisionConfirmed(false, "APPROVED")).toBe(true);
    expect(draftDecisionConfirmed(false, "PUBLISHED")).toBe(false);
  });
});
