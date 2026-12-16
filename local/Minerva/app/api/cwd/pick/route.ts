import { NextResponse } from "next/server";
import { isLocalFolderDialogRequest, pickNativeFolder } from "@/lib/native-folder-dialog";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (process.platform !== "win32" || !isLocalFolderDialogRequest(request)) {
    return NextResponse.json({ supported: false });
  }
  let body: { initialPath?: unknown };
  try {
    const data: unknown = await request.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid body");
    body = data;
    if (body.initialPath !== undefined && (typeof body.initialPath !== "string" || body.initialPath.length > 32767)) throw new Error("Invalid path");
  } catch {
    return NextResponse.json({ error: "文件夹路径格式不正确。" }, { status: 400 });
  }
  try {
    const result = await pickNativeFolder(body.initialPath as string | undefined, request.signal);
    return NextResponse.json({ supported: true, ...result });
  } catch (cause) {
    const error = cause as { name?: string; message?: string; status?: number };
    return NextResponse.json({ error: error.message || "无法打开文件夹选择窗口。" }, { status: error.name === "FolderDialogError" ? error.status : 503 });
  }
}
