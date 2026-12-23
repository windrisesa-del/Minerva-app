import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const dir = await mkdtemp(join(tmpdir(), "minerva-grading-models-"));
const previousStore = process.env.MINERVA_WORKBENCH_STORE_PATH;
process.env.MINERVA_WORKBENCH_STORE_PATH = join(dir, "workbenches.json");
const jiti = createJiti(import.meta.url);
const { GRADING_ROLES, initialGradingSettings, parseGradingSettings, parseGradingSnapshot, resolveGradingSettings, validateGradingAgent } = await jiti.import("./grading-model-config.ts");
const { initializeGradingModelSettings, readGradingModelSettings, writeGradingModelSettings } = await jiti.import("./grading-model-settings.ts");
const { freezeWorkbenchModels, registerWorkbenchSession, readAssignmentWorkbench, updateAssignmentWorkbench } = await jiti.import("./assignment-workbench-store.ts");
const { gradingAgentStartOptions } = await jiti.import("./grading-model-runtime.ts");
const ref = { provider: "fixture", modelId: "vision" };
const textRef = { provider: "fixture", modelId: "text" };
const models = [
  { ...ref, name: "Vision", input: ["text", "image"], thinkingLevels: ["off", "low", "medium", "high"] },
  { ...textRef, name: "Text", input: ["text"], thinkingLevels: ["off"] },
];
test.after(async () => {
  if (previousStore === undefined) delete process.env.MINERVA_WORKBENCH_STORE_PATH;
  else process.env.MINERVA_WORKBENCH_STORE_PATH = previousStore;
  assert.ok(basename(dir).startsWith("minerva-grading-models-") && !relative(tmpdir(), dir).startsWith(".."));
  await rm(dir, { recursive: true, force: true });
});

test("grading inherits the chat default once and then saves independently", async () => {
  const path = join(dir, "settings.json");
  const first = initializeGradingModelSettings(ref, path);
  assert.deepEqual(first.defaultModel, ref);
  assert.deepEqual(initializeGradingModelSettings(textRef, path), first);
  first.agents.evaluator.model = textRef;
  writeGradingModelSettings(first, path);
  assert.deepEqual(readGradingModelSettings(path).agents.evaluator.model, textRef);
  assert.deepEqual(initializeGradingModelSettings(null, path), first);
});
test("missing credentials do not persist an empty bootstrap and corrupted files are not overwritten", async () => {
  const path = join(dir, "invalid.json");
  assert.equal(initializeGradingModelSettings(null, path).defaultModel, null);
  assert.equal(readGradingModelSettings(path), null);
  await writeFile(path, "{");
  assert.throws(() => initializeGradingModelSettings(ref, path));
  assert.equal(await readFile(path, "utf8"), "{");
});
test("role overrides resolve all four stages with explicit repeatable reasoning levels", () => {
  const settings = initialGradingSettings(ref);
  settings.agents.evaluator.model = textRef;
  settings.agents.marker.thinkingLevel = "high";
  const snapshot = resolveGradingSettings(settings, models);
  assert.equal(snapshot.agents.adapter.thinkingLevel, "off");
  assert.equal(snapshot.agents.marker.thinkingLevel, "high");
  assert.deepEqual(snapshot.agents.evaluator, { ...textRef, thinkingLevel: "off" });
  assert.equal(snapshot.agents.summarizer.thinkingLevel, "medium");
  assert.equal(parseGradingSnapshot(snapshot).version, 1);
});
test("adapter uses lowest supported effort when a provider cannot turn reasoning off", () => {
  const choices = [{ ...models[0], thinkingLevels: ["high", "medium", "low"] }];
  const snapshot = resolveGradingSettings(initialGradingSettings(ref), choices);
  assert.equal(snapshot.agents.adapter.thinkingLevel, "low");
  assert.equal(snapshot.agents.marker.thinkingLevel, "medium");
});
test("missing models, unsupported image input, unsupported effort and malformed fields fail before inference", () => {
  assert.throws(() => resolveGradingSettings(initialGradingSettings(null), models), /选择模型/);
  assert.throws(() => resolveGradingSettings(initialGradingSettings({ provider: "missing", modelId: "x" }), models), /不可用/);
  assert.throws(() => resolveGradingSettings(initialGradingSettings(textRef), models), /图片/);
  assert.throws(() => validateGradingAgent("marker", { ...ref, thinkingLevel: "max" }, models), /推理强度/);
  const invalid = initialGradingSettings(ref);
  invalid.agents.marker.thinkingLevel = "infinite";
  assert.throws(() => parseGradingSettings(invalid), /推理强度/);
  assert.throws(() => parseGradingSnapshot({ version: 1, capturedAt: "bad", agents: {} }), /无效/);
});
test("simultaneous captures keep the first snapshot, isolate assignments and reject later settings changes", async () => {
  const original = resolveGradingSettings(initialGradingSettings(ref), models);
  const changed = structuredClone(original);
  changed.agents.marker.thinkingLevel = "high";
  const snapshots = await Promise.all([
    freezeWorkbenchModels("job-1", "Fixture", original),
    freezeWorkbenchModels("job-1", "Fixture", changed),
  ]);
  assert.deepEqual(snapshots[0], snapshots[1]);
  snapshots[1].agents.marker.modelId = "mutated-return-value";
  assert.deepEqual((await readAssignmentWorkbench("job-1")).modelSnapshot, original);
  assert.deepEqual(await freezeWorkbenchModels("job-2", "Other", changed), changed);
});
test("worker options and retries use frozen choices without changing chat preferences", async () => {
  for (const role of GRADING_ROLES) {
    const options = await gradingAgentStartOptions("job-1", "Fixture", dir, role);
    const snapshot = (await readAssignmentWorkbench("job-1")).modelSnapshot;
    assert.deepEqual(options.initialModel, ref);
    assert.equal(options.thinkingLevel, snapshot.agents[role].thinkingLevel);
    assert.equal(options.persistPreferences, false);
    assert.equal(options.allowInitialModelFallback, false);
    assert.equal(options.gradingRole, role);
    assert.deepEqual(await gradingAgentStartOptions("job-1", "Fixture", dir, role), options);
  }
});
test("hot-reloaded store modules share the same mutation queue", async () => {
  const reloaded = await createJiti(import.meta.url, { moduleCache: false }).import("./assignment-workbench-store.ts");
  const original = resolveGradingSettings(initialGradingSettings(ref), models);
  const later = structuredClone(original);
  later.agents.marker.thinkingLevel = "high";
  const captured = await Promise.all([
    freezeWorkbenchModels("job-hmr", "Fixture", original),
    reloaded.freezeWorkbenchModels("job-hmr", "Fixture", later),
  ]);
  assert.deepEqual(captured[0], captured[1]);
  assert.equal((await readAssignmentWorkbench("job-hmr")).modelSnapshot.agents.marker.thinkingLevel, "medium");
});
test("model snapshot and stage model provenance survive worker registration, rename, archive and reload", async () => {
  const before = await readAssignmentWorkbench("job-1");
  await registerWorkbenchSession({ assignmentId: "job-1", title: "Fixture", session: {
    sessionId: "fixture-marker", role: "marker", label: "Marker", status: "completed", model: before.modelSnapshot.agents.marker,
  } });
  await updateAssignmentWorkbench("job-1", { title: "Renamed", archived: true });
  const after = await readAssignmentWorkbench("job-1");
  assert.deepEqual(after.modelSnapshot, before.modelSnapshot);
  assert.deepEqual(after.sessions[0].model, before.modelSnapshot.agents.marker);
  assert.ok(after.archivedAt);
});
