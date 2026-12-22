# What a computer will type, press or scroll (BIL-02 e, OFF)

A text, keys or a scroll on a computer needs a yes from the person who can read exactly what will be done.
The platform puts that review into the execution grant itself (`run.executor.effect.v1`, field `review`), so
the signed action hash covers every character of it. Contract: platform
`packages/api/src/modules/run/execution-grant.md`, "Readable review".

- `lib/computerReview.ts` reads the review in its exact shape only. An unknown kind, an extra part or a
  missing one: nothing is shown and nothing can be approved.
- `components/ComputerReview.tsx` draws the text, keys or scroll, the app, the window, the field and the point.
  Nothing is cut and nothing has a line limit. `lib/visibleText.ts` puts a mark in place of every character
  that shows nothing (line ends, tabs, double and edge spaces, zero-width and direction signs). The desktop
  has the same file. A name stays on one line, so a window title cannot draw rows of its own. A text whose
  letters run both ways is shown a second time, in the order in which it is typed. Letters that only look
  alike are not marked.
- The details below it (the bound effect) leave the review out, because it stands above in full.
- The app is shown by its name and its identifier; two apps can have one name.
- `X-Braavo-Shows: computer.input.v1` goes with the review read and with the decision. A version without this
  screen does not send it; the server then gives it no review and takes no yes from it. A no is always taken.
- The text may be private. It is held only while the screen shows it: never stored, logged or put in a push.

The words are in `lib/computerReviewCopy.ts`, in all 14 languages.
