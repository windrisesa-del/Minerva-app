import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { projectIdentityKey } from "./project-identity";
import lockfile from "proper-lockfile";

export interface MinervaProject {
  id: string;
  name: string;
  folderPath: string;
  folderKey: string;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
}
export interface ProjectIndex { version: 1; projects: MinervaProject[]; sessionProjects: Record<string, string | null> }

export class ProjectAccessError extends Error {
  constructor(message: string, readonly status = 409) { super(message); this.name = "ProjectAccessError"; }
}
export function projectErrorStatus(error: unknown): number {
  // Error class identity can differ between route bundles or after hot reload.
  if (error instanceof Error && error.name === "ProjectAccessError" && "status" in error
    && typeof error.status === "number" && [400, 404, 409].includes(error.status)) return error.status;
  return 500;
}

declare global {
  var __minervaProjectOperations: Map<string, Promise<void>> | undefined;
}

/** Shared by route bundles and HMR. Hold until startup/prompt admission completes. */
export async function withProjectOperation<T>(id: string, task: () => Promise<T>, filePath = projectStorePath()): Promise<T> {
  const operations = globalThis.__minervaProjectOperations ??= new Map();
  const key = `${projectIdentityKey(resolve(filePath))}:${id}`;
  const previous = operations.get(key) ?? Promise.resolve();
  const operation = previous.then(task);
  const settled = operation.then(() => {}, () => {});
  operations.set(key, settled);
  try { return await operation; }
  finally { if (operations.get(key) === settled) operations.delete(key); }
}

export function projectStorePath(): string {
  return join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "minerva-projects.json");
}
export async function readProjectIndex(filePath = projectStorePath()): Promise<ProjectIndex> {
  try {
    const value = JSON.parse(await readFile(filePath, "utf8")) as ProjectIndex;
    if (value.version !== 1 || !Array.isArray(value.projects) || !value.sessionProjects || typeof value.sessionProjects !== "object" || Array.isArray(value.sessionProjects)
      || value.projects.some((project) => !project || typeof project.id !== "string" || typeof project.name !== "string" || typeof project.folderPath !== "string" || typeof project.folderKey !== "string")
      || Object.values(value.sessionProjects).some((id) => id !== null && typeof id !== "string")) throw new Error(`Invalid project index: ${filePath}`);
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, projects: [], sessionProjects: {} };
    throw error;
  }
}
async function writeIndex(value: ProjectIndex, filePath: string) {
  await mkdir(dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    await rename(temporary, filePath);
  } finally { await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; }); }
}
async function mutate<T>(change: (value: ProjectIndex) => Promise<T> | T, filePath = projectStorePath()): Promise<T> {
  // A file lock also serializes separately loaded bundles and separate processes.
  await mkdir(dirname(filePath), { recursive: true });
  const release = await lockfile.lock(filePath, { realpath: false, retries: { retries: 20, minTimeout: 10, maxTimeout: 100 } });
  try {
    const value = await readProjectIndex(filePath);
    const result = await change(value);
    await writeIndex(value, filePath);
    return result;
  } finally { await release(); }
}
export async function validProjectFolder(input: string): Promise<{ folderPath: string; folderKey: string }> {
  const candidate = input.trim();
  if (!candidate) throw new ProjectAccessError("请选择工作文件夹", 400);
  const expanded = candidate === "~" ? homedir() : /^~[\\/]/.test(candidate) ? join(homedir(), candidate.slice(2)) : candidate;
  if (!isAbsolute(expanded)) throw new ProjectAccessError("工作文件夹必须使用绝对路径", 400);
  const absolute = resolve(expanded);
  const folderPath = await realpath(absolute).catch(() => {
    throw new ProjectAccessError(`工作文件夹不可用，请重新定位：${absolute}`);
  });
  if (!(await stat(folderPath)).isDirectory()) throw new ProjectAccessError(`不是文件夹：${candidate}`, 400);
  return { folderPath, folderKey: projectIdentityKey(folderPath) };
}
export async function createProject(input: { name?: string; folderPath: string }, filePath?: string): Promise<{ project: MinervaProject; existing: boolean }> {
  const folder = await validProjectFolder(input.folderPath);
  const name = input.name?.trim() || basename(folder.folderPath) || folder.folderPath;
  if (name.length > 120) throw new Error("项目名称不能超过 120 个字符");
  return mutate((value) => {
    const existing = value.projects.find((project) => project.folderKey === folder.folderKey);
    if (existing) return { project: existing, existing: true };
    const now = new Date().toISOString();
    const project: MinervaProject = { id: randomUUID(), name, ...folder, createdAt: now, updatedAt: now };
    value.projects.push(project);
    return { project, existing: false };
  }, filePath);
}
export async function updateProject(id: string, input: { name?: string; archived?: boolean; folderPath?: string }, runningIds: ReadonlySet<string> | (() => Promise<ReadonlySet<string>>) = new Set(), filePath?: string): Promise<MinervaProject> {
  const assertIdle = (value: ProjectIndex, running: ReadonlySet<string>) => {
    if ((input.archived || input.folderPath !== undefined) && Object.entries(value.sessionProjects).some(([sessionId, projectId]) => projectId === id && running.has(sessionId))) {
      throw new Error("项目中仍有运行中的会话，结束后才能归档或重新定位");
    }
  };
  // A long bash/compaction holds admission until its command completes. Reject
  // an already-running task immediately, then recheck after waiting for startup.
  if (input.archived || input.folderPath !== undefined) {
    const running = typeof runningIds === "function" ? await runningIds() : runningIds;
    assertIdle(await readProjectIndex(filePath), running);
  }
  return withProjectOperation(id, async () => {
    const folder = input.folderPath === undefined ? null : await validProjectFolder(input.folderPath);
    const running = typeof runningIds === "function" ? await runningIds() : runningIds;
    return mutate((value) => {
      const project = value.projects.find((item) => item.id === id);
      if (!project) throw new Error("项目不存在");
      assertIdle(value, running);
      if (folder) {
        if (value.projects.some((item) => item.id !== id && item.folderKey === folder.folderKey)) throw new Error("该工作文件夹已属于其他项目");
        project.folderPath = folder.folderPath;
        project.folderKey = folder.folderKey;
      }
      if (input.name !== undefined) {
        const name = input.name.trim();
        if (!name || name.length > 120) throw new Error("项目名称必须为 1–120 个字符");
        project.name = name;
      }
      if (input.archived !== undefined) project.archivedAt = input.archived ? new Date().toISOString() : undefined;
      project.updatedAt = new Date().toISOString();
      return project;
    }, filePath);
  }, filePath);
}
export async function assignSessionProject(sessionId: string, projectId: string | null, filePath?: string): Promise<void> {
  await mutate((value) => {
    if (!sessionId || ["__proto__", "constructor", "prototype"].includes(sessionId)) throw new Error("无效的会话 ID");
    if (Object.prototype.hasOwnProperty.call(value.sessionProjects, sessionId)) {
      if (value.sessionProjects[sessionId] !== projectId) throw new Error("已有会话的项目归属不能改变");
      return;
    }
    if (projectId !== null) {
      const project = value.projects.find((project) => project.id === projectId);
      if (!project) throw new Error("项目不存在");
      if (project.archivedAt) throw new Error("项目已归档，请在设置中恢复");
    }
    Object.defineProperty(value.sessionProjects, sessionId, { value: projectId, writable: true, enumerable: true, configurable: true });
  }, filePath);
}
export async function projectForNewSession(projectId: string, cwd: string, filePath?: string) {
  const value = await readProjectIndex(filePath);
  const project = value.projects.find((item) => item.id === projectId);
  if (!project) throw new ProjectAccessError("项目不存在", 404);
  if (project.archivedAt) throw new ProjectAccessError("项目已归档，请在设置中恢复");
  const folder = await validProjectFolder(project.folderPath);
  const sessionFolder = await validProjectFolder(cwd);
  if (folder.folderKey !== project.folderKey) throw new ProjectAccessError("项目工作文件夹已变更，请重新选择");
  if (sessionFolder.folderKey !== project.folderKey) {
    const { resolveProject } = await import("./worktree");
    const [projectInfo, sessionInfo] = await Promise.all([resolveProject(folder.folderPath), resolveProject(sessionFolder.folderPath)]);
    if (!projectInfo.isTopLevel || !sessionInfo.isTopLevel || projectIdentityKey(projectInfo.projectRoot) !== projectIdentityKey(sessionInfo.projectRoot)) {
      throw new ProjectAccessError("会话使用的工作文件夹与项目不一致；如项目已重新定位，请新建项目会话，历史会话仍可查看");
    }
  }
  return project;
}
