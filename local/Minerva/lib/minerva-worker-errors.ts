export type ModelWorkerEvent = {
  type?: string;
  errorMessage?: string;
  message?: { role?: string; stopReason?: string; errorMessage?: string };
  toolName?: string;
  result?: unknown;
  isError?: boolean;
};

export type MinervaToolErrorCode = "INVALID_ARGUMENT" | "INVALID_DATA" | "SERVICE_UNAVAILABLE" | "EVIDENCE_UNAVAILABLE";

export function minervaToolError(code: MinervaToolErrorCode, message: string): Error {
  return new Error(`[MINERVA_${code}] ${message}`);
}

function failureText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A request that never reached the data service may be corrected in the same loop. */
export function dataResponseErrorCode(status: number): MinervaToolErrorCode {
  if (status === 408 || status === 429 || status >= 500) return "SERVICE_UNAVAILABLE";
  if (status === 400 || status === 422) return "INVALID_ARGUMENT";
  return "INVALID_DATA";
}

export function isRecoverableGradingFailure(error: unknown): boolean {
  return isModelConnectionFailure(error)
    || /\[MINERVA_(?:SERVICE_UNAVAILABLE|EVIDENCE_UNAVAILABLE)\]/.test(failureText(error));
}

export function shouldRetryGradingFailure(error: unknown): boolean {
  // Transport/availability failures use the host reconnect backoff; invalid
  // source data cannot be repaired by launching an identical fresh worker.
  return !isRecoverableGradingFailure(error) && !/\[MINERVA_INVALID_DATA\]/.test(failureText(error));
}

/** Keep the real tool error until a successful grading write/DB receipt heals it. */
export function nextGradingToolFailure(current: string | null, event: ModelWorkerEvent): string | null {
  if (event.type !== "tool_execution_end" || !["read_minerva", "write_minerva"].includes(event.toolName ?? "")) return current;
  if (!event.isError) return event.toolName === "write_minerva" ? null : current;
  const result = event.result as { content?: Array<{ type?: string; text?: string }> } | undefined;
  return result?.content?.filter((part) => part.type === "text").map((part) => part.text ?? "").join("\n")
    || `${event.toolName} 返回了未知错误`;
}

export function gradingFailureOutcome(errors: unknown[], labels?: string[]): { status: "failed" | "waiting_for_reconnect"; error: string } {
  const recoverable = errors.length > 0 && errors.every(isRecoverableGradingFailure);
  const reasons = [...new Set(errors.map((error, index) => `${labels?.[index] ? `${labels[index]}：` : ""}${failureText(error)}`))].join("；");
  return {
    status: recoverable ? "waiting_for_reconnect" : "failed",
    error: recoverable
      ? `自动批改暂时中断：${reasons}。已完成的结果已保留，将在服务恢复后继续`
      : `自动批改未完成：${reasons}。已完成的结果已保留，需要修复上述问题后继续`,
  };
}

/** Track the last model outcome, not transient errors already healed by SDK retry. */
export function nextModelFailure(current: string | null, event: ModelWorkerEvent): string | null {
  if (event.type === "prompt_error") return event.errorMessage || "LLM 连接中断";
  if (event.type !== "message_end" || event.message?.role !== "assistant") return current;
  if (event.message.stopReason === "error" || event.message.stopReason === "aborted") {
    return event.message.errorMessage || "模型请求未完成";
  }
  if (event.message.stopReason === "stop" || event.message.stopReason === "toolUse") return null;
  return current;
}

export function isModelConnectionFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /^(?:Connection error\.?|terminated|LLM 连接中断)$|ECONNRESET|ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(message);
}
