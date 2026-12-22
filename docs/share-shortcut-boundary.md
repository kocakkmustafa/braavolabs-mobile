# Share and shortcut draft versus an authorized start (MOB-13, BRA-448)

Rule: text that arrives through the Share extension (App Group hand-over, `lib/shareDraft.ts`) or a Siri/Shortcuts intent (`native/shortcuts/ApprovalShortcut.swift`) is a draft or a read-only count. It never starts a job, run, approval or send.

- Draft path: explicit arm, one-use receive window (120 s), separate explicit import, text lands in the chat input only (`importDraft` calls `setDraft`); the user still presses send. Off by default (`SHARE_DRAFT = false`).
- Intent path: one read-only intent (pending approval count) with a confirmation prompt (read aloud when invoked by voice); no decision or start intent exists.
- Authorized start: `lib/templateLaunch.ts` (MOB-06, #227) on the workflow screens: fresh company-scope check, acknowledged run. Neither the draft path nor the intent imports it.
- Explicit start from an imported draft (`components/DraftWorkflowStart.tsx`, in the chat only while the current draft came in through the import): three separate taps (open the list, choose a workflow, Start). The text leaves the phone with the last tap only, through the same `templateLaunch` checks, as run input `{ source: "mobile/share-draft", untrustedGoal }`. Leaving the screen, another account, withdrawn AI consent or a changed text retires the tap. An emptied or sent draft is no longer a shared one. Where a start stands (`lib/draftStart.ts`: on its way, or never answered) is kept per login session outside the control, so a new control cannot start a second run and a lost answer is told in the chat, or as an alert to whoever has left it. The warning stays until a later start is acknowledged or clearly refused, or the person opens the recent runs; a retry that is never sent does not clear it. A start that succeeds after the person has left is told once, with the way to the run. It is in memory only: an app restart forgets it. Off with `SHARE_DRAFT`.

`lib/draftAuthority.ts` states this as data; `lib/draftAuthority.test.ts` pins it against the sources (no start/network symbols in the draft files, one read-only intent, `importDraft` never sends, the launch gate and workflow screens never import the draft path).

Not shown yet (open, external):
- App Group provisioning with a signed host build, Share extension embedded in the host and run on a device (HU).
- Simulator evidence: `expo prebuild --platform ios` fails on main 90e612b in `plugins/withSceneLifecycle.cjs` ("refuses to replace an existing scene manifest"), the same pre-existing native build blocker KOD-07 recorded. No simulator run was possible; no lock was taken.
- The start from a draft does not choose a machine (KOD-02) and carries no per-launch budget; the workflow screen has the budget field.
