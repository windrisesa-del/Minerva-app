import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { deriveAssignmentPipelineView } = await createJiti(import.meta.url).import("./assignment-pipeline-status.ts");

function makeDetail({ status = "draft", itemCount = 6, submissionCount = 3, averageScore = null, maxScore = 100, students = [] } = {}) {
  return {
    assignment: {
      id: "11111111-1111-4111-8111-111111111111",
      title: "一元一次不等式练习",
      status,
      published_at: null,
      due_at: null,
      created_at: "2026-12-03T12:00:00Z",
      class_id: "c1",
      class_name: "初一(2)班",
      item_count: itemCount,
      max_score: maxScore,
      student_count: 3,
      submission_count: submissionCount,
      completed_count: submissionCount,
      completion_rate: 100,
      average_score: averageScore,
    },
    students,
  };
}

test("derives Stage 1 (Adapter) live broadcast and sub-phases", () => {
  const step1a = deriveAssignmentPipelineView({
    assignmentDetail: makeDetail({ status: "draft", itemCount: 0, submissionCount: 12 }),
    processingState: null,
    workbench: {
      assignmentId: "a1",
      title: "练习",
      createdAt: "2026-12-03T12:00:00Z",
      updatedAt: "2026-12-03T12:00:00Z",
      sessions: [{ sessionId: "s-adp", role: "adapter", label: "题目与答卷结构化", startedAt: "2026-12-03T12:00:00Z", status: "running" }],
    },
    runningSessionIds: new Set(["s-adp"]),
    sessionActivities: {
      "s-adp": { phase: "tool", toolName: "parse_document", toolCalls: 3, updatedAt: Date.now() },
    },
    gradingRun: null,
    evaluatorRun: null,
    adapterQuestionsCount: null,
    summaryStatus: null,
  });
  assert.equal(step1a.steps[0].status, "active");
  assert.equal(step1a.steps[0].right, "第 1 / 2 步");
  assert.equal(step1a.steps[0].broadcast, "正在解析上传的试卷与答卷文档 · 已执行 3 次数据读写与核验");
  assert.equal(step1a.indeterminate, true);

  const step1b = deriveAssignmentPipelineView({
    assignmentDetail: makeDetail({ status: "draft", itemCount: 0, submissionCount: 12 }),
    processingState: null,
    workbench: null,
    runningSessionIds: new Set(),
    gradingRun: null,
    evaluatorRun: null,
    adapterQuestionsCount: 6,
    summaryStatus: null,
  });
  assert.equal(step1b.steps[0].right, "第 2 / 2 步");
  assert.match(step1b.steps[0].broadcast, /已解析 6 道题/);
  assert.equal(step1b.indeterminate, false);
});

test("derives Stage 2 (Marker) broadcast combining parallel students and live RPC telemetry", () => {
  const view = deriveAssignmentPipelineView({
    assignmentDetail: makeDetail({
      status: "grading",
      itemCount: 6,
      submissionCount: 3,
      students: [
        { id: "stu-1", name: "林知夏", submission_status: "graded", score: 94, max_score: 100 },
        { id: "stu-2", name: "周明轩", submission_status: "grading", score: null, max_score: 100 },
        { id: "stu-3", name: "陈思远", submission_status: "grading", score: null, max_score: 100 },
      ],
    }),
    processingState: {
      assignment_id: "a1",
      assignment_status: "grading",
      students: [
        { student_id: "stu-1", student_name: "林知夏", submission_id: "sub-1", status: "graded", grading_complete: true, evaluation_complete: false },
        { student_id: "stu-2", student_name: "周明轩", submission_id: "sub-2", status: "grading", grading_complete: false, evaluation_complete: false },
        { student_id: "stu-3", student_name: "陈思远", submission_id: "sub-3", status: "grading", grading_complete: false, evaluation_complete: false },
      ],
    },
    workbench: {
      assignmentId: "a1",
      title: "练习",
      createdAt: "2026-12-03T12:00:00Z",
      updatedAt: "2026-12-03T12:00:00Z",
      sessions: [
        { sessionId: "m-1", role: "marker", label: "批改 · 周明轩", studentId: "stu-2", attempt: 1, startedAt: "2026-12-03T12:01:00Z", status: "running" },
        { sessionId: "m-2", role: "marker", label: "批改 · 陈思远 · 重试 2", studentId: "stu-3", attempt: 2, startedAt: "2026-12-03T12:01:05Z", status: "running" },
      ],
    },
    runningSessionIds: new Set(["m-1", "m-2"]),
    sessionActivities: {
      "m-1": { phase: "thinking", toolCalls: 4, updatedAt: 1000 },
      "m-2": { phase: "tool", toolName: "write_minerva", toolCalls: 5, updatedAt: 2000 },
    },
    gradingRun: {
      assignmentId: "a1",
      sessionId: "grading-a1",
      title: "练习",
      startedAt: "2026-12-03T12:00:30Z",
      status: "running",
      completedStudents: 1,
      totalStudents: 3,
    },
    evaluatorRun: null,
    adapterQuestionsCount: null,
    summaryStatus: null,
  });

  assert.equal(view.warn, false);
  assert.equal(view.steps[0].status, "done");
  assert.equal(view.steps[0].right, "6 题 · 3 份");
  assert.equal(view.steps[1].status, "active");
  assert.equal(view.steps[1].right, "1 / 3 人");
  assert.equal(view.steps[1].broadcast, "周明轩、陈思远（重试 2） · 正在写入批改评分与错因记录 · 已执行 9 次数据读写与核验");
});

test("derives Stage 2 waiting_for_reconnect paused state while preserving completed count", () => {
  const view = deriveAssignmentPipelineView({
    assignmentDetail: makeDetail({ status: "ungraded", itemCount: 6, submissionCount: 12 }),
    processingState: null,
    workbench: null,
    runningSessionIds: new Set(),
    gradingRun: {
      assignmentId: "a1",
      sessionId: "grading-a1",
      title: "练习",
      startedAt: "2026-12-03T12:00:30Z",
      status: "waiting_for_reconnect",
      completedStudents: 7,
      totalStudents: 12,
      error: "模型接口连接中断，将在重连后续跑",
    },
    evaluatorRun: null,
    adapterQuestionsCount: null,
    summaryStatus: null,
  });

  assert.equal(view.warn, true);
  assert.equal(view.steps[1].status, "warn");
  assert.equal(view.steps[1].right, "暂停 · 7 / 12 人");
  assert.equal(view.steps[1].broadcast, "模型接口连接中断，将在重连后续跑");
});

test("derives Stage 3 (Evaluator) and Stage 4 (Summarizer) simplified broadcasts with live scoreRate", () => {
  const stage3 = deriveAssignmentPipelineView({
    assignmentDetail: makeDetail({ status: "graded", itemCount: 6, submissionCount: 2, averageScore: 84.2, maxScore: 100 }),
    processingState: {
      assignment_id: "a1",
      assignment_status: "graded",
      students: [
        { student_id: "stu-1", student_name: "林知夏", submission_id: "sub-1", status: "graded", grading_complete: true, evaluation_complete: true },
        { student_id: "stu-2", student_name: "周明轩", submission_id: "sub-2", status: "graded", grading_complete: true, evaluation_complete: false },
      ],
    },
    workbench: {
      assignmentId: "a1",
      title: "练习",
      createdAt: "2026-12-03T12:00:00Z",
      updatedAt: "2026-12-03T12:05:00Z",
      sessions: [
        { sessionId: "e-2", role: "evaluator", label: "更新画像 · 周明轩", studentId: "stu-2", attempt: 1, startedAt: "2026-12-03T12:05:00Z", status: "running" },
      ],
    },
    runningSessionIds: new Set(["e-2"]),
    gradingRun: { assignmentId: "a1", sessionId: "g-1", title: "练习", startedAt: "2026-12-03T12:00:00Z", status: "completed", completedStudents: 2, totalStudents: 2 },
    evaluatorRun: { assignmentId: "a1", sessionId: "e-1", title: "练习", startedAt: "2026-12-03T12:04:00Z", status: "running", completedStudents: 1, totalStudents: 2 },
    adapterQuestionsCount: null,
    summaryStatus: null,
  });

  assert.equal(Math.round((stage3.scoreRate ?? 0) * 1000), 842);
  assert.equal(stage3.steps[1].status, "done");
  assert.equal(stage3.steps[2].status, "active");
  assert.equal(stage3.steps[2].right, "1 / 2 人");
  assert.equal(stage3.steps[2].broadcast, "正在更新 周明轩 的学情画像");

  const stage4 = deriveAssignmentPipelineView({
    assignmentDetail: makeDetail({ status: "graded", itemCount: 6, submissionCount: 2, averageScore: 84.2, maxScore: 100 }),
    processingState: null,
    workbench: null,
    runningSessionIds: new Set(),
    gradingRun: { assignmentId: "a1", sessionId: "g-1", title: "练习", startedAt: "2026-12-03T12:00:00Z", status: "completed", completedStudents: 2, totalStudents: 2 },
    evaluatorRun: { assignmentId: "a1", sessionId: "e-1", title: "练习", startedAt: "2026-12-03T12:04:00Z", status: "completed", completedStudents: 2, totalStudents: 2 },
    adapterQuestionsCount: null,
    summaryStatus: "running",
  });

  assert.equal(stage4.steps[3].status, "active");
  assert.equal(stage4.steps[3].right, "撰写观察中");
  assert.match(stage4.steps[3].broadcast, /撰写班级整体表现/);
});
