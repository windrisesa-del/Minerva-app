import type { Api, Model } from "../types.ts";
import snapshot from "./openai-latest.json" with { type: "json" };

/** Fill missing built-in entries without overwriting newer generated metadata. */
export function withLatestOpenAIModels<TApi extends Api>(
	baseline: readonly Model<TApi>[],
	provider: "openai" | "openai-codex",
): Model<TApi>[] {
	const ids = new Set(baseline.map((model) => model.id));
	const additions = snapshot[provider] as unknown as Model<TApi>[];
	return [...baseline, ...additions.filter((model) => !ids.has(model.id))];
}
