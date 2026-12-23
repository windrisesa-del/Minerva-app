import type { GradingRun } from "./student-assignment-types";

export interface AssignmentRefreshOptions { background?: boolean; refreshReport?: boolean }

/** Coalesce overlapping triggers, then run one trailing refresh for newer data. */
export function createAssignmentRefreshQueue(run: (options: Required<AssignmentRefreshOptions>) => Promise<void>) {
  let inFlight: Promise<void> | null = null;
  let queued: Required<AssignmentRefreshOptions> | null = null;
  return (options: AssignmentRefreshOptions = {}): Promise<void> => {
    const requested = { background: options.background ?? false, refreshReport: options.refreshReport ?? true };
    if (inFlight) {
      queued = queued ? {
        background: queued.background && requested.background,
        refreshReport: queued.refreshReport || requested.refreshReport,
      } : requested;
      return inFlight;
    }
    inFlight = (async () => {
      let next: Required<AssignmentRefreshOptions> | null = requested;
      while (next) {
        queued = null;
        await run(next);
        next = queued;
      }
    })().finally(() => { inFlight = null; queued = null; });
    return inFlight;
  };
}

export function assignmentRunsFingerprint(grading: GradingRun[], evaluator: GradingRun[]): string {
  const phase = (runs: GradingRun[]) => runs.map((run) => [
    run.assignmentId, run.sessionId, run.startedAt, run.running, run.status,
    run.completedStudents, run.totalStudents, run.failedAt, run.error,
  ]).sort((left, right) => String(left[0]).localeCompare(String(right[0])));
  return JSON.stringify([phase(grading), phase(evaluator)]);
}
