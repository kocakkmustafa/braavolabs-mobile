import { expect, it } from "vitest";
import { observedSources } from "./costSources";

const read = (model: string) =>
  observedSources({ version: "run-cost-source.v1", status: "observed", sources: [{ model, keySource: "byok-default", payer: "tenant" }] });

it("names the current models and the ended ones of old runs, and no other text", () => {
  const current = ["gpt-6-sol", "gpt-6-luna", "gemini-3.5-flash-lite", "mistral-small-latest", "openai/gpt-oss-120b", "openai/gpt-6-sol", "deepseek-flash", "qwen4-max"];
  const ended = ["gpt-4o", "gemini-1.5-pro", "mistral-large", "llama-3.1-8b", "deepseek-chat", "moonshot-v1", "qwen-max"];
  for (const model of [...current, ...ended]) expect(read(model), model).toEqual([{ model, keySource: "byok-default", payer: "tenant" }]);
  expect(read("gpt-6-sol-private")).toEqual([]);
});
