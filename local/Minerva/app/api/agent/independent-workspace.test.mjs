import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const temp = await mkdtemp(join(tmpdir(), "minerva-independent-api-"));
const stub = join(temp, "fake-rpc.mjs");
await writeFile(stub, `export async function startRpcSession(key, file, cwd, options) { return globalThis.__independentTestRpc(key, cwd, options, file); }
export function getRpcSession(id) { return globalThis.__independentTestSessions.get(id); }`);
const jiti = createJiti(import.meta.url, { alias: { "@/lib/rpc-manager": stub, "@": process.cwd() }, moduleCache: false });
const store = await jiti.import("../../../lib/minerva-project-store.ts");
const workspace = await jiti.import("../../../lib/independent-chat-workspace.ts");
const reader = await jiti.import("../../../lib/session-reader.ts");
const { POST } = await jiti.import("./new/route.ts");
const { POST: allocate } = await jiti.import("../default-cwd/route.ts");
const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
const oldRpc = globalThis.__independentTestRpc;
const oldSessions = globalThis.__independentTestSessions;
globalThis.__independentTestSessions = new Map();
process.env.PI_CODING_AGENT_DIR = join(temp, "agent");
const calls = [];
globalThis.__independentTestRpc = async (_, cwd, options) => {
  const id = `chat-${calls.length + 1}`;
  calls.push({ id, cwd, options });
  const session = { cwd, isAlive: () => true, send: async () => ({ model: { id: "test-model", provider: "test" } }), shutdown: async () => {} };
  globalThis.__independentTestSessions.set(id, session);
  return { realSessionId: id, session };
};
const request = (body) => POST(new Request("http://localhost/api/agent/new", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "ensure_session", ...body }) }));

test.after(async () => {
  if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
  globalThis.__independentTestRpc = oldRpc;
  globalThis.__independentTestSessions = oldSessions;
  const resolved = await realpath(temp);
  const within = relative(await realpath(tmpdir()), resolved);
  assert.ok(!isAbsolute(within) && !within.startsWith("..") && basename(resolved).startsWith("minerva-independent-api-"));
  await rm(resolved, { recursive: true, force: true });
});

test("new independent chats ignore arbitrary client cwd and report the actual server directory", async () => {
  const existing = join(temp, "legacy-folder");
  await mkdir(existing); await writeFile(join(existing, "old.txt"), "unchanged");
  const response = await request({ cwd: existing, minervaProjectId: null });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.notEqual(body.cwd, existing);
  assert.equal(body.cwd, calls.at(-1).cwd);
  assert.equal((await store.readProjectIndex()).sessionProjects[body.sessionId], null);
  assert.equal(await readFile(join(existing, "old.txt"), "utf8"), "unchanged");
});

test("repeated ensure_session requests reuse the same chat and keep draft files", async () => {
  const allocation = await allocate(new Request("http://localhost/api/default-cwd?independent=1", { method: "POST" }));
  const { cwd } = await allocation.json();
  await writeFile(join(cwd, "draft.txt"), "attachment");
  const first = await request({ cwd, minervaProjectId: null });
  const firstBody = await first.json();
  assert.equal(firstBody.cwd, cwd);
  const before = calls.length;
  const second = await request({ cwd, minervaProjectId: null });
  const secondBody = await second.json();
  assert.equal(secondBody.cwd, cwd);
  assert.equal(secondBody.sessionId, firstBody.sessionId);
  assert.equal(calls.length, before);
  assert.equal(await readFile(join(cwd, "draft.txt"), "utf8"), "attachment");
});

test("a get_state failure closes the incomplete runtime and permits retry in the draft directory", async () => {
  const cwd = await workspace.createIndependentChatWorkspace();
  await writeFile(join(cwd, "draft.txt"), "preserve attachment");
  const normalRpc = globalThis.__independentTestRpc;
  let closed = false;
  globalThis.__independentTestRpc = async () => ({ realSessionId: "failed-start", session: {
    send: async () => { throw new Error("get_state failed"); }, shutdown: async () => { closed = true; },
  } });
  try {
    assert.equal((await request({ cwd })).status, 500);
    assert.equal(closed, true);
    const record = JSON.parse(await readFile(join(workspace.independentChatRoot(), ".workspaces", basename(cwd) + ".json"), "utf8"));
    assert.equal(record.sessionId, undefined);
  } finally { globalThis.__independentTestRpc = normalRpc; }
  const retry = await request({ cwd });
  assert.equal((await retry.json()).cwd, cwd);
  assert.equal(await readFile(join(cwd, "draft.txt"), "utf8"), "preserve attachment");
});

test("concurrent ensure_session retries create exactly one runtime", async () => {
  const cwd = await workspace.createIndependentChatWorkspace();
  const before = calls.length;
  const responses = await Promise.all(Array.from({ length: 4 }, () => request({ cwd })));
  const bodies = await Promise.all(responses.map((response) => {
    assert.equal(response.status, 200);
    return response.json();
  }));
  assert.equal(new Set(bodies.map((body) => body.sessionId)).size, 1);
  assert.equal(calls.length, before + 1);
  assert.ok(bodies.every((body) => body.cwd === cwd));
});

test("an unpersisted runtime lost on restart is recreated in the original draft folder", async () => {
  const cwd = await workspace.createIndependentChatWorkspace();
  const first = await (await request({ cwd })).json();
  globalThis.__independentTestSessions.delete(first.sessionId);
  const secondResponse = await request({ cwd });
  assert.equal(secondResponse.status, 200);
  const second = await secondResponse.json();
  assert.equal(second.cwd, cwd);
  assert.notEqual(second.sessionId, first.sessionId);
});

test("a bound chat cannot be reused after its runtime changes to an unrelated folder", async () => {
  const cwd = await workspace.createIndependentChatWorkspace();
  const first = await (await request({ cwd })).json();
  const runtime = globalThis.__independentTestSessions.get(first.sessionId);
  runtime.cwd = temp;
  const before = calls.length;
  assert.equal((await request({ cwd })).status, 409);
  assert.equal(calls.length, before);
});

test("a persisted chat resumes its original session after restart instead of creating a duplicate", async () => {
  const cwd = await workspace.createIndependentChatWorkspace();
  const first = await (await request({ cwd })).json();
  globalThis.__independentTestSessions.delete(first.sessionId);
  const folder = join(process.env.PI_CODING_AGENT_DIR, "sessions", "saved-draft");
  await mkdir(folder, { recursive: true });
  const file = join(folder, "saved.jsonl");
  await writeFile(file, JSON.stringify({ type: "session", version: 3, id: first.sessionId, cwd, timestamp: new Date().toISOString() }) + "\n");
  reader.cacheSessionPath(first.sessionId, file);
  const normalRpc = globalThis.__independentTestRpc;
  let resumed = false;
  globalThis.__independentTestRpc = async (key, directory, options, sessionFile) => {
    assert.equal(key, first.sessionId);
    assert.equal(sessionFile, file);
    assert.equal(directory, cwd);
    resumed = true;
    return { realSessionId: key, session: { send: async () => ({ model: { id: "saved-model", provider: "test" } }), shutdown: async () => {} } };
  };
  try {
    const response = await request({ cwd });
    assert.equal(response.status, 200);
    const second = await response.json();
    assert.equal(second.sessionId, first.sessionId);
    assert.equal(second.cwd, cwd);
    assert.equal(resumed, true);
    await writeFile(file, JSON.stringify({ type: "session", version: 3, id: first.sessionId, cwd: temp }) + "\n");
    resumed = false;
    assert.equal((await request({ cwd })).status, 409);
    assert.equal(resumed, false);
  } finally { globalThis.__independentTestRpc = normalRpc; }
});

test("independent creation works without cwd; malformed requests fail before runtime creation", async () => {
  assert.equal((await request({ minervaProjectId: null })).status, 200);
  const before = calls.length;
  assert.equal((await request({ cwd: 42 })).status, 400);
  assert.equal((await request({ minervaProjectId: 42 })).status, 400);
  for (const malformed of [null, [], 42]) {
    assert.equal((await POST(new Request("http://localhost/api/agent/new", { method: "POST", body: JSON.stringify(malformed) }))).status, 400);
  }
  assert.equal(calls.length, before);
});

test("project chats keep their registered directory and cannot substitute an unrelated cwd", async () => {
  const folder = join(temp, "project");
  const other = join(temp, "other");
  await mkdir(folder); await mkdir(other);
  const { project } = await store.createProject({ folderPath: folder });
  const response = await request({ cwd: folder, minervaProjectId: project.id });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.cwd, await realpath(folder));
  assert.equal((await store.readProjectIndex()).sessionProjects[body.sessionId], project.id);
  const before = calls.length;
  assert.equal((await request({ cwd: other, minervaProjectId: project.id })).status, 409);
  assert.equal(calls.length, before);
  assert.equal((await store.readProjectIndex()).sessionProjects[body.sessionId], project.id);
  assert.equal(await realpath(workspace.independentChatRoot()), await realpath(join(temp, "agent", "minerva-chats")));
});
