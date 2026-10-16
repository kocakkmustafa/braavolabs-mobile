# Mobile Ask — exact model selection contract proposal

Status: **Historical proposal; accepted and implemented locally.** The API
owner's definitive contract is [platform/docs/cascade-selection.md](../../platform/docs/cascade-selection.md),
at platform `baa2d42de16582630ed69f63d232d647590bc200`. Mobile implementation
and synthetic acceptance followed separate user authorization. Neither source
change establishes deployment, live inference or native UI acceptance. The
original proposal and source readback below are retained for traceability.

Source readback: mobile `fffc74a7b5a8599fa537f63026e0a4f72abcaaf1`; platform `c114b0af994d9db253fd0bea4ac3820a1f791938`. Existing code sources are `packages/api/src/modules/research/{research.router,cascade.service}.ts`, `services/{compare-options,multi-model,reasoning-effort,provider-chain}.ts` in the sibling platform repo. API and CLI sources were read only.

## Current contract

`POST /api/v1/research/cascade` is authenticated and tenant-scoped. It synchronously returns an answer without a company, research-session ID, or Compare synthesis step.

```ts
interface CascadeRequest {
  prompt: string;                 // existing: 1..4000 characters
  confidenceThreshold?: number;   // existing: 0..1
  secondOpinion?: boolean;
  budgetUsdCap?: number;          // existing: 0..10
}

interface TenantCascadeResult {
  answer: string;
  provider: string;
  model: string;
  tier: string;
  confidence: number;
  escalated: boolean;
  totalCostUsd: number;
  stoppedReason: string;
  rationale: string;
  attempts: Array<{
    provider: string;
    model: string;
    tier: string;
    confidence: number;
    costUsd: number;
  }>;
}
```

The mobile client currently sends only `{ prompt }` and reads `answer`, `provider`, `model`, and `totalCostUsd`. With no new selection request, retain the current tenant-owned automatic cascade, confidence/default/token behavior and rate limits exactly. This proposal does not change spend limits or make the existing `budgetUsdCap` a guaranteed pre-call monetary ceiling: the current orchestrator checks it after an attempt before further escalation.

## Proposed additive endpoints and DTOs

### Discover selectable configured pairs

`GET /api/v1/research/cascade/options` — authenticated tenant only; no `companyId` or request body.

```ts
type ReasoningEffort = "low" | "medium" | "high";

interface AskModelOption {
  provider: string; // canonical exact server value
  model: string;    // exact configured model ID, case-sensitive
  reasoningEfforts: ReasoningEffort[];
}

interface AskSelectionOptions {
  selectionContract: "exact-single-v1";
  selections: AskModelOption[];
}
```

Return `200` with an empty `selections` array when there is no eligible pair. Set `Cache-Control: private, no-store`. Reuse `listCompareSelectionOptions(tenantId)` or the same underlying builder: tenant-owned usable configured links only; omit ambiguous duplicate provider/model pairs; derive effort levels from `supportedReasoningEfforts(link.config)`. The server's existing capability check is authoritative. Do not add a global model catalogue, infer support from a protocol-compatible URL, query a live provider, download a model, or introduce new providers/credentials. Serialize only the DTO fields; no key, base URL, headers or credential status internals.

The list is advisory. Re-resolve the exact pair against the requesting tenant at inference time. Removal or configuration changes after discovery must not cause automatic substitution.

### Execute exactly one selected pair

`POST /api/v1/research/cascade/selected` — authenticated; same existing cascade rate-limit bucket and ceiling.

```ts
interface SelectedCascadeRequest {
  prompt: string; // same 1..4000 constraint
  selection: {
    provider: string;
    model: string;
    reasoningEffort?: ReasoningEffort;
  };
  confidenceThreshold?: number; // same optional constraint; no escalation
  secondOpinion?: false;       // omitted/false accepted; true rejected
  budgetUsdCap?: number;       // existing constraint/semantics, no increased cap
}

interface SelectedCascadeResult extends TenantCascadeResult {
  selection: SelectedCascadeRequest["selection"];
}
```

`selection` is required and its object is strict; reject null, arrays, unknown fields, empty/invalid provider/model, and unsupported efforts with HTTP `400`. Accept only one exact eligible tenant-owned provider/model pair. Existing `resolveModelSelections(links, [selection], 1)` provides the relevant exact-pair and effort validation; API owner may reuse the narrow resolver without invoking Compare. No new company binding, DB schema, stored preference, identity or phone credential is needed.

Use the existing tool-free, single-turn cascade candidate execution with that selected link's `aiConfigOverride`, the existing output-token default, and optional supported effort. Do not invoke Compare, synthesis, another provider/model, confidence-based escalation or a second opinion. An omitted effort preserves the provider default; an explicit effort is never silently dropped. A provider failure remains an error under the existing error mapping and does not trigger fallback. Standard adapter transport behavior remains unchanged; this contract promises one selected candidate/agent-turn invocation, not that a vendor will see exactly one HTTP attempt.

On HTTP `200`, preserve all `TenantCascadeResult` fields. Add the accepted `selection` echo, with effort absent when omitted. Top-level `provider`/`model` and the sole attempt must match it; `attempts.length === 1` and `escalated === false`. Keep existing confidence, cost, rationale and stopped-reason calculation; do not add a new stopped-reason enum for this feature. The selected path is still a paid inference surface when used with a real configured provider; this proposal authorizes no live calls.

Reject an unavailable/ambiguous/cross-tenant pair or unsupported effort **before** calling any inference runner. Keep existing authentication `401`, rate-limit `429`, and provider-error handling. A `400` selection error must not imply that the user's credential needs replacement; mobile maps it to a localizable unavailable-selection message. Do not return raw credential/provider diagnostic text as a UI message.

## Compatibility and default behavior

- Keep the existing `POST /research/cascade` handler/DTO/service branch behavior unchanged. Existing mobile/CLI/web callers continue automatic mode with their current body and result.
- Selected requests use the new path rather than merely adding a field to the old path. The current old schema strips unknown keys; an old server could otherwise ignore `selection` and spend on an automatic model. An old server's `404` on the new path safely avoids that downgrade.
- New mobile initially offers **Automatic**. Expose explicit options only after successful discovery of `selectionContract: "exact-single-v1"`. Discovery failure or empty options retains Automatic availability; it does not claim explicit support.
- After an explicit selection, a `404`, `400`, provider failure or response/selection mismatch shows an error and preserves the prompt/choice. Never retry that request through automatic cascade without a new explicit user action.
- The mobile UI may validate the selected response echo and actual provider/model/attempt before presenting selected success. A mismatch cannot undo an already-dispatched request; it must be reported as a protocol failure, never hidden by an automatic retry.
- The API owner must confirm actual Express route registration and order. Existing authenticated GET `/:id` must not swallow the new fixed paths. No deploy/remote CI is part of this proposal.

## Required acceptance tests

All initial tests use synthetic links and an injected/mocked inference runner; no provider credentials, network inference or production DB mutation.

1. **Legacy parity:** old request bodies retain identical response/default/routing behavior; existing cascade tests pass unchanged. Neither new endpoint changes Compare or workflow-run contracts.
2. **Metadata boundary:** tenant-scoped options, empty list, deterministic order, duplicate-pair exclusion, no secrets/endpoint fields, `private, no-store`, and zero inference calls.
3. **Exact selection:** choose a non-default configured pair; assert the exact config override, one selected candidate invocation, no synthesis/fallback, echoed pair, one attempt and no escalation. Include two providers sharing the same model ID.
4. **Effort:** omit effort and preserve provider defaults; forward each advertised supported level unchanged; reject unsupported provider/model/base-URL/effort combinations before inference, using existing positive capability profiles only.
5. **Rejected input:** missing/null/array selection, extra selection keys, unknown/cross-tenant/revoked/ambiguous pair, and `secondOpinion: true` all reject without a runner call.
6. **Discovery race:** discover an option, remove or change it before submit, then reject without substituting another pair.
7. **Failure and spend:** selected runner failure/429/timeout retains error semantics and never dispatches another candidate. Existing limits and token settings are preserved; synthetic accounting reports actual returned cost without asserting a new hard pre-call cap.
8. **HTTP wiring:** real local Express/auth boundary with synthetic tenant configuration; expected endpoints, DTOs and rate-limit bucket; old-server unsupported-path `404` causes zero automatic cascade calls.
9. **Mobile adapter/UI (later):** Automatic unchanged; exact selected POST/echo validation; consent/offline blocking before AI dispatch; preserve prompt/choice on failure; no automatic retry; same-frame double-tap and auth/unmount races; localizable errors/accessibility.
10. **Regression:** API typecheck and only affected cascade/selection/effort/router tests; mobile focused adapter/chat/session/locale tests and TypeScript after its later implementation. Native/live-provider/IAP acceptance remains separate.

## Size and decision requested from API owner

Expected scope: two additive routes, one small DTO, and a narrow explicit-selection branch reusing existing tenant resolution/candidate execution. No new provider, permanent credential, database migration, queue, Compare lifecycle or infrastructure. If reuse requires a wider orchestration rewrite, stop and report the exact gap before implementation.

Please confirm endpoint/field names, exact-selection/no-fallback semantics, options provenance, result echo, validation/error status, and whether the existing runner can enforce this scope. This document is a contract proposal; backend implementation and mobile UI follow their respective owners' next authorized steps.
