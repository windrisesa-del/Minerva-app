import test from "node:test";
import assert from "node:assert/strict";

import { groupAssignmentsByFolder, groupWorkbenchesByFolder } from "./assignment-folders.ts";

const folders = [
  {
    id: "folder-new",
    name: "期中复习",
    sort_order: 0,
    created_at: "2026-11-30T10:00:00Z",
    updated_at: "2026-11-30T10:00:00Z",
    assignment_count: 1,
  },
  {
    id: "folder-old",
    name: "第一章 函数",
    sort_order: 0,
    created_at: "2026-11-20T10:00:00Z",
    updated_at: "2026-11-20T10:00:00Z",
    assignment_count: 1,
  },
  {
    id: "folder-empty",
    name: "待整理",
    sort_order: 0,
    created_at: "2026-11-10T10:00:00Z",
    updated_at: "2026-11-10T10:00:00Z",
    assignment_count: 0,
  },
];

const baseAssignment = {
  published_at: "2026-11-29T08:00:00Z",
  due_at: null,
  created_at: "2026-11-29T08:00:00Z",
  class_id: "class-1",
  class_name: "高一(1)班",
  item_count: 5,
  max_score: 100,
  student_count: 40,
  submission_count: 40,
  completed_count: 40,
  completion_rate: 100,
  average_score: 88,
};

const assignments = [
  { ...baseAssignment, id: "a1", title: "函数定义域", status: "graded", folder_id: "folder-old", folder_name: "第一章 函数" },
  { ...baseAssignment, id: "a2", title: "期中模拟卷一", status: "ungraded", folder_id: "folder-new", folder_name: "期中复习" },
  { ...baseAssignment, id: "a3", title: "开学摸底测", status: "graded", folder_id: null, folder_name: null },
  { ...baseAssignment, id: "a4", title: "旧归档练习", status: "archived", folder_id: "folder-old", folder_name: "第一章 函数" },
];

test("keeps folder order and includes empty folders in default view", () => {
  const result = groupAssignmentsByFolder(assignments, folders, { query: "", status: "current" });
  assert.equal(result.hasFolders, true);
  assert.equal(result.isFiltering, false);
  assert.deepEqual(
    result.folderGroups.map((group) => [group.folder.id, group.assignments.map((item) => item.id)]),
    [
      ["folder-new", ["a2"]],
      ["folder-old", ["a1"]],
      ["folder-empty", []],
    ],
  );
  assert.deepEqual(result.uncategorized.map((item) => item.id), ["a3"]);
});

test("hides empty folders when filtering by status and matches folder names in search", () => {
  const ungraded = groupAssignmentsByFolder(assignments, folders, { query: "", status: "ungraded" });
  assert.equal(ungraded.isFiltering, true);
  assert.deepEqual(ungraded.folderGroups.map((group) => group.folder.id), ["folder-new"]);
  assert.equal(ungraded.uncategorized.length, 0);

  const byFolderName = groupAssignmentsByFolder(assignments, folders, { query: "函数", status: "current" });
  assert.deepEqual(byFolderName.folderGroups.map((group) => group.folder.id), ["folder-old"]);
  assert.deepEqual(byFolderName.folderGroups[0].assignments.map((item) => item.id), ["a1"]);

  const archived = groupAssignmentsByFolder(assignments, folders, { query: "", status: "archived" });
  assert.deepEqual(archived.folderGroups.map((group) => group.folder.id), ["folder-old"]);
  assert.deepEqual(archived.folderGroups[0].assignments.map((item) => item.id), ["a4"]);
});

test("falls back to uncategorized when no folders exist or folder_id is orphaned", () => {
  const noFolders = groupAssignmentsByFolder(assignments, [], { query: "", status: "current" });
  assert.equal(noFolders.hasFolders, false);
  assert.deepEqual(noFolders.uncategorized.map((item) => item.id), ["a1", "a2", "a3"]);
});

test("groups workbenches into project folders and uncategorized while keeping folder order", () => {
  const workbenches = [
    { assignmentId: "w1", title: "一模", folderId: "folder-old" },
    { assignmentId: "w2", title: "期中", folderId: "folder-new" },
    { assignmentId: "w3", title: "随堂", folderId: null },
    { assignmentId: "w4", title: "孤儿", folderId: "missing-folder" },
  ];
  const grouped = groupWorkbenchesByFolder(workbenches, folders);
  assert.equal(grouped.hasFolders, true);
  assert.deepEqual(
    grouped.folderGroups.map((group) => [group.folder.id, group.workbenches.map((item) => item.assignmentId)]),
    [
      ["folder-new", ["w2"]],
      ["folder-old", ["w1"]],
      ["folder-empty", []],
    ],
  );
  assert.deepEqual(grouped.uncategorized.map((item) => item.assignmentId), ["w3", "w4"]);
});
