import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url);
const { attachMinervaProjectMembership, sessionProjectId } = await jiti.import("./minerva-project-membership.ts");
const { projectNavigationState } = await jiti.import("./minerva-project-navigation.ts");
const session = (id, parent, extra = {}) => ({ id, cwd: "/tmp", modified: "2026-10-01", ...(parent ? { relation: { kind: "subagent", parentSessionId: parent } } : {}), ...extra });

test("nested subagent membership is independent of session order", () => {
  const sessions = [session("grandchild", "child"), session("child", "root"), session("root")];
  const index = { sessionProjects: { root: "p" } };
  for (const order of [sessions, [...sessions].reverse()]) {
    assert.deepEqual(attachMinervaProjectMembership(order, index).map((item) => item.minervaProjectId), ["p", "p", "p"]);
  }
  assert.equal(sessionProjectId("grandchild", index, sessions), "p");
});

test("explicit independent membership and legacy sessions are not assigned by cwd", () => {
  const result = attachMinervaProjectMembership([session("root"), session("child", "root"), session("legacy")], { sessionProjects: { root: "p", child: null } });
  assert.equal(result[1].minervaProjectId, null);
  assert.equal(result[2].minervaProjectId, undefined);
});

test("cyclic or missing parent metadata terminates without inventing membership", () => {
  const sessions = [session("a", "b"), session("b", "a"), session("c", "missing")];
  assert.deepEqual(attachMinervaProjectMembership(sessions, { sessionProjects: {} }), sessions);
});

test("archive hides project chats in both lists and preserves empty active projects", () => {
  const projects = [{ id: "archived", updatedAt: "2026-10-01", archivedAt: "2026-10-02" }, { id: "empty", updatedAt: "2026-10-01" }];
  const state = projectNavigationState(projects, [session("a", null, { minervaProjectId: "archived" }), session("legacy"), session("internal", null, { minervaInternal: true })]);
  assert.deepEqual(state.sortedProjects.map((item) => item.id), ["empty"]);
  assert.deepEqual(state.recent.map((item) => item.root.id), ["legacy"]);
  assert.equal(state.byProject.has("archived"), false);
});

test("project chats stay in the project tree and count nested activity once", () => {
  const sessions = attachMinervaProjectMembership([session("child", "root", { modified: "2026-10-03" }), session("root")], { sessionProjects: { root: "p" } });
  const state = projectNavigationState([{ id: "p", updatedAt: "2026-10-01" }, { id: "q", updatedAt: "2026-10-02" }], sessions);
  assert.equal(state.sortedProjects[0].id, "p");
  assert.deepEqual(state.recent, []);
  assert.equal(state.byProject.get("p")[0].subagents.length, 1);
  assert.equal(state.byProject.get("p")[0].latestModified, "2026-10-03");
});

test("recent contains only independent and legacy chats, excluding every project membership", () => {
  const sessions = attachMinervaProjectMembership([
    session("project", null, { modified: "2026-10-06" }),
    session("project-child", "project", { modified: "2026-10-07" }),
    session("archived"),
    session("missing-project"),
    session("independent", null, { modified: "2026-10-02" }),
    session("independent-child", "independent", { modified: "2026-10-05" }),
    session("legacy", null, { modified: "2026-10-03" }),
    session("internal", null, { minervaInternal: true }),
  ], { sessionProjects: { project: "p", archived: "a", "missing-project": "missing", independent: null } });
  const projects = [{ id: "p", updatedAt: "2026-10-01" }, { id: "a", updatedAt: "2026-10-01", archivedAt: "2026-10-02" }];
  const state = projectNavigationState(projects, sessions);
  assert.deepEqual(state.recent.map((family) => family.root.id), ["independent", "legacy"]);
  assert.deepEqual(state.byProject.get("p").map((family) => family.root.id), ["project"]);
  assert.deepEqual(state.recent[0].subagents.map((item) => item.id), ["independent-child"]);
  assert.deepEqual(state.byProject.get("p")[0].subagents.map((item) => item.id), ["project-child"]);
  const projectIds = new Set([...state.byProject.values()].flat().map((family) => family.root.id));
  assert.ok(state.recent.every((family) => !projectIds.has(family.root.id)));
});
