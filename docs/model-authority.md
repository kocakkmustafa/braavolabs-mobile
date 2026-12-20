# Model and effort authority on mobile (MAL-08, BRA-400)

Mobile shows what the server lets each company model do. It decides nothing itself.

## Server contracts consumed (all on main, MAL-03 #752 and MAL-01 #753)
- `GET /companies/:id/models`: `source` platform|byok|local|null, `access.mode` read|read_write|null.
- `GET /companies/:id/summary`: `budget.state` none|ok|warn|over.
- `GET /research/cascade/options` (Ask, unchanged): tenant provider links only, so platform keys are never offered; the selected endpoint revalidates.

## Rules (`lib/modelAuthority.ts`, founder spending policy 2026-12-20)
| source | result |
|---|---|
| local | usable, no limit, even at budget `over` |
| platform | never usable, approval none |
| byok | usable unless budget `over` (then raise-or-terminate); budget unreadable = unverified |
| null/unknown | unverified, not usable |
Change/select is allowed only for a usable model whose server `access.mode` is `read_write`. The server sends `null` today, so mobile offers no setter.

## Gaps (recorded blockers, nothing invented)
1. No per-agent or per-company effort setter or field on main; effort stays a per-request choice in Ask (options carry supported efforts).
2. `access.mode` is always null; no authority contract says who may change a model. `PATCH /companies/:id/agents/:agentId` accepts `model` without checking route, budget or authority.
3. No structured spend-stop code on the wire (`SpendBlocked` is not mapped to a status/code); the phone cannot show a raise-or-terminate prompt from a refused call. Raising the budget (`PATCH /companies/:id/budget`, billing:budget) is not wired here.
4. Ask is tenant-level, not company-scoped, so it cannot be bound to a company budget.
