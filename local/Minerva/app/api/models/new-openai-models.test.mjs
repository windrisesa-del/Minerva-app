import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

test("Web lists new OpenAI models, starts a selected session and switches an existing session without losing messages", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minerva-openai-web-"));
  const previous = { agentDir: process.env.PI_CODING_AGENT_DIR, offline: process.env.PI_OFFLINE };
  let wrapper;
  try {
    process.env.PI_CODING_AGENT_DIR = join(directory, "agent");
    process.env.PI_OFFLINE = "1";
    await mkdir(process.env.PI_CODING_AGENT_DIR);
    const cwd = join(directory, "workspace");
    await mkdir(cwd);
    await writeFile(join(process.env.PI_CODING_AGENT_DIR, "auth.json"), JSON.stringify({
      openai: { type: "api_key", key: "test-only-api-key" },
      "openai-codex": { type: "oauth", access: "test-only-token", refresh: "test-only-refresh", expires: Date.now() + 86_400_000 },
    }));
    await writeFile(join(process.env.PI_CODING_AGENT_DIR, "settings.json"), JSON.stringify({
      defaultProvider: "openai-codex", defaultModel: "gpt-6.1-sol", packages: [],
    }));
    const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
    const { allowFileRoot } = await jiti.import("../../../lib/file-access.ts");
    const { GET } = await jiti.import("./route.ts");
    const { startRpcSession } = await jiti.import("../../../lib/rpc-manager.ts");
    allowFileRoot(cwd);
    const response = await GET(new Request(`http://localhost/api/models?cwd=${encodeURIComponent(cwd)}`));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.modelError, undefined);
    assert.equal(body.modelList.filter(model => /^gpt-6(?:[.-]|$)/.test(model.id)).length, 8);
    assert.deepEqual(body.defaultModel, { provider: "openai-codex", modelId: "gpt-6.1-sol" });
    assert.ok(body.thinkingLevels["openai:gpt-6.1-sol"].includes("high"));
    const started = await startRpcSession("fixture-new-openai", "", cwd, {
      toolNames: [], initialModel: { provider: "openai", modelId: "gpt-6.1-sol" },
      persistPreferences: false,
    });
    wrapper = started.session;
    assert.equal(wrapper.inner.model.id, "gpt-6.1-sol");
    wrapper.inner.sessionManager.appendMessage({ role: "user", content: [{ type: "text", text: "Preserve this fixture message" }], timestamp: 0 });
    // Pi intentionally keeps assistant-free sessions transient until a reply.
    wrapper.inner.sessionManager.appendMessage({
      role: "assistant", content: [{ type: "text", text: "Fixture reply" }],
      api: "openai-responses", provider: "openai", model: "gpt-6.1-sol", stopReason: "stop", timestamp: 1,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    });
    const file = wrapper.inner.sessionFile;
    await wrapper.shutdown();
    const resumed = await startRpcSession(started.realSessionId, file, cwd, { toolNames: [] });
    wrapper = resumed.session;
    const changed = await wrapper.send({ type: "set_model", provider: "openai-codex", modelId: "gpt-6-astra" });
    assert.deepEqual(changed, { id: "gpt-6-astra", provider: "openai-codex" });
    assert.equal(wrapper.inner.sessionFile, file);
    assert.match(await readFile(file, "utf8"), /Preserve this fixture message/);
  } finally {
    await wrapper?.shutdown();
    if (previous.agentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous.agentDir;
    if (previous.offline === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = previous.offline;
    const resolved = await realpath(directory);
    const within = relative(await realpath(tmpdir()), resolved);
    assert.ok(!isAbsolute(within) && !within.startsWith("..") && basename(resolved).startsWith("minerva-openai-web-"));
    await rm(resolved, { recursive: true, force: true });
  }
});
