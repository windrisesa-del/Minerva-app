import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, realpath, rmdir } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const subject = await jiti.import("./native-folder-dialog.ts");
const { POST } = await jiti.import("../app/api/cwd/pick/route.ts");
const exec = promisify(execFile);

async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "minerva-folder-dialog-"));
  const folder = join(root, "学生作业 (测试) $目录");
  await mkdir(folder);
  try { await run({ root, folder }); }
  finally { await rmdir(folder); await rmdir(root); }
}

test("native selection returns the canonical folder and preserves Unicode and punctuation", () => fixture(async ({ folder }) => {
  const result = await subject.pickNativeFolder(folder, undefined, async (initial) => {
    assert.equal(initial, await realpath(folder));
    return '\uFEFF' + JSON.stringify({ path: folder });
  });
  assert.deepEqual(result, { path: await realpath(folder) });
}));

test("cancel leaves the selection empty and invalid initial paths fall back to home", async () => {
  assert.deepEqual(await subject.pickNativeFolder("relative/no-such-folder", undefined, async (initial) => {
    assert.equal(initial, homedir());
    return '{"cancelled":true}';
  }), { cancelled: true });
});

test("duplicate requests cannot open another native dialog and the lock releases on cancellation", async () => {
  let finish;
  const first = subject.pickNativeFolder("", undefined, () => new Promise((resolve) => { finish = resolve; }));
  await assert.rejects(subject.pickNativeFolder("", undefined, async () => { throw new Error("must not execute"); }), { status: 409 });
  finish('{"cancelled":true}');
  await first;
  assert.deepEqual(await subject.pickNativeFolder("", undefined, async () => '{"cancelled":true}'), { cancelled: true });
});

test("process failure, malformed output and missing selected folders release the lock", async () => {
  for (const runner of [async () => { throw new Error("process failed"); }, async () => "not JSON", async () => JSON.stringify({ path: "relative/folder" })]) {
    await assert.rejects(subject.pickNativeFolder("", undefined, runner), { status: 503 });
    assert.deepEqual(await subject.pickNativeFolder("", undefined, async () => '{"cancelled":true}'), { cancelled: true });
  }
});

test("aborted requests never start a dialog", async () => {
  const controller = new AbortController();
  controller.abort();
  let called = false;
  await assert.rejects(subject.pickNativeFolder("", controller.signal, async () => { called = true; return '{}'; }), { name: "AbortError" });
  assert.equal(called, false);
});

test("only a local same-origin browser request is eligible for the native dialog", () => {
  const request = (url, headers = {}) => new Request(url, { headers });
  assert.equal(subject.isLocalFolderDialogRequest(request("http://127.0.0.1:30141/api/cwd/pick", { origin: "http://127.0.0.1:30141", "sec-fetch-site": "same-origin" })), true);
  assert.equal(subject.isLocalFolderDialogRequest(request("http://[::1]:30141/api/cwd/pick", { origin: "http://[::1]:30141" })), true);
  assert.equal(subject.isLocalFolderDialogRequest(request("http://localhost:30141/api/cwd/pick", { host: "127.0.0.1:30141", origin: "http://127.0.0.1:30141", "sec-fetch-site": "same-origin" })), true);
  for (const entry of [
    request("http://192.168.1.1:30141/api/cwd/pick"),
    request("http://127.0.0.1:30141/api/cwd/pick", { origin: "https://evil.invalid" }),
    request("http://127.0.0.1:30141/api/cwd/pick", { origin: "http://localhost:30141" }),
    request("http://127.0.0.1:30141/api/cwd/pick", { host: "192.168.1.1:30141" }),
    request("http://localhost:30141/api/cwd/pick", { host: "127.0.0.1:30141", "x-forwarded-host": "tunnel.example.invalid" }),
    request("http://127.0.0.1:30141/api/cwd/pick", { "sec-fetch-site": "cross-site" }),
  ]) assert.equal(subject.isLocalFolderDialogRequest(entry), false);
});

test("route rejects invalid input without opening UI; remote requests use the web fallback", async () => {
  const remote = await POST(new Request("http://192.168.1.1/api/cwd/pick", { method: "POST", body: "{}" }));
  assert.deepEqual(await remote.json(), { supported: false });
  if (process.platform === "win32") {
    for (const body of ["not json", "null", "[]", '{"initialPath":42}']) {
      const response = await POST(new Request("http://localhost/api/cwd/pick", { method: "POST", body }));
      assert.equal(response.status, 400);
    }
  }
});

test("Windows native COM bridge compiles and reads a folder without opening a dialog", { skip: process.platform !== "win32" }, () => fixture(async ({ folder }) => {
  const script = `$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)\nAdd-Type -TypeDefinition @'\n${subject.WINDOWS_FOLDER_DIALOG_SOURCE}\n'@\n@{ path = [MinervaFolderDialog]::Validate($env:MINERVA_PICK_INITIAL_PATH) } | ConvertTo-Json -Compress`;
  const shell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const { stdout } = await exec(shell, ["-NoLogo", "-NoProfile", "-STA", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
    windowsHide: true,
    encoding: "utf8",
    env: { ...process.env, MINERVA_PICK_INITIAL_PATH: folder },
    timeout: 20_000,
  });
  assert.equal(JSON.parse(stdout.trim()).path, folder);
}));
