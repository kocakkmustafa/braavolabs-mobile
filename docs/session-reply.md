# An answer on the notification of a question (EK4-05)

Status: OFF. The phone's part opens with `EXPO_PUBLIC_WATCH_DECISIONS=1`; the server names a question
on its notification only with `WATCH_REPLY=true`. Both are needed.

- The notification of a run that waits for an answer carries the system's text field, on the iPhone and,
  when the system shows the notification there, on the Apple Watch, where the system offers dictation.
  No speech service, no recording, no code in the Watch app.
- The field is there only when the whole question fits into the notification (400 characters). A longer
  one opens on the iPhone.
- The action asks for an unlocked device and does not open the app. What the lock screen shows of the
  notification is the person's own iOS setting.
- `modules/session-reply` keeps the app awake while the answer is sent, at most 22 s. Sending starts in
  the first 8 s only, so that its outcome can still be shown. When the app does not take the answer in time (it was closed, for example), a notification says that nothing was sent and
  the words are gone: nothing is sent later.
- `lib/sessionReply.ts` sends it once, with `reply: true`, to `/approvals/<question>/decide`. The server
  takes that mark only for an open question of a run, never for an approval or a site permission.
- The outcome is a notification of its own: sent, already closed (nothing sent), nothing sent, or not known.
  It repeats neither the question nor the answer. A tap opens the run.
- `scripts/check-session-reply.swift` runs the once-only rule on a Mac.

## Not checked yet

A real Watch or its simulator: the step that shows the dictated text before "send", the prompt on a locked
iPhone, what the system does when the iPhone is out of reach, and an app that was closed.
