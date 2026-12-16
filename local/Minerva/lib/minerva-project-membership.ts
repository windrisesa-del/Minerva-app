import type { ProjectIndex } from "./minerva-project-store";
import type { SessionInfo } from "./types";

/** Follow parents rather than list order, including nested subagents. */
export function sessionProjectId(id: string, index: Pick<ProjectIndex, "sessionProjects">, sessions: readonly SessionInfo[]): string | null | undefined {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const visited = new Set<string>();
  let current = id;
  while (!visited.has(current)) {
    visited.add(current);
    if (Object.prototype.hasOwnProperty.call(index.sessionProjects, current)) return index.sessionProjects[current];
    const session = byId.get(current);
    if (session?.minervaProjectId !== undefined) return session.minervaProjectId;
    if (session?.relation?.kind !== "subagent") return undefined;
    current = session.relation.parentSessionId;
  }
  return undefined;
}

export function attachMinervaProjectMembership(sessions: readonly SessionInfo[], index: Pick<ProjectIndex, "sessionProjects">): SessionInfo[] {
  return sessions.map((session) => {
    const projectId = sessionProjectId(session.id, index, sessions);
    return projectId === undefined ? session : { ...session, minervaProjectId: projectId };
  });
}
