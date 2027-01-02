export const RUN_COST_ATTRIBUTION = process.env.EXPO_PUBLIC_RUN_COST_ATTRIBUTION === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";

// Exact public model IDs from #625 MODEL_PRICES. Never echo arbitrary provider strings.
const models = new Set([
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-opus-4-8",
  "claude-opus-4-7",
  "claude-opus-4-6",
  "claude-opus-4-5",
  "claude-opus-4",
  "claude-sonnet-5-5",
  "claude-sonnet-5",
  "claude-sonnet-4",
  "claude-haiku-5-5",
  "claude-haiku-4-5",
  "claude-opus",
  "claude-sonnet",
  "claude-haiku",
  "gpt-4o-mini",
  "gpt-4o",
  "gpt-4-turbo",
  "o1",
  "o1-mini",
  "gemini-1.5-pro",
  "gemini-1.5-flash",
  "gemini-pro",
  "gemini-flash",
  "mistral-large",
  "mistral-medium",
  "mistral-small",
  "llama-3.3-70b",
  "llama-3.1-70b",
  "llama-3.1-8b",
  "llama-3.2-3b",
  "mixtral-8x7b",
  "deepseek-chat",
  "deepseek-reasoner",
  "moonshot-v1",
  "qwen-max",
  "qwen-plus",
  "gpt-oss-120b",
  "glm-4.7-flash",
  "glm-4.5-flash",
  "glm-4.6v-flash",
  "glm-4.7",
  "glm-4.6",
  "gpt-6-sol",
  "gpt-6-luna",
  "gpt-4o-mini-2024-07-18",
  "gemini-3.5-flash-lite",
  "gemini-helium",
  "gemini-4-neon",
  "mistral-large-4-0",
  "mistral-small-latest",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "openai/gpt-6-sol",
  "openai/gpt-6-luna",
  "anthropic/claude-sonnet-5.5",
  "google/gemini-3.5-flash-lite",
  "deepseek-flash",
  "deepseek-v4-pro",
  "kimi-k3.1-pro",
  "kimi-k3",
  "qwen4-max",
  "qwen3.8-max",
  "qwen3.8-flash",
]);

type Source = {
  model: string;
  keySource: "byok-default" | "byok-fallback" | "member" | "unknown";
  payer: "tenant" | "member" | "unknown";
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 3;
}

export function observedSources(value: unknown): Source[] {
  if (!record(value) || value.version !== "run-cost-source.v1" || value.status !== "observed" ||
      !Array.isArray(value.sources) || value.sources.length > 16) return [];
  const rows: Source[] = [];
  for (const source of value.sources) {
    if (!record(source)) return [];
    const { model, keySource, payer } = source;
    if (typeof model !== "string" || (model !== "unknown" && !models.has(model)) ||
        (payer !== "tenant" && payer !== "member" && payer !== "unknown") ||
        (keySource !== "byok-default" && keySource !== "byok-fallback" && keySource !== "member" && keySource !== "unknown") ||
        // EKP-03: a member's key and a member as payer only come together.
        (keySource === "member") !== (payer === "member") ||
        (keySource === "unknown" && (payer !== "unknown" || model === "unknown"))) return [];
    rows.push({ model, keySource, payer });
  }
  return rows;
}
