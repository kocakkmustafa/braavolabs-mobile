# Model and effort authority on mobile (MAL-08, BRA-400)

Mobile shows what the server lets each company model do and lets a person choose within it. It decides nothing itself.

## Server contracts consumed
- `GET /companies/:id/models`: `source` platform|byok|local|null, `access.mode` read|read_write|null.
- `GET /companies/:id/summary`: `budget.state` none|ok|warn|over.
- `GET /companies/:id/models/options` (`model-options-v1`): per company, which model may be put on an agent now, why not (`refusal`), the effort levels of each model, and every agent's model, effort and the model it really runs on. 404 while the server switch `AGENT_MODEL_AUTHORITY` is off (default).
- `PATCH /companies/:id/agents/:agentId` with `model` and `reasoningEffort` (null = the model's default). Refusals: 402 `SPEND_STOPPED`, 403 `MODEL_CHANGE_FORBIDDEN`, 422 `MODEL_NOT_AVAILABLE`. `expected` carries the model and level the person saw; another stored one answers 409 `AGENT_CHANGED` and nothing is written.
- `GET /research/cascade/options?companyId=` and `companyId` in the two Ask posts: the choices and the question bound to one company.

## What is usable (`lib/modelAuthority.ts`, founder spending policy 2026-12-20)
| source | result |
|---|---|
| local | usable, no limit, even at budget `over` |
| platform | never usable, approval none |
| byok | usable unless budget `over` (then raise-or-terminate); budget unreadable = unverified |
| null/unknown | unverified, not usable |

## Choosing for an agent (company screen, `components/AgentModelSection.tsx`, `lib/modelOptions.ts`)
1. Shown only when the server answers the options read. A 404 shows nothing, so with the server switch off the screen is the one of before; a failed read is shown only after the server has answered once on this screen.
2. Only choices without a refusal can be pressed; the others carry their reason. A reason this build does not know counts as a refusal. An unreadable answer is dropped as a whole.
3. Another model keeps the effort only if it has that level; otherwise the agent goes back to the model's default. Back to the default is possible even while the limit is reached.
4. Exact from and to are shown, then a separate approval press. Right before the write the options are read again: agent changed, choice refused or read failed means nothing is written.
5. The write counts when the server echoes agent, model and level. Without a clear answer a fresh read decides.
6. A choice refused by the company limit, before or at the write, shows two ways out on the same screen: raise the limit (opens `LimitRaiseSection`, its own review and approval, docs/limit-decision.md) or pause the company (its own confirmation; running jobs finish). After a raise the choices are read again.

## Ask for one company (chat, `components/AskCompanyPicker.tsx`, `lib/askCompany.ts`)
Build flag `EXPO_PUBLIC_ASK_COMPANY=1`, **OFF** by default; with it off no company is offered or sent. With it on a question can name a company. The model choices are then that company's; another company starts again from the automatic model. A question refused by the limit comes back into the field and the company screen is offered. A company is taken only after the server has answered for it; a server that does not tie its choices to the company is refused in the picker, so a question never looks bound when it is not, and nothing can be sent until the answer is there. A company that is gone is let go; a 404 with a conversation in the request is first checked against the company. After every refusal the question comes back. While new AI requests are blocked on the phone, the limit and the model of an agent can still be set; a pause stays blocked (existing rule) and the screen names the setting. The company is kept in memory for the sign-in only, also while another page is open.

The server can stop tying questions to a company later (its switch goes off). It would then take the question without the limit, so before every question with a company the phone asks for that company's choices once more; without an answer for it nothing is sent, the company is let go, the reason is shown and, while the chat is still open, the question comes back. Only a switch that changes between this read and the question itself is not seen. When the person comes back to the chat from another page of the app, the choices that were read before are read again, so a raised limit opens Send without a look into the model list, and a company chosen on another open chat counts here too. A limit raised elsewhere while the app is in the background is seen when the model list is opened.

## Limits (documented, not hidden)
- "Usable" and the options are advisory. The server judges every write and every call again (open holds, project, agent and task budgets, unpriced models) and can refuse what the phone offered.
- Enforcement of customer limits at the moment of a call is behind `PROVIDER_SPEND_CAP` (default OFF). The refusal when a model is chosen is behind `AGENT_MODEL_AUTHORITY` only.
- Without a chosen company Ask stays a question of the whole workspace and no company limit applies to it.
- `GET /companies/:id/models` produces only byok, local or null today; a platform-key model arrives as null and shows as "unverified". The platform row is defensive.
- Budget state `none` (no budget set, or spend unreadable) is shown as metered: customer budgets are optional by policy.
