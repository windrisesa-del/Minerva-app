import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Loaded through jiti so the module's own extensionless imports resolve the way
// the app resolves them (tsconfig moduleResolution: "bundler"); bare
// `import("./path-security.ts")` only works while that file has no imports.
async function loadSubject() {
  const { createJiti } = await import("jiti");
  return createJiti(import.meta.url).import("./path-security.ts");
}

test("rejects an existing path that escapes an allowed root through a symlink", async (t) => {
  const { isExistingPathWithinRoots, isPathWithinRoots } = await loadSubject();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-file-access-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const allowed = path.join(base, "allowed");
  const outside = path.join(base, "outside");
  fs.mkdirSync(allowed);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "secret.txt"), "secret");
  const link = path.join(allowed, "link");
  fs.symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir");
  const target = path.join(link, "secret.txt");
  const roots = new Set([allowed]);

  assert.equal(isPathWithinRoots(target, roots), true);
  assert.equal(isExistingPathWithinRoots(target, roots), false);
});

test("an empty saved project remains browsable after runtime root caches are cleared", async (t) => {
  const { createJiti } = await import("jiti");
  const jiti = createJiti(import.meta.url);
  const store = await jiti.import("./minerva-project-store.ts");
  const { getAllowedFileRoots, normalizeSlashes } = await jiti.import("./file-access.ts");
  const { invalidateSessionListCache } = await jiti.import("./session-reader.ts");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "minerva-empty-project-"));
  const folder = path.join(root, "workspace");
  fs.mkdirSync(folder);
  const oldDir = process.env.PI_CODING_AGENT_DIR;
  const oldCache = globalThis.__piAllowedRootsCache;
  process.env.PI_CODING_AGENT_DIR = root;
  invalidateSessionListCache();
  t.after(() => {
    if (oldDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = oldDir;
    globalThis.__piAllowedRootsCache = oldCache;
    invalidateSessionListCache();
    const resolved = fs.realpathSync(root);
    const relative = path.relative(fs.realpathSync(os.tmpdir()), resolved);
    assert.ok(!path.isAbsolute(relative) && !relative.startsWith("..") && path.basename(resolved).startsWith("minerva-empty-project-"));
    fs.rmSync(resolved, { recursive: true });
  });
  const { project } = await store.createProject({ folderPath: folder });
  globalThis.__piAllowedRootsCache = undefined;
  assert.equal((await getAllowedFileRoots()).has(normalizeSlashes(folder)), true);
  await store.updateProject(project.id, { archived: true });
  globalThis.__piAllowedRootsCache = undefined;
  assert.equal((await getAllowedFileRoots()).has(normalizeSlashes(folder)), false);
});

test("an independent draft remains browsable after restart without granting unissued folders", async (t) => {
  const { createJiti } = await import("jiti");
  const jiti = createJiti(import.meta.url);
  const { createIndependentChatWorkspace, independentChatRoot } = await jiti.import("./independent-chat-workspace.ts");
  const { getAllowedFileRoots, normalizeSlashes } = await jiti.import("./file-access.ts");
  const { invalidateSessionListCache } = await jiti.import("./session-reader.ts");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "minerva-draft-access-"));
  const oldDir = process.env.PI_CODING_AGENT_DIR;
  const oldCache = globalThis.__piAllowedRootsCache;
  const oldAdditional = globalThis.__piAdditionalAllowedRoots;
  process.env.PI_CODING_AGENT_DIR = root;
  t.after(() => {
    if (oldDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = oldDir;
    globalThis.__piAllowedRootsCache = oldCache;
    globalThis.__piAdditionalAllowedRoots = oldAdditional;
    invalidateSessionListCache();
    const resolved = fs.realpathSync(root);
    const relative = path.relative(fs.realpathSync(os.tmpdir()), resolved);
    assert.ok(!path.isAbsolute(relative) && !relative.startsWith("..") && path.basename(resolved).startsWith("minerva-draft-access-"));
    fs.rmSync(resolved, { recursive: true });
  });
  const draft = await createIndependentChatWorkspace();
  const unissued = path.join(independentChatRoot(), "unissued");
  fs.mkdirSync(unissued);
  globalThis.__piAllowedRootsCache = undefined;
  globalThis.__piAdditionalAllowedRoots = new Set();
  invalidateSessionListCache();
  const allowed = await getAllowedFileRoots();
  assert.equal(allowed.has(normalizeSlashes(draft)), true);
  assert.equal(allowed.has(normalizeSlashes(unissued)), false);
  assert.equal(allowed.has(normalizeSlashes(independentChatRoot())), false);
});
