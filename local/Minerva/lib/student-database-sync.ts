import { normalizeStudentProfile, summarizeStudentProfile, type StudentObservationSummary } from "./student-profile-summary";
import type { AssignmentImportedStudent, StudentRecord } from "./student-types";

const DEFAULT_DATA_API = "http://127.0.0.1:8000";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function dataApiUrl() {
  return (process.env.MINERVA_DATA_API_URL || DEFAULT_DATA_API).replace(/\/$/, "");
}

export async function readAssignmentImportedStudents(): Promise<AssignmentImportedStudent[]> {
  try {
    const response = await fetch(
      dataApiUrl() + "/api/students/assignment-imported",
      { cache: "no-store", signal: AbortSignal.timeout(2_000) },
    );
    return response.ok ? await response.json() as AssignmentImportedStudent[] : [];
  } catch {
    return [];
  }
}

export async function readStudentObservationSummaries(
  studentIds: string[],
): Promise<Record<string, StudentObservationSummary>> {
  const validIds = [...new Set(studentIds.filter((id) => UUID_PATTERN.test(id)))];
  if (validIds.length === 0) return {};

  const summaries: Record<string, StudentObservationSummary> = {};
  const recordToSummary = (rawRecord: unknown): { studentId?: string; summary: StudentObservationSummary } | null => {
    if (!rawRecord || typeof rawRecord !== "object") return null;
    const record = rawRecord as { student_id?: unknown; description?: unknown };
    const profile = normalizeStudentProfile(record.description);
    return {
      studentId: typeof record.student_id === "string" ? record.student_id : undefined,
      summary: summarizeStudentProfile(profile),
    };
  };

  try {
    const bulkResponse = await fetch(`${dataApiUrl()}/api/minerva/read?resource=student_description`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(2_000),
    });
    if (bulkResponse.ok) {
      const body = await bulkResponse.json().catch(() => null) as { records?: unknown[] } | null;
      if (Array.isArray(body?.records)) {
        for (const item of body.records) {
          const parsed = recordToSummary(item);
          if (parsed?.studentId) summaries[parsed.studentId] = parsed.summary;
        }
        return summaries;
      }
    }
  } catch {
    return {};
  }

  const targets = validIds.slice(0, 60);
  const concurrency = 6;
  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const id = targets[cursor];
      cursor += 1;
      try {
        const res = await fetch(
          `${dataApiUrl()}/api/minerva/read?resource=student_description&student_id=${encodeURIComponent(id)}`,
          { cache: "no-store", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(1_500) },
        );
        if (!res.ok) continue;
        const body = await res.json().catch(() => null) as { records?: unknown[] } | null;
        const parsed = recordToSummary(body?.records?.[0]);
        if (parsed) summaries[id] = parsed.summary;
      } catch {
        // Ignore per-student timeouts so directory loading stays responsive.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()));
  return summaries;
}

export async function syncStudentsToDatabase(students: StudentRecord[]): Promise<void> {
  if (students.length === 0) return;
  const response = await fetch(`${dataApiUrl()}/api/students/sync`, {
    method: "PUT",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(students),
    signal: AbortSignal.timeout(12_000),
    cache: "no-store",
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({ detail: `HTTP ${response.status}` })) as { detail?: string; error?: string };
    throw new Error(payload.detail || payload.error || "学习数据库写入失败");
  }
}
