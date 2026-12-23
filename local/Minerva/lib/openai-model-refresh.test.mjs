import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { refreshOpenAIModelCatalogs, resolveCatalogModel } = await jiti.import("./openai-model-refresh.ts");
const { loadModelsWithCache, invalidateModelsCache } = await jiti.import("./models-cache.ts");

test.beforeEach(() => {
  globalThis.__piOpenAIModelRefresh = undefined;
  globalThis.__piOpenAIRuntimeRefresh = undefined;
  invalidateModelsCache();
});

function fakeRuntime(store = new Map()) {
  const models = new Map();
  const calls = [];
  return {
    calls, models,
    hasConfiguredAuth: provider => provider === "openai",
    getModel: (provider, id) => models.get(`${provider}/${id}`),
    refresh: async options => {
      calls.push(options);
      if (!options.allowNetwork) {
        for (const [key, value] of store) models.set(key, value);
      } else {
        store.set("openai/gpt-6.1-sol", { id: "gpt-6.1-sol", provider: "openai" });
      }
      return { aborted: false, errors: new Map() };
    },
  };
}

test("fetches only configured OpenAI providers and restores the published result", async () => {
  const runtime = fakeRuntime();
  await refreshOpenAIModelCatalogs(runtime, "/agent");
  const network = runtime.calls.filter(call => call.allowNetwork);
  assert.equal(network.length, 1);
  assert.deepEqual(network[0].providers, ["openai"]);
  assert.ok(runtime.getModel("openai", "gpt-6.1-sol"));
  await refreshOpenAIModelCatalogs(runtime, "/agent");
  assert.equal(runtime.calls.filter(call => call.allowNetwork).length, 1);
});

test("shares network work across runtimes but restores each runtime separately", async () => {
  const store = new Map();
  const first = fakeRuntime(store);
  const second = fakeRuntime(store);
  await Promise.all([
    refreshOpenAIModelCatalogs(first, "/shared"),
    refreshOpenAIModelCatalogs(second, "/shared"),
  ]);
  assert.equal([...first.calls, ...second.calls].filter(call => call.allowNetwork).length, 1);
  assert.ok(first.getModel("openai", "gpt-6.1-sol"));
  assert.ok(second.getModel("openai", "gpt-6.1-sol"));
});

test("isolates independent agent directories", async () => {
  const first = fakeRuntime();
  const second = fakeRuntime();
  await refreshOpenAIModelCatalogs(first, "/first");
  await refreshOpenAIModelCatalogs(second, "/second");
  assert.equal([...first.calls, ...second.calls].filter(call => call.allowNetwork).length, 2);
});

test("cache restoration on the same runtime cannot cancel a pending network refresh", async () => {
  const runtime = fakeRuntime();
  const original = runtime.refresh;
  let finishNetwork;
  let markStarted;
  let active = false;
  const started = new Promise(resolve => { markStarted = resolve; });
  const held = new Promise(resolve => { finishNetwork = resolve; });
  runtime.refresh = async options => {
    if (options.allowNetwork) {
      active = true;
      markStarted();
      await held;
      active = false;
    } else assert.equal(active, false, "SDK offline refresh would cancel the network fetch");
    return original(options);
  };
  const first = refreshOpenAIModelCatalogs(runtime, "/one-runtime");
  await started;
  const second = refreshOpenAIModelCatalogs(runtime, "/one-runtime");
  await new Promise(resolve => setImmediate(resolve));
  finishNetwork();
  await Promise.all([first, second]);
  assert.equal(runtime.calls.filter(call => call.allowNetwork).length, 1);
  assert.ok(runtime.getModel("openai", "gpt-6.1-sol"));
});

test("bounds a stalled SDK call and backs off even for a forced missing-model lookup", async () => {
  const runtime = fakeRuntime();
  const originalRefresh = runtime.refresh;
  let refreshSignal;
  runtime.refresh = options => {
    if (!options.allowNetwork) return originalRefresh(options);
    runtime.calls.push(options);
    refreshSignal = options.signal;
    return new Promise(() => {});
  };
  await refreshOpenAIModelCatalogs(runtime, "/timeout", { timeoutMs: 10 });
  assert.equal(refreshSignal.aborted, true);
  assert.equal(await resolveCatalogModel(runtime, "openai", "missing", "/timeout"), undefined);
  assert.equal(runtime.calls.filter(call => call.allowNetwork).length, 1);
});

test("returned SDK errors preserve local models and trigger failure backoff", async () => {
  const runtime = fakeRuntime();
  runtime.models.set("openai/old", { id: "old", provider: "openai" });
  const original = runtime.refresh;
  runtime.refresh = async options => {
    if (!options.allowNetwork) return original(options);
    runtime.calls.push(options);
    return { aborted: false, errors: new Map([["openai", new Error("offline")]]) };
  };
  await refreshOpenAIModelCatalogs(runtime, "/failed");
  await refreshOpenAIModelCatalogs(runtime, "/failed", { force: true });
  assert.ok(runtime.getModel("openai", "old"));
  assert.equal(runtime.calls.filter(call => call.allowNetwork).length, 1);
});

test("PI_OFFLINE permits cache restoration without network calls", async () => {
  const prior = process.env.PI_OFFLINE;
  process.env.PI_OFFLINE = "1";
  try {
    const runtime = fakeRuntime(new Map([["openai/cached", { id: "cached", provider: "openai" }]]));
    await refreshOpenAIModelCatalogs(runtime, "/offline", { force: true });
    assert.ok(runtime.getModel("openai", "cached"));
    assert.equal(runtime.calls.filter(call => call.allowNetwork).length, 0);
  } finally {
    if (prior === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = prior;
  }
});

test("resolves a new model in an old runtime without resetting or changing existing models", async () => {
  const runtime = fakeRuntime();
  const old = { id: "old", provider: "openai" };
  runtime.models.set("openai/old", old);
  assert.deepEqual(await resolveCatalogModel(runtime, "openai", "gpt-6.1-sol", "/old-session"),
    { id: "gpt-6.1-sol", provider: "openai" });
  assert.equal(runtime.getModel("openai", "old"), old);
  runtime.calls.length = 0;
  assert.equal(await resolveCatalogModel(runtime, "openai", "old", "/old-session"), old);
  assert.equal(runtime.calls.length, 0);
});

test("does not start upstream refreshes for unrelated providers", async () => {
  const runtime = fakeRuntime();
  await resolveCatalogModel(runtime, "custom", "missing", "/custom");
  assert.equal(runtime.calls.length, 1);
  assert.equal(runtime.calls[0].allowNetwork, false);
  assert.deepEqual(runtime.calls[0].providers, ["custom"]);
});

test("a successful refresh invalidates the Web selector cache", async () => {
  const data = id => ({ models: {}, modelList: [{ id }], thinkingLevels: {}, thinkingLevelMaps: {}, thinkingLevelPins: {}, defaultModel: null });
  await loadModelsWithCache("/cache", async () => data("old"));
  await refreshOpenAIModelCatalogs(fakeRuntime(), "/cache-agent");
  const refreshed = await loadModelsWithCache("/cache", async () => data("new"));
  assert.equal(refreshed.modelList[0].id, "new");
});
