import type { ModelsRefreshOptions } from "@earendil-works/pi-ai";
import { resolve } from "node:path";
import { invalidateModelsCache } from "./models-cache";

const OPENAI_PROVIDERS = ["openai", "openai-codex"];
const REFRESH_INTERVAL_MS = 4 * 60 * 60 * 1000;
const FAILURE_BACKOFF_MS = 60_000;
const REFRESH_TIMEOUT_MS = 5_000;

export interface CatalogRuntime {
  refresh(options?: ModelsRefreshOptions): Promise<unknown>;
  hasConfiguredAuth?(provider: string): boolean;
}

interface RefreshEntry {
  inFlight?: Promise<boolean>;
  nextAttemptAt: number;
  lastAttemptAt: number;
  failed: boolean;
}

declare global {
  var __piOpenAIModelRefresh: Map<string, RefreshEntry> | undefined;
  var __piOpenAIRuntimeRefresh: WeakMap<CatalogRuntime, Promise<void>> | undefined;
}

/** Share persisted catalogs, never cwd-bound runtimes or extension providers. */
export async function refreshOpenAIModelCatalogs(
  runtime: CatalogRuntime,
  agentDir: string,
  options: { providers?: readonly string[]; force?: boolean; timeoutMs?: number } = {},
): Promise<void> {
  const queue = globalThis.__piOpenAIRuntimeRefresh ??= new WeakMap();
  // An SDK cache-only refresh cancels an ongoing refresh of the same provider.
  // Serialize calls on one runtime while still sharing file-backed work across
  // different runtimes and preserving each caller's requested provider set.
  const previous = queue.get(runtime) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(() => refreshCatalogs(runtime, agentDir, options));
  queue.set(runtime, current);
  try {
    await current;
  } finally {
    if (queue.get(runtime) === current) queue.delete(runtime);
  }
}

async function refreshCatalogs(
  runtime: CatalogRuntime,
  agentDir: string,
  options: { providers?: readonly string[]; force?: boolean; timeoutMs?: number } = {},
): Promise<void> {
  const requested = options.providers ?? OPENAI_PROVIDERS;
  // Restore another session's published cache before considering a network call.
  await runtime.refresh({ allowNetwork: false, providers: requested });
  if (process.env.PI_OFFLINE !== undefined) return;

  const providers = [...new Set(requested)].filter(provider => OPENAI_PROVIDERS.includes(provider)
    && runtime.hasConfiguredAuth?.(provider));
  if (!providers.length) return;
  const state = globalThis.__piOpenAIModelRefresh ??= new Map();
  const directoryKey = resolve(agentDir);
  await Promise.all(providers.map(async provider => {
    const key = `${process.platform === "win32" ? directoryKey.toLowerCase() : directoryKey}\0${provider}`;
    let entry = state.get(key);
    const now = Date.now();
    if (!entry) {
      entry = { nextAttemptAt: 0, lastAttemptAt: 0, failed: false };
      state.set(key, entry);
    }
    if (!entry.inFlight && now < entry.nextAttemptAt
      && !(options.force && !entry.failed && now - entry.lastAttemptAt >= FAILURE_BACKOFF_MS)) return;

    if (!entry.inFlight) {
      entry.lastAttemptAt = now;
      const controller = new AbortController();
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const refreshEntry = entry;
      const attempt = Promise.resolve().then(() => runtime.refresh({
        allowNetwork: true,
        providers: [provider],
        force: options.force,
        signal: controller.signal,
      })).then(result => {
        if (controller.signal.aborted) return false;
        if (result && typeof result === "object") {
          if ("aborted" in result && result.aborted) return false;
          if ("errors" in result && result.errors instanceof Map && result.errors.size > 0) return false;
        }
        return true;
      }).catch(() => false);
      const deadline = new Promise<boolean>(finish => {
        timeout = setTimeout(() => { controller.abort(); finish(false); }, options.timeoutMs ?? REFRESH_TIMEOUT_MS);
      });
      refreshEntry.inFlight = Promise.race([attempt, deadline]).then(success => {
        refreshEntry.failed = !success;
        refreshEntry.nextAttemptAt = Date.now() + (success ? REFRESH_INTERVAL_MS : FAILURE_BACKOFF_MS);
        if (success) invalidateModelsCache();
        return success;
      }).finally(() => {
        if (timeout) clearTimeout(timeout);
        refreshEntry.inFlight = undefined;
      });
    }
    await entry.inFlight;
    // A concurrent refresh may have used a different runtime. Read its file cache.
    await runtime.refresh({ allowNetwork: false, providers: [provider] });
  }));
}

/** Resolve new models in a pre-existing session without resetting its history. */
export async function resolveCatalogModel<T extends { id: string; provider: string }>(
  runtime: CatalogRuntime & { getModel(provider: string, modelId: string): T | undefined },
  provider: string,
  modelId: string,
  agentDir: string,
): Promise<T | undefined> {
  let model = runtime.getModel(provider, modelId);
  if (!model) {
    await refreshOpenAIModelCatalogs(runtime, agentDir, { providers: [provider], force: true });
    model = runtime.getModel(provider, modelId);
  }
  return model;
}
