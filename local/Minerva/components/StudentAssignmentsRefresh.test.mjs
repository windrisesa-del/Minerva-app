import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { createJiti } from "jiti";

// Exercise the component's real effects and handlers with isolated hooks and
// responses. No live database, browser global, or model endpoint is used.
async function fixture(run, props = {}) {
  const temp = await mkdtemp(join(tmpdir(), "minerva-assignment-refresh-"));
  const original = { fetch: globalThis.fetch, window: globalThis.window, document: globalThis.document, harness: globalThis.__assignmentRefreshHarness };
  const cells = [];
  let cursor = 0;
  let effects = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((item, index) => Object.is(item, b[index]));
  const hooks = {
    useState(initial) {
      const index = cursor++;
      cells[index] ??= { value: typeof initial === "function" ? initial() : initial };
      return [cells[index].value, (value) => { cells[index].value = typeof value === "function" ? value(cells[index].value) : value; }];
    },
    useRef(value) { const index = cursor++; cells[index] ??= { current: value }; return cells[index]; },
    useMemo(factory, deps) {
      const index = cursor++;
      if (!same(cells[index]?.deps, deps)) cells[index] = { deps, value: factory() };
      return cells[index].value;
    },
    useCallback(callback, deps) { return hooks.useMemo(() => callback, deps); },
    useEffect(effect, deps) {
      const index = cursor++;
      if (same(cells[index]?.deps, deps)) return;
      const previous = cells[index];
      cells[index] = { deps };
      effects.push(() => { previous?.cleanup?.(); cells[index].cleanup = effect(); });
    },
  };
  hooks.useLayoutEffect = hooks.useEffect;
  const events = new Map();
  const timers = new Map();
  let nextTimer = 0;
  const eventTarget = (prefix) => ({
    addEventListener: (type, listener) => events.set(prefix + type, listener),
    removeEventListener: (type, listener) => { if (events.get(prefix + type) === listener) events.delete(prefix + type); },
  });
  globalThis.window = { ...eventTarget("window:"), localStorage: { getItem: () => null, setItem: () => {} },
    setInterval: (callback, delay) => { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearInterval: (id) => timers.delete(id),
  };
  globalThis.document = { ...eventTarget("document:"), visibilityState: "visible" };
  globalThis.__assignmentRefreshHarness = hooks;
  const shim = join(temp, "react-shim.mjs");
  const require = createRequire(import.meta.url);
  const reactUrl = new URL("file:///" + require.resolve("react").replaceAll("\\", "/")).href;
  await writeFile(shim, `import * as React from ${JSON.stringify(reactUrl)};
export * from ${JSON.stringify(reactUrl)};
export default React;
${["useState", "useRef", "useMemo", "useCallback", "useEffect", "useLayoutEffect"].map(name => `export const ${name} = (...args) => globalThis.__assignmentRefreshHarness.${name}(...args);`).join("\n")}`);
  const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, alias: { "@": process.cwd(), "react/jsx-runtime": require.resolve("react/jsx-runtime"), react: shim }, moduleCache: false });
  const { StudentAssignments } = await jiti.import("./StudentAssignments.tsx");
  let tree;
  const render = () => { cursor = 0; tree = StudentAssignments(props); const pending = effects; effects = []; pending.forEach(effect => effect()); return tree; };
  const settle = async () => {
    for (let i = 0; i < 4; i++) { await new Promise(resolve => setImmediate(resolve)); render(); }
  };
  const find = (predicate, node = tree) => {
    const found = [];
    const walk = (item) => {
      if (Array.isArray(item)) { item.forEach(walk); return; }
      if (!item || typeof item !== "object") return;
      if (predicate(item)) found.push(item);
      walk(item.props?.children);
    };
    walk(node);
    return found;
  };
  const rows = ["a", "b"].map(id => ({ id, title: "作业" + id, status: "grading", class_name: "测试班", student_count: 1, completed_count: 1, completion_rate: 100, item_count: 1, max_score: 100, average_score: 10, created_at: "2026-10-03T12:00:00+08:00", published_at: null }));
  const calls = [];
  let running = true;
  let fail = false;
  let heldDetail = null;
  globalThis.fetch = async (url) => {
    calls.push(url);
    if (fail) throw new Error("offline");
    if (url === "/api/grading/runs") return Response.json({ runs: [{ assignmentId: "a", sessionId: "marker", startedAt: "2026-10-03", running, status: running ? "running" : "completed" }] });
    if (url === "/api/evaluator/runs") return Response.json({ runs: [{ assignmentId: "a", sessionId: "evaluator", startedAt: "2026-10-03", running, status: running ? "running" : "completed" }] });
    if (url === "/api/student-assignments") return Response.json({ summary: {}, assignments: rows });
    if (heldDetail && url.endsWith("id=b")) return heldDetail;
    const id = new URL(url, "http://test").searchParams.get("id");
    return Response.json({ assignment: rows.find(row => row.id === id), students: [] });
  };
  try {
    render(); await settle();
    await run({ rows, calls, find, settle, render, events, timers,
      complete: () => { running = false; rows.forEach(row => { row.status = "graded"; row.average_score = 88; }); },
      offline: (value) => { fail = value; },
      holdDetail: (promise) => { heldDetail = promise; },
    });
  } finally {
    cells.forEach(cell => cell?.cleanup?.());
    Object.assign(globalThis, { fetch: original.fetch, window: original.window, document: original.document, __assignmentRefreshHarness: original.harness });
    const resolved = await realpath(temp);
    const inside = relative(await realpath(tmpdir()), resolved);
    assert.ok(!isAbsolute(inside) && !inside.startsWith("..") && basename(resolved).startsWith("minerva-assignment-refresh-"));
    await rm(resolved, { recursive: true, force: true });
  }
}

test("task completion refreshes the current assignment and report without blanking the report", () => fixture(async ({ find, timers, complete, settle }) => {
  const report = () => find(node => node.type?.name === "AssignmentSummary")[0];
  const first = report();
  assert.equal(first.props.assignmentId, "a");
  complete();
  await [...timers.values()].find(timer => timer.delay === 4000).callback();
  await settle();
  assert.equal(report().key, first.key);
  assert.ok(report().props.refreshKey > first.props.refreshKey);
  assert.equal(find(node => node.type === "strong" && node.props.children === "作业a").length, 1);
  assert.ok([...timers.values()].some(timer => timer.delay === 30000));
}));

test("returning to the page and reconnecting refresh data; hidden-page polling does not", () => fixture(async ({ calls, events, timers, settle }) => {
  globalThis.document.visibilityState = "hidden";
  const before = calls.length;
  await [...timers.values()][0].callback();
  assert.equal(calls.length, before);
  globalThis.document.visibilityState = "visible";
  for (const event of ["document:visibilitychange", "window:focus", "window:online"]) {
    const start = calls.filter(url => url === "/api/student-assignments").length;
    events.get(event)(); await settle();
    assert.ok(calls.filter(url => url === "/api/student-assignments").length > start);
  }
}));

test("retry restores the selected assignment after its detail request fails", () => fixture(async ({ find, offline, settle }) => {
  offline(true);
  find(node => node.props?.className === "assignment-index-card-main")[1].props.onClick();
  await settle();
  const retry = find(node => node.type === "button" && node.props.children === "重试")[0];
  assert.equal(retry.props.disabled, false);
  offline(false);
  retry.props.onClick();
  await settle();
  assert.equal(find(node => node.type?.name === "AssignmentSummary")[0].props.assignmentId, "b");
}));

test("late detail responses cannot overwrite a newer selection; background failures preserve the current report", () => fixture(async ({ find, holdDetail, offline, timers, settle }) => {
  let release;
  holdDetail(new Promise(resolve => { release = resolve; }));
  const cards = () => find(node => node.props?.className === "assignment-index-card-main");
  cards()[1].props.onClick();
  cards()[0].props.onClick();
  await settle();
  release(Response.json({ assignment: { id: "b", title: "迟到的作业b" }, students: [] }));
  await settle();
  assert.equal(find(node => node.type?.name === "AssignmentSummary")[0].props.assignmentId, "a");
  offline(true);
  await [...timers.values()][0].callback(); await settle();
  assert.equal(find(node => node.type?.name === "AssignmentSummary")[0].props.assignmentId, "a");
  offline(false);
}));

test("the assignment sheet toggles its own session and defaults to results for a different assignment", () => fixture(async ({ find, render, settle }) => {
  const summary = () => find(node => node.type?.name === "AssignmentSummary")[0].props;
  const toggle = () => { summary().headerAction.props.onClick(); render(); };

  assert.equal(summary().headerAction.props["aria-label"], "切换到批改会话");
  assert.equal(summary().sessionView, null);
  toggle();
  assert.equal(summary().headerAction.props["aria-label"], "切换到批改结果");
  assert.equal(summary().sessionView.props.assignmentId, "a");
  summary().sessionView.props.onSessionTitleChange("复核批改记录");
  render();
  assert.equal(summary().sessionTitle, "复核批改记录");
  toggle();
  assert.equal(summary().sessionView, null);
  assert.equal(summary().sessionTitle, null);
  toggle();

  find(node => node.props?.className === "assignment-index-card-main")[1].props.onClick();
  await settle();
  assert.equal(summary().assignmentId, "b");
  assert.equal(summary().sessionView, null);
  assert.equal(summary().sessionTitle, null);
  toggle();
  assert.equal(summary().sessionView.props.assignmentId, "b");
}));

test("a legacy fork link opens the correct assignment and its shortcut can reopen the main chat", () => {
  let openRecords;
  return fixture(async ({ find, render }) => {
  const summary = () => find(node => node.type?.name === "AssignmentSummary")[0].props;
  assert.equal(summary().assignmentId, "b");
  assert.equal(summary().sessionView.props.forkSessionId, "historic-fork");
  summary().sessionView.props.renderProcessShortcut({ available: false });
  openRecords();
  render();
  const records = find(node => node.type?.name === "AssignmentSessionRecords")[0];
  assert.equal(records.props.assignmentId, "b");
  records.props.onOpen(null);
  render();
  assert.equal(summary().sessionView.props.assignmentId, "b");
  assert.equal(summary().sessionView.props.forkSessionId, undefined);
  }, { requestedAssignmentId: "b", requestedForkSessionId: "historic-fork",
    renderProcessShortcut: (_control, open) => { openRecords = open; } });
});
