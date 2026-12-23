import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, rmdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import test from "node:test";
import { createJiti } from "jiti";

const subject = await createJiti(import.meta.url).import("./minerva-project-store.ts");
const exec = promisify(execFile);

async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "minerva-project-test-"));
  const folderA = join(root, "folder-a");
  const folderB = join(root, "folder-b");
  const file = join(root, "projects.json");
  await mkdir(folderA); await mkdir(folderB);
  try { await run({ root, folderA, folderB, file }); }
  finally {
    // Verify the resolved disposable root before recursive cleanup (Git tests).
    const resolved = await realpath(root);
    const withinTemp = relative(await realpath(tmpdir()), resolved);
    assert.ok(!isAbsolute(withinTemp) && !withinTemp.startsWith("..") && basename(resolved).startsWith("minerva-project-test-"));
    await rm(resolved, { recursive: true, force: true });
  }
}

test("empty projects persist, duplicate folders coalesce, same names may differ by folder", () => fixture(async ({ folderA, folderB, file }) => {
  const first = await subject.createProject({ name: "数学", folderPath: folderA }, file);
  assert.equal(first.existing, false);
  const duplicate = await subject.createProject({ name: "另一个名字", folderPath: join(folderA, ".") }, file);
  assert.equal(duplicate.existing, true);
  assert.equal(duplicate.project.id, first.project.id);
  const other = await subject.createProject({ name: "数学", folderPath: folderB }, file);
  assert.notEqual(other.project.id, first.project.id);
  assert.equal((await subject.readProjectIndex(file)).projects.length, 2);
  assert.equal(JSON.parse(await readFile(file, "utf8")).projects.length, 2);
}));

test("physical folder aliases coalesce and Git worktrees retain project task admission", () => fixture(async ({ root, folderA, folderB, file }) => {
  const alias = join(root, "alias");
  await symlink(folderA, alias, process.platform === "win32" ? "junction" : "dir");
  const { project } = await subject.createProject({ folderPath: folderA }, file);
  assert.equal((await subject.createProject({ folderPath: alias }, file)).project.id, project.id);
  await subject.projectForNewSession(project.id, alias, file);
  await exec("git", ["-C", folderA, "init"]);
  await exec("git", ["-C", folderA, "-c", "user.name=Minerva Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "fixture"]);
  await rmdir(folderB);
  await exec("git", ["-C", folderA, "worktree", "add", "-b", "test-worktree", folderB]);
  await subject.projectForNewSession(project.id, folderB, file);
}));

test("independent processes retain simultaneous writes to the same index", () => fixture(async ({ folderA, folderB, file }) => {
  const script = `import { createJiti } from 'jiti'; const subject = await createJiti(import.meta.url).import(process.argv[1]); await subject.createProject({folderPath: process.argv[2]}, process.argv[3]);`;
  // Windows URL path conversion must retain native drive-letter syntax.
  const { fileURLToPath } = await import("node:url");
  const storePath = fileURLToPath(new URL("./minerva-project-store.ts", import.meta.url));
  const results = await Promise.allSettled([folderA, folderB].map((folder) => exec(process.execPath, ["--input-type=module", "-e", script, storePath, folder, file], { cwd: process.cwd() })));
  for (const result of results) assert.equal(result.status, "fulfilled", result.status === "rejected" ? String(result.reason) : "");
  assert.equal((await subject.readProjectIndex(file)).projects.length, 2);
}));

test("session membership survives archive and running work blocks archive or relocate", () => fixture(async ({ folderA, folderB, file }) => {
  const { project } = await subject.createProject({ folderPath: folderA }, file);
  await subject.assignSessionProject("pi-session-1", project.id, file);
  assert.equal((await subject.readProjectIndex(file)).sessionProjects["pi-session-1"], project.id);
  await assert.rejects(subject.updateProject(project.id, { archived: true }, new Set(["pi-session-1"]), file), /运行中/);
  await assert.rejects(subject.updateProject(project.id, { folderPath: folderB }, new Set(["pi-session-1"]), file), /运行中/);
  const moved = await subject.updateProject(project.id, { folderPath: folderB }, new Set(), file);
  assert.equal(moved.folderPath, folderB);
  const archived = await subject.updateProject(project.id, { archived: true }, new Set(), file);
  assert.ok(archived.archivedAt);
  assert.equal((await subject.readProjectIndex(file)).sessionProjects["pi-session-1"], project.id);
  await subject.updateProject(project.id, { archived: false }, new Set(), file);
  assert.equal((await subject.readProjectIndex(file)).projects[0].archivedAt, undefined);
}));

test("concurrent project mutations retain both records and invalid paths fail", () => fixture(async ({ folderA, folderB, file }) => {
  await Promise.all([
    subject.createProject({ folderPath: folderA }, file),
    subject.createProject({ folderPath: folderB }, file),
  ]);
  assert.equal((await subject.readProjectIndex(file)).projects.length, 2);
  await assert.rejects(subject.createProject({ folderPath: join(folderA, "missing") }, file));
}));

test("separately loaded route modules cannot overwrite each other's project updates", () => fixture(async ({ folderA, folderB, file }) => {
  const fresh = await createJiti(import.meta.url, { moduleCache: false }).import("./minerva-project-store.ts");
  await Promise.all([
    subject.createProject({ folderPath: folderA }, file),
    fresh.createProject({ folderPath: folderB }, file),
  ]);
  assert.equal((await subject.readProjectIndex(file)).projects.length, 2);
}));

test("archived projects reject new membership and session ownership cannot change", () => fixture(async ({ folderA, folderB, file }) => {
  const { project } = await subject.createProject({ folderPath: folderA }, file);
  const other = (await subject.createProject({ folderPath: folderB }, file)).project;
  await subject.assignSessionProject("owned", project.id, file);
  await assert.rejects(subject.assignSessionProject("owned", other.id, file), /归属/);
  await subject.updateProject(project.id, { archived: true }, new Set(), file);
  await assert.rejects(subject.assignSessionProject("new", project.id, file), /归档/);
}));

test("project paths must be absolute rather than depend on the server launch directory", () => fixture(async ({ file }) => {
  await assert.rejects(subject.createProject({ folderPath: "." }, file), /绝对路径/);
}));

test("task admission rejects archived projects, stale cwd after relocation, and a file as cwd", () => fixture(async ({ folderA, folderB, file }) => {
  const { project } = await subject.createProject({ folderPath: folderA }, file);
  await subject.projectForNewSession(project.id, folderA, file);
  await subject.updateProject(project.id, { folderPath: folderB }, new Set(), file);
  await assert.rejects(subject.projectForNewSession(project.id, folderA, file), /重新定位/);
  await subject.projectForNewSession(project.id, folderB, file);
  await assert.rejects(subject.validProjectFolder(file), /不是文件夹/);
  await subject.updateProject(project.id, { archived: true }, new Set(), file);
  await assert.rejects(subject.projectForNewSession(project.id, folderB, file), /归档/);
}));

test("archive waits for task admission and reads running state afterwards", () => fixture(async ({ folderA, file }) => {
  const { project } = await subject.createProject({ folderPath: folderA }, file);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let running = false;
  const start = subject.withProjectOperation(project.id, async () => {
    await gate;
    await subject.assignSessionProject("starting", project.id, file);
    running = true;
  }, file);
  const archive = subject.updateProject(project.id, { archived: true }, async () => new Set(running ? ["starting"] : []), file);
  release();
  await start;
  await assert.rejects(archive, /运行中/);
  assert.equal((await subject.readProjectIndex(file)).projects[0].archivedAt, undefined);
}));

test("rejected mutation leaves data intact and does not poison later writes", () => fixture(async ({ folderA, file }) => {
  const { project } = await subject.createProject({ folderPath: folderA }, file);
  await assert.rejects(subject.updateProject(project.id, { name: "  " }, new Set(), file));
  const renamed = await subject.updateProject(project.id, { name: "有效项目" }, new Set(), file);
  assert.equal(renamed.name, "有效项目");
  await assert.rejects(subject.assignSessionProject("__proto__", project.id, file));
  assert.deepEqual((await subject.readProjectIndex(file)).sessionProjects, {});
}));
