import snapshot from "./openai-latest.json" with { type: "json" };
/** Fill missing built-in entries without overwriting newer generated metadata. */
export function withLatestOpenAIModels(baseline, provider) {
    const ids = new Set(baseline.map((model) => model.id));
    const additions = snapshot[provider];
    return [...baseline, ...additions.filter((model) => !ids.has(model.id))];
}
