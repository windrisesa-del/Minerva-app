import assert from "node:assert/strict";
import { mkdtemp, mkdir, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const store = await jiti.import("../../../lib/minerva-project-store.ts");
const { POST } = await jiti.import("./[id]/route.ts");

async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "minerva-project-admission-"));
  const folder = join(root, "folder");
  const moved = join(root, "moved");
  await mkdir(folder); await mkdir(moved);
  const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
  const oldRegistry = globalThis.__piSessions;
  process.env.PI_CODING_AGENT_DIR = root;
  let calls = 0;
  const runtime = { cwd: folder, isAlive: () => true, isRunning: () => false,
    send: async (body) => { calls++; return ["fork", "clone"].includes(body.type) ? { newSessionId: body.type + "-child" } : { ok: true }; } };
  globalThis.__piSessions = new Map([["root", runtime]]);
  try {
    const { project } = await store.createProject({ folderPath: folder });
    await store.assignSessionProject("root", project.id);
    const send = (type) => POST(new Request("http://localhost/api/agent/root", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type }) }), { params: Promise.resolve({ id: "root" }) });
    await run({ project, send, folder, moved, calls: () => calls });
  } finally {
    globalThis.__piSessions = oldRegistry;
    if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
    await unlink(join(root, "minerva-projects.json"));
    await rmdir(folder); await rmdir(moved); await rmdir(root);
  }
}

test("archived project rejects direct task requests but keeps state and abort available", () => fixture(async ({ project, send, calls }) => {
  await store.updateProject(project.id, { archived: true });
  for (const type of ["prompt", "bash", "compact", "fork", "clone"]) {
    const response = await send(type);
    const body = await response.json();
    assert.equal(response.status, 409);
    assert.match(body.error, /归档/);
    if (type === "prompt") assert.equal(body.accepted, false);
  }
  assert.equal(calls(), 0);
  assert.equal((await send("get_state")).status, 200);
  assert.equal((await send("abort")).status, 200);
}));

test("relocated project's old session cannot silently run in the previous folder", () => fixture(async ({ project, send, moved, calls }) => {
  await store.updateProject(project.id, { folderPath: moved });
  const response = await send("prompt");
  assert.match((await response.json()).error, /重新定位/);
  assert.equal(calls(), 0);
}));

test("both fork and clone inherit the project of the source session", () => fixture(async ({ project, send }) => {
  assert.equal((await send("fork")).status, 200);
  assert.equal((await send("clone")).status, 200);
  const index = await store.readProjectIndex();
  assert.equal(index.sessionProjects["fork-child"], project.id);
  assert.equal(index.sessionProjects["clone-child"], project.id);
}));
