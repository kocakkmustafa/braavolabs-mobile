# Share and shortcut draft versus an authorized start (MOB-13, BRA-448)

Rule: text that arrives through the Share extension (App Group hand-over, `lib/shareDraft.ts`) or a Siri/Shortcuts intent (`native/shortcuts/ApprovalShortcut.swift`) is a draft or a read-only count. It never starts a job, run, approval or send.

- Draft path: explicit arm, one-use receive window (120 s), separate explicit import, text lands in the chat input only (`importDraft` calls `setDraft`); the user still presses send. Off by default (`SHARE_DRAFT = false`).
- Intent path: one read-only intent (pending approval count) with a confirmation prompt (read aloud when invoked by voice); no decision or start intent exists.
- Authorized start: `lib/templateLaunch.ts` (MOB-06, #227) on the workflow screens: fresh company-scope check, acknowledged run. Neither the draft path nor the intent imports it.

`lib/draftAuthority.ts` states this as data; `lib/draftAuthority.test.ts` pins it against the sources (no start/network symbols in the draft files, one read-only intent, `importDraft` never sends, the launch gate and workflow screens never import the draft path).

Not shown yet (open, external):
- App Group provisioning with a signed host build, Share extension embedded in the host and run on a device (HU).
- Simulator evidence: `expo prebuild --platform ios` fails on main 90e612b in `plugins/withSceneLifecycle.cjs` ("refuses to replace an existing scene manifest"), the same pre-existing native build blocker KOD-07 recorded. No simulator run was possible; no lock was taken.
- A real start from a draft (passing a shared text into a template launch) needs MOB-04 b (machine selection) and MOB-10 (revocation origin); by design it must go through `templateLaunch` after an explicit tap, never directly from the draft.
