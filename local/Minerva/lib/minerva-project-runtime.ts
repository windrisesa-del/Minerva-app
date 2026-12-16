import { listAllSessions } from "./session-reader";
import { getRunningRpcSessionIds } from "./rpc-manager";
import { projectForNewSession, readProjectIndex, withProjectOperation } from "./minerva-project-store";
import { sessionProjectId } from "./minerva-project-membership";

export async function runningProjectSessionIds(): Promise<ReadonlySet<string>> {
  const sessions = await listAllSessions({ force: true });
  // Read live state after I/O and inside the project's admission lock.
  const running = new Set(getRunningRpcSessionIds());
  let changed = true;
  while (changed) {
    changed = false;
    for (const session of sessions) {
      if (session.relation?.kind === "subagent" && running.has(session.id) && !running.has(session.relation.parentSessionId)) {
        running.add(session.relation.parentSessionId);
        changed = true;
      }
    }
  }
  return running;
}

export async function withSessionProjectTask<T>(sessionId: string, cwd: string, task: () => Promise<T>): Promise<T> {
  const index = await readProjectIndex();
  const sessions = Object.prototype.hasOwnProperty.call(index.sessionProjects, sessionId) ? [] : await listAllSessions();
  const projectId = sessionProjectId(sessionId, index, sessions);
  if (!projectId) return task(); // Legacy and explicitly independent sessions.
  return withProjectOperation(projectId, async () => {
    await projectForNewSession(projectId, cwd);
    return task();
  });
}

// Read-only state/history and abort must remain available after archive or relocation.
export function requiresProjectTaskAdmission(type: string | undefined): boolean {
  return ["prompt", "bash", "compact", "fork", "clone"].includes(type ?? "");
}
