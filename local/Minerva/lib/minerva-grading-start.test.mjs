import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createJiti } from "jiti";

const { claimGradingPipeline } = await createJiti(import.meta.url).import("./minerva-grading-start.ts");
const { gradingFailureOutcome, minervaToolError, nextGradingToolFailure, shouldRetryGradingFailure } = await createJiti(import.meta.url).import("./minerva-worker-errors.ts");
const { readProcessingState, setStudentProcessing } = await createJiti(import.meta.url).import("./minerva-processing.ts");

test("grading start claim is atomic before asynchronous setup", () => {
  const assignmentId = `grading-claim-${Date.now()}-${Math.random()}`;
  assert.equal(claimGradingPipeline(assignmentId), true);
  assert.equal(claimGradingPipeline(assignmentId), false);
});

test("grading host paginates students, isolates workers, and finalizes before evaluation", async () => {
  const source = await readFile(new URL("./minerva-grading-start.ts", import.meta.url), "utf8");
  const backendSource = await readFile(new URL("../backend/app/minerva_tools.py", import.meta.url), "utf8");
  assert.match(source, /runStudentWaves/);
  assert.match(source, /groupPrefix: "marker"/);
  assert.match(source, /studentId: options\.student\.student_id/);
  assert.match(source, /submissionId: options\.student\.submission_id/);
  assert.ok(source.indexOf("await finalizeAssignment(") < source.indexOf("await startEvaluatorAfterGrading("));
  assert.match(source, /status: "grading"/);
  assert.match(source, /status: "graded"/);
  assert.match(source, /status: "submitted"/);
  assert.match(source, /initialCompletedStudents/);
  assert.match(source, /totalStudents: state\.students\.length/);
  assert.match(backendSource, /select\(AnswerAttempt\)[\s\S]*?\.with_for_update\(\)/);
});

test("grading failure preserves finished students and retains the actual failure classification", async () => {
  const source = await readFile(new URL("./minerva-grading-start.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /await discardFailedAssignment\(options\.assignmentId\)/);
  assert.match(source, /gradingFailureOutcome/);
  assert.match(source, /STUDENT_WORKER_RETRIES|runStudentWaves/);
});

test("only recoverable failures wait for reconnect; invalid arguments and missing receipts stop after bounded retries", () => {
  const parameterError = minervaToolError("INVALID_ARGUMENT", "student_id mismatch");
  const badSource = minervaToolError("INVALID_DATA", "missing attachment");
  const serviceError = minervaToolError("SERVICE_UNAVAILABLE", "HTTP 503");
  assert.equal(shouldRetryGradingFailure(parameterError), true);
  assert.equal(shouldRetryGradingFailure(badSource), false);
  assert.equal(shouldRetryGradingFailure(serviceError), false);
  assert.equal(shouldRetryGradingFailure(new Error("Connection error.")), false);
  for (const error of [parameterError, badSource, new Error("未收到完整成绩写入回执")]) {
    const outcome = gradingFailureOutcome([error], ["student"]);
    assert.equal(outcome.status, "failed");
    assert.ok(outcome.error.includes(error.message));
  }
  assert.equal(gradingFailureOutcome([serviceError]).status, "waiting_for_reconnect");
  assert.equal(gradingFailureOutcome([new Error("Connection error.")], ["student"]).status, "waiting_for_reconnect");
  assert.equal(gradingFailureOutcome([serviceError, badSource]).status, "failed");
});

test("tool failure reason survives assistant prose and unrelated reads, then clears after a successful write", () => {
  const failure = nextGradingToolFailure(null, { type: "tool_execution_end", toolName: "read_minerva", isError: true,
    result: { content: [{ type: "text", text: "[MINERVA_INVALID_ARGUMENT] question_id required" }] } });
  assert.match(failure, /question_id required/);
  assert.equal(nextGradingToolFailure(failure, { type: "message_end", message: { role: "assistant", stopReason: "stop" } }), failure);
  assert.equal(nextGradingToolFailure(failure, { type: "tool_execution_end", toolName: "read_minerva", isError: false }), failure);
  assert.equal(nextGradingToolFailure(failure, { type: "tool_execution_end", toolName: "write_minerva", isError: false }), null);
});

test("processing data service failures preserve their classification for the grading scheduler", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => Response.json({ detail: "database unavailable" }, { status: 503 });
  await assert.rejects(() => readProcessingState("a"), /MINERVA_SERVICE_UNAVAILABLE.*database unavailable/);
  await assert.rejects(() => setStudentProcessing({ assignmentId: "a", studentId: "s", status: "grading" }), /MINERVA_SERVICE_UNAVAILABLE/);
  globalThis.fetch = async () => Response.json({ detail: "assignment missing" }, { status: 404 });
  await assert.rejects(() => readProcessingState("a"), /MINERVA_INVALID_DATA.*assignment missing/);
  globalThis.fetch = async () => Response.json({});
  await assert.rejects(() => readProcessingState("a"), /MINERVA_INVALID_DATA.*students/);
});
