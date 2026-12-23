import { NextResponse } from "next/server";
import { readWorkbenchForkChat, updateWorkbenchForkChat } from "@/lib/assignment-workbench-store";
import { getRunningRpcSessionIds } from "@/lib/rpc-manager";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const sessionId = id?.trim() ?? "";
  if (!sessionId) {
    return NextResponse.json({ error: "会话编号无效" }, { status: 400 });
  }
  try {
    const body = await request.json() as {
      title?: unknown;
      archived?: unknown;
      folderId?: unknown;
    };
    const hasTitle = typeof body.title === "string";
    const hasArchived = typeof body.archived === "boolean";
    const hasFolderId = body.folderId === null || typeof body.folderId === "string";
    if (!hasTitle && !hasArchived && !hasFolderId) {
      return NextResponse.json({ error: "缺少可更新的字段" }, { status: 400 });
    }
    const title = hasTitle ? (body.title as string).trim() : undefined;
    if (hasTitle && !title) {
      return NextResponse.json({ error: "标题不能为空" }, { status: 400 });
    }
    let folderId: string | null | undefined;
    if (hasFolderId) {
      if (body.folderId === null) {
        folderId = null;
      } else if (typeof body.folderId === "string" && UUID_PATTERN.test(body.folderId)) {
        folderId = body.folderId;
      } else {
        return NextResponse.json({ error: "项目编号格式无效" }, { status: 400 });
      }
    }
    if (body.archived === true) {
      const existing = await readWorkbenchForkChat(sessionId);
      if (!existing) return NextResponse.json({ error: "未找到分支对话" }, { status: 404 });
      const running = new Set(getRunningRpcSessionIds());
      if (running.has(sessionId)) {
        return NextResponse.json({ error: "正在运行中的分支对话无法归档" }, { status: 409 });
      }
    }
    const forkChat = await updateWorkbenchForkChat(sessionId, {
      ...(title !== undefined ? { title } : {}),
      ...(hasArchived ? { archived: body.archived as boolean } : {}),
      ...(hasFolderId ? { folderId } : {}),
    });
    if (!forkChat) return NextResponse.json({ error: "未找到分支对话" }, { status: 404 });
    return NextResponse.json({ ok: true, forkChat }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
