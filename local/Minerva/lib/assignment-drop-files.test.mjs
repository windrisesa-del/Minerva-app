import test from "node:test";
import assert from "node:assert/strict";

import { normalizeDroppedAssignmentFiles, shouldSkipDroppedPath } from "./assignment-drop-files.ts";

function fakeFile(name) {
  return { name };
}

test("unwraps single dropped root folder and preserves student subfolder paths", () => {
  const bundle = normalizeDroppedAssignmentFiles(
    [
      { file: fakeFile("题目.pdf"), relativePath: "高一函数周测/题目.pdf" },
      { file: fakeFile("第一页.jpg"), relativePath: "高一函数周测/1/第一页.jpg" },
      { file: fakeFile("2_张三.pdf"), relativePath: "高一函数周测/2_张三.pdf" },
      { file: fakeFile("desktop.ini"), relativePath: "高一函数周测/desktop.ini" },
      { file: fakeFile("Thumbs.db"), relativePath: "高一函数周测/1/Thumbs.db" },
    ],
    "高一函数周测",
  );

  assert.equal(bundle.rootFolderName, "高一函数周测");
  assert.equal(bundle.skippedCount, 2);
  assert.deepEqual(
    bundle.files.map((item) => item.relativePath),
    ["题目.pdf", "1/第一页.jpg", "2_张三.pdf"],
  );
});

test("keeps top-level student folder names when multiple items are dropped together", () => {
  const bundle = normalizeDroppedAssignmentFiles(
    [
      { file: fakeFile("题目.pdf"), relativePath: "题目.pdf" },
      { file: fakeFile("p1.jpg"), relativePath: "1/p1.jpg" },
      { file: fakeFile("p2.jpg"), relativePath: "2/p2.jpg" },
    ],
    null,
  );

  assert.equal(bundle.rootFolderName, null);
  assert.deepEqual(
    bundle.files.map((item) => item.relativePath),
    ["题目.pdf", "1/p1.jpg", "2/p2.jpg"],
  );
});

test("auto-detects single shared wrapper folder from webkitRelativePath picks", () => {
  const bundle = normalizeDroppedAssignmentFiles([
    { file: fakeFile("标准答案.pdf"), relativePath: "期中测试/标准答案.pdf" },
    { file: fakeFile("1.jpg"), relativePath: "期中测试/提交/1.jpg" },
  ]);

  assert.equal(bundle.rootFolderName, "期中测试");
  assert.deepEqual(
    bundle.files.map((item) => item.relativePath),
    ["标准答案.pdf", "提交/1.jpg"],
  );
});

test("skips OS junk and Office temporary lock files", () => {
  assert.equal(shouldSkipDroppedPath("作业/.DS_Store"), true);
  assert.equal(shouldSkipDroppedPath("作业/__MACOSX/._1.jpg"), true);
  assert.equal(shouldSkipDroppedPath("作业/~$题目.docx"), true);
  assert.equal(shouldSkipDroppedPath("作业/desktop.ini"), true);
  assert.equal(shouldSkipDroppedPath("作业/题目.docx"), false);
});
