"use client";

import { Check as LucideCheck } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AssignmentPipelineView } from "@/lib/assignment-pipeline-status";
import { MarkdownBody } from "./MarkdownBody";
import { SessionTopBarTitle, sessionTopBarRowStyle } from "./SessionTopBarTitle";
import { UiIcon } from "./UiIcon";

type Highlight = { text: string; type?: string; student_id?: string };
type Row = { student_id: string; student_name: string; score: number; max_score: number; score_rate: number | null; cells: { question_id: string; score: number; answer_status: string }[] };
type Question = { question_id: string; position: number; max_score: number; mean_score_rate: number | null; full_score_count: number; below_half_count: number; blank_count: number; unknown_answer_status_count: number };
type Narrative = {
  assignment_overview?: Highlight;
  overall: Highlight;
  well_completed_questions?: Highlight[];
  problem_questions?: Highlight[];
  question_highlights?: Highlight[];
  student_highlights: Highlight[];
};
type Report = { id: string; status: string; last_error?: string; statistics: { scope: string; students: Row[]; questions: Question[] }; narrative?: Narrative };
const percent = (value: number | null) => value === null ? "—" : `${(value * 100).toFixed(1)}%`;

function rateCellClass(value: number | null): string | undefined {
  if (value === null) return undefined;
  if (value >= 0.999) return "assignment-cell-good";
  if (value < 0.6) return "assignment-cell-warn";
  return undefined;
}

function countCellClass(value: number, warnPositive = false): string | undefined {
  if (value === 0) return "assignment-cell-zero";
  if (warnPositive && value > 0) return "assignment-cell-warn";
  return undefined;
}

function indentMarkdown(text: string): string {
  return text.replaceAll("\n", "\n  ");
}

function reportMarkdown(report: Report, names: Map<string, string>): string {
  if (!report.narrative) return "";
  const sections: string[] = [];
  if (report.narrative.assignment_overview) sections.push("### 作业内容", report.narrative.assignment_overview.text);
  sections.push("### 整体完成情况", report.narrative.overall.text);
  if ((report.narrative.well_completed_questions?.length ?? 0) > 0) {
    sections.push(
      "### 完成较好的题目",
      report.narrative.well_completed_questions!.map((item) => `- ${indentMarkdown(item.text)}`).join("\n"),
    );
  }
  const problemQuestions = report.narrative.problem_questions ?? report.narrative.question_highlights ?? [];
  if (problemQuestions.length > 0) sections.push(
    "### 需要重点关注的题目",
    problemQuestions.map((item) => `- ${indentMarkdown(item.text)}`).join("\n"),
  );
  if (report.narrative.student_highlights.length > 0) {
    sections.push(
      "### 值得关注的学生",
      report.narrative.student_highlights.map((item) => (
        `- **${names.get(item.student_id ?? "") || "学生"}**：${indentMarkdown(item.text)}`
      )).join("\n"),
    );
  }
  return sections.join("\n\n");
}

function formatReportTitle(title?: string): string {
  const trimmed = title?.trim() ?? "";
  if (!trimmed) return "作业报告";
  if (trimmed.endsWith("作业报告")) return trimmed;
  if (trimmed.endsWith("作业")) return `${trimmed}报告`;
  return `${trimmed}作业报告`;
}

export function AssignmentPipelineStatus({ pipeline }: { pipeline: AssignmentPipelineView }) {
  return (
    <div className="assignment-pipeline" role="status" aria-live="polite">
      <div className={`assignment-pipeline-thread${pipeline.warn ? " is-warn" : ""}`}>
        {pipeline.steps.map((step) => {
          if (step.status === "done") {
            return (
              <div key={step.key} className="assignment-pipeline-step is-done">
                <span className="assignment-pipeline-node is-done" aria-hidden="true">
                  <UiIcon icon={LucideCheck} size={11} strokeWidth={2.3} />
                </span>
                <div className="assignment-pipeline-step-row">
                  <span className="assignment-pipeline-step-name">{step.name}</span>
                  <span className="assignment-pipeline-step-right">{step.right || "已完成"}</span>
                </div>
              </div>
            );
          }

          if (step.status === "active" || step.status === "warn") {
            const isWarn = step.status === "warn";
            return (
              <div key={step.key} className={`assignment-pipeline-step is-current${isWarn ? " is-warn" : ""}`}>
                <span className={`assignment-pipeline-node ${isWarn ? "is-current" : "is-working"}`} aria-hidden="true">
                  <i />
                </span>
                <div className="assignment-pipeline-step-row">
                  <span className="assignment-pipeline-step-name">{step.name}</span>
                  {step.right ? <span className="assignment-pipeline-step-right">{step.right}</span> : null}
                </div>
                {step.broadcast ? (
                  <p key={step.broadcast} className="assignment-pipeline-broadcast">
                    {step.broadcast}
                  </p>
                ) : null}
                <div
                  className={`assignment-pipeline-bar${isWarn ? " is-warn" : pipeline.indeterminate ? " is-indeterminate" : " is-running"}`}
                  aria-hidden="true"
                >
                  <i style={pipeline.indeterminate && !isWarn ? undefined : { width: `${pipeline.progressPct}%` }} />
                </div>
              </div>
            );
          }

          return (
            <div key={step.key} className="assignment-pipeline-step is-pending">
              <span className="assignment-pipeline-node is-pending" aria-hidden="true">
                <i />
              </span>
              <div className="assignment-pipeline-step-row">
                <span className="assignment-pipeline-step-name">{step.name}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const VIEW_CROSSFADE_MS = 240;

export function AssignmentSummary({
  assignmentId,
  title,
  completionRate,
  fallbackScoreRate = null,
  refreshKey = 0,
  headerAction,
  sessionView,
  sessionTitle,
}: {
  assignmentId: string;
  title?: string;
  completionRate?: number | null;
  fallbackScoreRate?: number | null;
  refreshKey?: number;
  headerAction?: ReactNode;
  sessionView?: ReactNode;
  sessionTitle?: string | null;
}) {
  const [report, setReport] = useState<Report | null>(null);
  const [pipeline, setPipeline] = useState<AssignmentPipelineView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const showingSession = Boolean(sessionView);
  const lastSessionRef = useRef<{ assignmentId: string; title: string | null; view: ReactNode } | null>(null);
  if (showingSession && sessionView) {
    lastSessionRef.current = { assignmentId, title: sessionTitle ?? null, view: sessionView };
  }
  const prevStateRef = useRef<{ assignmentId: string; showingSession: boolean }>({
    assignmentId,
    showingSession,
  });
  const [transitionMode, setTransitionMode] = useState<"idle" | "to-session" | "to-report">("idle");
  const [exitingSession, setExitingSession] = useState<{ title: string | null; view: ReactNode } | null>(null);

  useEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = { assignmentId, showingSession };
    if (prev.assignmentId !== assignmentId) {
      setTransitionMode("idle");
      setExitingSession(null);
      return;
    }
    if (prev.showingSession === showingSession) return;
    const reduced = typeof window !== "undefined"
      && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setTransitionMode("idle");
      setExitingSession(null);
      return;
    }
    if (showingSession) {
      setExitingSession(null);
      setTransitionMode("to-session");
    } else {
      const saved = lastSessionRef.current;
      setExitingSession(saved && saved.assignmentId === assignmentId ? { title: saved.title, view: saved.view } : null);
      setTransitionMode("to-report");
    }
    const timer = window.setTimeout(() => {
      setExitingSession(null);
      setTransitionMode("idle");
    }, VIEW_CROSSFADE_MS);
    return () => window.clearTimeout(timer);
  }, [assignmentId, showingSession]);

  useEffect(() => {
    setLoaded(false);
    setReport(null);
    setPipeline(null);
    setError("");
  }, [assignmentId]);

  useEffect(() => {
    if (showingSession) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const response = await fetch(`/api/assignment-summary?assignment_id=${encodeURIComponent(assignmentId)}`, { cache: "no-store" });
        const body = await response.json() as { report?: Report | null; pipeline?: AssignmentPipelineView | null; error?: string };
        if (!response.ok) throw new Error(body.error || "报告读取失败");
        if (!cancelled) {
          setReport(body.report ?? null);
          setPipeline(body.pipeline ?? null);
          setLoaded(true);
          setError("");
        }
        if (!cancelled && !["completed", "failed"].includes(body.report?.status ?? "")) {
          timer = setTimeout(load, 1800);
        }
      } catch (reason) {
        if (!cancelled) {
          setLoaded(true);
          setError(reason instanceof Error ? reason.message : "读取失败");
          timer = setTimeout(load, 8000);
        }
      }
    };
    void load();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [assignmentId, refreshKey, showingSession]);

  const names = new Map(report?.statistics.students.map((row) => [row.student_id, row.student_name]));
  const markdown = report ? reportMarkdown(report, names) : "";
  const scoredStudents = report?.statistics.students.filter((row) => row.score_rate !== null) ?? [];
  const classAverage = scoredStudents.length > 0
    ? scoredStudents.reduce((total, row) => total + (row.score_rate ?? 0), 0) / scoredStudents.length
    : null;
  const effectiveScoreRate = classAverage ?? pipeline?.scoreRate ?? fallbackScoreRate;
  const reportTitle = formatReportTitle(title);
  const reportReady = Boolean(report && (report.status === "completed" || report.status === "failed"));

  const renderReportContent = () => (
    <>
      <header className="assignment-report-heading">
        <h2>{reportTitle}</h2>
        <div className="assignment-report-heading-actions">
          <dl className="assignment-report-facts">
            <div>
              <dt>提交率</dt>
              <dd>{completionRate == null ? "—" : `${completionRate}%`}</dd>
            </div>
            <div>
              <dt>得分率</dt>
              <dd className="is-accent">{percent(effectiveScoreRate)}</dd>
            </div>
          </dl>
          {headerAction}
        </div>
      </header>
      {error ? (
        <p role="alert">{error}</p>
      ) : !reportReady ? (
        pipeline ? (
          <AssignmentPipelineStatus pipeline={pipeline} />
        ) : loaded ? (
          <p>等待批改与学生评估完成后自动生成。</p>
        ) : (
          <div className="assignment-pipeline-placeholder" aria-hidden="true" />
        )
      ) : report ? (
        <>
          {report.status === "failed" ? (
            <p className="assignment-report-notice is-error" role="alert">
              文字总结生成失败：{report.last_error}。统计表仍可查看。
            </p>
          ) : null}
          <section className="assignment-report-data" aria-labelledby="assignment-question-statistics">
            <header className="assignment-report-section-heading">
              <div><h3 id="assignment-question-statistics">各题完成情况</h3></div>
              <span>按题目比较班级整体表现</span>
            </header>
            <div className="assignment-report-table-wrap">
              <table className="assignment-report-table assignment-question-statistics">
                <thead>
                  <tr>
                    {["题目", "满分", "平均得分率", "满分人数", "低于一半", "未作答", "作答状态未标注"].map((label) => (
                      <th key={label}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.statistics.questions.map((q) => (
                    <tr key={q.question_id}>
                      <td>第{q.position}题</td>
                      <td>{q.max_score}</td>
                      <td className={rateCellClass(q.mean_score_rate)}>{percent(q.mean_score_rate)}</td>
                      <td className={countCellClass(q.full_score_count)}>{q.full_score_count}</td>
                      <td className={countCellClass(q.below_half_count, true)}>{q.below_half_count}</td>
                      <td className={countCellClass(q.blank_count)}>{q.blank_count}</td>
                      <td className={countCellClass(q.unknown_answer_status_count)}>{q.unknown_answer_status_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="assignment-report-data" aria-labelledby="assignment-student-scores">
            <header className="assignment-report-section-heading">
              <div><h3 id="assignment-student-scores">全体学生成绩</h3></div>
              <span>{report.statistics.students.length} 名学生</span>
            </header>
            <div className="assignment-report-table-wrap">
              <table className="assignment-report-table assignment-student-scores">
                <thead>
                  <tr>
                    <th>学生</th>
                    {report.statistics.questions.map((q) => (
                      <th key={q.question_id}>第{q.position}题<span className="assignment-th-denom"> / {q.max_score}</span></th>
                    ))}
                    <th>总分</th>
                    <th>得分率</th>
                  </tr>
                </thead>
                <tbody>
                  {report.statistics.students.map((row) => (
                    <tr key={row.student_id}>
                      <td>{row.student_name}</td>
                      {row.cells.map((cell) => (
                        <td
                          key={cell.question_id}
                          className={cell.answer_status !== "未作答" && cell.score === 0 ? "assignment-cell-zero" : undefined}
                        >
                          {cell.answer_status === "未作答" ? "未作答 · " : ""}{cell.score}
                        </td>
                      ))}
                      <td>{row.score}/{row.max_score}</td>
                      <td className={rateCellClass(row.score_rate)}>{percent(row.score_rate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {markdown && (
            <article className="assignment-report-markdown" aria-label="作业文字报告">
              <header className="assignment-report-section-heading assignment-report-prose-heading">
                <div><h2>分析与观察</h2></div>
                <span>由本次作业数据生成</span>
              </header>
              <MarkdownBody>{markdown}</MarkdownBody>
            </article>
          )}
        </>
      ) : null}
    </>
  );

  const renderSessionContent = (titleText: string | null, viewNode: ReactNode) => (
    <>
      <header className="minerva-topbar-row assignment-session-topbar" style={sessionTopBarRowStyle}>
        <SessionTopBarTitle title={titleText ?? "批改会话"} />
        <div className="assignment-session-topbar-actions">
          {headerAction}
        </div>
      </header>
      <div className="assignment-session-panel">{viewNode}</div>
    </>
  );

  return (
    <section
      className={`assignment-summary assignment-summary-stage${showingSession ? " is-session-mode" : ""}`}
      aria-label={showingSession ? "批改会话" : "作业报告"}
    >
      {showingSession && transitionMode === "to-session" && (
        <div className="assignment-view-layer is-report is-exiting" aria-hidden="true">
          {renderReportContent()}
        </div>
      )}
      {!showingSession && transitionMode === "to-report" && exitingSession && (
        <div className="assignment-view-layer is-session is-exiting" aria-hidden="true">
          {renderSessionContent(exitingSession.title, exitingSession.view)}
        </div>
      )}
      {showingSession ? (
        <div
          key="session-view"
          className={`assignment-view-layer is-session${transitionMode === "to-session" ? " is-entering" : ""}`}
        >
          {renderSessionContent(sessionTitle ?? null, sessionView)}
        </div>
      ) : (
        <div
          key="report-view"
          className={`assignment-view-layer is-report${transitionMode === "to-report" ? " is-entering" : ""}`}
        >
          {renderReportContent()}
        </div>
      )}
    </section>
  );
}
