import { writeFile } from "node:fs/promises";

// This snapshot supplies new models when the generated Pi catalog is older or
// the machine is offline. Existing generated entries remain authoritative.
const providers = {
  openai: { api: "openai-responses", baseUrl: "https://api.openai.com/v1" },
  "openai-codex": { api: "openai-codex-responses", baseUrl: "https://chatgpt.com/backend-api" },
};
const snapshot = {};
for (const [provider, expected] of Object.entries(providers)) {
  const response = await fetch(`https://pi.dev/api/models/providers/${provider}`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Catalog ${provider}: HTTP ${response.status}`);
  const body = await response.json();
  const models = Array.isArray(body) ? body : Array.isArray(body.models) ? body.models : Object.values(body);
  const latest = models.filter(model => typeof model?.id === "string" && /^gpt-6(?:[.-]|$)/.test(model.id));
  if (!latest.length) throw new Error(`Catalog ${provider} has no GPT-6 models`);
  for (const model of latest) {
    if (model.provider !== provider || model.api !== expected.api || model.baseUrl !== expected.baseUrl
      || typeof model.name !== "string" || typeof model.reasoning !== "boolean"
      || !Array.isArray(model.input) || !model.input.includes("text")
      || model.input.some(input => input !== "text" && input !== "image")
      || !Number.isFinite(model.contextWindow) || model.contextWindow <= 0
      || !Number.isFinite(model.maxTokens) || model.maxTokens <= 0
      || !["input", "output", "cacheRead", "cacheWrite"].every(key => Number.isFinite(model.cost?.[key]))) {
      throw new Error(`Invalid model configuration: ${provider}/${model.id}`);
    }
  }
  snapshot[provider] = latest.sort((a, b) => a.id.localeCompare(b.id));
}
await writeFile(new URL("../vendor/pi-core/packages/ai/src/providers/openai-latest.json", import.meta.url),
  `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(JSON.stringify(Object.fromEntries(Object.entries(snapshot).map(([provider, models]) => [provider, models.map(m => m.id)]))));
