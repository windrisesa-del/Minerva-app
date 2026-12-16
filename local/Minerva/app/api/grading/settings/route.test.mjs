import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

test("settings API, immutable assignment choices and real Pi session startup work with isolated offline credentials", async () => {
  const dir = await mkdtemp(join(tmpdir(), "minerva-grading-api-"));
  const envKeys = ["PI_CODING_AGENT_DIR", "PI_OFFLINE", "MINERVA_WORKBENCH_STORE_PATH"];
  const oldEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  let wrapper;
  try {
    process.env.PI_CODING_AGENT_DIR = join(dir, "agent");
    process.env.PI_OFFLINE = "1";
    process.env.MINERVA_WORKBENCH_STORE_PATH = join(dir, "workbenches.json");
    await mkdir(process.env.PI_CODING_AGENT_DIR);
    const cwd = join(dir, "workspace");
    await mkdir(cwd);
    await writeFile(join(process.env.PI_CODING_AGENT_DIR, "auth.json"), JSON.stringify({
      openai: { type: "api_key", key: "test-only-key" },
      "openai-codex": { type: "oauth", access: "test-only-token", refresh: "test-only-refresh", expires: Date.now() + 86400000 },
    }));
    const chatPath = join(process.env.PI_CODING_AGENT_DIR, "settings.json");
    const chatSettings = { defaultProvider: "openai", defaultModel: "gpt-6.1-sol", defaultThinkingLevel: "high", packages: [] };
    await writeFile(chatPath, JSON.stringify(chatSettings));
    const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
    const { GET, PUT, POST } = await jiti.import("./route.ts");
    const { GRADING_ROLES } = await jiti.import("../../../../lib/grading-model-config.ts");
    const { freezeWorkbenchModels } = await jiti.import("../../../../lib/assignment-workbench-store.ts");
    const { gradingAgentStartOptions, validateGradingSnapshot } = await jiti.import("../../../../lib/grading-model-runtime.ts");
    const { startRpcSession } = await jiti.import("../../../../lib/rpc-manager.ts");
    const request = (method, value, headers = {}) => new Request("http://localhost/api/grading/settings", {
      method, headers: { Host: "localhost", "Content-Type": "application/json", ...headers }, body: JSON.stringify(value),
    });
    let response = await GET();
    assert.equal(response.status, 200);
    const first = await response.json();
    assert.deepEqual(first.settings.defaultModel, { provider: "openai", modelId: "gpt-6.1-sol" });
    const settings = structuredClone(first.settings);
    settings.agents.adapter = { model: { provider: "openai-codex", modelId: "gpt-6-sol" }, thinkingLevel: "low" };
    settings.agents.marker = { model: { provider: "openai", modelId: "gpt-6-astra" }, thinkingLevel: "high" };
    settings.agents.evaluator = { model: { provider: "openai", modelId: "gpt-6-luna" }, thinkingLevel: "medium" };
    settings.agents.summarizer = { model: { provider: "openai-codex", modelId: "gpt-6.1-sol" }, thinkingLevel: "medium" };
    response = await PUT(request("PUT", settings));
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    assert.deepEqual((await GET().then(r => r.json())).settings, settings);
    response = await POST(request("POST", {}));
    assert.equal(response.status, 200);
    const snapshot = (await response.json()).snapshot;
    await validateGradingSnapshot(cwd, snapshot);
    const later = structuredClone(settings);
    later.agents.marker.thinkingLevel = "medium";
    assert.equal((await PUT(request("PUT", later))).status, 200);
    assert.equal((await POST(request("POST", {})).then(r => r.json())).snapshot.agents.marker.thinkingLevel, "medium");
    // Even a settings change while files upload must not replace preflight choices.
    await validateGradingSnapshot(cwd, snapshot);
    await freezeWorkbenchModels("fixture-assignment", "Fixture", snapshot);
    for (const role of GRADING_ROLES) {
      const options = await gradingAgentStartOptions("fixture-assignment", "Fixture", cwd, role);
      const agent = snapshot.agents[role];
      assert.equal(options.thinkingLevel, agent.thinkingLevel);
      const started = await startRpcSession(`__new__fixture-${role}`, "", cwd, { ...options, toolNames: [] });
      wrapper = started.session;
      assert.equal(wrapper.inner.model.provider, agent.provider);
      assert.equal(wrapper.inner.model.id, agent.modelId);
      assert.equal(wrapper.inner.thinkingLevel, agent.thinkingLevel);
      await wrapper.shutdown(); wrapper = undefined;
    }
    assert.deepEqual(JSON.parse(await readFile(chatPath, "utf8")), chatSettings);
    const invalid = structuredClone(later);
    invalid.agents.marker.model.modelId = "nonexistent-model";
    assert.equal((await PUT(request("PUT", invalid))).status, 400);
    assert.deepEqual((await GET().then(r => r.json())).settings, later);
    assert.equal((await PUT(request("PUT", later, { Origin: "https://untrusted.example", "Sec-Fetch-Site": "cross-site" }))).status, 403);
    assert.equal((await PUT(request("PUT", later, { "Content-Type": "text/plain" }))).status, 415);
    await assert.rejects(startRpcSession("__new__bad-thinking", "", cwd, {
      toolNames: [], initialModel: { provider: "openai", modelId: "gpt-6.1-sol" }, thinkingLevel: "off", persistPreferences: false, gradingRole: "marker",
    }), /推理强度/);
  } finally {
    await wrapper?.shutdown();
    for (const key of envKeys) {
      if (oldEnv[key] === undefined) delete process.env[key]; else process.env[key] = oldEnv[key];
    }
    assert.ok(basename(dir).startsWith("minerva-grading-api-") && !relative(tmpdir(), dir).startsWith(".."));
    await rm(dir, { recursive: true, force: true });
  }
});
