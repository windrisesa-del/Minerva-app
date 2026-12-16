import assert from "node:assert/strict";
import test from "node:test";

import { createSettingsCache, settingsCache, settingsKeys } from "./settings-cache.ts";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

test("keys encode the family and exact cwd without normalizing paths", () => {
  assert.deepEqual([
    settingsKeys.shell, settingsKeys.archives, settingsKeys.grading,
    settingsKeys.modelConfig, settingsKeys.auth,
  ], ["shell", "archives", "grading", "models-config", "auth-providers"]);
  assert.equal(settingsKeys.runtimeModels(), settingsKeys.runtimeModels(null));
  assert.notEqual(settingsKeys.runtimeModels(), settingsKeys.runtimeModels(""));
  const paths = ["C:\\Project", "c:\\Project", "C:/Project", "C:\\Project ", "/a:b", '/a"b'];
  const keys = paths.flatMap((cwd) => [
    settingsKeys.runtimeModels(cwd), settingsKeys.skills(cwd), settingsKeys.plugins(cwd),
  ]);
  assert.equal(new Set(keys).size, paths.length * 3);
  assert.equal(JSON.parse(settingsKeys.skills(paths[0]).slice("skills:".length)), paths[0]);
  assert.equal(typeof settingsCache.load, "function");
});

test("factory instances, families and cwd values have isolated state", async () => {
  const first = createSettingsCache();
  const second = createSettingsCache();
  const firstKey = settingsKeys.skills("/first");
  const otherKeys = [settingsKeys.skills("/second"), settingsKeys.plugins("/first")];
  first.write(firstKey, ["first"]);
  for (const key of otherKeys) first.write(key, [key]);
  second.write(firstKey, ["other instance"]);
  first.invalidate(firstKey);
  await first.load(firstKey, async () => ["fresh"]);
  assert.deepEqual(first.getSnapshot(firstKey).data, ["fresh"]);
  assert.deepEqual(second.getSnapshot(firstKey).data, ["other instance"]);
  for (const key of otherKeys) assert.deepEqual(first.getSnapshot(key).data, [key]);
});

test("snapshots stay stable between changes and subscriptions are scoped", () => {
  const cache = createSettingsCache();
  const key = settingsKeys.shell;
  const empty = cache.getSnapshot(key);
  assert.strictEqual(cache.getSnapshot(key), empty);
  const seen = [];
  const listener = () => seen.push(cache.getSnapshot(key));
  const unsubscribe = cache.subscribe(key, listener);
  const unsubscribeSecond = cache.subscribe(key, listener);
  assert.strictEqual(cache.getSnapshot(key), empty);
  const value = { enabled: true };
  cache.write(settingsKeys.auth, "unrelated");
  assert.equal(seen.length, 0);
  cache.write(key, value);
  const written = cache.getSnapshot(key);
  assert.strictEqual(written.data, value);
  assert.notStrictEqual(written, empty);
  assert.strictEqual(cache.getSnapshot(key), written);
  assert.equal(seen.length, 2);
  cache.write(key, value);
  assert.strictEqual(cache.getSnapshot(key), written);
  assert.equal(seen.length, 2);
  unsubscribe();
  unsubscribe();
  cache.invalidate(key);
  assert.equal(seen.length, 3);
  assert.strictEqual(seen[2].data, value);
  assert.equal(seen[2].invalidated, 1);
  unsubscribeSecond();
  cache.invalidate(key);
  assert.equal(seen.length, 3);
  assert.equal(cache.getSnapshot(key).invalidated, 2);
});

test("warm values are immediately readable, fresh loads skip, and 30s expiry refreshes", async () => {
  let time = 0;
  let calls = 0;
  const cache = createSettingsCache({ now: () => time });
  const key = settingsKeys.archives;
  const value = { items: [1] };
  await cache.load(key, async () => { calls += 1; return value; });
  const warm = cache.getSnapshot(key);
  assert.strictEqual(warm.data, value);
  time = 29_999;
  assert.strictEqual(await cache.load(key, async () => { calls += 1; return {}; }), value);
  assert.strictEqual(cache.getSnapshot(key), warm);
  assert.equal(calls, 1);
  time = 30_000;
  const next = deferred();
  const refreshing = cache.load(key, () => { calls += 1; return next.promise; });
  assert.strictEqual(cache.getSnapshot(key).data, value);
  assert.equal(cache.getSnapshot(key).fetching, true);
  next.resolve({ items: [2] });
  assert.deepEqual(await refreshing, { items: [2] });
  assert.equal(calls, 2);
  assert.equal(cache.getSnapshot(key).fetching, false);
  assert.equal(cache.getSnapshot(key).invalidated, 0);
});

test("writes are fresh and maxAgeMs can shorten or bypass the default age", async () => {
  let time = 100;
  let calls = 0;
  const cache = createSettingsCache({ now: () => time });
  const key = settingsKeys.grading;
  const loader = async () => { calls += 1; return "loaded"; };
  cache.write(key, "written");
  time += 9;
  assert.equal(await cache.load(key, loader, { maxAgeMs: 10 }), "written");
  time += 1;
  assert.equal(await cache.load(key, loader, { maxAgeMs: 10 }), "loaded");
  await cache.load(key, loader, { maxAgeMs: 0 });
  await cache.load(key, loader, { force: true });
  assert.equal(calls, 3);
});

test("normal and forced concurrent loads share the current generation's promise", async () => {
  const cache = createSettingsCache();
  const key = settingsKeys.runtimeModels("/shared");
  const request = deferred();
  let calls = 0;
  const first = cache.load(key, () => { calls += 1; return request.promise; });
  const second = cache.load(key, async () => { throw new Error("duplicate"); });
  const forced = cache.load(key, async () => { throw new Error("duplicate force"); }, { force: true });
  assert.strictEqual(first, second);
  assert.strictEqual(first, forced);
  assert.equal(cache.getSnapshot(key).fetching, true);
  await Promise.resolve();
  assert.equal(calls, 1);
  request.resolve(["shared"]);
  assert.deepEqual(await first, ["shared"]);
  assert.equal(cache.getSnapshot(key).fetching, false);
});

for (const obsoleteFails of [false, true]) {
  for (const obsoleteFinishesFirst of [false, true]) {
    test(`invalidation protects replacement state: old ${obsoleteFails ? "failure" : "success"}, finishes ${obsoleteFinishesFirst ? "first" : "last"}`, async () => {
      const cache = createSettingsCache();
      const key = settingsKeys.plugins("/race");
      cache.write(key, "visible stale value");
      const obsolete = deferred();
      const oldLoad = cache.load(key, () => obsolete.promise, { force: true });
      // Observe rejection immediately, even when this request finishes last.
      const observedOld = obsoleteFails ? assert.rejects(oldLoad, /obsolete failure/) : oldLoad;
      await Promise.resolve();
      cache.invalidate(key);
      const invalidated = cache.getSnapshot(key);
      assert.equal(invalidated.data, "visible stale value");
      assert.equal(invalidated.fetching, false);
      assert.equal(invalidated.invalidated, 1);
      const replacement = deferred();
      const newLoad = cache.load(key, () => replacement.promise);
      assert.notStrictEqual(newLoad, oldLoad);
      const pending = cache.getSnapshot(key);

      const finishOld = async () => {
        if (obsoleteFails) obsolete.reject(new Error("obsolete failure"));
        else obsolete.resolve("obsolete value");
        await observedOld;
      };
      if (obsoleteFinishesFirst) {
        await finishOld();
        assert.strictEqual(cache.getSnapshot(key), pending);
        assert.equal(cache.getSnapshot(key).fetching, true);
        assert.strictEqual(cache.load(key, async () => "unexpected", { force: true }), newLoad);
      }
      replacement.resolve("replacement value");
      await newLoad;
      const completed = cache.getSnapshot(key);
      if (!obsoleteFinishesFirst) await finishOld();
      assert.strictEqual(cache.getSnapshot(key), completed);
      assert.equal(completed.data, "replacement value");
      assert.equal(completed.fetching, false);
      assert.equal(completed.error, null);
      assert.equal(completed.invalidated, 1);
    });
  }
}

for (const obsoleteFails of [false, true]) {
  test(`write detaches an old ${obsoleteFails ? "failure" : "success"} and preserves a subsequent refresh`, async () => {
    const cache = createSettingsCache();
    const key = settingsKeys.modelConfig;
    const obsolete = deferred();
    const oldLoad = cache.load(key, () => obsolete.promise);
    const observedOld = obsoleteFails ? assert.rejects(oldLoad, /obsolete/) : oldLoad;
    await Promise.resolve();
    cache.write(key, { saved: true });
    const written = cache.getSnapshot(key);
    assert.deepEqual(written.data, { saved: true });
    assert.equal(written.fetching, false);
    assert.equal(written.invalidated, 0);
    const next = deferred();
    const newLoad = cache.load(key, () => next.promise, { force: true });
    const refreshing = cache.getSnapshot(key);
    if (obsoleteFails) obsolete.reject(new Error("obsolete"));
    else obsolete.resolve({ saved: false });
    await observedOld;
    assert.strictEqual(cache.getSnapshot(key), refreshing);
    assert.strictEqual(cache.load(key, async () => null), newLoad);
    next.resolve({ saved: "confirmed" });
    await newLoad;
    assert.deepEqual(cache.getSnapshot(key).data, { saved: "confirmed" });
  });
}

test("an old load cannot overwrite a fresh write even when no replacement request exists", async () => {
  const cache = createSettingsCache();
  const key = settingsKeys.shell;
  const obsolete = deferred();
  const oldLoad = cache.load(key, () => obsolete.promise);
  await Promise.resolve();
  cache.write(key, "saved");
  const written = cache.getSnapshot(key);
  obsolete.resolve("obsolete");
  assert.equal(await oldLoad, "obsolete");
  assert.strictEqual(cache.getSnapshot(key), written);
  assert.equal(await cache.load(key, async () => "unexpected"), "saved");
});

test("refresh errors retain data, release the request, and permit a normal retry", async () => {
  const cache = createSettingsCache();
  const key = settingsKeys.auth;
  cache.write(key, ["provider"]);
  await assert.rejects(cache.load(key, async () => {
    throw new Error("offline");
  }, { force: true }), /offline/);
  const failed = cache.getSnapshot(key);
  assert.deepEqual(failed.data, ["provider"]);
  assert.equal(failed.error, "offline");
  assert.equal(failed.fetching, false);
  const next = deferred();
  const retried = cache.load(key, () => next.promise, { maxAgeMs: Infinity });
  assert.equal(cache.getSnapshot(key).error, null);
  assert.equal(cache.getSnapshot(key).fetching, true);
  assert.strictEqual(cache.getSnapshot(key).data, failed.data);
  next.resolve(["recovered"]);
  await retried;
  assert.deepEqual(cache.getSnapshot(key).data, ["recovered"]);
  assert.equal(cache.getSnapshot(key).error, null);
});

test("synchronous loader failures and non-Error rejections also release the request", async () => {
  const cache = createSettingsCache();
  const key = settingsKeys.shell;
  const failure = cache.load(key, () => { throw new Error("sync failure"); });
  assert.equal(cache.getSnapshot(key).fetching, true);
  await assert.rejects(failure, /sync failure/);
  assert.equal(cache.getSnapshot(key).data, undefined);
  assert.equal(cache.getSnapshot(key).fetching, false);
  await assert.rejects(cache.load(key, () => Promise.reject("string failure")), (error) => error === "string failure");
  assert.equal(cache.getSnapshot(key).error, "string failure");
  await cache.load(key, async () => "recovered");
  assert.equal(cache.getSnapshot(key).error, null);
});

test("family invalidation reaches every exact family scope and leaves others fresh", async () => {
  const cache = createSettingsCache();
  const targeted = [
    settingsKeys.skills("/a:plugins"), settingsKeys.skills("/b"),
    settingsKeys.runtimeModels(), settingsKeys.runtimeModels("/b"), settingsKeys.auth,
  ];
  const untouched = [settingsKeys.plugins("/a:plugins"), settingsKeys.modelConfig, "skills-extra:/a"];
  for (const key of [...targeted, ...untouched]) cache.write(key, key);
  cache.invalidateFamilies("skills", "runtime-models", "auth-providers", "skills");
  for (const key of targeted) {
    assert.equal(cache.getSnapshot(key).data, key);
    assert.equal(cache.getSnapshot(key).invalidated, 1);
    assert.equal(await cache.load(key, async () => "refreshed"), "refreshed");
    assert.equal(cache.getSnapshot(key).invalidated, 1);
  }
  for (const key of untouched) {
    assert.equal(cache.getSnapshot(key).invalidated, 0);
    assert.equal(await cache.load(key, async () => "unexpected"), key);
  }
});

test("invalidation clears the old slot before notifying a reentrant subscriber", async () => {
  const cache = createSettingsCache();
  const key = settingsKeys.grading;
  const old = deferred();
  const fresh = deferred();
  const oldLoad = cache.load(key, () => old.promise);
  let newLoad;
  const unsubscribe = cache.subscribe(key, () => {
    const snapshot = cache.getSnapshot(key);
    if (snapshot.invalidated === 1 && !snapshot.fetching && snapshot.data === undefined) {
      newLoad = cache.load(key, () => fresh.promise);
    }
  });
  cache.invalidate(key);
  assert.ok(newLoad);
  assert.notStrictEqual(newLoad, oldLoad);
  old.resolve("old");
  await oldLoad;
  assert.equal(cache.getSnapshot(key).fetching, true);
  fresh.resolve("fresh");
  await newLoad;
  assert.equal(cache.getSnapshot(key).data, "fresh");
  unsubscribe();
});

test("inactive entries are bounded while subscribed and in-flight entries survive churn", async () => {
  const cache = createSettingsCache({ maxInactiveEntries: 2 });
  const pinned = settingsKeys.shell;
  const pendingKey = settingsKeys.runtimeModels("/pending");
  const unsubscribe = cache.subscribe(pinned, () => {});
  cache.write(pinned, "pinned");
  const request = deferred();
  const pending = cache.load(pendingKey, () => request.promise);
  for (let i = 0; i < 8; i += 1) cache.write(settingsKeys.plugins(`/cwd/${i}`), i);
  assert.equal(cache.getSnapshot(settingsKeys.plugins("/cwd/0")).data, undefined);
  assert.equal(cache.getSnapshot(settingsKeys.plugins("/cwd/6")).data, 6);
  assert.equal(cache.getSnapshot(settingsKeys.plugins("/cwd/7")).data, 7);
  assert.equal(cache.getSnapshot(pinned).data, "pinned");
  assert.equal(cache.getSnapshot(pendingKey).fetching, true);
  assert.strictEqual(cache.load(pendingKey, async () => "unexpected"), pending);
  request.resolve("pending completed");
  await pending;
  assert.equal(cache.getSnapshot(pendingKey).data, "pending completed");
  unsubscribe();
  cache.write(settingsKeys.plugins("/last"), "last");
  assert.equal(cache.getSnapshot(pinned).data, undefined);
});

test("eviction and recreation cannot let a detached request overwrite the new entry", async () => {
  const cache = createSettingsCache({ maxInactiveEntries: 1 });
  const key = settingsKeys.skills("/recreated");
  const old = deferred();
  const oldLoad = cache.load(key, () => old.promise);
  cache.invalidate(key);
  cache.write(settingsKeys.shell, "evict invalidated entry");
  assert.equal(cache.getSnapshot(key).data, undefined);
  cache.write(key, "recreated");
  const recreated = cache.getSnapshot(key);
  old.resolve("obsolete");
  await oldLoad;
  assert.strictEqual(cache.getSnapshot(key), recreated);
});

test("zero idle capacity does not evict active requests/subscribers or allocate on reads", async () => {
  const cache = createSettingsCache({ maxInactiveEntries: 0 });
  const key = settingsKeys.shell;
  const empty = cache.getSnapshot(key);
  for (let i = 0; i < 100; i += 1) assert.strictEqual(cache.getSnapshot(`unknown:${i}`), empty);
  const unsubscribe = cache.subscribe(key, () => {});
  await cache.load(key, async () => "active");
  assert.equal(cache.getSnapshot(key).data, "active");
  unsubscribe();
  assert.strictEqual(cache.getSnapshot(key), empty);
  const pending = cache.load(key, async () => "temporary");
  assert.equal(cache.getSnapshot(key).fetching, true);
  await pending;
  assert.strictEqual(cache.getSnapshot(key), empty);
  assert.throws(() => createSettingsCache({ maxInactiveEntries: -1 }), RangeError);
});
