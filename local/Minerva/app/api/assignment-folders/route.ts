import { NextRequest, NextResponse } from "next/server";

const DEFAULT_DATA_API = "http://127.0.0.1:8000";

export const dynamic = "force-dynamic";

function dataApiUrl() {
  return (process.env.MINERVA_DATA_API_URL || DEFAULT_DATA_API).replace(/\/$/, "");
}

async function proxyJson(target: string, init?: RequestInit, timeoutMs = 6_000) {
  const { headers, ...rest } = init ?? {};
  try {
    const upstream = await fetch(target, {
      cache: "no-store",
      headers: { Accept: "application/json", ...headers },
      signal: AbortSignal.timeout(timeoutMs),
      ...rest,
    });
    const payload = await upstream.json().catch(() => ({ detail: "数据服务返回了无效响应" }));
    return NextResponse.json(payload, {
      status: upstream.status,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "暂时无法连接本机学习数据服务，请确认 FastAPI 已启动。" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

export async function GET() {
  return proxyJson(`${dataApiUrl()}/api/assignment-folders`);
}

export async function POST(request: NextRequest) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "请求内容无效" }, { status: 400 });
  }
  return proxyJson(`${dataApiUrl()}/api/assignment-folders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}
