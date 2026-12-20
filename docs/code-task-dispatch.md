# Code task to the user's own computer (KOD-02, BRA-447)

Gate: `lib/codeTaskDispatch.ts` (pure logic; no screen, no request, no flag).

`planCodeTask` admits a task only when: fresh company scope matches (MOB-06 `launchBlockKey`); the target is one computer from a list the SERVER returned for this owner (well-formed lowercase uuid, `revoked` exactly false, unique short id); the server execution grant is bound to that same computer id; the user confirmed the machine's short id. Anything else returns a named block. `verifyObservedMachine` then compares `GET /runs/:id` of the launched run (`computerLocation`, last 12 hex only, so as strong as that short id) with the target: only a match is "match"; a server run, another computer or an unproven claim is never success.

Built on (merged per the coordination record, not re-verified here): MOB-06 #227 (templateLaunch, in this tree), MOB-04 #742 (executor contract, assignment readback), EK2-04 #158 (CLI authority, same grant-bound-to-effect rule).

Blocked (not invented): the executor HTTP route that lists enrolled computers (MOB-04 #755) and the signed execution grant (MOB-02 #758). Until they merge no caller has `computers` or `grantedComputerId`, and no screen calls the gate. It is a client-side pre-check over values the caller passes: it cannot tell they came from the server, which enforces the authority. The short-id acknowledgement is computable from the target, so a screen must make the user read it. Open after they merge: a machine picker and acknowledgement UI with i18n in all locales, sending the launch with the grant, a coding-template marker from the platform, H on a real paired computer.
