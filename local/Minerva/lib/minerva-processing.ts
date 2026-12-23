import { dataResponseErrorCode, minervaToolError } from "./minerva-worker-errors";

const DEFAULT_DATA_API = "http://127.0.0.1:8000";

function dataApiUrl() {
  return (process.env.MINERVA_DATA_API_URL || DEFAULT_DATA_API).replace(/\/$/, "");
}

export type ProcessingStatus = "submitted" | "grading" | "graded";

export type ProcessingStudent = {
  student_id: string;
  student_name?: string;
  submission_id: string;
  status: ProcessingStatus;
  grading_complete: boolean;
  evaluation_complete: boolean;
};

export type ProcessingState = {
  assignment_id: string;
  assignment_status: string;
  students: ProcessingStudent[];
};

export async function readProcessingState(assignmentId: string, studentId?: string, signal?: AbortSignal): Promise<ProcessingState> {
  const query = studentId ? `?${new URLSearchParams({ student_id: studentId })}` : "";
  const response = await fetch(`${dataApiUrl()}/api/assignments/${encodeURIComponent(assignmentId)}/processing${query}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal,
  });
  const payload = await response.json().catch(() => {
    throw minervaToolError(response.ok ? "INVALID_DATA" : dataResponseErrorCode(response.status), "批改进度返回了无效响应");
  }) as ProcessingState & { detail?: string };
  if (!response.ok) throw minervaToolError(dataResponseErrorCode(response.status), payload.detail || `读取批改进度失败 HTTP ${response.status}`);
  if (!Array.isArray(payload.students)) throw minervaToolError("INVALID_DATA", "批改进度缺少 students 列表");
  return payload;
}

export async function setStudentProcessing(options: {
  assignmentId: string;
  studentId: string;
  submissionId: string;
  status: ProcessingStatus;
}): Promise<void> {
  const response = await fetch(`${dataApiUrl()}/api/minerva/write`, {
    method: "POST",
    cache: "no-store",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      kind: "processing",
      assignment_id: options.assignmentId,
      student_id: options.studentId,
      submission_id: options.submissionId,
      status: options.status,
    }),
  });
  const payload = await response.json().catch(() => {
    throw minervaToolError(response.ok ? "INVALID_DATA" : dataResponseErrorCode(response.status), "更新批改进度返回了无效响应");
  }) as { detail?: string };
  if (!response.ok) throw minervaToolError(dataResponseErrorCode(response.status), payload.detail || `更新批改进度失败 HTTP ${response.status}`);
}

export async function resetStuckGradingStudents(assignmentId: string): Promise<void> {
  const state = await readProcessingState(assignmentId);
  for (const student of state.students) {
    if (student.status === "grading" && !student.grading_complete) {
      await setStudentProcessing({
        assignmentId,
        studentId: student.student_id,
        submissionId: student.submission_id,
        status: "submitted",
      });
    }
  }
}
