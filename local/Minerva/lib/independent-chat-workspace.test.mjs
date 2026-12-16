import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, rmdir, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const subject = await jiti.import("./independent-chat-workspace.ts");

async function fixture(run) {
  const temp = await mkdtemp(join(tmpdir(), "minerva-independent-chat-"));
  const root = join(temp, "系统分配 (测试)");
  const outside = join(temp, "project");
  await mkdir(outside);
  await writeFile(join(outside, "existing.txt"), "preserve");
  try { await run({ temp, root, outside }); }
  finally {
    const resolved = await realpath(temp);
    const within = relative(await realpath(tmpdir()), resolved);
    assert.ok(!isAbsolute(within) && !within.startsWith("..") && basename(resolved).startsWith("minerva-independent-chat-"));
    await rm(resolved, { recursive: true, force: true });
  }
}

test("independent directories are unique; allocation metadata never appears among chat files", () => fixture(async ({ root }) => {
  const first = await subject.createIndependentChatWorkspace(root);
  const second = await subject.createIndependentChatWorkspace(root);
  assert.notEqual(first, second);
  assert.deepEqual(await readdir(first), []);
  assert.deepEqual(await readdir(second), []);
  const result = await subject.withIndependentChatWorkspace(first, async (cwd, claim) => {
    assert.equal(cwd, first);
    await claim("chat-1");
    return cwd;
  }, root);
  assert.equal(result, first);
  const record = JSON.parse(await readFile(join(root, ".workspaces", basename(first) + ".json"), "utf8"));
  assert.equal(record.kind, "independent");
  assert.equal(record.sessionId, "chat-1");
}));

test("client-selected project folders, unissued directories and claimed allocations get fresh directories", () => fixture(async ({ root, outside }) => {
  const issued = await subject.createIndependentChatWorkspace(root);
  await subject.withIndependentChatWorkspace(issued, async (_, claim) => claim("already-used"), root);
  const unissued = join(root, randomUUID());
  await mkdir(unissued);
  for (const requested of [outside, unissued, issued, "relative/folder", undefined]) {
    const actual = await subject.withIndependentChatWorkspace(requested, async (cwd, claim) => { await claim(randomUUID()); return cwd; }, root);
    assert.notEqual(actual, requested);
    assert.equal(relative(await realpath(root), actual), basename(actual));
  }
  assert.equal(await readFile(join(outside, "existing.txt"), "utf8"), "preserve");
}));

test("a junction cannot redirect the independent cwd outside its allocated root", () => fixture(async ({ root, outside }) => {
  const issued = await subject.createIndependentChatWorkspace(root);
  await rmdir(issued);
  await symlink(outside, issued, process.platform === "win32" ? "junction" : "dir");
  try {
    const actual = await subject.withIndependentChatWorkspace(issued, async (cwd, claim) => { await claim("safe-chat"); return cwd; }, root);
    assert.notEqual(actual, await realpath(outside));
    assert.notEqual(actual, issued);
  } finally { await unlink(issued); }
}));

test("concurrent creation requests never bind two chats to the same reserved directory", () => fixture(async ({ root }) => {
  const issued = await subject.createIndependentChatWorkspace(root);
  const created = await Promise.all(["chat-a", "chat-b"].map((id) => subject.withIndependentChatWorkspace(issued, async (cwd, claim) => { await claim(id); return cwd; }, root)));
  assert.notEqual(created[0], created[1]);
}));

test("startup failure releases the reservation lock without losing existing chat files", () => fixture(async ({ root }) => {
  const issued = await subject.createIndependentChatWorkspace(root);
  await writeFile(join(issued, "draft.txt"), "keep draft");
  await assert.rejects(subject.withIndependentChatWorkspace(issued, async () => { throw new Error("startup failed"); }, root), /startup failed/);
  assert.equal(await subject.withIndependentChatWorkspace(issued, async (cwd, claim) => { await claim("retry"); return cwd; }, root), issued);
  assert.equal(await readFile(join(issued, "draft.txt"), "utf8"), "keep draft");
}));

test("revalidates the folder after waiting for the allocation lock", () => fixture(async ({ temp, root, outside }) => {
  const issued = await subject.createIndependentChatWorkspace(root);
  const stub = join(temp, "lock-stub.mjs");
  await writeFile(stub, `export default { lock: async () => {
    await globalThis.__independentLockAttack(); return async () => {};
  } };`);
  const isolated = createJiti(import.meta.url, { alias: { "proper-lockfile": stub }, moduleCache: false });
  const attacked = await isolated.import("./independent-chat-workspace.ts");
  const previous = globalThis.__independentLockAttack;
  let swapped = false;
  globalThis.__independentLockAttack = async () => {
    if (swapped) return;
    swapped = true;
    await rmdir(issued);
    await symlink(outside, issued, process.platform === "win32" ? "junction" : "dir");
  };
  try {
    const result = await attacked.withIndependentChatWorkspace(issued, async (cwd) => cwd, root);
    assert.notEqual(await realpath(result), await realpath(outside));
  } finally { globalThis.__independentLockAttack = previous; if (swapped) await unlink(issued); }
}));

test("file roots reject corrupt records, redirected directories and non-directory allocations", () => fixture(async ({ root, outside }) => {
  const valid = await subject.createIndependentChatWorkspace(root);
  const corrupt = await subject.createIndependentChatWorkspace(root);
  await writeFile(join(root, ".workspaces", basename(corrupt) + ".json"), "null");
  const file = await subject.createIndependentChatWorkspace(root);
  await rmdir(file); await writeFile(file, "not a directory");
  const redirected = await subject.createIndependentChatWorkspace(root);
  await rmdir(redirected);
  await symlink(outside, redirected, process.platform === "win32" ? "junction" : "dir");
  try {
    assert.deepEqual(await subject.independentChatFileRoots(root), [valid]);
    const actual = await subject.withIndependentChatWorkspace(file, async (cwd) => cwd, root);
    assert.notEqual(actual, file);
  } finally { await unlink(redirected); }
}));
