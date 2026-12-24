# Playbooks on the phone (EK1-08, BRA-445)

A playbook is a job saved from one approved run. Every start stays within that run's limits; the server enforces them.

- Build switch: `EXPO_PUBLIC_PLAYBOOKS=1` (`PLAYBOOKS_PHONE` in `lib/decisionQueueConfig.ts`), OFF. While off nothing is drawn and nothing is sent.
- Server switch: `PLAYBOOK_CAPTURE`. While off the list answers 404 and the phone shows no "Save as playbook".
- `GET /marketplace/templates/playbooks?cursor=` gives the list, `POST /marketplace/templates/playbooks/from-run` saves a run.
- Entry points: "Playbooks" beside the job list, "Save as playbook" at the end of a completed run.
- Start: a tap opens the ordinary job screen, so budget, cost consent and company checks are the same as for every job.
- A playbook the server would refuse to start shows the reason and cannot be opened from the list.

## Device steps before the switch is opened

1. Finish a run that a person started, approve its result, open it: "Save as playbook" is there; press it once.
2. Open the run again and press it again: "already saved".
3. Open Workflows, "Playbooks": the job is listed with its limits; a tap opens it; start it.
4. Change an agent of the workspace, open the list again: the job shows why it cannot start.
5. Largest text size, screen reader and Arabic: nothing is cut off, every line is read.
