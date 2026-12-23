import { isApiRequestAllowed, hasJsonContentType } from "@/lib/request-security";
import { resolveMinervaProjectRoot } from "@/lib/minerva-adapter-start";
import { loadGradingModelCatalog, prepareGradingModels } from "@/lib/grading-model-runtime";
import { initializeGradingModelSettings, writeGradingModelSettings } from "@/lib/grading-model-settings";
import { parseGradingSettings, resolveGradingSettings } from "@/lib/grading-model-config";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
export async function GET() {
  try {
    const catalog = await loadGradingModelCatalog(resolveMinervaProjectRoot());
    return Response.json({ settings: initializeGradingModelSettings(catalog.defaultModel), models: catalog.models }, { headers });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "无法读取批改设置" }, { status: 500, headers });
  }
}
function requestError(req: Request): Response | null {
  if (!isApiRequestAllowed(req)) return Response.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) return Response.json({ error: "Content-Type must be application/json" }, { status: 415 });
  return null;
}
export async function PUT(req: Request) {
  const denied = requestError(req);
  if (denied) return denied;
  try {
    const settings = parseGradingSettings(await req.json());
    const catalog = await loadGradingModelCatalog(resolveMinervaProjectRoot());
    resolveGradingSettings(settings, catalog.models);
    return Response.json({ settings: writeGradingModelSettings(settings), models: catalog.models }, { headers });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "无法保存批改设置" }, { status: 400, headers });
  }
}
/** Preflight before uploading: capture concrete selections, no paid inference. */
export async function POST(req: Request) {
  const denied = requestError(req);
  if (denied) return denied;
  try {
    return Response.json({ snapshot: await prepareGradingModels(resolveMinervaProjectRoot()) }, { headers });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "批改模型配置检查失败" }, { status: 400, headers });
  }
}
