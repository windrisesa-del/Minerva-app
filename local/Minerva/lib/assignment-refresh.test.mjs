import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { createAssignmentRefreshQueue, assignmentRunsFingerprint } = await createJiti(import.meta.url).import("./assignment-refresh.ts");

test("overlapping completion, focus and manual refresh triggers keep one request plus one fresh trailing read", async () => {
  let release;
  const barrier = new Promise((resolve) => { release = resolve; });
  const reads = [];
  let databaseScore = 0;
  const refresh = createAssignmentRefreshQueue(async (options) => {
    const score = databaseScore;
    if (reads.length === 0) await barrier;
    reads.push({ score, options });
  });
  const first = refresh({ background: true, refreshReport: false });
  databaseScore = 88;
  const completed = refresh({ background: true, refreshReport: true });
  const manual = refresh();
  const focus = refresh({ background: true, refreshReport: false });
  assert.equal(first, completed);
  assert.equal(first, manual);
  release();
  await Promise.all([first, completed, manual, focus]);
  assert.deepEqual(reads, [
    { score: 0, options: { background: true, refreshReport: false } },
    { score: 88, options: { background: false, refreshReport: true } },
  ]);
});

test("a failed refresh does not lock out the next retry", async () => {
  let fail = true;
  let reads = 0;
  const refresh = createAssignmentRefreshQueue(async () => {
    reads++;
    if (fail) throw new Error("offline");
  });
  await assert.rejects(refresh(), /offline/);
  fail = false;
  await refresh();
  assert.equal(reads, 2);
});

test("run completion and progress trigger updates, while list ordering does not", () => {
  const first = { assignmentId: "a", sessionId: "marker-a", running: true, status: "running", completedStudents: 1 };
  const second = { assignmentId: "b", sessionId: "marker-b", running: false, status: "completed", completedStudents: 3 };
  const before = assignmentRunsFingerprint([first, second], []);
  assert.equal(assignmentRunsFingerprint([second, first], []), before);
  assert.notEqual(assignmentRunsFingerprint([{ ...first, running: false, status: "completed" }, second], []), before);
  assert.notEqual(assignmentRunsFingerprint([{ ...first, completedStudents: 2 }, second], []), before);
  assert.notEqual(assignmentRunsFingerprint([first, second], [{ ...first, sessionId: "evaluator-a" }]), before);
  assert.deepEqual(first, { assignmentId: "a", sessionId: "marker-a", running: true, status: "running", completedStudents: 1 });
});
