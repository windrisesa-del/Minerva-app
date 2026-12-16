import { NextResponse } from "next/server";
import { listAllSessions, readSessionHeader, resolveSessionPath } from "@/lib/session-reader";
import { startRpcSession, getRpcSession, setRpcSessionTools } from "@/lib/rpc-manager";
import { assignSessionProject, projectErrorStatus, readProjectIndex } from "@/lib/minerva-project-store";
import { sessionProjectId } from "@/lib/minerva-project-membership";
import { requiresProjectTaskAdmission, withSessionProjectTask } from "@/lib/minerva-project-runtime";

async function inheritProjectOnFork(parentId: string, commandType: string | undefined, result: unknown) {
  if ((commandType !== "fork" && commandType !== "clone") || !result || typeof result !== "object") return;
  const childId = (result as { newSessionId?: unknown }).newSessionId;
  if (typeof childId !== "string" || !childId) return;
  const index = await readProjectIndex();
  const sessions = Object.prototype.hasOwnProperty.call(index.sessionProjects, parentId) ? [] : await listAllSessions();
  await assignSessionProject(childId, sessionProjectId(parentId, index, sessions) ?? null);
}

// POST /api/agent/[id] - Send a command to an existing session
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  let commandType: string | undefined;
  let promptAccepted = false;

  try {
    const body = await req.json() as { type: string; [key: string]: unknown };
    commandType = typeof body.type === "string" ? body.type : undefined;
    const requestedToolNames = body.toolNames;
    if (
      requestedToolNames !== undefined
      && (!Array.isArray(requestedToolNames) || requestedToolNames.some((name) => typeof name !== "string"))
    ) {
      throw new Error("toolNames must be an array of strings");
    }
    const toolNames = requestedToolNames as string[] | undefined;

    // Fast path: already-running session
    const existing = getRpcSession(id);
    if (body.type === "set_tools") {
      const filePath = existing?.sessionFile || await resolveSessionPath(id) || undefined;
      if (!existing?.isAlive() && !filePath) {
        return NextResponse.json({ error: "Session not found" }, { status: 404 });
      }
      const changed = await setRpcSessionTools(id, filePath, toolNames);
      return NextResponse.json({
        success: true,
        data: { sessionId: changed.sessionId, recreated: changed.recreated },
      });
    }
    if (existing?.isAlive()) {
      const send = async () => {
        const result = await existing.send(body);
        await inheritProjectOnFork(id, commandType, result);
        promptAccepted = body.type === "prompt";
        return NextResponse.json({ success: true, data: result });
      };
      return requiresProjectTaskAdmission(commandType) ? await withSessionProjectTask(id, existing.cwd, send) : await send();
    }

    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return NextResponse.json({
        error: "Session not found",
        ...(body.type === "prompt"
          ? { code: "prompt_rejected", accepted: false }
          : {}),
      }, { status: 404 });
    }

    const send = async () => {
      const { session } = await startRpcSession(id, filePath, undefined, {
        ...(toolNames !== undefined ? { toolNames } : {}),
      });
      const result = await session.send(body);
      await inheritProjectOnFork(id, commandType, result);
      promptAccepted = body.type === "prompt";

      return NextResponse.json({ success: true, data: result });
    };
    return requiresProjectTaskAdmission(commandType)
      ? await withSessionProjectTask(id, readSessionHeader(filePath)?.cwd ?? "", send)
      : await send();
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : String(error),
      ...(commandType === "prompt" && !promptAccepted
        ? { code: "prompt_rejected", accepted: false }
        : {}),
    }, { status: projectErrorStatus(error) });
  }
}

// GET /api/agent/[id] - Get current agent state
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const session = getRpcSession(id);
    if (!session || !session.isAlive()) {
      return NextResponse.json({ running: false });
    }

    const state = await session.send({ type: "get_state" });
    return NextResponse.json({ running: true, state });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
