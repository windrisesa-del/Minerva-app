"use client";

import {
  ChevronLeft as LucideChevronLeft,
  GraduationCap as LucideGraduationCap,
  PencilLine as LucidePencilLine,
  RefreshCw as LucideRefreshCw,
  RotateCcwClock as LucideRotateCcwClock,
  Search as LucideSearch,
  Star as LucideStar,
  Upload as LucideUpload,
  UserRoundPlus as LucideUserRoundPlus,
  UsersRound as LucideUsersRound,
  X as LucideX,
} from "lucide-react";
import { UiIcon } from "./UiIcon";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  STUDENT_FIELD_LABELS,
  type StudentInput,
  type StudentObservationStatus,
  type StudentObservationSummary,
  type StudentRecord,
  type StudentStoreSnapshot,
} from "@/lib/student-types";
import {
  PROBLEM_FIELDS,
  TRAJECTORY_FIELDS,
  emptyStudentProfile,
  normalizeStudentProfile,
  summarizeStudentProfile,
  type StudentProfile,
} from "@/lib/student-profile-summary";
import { StudentKnowledgeGraph } from "@/components/StudentKnowledgeGraph";
import { MarkdownBody } from "@/components/MarkdownBody";

type AddMode = "manual" | "import";
type StatusFilter = "all" | "attention" | "progress" | "steady";

const STATUS_LABELS: Record<StudentObservationStatus, string> = {
  attention: "需关注",
  progress: "近期进步",
  steady: "稳步推进",
  unobserved: "待建档",
};

function markdownObservationSection(
  title: string,
  values: object,
  fields: readonly { key: string; label: string }[],
  teacherEdited: boolean,
) {
  const body = fields.flatMap((field) => {
    const rawItems = (values as Record<string, unknown>)[field.key];
    const items = Array.isArray(rawItems) ? rawItems.map((item) => String(item).trim()).filter(Boolean) : [];
    if (items.length === 0) return [];
    return [`#### ${field.label}`, items.map((item) => `- ${item.replaceAll("\n", "\n  ")}`).join("\n")];
  });
  return [`### ${title}${teacherEdited ? " · 教师调整" : ""}`, ...(body.length ? body : ["_暂无观察。_"])].join("\n\n");
}

function studentObservationMarkdown(profile: StudentProfile, teacherFields: string[]) {
  return [
    markdownObservationSection(
      "Problem-Solving & Learning Profile · 问题解决与学习特征",
      profile.problem_solving_and_learning_profile,
      PROBLEM_FIELDS,
      teacherFields.includes("problem_solving_and_learning_profile"),
    ),
    markdownObservationSection(
      "Learning Trajectory · 学习变化",
      profile.learning_trajectory,
      TRAJECTORY_FIELDS,
      teacherFields.includes("learning_trajectory"),
    ),
  ].join("\n\n---\n\n");
}

const emptyForm: StudentInput = {
  name: "",
  studentNumber: "",
  className: "",
  groupName: "",
  guardianName: "",
  guardianPhone: "",
  email: "",
  notes: "",
  portrait: "",
};

function formatDate(value: string, withTime = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(date);
}

function studentInitial(name: string) {
  return name.trim().slice(0, 1).toUpperCase() || "学";
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field.trim());
      field = "";
    } else if (char === "\n") {
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function csvToStudents(text: string): StudentInput[] {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  if (rows.length < 2) throw new Error("CSV 至少需要表头和一行学生数据");
  const aliases: Record<string, keyof StudentInput> = {
    姓名: "name", name: "name",
    学号: "studentNumber", studentnumber: "studentNumber", studentid: "studentNumber",
    班级: "className", classname: "className", class: "className",
    分组: "groupName", groupname: "groupName", group: "groupName",
    监护人: "guardianName", guardian: "guardianName", guardianname: "guardianName",
    联系电话: "guardianPhone", 手机: "guardianPhone", phone: "guardianPhone", guardianphone: "guardianPhone",
    邮箱: "email", email: "email",
    备注: "notes", notes: "notes",
  };
  const fields = rows[0].map((header) => aliases[header.trim().toLowerCase()] ?? null);
  if (!fields.includes("name")) throw new Error("CSV 表头必须包含“姓名”列");
  return rows.slice(1).map((values) => {
    const student: StudentInput = { name: "" };
    fields.forEach((field, index) => {
      if (field) student[field] = values[index] ?? "";
    });
    return student;
  }).filter((student) => student.name?.trim());
}

async function resizePortrait(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("请选择图片文件");
  if (file.size > 8 * 1024 * 1024) throw new Error("原始头像不能超过 8MB");
  const source = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("读取头像失败"));
    reader.readAsDataURL(file);
  });
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error("无法解析头像"));
    element.src = source;
  });
  const size = 720;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法处理头像");
  const scale = Math.max(size / image.naturalWidth, size / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
  return canvas.toDataURL("image/jpeg", 0.84);
}

function Portrait({ student, large = false }: { student: Pick<StudentRecord, "name" | "portrait">; large?: boolean }) {
  return (
    <div className={`student-portrait${large ? " is-large" : ""}`} aria-label={`${student.name}的头像`}>
      {student.portrait ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={student.portrait} alt="" />
      ) : (
        <span>{studentInitial(student.name)}</span>
      )}
    </div>
  );
}

function TrayAvatar({ student }: { student: Pick<StudentRecord, "name" | "portrait"> }) {
  return (
    <div className="student-tray-avatar" aria-label={`${student.name}的头像`}>
      {student.portrait ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={student.portrait} alt="" />
      ) : (
        <span>{studentInitial(student.name)}</span>
      )}
    </div>
  );
}

function Icon({
  name,
  size = 16,
}: {
  name: "students" | "history" | "plus" | "search" | "back" | "edit" | "upload" | "close" | "refresh" | "class" | "star";
  size?: number;
}) {
  const icons = {
    students: LucideUsersRound,
    history: LucideRotateCcwClock,
    plus: LucideUserRoundPlus,
    search: LucideSearch,
    back: LucideChevronLeft,
    edit: LucidePencilLine,
    upload: LucideUpload,
    close: LucideX,
    refresh: LucideRefreshCw,
    class: LucideGraduationCap,
    star: LucideStar,
  };
  return <UiIcon icon={icons[name]} size={size} />;
}

function StudentForm({
  value,
  onChange,
  portraitBusy,
  onPortrait,
}: {
  value: StudentInput;
  onChange: (value: StudentInput) => void;
  portraitBusy: boolean;
  onPortrait: (file: File) => void;
}) {
  const set = (field: keyof StudentInput, next: string) => onChange({ ...value, [field]: next });
  return (
    <div className="student-form-grid">
      <div className="student-photo-field">
        <div className="student-photo-preview">
          {value.portrait ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={value.portrait} alt="头像预览" />
          ) : <span>{studentInitial(value.name ?? "")}</span>}
        </div>
        <label className="student-photo-upload">
          <Icon name="upload" size={15} />
          {portraitBusy ? "处理中…" : "选择头像"}
          <input
            type="file"
            accept="image/*"
            disabled={portraitBusy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onPortrait(file);
              event.currentTarget.value = "";
            }}
          />
        </label>
        <p>头像仅保存在本机。</p>
      </div>
      <div className="student-fields">
        <label><span>姓名 *</span><input value={value.name ?? ""} onChange={(event) => set("name", event.target.value)} /></label>
        <label><span>学号</span><input value={value.studentNumber ?? ""} onChange={(event) => set("studentNumber", event.target.value)} /></label>
        <label><span>班级</span><input value={value.className ?? ""} onChange={(event) => set("className", event.target.value)} /></label>
        <label><span>分组</span><input value={value.groupName ?? ""} onChange={(event) => set("groupName", event.target.value)} /></label>
        <label><span>监护人</span><input value={value.guardianName ?? ""} onChange={(event) => set("guardianName", event.target.value)} /></label>
        <label><span>联系电话</span><input value={value.guardianPhone ?? ""} onChange={(event) => set("guardianPhone", event.target.value)} /></label>
        <label className="is-wide"><span>邮箱</span><input type="email" value={value.email ?? ""} onChange={(event) => set("email", event.target.value)} /></label>
        <label className="is-wide"><span>备注</span><textarea rows={4} value={value.notes ?? ""} onChange={(event) => set("notes", event.target.value)} /></label>
      </div>
    </div>
  );
}

export function StudentCenter({ onInitialReady, sidebarToggle }: { onInitialReady?: () => void; sidebarToggle?: ReactNode }) {
  const [snapshot, setSnapshot] = useState<StudentStoreSnapshot>({ version: 1, students: [], changes: [], summaries: {} });
  const [liveSummaries, setLiveSummaries] = useState<Record<string, StudentObservationSummary>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [classFilter, setClassFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<StudentInput>(emptyForm);
  const [portraitBusy, setPortraitBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addMode, setAddMode] = useState<AddMode>("manual");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [importStudents, setImportStudents] = useState<StudentInput[]>([]);
  const [importName, setImportName] = useState("");
  const importInputRef = useRef<HTMLInputElement>(null);
  const [observation, setObservation] = useState<{ description: StudentProfile; teacherFields: string[] } | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const next = await requestJson<StudentStoreSnapshot>("/api/students");
      setSnapshot(next);
      if (next.summaries) {
        setLiveSummaries((current) => ({ ...next.summaries, ...current }));
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(false); }, [load]);

  useEffect(() => {
    if (!selectedId) {
      setObservation(null);
      return;
    }
    let cancelled = false;
    void requestJson<{
      description?: { description?: Record<string, unknown>; teacher_fields?: string[] };
    }>(`/api/student-observations?studentId=${encodeURIComponent(selectedId)}`).then((body) => {
      if (cancelled) return;
      const description = normalizeStudentProfile(body.description?.description);
      const teacherFields = body.description?.teacher_fields ?? [];
      setObservation({ description, teacherFields });
      setLiveSummaries((current) => ({ ...current, [selectedId]: summarizeStudentProfile(description) }));
    }).catch(() => {
      if (cancelled) return;
      const description = emptyStudentProfile();
      setObservation({ description, teacherFields: [] });
    });
    return () => { cancelled = true; };
  }, [selectedId]);

  const initialReadyReportedRef = useRef(false);
  useEffect(() => {
    if (loading || initialReadyReportedRef.current) return;
    initialReadyReportedRef.current = true;
    onInitialReady?.();
  }, [loading, onInitialReady]);

  const summaryMap = useMemo<Record<string, StudentObservationSummary>>(
    () => ({ ...(snapshot.summaries ?? {}), ...liveSummaries }),
    [liveSummaries, snapshot.summaries],
  );

  const getSummary = useCallback((studentId: string): StudentObservationSummary => (
    summaryMap[studentId] ?? {
      status: "unobserved",
      masteryAvg: null,
      knowledgePointCount: 0,
      weakPointCount: 0,
      topKnowledgePoints: [],
      summaryLine: "",
    }
  ), [summaryMap]);

  const selected = snapshot.students.find((student) => student.id === selectedId) ?? null;
  const classes = useMemo(() => [...new Set(snapshot.students.map((student) => student.className).filter(Boolean))].sort(), [snapshot.students]);
  const groups = useMemo(() => [...new Set(snapshot.students.map((student) => student.groupName).filter(Boolean))].sort(), [snapshot.students]);
  const visibleStudents = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return snapshot.students.filter((student) => {
      if (classFilter !== "all" && student.className !== classFilter) return false;
      if (groupFilter !== "all" && student.groupName !== groupFilter) return false;
      const summary = getSummary(student.id);
      if (statusFilter !== "all" && summary.status !== statusFilter) return false;
      if (!needle) return true;
      return [
        student.name,
        student.studentNumber,
        student.className,
        student.groupName,
        ...summary.topKnowledgePoints.map((kp) => kp.name),
      ].some((value) => value.toLowerCase().includes(needle));
    });
  }, [classFilter, getSummary, groupFilter, query, snapshot.students, statusFilter]);

  const visibleChanges = useMemo(() => {
    const needle = historyQuery.trim().toLowerCase();
    if (!needle) return snapshot.changes;
    return snapshot.changes.filter((change) => [
      change.studentName,
      STUDENT_FIELD_LABELS[change.field],
      change.actor,
      change.oldValue,
      change.newValue,
    ].some((value) => value.toLowerCase().includes(needle)));
  }, [historyQuery, snapshot.changes]);

  const handlePortrait = async (file: File) => {
    setPortraitBusy(true);
    setError(null);
    try {
      const portrait = await resizePortrait(file);
      setForm((current) => ({ ...current, portrait }));
    } catch (portraitError) {
      setError(portraitError instanceof Error ? portraitError.message : String(portraitError));
    } finally {
      setPortraitBusy(false);
    }
  };

  const openAdd = () => {
    setForm(emptyForm);
    setImportStudents([]);
    setImportName("");
    setAddMode("manual");
    setError(null);
    setAddOpen(true);
  };

  const saveNew = async () => {
    const students = addMode === "manual" ? [form] : importStudents;
    if (students.length === 0) {
      setError(addMode === "manual" ? "请填写学生姓名" : "请先选择 CSV 文件");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await requestJson<{ students: StudentRecord[] }>("/api/students", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ students, source: addMode === "import" ? "csv_import" : "manual" }),
      });
      setAddOpen(false);
      await load(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async () => {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await requestJson<{ student: StudentRecord }>(`/api/students/${encodeURIComponent(selected.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      setEditing(false);
      await load(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setSaving(false);
    }
  };

  const startEdit = () => {
    if (!selected) return;
    setForm({
      name: selected.name,
      studentNumber: selected.studentNumber,
      className: selected.className,
      groupName: selected.groupName,
      guardianName: selected.guardianName,
      guardianPhone: selected.guardianPhone,
      email: selected.email,
      notes: selected.notes,
      portrait: selected.portrait,
    });
    setEditing(true);
    setError(null);
  };

  const openStudentProfile = (studentId: string) => {
    setSelectedId(studentId);
    setEditing(false);
  };

  return (
    <section className="student-center" aria-label="学生中心">
      <header className="student-center-header">
        <div className="student-center-title">
          {sidebarToggle}
          <h1>{selected ? selected.name : "学生中心"}</h1>
        </div>
        <div className="student-center-actions">
          {selected ? (
            <>
              <button className="student-secondary-button" type="button" onClick={() => { setSelectedId(null); setEditing(false); }}>
                <Icon name="back" size={15} />返回学生中心
              </button>
              {!editing && (
                <button className="student-primary-button" type="button" onClick={startEdit}>
                  <Icon name="edit" size={14} />编辑资料
                </button>
              )}
            </>
          ) : (
            <>
              <button className="student-secondary-button" type="button" onClick={() => setHistoryOpen(true)}>
                <Icon name="history" size={15} />更改记录
              </button>
              <button className="student-ink-button" type="button" onClick={openAdd}>
                <Icon name="plus" size={15} />添加学生
              </button>
            </>
          )}
        </div>
      </header>

      {error && (
        <div className="student-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="关闭">
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      {selected ? (
        <div className="student-detail-shell">
          {editing ? (
            <div className="student-editor-card">
              <StudentForm value={form} onChange={setForm} portraitBusy={portraitBusy} onPortrait={(file) => void handlePortrait(file)} />
              <div className="student-form-actions">
                <button className="student-secondary-button" type="button" onClick={() => setEditing(false)} disabled={saving}>取消</button>
                <button className="student-primary-button" type="button" onClick={() => void saveEdit()} disabled={saving || portraitBusy}>
                  {saving ? "保存中…" : "保存更改"}
                </button>
              </div>
            </div>
          ) : (
            <div className="student-detail-paper">
              <div className="student-profile">
                <aside className="student-profile-identity">
                  <Portrait student={selected} large />
                  <h2>{selected.name}</h2>
                  <p>{[selected.className, selected.groupName].filter(Boolean).join(" · ") || "尚未填写班级与分组"}</p>
                  <span>最近更新：{formatDate(selected.updatedAt)}</span>
                </aside>
                <div className="student-profile-sections">
                  <section>
                    <h3>基础资料</h3>
                    <dl>
                      <div><dt>学号</dt><dd>{selected.studentNumber || "未填写"}</dd></div>
                      <div><dt>班级</dt><dd>{selected.className || "未填写"}</dd></div>
                      <div><dt>分组</dt><dd>{selected.groupName || "未填写"}</dd></div>
                      <div><dt>邮箱</dt><dd>{selected.email || "未填写"}</dd></div>
                    </dl>
                  </section>
                  <section>
                    <h3>联系信息</h3>
                    <dl>
                      <div><dt>监护人</dt><dd>{selected.guardianName || "未填写"}</dd></div>
                      <div><dt>联系电话</dt><dd>{selected.guardianPhone || "未填写"}</dd></div>
                    </dl>
                  </section>
                  <section className="is-wide">
                    <h3>教师备注</h3>
                    <p className="student-notes">{selected.notes || "尚未填写备注。"}</p>
                  </section>
                </div>
              </div>
              <div className="student-observation">
                <div className="student-observation-header">
                  <div>
                    <h3>学习观察</h3>
                  </div>
                </div>
                <article className="student-observation-markdown" aria-label="学习观察内容">
                  <MarkdownBody>
                    {studentObservationMarkdown(observation?.description ?? emptyStudentProfile(), observation?.teacherFields ?? [])}
                  </MarkdownBody>
                </article>
                <StudentKnowledgeGraph studentId={selected.id} />
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* OpsLoop-inspired clean toolbar */}
          <div className="student-ops-toolbar">
            <div className="student-ops-toolbar-left">
              <label className="student-ops-search">
                <Icon name="search" size={15} />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索姓名、学号、班级或知识点…"
                  aria-label="搜索学生"
                />
                {query && (
                  <button
                    type="button"
                    className="student-ops-search-clear"
                    onClick={() => setQuery("")}
                    aria-label="清空搜索"
                  >
                    <Icon name="close" size={12} />
                  </button>
                )}
              </label>
            </div>
            <div className="student-ops-toolbar-right">
              <span className="student-ops-count">共 <strong>{visibleStudents.length}</strong> 名学生</span>
              <select
                className="student-ops-select"
                value={classFilter}
                onChange={(event) => setClassFilter(event.target.value)}
                aria-label="筛选班级"
              >
                <option value="all">全部班级</option>
                {classes.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
              <select
                className="student-ops-select"
                value={groupFilter}
                onChange={(event) => setGroupFilter(event.target.value)}
                aria-label="筛选分组"
              >
                <option value="all">全部分组</option>
                {groups.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
              <select
                className="student-ops-select"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
                aria-label="筛选状态"
              >
                <option value="all">全部状态</option>
                <option value="attention">需关注</option>
                <option value="progress">近期进步</option>
                <option value="steady">稳步推进</option>
              </select>
              <button
                type="button"
                className="student-ops-refresh"
                onClick={() => void load(true)}
                disabled={refreshing}
                aria-busy={refreshing}
                title="刷新学生数据"
              >
                <Icon name="refresh" size={14} />
                <span>{refreshing ? "同步中" : "刷新"}</span>
              </button>
            </div>
          </div>

          {/* 3-Column OpsLoop Nested Tray Card Wall */}
          <div className="student-card-scroll">
            {loading ? (
              <div className="student-empty">
                <div className="student-empty-mark"><Icon name="students" size={26} /></div>
                <h2>正在载入学生档案</h2>
              </div>
            ) : visibleStudents.length > 0 ? (
              <div className="student-card-grid">
                {visibleStudents.map((student, index) => {
                  const summary = getSummary(student.id);
                  const classGroup = [student.className || "班级未填写", student.groupName].filter(Boolean).join(" · ");
                  return (
                    <article
                      key={student.id}
                      className="student-tray-card"
                      style={{ "--student-index": index } as React.CSSProperties}
                      onClick={() => openStudentProfile(student.id)}
                    >
                      <div className="student-tray-inner">
                        <div className="student-tray-head">
                          <div className="student-tray-person">
                            <TrayAvatar student={student} />
                            <div className="student-tray-identity">
                              <h2>{student.name}</h2>
                              <p>{student.studentNumber ? `学号 ${student.studentNumber}` : "学号未填写"}</p>
                            </div>
                          </div>
                          <div
                            className={`student-tray-rating${summary.masteryAvg === null ? " is-empty" : ""}`}
                            title={summary.masteryAvg !== null ? `知识点平均掌握度 ${summary.masteryAvg.toFixed(1)} / 5` : "尚未评估"}
                          >
                            <Icon name="star" size={13} />
                            <span>{summary.masteryAvg !== null ? summary.masteryAvg.toFixed(1) : "—"}</span>
                          </div>
                        </div>

                        <div className="student-tray-location">
                          <span className="student-tray-location-icon" aria-hidden="true">
                            <Icon name="class" size={11} />
                          </span>
                          <span>{classGroup}</span>
                        </div>

                        <div className="student-tray-zones">
                          <div className="student-tray-zone">
                            <span className="student-tray-zone-label">核心知识点</span>
                            <div className="student-tray-pills">
                              {summary.topKnowledgePoints.length > 0 ? (
                                summary.topKnowledgePoints.map((kp) => (
                                  <span key={kp.name} className="student-micro-pill" title={kp.name}>
                                    {kp.name}
                                  </span>
                                ))
                              ) : (
                                <span className="student-micro-pill is-muted">待作业评估</span>
                              )}
                            </div>
                          </div>
                          <div className="student-tray-zone">
                            <span className="student-tray-zone-label">学情统计</span>
                            <div className="student-tray-pills">
                              <span className="student-micro-pill">
                                知识点 <strong>{summary.knowledgePointCount}</strong>
                              </span>
                              <span className="student-micro-pill">
                                薄弱{" "}
                                <strong
                                  className={
                                    summary.weakPointCount > 0
                                      ? "is-weak"
                                      : summary.knowledgePointCount > 0
                                        ? "is-good"
                                        : undefined
                                  }
                                >
                                  {summary.weakPointCount}
                                </strong>
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="student-tray-footer">
                        <time dateTime={student.updatedAt}>更新于 {formatDate(student.updatedAt)}</time>
                        <div className="student-tray-footer-actions">
                          <span className={`student-tray-status is-${summary.status}`}>
                            {STATUS_LABELS[summary.status]}
                          </span>
                          <button
                            type="button"
                            className="student-tray-view-btn"
                            onClick={(event) => {
                              event.stopPropagation();
                              openStudentProfile(student.id);
                            }}
                          >
                            查看档案
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="student-empty">
                <div className="student-empty-mark"><Icon name="students" size={28} /></div>
                <h2>{snapshot.students.length === 0 ? "从第一名学生开始" : "没有符合条件的学生"}</h2>
                <p>{snapshot.students.length === 0 ? "手动添加学生，或一次导入现有的 CSV 名单。" : "可以调整关键词、班级、分组或状态筛选。"}</p>
                {snapshot.students.length === 0 && (
                  <button className="student-ink-button" type="button" onClick={openAdd}>
                    <Icon name="plus" size={15} />添加学生
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {addOpen && (
        <div className="student-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setAddOpen(false); }}>
          <div className="student-modal" role="dialog" aria-modal="true" aria-labelledby="add-student-title">
            <div className="student-modal-header"><div><p>学生档案</p><h2 id="add-student-title">添加学生</h2></div><button type="button" onClick={() => setAddOpen(false)} aria-label="关闭" disabled={saving}><Icon name="close" /></button></div>
            <div className="student-add-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={addMode === "manual"} onClick={() => setAddMode("manual")}>手动添加</button>
              <button type="button" role="tab" aria-selected={addMode === "import"} onClick={() => setAddMode("import")}>CSV 批量导入</button>
            </div>
            <div className="student-modal-body">
              {addMode === "manual" ? (
                <StudentForm value={form} onChange={setForm} portraitBusy={portraitBusy} onPortrait={(file) => void handlePortrait(file)} />
              ) : (
                <div className="student-import-panel">
                  <input
                    ref={importInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    hidden
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      setError(null);
                      void file.text().then((text) => {
                        const parsed = csvToStudents(text);
                        setImportStudents(parsed);
                        setImportName(file.name);
                      }).catch((importError) => setError(importError instanceof Error ? importError.message : String(importError)));
                    }}
                  />
                  <button type="button" className="student-import-drop" onClick={() => importInputRef.current?.click()}>
                    <span><Icon name="upload" size={23} /></span>
                    <strong>{importName || "选择 CSV 学生名单"}</strong>
                    <small>支持：姓名、学号、班级、分组、监护人、联系电话、邮箱、备注</small>
                  </button>
                  {importStudents.length > 0 && <div className="student-import-summary"><strong>已识别 {importStudents.length} 名学生</strong><span>导入后仍可逐个补充头像和详细资料。</span></div>}
                </div>
              )}
            </div>
            <div className="student-modal-footer"><button className="student-secondary-button" type="button" onClick={() => setAddOpen(false)} disabled={saving}>取消</button><button className="student-primary-button" type="button" onClick={() => void saveNew()} disabled={saving || portraitBusy}>{saving ? "保存中…" : addMode === "manual" ? "添加学生" : importStudents.length ? `导入 ${importStudents.length} 名学生` : "导入学生"}</button></div>
          </div>
        </div>
      )}

      {historyOpen && (
        <div className="student-drawer-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setHistoryOpen(false); }}>
          <aside className="student-history-drawer" role="dialog" aria-modal="true" aria-labelledby="student-history-title">
            <div className="student-modal-header"><div><p>资料审计</p><h2 id="student-history-title">更改记录</h2></div><button type="button" onClick={() => setHistoryOpen(false)} aria-label="关闭"><Icon name="close" /></button></div>
            <label className="student-history-search"><Icon name="search" /><input value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} placeholder="搜索学生、字段或操作人" /></label>
            <div className="student-history-list">
              {visibleChanges.length > 0 ? visibleChanges.map((change) => (
                <article key={change.id} className="student-history-entry">
                  <div><strong>{change.studentName}</strong><time dateTime={change.timestamp}>{formatDate(change.timestamp, true)}</time></div>
                  <p>修改“{STUDENT_FIELD_LABELS[change.field]}”</p>
                  <div className="student-change-values"><span>{change.oldValue}</span><b>→</b><span>{change.newValue}</span></div>
                  <footer>{change.actor} · {{ assignment_import: "作业导入", csv_import: "CSV 导入", manual: "手动编辑" }[change.source]}</footer>
                </article>
              )) : <div className="student-history-empty"><Icon name="history" size={24} /><strong>暂无更改记录</strong><span>添加或编辑学生资料后会显示在这里。</span></div>}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
