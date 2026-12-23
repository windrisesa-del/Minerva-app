import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels, InMemoryModelsStore } from "@earendil-works/pi-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { createJiti } from "jiti";

const ids = ["gpt-6-astra", "gpt-6-luna", "gpt-6-sol", "gpt-6.1-sol"];
const emptyCredentials = {
  read: async () => undefined,
  list: async () => [],
  modify: async () => { throw new Error("Test must not write credentials"); },
  delete: async () => { throw new Error("Test must not delete credentials"); },
};

test("installed offline runtime registers new models under their separate native protocols", async () => {
  const runtime = await ModelRuntime.create({
    modelsPath: null, credentials: emptyCredentials, modelsStore: new InMemoryModelsStore(), allowModelNetwork: false,
  });
  assert.equal(runtime.getError(), undefined);
  for (const provider of ["openai", "openai-codex"]) {
    for (const id of ids) {
      const model = runtime.getModel(provider, id);
      assert.ok(model, `${provider}/${id}`);
      assert.equal(model.api, provider === "openai" ? "openai-responses" : "openai-codex-responses");
      assert.equal(model.baseUrl, provider === "openai" ? "https://api.openai.com/v1" : "https://chatgpt.com/backend-api");
      assert.deepEqual(model.input, ["text", "image"]);
      assert.ok(getSupportedThinkingLevels(model).includes("high"));
      assert.ok(model.maxTokens > 0 && model.maxTokens <= model.contextWindow);
    }
  }
});

test("snapshot does not override a newer generated model definition", async () => {
  const jiti = createJiti(import.meta.url);
  const { withLatestOpenAIModels } = await jiti.import("../vendor/pi-core/packages/ai/src/providers/openai-latest.ts");
  const newer = { id: "gpt-6.1-sol", provider: "openai", contextWindow: 2_000_000 };
  const models = withLatestOpenAIModels([newer], "openai");
  assert.equal(models.find(model => model.id === newer.id), newer);
  assert.equal(models.filter(model => model.id === newer.id).length, 1);
});

test("custom gateway and per-model overrides survive the new native catalog", async () => {
  const directory = await mkdtemp(join(tmpdir(), "minerva-openai-models-"));
  try {
    const modelsPath = join(directory, "models.json");
    await writeFile(modelsPath, JSON.stringify({ providers: { openai: {
      baseUrl: "https://gateway.invalid/v1",
      modelOverrides: { "gpt-6.1-sol": { contextWindow: 100_000, maxTokens: 10_000 } },
    } } }));
    const runtime = await ModelRuntime.create({ modelsPath, credentials: emptyCredentials,
      modelsStore: new InMemoryModelsStore(), allowModelNetwork: false });
    assert.equal(runtime.getError(), undefined);
    const model = runtime.getModel("openai", "gpt-6.1-sol");
    assert.equal(model.baseUrl, "https://gateway.invalid/v1");
    assert.equal(model.contextWindow, 100_000);
    assert.equal(model.maxTokens, 10_000);
    assert.equal(runtime.getModel("openai-codex", "gpt-6.1-sol").baseUrl, "https://chatgpt.com/backend-api");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

for (const [providerId, factory, expectedUrl] of [
  ["openai", openaiProvider, "https://api.openai.com/v1/responses"],
  ["openai-codex", openaiCodexProvider, "https://chatgpt.com/backend-api/codex/responses"],
]) {
  test(`${providerId} serializes the new model, reasoning, image and function through its native adapter`, async () => {
    const provider = factory();
    const model = provider.getModels().find(model => model.id === "gpt-6.1-sol");
    const tokenPayload = Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "test-account" } })).toString("base64");
    let requestUrl;
    let payload;
    const stream = provider.streamSimple(model, {
      systemPrompt: "Test fixture",
      messages: [{ role: "user", timestamp: 0, content: [
        { type: "text", text: "Read this image" },
        { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" },
      ] }],
      tools: [{ name: "read_minerva", description: "Test tool", parameters: { type: "object", properties: {} } }],
    }, {
      apiKey: providerId === "openai" ? "test-api-key" : `aaa.${tokenPayload}.bbb`,
      reasoning: "high", maxTokens: 64, maxRetries: 0, timeoutMs: 1_000, transport: "sse",
      onPayload: value => { payload = value; },
      fetch: async input => {
        requestUrl = input instanceof Request ? input.url : String(input);
        return new Response(JSON.stringify({ error: { message: "Deliberate mock response" } }),
          { status: 400, headers: { "Content-Type": "application/json" } });
      },
    });
    await stream.result();
    assert.equal(requestUrl, expectedUrl);
    assert.equal(payload.model, "gpt-6.1-sol");
    assert.equal(payload.reasoning.effort, "high");
    assert.ok(payload.tools.some(tool => tool.name === "read_minerva"));
    assert.ok(payload.input.some(item => Array.isArray(item.content)
      && item.content.some(part => part.type === "input_image")));
  });
}
