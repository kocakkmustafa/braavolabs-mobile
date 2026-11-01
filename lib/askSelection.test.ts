import { describe, expect, it } from "vitest";
import { AskSelectionProtocolError, AskSelectionUnsupportedError, isAskSelectionAvailable, parseAskOptions, parseAskSelection, parseSelectedAskAnswer } from "./askSelection";

const choice = { provider: "SYNTHETIC_A", model: "shared-model" };
const result = () => ({ answer: "Synthetic answer", ...choice, totalCostUsd: 0.001, selection: { ...choice }, attempts: [{ ...choice }], escalated: false });
describe("Ask exact-single-v1 boundary", () => {
  it("accepts empty options and preserves distinct providers with the same model ID", () => {
    expect(parseAskOptions({ selectionContract: "exact-single-v1", selections: [] }).selections).toEqual([]);
    const options = parseAskOptions({ selectionContract: "exact-single-v1", selections: [
      { ...choice, reasoningEfforts: [] }, { provider: "SYNTHETIC_B", model: choice.model, reasoningEfforts: ["low", "high"] },
    ] }).selections;
    expect(options).toHaveLength(2);
    expect(isAskSelectionAvailable({ ...options[1], reasoningEffort: "high" }, options)).toBe(true);
    expect(isAskSelectionAvailable({ ...choice, reasoningEffort: "high" }, options)).toBe(false);
    expect(isAskSelectionAvailable({ provider: "OTHER", model: choice.model }, options)).toBe(false);
  });
  it.each([null, {}, { selectionContract: "other", selections: [] }])("requires an advertised supported contract: %j", raw => {
    expect(() => parseAskOptions(raw)).toThrow(AskSelectionUnsupportedError);
  });
  it.each([
    undefined, [{}], [{ ...choice, reasoningEfforts: ["ultra"] }], [{ ...choice, reasoningEfforts: ["low", "low"] }],
    [{ ...choice, reasoningEfforts: [] }, { ...choice, reasoningEfforts: [] }], [{ ...choice, model: " x ", reasoningEfforts: [] }],
  ])("does not advertise malformed or ambiguous options %j", selections => {
    expect(() => parseAskOptions({ selectionContract: "exact-single-v1", selections })).toThrow(AskSelectionProtocolError);
  });
  it.each([null, [], { ...choice, credential: "not-allowed" }, { ...choice, reasoningEffort: "ultra" }, { ...choice, provider: " A " }])("refuses invalid request/echo %j", raw => {
    expect(() => parseAskSelection(raw)).toThrow(AskSelectionProtocolError);
  });
  it("validates actual result identity, effort echo and one attempt", () => {
    expect(parseSelectedAskAnswer(result(), choice)).toEqual({ answer: "Synthetic answer", ...choice, totalCostUsd: 0.001, selection: choice });
    const high = { ...choice, reasoningEffort: "high" as const };
    expect(parseSelectedAskAnswer({ ...result(), selection: high }, high).selection).toEqual(high);
  });
  it.each([
    { provider: "OTHER" }, { model: "OTHER" }, { selection: { ...choice, reasoningEffort: "high" } },
    { selection: null }, { attempts: [] }, { attempts: [choice, choice] }, { attempts: [{ ...choice, provider: "OTHER" }] },
    { escalated: true }, { totalCostUsd: -1 }, { totalCostUsd: "0.1" }, { totalCostUsd: Infinity }, { answer: null },
  ])("does not turn a mismatched result into selected success %j", change => {
    expect(() => parseSelectedAskAnswer({ ...result(), ...change }, choice)).toThrow(AskSelectionProtocolError);
  });
});
