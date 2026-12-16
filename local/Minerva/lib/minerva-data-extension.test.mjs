import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { classifyMinervaAttachment, coerceEvaluatorWrite, createMinervaDataExtension, shouldLoadAttachment } = await createJiti(import.meta.url).import("./minerva-data-extension.ts");

test("evaluator write coerces a top-level grading_result_id into source", () => {
  const payload = coerceEvaluatorWrite({
    buffer_items: [{
      candidate_id: "c1",
      evidence: [{
        evidence_id: "e1",
        observation: "错了",
        relationship: "supports",
        grading_result_id: "grade-1",
      }],
    }],
  });
  assert.equal(payload.buffer_items[0].evidence[0].source.grading_result_id, "grade-1");

  const operationPayload = coerceEvaluatorWrite({
    operations: [{
      op: "set",
      path: "/evidence_buffer/candidate-2",
      value: {
        candidate_id: "candidate-2",
        evidence: [{ grading_result_id: "grade-2" }],
      },
    }],
  });
  assert.equal(operationPayload.operations[0].value.evidence[0].source.grading_result_id, "grade-2");
});

test("minerva extension registers the two data tools without swapping the host prompt", async () => {
  const tools = new Map();
  const hooks = [];
  const extension = createMinervaDataExtension();
  await extension.factory({
    registerTool(tool) { tools.set(tool.name, tool); },
    on(name, handler) { hooks.push({ name, handler }); },
    setActiveTools() {},
  });
  assert.deepEqual([...tools.keys()], ["read_minerva", "write_minerva"]);
  assert.equal(hooks.some((hook) => hook.name === "before_agent_start"), false);
});

test("read_minerva loads JSON question files, not only images", () => {
  assert.equal(
    classifyMinervaAttachment({
      storage_key: "/uploads/assignments/a/spec/questions.json",
      mime_type: "application/json",
      original_name: "questions.json",
    }),
    "json",
  );
  assert.equal(
    classifyMinervaAttachment({
      storage_key: "/uploads/assignments/a/1/page.png",
      mime_type: "image/png",
      original_name: "page.png",
    }),
    "image",
  );
  assert.equal(
    classifyMinervaAttachment({
      storage_key: "/uploads/assignments/a/1/答卷.pdf",
      mime_type: "application/pdf",
      original_name: "答卷.pdf",
    }),
    "skip",
  );
  const questionJson = {
    storage_key: "/uploads/assignments/a/spec/questions.json",
    mime_type: "application/json",
    original_name: "questions.json",
  };
  const page = {
    storage_key: "/uploads/assignments/a/1/page.png",
    mime_type: "image/png",
    original_name: "page.png",
  };
  const paper = {
    storage_key: "/uploads/assignments/a/1/答卷.pdf",
    mime_type: "application/pdf",
    original_name: "答卷.pdf",
  };
  assert.equal(shouldLoadAttachment("questions", questionJson), true);
  assert.equal(shouldLoadAttachment("questions", page), false);
  assert.equal(shouldLoadAttachment("questions", page, { allAssignmentFiles: true }), true);
  assert.equal(shouldLoadAttachment("assignment_items", page, { allAssignmentFiles: true }), true);
  const fullSubmission = { storage_key: "/uploads/submission.adapter.json", mime_type: "application/json" };
  assert.equal(shouldLoadAttachment("submissions", fullSubmission, { allAssignmentFiles: true }), false);
  assert.equal(shouldLoadAttachment("questions", paper), false);
  assert.equal(shouldLoadAttachment("answer_attempts", page), true);
  assert.equal(shouldLoadAttachment("answer_attempts", questionJson), true);
  assert.equal(shouldLoadAttachment("answer_attempts", paper), false);
  assert.equal(shouldLoadAttachment("grading_results", questionJson), false);
  assert.equal(shouldLoadAttachment("answer_attempts", page, { jsonOnly: true }), false);
  assert.equal(shouldLoadAttachment("answer_attempts", questionJson, { jsonOnly: true }), true);
  assert.equal(shouldLoadAttachment("questions", page, { jsonOnly: true }), false);
  assert.equal(shouldLoadAttachment("grading_results", questionJson, { jsonOnly: true }), true);
});

test("Marker tools are hard-bound to the current assignment", async (t) => {
  const assignmentId = "11111111-2222-4333-a444-555555555555";
  const otherAssignmentId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const tools = new Map();
  const extension = createMinervaDataExtension({ graderAssignmentId: assignmentId });
  await extension.factory({
    registerTool(tool) { tools.set(tool.name, tool); },
    on() {},
    setActiveTools() {},
  });

  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    requests.push({ input: String(input), init });
    return new Response(JSON.stringify({ records: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const readTool = tools.get("read_minerva");
  await assert.rejects(() => readTool.execute("read-1", { resource: "student_description", student_id: "student" }), /范围外/);
  await assert.rejects(() => readTool.execute("read-2", { resource: "questions", assignment_id: otherAssignmentId }), /绑定的 assignment_id/);
  assert.equal(requests.length, 0);

  await readTool.execute("read-3", { resource: "questions", assignment_id: assignmentId });
  assert.match(requests[0].input, new RegExp(`assignment_id=${assignmentId}`));

  const writeTools = new Map();
  await createMinervaDataExtension({ graderAssignmentId: assignmentId }).factory({
    registerTool(tool) { writeTools.set(tool.name, tool); },
    on() {},
    setActiveTools() {},
  });
  const writeTool = writeTools.get("write_minerva");

  await assert.rejects(() => writeTool.execute("write-1", {
    kind: "student_description",
    assignment_id: assignmentId,
  }), /kind=grading/);
  await assert.rejects(() => writeTool.execute("write-2", {
    kind: "grading",
    assignment_id: otherAssignmentId,
  }), /绑定的 assignment_id/);

  await assert.rejects(() => writeTool.execute("write-3", {
    kind: "grading",
    assignment_id: assignmentId,
    finalize: true,
  }), /不能 finalize/);
  assert.equal(requests.length, 1);
});

test("Evaluator tools enforce assignment, student, and submission scoped observation access", async (t) => {
  const assignmentId = "11111111-2222-4333-a444-555555555555";
  const otherAssignmentId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const studentId = "99999999-8888-4777-a666-555555555555";
  const otherStudentId = "22222222-8888-4777-a666-555555555555";
  const submissionId = "77777777-8888-4999-a666-555555555555";
  const tools = new Map();
  const extension = createMinervaDataExtension({
    evaluatorAssignmentId: assignmentId,
    evaluatorStudentId: studentId,
    evaluatorSubmissionId: submissionId,
  });
  await extension.factory({
    registerTool(tool) { tools.set(tool.name, tool); },
    on() {},
    setActiveTools() {},
  });
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({ input: url, init });
    return new Response(JSON.stringify({ records: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const readTool = tools.get("read_minerva");
  const writeTool = tools.get("write_minerva");
  const evaluatorWriteProperties = writeTool.parameters.properties;
  assert.ok(evaluatorWriteProperties.operations);
  assert.ok(evaluatorWriteProperties.evaluation_complete);
  assert.equal(evaluatorWriteProperties.profile_fields, undefined);
  assert.equal(evaluatorWriteProperties.buffer_items, undefined);
  assert.equal(evaluatorWriteProperties.change_notes, undefined);
  await assert.rejects(() => readTool.execute("read-1", { resource: "submissions", assignment_id: assignmentId }), /范围外/);
  await assert.rejects(() => readTool.execute("read-2", { resource: "grading_results", assignment_id: otherAssignmentId }), /绑定的 assignment_id/);
  await assert.rejects(() => readTool.execute("read-3", { resource: "student_description", student_id: otherStudentId }), /绑定的 student_id/);
  assert.equal(requests.length, 0);

  await readTool.execute("read-4", { resource: "grading_results" });
  assert.match(requests[0].input, new RegExp(`assignment_id=${assignmentId}`));
  assert.match(requests[0].input, new RegExp(`student_id=${studentId}`));
  assert.match(requests[0].input, new RegExp(`submission_id=${submissionId}`));
  assert.match(requests[0].input, /grader_type=ai/);

  await readTool.execute("read-5", { resource: "student_description" });
  assert.match(requests[1].input, new RegExp(`student_id=${studentId}`));

  await assert.rejects(() => writeTool.execute("write-1", {
    kind: "grading",
    assignment_id: assignmentId,
    student_id: studentId,
  }), /student_observation/);
  await assert.rejects(() => writeTool.execute("write-2", {
    kind: "student_observation",
    assignment_id: otherAssignmentId,
    student_id: studentId,
    profile_fields: { learning_trajectory: {} },
  }), /绑定的 assignment_id/);
  await assert.rejects(() => writeTool.execute("write-other-student", {
    kind: "student_observation",
    assignment_id: assignmentId,
    student_id: otherStudentId,
    buffer_items: [],
  }), /绑定的 student_id/);
  assert.equal(requests.length, 2);

  await writeTool.execute("write-3", {
    kind: "student_observation",
    assignment_id: assignmentId,
    student_id: studentId,
    operations: [{
      op: "set",
      path: "/description/learning_trajectory/developing_abilities",
      value: ["开始在多步题中写出中间依据"],
      reason: "本次作业出现了完整中间步骤",
      evidence_refs: [{ grading_result_id: "grade-1" }],
    }],
  });
  const writeRequest = requests.find((request) => request.init?.method === "POST");
  assert.ok(writeRequest);
  const body = JSON.parse(writeRequest.init.body);
  assert.equal(body.assignment_id, assignmentId);
  assert.equal(body.authored_by, "agent");
  assert.equal(body.student_id, studentId);
  assert.equal(body.submission_id, submissionId);
  assert.equal(body.kind, "student_observation");
  assert.equal(body.operations[0].path, "/description/learning_trajectory/developing_abilities");
});

test("Marker answer reads require one question and bind the current submission", async (t) => {
  const assignmentId = "11111111-2222-4333-a444-555555555555";
  const studentId = "student-1";
  const submissionId = "submission-2";
  const tools = new Map();
  const extension = createMinervaDataExtension({
    graderAssignmentId: assignmentId,
    graderStudentId: studentId,
    graderSubmissionId: submissionId,
  });
  await extension.factory({
    registerTool(tool) { tools.set(tool.name, tool); },
    on() {},
    setActiveTools() {},
  });
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    requests.push(String(input));
    return new Response(JSON.stringify({ records: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  await assert.rejects(() => tools.get("read_minerva").execute("missing-question", {
    resource: "answer_attempts",
    assignment_id: assignmentId,
    student_id: studentId,
  }), /question_id/);
  assert.equal(requests.length, 0);

  await tools.get("read_minerva").execute("one-question", {
    resource: "answer_attempts",
    assignment_id: assignmentId,
    student_id: studentId,
    question_id: "question-3",
  });
  assert.match(requests[0], /student_id=student-1/);
  assert.match(requests[0], /submission_id=submission-2/);
  assert.match(requests[0], /question_id=question-3/);
});

test("Marker exposes every unique image through visible four-image batches", async (t) => {
  const assignmentId = "11111111-2222-4333-a444-555555555555";
  const tools = new Map();
  const extension = createMinervaDataExtension({ graderAssignmentId: assignmentId });
  await extension.factory({
    registerTool(tool) { tools.set(tool.name, tool); },
    on() {},
    setActiveTools() {},
  });

  const attachments = Array.from({ length: 9 }, (_, index) => ({
    storage_key: `/uploads/assignments/${assignmentId}/submission/page-${index + 1}.png`,
    mime_type: "image/png",
    original_name: `page-${index + 1}.png`,
  }));
  attachments.push(attachments[0]);
  attachments.push({
    storage_key: `/uploads/assignments/${assignmentId}/submission/answers.json`,
    mime_type: "application/json",
    original_name: "answers.json",
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/minerva/read?")) {
      return new Response(JSON.stringify({ records: [{ attachments }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.endsWith("answers.json")) {
      return new Response(JSON.stringify({
        answer: "A",
        assets: {
          diagram: {
            source_path: `/uploads/assignments/${assignmentId}/spec/diagram.png`,
            mime_type: "image/png",
          },
          outside: {
            source_path: "/uploads/assignments/other/spec/outside.png",
            mime_type: "image/png",
          },
        },
      }), { status: 200 });
    }
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const pages = [];
  for (const attachmentOffset of [0, 4, 8]) {
    pages.push(await tools.get("read_minerva").execute(`read-${attachmentOffset}`, {
      resource: "answer_attempts",
      assignment_id: assignmentId,
      student_id: "student",
      question_id: "question-1",
      attachment_offset: attachmentOffset,
    }));
  }
  assert.deepEqual(pages.map((result) => result.content.filter((item) => item.type === "image").length), [4, 4, 2]);
  assert.deepEqual(pages.map((result) => JSON.parse(result.content[0].text).attachment_page), [
    { total_images: 10, next_attachment_offset: 4 },
    { total_images: 10, next_attachment_offset: 8 },
    { total_images: 10, next_attachment_offset: null },
  ]);
  const payload = JSON.parse(pages[0].content[0].text);
  assert.equal(payload.records[0].attachments.at(-1).content.answer, "A");
});

test("Marker blocks every grade write after an attachment read failure", async (t) => {
  const assignmentId = "11111111-2222-4333-a444-555555555555";
  const studentId = "99999999-8888-4777-a666-555555555555";
  const submissionId = "77777777-8888-4999-a666-555555555555";
  const tools = new Map();
  await createMinervaDataExtension({
    graderAssignmentId: assignmentId,
    graderStudentId: studentId,
    graderSubmissionId: submissionId,
  }).factory({
    registerTool(tool) { tools.set(tool.name, tool); },
    on() {},
    setActiveTools() {},
  });
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, init });
    if (url.includes("/api/minerva/read")) {
      return Response.json({
        records: [{
          attachments: [{
            storage_key: `/uploads/assignments/${assignmentId}/${studentId}/page.png`,
            original_name: "page.png",
            mime_type: "image/png",
          }],
        }],
      });
    }
    return new Response("missing", { status: 503 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  await assert.rejects(() => tools.get("read_minerva").execute("read-failed-image", {
    resource: "answer_attempts",
    question_id: "question-1",
  }), /附件读取失败/);

  await assert.rejects(() => tools.get("write_minerva").execute("write-after-failure", {
    kind: "grading",
    items: [{ question_id: "question-1", score: 1 }],
  }), /禁止写入成绩/);
  assert.equal(requests.some((request) => request.init?.method === "POST"), false);
});

test("Marker fetches a bounded image page concurrently and preserves evidence order", async (t) => {
  const tools = new Map();
  await createMinervaDataExtension({ graderAssignmentId: "assignment" }).factory({
    registerTool(tool) { tools.set(tool.name, tool); }, on() {}, setActiveTools() {},
  });
  const gates = Array.from({ length: 4 }, () => Promise.withResolvers());
  const started = [];
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; gates.forEach((gate) => gate.resolve()); });
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/minerva/read?")) {
      return Response.json({ records: [{ attachments: Array.from({ length: 6 }, (_, i) => ({
        storage_key: `/uploads/assignments/assignment/student/${i}.png`, mime_type: "image/png",
      })) }] });
    }
    const index = Number(url.match(/\/(\d+)\.png$/)[1]);
    started.push(index);
    await gates[index].promise;
    return new Response(new Uint8Array([index + 1]));
  };
  const read = tools.get("read_minerva").execute("parallel-images", { resource: "answer_attempts", question_id: "q" });
  await new Promise((resolve) => setImmediate(resolve));
  const concurrent = [...started];
  // Complete out of order; the model must still receive source order.
  for (const gate of [...gates].reverse()) {
    gate.resolve();
    await new Promise((resolve) => setImmediate(resolve));
  }
  const result = await read;
  assert.deepEqual(concurrent, [0, 1, 2, 3]);
  assert.deepEqual(result.content.filter((item) => item.type === "image").map((item) => Buffer.from(item.data, "base64")[0]), [1, 2, 3, 4]);
  assert.equal(JSON.parse(result.content[0].text).attachment_page.next_attachment_offset, 4);
});

test("bound Marker identity is absent from the schema and corrected parameter errors do not poison writes", async (t) => {
  const tools = new Map();
  await createMinervaDataExtension({ graderAssignmentId: "assignment", graderStudentId: "student", graderSubmissionId: "version" })
    .factory({ registerTool(tool) { tools.set(tool.name, tool); }, on() {}, setActiveTools() {} });
  const read = tools.get("read_minerva"), write = tools.get("write_minerva");
  for (const field of ["assignment_id", "student_id", "submission_id"]) {
    assert.equal(read.parameters.properties[field], undefined);
    assert.equal(write.parameters.properties[field], undefined);
  }
  const requests = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), init });
    return Response.json({ records: [], kind: "grading" });
  };
  await assert.rejects(() => read.execute("bad-id", { resource: "answer_attempts", question_id: "q", student_id: "hybrid-id" }), /MINERVA_INVALID_ARGUMENT/);
  await assert.rejects(() => read.execute("missing-question", { resource: "answer_attempts" }), /MINERVA_INVALID_ARGUMENT/);
  assert.equal(requests.length, 0);
  await read.execute("corrected", { resource: "answer_attempts", question_id: "q" });
  const query = new URL(requests[0].url).searchParams;
  assert.equal(query.get("assignment_id"), "assignment");
  assert.equal(query.get("student_id"), "student");
  assert.equal(query.get("submission_id"), "version");
  await write.execute("write", { kind: "grading", items: [{ question_id: "q", score: 1 }] });
  const body = JSON.parse(requests[1].init.body);
  assert.equal(body.assignment_id, "assignment");
  assert.equal(body.student_id, "student");
  assert.equal(body.submission_id, "version");
});

test("a failed evidence page blocks writes until that exact batch is reread successfully", async (t) => {
  const tools = new Map();
  await createMinervaDataExtension({ graderAssignmentId: "a", graderStudentId: "s", graderSubmissionId: "v" })
    .factory({ registerTool(tool) { tools.set(tool.name, tool); }, on() {}, setActiveTools() {} });
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let ready = false, writes = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") { writes++; return Response.json({ kind: "grading" }); }
    if (url.includes("/api/minerva/read?")) {
      const q = new URL(url).searchParams.get("question_id");
      return Response.json({ records: [{ attachments: Array.from({ length: 8 }, (_, i) => ({
        storage_key: `/uploads/assignments/a/s/${q}-${i}.png`, mime_type: "image/png",
      })) }] });
    }
    if (!ready && /q1-[4-7]\.png$/.test(url)) return new Response("unavailable", { status: 503 });
    return new Response(new Uint8Array([1]));
  };
  const read = tools.get("read_minerva"), write = tools.get("write_minerva");
  const page = { resource: "answer_attempts", question_id: "q1", attachment_offset: 4 };
  const save = () => write.execute("write", { kind: "grading", items: [{ question_id: "q1", score: 1 }] });
  await assert.rejects(() => read.execute("failed", page), /MINERVA_SERVICE_UNAVAILABLE/);
  await read.execute("other-question", { resource: "answer_attempts", question_id: "q2" });
  await read.execute("other-page", { resource: "answer_attempts", question_id: "q1" });
  await assert.rejects(save, /禁止写入成绩/);
  ready = true;
  await read.execute("smaller-page", { ...page, attachment_limit: 1 });
  await assert.rejects(save, /禁止写入成绩/);
  assert.equal(writes, 0);
  await read.execute("repaired", page);
  await save();
  assert.equal(writes, 1);
});

test("Marker distinguishes a transport outage from an invalid stored assessment", async (t) => {
  const tools = new Map();
  await createMinervaDataExtension({ graderAssignmentId: "a", graderStudentId: "s", graderSubmissionId: "v" })
    .factory({ registerTool(tool) { tools.set(tool.name, tool); }, on() {}, setActiveTools() {} });
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const read = tools.get("read_minerva");
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  await assert.rejects(() => read.execute("outage", { resource: "questions" }), /MINERVA_SERVICE_UNAVAILABLE/);
  globalThis.fetch = async (input) => String(input).includes("/api/minerva/read?")
    ? Response.json({ records: [{ question_snapshot: { source: "adapter", question_id: "unknown", spec_attachments: [{
      storage_key: "/uploads/assignments/a/spec/assessment.json", mime_type: "application/json",
    }] } }] })
    : Response.json({ schema_version: "minerva-assessment/0.1", questions: [], student_submissions: [] });
  await assert.rejects(() => read.execute("bad-source", { resource: "questions", question_id: "q" }), /MINERVA_INVALID_DATA/);
});
