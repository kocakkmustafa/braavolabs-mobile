# Code task to the user's own computer (KOD-02, BRA-447)

Switch: `EXPO_PUBLIC_COMPUTER_TARGET=1` at build time, OFF. On, the phone still does nothing new until the server marks a workflow `computerTask` (server switch `COMPUTER_TARGET`, platform `modules/run/computer-target.md`). OFF, every launch request is the one from before.

Gate: `lib/codeTaskDispatch.ts` (pure logic; no request, no flag). Choice and observed place: `lib/codeTaskChoice.ts`. Text in 14 locales: the `codeTask.*` block of `lib/i18n.ts` and `lib/locales/*`, read through `t()` (the spoken id and the direction marks are in `lib/codeTaskSpoken.ts`). UI: `components/CodeTaskPicker.tsx`, `components/CodeTaskMachineLine.tsx`. Switch, list and refusals: `lib/computerTarget.ts`; state of one screen: `lib/useComputerTarget.ts`; section with the picker and the name form: `components/ComputerTargetSection.tsx`, mounted on `app/workflows/[id].tsx`. The machine line is on `app/runs/[id].tsx` for a run that carries `targetComputerId` (only its owner gets that field).

`planCodeTask` admits a task only when: fresh company scope matches (MOB-06 `launchBlockKey`); the target is one computer from a list the SERVER returned for this owner (`checkTarget`: well-formed lowercase uuid, `revoked` exactly false, unique short id, a name with visible text that does not look like an id); the user confirmed the machine's short id. Anything else returns a named block. It is a client-side pre-check over values the caller passes: it cannot tell they came from the server, which enforces the authority.

`CodeTaskPicker` takes two taps: a row, then that computer's short id. Nothing is preselected, not even a single computer. Picking another computer drops the confirmation. A computer that leaves the list or is revoked is no longer chosen, and `settleChoice` (call it after each list read) makes the person confirm it again if it returns. Read the list again right before a launch; the server must still refuse a computer revoked since. An unread list (`null`) is not shown as an empty one.

`CodeTaskMachineLine` runs `verifyObservedMachine` on the launched run (`computerLocation`, last 12 hex only, so as strong as that short id). An exact match reads as good only while the observation's own lease runs (at most 15 s). Otherwise, and for a finished run, it uses the computer id the server stored on each settled computer step (`output.executor.computer`, counted only next to `executorSettlement` for that step): all on the chosen computer reads "was seen on the computer you chose"; a succeeded step whose own row names another computer is a warning, also during a current match. A failed, abandoned or adopted earlier attempt names no computer the phone can read: it does not change a current match, and it makes the finished run "not confirmed". The server, another computer, a `revoked` or `unverified` executor and a finished run without proof are warnings; `offline` is not, because a healthy run passes through it between heartbeats. These server fields were read in the platform code, not on a live answer.

## Launch

1. The workflow screen reads `GET /executor/v1/computers`. A computer without a name cannot be chosen; the person names it there (`PATCH`, 64 characters at most, nothing that looks like an id). The phone cannot tell which of two nameless computers is which: it shows only the ids.
2. At the tap the workflow and the list are read again. A workflow that became a computer task, or stopped being one, starts nothing and says so.
3. `POST /pipelines/:id/run-on-computer` carries the computer id, the budget and the cost approval, never an input: the server takes the task from the stored step. The answer must name the same computer, or the run is not opened.
4. The grant comes after the launch. It names one dispatched effect, which does not exist before; the server gives the effect to the computer only after this phone's signed yes to it.

The workflow list opens the workflow's screen instead of starting a computer task, and the chat's "start a workflow" refuses one (a computer task takes no text).

Not verified: simulator, and a real paired phone and computer.

## The work, and a start without an answer

- The workflow screen shows `computerWork.text` whole and sends its `hash` with the start. When the work read again before the start differs, or the server answers `COMPUTER_TASK_CHANGED`, nothing starts and the new work is shown.
- After the request left the phone only a refusal (4xx) means "no run". A lost answer, a server fault or an acknowledgement for another computer reads "The run may exist", also as an alert when the person has left the screen. The phone never sends it again by itself.
- The list holds the newest 100 computers (`truncated` is not shown).
