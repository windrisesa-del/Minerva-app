import { NextResponse } from "next/server";
import {
  attachSessionProjectInfo,
  listAllSessions,
  mergeSessionLists,
} from "@/lib/session-reader";
import {
  getCompletionNotificationSuppressedRpcSessionIds,
  getRpcSessionInfos,
  getRunningRpcSessionIds,
} from "@/lib/rpc-manager";
import { reconcileInterruptedEvaluatorRuns } from "@/lib/minerva-evaluator-recovery";
import { readAssignmentWorkbenches, readWorkbenchForkChats } from "@/lib/assignment-workbench-store";
import { readSessionArchiveIndex } from "@/lib/session-archive-store";
import { readProjectIndex, validProjectFolder } from "@/lib/minerva-project-store";
import { attachMinervaProjectMembership } from "@/lib/minerva-project-membership";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    void reconcileInterruptedEvaluatorRuns().catch((error) => {
      console.error("[minerva] failed to reconcile interrupted evaluator runs:", error);
    });
    const force = new URL(req.url).searchParams.get("force") === "1";
    const [persistedSessions, runtimeSessions, workbenches, forkChats, archiveIndex, projectIndex] = await Promise.all([
      listAllSessions({ force }),
      attachSessionProjectInfo(getRpcSessionInfos()),
      readAssignmentWorkbenches().catch(() => []),
      readWorkbenchForkChats().catch(() => []),
      readSessionArchiveIndex(),
      readProjectIndex(),
    ]);
    const internalSessionAssignments = new Map<string, string>();
    for (const workbench of workbenches) {
      for (const session of workbench.sessions) internalSessionAssignments.set(session.sessionId, workbench.assignmentId);
      if (workbench.currentSession) internalSessionAssignments.set(workbench.currentSession.sessionId, workbench.assignmentId);
    }
    for (const fork of forkChats) {
      internalSessionAssignments.set(fork.sessionId, fork.assignmentId);
    }
    const assignmentForkIds = new Set(forkChats.map((fork) => fork.sessionId));
    const mergedSessions = attachMinervaProjectMembership(mergeSessionLists(persistedSessions, runtimeSessions), projectIndex).map((session) => {
      const assignmentId = session.minervaAssignmentId ?? internalSessionAssignments.get(session.id);
      return session.minervaInternal || assignmentId
        ? { ...session, minervaInternal: true, ...(assignmentId ? { minervaAssignmentId: assignmentId } : {}),
            ...(assignmentForkIds.has(session.id) ? { minervaAssignmentFork: true } : {}) }
        : session;
    });
    const archivedIds = new Set(Object.keys(archiveIndex.sessions));
    const sessions = mergedSessions.filter((session) => !archivedIds.has(session.id));
    const archivedSessions = mergedSessions
      .filter((session) => archivedIds.has(session.id))
      .map((session) => ({ ...session, archivedAt: archiveIndex.sessions[session.id]?.archivedAt }));
    const projects = await Promise.all(projectIndex.projects.map(async (project) => ({
      ...project,
      available: await validProjectFolder(project.folderPath).then((folder) => folder.folderKey === project.folderKey).catch(() => false),
    })));
    return NextResponse.json(
      {
        sessions,
        archivedSessions,
        projects,
        runningSessionIds: getRunningRpcSessionIds(),
        completionNotificationSuppressedSessionIds: getCompletionNotificationSuppressedRpcSessionIds(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return NextResponse.json(
      { error: String(error) },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
