import { NextResponse } from "next/server";
import { updateProject } from "@/lib/minerva-project-store";
import { runningProjectSessionIds } from "@/lib/minerva-project-runtime";
import { allowFileRoot } from "@/lib/file-access";

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = await req.json() as { name?: unknown; archived?: unknown; folderPath?: unknown };
    if ((body.name !== undefined && typeof body.name !== "string") || (body.archived !== undefined && typeof body.archived !== "boolean") || (body.folderPath !== undefined && typeof body.folderPath !== "string")) {
      return NextResponse.json({ error: "Invalid project update" }, { status: 400 });
    }
    const project = await updateProject(id, body as { name?: string; archived?: boolean; folderPath?: string },
      body.archived || body.folderPath ? runningProjectSessionIds : new Set());
    if (!project.archivedAt) allowFileRoot(project.folderPath);
    return NextResponse.json({ project });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
