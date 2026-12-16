import { NextResponse } from "next/server";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { randomUUID } from "crypto";
import { allowFileRoot } from "@/lib/file-access";
import { invalidateSessionListCache, readSessionHeader, resolveSessionPath } from "@/lib/session-reader";
import { getRpcSession, startRpcSession } from "@/lib/rpc-manager";
import { assignSessionProject, ProjectAccessError, projectErrorStatus, projectForNewSession, readProjectIndex, validProjectFolder, withProjectOperation } from "@/lib/minerva-project-store";
import { independentChatRoot, withIndependentChatWorkspace } from "@/lib/independent-chat-workspace";
import { projectIdentityKey } from "@/lib/project-identity";

const THINKING_LEVELS = new Set<ThinkingLevel>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

function parseThinkingLevel(value: unknown): ThinkingLevel | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string" && THINKING_LEVELS.has(value as ThinkingLevel)) {
    return value as ThinkingLevel;
  }
  throw new Error(`Invalid thinking level: ${String(value)}`);
}
// POST /api/agent/new  body: { cwd: string; type: string; message?: string; ... }
// Spawns a brand-new pi session. Most calls immediately send the first command;
// type:"ensure_session" only creates the runtime so clients can query commands.
// Returns pi's real session id plus the model/thinking state selected at startup.
export async function POST(req: Request) {
  let commandType: string | undefined;
  let promptAccepted = false;
  try {
    const data: unknown = await req.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }
    const body = data as { cwd?: string; [key: string]: unknown };
    const { cwd, minervaProjectId, ...command } = body;
    commandType = typeof command.type === "string" ? command.type : undefined;

    if ((typeof minervaProjectId === "string" && !cwd) || (cwd !== undefined && typeof cwd !== "string")) {
      return NextResponse.json({
        error: "cwd is required",
        ...(commandType === "prompt"
          ? { code: "prompt_rejected", accepted: false }
          : {}),
      }, { status: 400 });
    }
    if (minervaProjectId !== undefined && minervaProjectId !== null && typeof minervaProjectId !== "string") {
      return NextResponse.json({ error: "Invalid project ID" }, { status: 400 });
    }

    // Use a one-time key so startRpcSession's lock doesn't conflict with real session ids
    const { provider, modelId, toolNames, thinkingLevel, ...promptCommand } = command as { provider?: string; modelId?: string; toolNames?: string[]; thinkingLevel?: unknown; [key: string]: unknown };
    if ((provider && !modelId) || (!provider && modelId)) {
      throw new Error("provider and modelId must be provided together");
    }
    const explicitThinkingLevel = parseThinkingLevel(thinkingLevel);

    const create = async (sessionCwd: string, claim?: (sessionId: string) => Promise<void>, boundSessionId?: string) => {
      // Validation, runtime creation, membership and prompt admission share the
      // archive/relocation lock, so none can slip between the checks and startup.
      if (typeof minervaProjectId === "string") await projectForNewSession(minervaProjectId, sessionCwd);

      // Must be unique per request: startRpcSession coalesces concurrent callers
      // that share a key onto one session. Date.now() (ms resolution) collides for
      // requests in the same millisecond, merging two new sessions into one.
      const tempKey = `__new__${randomUUID()}`;
      let existing = boundSessionId ? getRpcSession(boundSessionId) : undefined;
      let sessionFile = "";
      if (boundSessionId) {
        if ((await readProjectIndex()).sessionProjects[boundSessionId] !== null) {
          throw new ProjectAccessError("此会话的项目归属已更改，请从侧栏打开原会话。");
        }
        if (!existing?.isAlive()) {
          existing = undefined;
          sessionFile = await resolveSessionPath(boundSessionId) ?? "";
        }
        const savedCwd = existing?.cwd ?? (sessionFile ? readSessionHeader(sessionFile)?.cwd : undefined);
        if (savedCwd && projectIdentityKey(savedCwd) !== projectIdentityKey(sessionCwd)) {
          throw new ProjectAccessError("此会话的工作文件夹已更改，请从侧栏打开原会话。");
        }
        if (sessionFile && !savedCwd) throw new ProjectAccessError("无法读取原会话的工作文件夹。");
      }
      const { session, realSessionId } = existing && boundSessionId
        ? { session: existing, realSessionId: boundSessionId }
        : await startRpcSession(sessionFile && boundSessionId ? boundSessionId : tempKey, sessionFile, sessionCwd, {
        ...(toolNames ? { toolNames } : {}),
        ...(provider && modelId ? { initialModel: { provider, modelId } } : {}),
        ...(explicitThinkingLevel ? { thinkingLevel: explicitThinkingLevel } : {}),
      });
      let state: { model?: { id: string; provider: string }; thinkingLevel?: string };
      try {
        // Do not consume a draft reservation until runtime initialization succeeds.
        state = await session.send({ type: "get_state" }) as typeof state;
        await assignSessionProject(realSessionId, typeof minervaProjectId === "string" ? minervaProjectId : null);
        await claim?.(realSessionId);
      } catch (error) {
        if (!existing) await session.shutdown();
        throw error;
      }

      // Keep the files-route allowed-roots cache (see app/api/files/[...path]/route.ts)
      // in sync so the new cwd is immediately readable via /api/files. Without this,
      // a file request under a brand-new cwd would 403 for up to the cache TTL.
      allowFileRoot(sessionCwd);
      invalidateSessionListCache();

      if (promptCommand.type === "ensure_session") {
        return NextResponse.json({
          success: true,
          sessionId: realSessionId,
          cwd: sessionCwd,
          data: null,
          model: state.model
            ? { provider: state.model.provider, modelId: state.model.id }
            : null,
          thinkingLevel: state.thinkingLevel,
        });
      }

      const result = await session.send(promptCommand);
      promptAccepted = promptCommand.type === "prompt";

      return NextResponse.json({
        success: true,
        sessionId: realSessionId,
        cwd: sessionCwd,
        data: result,
        model: state.model
          ? { provider: state.model.provider, modelId: state.model.id }
          : null,
        thinkingLevel: state.thinkingLevel,
      });
    };
    if (typeof minervaProjectId === "string") {
      return await withProjectOperation(minervaProjectId, async () => create((await validProjectFolder(cwd!)).folderPath));
    }
    return await withIndependentChatWorkspace(cwd, create, independentChatRoot(), promptCommand.type === "ensure_session");
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : String(error),
      ...(commandType === "prompt" && !promptAccepted
        ? { code: "prompt_rejected", accepted: false }
        : {}),
    }, { status: projectErrorStatus(error) });
  }
}
