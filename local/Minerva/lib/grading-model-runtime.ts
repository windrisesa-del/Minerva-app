import { createAgentSessionServices, getAgentDir } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { resolve } from "node:path";
import { projectTrustReloadOptions } from "./project-trust";
import { refreshOpenAIModelCatalogs } from "./openai-model-refresh";
import { resolveVisibleModels, selectInitialModelScope } from "./model-scope";
import { getModelsCacheGeneration } from "./models-cache";
import { initializeGradingModelSettings } from "./grading-model-settings";
import { GRADING_ROLES, parseGradingSnapshot, resolveGradingSettings, validateGradingAgent, type GradingModelSnapshot, type GradingRole } from "./grading-model-config";
import { readAssignmentWorkbench, freezeWorkbenchModels } from "./assignment-workbench-store";
import type { RpcSessionStartOptions } from "./rpc-manager";

export interface GradingModelCatalog {
  models: {
    provider: string;
    modelId: string;
    name: string;
    input: ("text" | "image")[];
    thinkingLevels: ReturnType<typeof getSupportedThinkingLevels>;
  }[];
  defaultModel: { provider: string; modelId: string } | null;
}

interface GradingCatalogCacheState {
  entries: Map<string, { data: GradingModelCatalog; generation: number; expiresAt: number }>;
  inFlight: Map<string, { generation: number; promise: Promise<GradingModelCatalog> }>;
}

declare global {
  var __minervaGradingCatalogCache: GradingCatalogCacheState | undefined;
}

const GRADING_CATALOG_TTL_MS = 60_000;
const OPENAI_PROVIDERS = ["openai", "openai-codex"] as const;

function getGradingCatalogCache(): GradingCatalogCacheState {
  if (!globalThis.__minervaGradingCatalogCache) {
    globalThis.__minervaGradingCatalogCache = {
      entries: new Map(),
      inFlight: new Map(),
    };
  }
  return globalThis.__minervaGradingCatalogCache;
}

function catalogCacheKey(cwd: string, agentDir: string): string {
  const normalizedCwd = resolve(cwd);
  const normalizedAgentDir = resolve(agentDir);
  return process.platform === "win32"
    ? `${normalizedCwd.toLowerCase()}\0${normalizedAgentDir.toLowerCase()}`
    : `${normalizedCwd}\0${normalizedAgentDir}`;
}

export function invalidateGradingModelCatalogCache(): void {
  const state = getGradingCatalogCache();
  state.entries.clear();
  state.inFlight.clear();
}

export async function loadGradingModelCatalog(
  cwd: string,
  options: { allowNetworkRefresh?: boolean; bypassCache?: boolean } = {},
): Promise<GradingModelCatalog> {
  const allowNetworkRefresh = options.allowNetworkRefresh ?? true;
  const bypassCache = options.bypassCache ?? false;
  const agentDir = getAgentDir();
  const key = catalogCacheKey(cwd, agentDir);
  const state = getGradingCatalogCache();
  const generation = getModelsCacheGeneration();

  if (!bypassCache) {
    const cached = state.entries.get(key);
    if (cached && cached.generation === generation && cached.expiresAt > Date.now()) {
      return cached.data;
    }
    const existing = state.inFlight.get(key);
    if (existing && existing.generation === generation) {
      return existing.promise;
    }
  }

  const loadPromise = (async (): Promise<GradingModelCatalog> => {
    const trust = projectTrustReloadOptions(cwd, agentDir);
    const services = await createAgentSessionServices({ cwd, agentDir, ...(trust ? { resourceLoaderReloadOptions: trust } : {}) });
    if (allowNetworkRefresh) {
      await refreshOpenAIModelCatalogs(services.modelRuntime, agentDir);
    } else {
      await services.modelRuntime.refresh({ allowNetwork: false, providers: [...OPENAI_PROVIDERS] });
      void refreshOpenAIModelCatalogs(services.modelRuntime, agentDir).catch(() => {});
    }
    const error = services.modelRuntime.getError();
    if (error) throw new Error("模型配置读取失败，请检查设置 → 模型");
    const scope = await resolveVisibleModels(services.modelRuntime, services.settingsManager.getEnabledModels());
    const provider = services.settingsManager.getDefaultProvider();
    const modelId = services.settingsManager.getDefaultModel();
    const selected = selectInitialModelScope(scope, provider && modelId ? { defaultModel: { provider, modelId } } : {}).model ?? scope.visible[0];
    const data: GradingModelCatalog = {
      models: scope.visible.map(model => ({ provider: model.provider, modelId: model.id, name: model.name, input: [...model.input], thinkingLevels: getSupportedThinkingLevels(model) })),
      defaultModel: selected ? { provider: selected.provider, modelId: selected.id } : null,
    };
    if (getModelsCacheGeneration() === generation) {
      state.entries.set(key, { data, generation, expiresAt: Date.now() + GRADING_CATALOG_TTL_MS });
    }
    return data;
  })().finally(() => {
    if (state.inFlight.get(key)?.promise === loadPromise) {
      state.inFlight.delete(key);
    }
  });

  if (!bypassCache) {
    state.inFlight.set(key, { generation, promise: loadPromise });
  }
  return loadPromise;
}

export async function prepareGradingModels(cwd: string): Promise<GradingModelSnapshot> {
  const fastCatalog = await loadGradingModelCatalog(cwd, { allowNetworkRefresh: false });
  const settings = initializeGradingModelSettings(fastCatalog.defaultModel);
  try {
    return resolveGradingSettings(settings, fastCatalog.models);
  } catch {
    const freshCatalog = await loadGradingModelCatalog(cwd, { allowNetworkRefresh: true, bypassCache: true });
    const freshSettings = initializeGradingModelSettings(freshCatalog.defaultModel);
    return resolveGradingSettings(freshSettings, freshCatalog.models);
  }
}

export async function validateGradingSnapshot(cwd: string, value: unknown): Promise<GradingModelSnapshot> {
  const snapshot = parseGradingSnapshot(value);
  const fastCatalog = await loadGradingModelCatalog(cwd, { allowNetworkRefresh: false });
  try {
    for (const role of GRADING_ROLES) validateGradingAgent(role, snapshot.agents[role], fastCatalog.models);
    return snapshot;
  } catch {
    const freshCatalog = await loadGradingModelCatalog(cwd, { allowNetworkRefresh: true, bypassCache: true });
    for (const role of GRADING_ROLES) validateGradingAgent(role, snapshot.agents[role], freshCatalog.models);
    return snapshot;
  }
}

export async function assignmentGradingModels(assignmentId: string, title: string, cwd: string): Promise<GradingModelSnapshot> {
  const existing = (await readAssignmentWorkbench(assignmentId))?.modelSnapshot;
  if (existing) return existing;
  // Legacy imports have no snapshot. Capture once when they next start a worker.
  return freezeWorkbenchModels(assignmentId, title, await prepareGradingModels(cwd));
}

export async function gradingAgentStartOptions(assignmentId: string, title: string, cwd: string, role: GradingRole): Promise<RpcSessionStartOptions> {
  const snapshot = await assignmentGradingModels(assignmentId, title, cwd);
  const agent = snapshot.agents[role];
  return {
    initialModel: { provider: agent.provider, modelId: agent.modelId },
    thinkingLevel: agent.thinkingLevel,
    allowInitialModelFallback: false,
    persistPreferences: false,
    gradingRole: role,
  };
}
