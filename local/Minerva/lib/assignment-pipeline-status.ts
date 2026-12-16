import type { AssignmentWorkbenchRecord, WorkbenchRole, WorkbenchSessionEntry } from "./assignment-workbench-store";
import type { EvaluatorRunRecord } from "./evaluator-run-store";
import type { GradingRunRecord } from "./grading-run-store";
import type { ProcessingState } from "./minerva-processing";
import type { RpcLiveActivity } from "./rpc-manager";
import type { AssignmentDetailResponse } from "./student-assignment-types";

export type PipelineStepStatus = "done" | "active" | "warn" | "pending";

export interface PipelineStepView {
  key: "adapter" | "marker" | "evaluator" | "summarizer";
  name: string;
  status: PipelineStepStatus;
  right?: string;
  broadcast?: string;
}

export interface AssignmentPipelineView {
  warn: boolean;
  title: string;
  metric: string;
  startedAt: string | null;
  progressPct: number;
  indeterminate: boolean;
  scoreRate: number | null;
  steps: [PipelineStepView, PipelineStepView, PipelineStepView, PipelineStepView];
}

export interface PipelineDerivationInput {
  assignmentDetail: AssignmentDetailResponse | null;
  processingState: ProcessingState | null;
  workbench: AssignmentWorkbenchRecord | null;
  runningSessionIds: ReadonlySet<string>;
  sessionActivities?: Readonly<Record<string, RpcLiveActivity>>;
  gradingRun: GradingRunRecord | null;
  evaluatorRun: EvaluatorRunRecord | null;
  adapterQuestionsCount: number | null;
  summaryStatus: string | null;
}

function cleanWorkerStudentName(session: WorkbenchSessionEntry, nameById: ReadonlyMap<string, string>): string {
  if (session.studentId && nameById.has(session.studentId)) {
    return nameById.get(session.studentId)!;
  }
  const stripped = session.label
    .replace(/^(?:批改|更新画像)\s*·\s*/, "")
    .replace(/\s*·\s*重试\s*\d+$/, "")
    .trim();
  return stripped || (session.studentId ? session.studentId.slice(0, 8) : "学生");
}

function formatRunningWorkerNames(
  sessions: readonly WorkbenchSessionEntry[],
  role: "marker" | "evaluator",
  runningSessionIds: ReadonlySet<string>,
  nameById: ReadonlyMap<string, string>,
): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const session of sessions) {
    if (session.role !== role || !runningSessionIds.has(session.sessionId)) continue;
    const dedupeKey = session.studentId || session.sessionId;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const name = cleanWorkerStudentName(session, nameById);
    const retry = session.attempt && session.attempt > 1 ? `（重试 ${session.attempt}）` : "";
    labels.push(`${name}${retry}`);
  }
  return labels;
}

function summarizeStudentGroup(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]}、${names[1]}`;
  return `${names[0]}、${names[1]}等 ${names.length} 人`;
}

function describeActivityAction(role: WorkbenchRole, activity: RpcLiveActivity): string {
  const tool = (activity.toolName ?? "").toLowerCase();
  if (role === "adapter") {
    if (activity.phase === "tool") {
      if (tool.includes("parse")) return "正在解析上传的试卷与答卷文档";
      if (tool.includes("read") || tool.includes("ls") || tool.includes("find")) return "正在读取并核对原始答卷文件";
      if (tool.includes("write") || tool.includes("edit")) return "正在写入结构化题目与作答数据";
      return "正在处理上传材料";
    }
    if (activity.phase === "writing") return "正在整理题干、分值与答卷映射";
    return "正在识别题目结构与学生作答对应关系";
  }
  if (role === "marker") {
    if (activity.phase === "tool") {
      if (tool.includes("write")) return "正在写入批改评分与错因记录";
      if (tool.includes("read")) return "正在调取题目评分标准与学生作答";
      return "正在核验批改数据";
    }
    if (activity.phase === "writing") return "正在整理逐题评分反馈";
    return "正在逐题核对解题步骤与给分依据";
  }
  if (role === "evaluator") {
    if (activity.phase === "tool") {
      if (tool.includes("write")) return "正在写入更新后的学生学情画像";
      if (tool.includes("read")) return "正在调取历史学情与本次批改记录";
      return "正在核验学生画像记录";
    }
    if (activity.phase === "writing") return "正在归纳学生近期学习变化";
    return "正在综合评估薄弱知识点与学习趋势";
  }
  if (activity.phase === "tool") {
    if (tool.includes("write")) return "正在保存班级作业分析与观察报告";
    if (tool.includes("read")) return "正在复核全班各题得分与典型案例";
    return "正在汇总报告数据";
  }
  if (activity.phase === "writing") return "正在撰写班级整体表现与教学观察";
  return "正在归纳班级得分分布与重点错题";
}

function summarizeRoleLiveActivity(
  sessions: readonly WorkbenchSessionEntry[],
  role: WorkbenchRole,
  runningSessionIds: ReadonlySet<string>,
  sessionActivities?: Readonly<Record<string, RpcLiveActivity>>,
): string | undefined {
  if (!sessionActivities) return undefined;
  const active: RpcLiveActivity[] = [];
  for (const session of sessions) {
    if (session.role !== role || !runningSessionIds.has(session.sessionId)) continue;
    const item = sessionActivities[session.sessionId];
    if (item) active.push(item);
  }
  if (active.length === 0) return undefined;
  active.sort((left, right) => right.updatedAt - left.updatedAt);
  const latest = active[0];
  const action = describeActivityAction(role, latest);
  const totalToolCalls = active.reduce((sum, item) => sum + item.toolCalls, 0);
  return totalToolCalls > 0 ? `${action} · 已执行 ${totalToolCalls} 次数据读写与核验` : action;
}

function resolvePipelineStartTime(
  workbench: AssignmentWorkbenchRecord | null,
  gradingRun: GradingRunRecord | null,
  evaluatorRun: EvaluatorRunRecord | null,
  assignmentCreatedAt?: string | null,
): string | null {
  const candidates = [
    workbench?.createdAt,
    ...(workbench?.sessions ?? []).map((s) => s.startedAt),
    gradingRun?.startedAt,
    evaluatorRun?.startedAt,
    assignmentCreatedAt ?? undefined,
  ].filter((value): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)));
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => Date.parse(a) - Date.parse(b));
  return candidates[0];
}

export function deriveAssignmentPipelineView(input: PipelineDerivationInput): AssignmentPipelineView {
  const {
    assignmentDetail,
    processingState,
    workbench,
    runningSessionIds,
    sessionActivities,
    gradingRun,
    evaluatorRun,
    adapterQuestionsCount,
    summaryStatus,
  } = input;

  const assignment = assignmentDetail?.assignment ?? null;
  const detailStudents = assignmentDetail?.students ?? [];
  const submittedDetailStudents = detailStudents.filter((student) => student.submission_status !== "not_started");
  const procStudents = processingState?.students ?? [];

  const nameById = new Map<string, string>();
  for (const student of detailStudents) {
    if (student.name) nameById.set(student.id, student.name);
  }
  for (const student of procStudents) {
    if (student.student_name && !nameById.has(student.student_id)) {
      nameById.set(student.student_id, student.student_name);
    }
  }

  const sessions = workbench?.sessions ?? [];
  const startedAt = resolvePipelineStartTime(workbench, gradingRun, evaluatorRun, assignment?.created_at);
  const totalStudents = Math.max(
    procStudents.length,
    gradingRun?.totalStudents ?? 0,
    evaluatorRun?.totalStudents ?? 0,
    assignment?.submission_count ?? 0,
    submittedDetailStudents.length,
  );
  const questionCount = (assignment?.item_count && assignment.item_count > 0)
    ? assignment.item_count
    : (adapterQuestionsCount && adapterQuestionsCount > 0 ? adapterQuestionsCount : 0);

  const scoreRate = assignment && assignment.average_score != null && assignment.max_score > 0
    ? assignment.average_score / assignment.max_score
    : null;

  const assignmentStatus = processingState?.assignment_status || assignment?.status || "draft";
  const adapterSessions = sessions.filter((s) => s.role === "adapter");
  const latestAdapter = adapterSessions[adapterSessions.length - 1] ?? null;
  const adapterRunning = adapterSessions.some((s) => runningSessionIds.has(s.sessionId));

  const adapterDone = ["ungraded", "grading", "graded", "archived"].includes(assignmentStatus)
    || adapterSessions.some((s) => s.status === "completed")
    || Boolean(gradingRun)
    || Boolean(evaluatorRun)
    || summaryStatus !== null;

  const markerRunningNames = formatRunningWorkerNames(sessions, "marker", runningSessionIds, nameById);
  const fallbackGradingNames = markerRunningNames.length > 0
    ? markerRunningNames
    : procStudents
        .filter((s) => s.status === "grading" && !s.grading_complete)
        .map((s) => s.student_name || nameById.get(s.student_id) || s.student_id.slice(0, 8));

  const procGradedStudents = procStudents.filter((s) => s.grading_complete);
  const detailGradedStudents = submittedDetailStudents.filter((s) => s.submission_status === "graded");
  const rawMarkerDone = Math.max(
    gradingRun?.completedStudents ?? 0,
    procGradedStudents.length,
    detailGradedStudents.length,
  );
  const markerDoneCount = totalStudents > 0 ? Math.min(totalStudents, rawMarkerDone) : rawMarkerDone;

  const markerDone = assignmentStatus === "graded"
    || gradingRun?.status === "completed"
    || (procStudents.length > 0 && procStudents.every((s) => s.grading_complete))
    || Boolean(evaluatorRun)
    || summaryStatus !== null;

  const evalRunningNames = formatRunningWorkerNames(sessions, "evaluator", runningSessionIds, nameById);
  const procEvaluatedStudents = procStudents.filter((s) => s.evaluation_complete);
  const rawEvalDone = Math.max(
    evaluatorRun?.completedStudents ?? 0,
    procEvaluatedStudents.length,
  );
  const evalDoneCount = totalStudents > 0 ? Math.min(totalStudents, rawEvalDone) : rawEvalDone;

  const evaluatorDone = evaluatorRun?.status === "completed"
    || (procStudents.length > 0 && procStudents.every((s) => s.evaluation_complete))
    || summaryStatus !== null;

  const adapterRightSummary = questionCount > 0 && totalStudents > 0
    ? `${questionCount} 题 · ${totalStudents} 份`
    : totalStudents > 0
      ? `${totalStudents} 份答卷`
      : "已完成";

  // ── Case 1: Stage 1 (Adapter) is active or failed ────────────────────────
  if (!adapterDone) {
    const failed = !adapterRunning && latestAdapter?.status === "failed";
    const questionsReady = adapterQuestionsCount !== null;
    const liveActivity = failed ? undefined : summarizeRoleLiveActivity(sessions, "adapter", runningSessionIds, sessionActivities);
    const fallbackBroadcast = questionsReady
      ? (questionCount > 0
        ? `已解析 ${questionCount} 道题，正在对齐 ${totalStudents || ""} 份学生答卷并提取作答内容`.replace(/\s+/g, " ")
        : "题目解析已完成，正在对齐学生答卷并提取作答内容")
      : (totalStudents > 0
        ? `正在识别题目结构与分值（已导入 ${totalStudents} 份答卷）`
        : "正在识别题目结构、分值与评分标准");

    return {
      warn: failed,
      title: failed ? "题目与答卷结构化中断" : "正在结构化题目与答卷",
      metric: totalStudents > 0 ? `${totalStudents} 份答卷` : "预处理中",
      startedAt,
      progressPct: questionsReady ? 62 : 24,
      indeterminate: !failed && !questionsReady,
      scoreRate,
      steps: [
        failed
          ? {
              key: "adapter",
              name: "题目与答卷结构化",
              status: "warn",
              right: "处理中断",
              broadcast: latestAdapter?.error || "题目与答卷结构化未能完成，请重新导入或检查原始文件。",
            }
          : {
              key: "adapter",
              name: "题目与答卷结构化",
              status: "active",
              right: questionsReady ? "第 2 / 2 步" : "第 1 / 2 步",
              broadcast: liveActivity || fallbackBroadcast,
            },
        { key: "marker", name: "逐生自动批改", status: "pending" },
        { key: "evaluator", name: "学生画像评估", status: "pending" },
        { key: "summarizer", name: "生成班级作业报告", status: "pending" },
      ],
    };
  }

  // ── Case 2: Stage 2 (Marker) is active or paused/failed ──────────────────
  if (!markerDone) {
    const markerPaused = fallbackGradingNames.length === 0
      && (gradingRun?.status === "waiting_for_reconnect" || gradingRun?.status === "failed");
    const isReconnect = gradingRun?.status === "waiting_for_reconnect";
    const liveActivity = markerPaused ? undefined : summarizeRoleLiveActivity(sessions, "marker", runningSessionIds, sessionActivities);
    const studentGroup = summarizeStudentGroup(fallbackGradingNames);

    const activeBroadcast = studentGroup && liveActivity
      ? `${studentGroup} · ${liveActivity}`
      : liveActivity
        ? liveActivity
        : studentGroup
          ? `正在批改 ${studentGroup} 的答卷`
          : markerDoneCount > 0
            ? "正在调度下一批学生答卷…"
            : "正在启动并行批改…";

    const pct = totalStudents > 0
      ? Math.max(8, Math.round((markerDoneCount / totalStudents) * 100))
      : 16;

    return {
      warn: markerPaused,
      title: markerPaused
        ? (isReconnect ? "批改暂时中断，等待重连续跑" : "自动批改中断")
        : "正在逐生批改答卷",
      metric: totalStudents > 0
        ? (markerPaused ? `已保留 ${markerDoneCount} / ${totalStudents}` : `${markerDoneCount} / ${totalStudents}`)
        : "批改中",
      startedAt,
      progressPct: pct,
      indeterminate: !markerPaused && markerDoneCount === 0,
      scoreRate,
      steps: [
        { key: "adapter", name: "题目与答卷结构化", status: "done", right: adapterRightSummary },
        markerPaused
          ? {
              key: "marker",
              name: "逐生自动批改",
              status: "warn",
              right: totalStudents > 0 ? `${isReconnect ? "暂停" : "中断"} · ${markerDoneCount} / ${totalStudents} 人` : (isReconnect ? "等待重连" : "处理中断"),
              broadcast: gradingRun?.error || "自动批改暂时中断，已完成的学生成绩已安全保存，重连后将自动继续。",
            }
          : {
              key: "marker",
              name: "逐生自动批改",
              status: "active",
              right: totalStudents > 0 ? `${markerDoneCount} / ${totalStudents} 人` : "批改中",
              broadcast: activeBroadcast,
            },
        { key: "evaluator", name: "学生画像评估", status: "pending" },
        { key: "summarizer", name: "生成班级作业报告", status: "pending" },
      ],
    };
  }

  // ── Case 3: Stage 3 (Evaluator) is active or paused/failed ───────────────
  if (!evaluatorDone) {
    const evalPaused = evalRunningNames.length === 0
      && (evaluatorRun?.status === "waiting_for_reconnect" || evaluatorRun?.status === "failed");
    const isReconnect = evaluatorRun?.status === "waiting_for_reconnect";
    const liveActivity = evalPaused ? undefined : summarizeRoleLiveActivity(sessions, "evaluator", runningSessionIds, sessionActivities);
    const studentGroup = summarizeStudentGroup(evalRunningNames);

    const activeBroadcast = studentGroup && liveActivity
      ? `${studentGroup} · ${liveActivity}`
      : liveActivity
        ? liveActivity
        : studentGroup
          ? `正在更新 ${studentGroup} 的学情画像`
          : evalDoneCount > 0
            ? "正在调度下一位学生画像评估…"
            : "批改已完成，正在启动学生画像评估…";

    const pct = totalStudents > 0
      ? Math.max(8, Math.round((evalDoneCount / totalStudents) * 100))
      : 20;

    return {
      warn: evalPaused,
      title: evalPaused
        ? (isReconnect ? "画像评估暂时中断，等待重连续跑" : "学生画像评估中断")
        : "正在更新学生学情画像",
      metric: totalStudents > 0
        ? (evalPaused ? `已保留 ${evalDoneCount} / ${totalStudents}` : `${evalDoneCount} / ${totalStudents}`)
        : "评估中",
      startedAt,
      progressPct: pct,
      indeterminate: !evalPaused && evalDoneCount === 0,
      scoreRate,
      steps: [
        { key: "adapter", name: "题目与答卷结构化", status: "done", right: adapterRightSummary },
        {
          key: "marker",
          name: "逐生自动批改",
          status: "done",
          right: totalStudents > 0 ? `${totalStudents} / ${totalStudents} 人` : "已完成",
        },
        evalPaused
          ? {
              key: "evaluator",
              name: "学生画像评估",
              status: "warn",
              right: totalStudents > 0 ? `${isReconnect ? "暂停" : "中断"} · ${evalDoneCount} / ${totalStudents} 人` : (isReconnect ? "等待重连" : "处理中断"),
              broadcast: evaluatorRun?.error || "学生画像自动更新暂时中断，已完成结果已保留，重连后将自动继续。",
            }
          : {
              key: "evaluator",
              name: "学生画像评估",
              status: "active",
              right: totalStudents > 0 ? `${evalDoneCount} / ${totalStudents} 人` : "评估中",
              broadcast: activeBroadcast,
            },
        { key: "summarizer", name: "生成班级作业报告", status: "pending" },
      ],
    };
  }

  // ── Case 4: Stage 4 (Summarizer) is preparing or writing report ──────────
  const summarizerSessions = sessions.filter((s) => s.role === "summarizer");
  const latestSummarizer = summarizerSessions[summarizerSessions.length - 1] ?? null;
  const summarizerRunning = summarizerSessions.some((s) => runningSessionIds.has(s.sessionId));
  const isRetrying = summarizerRunning && summarizerSessions.length > 1;
  const summarizerFailed = !summarizerRunning && summaryStatus === null && latestSummarizer?.status === "failed" && summarizerSessions.length >= 2;
  const liveActivity = summarizerFailed ? undefined : summarizeRoleLiveActivity(sessions, "summarizer", runningSessionIds, sessionActivities);

  return {
    warn: summarizerFailed,
    title: summarizerFailed ? "班级作业报告生成失败" : "正在撰写班级作业报告",
    metric: summarizerFailed ? "生成中断" : "最后一步",
    startedAt,
    progressPct: summaryStatus === "running" ? 84 : 68,
    indeterminate: !summarizerFailed,
    scoreRate,
    steps: [
      { key: "adapter", name: "题目与答卷结构化", status: "done", right: adapterRightSummary },
      {
        key: "marker",
        name: "逐生自动批改",
        status: "done",
        right: totalStudents > 0 ? `${totalStudents} / ${totalStudents} 人` : "已完成",
      },
      {
        key: "evaluator",
        name: "学生画像评估",
        status: "done",
        right: totalStudents > 0 ? `${totalStudents} / ${totalStudents} 人` : "已完成",
      },
      summarizerFailed
        ? {
            key: "summarizer",
            name: "生成班级作业报告",
            status: "warn",
            right: "生成失败",
            broadcast: latestSummarizer?.error || "报告撰写未能完成。",
          }
        : {
            key: "summarizer",
            name: "生成班级作业报告",
            status: "active",
            right: isRetrying ? "自动重试中" : (summaryStatus === "running" ? "撰写观察中" : "汇总统计中"),
            broadcast: liveActivity || (summaryStatus === "running"
              ? "各题统计已就绪，正在撰写班级整体表现与重点观察…"
              : "全部学生批改与画像均已完成，正在汇总班级统计数据…"),
          },
    ],
  };
}
