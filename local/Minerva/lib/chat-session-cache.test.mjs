import assert from "node:assert/strict";
import test from "node:test";
import { appendCompletedChatMessage, chatSessionKey, createChatReadGuard, createChatSessionCache, mergeChatSnapshot, prependChatPage } from "./chat-session-cache.ts";

const message = (text, timestamp = 1) => ({ role: "assistant", timestamp, content: [{ type: "text", text }] });
const node = (id, children = []) => ({ entry: { id }, children });
function snapshot(ids, { sid = "s", leaf = ids.at(-1) ?? null, hasMore = false, tree = [] } = {}) {
  return { sessionId: sid, filePath: "s.jsonl", totalActiveMs: 10, tree, leafId: leaf,
    context: { messages: ids.map((id, i) => message(id, i)), entryIds: ids, oldestEntryId: ids[0] ?? null, hasMore, thinkingLevel: "auto", model: null } };
}

test("scope includes exact session, directory and project identity", () => {
  const base = { id: "s", cwd: "C:/one", minervaProjectId: null };
  const keys = [base, { ...base, id: "other" }, { ...base, cwd: "c:/one" }, { ...base, minervaProjectId: "p" }].map(chatSessionKey);
  assert.equal(new Set(keys).size, 4);
});

test("warm snapshots and branch-specific reading state survive navigation independently", () => {
  const cache = createChatSessionCache();
  const first = snapshot(["a"]);
  const second = snapshot(["b"]);
  const view = { scrollTop: 217, atBottom: false, anchorId: "a", anchorOffset: -8, expanded: { a: true } };
  cache.write("scope", first, view);
  cache.write("scope", second);
  assert.strictEqual(cache.read("scope").data, second);
  assert.deepEqual(cache.read("scope", "a").view, view);
  assert.equal(cache.read("other"), undefined);
  cache.updateView("scope", "b", { ...view, scrollTop: 60, expanded: { b: false } });
  assert.deepEqual(cache.read("scope", "a").view.expanded, { a: true });
  assert.deepEqual(cache.read("scope", "b").view.expanded, { b: false });
});

test("fresh authoritative writes preserve saved view but never retain execution state", () => {
  const cache = createChatSessionCache();
  const data = snapshot(["a"]);
  const view = { scrollTop: 30, atBottom: false, expanded: {} };
  cache.write("s", data, view);
  cache.write("s", { ...data, totalActiveMs: 20 });
  assert.deepEqual(Object.keys(cache.read("s")).sort(), ["data", "view"]);
  assert.deepEqual(cache.read("s").view, view);
});

test("LRU and byte budgets evict old snapshots and reject oversized attachments", () => {
  const cache = createChatSessionCache({ maxEntries: 2 });
  cache.write("a", snapshot(["a"]));
  cache.write("b", snapshot(["b"]));
  cache.read("a");
  cache.write("c", snapshot(["c"]));
  assert.equal(cache.read("b"), undefined);
  assert.ok(cache.read("a"));
  const bounded = createChatSessionCache({ maxBytes: 2000 });
  bounded.write("a", snapshot(["a"]));
  bounded.write("big", snapshot(["x".repeat(2000)]));
  assert.equal(bounded.read("big"), undefined);
  assert.ok(bounded.read("a"));
});

test("removing a deleted session clears all its branches without affecting other chats", () => {
  const cache = createChatSessionCache();
  cache.write("s", snapshot(["a"]));
  cache.write("s", snapshot(["b"]));
  cache.write("other", snapshot(["c"], { sid: "other" }));
  cache.removeSession("s");
  assert.equal(cache.read("s", "a"), undefined);
  assert.equal(cache.read("s", "b"), undefined);
  assert.ok(cache.read("other"));
});

test("growing saved disclosure state is included in the cache byte budget", () => {
  const data = snapshot(["a"]);
  const cache = createChatSessionCache({ maxBytes: JSON.stringify(data).length * 2 + 200 });
  cache.write("s", data);
  assert.ok(cache.read("s"));
  cache.updateView("s", "a", { scrollTop: 0, atBottom: true, expanded: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`entry-${i}`, true])) });
  assert.equal(cache.read("s"), undefined);
});

test("a late read cannot win after a newer read, live completion, local send or branch change", async () => {
  for (const action of ["new read", "live completion", "local send", "branch change", "unmount"]) {
    const guard = createChatReadGuard();
    let finish;
    const result = new Promise(resolve => { finish = resolve; });
    const old = guard.begin();
    const pending = result.then(value => guard.isCurrent(old) ? value : "ignored");
    const newest = action === "new read" ? guard.begin() : (guard.invalidate(), null);
    finish("old snapshot");
    assert.equal(await pending, "ignored", action);
    if (newest !== null) assert.ok(guard.isCurrent(newest));
  }
});

test("tail revalidation retains older pages on the same branch without duplicating IDs", () => {
  const previous = snapshot(["a", "b", "c", "d"], { hasMore: true });
  const incoming = snapshot(["c", "d"], { hasMore: true });
  const merged = mergeChatSnapshot(previous, incoming);
  assert.deepEqual(merged.context.entryIds, ["a", "b", "c", "d"]);
  assert.equal(merged.context.oldestEntryId, "a");
  assert.equal(merged.context.hasMore, true);
  assert.strictEqual(merged.context.messages[2], incoming.context.messages[0]);
});

test("a proven descendant can extend the cached tail while retaining paginated history", () => {
  const previous = snapshot(["a", "b", "c"]);
  const incoming = snapshot(["b", "c", "d"], { hasMore: true, tree: [node("a", [node("b", [node("c", [node("d")])])])] });
  assert.deepEqual(mergeChatSnapshot(previous, incoming).context.entryIds, ["a", "b", "c", "d"]);
});

test("a sibling branch, compaction reset, missing overlap or other session cannot inherit old pages", () => {
  const previous = snapshot(["a", "b", "c"]);
  const cases = [
    snapshot(["b", "x"], { hasMore: true, tree: [node("a", [node("b", [node("c"), node("x")])])] }),
    snapshot(["summary", "d"], { hasMore: false }),
    snapshot(["x", "c"], { hasMore: true }),
    snapshot(["b", "c"], { sid: "other", hasMore: true }),
    snapshot(["b", "c"], { hasMore: false }),
  ];
  for (const incoming of cases) assert.strictEqual(mergeChatSnapshot(previous, incoming), incoming);
});

test("paging deduplicates overlap and preserves latest branch settings and tail", () => {
  const current = snapshot(["c", "d"]);
  const older = snapshot(["a", "b", "c"], { hasMore: true }).context;
  const next = prependChatPage(current, older);
  assert.deepEqual(next.context.entryIds, ["a", "b", "c", "d"]);
  assert.equal(next.leafId, "d");
  assert.equal(next.context.oldestEntryId, "a");
  assert.strictEqual(next.context.messages[2], current.context.messages[0]);
});

test("late SSE assistant/tool completions already in the snapshot do not duplicate", () => {
  const completed = message("done", 17);
  const messages = [completed];
  assert.strictEqual(appendCompletedChatMessage(messages, completed), messages);
  assert.equal(appendCompletedChatMessage(messages, message("done", 18)).length, 2);
  const tool = { role: "toolResult", toolCallId: "t1", timestamp: 19, content: [] };
  assert.equal(appendCompletedChatMessage([tool], { ...tool }).length, 1);
  assert.equal(appendCompletedChatMessage([tool], { ...tool, toolCallId: "t2" }).length, 2);
});

test("same-text user deliveries and messages without timestamps are not guessed to be duplicates", () => {
  const user = { role: "user", content: "again", timestamp: 17 };
  assert.equal(appendCompletedChatMessage([user], { ...user }).length, 2);
  const assistant = { ...message("done"), timestamp: undefined };
  assert.equal(appendCompletedChatMessage([assistant], assistant).length, 2);
});
