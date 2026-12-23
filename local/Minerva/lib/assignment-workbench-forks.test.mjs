import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const tempDir = await mkdtemp(join(tmpdir(), "minerva-workbench-forks-"));
process.env.MINERVA_WORKBENCH_STORE_PATH = join(tempDir, "workbenches.json");

const jiti = createJiti(import.meta.url);
const {
  registerWorkbenchSession,
  setWorkbenchCurrentSession,
  findWorkbenchOriginBySessionId,
  registerWorkbenchForkChat,
  readWorkbenchForkChats,
  updateWorkbenchForkChat,
} = await jiti.import("./assignment-workbench-store.ts");

test.after(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

test("registers workbench fork chats, resolves origin recursively, and supports move/rename/archive", async () => {
  const assignmentId = "11111111-1111-4111-8111-111111111111";
  const folderA = "22222222-2222-4222-8222-222222222222";
  const folderB = "33333333-3333-4333-8333-333333333333";

  await registerWorkbenchSession({
    assignmentId,
    title: "函数定义域周测",
    session: { sessionId: "summarizer-1", role: "summarizer", label: "汇总", status: "completed" },
  });
  await setWorkbenchCurrentSession(assignmentId, {
    sessionId: "current-1",
    status: "ready",
    compacted: true,
    createdAt: new Date().toISOString(),
    privacyVersion: 1,
  });

  const originFromCurrent = await findWorkbenchOriginBySessionId("current-1");
  assert.deepEqual(originFromCurrent, { assignmentId, title: "函数定义域周测", kind: "main" });
  assert.equal((await findWorkbenchOriginBySessionId("summarizer-1"))?.kind, "process");
  assert.equal(await findWorkbenchOriginBySessionId("ordinary-chat"), null);

  // First fork registered by rpc-manager (before folderId snapshot), then updated with folderA
  const fork1Initial = await registerWorkbenchForkChat({
    sessionId: "fork-1",
    assignmentId,
    parentSessionId: "current-1",
    sourceTitle: "函数定义域周测",
  });
  assert.equal(fork1Initial.title, "函数定义域周测 · 分支");
  assert.equal(fork1Initial.folderId, undefined);

  const fork1Confirmed = await registerWorkbenchForkChat({
    sessionId: "fork-1",
    assignmentId,
    parentSessionId: "current-1",
    folderId: folderA,
  });
  assert.equal(fork1Confirmed.folderId, folderA);

  // Forking from fork-1 inherits assignmentId and folderA
  const originFromFork = await findWorkbenchOriginBySessionId("fork-1");
  assert.equal(originFromFork?.kind, "fork");
  assert.equal(originFromFork?.assignmentId, assignmentId);
  assert.equal(originFromFork?.folderId, folderA);

  const fork2 = await registerWorkbenchForkChat({
    sessionId: "fork-2",
    assignmentId,
    parentSessionId: "fork-1",
    sourceTitle: originFromFork?.title,
    folderId: originFromFork?.folderId,
  });
  assert.equal(fork2.title, "函数定义域周测 · 分支 2");
  assert.equal(fork2.folderId, folderA);

  // Rename, move to folderB, and archive fork-1
  const updated = await updateWorkbenchForkChat("fork-1", {
    title: "压轴题复盘",
    folderId: folderB,
    archived: true,
  });
  assert.equal(updated?.title, "压轴题复盘");
  assert.equal(updated?.folderId, folderB);
  assert.ok(updated?.archivedAt);

  const all = await readWorkbenchForkChats();
  assert.equal(all.length, 2);
});
