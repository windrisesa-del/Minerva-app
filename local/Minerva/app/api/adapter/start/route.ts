import { after, NextResponse } from "next/server";
import { readAdapterInput, runAdapterPipeline, resolveMinervaProjectRoot } from "@/lib/minerva-adapter-start";
import { assignmentGradingModels, validateGradingSnapshot } from "@/lib/grading-model-runtime";
import { freezeWorkbenchModels, readAssignmentWorkbench } from "@/lib/assignment-workbench-store";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const dynamic = "force-dynamic";
export const maxDuration = 1800;

export function HEAD() {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as {
      assignmentId?: string;
      modelSnapshot?: unknown;
    };
    const assignmentId = typeof body.assignmentId === "string" ? body.assignmentId : "";
    if (!UUID_PATTERN.test(assignmentId)) return NextResponse.json({ error: "作业编号格式无效" }, { status: 400 });
    const { title, sources, unmatched } = await readAdapterInput(assignmentId);
    const cwd = resolveMinervaProjectRoot();
    // Existing imports always keep their snapshot, including duplicate starts.
    if (!(await readAssignmentWorkbench(assignmentId))?.modelSnapshot) {
      if (body.modelSnapshot !== undefined) {
        await freezeWorkbenchModels(assignmentId, title, await validateGradingSnapshot(cwd, body.modelSnapshot));
      } else {
        await assignmentGradingModels(assignmentId, title, cwd);
      }
    }
    after(async () => {
      try {
        await runAdapterPipeline({ assignmentId, title, sources, unmatched });
      } catch (error) {
        console.error(`[minerva] Adapter pipeline failed for ${assignmentId}:`, error);
      }
    });
    return NextResponse.json({ success: true, accepted: true, assignmentId }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
