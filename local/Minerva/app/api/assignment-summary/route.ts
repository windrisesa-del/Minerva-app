import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { readAssignmentWorkbench } from "@/lib/assignment-workbench-store";
import { deriveAssignmentPipelineView } from "@/lib/assignment-pipeline-status";
import { readEvaluatorRuns } from "@/lib/evaluator-run-store";
import { readGradingRuns } from "@/lib/grading-run-store";
import { parseAdapterJsonText } from "@/lib/minerva-adapter-schema";
import { resolveMinervaProjectRoot } from "@/lib/minerva-adapter-start";
import type { ProcessingState } from "@/lib/minerva-processing";
import { getRunningRpcSessionActivities, getRunningRpcSessionIds } from "@/lib/rpc-manager";
import type { AssignmentDetailResponse } from "@/lib/student-assignment-types";

export const dynamic = "force-dynamic";

async function readAdapterQuestionCount(assignmentId: string): Promise<number | null> {
  try {
    const cwd = resolveMinervaProjectRoot();
    const questionsPath = join(resolve(cwd, "backend", ".data", "adapter-runs", assignmentId), "questions.json");
    const text = await readFile(questionsPath, "utf8");
    const parsed = JSON.parse(parseAdapterJsonText(text)) as { questions?: unknown[] };
    return Array.isArray(parsed?.questions) ? parsed.questions.length : 0;
  } catch {
    return null;
  }
}

async function fetchBackendJson<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(4_000) });
    if (!response.ok) return null;
    return await response.json() as T;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("assignment_id");
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "作业ID无效" }, { status: 400 });
  try {
    const base = (process.env.MINERVA_DATA_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
    const response = await fetch(`${base}/api/assignments/${encodeURIComponent(id)}/summary`, { cache: "no-store" });
    const summaryBody = await response.json() as { report?: { status?: string } | null; error?: string };
    if (!response.ok) {
      return Response.json(summaryBody, { status: response.status, headers: { "Cache-Control": "no-store" } });
    }
    const summaryStatus = typeof summaryBody.report?.status === "string" ? summaryBody.report.status : null;
    if (summaryStatus === "completed" || summaryStatus === "failed") {
      return Response.json(summaryBody, { status: response.status, headers: { "Cache-Control": "no-store" } });
    }

    const [
      assignmentDetail,
      processingState,
      workbench,
      gradingRuns,
      evaluatorRuns,
      adapterQuestionsCount,
    ] = await Promise.all([
      fetchBackendJson<AssignmentDetailResponse>(`${base}/api/assignments/${encodeURIComponent(id)}`),
      fetchBackendJson<ProcessingState>(`${base}/api/assignments/${encodeURIComponent(id)}/processing`),
      readAssignmentWorkbench(id).catch(() => null),
      readGradingRuns().catch(() => []),
      readEvaluatorRuns().catch(() => []),
      readAdapterQuestionCount(id),
    ]);

    const pipeline = deriveAssignmentPipelineView({
      assignmentDetail,
      processingState,
      workbench,
      runningSessionIds: new Set(getRunningRpcSessionIds()),
      sessionActivities: getRunningRpcSessionActivities(),
      gradingRun: gradingRuns.find((run) => run.assignmentId === id) ?? null,
      evaluatorRun: evaluatorRuns.find((run) => run.assignmentId === id) ?? null,
      adapterQuestionsCount,
      summaryStatus,
    });

    return Response.json(
      { ...summaryBody, pipeline },
      { status: response.status, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "报告服务暂时不可用" }, { status: 502 });
  }
}
