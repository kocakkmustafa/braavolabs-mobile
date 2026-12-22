# Code task to the user's own computer (KOD-02, BRA-447)

Gate: `lib/codeTaskDispatch.ts` (pure logic; no request, no flag). Choice and observed place: `lib/codeTaskChoice.ts`. Text in 14 locales: `lib/codeTaskCopy.ts`. UI: `components/CodeTaskPicker.tsx`, `components/CodeTaskMachineLine.tsx`. **No screen mounts any of it**, so every launch request is unchanged.

`planCodeTask` admits a task only when: fresh company scope matches (MOB-06 `launchBlockKey`); the target is one computer from a list the SERVER returned for this owner (`checkTarget`: well-formed lowercase uuid, `revoked` exactly false, unique short id, a readable name); the server execution grant is bound to that same computer id; the user confirmed the machine's short id. Anything else returns a named block. It is a client-side pre-check over values the caller passes: it cannot tell they came from the server, which enforces the authority.

`CodeTaskPicker` takes two taps: a row, then that computer's short id. Nothing is preselected, not even a single computer. Picking another computer drops the confirmation. A computer that leaves the list or is revoked is no longer chosen. An unread list (`null`) is not shown as an empty one.

`CodeTaskMachineLine` runs `verifyObservedMachine` on the launched run (`computerLocation`, last 12 hex only, so as strong as that short id). Only an exact match reads as good; the server, another computer (named by the id the server reported) and an unproven computer are warnings. A finished run that never proved its computer is "not confirmed".

## Blocked on the platform (read on platform main e99f50c5, 2026-12-22; not invented here)

1. **No route lists the owner's computers.** `modules/run/executor.router.ts` has `POST /enroll`, `DELETE /computers/:computerId`, `GET /offers`, `GET /stalls` and per-assignment or per-effect reads. `GET /offers` returns claimable attempts, `GET /stalls` only computers with a stall, `GET /relay/sessions` sessions without a computer id. `ExecutorCredential` also stores no name, which the gate requires.
2. **A launch cannot name a computer.** `POST /pipelines/:id/run` reads no target. A step goes to a computer through its stored `config.executionHost: "computer"`, and whichever enrolled computer of the owner claims it gets it.
3. **The grant comes after the launch, not with it.** `POST /executor/v1/assignments/:id/grant` needs an already dispatched effect and is called by the owner's desktop or CLI host with a pairing handle; the phone approves it. No phone request for a grant exists, so `grantedComputerId` cannot be known before the launch. Either the platform adds a pre-launch grant, or step 3 of the gate moves to that approval.

When these exist: read the list in `lib/api.ts`, mount the picker on `app/workflows/[id].tsx` behind a new flag (OFF) and `CodeTaskMachineLine` on `app/runs/[id].tsx`, and send the target with the launch. Also open: a coding-template marker, server-side enforcement of the chosen computer, simulator check, and a real paired phone and computer.
