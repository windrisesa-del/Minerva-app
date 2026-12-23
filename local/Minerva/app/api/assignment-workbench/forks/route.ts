import { NextResponse } from "next/server";
import { registerWorkbenchForkChat } from "@/lib/assignment-workbench-store";
import { invalidateSessionListCache } from "@/lib/session-reader";

const DEFAULT_DATA_API = "http://127.0.0.1:8000";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const dynamic = "force-dynamic";

function dataApiUrl() {
  return (process.env.MINERVA_DATA_API_URL || DEFAULT_DATA_API).replace(/\/$/, "");
}

async function resolveAssignmentFolderId(assignmentId: string): Promise<string | null | undefined> {
  try {
    const response = await fetch(`${dataApiUrl()}/api/assignments/${encodeURIComponent(assignmentId)}`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return undefined;
    const body = await response.json() as { assignment?: { folder_id?: string | null } };
    const folderId = body.assignment?.folder_id;
    return folderId === null || typeof folderId === "string" ? folderId : null;
  } catch {
    return undefined;
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as {
      sessionId?: unknown;
      assignmentId?: unknown;
      parentSessionId?: unknown;
      sourceTitle?: unknown;
      title?: unknown;
      folderId?: unknown;
    };
    const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
    const assignmentId = typeof body.assignmentId === "string" ? body.assignmentId.trim() : "";
    const parentSessionId = typeof body.parentSessionId === "string" ? body.parentSessionId.trim() : "";
    if (!sessionId || !UUID_PATTERN.test(assignmentId)) {
      return NextResponse.json({ error: "缺少有效的会话编号或作业编号" }, { status: 400 });
    }
    let folderId: string | null | undefined;
    if (body.folderId === null) {
      folderId = null;
    } else if (typeof body.folderId === "string" && UUID_PATTERN.test(body.folderId)) {
      folderId = body.folderId;
    } else {
      folderId = await resolveAssignmentFolderId(assignmentId);
    }
    const forkChat = await registerWorkbenchForkChat({
      sessionId,
      assignmentId,
      parentSessionId,
      sourceTitle: typeof body.sourceTitle === "string" ? body.sourceTitle : undefined,
      title: typeof body.title === "string" ? body.title : undefined,
      ...(folderId !== undefined ? { folderId } : {}),
    });
    invalidateSessionListCache();
    return NextResponse.json({ ok: true, forkChat }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
