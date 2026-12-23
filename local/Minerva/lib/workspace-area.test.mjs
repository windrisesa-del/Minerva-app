import test from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_WORKSPACE,
  ChatWorkspaceDefinition,
  defineChatWorkspace,
  GRADING_WORKSPACE,
} from "./workspace-area.ts";

test("provides frozen policy definitions for agent and grading workspaces", () => {
  assert.ok(AGENT_WORKSPACE instanceof ChatWorkspaceDefinition);
  assert.ok(GRADING_WORKSPACE instanceof ChatWorkspaceDefinition);
  assert.equal(AGENT_WORKSPACE.indicatorYVar, "--session-indicator-y");
  assert.equal(AGENT_WORKSPACE.indicatorHVar, "--session-indicator-h");
  assert.equal(GRADING_WORKSPACE.indicatorYVar, "--workbench-indicator-y");
  assert.equal(GRADING_WORKSPACE.indicatorHVar, "--workbench-indicator-h");
  assert.equal(GRADING_WORKSPACE.policy.forkScope, "same-folder");
  assert.equal(GRADING_WORKSPACE.emptyDefaultCopy(false), "暂无处理记录");
  assert.equal(GRADING_WORKSPACE.emptyDefaultCopy(true), "暂无未分类作业");
});

test("defineChatWorkspace supplies consistent defaults for new workspace areas", () => {
  const lessonPrep = defineChatWorkspace({
    id: "lesson-prep",
    ariaLabel: "备课项目与教案",
    defaultSectionHeading: "未分类",
  });
  assert.equal(lessonPrep.id, "lesson-prep");
  assert.equal(lessonPrep.policy.projectsHeading, "项目");
  assert.equal(lessonPrep.policy.createPageSubmitLabel, "创建项目");
  assert.equal(lessonPrep.policy.createPageCancelLabel, "返回");
  assert.equal(lessonPrep.policy.forkScope, "same-folder");
  assert.equal(lessonPrep.indicatorYVar, "--session-indicator-y");
});
