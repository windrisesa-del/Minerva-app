import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parseGradingSnapshot, type GradingModelSnapshot, type ResolvedGradingAgent } from "./grading-model-config";

const STORE_PATH = process.env.MINERVA_WORKBENCH_STORE_PATH
  || join(process.env.MINERVA_STATE_DIR || join(homedir(), ".pi", "minerva"), "assignment-workbenches.json");

export type WorkbenchRole = "adapter" | "marker" | "evaluator" | "summarizer";
export type WorkbenchSessionStatus = "running" | "completed" | "failed";
export type WorkbenchCurrentSessionStatus = "building" | "ready" | "failed";

export interface WorkbenchCurrentSession {
  sessionId: string;
  status: WorkbenchCurrentSessionStatus;
  compacted: boolean;
  createdAt: string;
  privacyVersion?: 1;
  error?: string;
}

export interface WorkbenchSessionEntry {
  sessionId: string;
  role: WorkbenchRole;
  label: string;
  startedAt: string;
  status: WorkbenchSessionStatus;
  studentId?: string;
  submissionId?: string;
  groupId?: string;
  agentIndex?: number;
  attempt?: number;
  error?: string;
  model?: ResolvedGradingAgent;
}

export interface AssignmentWorkbenchRecord {
  assignmentId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
  customTitle?: boolean;
  currentSession?: WorkbenchCurrentSession;
  modelSnapshot?: GradingModelSnapshot;
  sessions: WorkbenchSessionEntry[];
}

export interface WorkbenchForkChatRecord {
  sessionId: string;
  assignmentId: string;
  parentSessionId: string;
  title: string;
  folderId?: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
}

interface WorkbenchStore {
  version: 1;
  workbenches: Record<string, AssignmentWorkbenchRecord>;
  forkChats?: Record<string, WorkbenchForkChatRecord>;
}

const EMPTY_STORE: WorkbenchStore = { version: 1, workbenches: {}, forkChats: {} };
declare global {
  var __minervaWorkbenchMutationQueue: Promise<void> | undefined;
}

function validateStore(value: unknown): WorkbenchStore {
  if (!value || typeof value !== "object") return structuredClone(EMPTY_STORE);
  const candidate = value as Partial<WorkbenchStore>;
  if (candidate.version !== 1 || !candidate.workbenches || typeof candidate.workbenches !== "object") {
    return structuredClone(EMPTY_STORE);
  }
  const workbenches: Record<string, AssignmentWorkbenchRecord> = {};
  for (const [assignmentId, raw] of Object.entries(candidate.workbenches)) {
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.sessions)) continue;
    const sessions = raw.sessions.filter((entry): entry is WorkbenchSessionEntry => (
      Boolean(entry)
      && typeof entry.sessionId === "string"
      && ["adapter", "marker", "evaluator", "summarizer"].includes(entry.role)
      && typeof entry.label === "string"
      && typeof entry.startedAt === "string"
      && ["running", "completed", "failed"].includes(entry.status)
    )).map((entry) => ({
      ...entry,
      ...(typeof entry.groupId === "string" ? { groupId: entry.groupId } : {}),
      ...(typeof entry.agentIndex === "number" ? { agentIndex: entry.agentIndex } : {}),
      ...(typeof entry.attempt === "number" ? { attempt: entry.attempt } : {}),
    }));
    workbenches[assignmentId] = {
      assignmentId,
      title: typeof raw.title === "string" ? raw.title : "",
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
      archivedAt: typeof raw.archivedAt === "string" ? raw.archivedAt : undefined,
      customTitle: raw.customTitle === true,
      ...(raw.modelSnapshot ? { modelSnapshot: parseGradingSnapshot(raw.modelSnapshot) } : {}),
      currentSession: raw.currentSession
        && typeof raw.currentSession.sessionId === "string"
        && ["building", "ready", "failed"].includes(raw.currentSession.status)
        ? {
            sessionId: raw.currentSession.sessionId,
            status: raw.currentSession.status,
            compacted: raw.currentSession.compacted === true,
            createdAt: typeof raw.currentSession.createdAt === "string" ? raw.currentSession.createdAt : new Date().toISOString(),
            privacyVersion: raw.currentSession.privacyVersion === 1 ? 1 : undefined,
            error: typeof raw.currentSession.error === "string" ? raw.currentSession.error : undefined,
          }
        : undefined,
      sessions,
    };
  }
  const forkChats: Record<string, WorkbenchForkChatRecord> = {};
  if (candidate.forkChats && typeof candidate.forkChats === "object") {
    for (const [sessionId, raw] of Object.entries(candidate.forkChats)) {
      if (!raw || typeof raw !== "object" || typeof raw.assignmentId !== "string") continue;
      forkChats[sessionId] = {
        sessionId,
        assignmentId: raw.assignmentId,
        parentSessionId: typeof raw.parentSessionId === "string" ? raw.parentSessionId : "",
        title: typeof raw.title === "string" ? raw.title : "",
        ...(raw.folderId === null || typeof raw.folderId === "string" ? { folderId: raw.folderId } : {}),
        createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
        archivedAt: typeof raw.archivedAt === "string" ? raw.archivedAt : undefined,
      };
    }
  }
  return { version: 1, workbenches, forkChats };
}

export async function setWorkbenchCurrentSession(
  assignmentId: string,
  currentSession: WorkbenchCurrentSession,
): Promise<void> {
  await mutateStore((store) => {
    const workbench = store.workbenches[assignmentId];
    if (!workbench) return;
    workbench.currentSession = currentSession;
    workbench.updatedAt = new Date().toISOString();
  });
}

async function readStore(): Promise<WorkbenchStore> {
  try {
    return validateStore(JSON.parse(await readFile(STORE_PATH, "utf8")) as unknown);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return structuredClone(EMPTY_STORE);
    throw error;
  }
}

async function mutateStore<T>(mutation: (store: WorkbenchStore) => T): Promise<T> {
  let resolveResult!: (value: T) => void;
  let rejectResult!: (reason: unknown) => void;
  const result = new Promise<T>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });
  globalThis.__minervaWorkbenchMutationQueue = (globalThis.__minervaWorkbenchMutationQueue ?? Promise.resolve()).then(async () => {
    try {
      const store = await readStore();
      const value = mutation(store);
      await mkdir(dirname(STORE_PATH), { recursive: true });
      const temporaryPath = `${STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(temporaryPath, `${JSON.stringify(store, null, 2)}\n`, "utf8");
      await rename(temporaryPath, STORE_PATH);
      resolveResult(value);
    } catch (error) {
      rejectResult(error);
    }
  }, rejectResult);
  return result;
}

export async function readAssignmentWorkbench(assignmentId: string): Promise<AssignmentWorkbenchRecord | null> {
  return (await readStore()).workbenches[assignmentId] ?? null;
}

/** First capture wins, including concurrent starts and later retries. */
export async function freezeWorkbenchModels(assignmentId: string, title: string, snapshot: GradingModelSnapshot): Promise<GradingModelSnapshot> {
  const parsed = parseGradingSnapshot(snapshot);
  return mutateStore((store) => {
    const now = new Date().toISOString();
    const workbench = store.workbenches[assignmentId] ?? { assignmentId, title, createdAt: now, updatedAt: now, sessions: [] };
    if (!workbench.modelSnapshot) workbench.modelSnapshot = parsed;
    store.workbenches[assignmentId] = workbench;
    return structuredClone(workbench.modelSnapshot);
  });
}

export async function readAssignmentWorkbenches(): Promise<AssignmentWorkbenchRecord[]> {
  return Object.values((await readStore()).workbenches);
}

export async function updateAssignmentWorkbench(
  assignmentId: string,
  patch: { title?: string; archived?: boolean },
): Promise<AssignmentWorkbenchRecord | null> {
  return mutateStore((store) => {
    const workbench = store.workbenches[assignmentId];
    if (!workbench) return null;
    const now = new Date().toISOString();
    if (patch.title !== undefined) {
      workbench.title = patch.title;
      workbench.customTitle = true;
    }
    if (patch.archived !== undefined) {
      workbench.archivedAt = patch.archived ? now : undefined;
    }
    workbench.updatedAt = now;
    return structuredClone(workbench);
  });
}

export async function registerWorkbenchSession(options: {
  assignmentId: string;
  title: string;
  session: Omit<WorkbenchSessionEntry, "startedAt" | "status"> & Partial<Pick<WorkbenchSessionEntry, "startedAt" | "status">>;
}): Promise<AssignmentWorkbenchRecord> {
  return mutateStore((store) => {
    const now = new Date().toISOString();
    const current = store.workbenches[options.assignmentId] ?? {
      assignmentId: options.assignmentId,
      title: options.title,
      createdAt: now,
      updatedAt: now,
      sessions: [],
    };
    const entry: WorkbenchSessionEntry = {
      ...options.session,
      startedAt: options.session.startedAt || now,
      status: options.session.status || "running",
    };
    const index = current.sessions.findIndex((item) => item.sessionId === entry.sessionId);
    if (index >= 0) current.sessions[index] = { ...current.sessions[index], ...entry };
    else current.sessions.push(entry);
    if (!current.customTitle) current.title = options.title || current.title;
    if (entry.status === "running") current.archivedAt = undefined;
    current.updatedAt = now;
    store.workbenches[options.assignmentId] = current;
    return structuredClone(current);
  });
}

export async function updateWorkbenchSession(
  assignmentId: string,
  sessionId: string,
  patch: Pick<WorkbenchSessionEntry, "status"> & Partial<Pick<WorkbenchSessionEntry, "error">>,
): Promise<void> {
  await mutateStore((store) => {
    const workbench = store.workbenches[assignmentId];
    const session = workbench?.sessions.find((entry) => entry.sessionId === sessionId);
    if (!workbench || !session) return;
    Object.assign(session, patch);
    workbench.updatedAt = new Date().toISOString();
  });
}

function nextForkTitle(baseTitle: string, existingTitles: ReadonlySet<string>): string {
  const cleanBase = baseTitle.trim().replace(/\s*·\s*分支(?:\s*\d+)?$/, "") || "作业会话";
  const first = `${cleanBase} · 分支`;
  if (!existingTitles.has(first)) return first;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${cleanBase} · 分支 ${index}`;
    if (!existingTitles.has(candidate)) return candidate;
  }
  return `${cleanBase} · 分支 ${Date.now()}`;
}

export async function readWorkbenchForkChats(): Promise<WorkbenchForkChatRecord[]> {
  return Object.values((await readStore()).forkChats ?? {});
}

export async function readWorkbenchForkChat(sessionId: string): Promise<WorkbenchForkChatRecord | null> {
  return (await readStore()).forkChats?.[sessionId] ?? null;
}

export async function findWorkbenchOriginBySessionId(
  sessionId: string,
): Promise<{ assignmentId: string; title: string; kind: "fork" | "main" | "process"; folderId?: string | null } | null> {
  const store = await readStore();
  const fork = store.forkChats?.[sessionId];
  if (fork) {
    return {
      assignmentId: fork.assignmentId,
      title: fork.title,
      kind: "fork",
      ...(fork.folderId !== undefined ? { folderId: fork.folderId } : {}),
    };
  }
  for (const workbench of Object.values(store.workbenches)) {
    if (
      workbench.currentSession?.sessionId === sessionId
      || workbench.sessions.some((entry) => entry.sessionId === sessionId)
    ) {
      return { assignmentId: workbench.assignmentId, title: workbench.title,
        kind: workbench.currentSession?.sessionId === sessionId ? "main" : "process" };
    }
  }
  return null;
}

export async function registerWorkbenchForkChat(input: {
  sessionId: string;
  assignmentId: string;
  parentSessionId: string;
  sourceTitle?: string;
  title?: string;
  folderId?: string | null;
}): Promise<WorkbenchForkChatRecord> {
  return mutateStore((store) => {
    const forkChats = store.forkChats ?? (store.forkChats = {});
    const existing = forkChats[input.sessionId];
    const now = new Date().toISOString();
    if (existing) {
      if (input.title?.trim()) existing.title = input.title.trim();
      if (input.folderId !== undefined) existing.folderId = input.folderId;
      existing.updatedAt = now;
      return structuredClone(existing);
    }
    const existingTitles = new Set(
      Object.values(forkChats)
        .filter((item) => item.assignmentId === input.assignmentId && !item.archivedAt)
        .map((item) => item.title),
    );
    const fallbackTitle = input.sourceTitle?.trim() || store.workbenches[input.assignmentId]?.title || "作业会话";
    const title = input.title?.trim() || nextForkTitle(fallbackTitle, existingTitles);
    const record: WorkbenchForkChatRecord = {
      sessionId: input.sessionId,
      assignmentId: input.assignmentId,
      parentSessionId: input.parentSessionId,
      title,
      ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
      createdAt: now,
      updatedAt: now,
    };
    forkChats[input.sessionId] = record;
    return structuredClone(record);
  });
}

export async function updateWorkbenchForkChat(
  sessionId: string,
  patch: { title?: string; archived?: boolean; folderId?: string | null },
): Promise<WorkbenchForkChatRecord | null> {
  return mutateStore((store) => {
    const fork = store.forkChats?.[sessionId];
    if (!fork) return null;
    const now = new Date().toISOString();
    if (patch.title !== undefined) fork.title = patch.title;
    if (patch.archived !== undefined) fork.archivedAt = patch.archived ? now : undefined;
    if (patch.folderId !== undefined) fork.folderId = patch.folderId;
    fork.updatedAt = now;
    return structuredClone(fork);
  });
}
