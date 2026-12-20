# Code task to the user's own computer (KOD-02, BRA-447)

Gate: `lib/codeTaskDispatch.ts` (pure logic; no screen, no request, no flag).

`planCodeTask` admits a task only when: fresh company scope matches (MOB-06 `launchBlockKey`); the target is one computer from a list the SERVER returned for this owner (well-formed uuid, not revoked, unique short id); the server execution grant is bound to that same computer id; the user confirmed the machine's short id. Anything else returns a named block. `verifyObservedMachine` then compares `GET /runs/:id` (`computerLocation`, last 12 hex) with the target: only an exact match is "match"; a server run, another computer or an unproven claim is never success.

Built on main: MOB-06 #227 (templateLaunch), MOB-04 #742 (executor contract, assignment readback), EK2-04 #158 (CLI authority, same grant-bound-to-effect rule).

Blocked (not invented): the executor HTTP route that lists enrolled computers (MOB-04 #755) and the signed execution grant (MOB-02 #758). Until they merge no caller has `computers` or `grantedComputerId`, so the gate refuses everything and no screen uses it. Open after they merge: a machine picker and acknowledgement UI with i18n in all locales, sending the launch with the grant, a coding-template marker from the platform, H on a real paired computer.
