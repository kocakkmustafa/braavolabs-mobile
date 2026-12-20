/**
 * Draft versus authorized start (MOB-13, BRA-448) — documentation as data.
 *
 * Text that reaches the phone through the Share extension (App Group hand-over,
 * lib/shareDraft.ts) or a Siri/Shortcuts intent (native/shortcuts) is only a
 * DRAFT or a read-only count. It never starts a job. An authorized start is a
 * different path with its own checks: lib/templateLaunch.ts (fresh company
 * scope, acknowledged run) behind an explicit tap on a workflow screen.
 *
 * lib/draftAuthority.test.ts pins this separation against the source files, so
 * a later change that wires a draft or intent into a start fails the suite.
 */
export const DRAFT_PATH_AUTHORITY = Object.freeze({
  /** A shared or shortcut draft can start a job, run, approval or send. */
  startsJob: false,
  /** The draft lands in the chat input only; the user must press send. */
  autoSend: false,
  /** The Siri/Shortcuts intent returns a count; it carries no decision or start. */
  intentReadOnly: true,
  /** Where an authorized start lives. */
  authorizedStart: "lib/templateLaunch.ts",
} as const);
