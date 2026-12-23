import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import lockfile from "proper-lockfile";

interface WorkspaceRecord {
  version: 1;
  kind: "independent";
  workspaceId: string;
  createdAt: string;
  sessionId?: string;
}

export function independentChatRoot(): string {
  return process.env.PI_CODING_AGENT_DIR
    ? join(process.env.PI_CODING_AGENT_DIR, "minerva-chats")
    : join(homedir(), ".pi", "minerva-chats");
}

function recordPath(root: string, id: string) { return join(root, ".workspaces", `${id}.json`); }
const WORKSPACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function readRecord(file: string, id: string): Promise<WorkspaceRecord | null> {
  try {
    const record = JSON.parse(await readFile(file, "utf8")) as WorkspaceRecord | null;
    return record?.version === 1 && record.kind === "independent" && record.workspaceId === id
      && (record.sessionId === undefined || (typeof record.sessionId === "string" && record.sessionId.length > 0)) ? record : null;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT" || cause instanceof SyntaxError) return null;
    throw cause;
  }
}

async function writeRecord(file: string, record: WorkspaceRecord): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(record), { encoding: "utf8", flag: "wx" });
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch((cause: NodeJS.ErrnoException) => { if (cause.code !== "ENOENT") throw cause; });
  }
}

export async function createIndependentChatWorkspace(root = independentChatRoot()): Promise<string> {
  const id = randomUUID();
  const folder = join(root, id);
  await mkdir(join(root, ".workspaces"), { recursive: true });
  await mkdir(folder);
  const record: WorkspaceRecord = { version: 1, kind: "independent", workspaceId: id, createdAt: new Date().toISOString() };
  // The allocation record lives outside the chat directory and is not a user file.
  await writeFile(recordPath(root, id), JSON.stringify(record), { encoding: "utf8", flag: "wx" });
  return realpath(folder);
}

async function allocationFor(requested: string | undefined, root: string): Promise<{ folder: string; file: string } | null> {
  if (!requested) return null;
  const id = basename(requested);
  if (!WORKSPACE_ID.test(id)) return null;
  try {
    const [actual, issued] = await Promise.all([realpath(requested), realpath(join(root, id))]);
    const parent = await realpath(root);
    // A symlink/junction must not redirect an allocation to a chosen external folder.
    if (actual !== issued || dirname(issued) !== parent || !(await stat(issued)).isDirectory()) return null;
    return { folder: actual, file: recordPath(root, id) };
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw cause;
  }
}

/** Persisted allocations authorize only their validated individual directories. */
export async function independentChatFileRoots(root = independentChatRoot()): Promise<string[]> {
  let names: string[];
  try { names = await readdir(join(root, ".workspaces")); }
  catch (cause) { if ((cause as NodeJS.ErrnoException).code === "ENOENT") return []; throw cause; }
  const roots: string[] = [];
  for (const name of names) {
    const id = name.endsWith(".json") ? name.slice(0, -5) : "";
    if (!WORKSPACE_ID.test(id)) continue;
    const allocation = await allocationFor(join(root, id), root);
    if (allocation && await readRecord(allocation.file, id)) roots.push(allocation.folder);
  }
  return roots;
}

/** Client cwd is never authority. Only ensure_session may reuse a bound allocation. */
export async function withIndependentChatWorkspace<T>(
  requested: string | undefined,
  task: (cwd: string, claim: (sessionId: string) => Promise<void>, existingSessionId?: string) => Promise<T>,
  root = independentChatRoot(),
  reuseClaimed = false,
): Promise<T> {
  let allocation = await allocationFor(requested, root);
  if (!allocation) allocation = await allocationFor(await createIndependentChatWorkspace(root), root);
  if (!allocation) throw new Error("无法分配独立聊天的工作文件夹。");
  let release: (() => Promise<void>) | undefined;
  try {
    release = await lockfile.lock(allocation.file, { realpath: false, retries: { retries: 20, minTimeout: 25, maxTimeout: 200 } });
    // Lock acquisition may wait: resolve the folder again before using it.
    const validated = await allocationFor(allocation.folder, root);
    const record = validated && await readRecord(validated.file, basename(validated.folder));
    if (!record || !validated || (record.sessionId && !reuseClaimed)) {
      // Two creation requests cannot bind different chats to the same directory.
      await release();
      release = undefined;
      return withIndependentChatWorkspace(undefined, task, root, reuseClaimed);
    }
    const file = allocation.file;
    let claimed = false;
    return await task(validated.folder, async (sessionId) => {
      if (claimed) throw new Error("工作文件夹已经绑定会话。");
      await writeRecord(file, { ...record, sessionId });
      claimed = true;
    }, record.sessionId);
  } finally { await release?.(); }
}
