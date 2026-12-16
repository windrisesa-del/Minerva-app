import { NextResponse } from "next/server";
import {
  findWorkbenchOriginBySessionId,
  readAssignmentWorkbench,
  readAssignmentWorkbenches,
  readWorkbenchForkChats,
  updateAssignmentWorkbench,
  type AssignmentWorkbenchRecord,
} from "@/lib/assignment-workbench-store";
import { getRunningRpcSessionIds } from "@/lib/rpc-manager";
import { finalizeAssignmentSession } from "@/lib/assignment-session-finalizer";
import type { AssignmentFolder } from "@/lib/student-assignment-types";

const DEFAULT_DATA_API = "http://127.0.0.1:8000";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const dynamic = "force-dynamic";

function dataApiUrl() {
  return (process.env.MINERVA_DATA_API_URL || DEFAULT_DATA_API).replace(/\/$/, "");
}

async function readFolderMetadata(): Promise<{
  folders: AssignmentFolder[];
  folderByAssignment: Map<string, { folderId: string | null; folderName: string | null }>;
}> {
  const folderByAssignment = new Map<string, { folderId: string | null; folderName: string | null }>();
  try {
    const response = await fetch(`${dataApiUrl()}/api/assignments`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return { folders: [], folderByAssignment };
    const body = await response.json() as {
      folders?: AssignmentFolder[];
      assignments?: Array<{ id?: string; folder_id?: string | null; folder_name?: string | null }>;
    };
    const folders = Array.isArray(body.folders) ? body.folders : [];
    for (const assignment of body.assignments ?? []) {
      if (typeof assignment.id === "string") {
        folderByAssignment.set(assignment.id, {
          folderId: typeof assignment.folder_id === "string" ? assignment.folder_id : null,
          folderName: typeof assignment.folder_name === "string" ? assignment.folder_name : null,
        });
      }
    }
    return { folders, folderByAssignment };
  } catch {
    return { folders: [], folderByAssignment };
  }
}

function formatDisplayTitle(createdAt: string, title: string): string {
  const date = new Date(createdAt);
  const dateText = Number.isNaN(date.getTime())
    ? createdAt.slice(0, 10)
    : new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" }).format(date).replaceAll("/", "-");
  return `${dateText} · ${title}`;
}

function displayTitle(workbench: AssignmentWorkbenchRecord): string {
  return formatDisplayTitle(workbench.createdAt, workbench.title);
}

export function workbenchProcessingFailed(workbench: AssignmentWorkbenchRecord): boolean {
  const processingCompleted = workbench.sessions.some((session) => (
    session.role === "summarizer" && session.status === "completed"
  ));
  return !processingCompleted && workbench.sessions.some((session) => session.status === "failed");
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const sessionId = params.get("session_id");
  if (sessionId) {
    try {
      const origin = await findWorkbenchOriginBySessionId(sessionId);
      return NextResponse.json({
        assignment: origin && origin.kind !== "process"
          ? { id: origin.assignmentId, fork: origin.kind === "fork" } : null,
      }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return NextResponse.json({ error: "会话来源读取失败" }, { status: 500 });
    }
  }
  const assignmentId = params.get("assignment_id");
  const recordsFor = params.get("records_for");
  if (recordsFor !== null && !UUID_PATTERN.test(recordsFor)) {
    return NextResponse.json({ error: "作业编号格式无效" }, { status: 400 });
  }
  if (!assignmentId || recordsFor) {
    try {
      const running = new Set(getRunningRpcSessionIds());
      const [records, forkChats, { folders, folderByAssignment }] = await Promise.all([
        readAssignmentWorkbenches(),
        readWorkbenchForkChats(),
        readFolderMetadata(),
      ]);
      const folderNameById = new Map(folders.map((folder) => [folder.id, folder.name]));
      const assignmentSummaries = records.filter((workbench) => !recordsFor || workbench.assignmentId === recordsFor).map((workbench) => {
        const membership = folderByAssignment.get(workbench.assignmentId);
        return {
          kind: "assignment" as const,
          assignmentId: workbench.assignmentId,
          sessionId: null as string | null,
          title: workbench.title,
          displayTitle: displayTitle(workbench),
          createdAt: workbench.createdAt,
          updatedAt: workbench.updatedAt,
          folderId: membership?.folderId ?? null,
          folderName: membership?.folderName ?? null,
          sessionCount: workbench.sessions.length,
          running: workbench.sessions.some((session) => running.has(session.sessionId))
            || Boolean(workbench.currentSession && running.has(workbench.currentSession.sessionId)),
          failed: workbenchProcessingFailed(workbench),
          archivedAt: workbench.archivedAt,
        };
      });
      const forkSummaries = forkChats.filter((fork) => !recordsFor || fork.assignmentId === recordsFor).map((fork) => {
        const inherited = folderByAssignment.get(fork.assignmentId);
        const resolvedFolderId = fork.folderId !== undefined ? fork.folderId : (inherited?.folderId ?? null);
        const resolvedFolderName = resolvedFolderId
          ? (folderNameById.get(resolvedFolderId) ?? inherited?.folderName ?? null)
          : null;
        return {
          kind: "fork" as const,
          assignmentId: fork.assignmentId,
          sessionId: fork.sessionId,
          title: fork.title,
          displayTitle: formatDisplayTitle(fork.createdAt, fork.title),
          createdAt: fork.createdAt,
          updatedAt: fork.updatedAt,
          folderId: resolvedFolderId,
          folderName: resolvedFolderName,
          sessionCount: 1,
          running: running.has(fork.sessionId),
          failed: false,
          archivedAt: fork.archivedAt,
        };
      });
      const summaries = [...assignmentSummaries, ...forkSummaries]
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
      return NextResponse.json({
        folders,
        workbenches: summaries.filter((workbench) => !workbench.archivedAt),
        archivedWorkbenches: summaries.filter((workbench) => Boolean(workbench.archivedAt)),
      }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
    }
  }
  if (!UUID_PATTERN.test(assignmentId)) {
    return NextResponse.json({ error: "作业编号格式无效" }, { status: 400 });
  }
  try {
    const workbench = await readAssignmentWorkbench(assignmentId);
    if (!workbench) return NextResponse.json({ workbench: null }, { headers: { "Cache-Control": "no-store" } });
    const running = new Set(getRunningRpcSessionIds());
    return NextResponse.json({
      workbench: {
        ...workbench,
        currentSession: workbench.currentSession?.privacyVersion === 1 ? {
          ...workbench.currentSession,
          running: running.has(workbench.currentSession.sessionId),
        } : undefined,
        displayTitle: displayTitle(workbench),
        sessions: workbench.sessions.map((session) => ({
          ...session,
          running: running.has(session.sessionId),
        })),
      },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const assignmentId = new URL(request.url).searchParams.get("assignment_id");
  if (!assignmentId || !UUID_PATTERN.test(assignmentId)) {
    return NextResponse.json({ error: "作业编号格式无效" }, { status: 400 });
  }
  try {
    const body = await request.json() as { title?: unknown; archived?: unknown };
    const hasTitle = typeof body.title === "string";
    const hasArchived = typeof body.archived === "boolean";
    if (!hasTitle && !hasArchived) {
      return NextResponse.json({ error: "缺少可更新的字段" }, { status: 400 });
    }
    const title = hasTitle ? (body.title as string).trim() : undefined;
    if (hasTitle && !title) {
      return NextResponse.json({ error: "标题不能为空" }, { status: 400 });
    }
    if (body.archived === true) {
      const workbench = await readAssignmentWorkbench(assignmentId);
      if (!workbench) return NextResponse.json({ error: "未找到批改工作台" }, { status: 404 });
      const running = new Set(getRunningRpcSessionIds());
      if (workbench.sessions.some((session) => running.has(session.sessionId))) {
        return NextResponse.json({ error: "正在处理的批改工作台无法归档" }, { status: 409 });
      }
    }
    const workbench = await updateAssignmentWorkbench(assignmentId, {
      ...(title !== undefined ? { title } : {}),
      ...(hasArchived ? { archived: body.archived as boolean } : {}),
    });
    if (!workbench) return NextResponse.json({ error: "未找到批改工作台" }, { status: 404 });
    return NextResponse.json({
      ok: true,
      workbench: { ...workbench, displayTitle: displayTitle(workbench) },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const assignmentId = new URL(request.url).searchParams.get("assignment_id");
  if (!assignmentId || !UUID_PATTERN.test(assignmentId)) {
    return NextResponse.json({ error: "作业编号格式无效" }, { status: 400 });
  }
  try {
    const workbench = await readAssignmentWorkbench(assignmentId);
    if (!workbench) return NextResponse.json({ error: "未找到批改工作台" }, { status: 404 });
    const running = new Set(getRunningRpcSessionIds());
    if (workbench.sessions.some((session) => running.has(session.sessionId))) {
      return NextResponse.json({ error: "作业仍在处理中" }, { status: 409 });
    }
    if (!workbench.sessions.some((session) => session.role === "summarizer" && session.status === "completed")) {
      return NextResponse.json({ error: "作业处理尚未完成" }, { status: 409 });
    }
    const sessionId = await finalizeAssignmentSession({
      cwd: process.cwd(),
      assignmentId,
      title: workbench.title,
      compact: false,
    });
    return NextResponse.json({ ok: true, sessionId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
