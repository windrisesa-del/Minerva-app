import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { assignmentSessionTitle, chunkTranscript, fitTranscriptBlocks, serializeWorkbenchSession } = await jiti
  .import("./assignment-session-finalizer.ts");
const { buildAssignmentRoleHandoff } = await jiti.import("./assignment-session-handoff.ts");

test("handoff attributes results and separates retry history from saved work", () => {
  const sessions = [
    { role: "marker", status: "failed" },
    { role: "marker", status: "completed" },
    { role: "marker", status: "completed" },
  ];
  const facts = {
    processing: { students: [
      { grading_complete: true, evaluation_complete: true },
      { grading_complete: true, evaluation_complete: false },
    ] },
    report: { id: "report-example", status: "completed" },
  };
  const marker = buildAssignmentRoleHandoff("marker", sessions, facts);
  assert.match(marker, /同事 Marker 的交接/);
  assert.match(marker, /2 个会话已完成，1 个会话失败/);
  assert.match(marker, /2 份当前有效提交中，2 份有完整评分/);
  assert.match(buildAssignmentRoleHandoff("evaluator", [], facts), /2 份当前有效提交中，1 份有对应版本的评估回执/);
  assert.match(buildAssignmentRoleHandoff("summarizer", [], facts), /班级报告已保存，报告 ID 为 report-example/);
  assert.match(buildAssignmentRoleHandoff("marker", sessions, {}), /数据库成果暂未核验/);
});

test("serializes a worker session with its role, ids, and message order", () => {
  const parts = serializeWorkbenchSession({
    sessionId: "marker-1",
    role: "marker",
    label: "批改 · 学生甲",
    startedAt: "2026-09-08T08:00:00.000Z",
    status: "completed",
    studentId: "student-1",
    submissionId: "submission-1",
  }, [
    { type: "message", message: { role: "user", content: "开始批改" } },
    { type: "message", message: { role: "assistant", content: [{ type: "text", text: "完成" }] } },
  ]);
  const joined = parts.join("\n");
  assert.match(joined, /Marker · 批改 · 学生甲/);
  assert.match(joined, /student_id: student-1/);
  assert.ok(joined.indexOf("开始批改") < joined.indexOf("完成"));
});

test("chunks concatenated transcripts without dropping content", () => {
  const parts = ["a".repeat(7), "b".repeat(7), "c".repeat(2)];
  const chunks = chunkTranscript(parts, 10);
  assert.deepEqual(chunks, ["a".repeat(7), "b".repeat(7), "cc"]);
  assert.equal(chunks.join(""), parts.join(""));
});

test("removes large internal payloads and fairly caps compaction input", () => {
  const serialized = serializeWorkbenchSession({
    sessionId: "evaluator-1",
    role: "evaluator",
    label: "更新画像 · 学生甲",
    startedAt: "2026-09-10T08:00:00.000Z",
    status: "completed",
  }, [{
    type: "message",
    message: {
      role: "assistant",
      content: [{ type: "thinking", thinking: "secret".repeat(10_000) }],
      details: { duplicate: "x".repeat(20_000) },
    },
  }]);
  const text = serialized.join("\n");
  assert.doesNotMatch(text, /secretsecret/);
  assert.doesNotMatch(text, /"duplicate"/);

  const fitted = fitTranscriptBlocks([
    ["===== Adapter =====", "a".repeat(20_000)],
    ["===== Summarizer =====", "z".repeat(20_000)],
  ], 10_000);
  assert.ok(fitted.join("\n").length < 11_000);
  assert.match(fitted[0], /Adapter/);
  assert.match(fitted[1], /Summarizer/);
});

test("removes evaluator private buffer from the merged workbench context", () => {
  const context = {
    assignment_id: "assignment-1",
    student_profile: { learning_trajectory: { recent_progress: ["已确认进步"] } },
    evidence_buffer: [{ candidate_id: "private-candidate", claim: "尚待验证的判断" }],
  };
  const serialized = serializeWorkbenchSession({
    sessionId: "evaluator-private",
    role: "evaluator",
    label: "更新画像 · 学生甲",
    startedAt: "2026-09-10T08:00:00.000Z",
    status: "completed",
  }, [
    { type: "message", message: { role: "user", content: `evaluator_context:\n${JSON.stringify(context)}\n继续处理` } },
    { type: "message", message: { role: "assistant", content: [
      { type: "text", text: "我把尚待验证的判断写入缓冲层" },
      { type: "toolCall", name: "write_minerva", arguments: { operations: [
        { op: "set", path: "/description/learning_trajectory/recent_progress", value: ["已确认进步"] },
        { op: "set", path: "/evidence_buffer/private-candidate", value: { claim: "尚待验证的判断" } },
      ] } },
    ] } },
    { type: "compaction", summary: "缓冲层包含尚待验证的判断" },
  ]).join("\n");

  assert.match(serialized, /已确认进步/);
  assert.doesNotMatch(serialized, /private-candidate|尚待验证的判断|evidence_buffer/);
  assert.match(serialized, /Evaluator 既有摘要已省略/);
});

test("uses the assignment date and title for the canonical Pi session", () => {
  assert.equal(assignmentSessionTitle("2026-09-08T08:00:00.000Z", "A组试题"), "2026-09-08 · A组试题");
});

test("keeps the bounded merged session when native compaction fails", async () => {
  const source = await import("node:fs/promises").then(({ readFile }) => readFile(new URL("./assignment-session-finalizer.ts", import.meta.url), "utf8"));
  assert.match(source, /workbench compaction failed; keeping bounded merged context/);
  assert.match(source, /compacted = false/);
});
