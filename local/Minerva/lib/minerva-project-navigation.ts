import { listSessionFamilies, type SessionFamily } from "./session-family";
import type { MinervaProject } from "./minerva-project-store";
import type { SessionInfo } from "./types";

export function projectNavigationState<T extends MinervaProject>(projects: readonly T[], sessions: readonly SessionInfo[]) {
  const active = projects.filter((project) => !project.archivedAt);
  const activeIds = new Set(active.map((project) => project.id));
  const families = listSessionFamilies(sessions.filter((session) => !session.minervaInternal));
  const byProject = new Map<string, SessionFamily[]>();
  const activity = new Map(active.map((project) => [project.id, project.updatedAt]));
  for (const family of families) {
    const id = family.root.minervaProjectId;
    if (!id || !activeIds.has(id)) continue;
    const group = byProject.get(id) ?? [];
    group.push(family);
    byProject.set(id, group);
    if (family.latestModified > (activity.get(id) ?? "")) activity.set(id, family.latestModified);
  }
  return {
    sortedProjects: [...active].sort((a, b) => (activity.get(b.id) ?? "").localeCompare(activity.get(a.id) ?? "")),
    byProject,
    // Project chats belong exclusively to their project tree. Unknown or
    // archived project memberships must not be reclassified as independent.
    recent: families.filter((family) => family.root.minervaProjectId == null),
  };
}
