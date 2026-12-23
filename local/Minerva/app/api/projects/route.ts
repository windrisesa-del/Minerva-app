import { NextResponse } from "next/server";
import { createProject, readProjectIndex, validProjectFolder } from "@/lib/minerva-project-store";
import { allowFileRoot } from "@/lib/file-access";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const index = await readProjectIndex();
    const projects = await Promise.all(index.projects.map(async (project) => ({
      ...project,
      available: await validProjectFolder(project.folderPath).then((folder) => folder.folderKey === project.folderKey).catch(() => false),
    })));
    return NextResponse.json({ projects }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json() as { name?: unknown; folderPath?: unknown };
    if (typeof body.folderPath !== "string" || (body.name !== undefined && typeof body.name !== "string")) {
      return NextResponse.json({ error: "Invalid project details" }, { status: 400 });
    }
    const result = await createProject({ folderPath: body.folderPath, name: body.name as string | undefined });
    if (result.existing && result.project.archivedAt) {
      return NextResponse.json({ error: "该工作文件夹的项目已归档，请在设置 → 归档中恢复。", project: result.project }, { status: 409 });
    }
    allowFileRoot(result.project.folderPath);
    return NextResponse.json({ ...result, project: { ...result.project, available: true } }, { status: result.existing ? 200 : 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
