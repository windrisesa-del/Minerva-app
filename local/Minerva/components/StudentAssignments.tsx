"use client";

import {
  Archive as LucideArchive,
  ArrowLeftRight as LucideArrowLeftRight,
  Check as LucideCheck,
  ChevronLeft as LucideChevronLeft,
  ChevronRight as LucideChevronRight,
  ClipboardCheck as LucideClipboardCheck,
  Ellipsis as LucideEllipsis,
  FolderClosed as LucideFolderClosed,
  FolderInput as LucideFolderInput,
  FolderOpen as LucideFolderOpen,
  Plus as LucidePlus,
  Search as LucideSearch,
  TriangleAlert as LucideTriangleAlert,
  Upload as LucideUpload,
  X as LucideX,
} from "lucide-react";
import { UiIcon } from "./UiIcon";
import { AnimatedCollapse } from "./AnimatedCollapse";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { AssignmentSummary } from "./AssignmentSummary";
import type { ToolPresetControl } from "@/lib/tool-presets";
import { AssignmentSessionRecords } from "./AssignmentSessionRecords";
import type { WorkbenchProcessControl, WorkbenchShortcutSession } from "./AssignmentWorkbench";
import { WorkbenchProjectStartPage } from "./WorkbenchProjectStartPage";
import { useResizablePanel } from "@/hooks/useResizablePanel";
import { clampPanelWidth, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from "@/lib/panel-layout";
import { apiErrorMessage } from "@/lib/api-error-message";
import {
  bundleFromInputFiles,
  extractDroppedAssignmentFiles,
  type DroppedAssignmentBundle,
  type DroppedAssignmentFile,
} from "@/lib/assignment-drop-files";
import { groupAssignmentsByFolder } from "@/lib/assignment-folders";
import { assignmentRunsFingerprint, createAssignmentRefreshQueue } from "@/lib/assignment-refresh";
import type {
  AssignmentClassOption,
  AssignmentDetailResponse,
  AssignmentFolder,
  AssignmentImportResponse,
  AssignmentListResponse,
  AssignmentStatus,
  AssignmentSummary as AssignmentSummaryItem,
  GradingRun,
} from "@/lib/student-assignment-types";

interface Props {
  onInitialReady?: () => void;
  sidebarToggle?: ReactNode;
  workspaceCwd?: string | null;
  renderProcessShortcut?: (control: WorkbenchProcessControl, openRecords: () => void) => ReactNode;
  initialShowProcess?: boolean;
  onShortcutSessionChange?: (context: WorkbenchShortcutSession | null) => void;
  onToolPresetControlChange?: (control: ToolPresetControl | null) => void;
  requestedAssignmentId?: string | null;
  requestedForkSessionId?: string | null;
  onSessionNavigation?: (assignmentId: string | null, forkSessionId?: string | null) => void;
}

type AssignmentSessionView = {
  assignmentId: string;
  visible: boolean;
  forkSessionId?: string;
  title?: string | null;
};

const AssignmentWorkbench = dynamic(() =>
  import("./AssignmentWorkbench").then((module) => module.AssignmentWorkbench),
);

const STATUS_LABELS: Record<AssignmentStatus, string> = {
  draft: "未批改",
  ungraded: "未批改",
  grading: "批改中",
  graded: "完成批改",
  archived: "已归档",
};

const PROCESSING_FAILURE_HISTORY_KEY = "minerva:shown-processing-failures:v1";
const OPEN_FOLDERS_STORAGE_KEY = "minerva:assignment-open-folders:v1";

function processingFailureKey(run: GradingRun) {
  return `${run.assignmentId}:${run.failedAt || run.startedAt}`;
}

function formatDate(value: string | null, includeTime = false) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    ...(includeTime ? { year: "numeric" as const } : {}),
    month: includeTime ? "2-digit" : "short",
    day: includeTime ? "2-digit" : "numeric",
    ...(includeTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(date);
}

function formatCardDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${month}/${day}`;
}

function measureAssignmentBox(container: HTMLElement, target: HTMLElement) {
  let top = 0;
  let node: HTMLElement | null = target;
  while (node && node !== container) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  if (node !== container) {
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    return { top: targetRect.top - containerRect.top, height: targetRect.height };
  }
  return { top, height: target.offsetHeight };
}

function AssignmentSlidingList({
  selectedId,
  orderKey,
  open = true,
  children,
}: {
  selectedId: string | null;
  orderKey: string;
  open?: boolean;
  children: ReactNode;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const hadActiveRef = useRef(false);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !open) {
      if (list) {
        list.dataset.indicatorActive = "false";
        list.dataset.indicatorAnimated = "false";
      }
      hadActiveRef.current = false;
      return;
    }

    const active = list.querySelector<HTMLElement>('.assignment-index-card[aria-current="true"]');
    if (!active) {
      list.dataset.indicatorActive = "false";
      list.dataset.indicatorAnimated = "false";
      hadActiveRef.current = false;
      return;
    }

    const { top, height } = measureAssignmentBox(list, active);
    const shouldSlide = hadActiveRef.current;

    list.dataset.indicatorAnimated = shouldSlide ? "true" : "false";
    list.style.setProperty("--assignment-indicator-y", `${top}px`);
    list.style.setProperty("--assignment-indicator-h", `${height}px`);
    list.dataset.indicatorReady = "true";
    list.dataset.indicatorActive = "true";
    hadActiveRef.current = true;

    let timerId = 0;
    if (shouldSlide) {
      timerId = window.setTimeout(() => {
        if (listRef.current === list) {
          list.dataset.indicatorAnimated = "false";
        }
      }, 270);
    }
    return () => {
      if (timerId) window.clearTimeout(timerId);
    };
  }, [selectedId, orderKey, open]);

  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver !== "function") return;
    let firstObservation = true;
    const observer = new ResizeObserver(() => {
      if (firstObservation) {
        firstObservation = false;
        return;
      }
      const active = list.querySelector<HTMLElement>('.assignment-index-card[aria-current="true"]');
      if (!active) return;
      const { top, height } = measureAssignmentBox(list, active);
      list.style.setProperty("--assignment-indicator-y", `${top}px`);
      list.style.setProperty("--assignment-indicator-h", `${height}px`);
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={listRef} className="assignment-sliding-list">
      {children}
    </div>
  );
}

export function StudentAssignments({ onInitialReady, sidebarToggle, renderProcessShortcut, requestedAssignmentId, requestedForkSessionId, initialShowProcess, onShortcutSessionChange, onToolPresetControlChange, onSessionNavigation }: Props) {
  const [data, setData] = useState<AssignmentListResponse | null>(null);
  const [detail, setDetail] = useState<AssignmentDetailResponse | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sessionView, setSessionView] = useState<AssignmentSessionView | null>(null);
  const [recordsAssignmentId, setRecordsAssignmentId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const status: "current" | AssignmentStatus = "current";
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [archivePrompt, setArchivePrompt] = useState<{ id: string; title: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [reportRefreshKey, setReportRefreshKey] = useState(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importClosing, setImportClosing] = useState(false);
  const [classes, setClasses] = useState<AssignmentClassOption[]>([]);
  const [importTitle, setImportTitle] = useState("");
  const [importClassId, setImportClassId] = useState("");
  const [importFolderId, setImportFolderId] = useState("");
  const [importFiles, setImportFiles] = useState<DroppedAssignmentFile[]>([]);
  const [importDragOver, setImportDragOver] = useState(false);
  const [importDropSettling, setImportDropSettling] = useState(false);
  const [importScanning, setImportScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<AssignmentImportResponse | null>(null);
  const [gradingRuns, setGradingRuns] = useState<Record<string, GradingRun>>({});
  const [evaluatorRuns, setEvaluatorRuns] = useState<Record<string, GradingRun>>({});
  const [shownFailureKeys, setShownFailureKeys] = useState<Set<string>>(new Set());
  const [failureHistoryReady, setFailureHistoryReady] = useState(false);
  const [visibleProcessingFailure, setVisibleProcessingFailure] = useState<GradingRun | null>(null);

  const [openFolderIds, setOpenFolderIds] = useState<Set<string>>(new Set());
  const [openFoldersLoaded, setOpenFoldersLoaded] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [activeFolderMenuId, setActiveFolderMenuId] = useState<string | null>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderValue, setRenameFolderValue] = useState("");
  const [deleteFolderPrompt, setDeleteFolderPrompt] = useState<{ id: string; name: string; count: number } | null>(null);
  const [movingAssignmentId, setMovingAssignmentId] = useState<string | null>(null);
  const [activeCardMenuId, setActiveCardMenuId] = useState<string | null>(null);
  const [moveMenuAssignmentId, setMoveMenuAssignmentId] = useState<string | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);
  const importDragDepthRef = useRef(0);
  const importDropSettleTimerRef = useRef<number | null>(null);
  const importPreflightRef = useRef<{ startedAt: number; promise: Promise<unknown | null> } | null>(null);
  const initialReadySent = useRef(false);
  const handledFailureRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const detailRequestRef = useRef(0);
  const mountedRef = useRef(true);
  const runFingerprintRef = useRef<string | null>(null);
  const runRequestRef = useRef(0);
  const initialReadyCallbackRef = useRef(onInitialReady);
  const indexListRef = useRef<HTMLDivElement>(null);
  const workspaceContainerRef = useRef<HTMLElement>(null);
  const indexWidthRef = useRef(250);
  const getDefaultIndexWidth = useCallback(
    () => clampPanelWidth(window.innerWidth * 0.2, 224, 260),
    [],
  );
  const getIndexMaxWidth = useCallback(() => {
    const containerWidth = workspaceContainerRef.current?.clientWidth || window.innerWidth;
    return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, containerWidth - 420));
  }, []);
  const indexResizer = useResizablePanel({
    ariaLabel: "调节作业列表与报告纸张宽度",
    cssVariable: "--assignment-index-width",
    defaultWidth: 250,
    enabled: true,
    getDefaultWidth: getDefaultIndexWidth,
    getMaxWidth: getIndexMaxWidth,
    growthDirection: "right",
    maxWidth: SIDEBAR_MAX_WIDTH,
    minWidth: SIDEBAR_MIN_WIDTH,
    storageKey: "minerva-assignment-sidebar-width",
    widthRef: indexWidthRef,
  });

  useEffect(() => { initialReadyCallbackRef.current = onInitialReady; }, [onInitialReady]);

  const markInitialReady = useCallback(() => {
    if (initialReadySent.current) return;
    initialReadySent.current = true;
    initialReadyCallbackRef.current?.();
  }, []);

  const loadDetail = useCallback(async (id: string, background = false) => {
    selectedIdRef.current = id;
    const requestId = ++detailRequestRef.current;
    setSelectedId(id);
    setSessionView((current) => current?.assignmentId === id ? current : null);
    if (!background) setDetailLoading(true);
    try {
      const response = await fetch(`/api/student-assignments?id=${encodeURIComponent(id)}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const body = await response.json() as AssignmentDetailResponse & { error?: string; detail?: string };
      if (!response.ok) throw new Error(body.error || body.detail || `HTTP ${response.status}`);
      if (mountedRef.current && requestId === detailRequestRef.current) {
        setDetail(body);
        setError(null);
      }
    } catch (reason) {
      if (mountedRef.current && requestId === detailRequestRef.current && !background) {
        setDetail(null);
        setError(reason instanceof Error ? reason.message : "作业详情读取失败");
      }
    } finally {
      if (mountedRef.current && requestId === detailRequestRef.current) setDetailLoading(false);
    }
  }, []);

  const loadAssignments = useMemo(() => createAssignmentRefreshQueue(async ({ background, refreshReport }) => {
    if (!mountedRef.current) return;
    if (!background) { setLoading(true); setRefreshing(true); setError(null); }
    try {
      const response = await fetch("/api/student-assignments", { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const body = await response.json() as AssignmentListResponse & { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      if (!mountedRef.current) return;
      setData(body);
      const selected = selectedIdRef.current;
      const nextId = selected && body.assignments.some((item) => item.id === selected)
        ? selected
        : body.assignments[0]?.id ?? null;
      if (nextId) await loadDetail(nextId, true);
      else {
        selectedIdRef.current = null;
        ++detailRequestRef.current;
        setSelectedId(null);
        setDetail(null);
      }
      if (mountedRef.current && refreshReport) setReportRefreshKey((key) => key + 1);
    } catch (reason) {
      if (mountedRef.current && !background) setError(reason instanceof Error ? reason.message : "作业数据读取失败");
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        if (!background) setRefreshing(false);
        markInitialReady();
      }
    }
  }), [loadDetail, markInitialReady]);

  const requestCloseImport = useCallback(() => {
    if (importing) return;
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setImportClosing(false);
      setImportOpen(false);
      return;
    }
    setImportClosing(true);
  }, [importing]);

  useEffect(() => {
    if (!importClosing) return;
    const fallback = window.setTimeout(() => {
      setImportOpen(false);
      setImportClosing(false);
    }, 220);
    return () => window.clearTimeout(fallback);
  }, [importClosing]);

  useEffect(() => {
    if (!importOpen || importClosing) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || importing) return;
      event.preventDefault();
      requestCloseImport();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [importClosing, importOpen, importing, requestCloseImport]);

  const startImportPreflight = useCallback((): Promise<unknown | null> => {
    const promise = fetch("/api/grading/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(30_000),
    })
      .then(async (response) => {
        if (!response.ok) return null;
        const body = await response.json().catch(() => null) as { snapshot?: unknown } | null;
        return body?.snapshot ?? null;
      })
      .catch(() => null);
    importPreflightRef.current = { startedAt: Date.now(), promise };
    return promise;
  }, []);

  const openImport = useCallback(async (defaultFolderId = "") => {
    setImportClosing(false);
    setImportOpen(true);
    setImportDragOver(false);
    setImportDropSettling(false);
    importDragDepthRef.current = 0;
    setImportError(null);
    setImportResult(null);
    setImportFolderId(defaultFolderId);
    void startImportPreflight();
    void fetch("/api/adapter/start", { method: "HEAD" }).catch(() => {});
    try {
      const response = await fetch("/api/student-assignments?resource=classes", { cache: "no-store" });
      const body = await response.json() as AssignmentClassOption[] & { error?: string; detail?: string };
      if (!response.ok) throw new Error(body.error || body.detail || `HTTP ${response.status}`);
      const options = Array.isArray(body) ? body : [];
      setClasses(options);
      setImportClassId((current) => current || options[0]?.id || "");
    } catch (reason) {
      setClasses([]);
      setImportError(reason instanceof Error ? reason.message : "班级列表读取失败");
    }
  }, [startImportPreflight]);

  const setAssignmentStatus = useCallback(async (id: string, nextStatus: AssignmentStatus) => {
    setArchivingId(id);
    setError(null);
    try {
      const response = await fetch(`/api/student-assignments?id=${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const body = await response.json() as { error?: string; detail?: string };
      if (!response.ok) throw new Error(body.error || body.detail || `HTTP ${response.status}`);
      setArchivePrompt(null);
      if (nextStatus === "archived") {
        setVisibleProcessingFailure((current) => current?.assignmentId === id ? null : current);
      }
      await loadAssignments();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "作业状态更新失败");
    } finally {
      setArchivingId(null);
    }
  }, [loadAssignments]);

  const handleFolderCreated = useCallback((folder: AssignmentFolder) => {
    setCreatingFolder(false);
    setFolderError(null);
    if (folder.id) {
      setOpenFolderIds((current) => {
        const next = new Set(current);
        next.add(folder.id);
        return next;
      });
    }
    void loadAssignments({ background: true });
  }, [loadAssignments]);

  const renameFolder = useCallback(async (folderId: string) => {
    const trimmed = renameFolderValue.trim();
    if (!trimmed) {
      setFolderError("请填写文件夹名称");
      return;
    }
    setFolderBusy(true);
    setFolderError(null);
    try {
      const response = await fetch(`/api/assignment-folders/${encodeURIComponent(folderId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const body = await response.json() as { error?: unknown; detail?: unknown };
      if (!response.ok) throw new Error(apiErrorMessage(body, `重命名失败（HTTP ${response.status}）`));
      setRenamingFolderId(null);
      setRenameFolderValue("");
      setActiveFolderMenuId(null);
      await loadAssignments({ background: true });
    } catch (reason) {
      setFolderError(reason instanceof Error ? reason.message : "重命名文件夹失败");
    } finally {
      setFolderBusy(false);
    }
  }, [loadAssignments, renameFolderValue]);

  const deleteFolder = useCallback(async (folderId: string) => {
    setFolderBusy(true);
    setFolderError(null);
    try {
      const response = await fetch(`/api/assignment-folders/${encodeURIComponent(folderId)}`, {
        method: "DELETE",
      });
      const body = await response.json() as { error?: unknown; detail?: unknown };
      if (!response.ok) throw new Error(apiErrorMessage(body, `删除文件夹失败（HTTP ${response.status}）`));
      setDeleteFolderPrompt(null);
      setActiveFolderMenuId(null);
      setOpenFolderIds((current) => {
        if (!current.has(folderId)) return current;
        const next = new Set(current);
        next.delete(folderId);
        return next;
      });
      await loadAssignments({ background: true });
    } catch (reason) {
      setFolderError(reason instanceof Error ? reason.message : "删除文件夹失败");
    } finally {
      setFolderBusy(false);
    }
  }, [loadAssignments]);

  const moveAssignmentToFolder = useCallback(async (assignmentId: string, targetFolderId: string | null) => {
    setMovingAssignmentId(assignmentId);
    setFolderError(null);
    try {
      const response = await fetch(`/api/student-assignments?id=${encodeURIComponent(assignmentId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder_id: targetFolderId }),
      });
      const body = await response.json() as { error?: unknown; detail?: unknown };
      if (!response.ok) throw new Error(apiErrorMessage(body, `移动作业失败（HTTP ${response.status}）`));
      setMoveMenuAssignmentId(null);
      setActiveCardMenuId(null);
      if (targetFolderId) {
        setOpenFolderIds((current) => {
          const next = new Set(current);
          next.add(targetFolderId);
          return next;
        });
      }
      await loadAssignments({ background: true });
    } catch (reason) {
      setFolderError(reason instanceof Error ? reason.message : "移动作业失败");
    } finally {
      setMovingAssignmentId(null);
    }
  }, [loadAssignments]);

  const requestArchive = useCallback((id: string, title: string) => {
    setMoveMenuAssignmentId(null);
    setActiveCardMenuId(null);
    setArchivePrompt({ id, title });
  }, []);

  const openAssignmentSession = useCallback((id: string, forkSessionId?: string | null) => {
    if (selectedIdRef.current !== id) void loadDetail(id);
    setSessionView((current) => ({
      assignmentId: id,
      visible: true,
      forkSessionId: forkSessionId === undefined
        ? (current?.assignmentId === id ? current.forkSessionId : undefined)
        : (forkSessionId ?? undefined),
    }));
  }, [loadDetail]);

  useEffect(() => {
    if (requestedAssignmentId) openAssignmentSession(requestedAssignmentId, requestedForkSessionId ?? null);
  }, [openAssignmentSession, requestedAssignmentId, requestedForkSessionId]);

  function navigateToAssignmentSession(id: string, forkSessionId?: string | null) {
    const fork = forkSessionId === undefined && sessionView?.assignmentId === id
      ? sessionView.forkSessionId ?? null
      : forkSessionId ?? null;
    openAssignmentSession(id, fork);
    onSessionNavigation?.(id, fork);
  }

  const updateAssignmentSessionTitle = useCallback((title: string | null) => {
    setSessionView((current) => current?.visible && current.title !== title
      ? { ...current, title }
      : current);
  }, []);

  const loadGradingRuns = useCallback(async () => {
    const requestId = ++runRequestRef.current;
    try {
      const [gradingResponse, evaluatorResponse] = await Promise.all([
        fetch("/api/grading/runs", { cache: "no-store", signal: AbortSignal.timeout(15_000) }),
        fetch("/api/evaluator/runs", { cache: "no-store", signal: AbortSignal.timeout(15_000) }),
      ]);
      const gradingBody = await gradingResponse.json() as { runs?: GradingRun[]; error?: string };
      const evaluatorBody = await evaluatorResponse.json() as { runs?: GradingRun[]; error?: string };
      if (!mountedRef.current || requestId !== runRequestRef.current) return false;
      if (gradingResponse.ok) {
        const next: Record<string, GradingRun> = {};
        for (const run of gradingBody.runs ?? []) next[run.assignmentId] = run;
        setGradingRuns(next);
      }
      if (evaluatorResponse.ok) {
        const next: Record<string, GradingRun> = {};
        for (const run of evaluatorBody.runs ?? []) next[run.assignmentId] = run;
        setEvaluatorRuns(next);
      }
      if (gradingResponse.ok && evaluatorResponse.ok) {
        const fingerprint = assignmentRunsFingerprint(gradingBody.runs ?? [], evaluatorBody.runs ?? []);
        const changed = runFingerprintRef.current !== null && fingerprint !== runFingerprintRef.current;
        runFingerprintRef.current = fingerprint;
        return changed;
      }
    } catch {
      // Keep the last known runs if the sidecar file is temporarily unreadable.
    }
    return false;
  }, []);

  const refreshAssignments = useCallback(async () => {
    setRefreshing(true);
    try { await loadGradingRuns(); await loadAssignments(); }
    finally { if (mountedRef.current) setRefreshing(false); }
  }, [loadAssignments, loadGradingRuns]);

  const applyImportBundle = useCallback((bundle: DroppedAssignmentBundle) => {
    setImportResult(null);
    if (bundle.files.length === 0) {
      setImportFiles([]);
      setImportError("请选择 zip 或试题文件");
      return;
    }
    setImportFiles(bundle.files);
    setImportError(null);
    if (bundle.rootFolderName) {
      setImportTitle((current) => (current.trim() ? current : bundle.rootFolderName!));
    }
  }, []);

  const handleImportDragEnter = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (importing || !Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    importDragDepthRef.current += 1;
    setImportDragOver(true);
  }, [importing]);

  const handleImportDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (importing || !Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setImportDragOver(true);
  }, [importing]);

  const handleImportDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    importDragDepthRef.current = Math.max(0, importDragDepthRef.current - 1);
    if (importDragDepthRef.current === 0) setImportDragOver(false);
  }, []);

  const handleImportDrop = useCallback(async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    importDragDepthRef.current = 0;
    setImportDragOver(false);
    if (importing || importScanning) return;
    setImportDropSettling(true);
    if (importDropSettleTimerRef.current !== null) window.clearTimeout(importDropSettleTimerRef.current);
    importDropSettleTimerRef.current = window.setTimeout(() => {
      importDropSettleTimerRef.current = null;
      if (mountedRef.current) setImportDropSettling(false);
    }, 320);
    setImportScanning(true);
    setImportError(null);
    try {
      const bundle = await extractDroppedAssignmentFiles(event.dataTransfer);
      if (mountedRef.current) applyImportBundle(bundle);
    } catch (reason) {
      if (mountedRef.current) {
        setImportError(reason instanceof Error ? reason.message : "读取拖入的文件夹失败，请重试");
      }
    } finally {
      if (mountedRef.current) setImportScanning(false);
    }
  }, [applyImportBundle, importScanning, importing]);

  const submitImport = useCallback(async () => {
    if (!importTitle.trim()) {
      setImportError("请填写作业标题");
      return;
    }
    if (importFiles.length === 0) {
      setImportError("请选择 zip 或试题文件");
      return;
    }
    setImporting(true);
    setImportError(null);
    try {
      let snapshot: unknown | null = null;
      const prewarmed = importPreflightRef.current;
      if (prewarmed && Date.now() - prewarmed.startedAt < 45_000) {
        snapshot = await prewarmed.promise;
      }
      if (!snapshot) {
        const preflightResponse = await fetch("/api/grading/settings", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
          signal: AbortSignal.timeout(30_000),
        });
        const preflight = await preflightResponse.json();
        if (!preflightResponse.ok) throw new Error(preflight.error || "请先检查设置 → 批改工作的模型配置");
        snapshot = preflight.snapshot;
      }
      importPreflightRef.current = null;
      const form = new FormData();
      form.append("title", importTitle.trim());
      if (importClassId) form.append("class_id", importClassId);
      if (importFolderId) form.append("folder_id", importFolderId);
      importFiles.forEach((item) => {
        form.append("files", item.file, item.relativePath);
        form.append("relative_paths", item.relativePath);
      });
      const response = await fetch("/api/student-assignments", { method: "POST", body: form });
      const body = await response.json() as AssignmentImportResponse & { error?: unknown; detail?: unknown };
      if (!response.ok) throw new Error(apiErrorMessage(body, `导入失败（HTTP ${response.status}）`));
      const adapterResponse = await fetch("/api/adapter/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assignmentId: body.assignment_id,
          modelSnapshot: snapshot,
        }),
      });
      const adapterBody = await adapterResponse.json() as { error?: string };
      if (!adapterResponse.ok) throw new Error(adapterBody.error || `Adapter HTTP ${adapterResponse.status}`);
      setImportResult(body);
      setImportFiles([]);
      if (importInputRef.current) importInputRef.current.value = "";
      if (importFolderId) {
        setOpenFolderIds((current) => {
          const next = new Set(current);
          next.add(importFolderId);
          return next;
        });
      }
      setImportClosing(false);
      setImportOpen(false);
      await loadAssignments();
      if (body.assignment_id) await loadDetail(body.assignment_id);
    } catch (reason) {
      setImportError(reason instanceof Error ? reason.message : "作业导入失败");
    } finally {
      setImporting(false);
    }
  }, [importClassId, importFiles, importFolderId, importTitle, loadAssignments, loadDetail]);

  useEffect(() => {
    if (!searchOpen) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus({ preventScroll: true });
    }, 45);
    return () => window.clearTimeout(timer);
  }, [searchOpen]);

  useEffect(() => {
    mountedRef.current = true;
    void refreshAssignments();
    return () => {
      mountedRef.current = false;
      if (importDropSettleTimerRef.current !== null) {
        window.clearTimeout(importDropSettleTimerRef.current);
        importDropSettleTimerRef.current = null;
      }
    };
  }, [refreshAssignments]);

  useEffect(() => {
    const sync = () => { if (document.visibilityState === "visible") void refreshAssignments(); };
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("online", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("online", sync);
    };
  }, [refreshAssignments]);

  useEffect(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(PROCESSING_FAILURE_HISTORY_KEY) || "[]");
      setShownFailureKeys(new Set(Array.isArray(stored) ? stored.filter((item): item is string => typeof item === "string") : []));
    } catch {
      setShownFailureKeys(new Set());
    } finally {
      setFailureHistoryReady(true);
    }
  }, []);

  useEffect(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(OPEN_FOLDERS_STORAGE_KEY) || "[]");
      setOpenFolderIds(new Set(Array.isArray(stored) ? stored.filter((item): item is string => typeof item === "string") : []));
    } catch {
      setOpenFolderIds(new Set());
    } finally {
      setOpenFoldersLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!openFoldersLoaded) return;
    try {
      window.localStorage.setItem(OPEN_FOLDERS_STORAGE_KEY, JSON.stringify([...openFolderIds]));
    } catch {
      // Ignore storage failures in restricted browser contexts.
    }
  }, [openFolderIds, openFoldersLoaded]);

  useEffect(() => {
    if (!activeCardMenuId && !moveMenuAssignmentId && !activeFolderMenuId) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".assignment-card-menu, .assignment-card-menu-trigger, .assignment-move-menu, .assignment-move-trigger, .assignment-folder-menu, .assignment-folder-menu-trigger")) {
        return;
      }
      setActiveCardMenuId(null);
      setMoveMenuAssignmentId(null);
      setActiveFolderMenuId(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveCardMenuId(null);
        setMoveMenuAssignmentId(null);
        setActiveFolderMenuId(null);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeCardMenuId, activeFolderMenuId, moveMenuAssignmentId]);

  const gradingRunning = Object.values(gradingRuns).some((run) => run.running);
  const evaluatorRunning = Object.values(evaluatorRuns).some((run) => run.running);
  const waitingForReconnect = [...Object.values(gradingRuns), ...Object.values(evaluatorRuns)]
    .some((run) => run.status === "waiting_for_reconnect");
  const waitingForObserver = (data?.assignments ?? []).some((item) => (
    item.status === "graded" && Boolean(gradingRuns[item.id]) && !evaluatorRuns[item.id]
  ));
  const processingActive = gradingRunning || evaluatorRunning || waitingForObserver || waitingForReconnect
    || (data?.assignments ?? []).some((item) => ["draft", "ungraded", "grading"].includes(item.status));

  useEffect(() => {
    let polling = false;
    const timer = window.setInterval(async () => {
      if (polling || document.visibilityState !== "visible") return;
      polling = true;
      try {
        const changed = await loadGradingRuns();
        if (mountedRef.current) await loadAssignments({ background: true, refreshReport: changed });
      } finally { polling = false; }
    }, processingActive ? 4000 : 30000);
    return () => window.clearInterval(timer);
  }, [processingActive, loadGradingRuns, loadAssignments]);

  const processingFailures = useMemo(() => [
    ...Object.values(gradingRuns),
    ...Object.values(evaluatorRuns),
  ]
    .filter((run) => (run.status === "failed" || run.status === "waiting_for_reconnect") && run.error)
    .sort((left, right) => (right.failedAt || right.startedAt).localeCompare(left.failedAt || left.startedAt)), [evaluatorRuns, gradingRuns]);

  const latestProcessingFailure = processingFailures[0] ?? null;

  const displayableProcessingFailures = useMemo(() => {
    if (!data) return [];
    const archivedIds = new Set(data.assignments.filter((item) => item.status === "archived").map((item) => item.id));
    return processingFailures.filter((run) => !archivedIds.has(run.assignmentId));
  }, [data, processingFailures]);

  useEffect(() => {
    if (!latestProcessingFailure) return;
    const failureKey = processingFailureKey(latestProcessingFailure);
    if (handledFailureRef.current === failureKey) return;
    handledFailureRef.current = failureKey;
    void loadAssignments();
  }, [latestProcessingFailure, loadAssignments]);

  useEffect(() => {
    if (!failureHistoryReady || !data) return;
    if (visibleProcessingFailure) {
      const archived = data.assignments.some((item) => (
        item.id === visibleProcessingFailure.assignmentId && item.status === "archived"
      ));
      if (archived) setVisibleProcessingFailure(null);
      return;
    }
    const nextFailure = displayableProcessingFailures.find((run) => !shownFailureKeys.has(processingFailureKey(run)));
    if (!nextFailure) return;
    const nextKey = processingFailureKey(nextFailure);
    setVisibleProcessingFailure(nextFailure);
    setShownFailureKeys((current) => {
      const next = new Set(current);
      next.add(nextKey);
      try {
        window.localStorage.setItem(PROCESSING_FAILURE_HISTORY_KEY, JSON.stringify([...next].slice(-100)));
      } catch {
        // The current page still shows the notice when persistent browser storage is unavailable.
      }
      return next;
    });
  }, [data, displayableProcessingFailures, failureHistoryReady, shownFailureKeys, visibleProcessingFailure]);

  const folders = useMemo(() => data?.folders ?? [], [data?.folders]);

  const {
    hasFolders,
    isFiltering,
    filteredAssignments,
    folderGroups,
    uncategorized,
  } = useMemo(
    () => groupAssignmentsByFolder(data?.assignments ?? [], folders, { query, status }),
    [data?.assignments, folders, query, status],
  );

  useEffect(() => {
    if (!selectedId || !data?.assignments) return;
    const selected = data.assignments.find((item) => item.id === selectedId);
    if (!selected?.folder_id) return;
    const folderId = selected.folder_id;
    setOpenFolderIds((current) => (current.has(folderId) ? current : new Set(current).add(folderId)));
  }, [data?.assignments, selectedId]);

  const toggleFolder = useCallback((folderId: string) => {
    setOpenFolderIds((current) => {
      const next = new Set(current);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  }, []);

  const renderAssignmentCard = (item: AssignmentSummaryItem) => {
    const cardMenuOpen = activeCardMenuId === item.id;
    const moveMenuOpen = cardMenuOpen && moveMenuAssignmentId === item.id;
    const isMoving = movingAssignmentId === item.id;
    const hasGradingRun = Boolean(gradingRuns[item.id]);
    return (
      <div
        key={item.id}
        className="assignment-index-card"
        aria-current={!creatingFolder && selectedId === item.id ? "true" : undefined}
        data-menu-open={cardMenuOpen ? "true" : undefined}
      >
        <div className="assignment-index-card-row">
          <button
            type="button"
            className="assignment-index-card-main"
            onClick={() => {
              setCreatingFolder(false);
              if (selectedIdRef.current !== item.id && sessionView?.visible) onSessionNavigation?.(null);
              void loadDetail(item.id);
            }}
          >
            <span className="assignment-index-card-title-row">
              <strong>{item.title}</strong>
              {item.status !== "graded" && (
                <span className={`assignment-status assignment-status-${item.status}`}>{STATUS_LABELS[item.status]}</span>
              )}
            </span>
            <span className="assignment-index-meta-drawer">
              <span className="assignment-index-meta-drawer-inner">
                <span className="assignment-index-meta">
                  <span className="assignment-index-meta-primary">
                    {item.class_name} · {item.completed_count}/{item.student_count} 已交
                  </span>
                  <span
                    className="assignment-index-meta-date"
                    title={`${formatDate(item.published_at ?? item.created_at, true)} 提交`}
                  >
                    {formatCardDate(item.published_at ?? item.created_at)}
                  </span>
                </span>
              </span>
            </span>
          </button>
          <button
            type="button"
            className="assignment-card-menu-trigger"
            title="更多操作"
            aria-label={`${item.title}更多操作`}
            aria-haspopup="menu"
            aria-expanded={cardMenuOpen}
            onClick={(event) => {
              event.stopPropagation();
              setActiveFolderMenuId(null);
              setMoveMenuAssignmentId(null);
              setActiveCardMenuId((current) => current === item.id ? null : item.id);
            }}
          >
            <UiIcon icon={LucideEllipsis} size={15} aria-hidden="true" />
          </button>
        </div>
        {cardMenuOpen && (
          <div className="assignment-card-menu" role="menu" aria-label={`${item.title}操作菜单`}>
            {!moveMenuOpen ? (
              <>
                {hasGradingRun && (
                  <button
                    type="button"
                    role="menuitem"
                    className="assignment-card-menu-item is-accent"
                    onClick={() => {
                      setActiveCardMenuId(null);
                      setMoveMenuAssignmentId(null);
                      navigateToAssignmentSession(item.id);
                    }}
                  >
                    <UiIcon icon={LucideClipboardCheck} size={13} aria-hidden="true" />
                    <span className="assignment-move-menu-label">批改会话</span>
                  </button>
                )}
                {hasFolders && (
                  <button
                    type="button"
                    role="menuitem"
                    className="assignment-card-menu-item"
                    disabled={isMoving}
                    onClick={() => setMoveMenuAssignmentId(item.id)}
                  >
                    <UiIcon icon={LucideFolderInput} size={13} aria-hidden="true" />
                    <span className="assignment-move-menu-label">{isMoving ? "移动中…" : "移动"}</span>
                    <UiIcon icon={LucideChevronRight} size={13} className="assignment-card-menu-chevron" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="assignment-card-menu-item"
                  disabled={archivingId === item.id}
                  onClick={() => {
                    setActiveCardMenuId(null);
                    setMoveMenuAssignmentId(null);
                    if (item.status === "archived") void setAssignmentStatus(item.id, "ungraded");
                    else requestArchive(item.id, item.title);
                  }}
                >
                  <UiIcon icon={LucideArchive} size={13} aria-hidden="true" />
                  <span className="assignment-move-menu-label">{item.status === "archived" ? "取消归档" : "归档作业"}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="assignment-card-menu-back"
                  onClick={() => setMoveMenuAssignmentId(null)}
                >
                  <UiIcon icon={LucideChevronLeft} size={13} aria-hidden="true" />
                  <span>移动到文件夹</span>
                </button>
                <div className="assignment-move-menu-divider" role="separator" />
                {folders.map((folder) => {
                  const isCurrent = item.folder_id === folder.id;
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isCurrent}
                      disabled={isMoving}
                      onClick={() => {
                        if (isCurrent) {
                          setMoveMenuAssignmentId(null);
                          setActiveCardMenuId(null);
                          return;
                        }
                        void moveAssignmentToFolder(item.id, folder.id);
                      }}
                    >
                      <UiIcon icon={LucideFolderClosed} size={13} aria-hidden="true" />
                      <span className="assignment-move-menu-label">{folder.name}</span>
                      {isCurrent && <UiIcon icon={LucideCheck} size={13} className="assignment-move-menu-check" aria-hidden="true" />}
                    </button>
                  );
                })}
                <div className="assignment-move-menu-divider" role="separator" />
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={!item.folder_id}
                  disabled={isMoving}
                  onClick={() => {
                    if (!item.folder_id) {
                      setMoveMenuAssignmentId(null);
                      setActiveCardMenuId(null);
                      return;
                    }
                    void moveAssignmentToFolder(item.id, null);
                  }}
                >
                  <span className="assignment-move-menu-label">未分类</span>
                  {!item.folder_id && <UiIcon icon={LucideCheck} size={13} className="assignment-move-menu-check" aria-hidden="true" />}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const hasWorkspace = !error && !(loading && !data) && !(data?.assignments.length === 0 && folders.length === 0);
  const showingSession = sessionView !== null && sessionView.assignmentId === detail?.assignment.id && sessionView.visible;

  return (
    <section
      ref={workspaceContainerRef}
      className={`assignment-center${hasWorkspace ? " is-paper-workspace" : ""}`}
      aria-labelledby="assignment-center-title"
    >
      {!hasWorkspace && (
        <header className="assignment-center-header">
          <div className="assignment-center-title-block">
            {sidebarToggle}
            <h1 id="assignment-center-title">试题</h1>
          </div>
          <div className="assignment-header-actions">
            <button className="assignment-import-button" type="button" onClick={() => void openImport()}>
              <UiIcon icon={LucideUpload} aria-hidden="true" />
              导入作业
            </button>
          </div>
        </header>
      )}

      {visibleProcessingFailure && (
        <div className="assignment-grading-failure" role="alert">
          <div>
            <strong>{visibleProcessingFailure.title || "作业"}{visibleProcessingFailure.status === "waiting_for_reconnect" ? "将在服务重连后继续" : "自动处理失败"}</strong>
            <span>{visibleProcessingFailure.error}</span>
          </div>
          <button type="button" aria-label="关闭这条失败提醒" onClick={() => setVisibleProcessingFailure(null)}><UiIcon icon={LucideX} size={14} /></button>
        </div>
      )}

      {error ? (
        <div className="assignment-state assignment-state-error" role="alert">
          <span className="assignment-state-mark"><UiIcon icon={LucideTriangleAlert} size={12} /></span>
          <div><h2>暂时无法读取作业数据</h2><p>{error}</p></div>
          <button type="button" onClick={() => void refreshAssignments()} disabled={refreshing}>重试</button>
        </div>
      ) : loading && !data ? (
        <div className="assignment-state" role="status"><span className="assignment-loader" /><div><h2>正在连接学习数据库</h2><p>汇总作业与提交记录…</p></div></div>
      ) : data?.assignments.length === 0 && folders.length === 0 ? (
        <div className="assignment-empty">
          <div className="assignment-empty-illustration" aria-hidden="true"><span /><span /><span /></div>
          <h2>暂无作业数据</h2>
          <p>PostgreSQL 已连接。导入作业后会显示为「未批改」；批改完成后更新为「完成批改」。</p>
          <div className="assignment-header-actions">
            <button type="button" onClick={() => void openImport()}>导入作业</button>
            <button type="button" onClick={() => void loadAssignments()}>重新检查</button>
          </div>
        </div>
      ) : (
        <div
          ref={indexResizer.panelRef}
          className="assignment-workspace"
          style={{ "--assignment-index-width": `${indexResizer.width}px` } as CSSProperties}
        >
          <aside id="assignment-index-sidebar" className="assignment-index" aria-label="作业列表">
            <header className="assignment-index-header">
              <div className="assignment-center-title-block">
                {sidebarToggle}
                <h1 id="assignment-center-title">试题</h1>
              </div>
              <div className="assignment-index-header-actions">
                <button
                  className="assignment-header-icon-button assignment-header-import-button"
                  type="button"
                  onClick={() => void openImport()}
                  title="导入作业"
                  aria-label="导入作业"
                >
                  <UiIcon icon={LucideUpload} size={16} strokeWidth={2.1} aria-hidden="true" />
                </button>
                <button
                  className="assignment-header-icon-button"
                  type="button"
                  onClick={() => {
                    if (searchOpen) {
                      setSearchOpen(false);
                      setQuery("");
                    } else {
                      setSearchOpen(true);
                    }
                  }}
                  title={searchOpen ? "关闭搜索" : "搜索作业、班级或文件夹"}
                  aria-label={searchOpen ? "关闭搜索" : "搜索作业、班级或文件夹"}
                  aria-expanded={searchOpen}
                  aria-controls="assignment-sidebar-search"
                >
                  <UiIcon icon={LucideSearch} size={15} aria-hidden="true" />
                </button>
              </div>
            </header>
            <div
              id="assignment-sidebar-search"
              className="assignment-search-drawer"
              data-open={searchOpen ? "true" : "false"}
              aria-hidden={!searchOpen}
            >
              <div className="assignment-search-drawer-inner">
                <div className="assignment-index-toolbar">
                  <div className="assignment-index-filter-row">
                    <label className="assignment-search">
                      <UiIcon icon={LucideSearch} aria-hidden="true" />
                      <input
                        ref={searchInputRef}
                        tabIndex={searchOpen ? 0 : -1}
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.preventDefault();
                            setQuery("");
                            setSearchOpen(false);
                          }
                        }}
                        placeholder="搜索作业、班级或文件夹"
                        aria-label="搜索作业、班级或文件夹"
                      />
                      <button
                        type="button"
                        className="assignment-search-close"
                        tabIndex={searchOpen ? 0 : -1}
                        aria-label="关闭搜索"
                        title="关闭搜索"
                        onClick={() => {
                          setQuery("");
                          setSearchOpen(false);
                        }}
                      >
                        <UiIcon icon={LucideX} size={13} aria-hidden="true" />
                      </button>
                    </label>
                  </div>
                </div>
              </div>
            </div>

            {folderError && (
              <div className="assignment-folder-error" role="alert">
                <span>{folderError}</span>
                <button type="button" aria-label="关闭提示" onClick={() => setFolderError(null)}>
                  <UiIcon icon={LucideX} size={12} aria-hidden="true" />
                </button>
              </div>
            )}

            <div ref={indexListRef} className={`assignment-index-list${hasFolders ? " has-folders" : ""}`}>
              <div className="minerva-project-heading assignment-project-heading">
                <span>项目</span>
                <button
                  type="button"
                  title="新建项目"
                  aria-label="新建项目"
                  aria-pressed={creatingFolder}
                  onClick={() => {
                    setFolderError(null);
                    setActiveCardMenuId(null);
                    setActiveFolderMenuId(null);
                    setMoveMenuAssignmentId(null);
                    setCreatingFolder((value) => !value);
                  }}
                >
                  <UiIcon icon={LucidePlus} size={16} aria-hidden="true" />
                </button>
              </div>
              {hasFolders ? (
                <>
                  {folderGroups.map(({ folder, assignments: folderAssignments }) => {
                    const isOpen = isFiltering || openFolderIds.has(folder.id);
                    const isMenuOpen = activeFolderMenuId === folder.id;
                    const isRenaming = renamingFolderId === folder.id;
                    const totalInFolder = (data?.assignments ?? []).filter((item) => item.folder_id === folder.id).length;
                    return (
                      <div key={folder.id} className="assignment-folder-group">
                        <div className="assignment-folder-row">
                          <button
                            type="button"
                            className="assignment-folder-toggle"
                            aria-expanded={isOpen}
                            aria-controls={`assignment-folder-${folder.id}`}
                            title={folder.name}
                            onClick={() => toggleFolder(folder.id)}
                          >
                            <UiIcon icon={isOpen ? LucideFolderOpen : LucideFolderClosed} size={16} className="assignment-folder-icon" aria-hidden="true" />
                            <span className="assignment-folder-name">{folder.name}</span>
                          </button>
                          <button
                            type="button"
                            className="assignment-folder-icon-button"
                            title={`导入作业到「${folder.name}」`}
                            aria-label={`导入作业到${folder.name}`}
                            onClick={() => void openImport(folder.id)}
                          >
                            <UiIcon icon={LucidePlus} size={15} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="assignment-folder-icon-button assignment-folder-menu-trigger"
                            aria-label={`${folder.name}菜单`}
                            aria-expanded={isMenuOpen}
                            onClick={() => {
                              setActiveCardMenuId(null);
                              setMoveMenuAssignmentId(null);
                              setActiveFolderMenuId((current) => current === folder.id ? null : folder.id);
                            }}
                          >
                            <UiIcon icon={LucideEllipsis} size={15} aria-hidden="true" />
                          </button>
                        </div>

                        {isMenuOpen && (
                          <div className="assignment-folder-menu" role="menu">
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setActiveFolderMenuId(null);
                                setFolderError(null);
                                setRenamingFolderId(folder.id);
                                setRenameFolderValue(folder.name);
                              }}
                            >
                              重命名
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="is-danger"
                              disabled={folderBusy}
                              onClick={() => {
                                setActiveFolderMenuId(null);
                                setDeleteFolderPrompt({ id: folder.id, name: folder.name, count: totalInFolder });
                              }}
                            >
                              删除文件夹
                            </button>
                          </div>
                        )}

                        {isRenaming && (
                          <form
                            className="assignment-folder-rename"
                            onSubmit={(event) => {
                              event.preventDefault();
                              void renameFolder(folder.id);
                            }}
                          >
                            <input
                              aria-label="文件夹名称"
                              autoFocus
                              maxLength={120}
                              value={renameFolderValue}
                              onChange={(event) => setRenameFolderValue(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Escape") {
                                  setRenamingFolderId(null);
                                  setRenameFolderValue("");
                                }
                              }}
                            />
                            <button type="submit" disabled={folderBusy}>保存</button>
                            <button type="button" onClick={() => { setRenamingFolderId(null); setRenameFolderValue(""); }}>取消</button>
                          </form>
                        )}

                        <AnimatedCollapse open={isOpen} id={`assignment-folder-${folder.id}`}>
                          <div className="assignment-folder-children">
                            {folderAssignments.length > 0 ? (
                              <AssignmentSlidingList
                                selectedId={creatingFolder ? null : selectedId}
                                orderKey={folderAssignments.map((item) => item.id).join(",")}
                                open={isOpen}
                              >
                                {folderAssignments.map(renderAssignmentCard)}
                              </AssignmentSlidingList>
                            ) : (
                              <div className="assignment-folder-empty">
                                <span>暂无作业</span>
                              </div>
                            )}
                          </div>
                        </AnimatedCollapse>
                      </div>
                    );
                  })}

                  {uncategorized.length > 0 && (
                    <div className="assignment-uncategorized-section">
                      <div className="assignment-uncategorized-heading">未分类</div>
                      <AssignmentSlidingList
                        selectedId={creatingFolder ? null : selectedId}
                        orderKey={uncategorized.map((item) => item.id).join(",")}
                      >
                        {uncategorized.map(renderAssignmentCard)}
                      </AssignmentSlidingList>
                    </div>
                  )}

                  {folderGroups.length === 0 && uncategorized.length === 0 && (
                    <p className="assignment-filter-empty">没有符合筛选条件的作业。</p>
                  )}
                </>
              ) : (
                <>
                  {filteredAssignments.length > 0 && (
                    <AssignmentSlidingList
                      selectedId={creatingFolder ? null : selectedId}
                      orderKey={filteredAssignments.map((item) => item.id).join(",")}
                    >
                      {filteredAssignments.map(renderAssignmentCard)}
                    </AssignmentSlidingList>
                  )}
                  {filteredAssignments.length === 0 && <p className="assignment-filter-empty">没有符合筛选条件的作业。</p>}
                </>
              )}
            </div>
          </aside>

          <div
            {...indexResizer.separatorProps}
            aria-controls="assignment-index-sidebar"
            className={`panel-resize-handle assignment-index-resize-handle${indexResizer.isResizing ? " is-resizing" : ""}`}
            data-resize-handle="assignment-sidebar"
            title="拖动调节宽度，双击或按 Enter 恢复默认"
          />

          <main className="assignment-detail">
            {creatingFolder ? (
              <div className="assignment-detail-sheet assignment-project-create-sheet">
                <WorkbenchProjectStartPage
                  onCancel={() => setCreatingFolder(false)}
                  onCreated={handleFolderCreated}
                />
              </div>
            ) : detailLoading ? (
              <div className="assignment-detail-loading" role="status"><span className="assignment-loader" />正在读取学生提交…</div>
            ) : detail ? (
              <div key={detail.assignment.id} className={`assignment-detail-sheet${showingSession ? " is-session-view" : ""}`}>
                <AssignmentSummary
                  assignmentId={detail.assignment.id}
                  title={detail.assignment.title}
                  completionRate={detail.assignment.completion_rate}
                  fallbackScoreRate={detail.assignment.average_score == null || !detail.assignment.max_score ? null : detail.assignment.average_score / detail.assignment.max_score}
                  refreshKey={reportRefreshKey}
                  headerAction={
                    <button
                      type="button"
                      className={`assignment-view-swap-button${showingSession ? " is-session" : ""}`}
                      title={showingSession ? "切换到批改结果" : "切换到批改会话"}
                      aria-label={showingSession ? "切换到批改结果" : "切换到批改会话"}
                      aria-pressed={showingSession}
                      onClick={() => {
                        if (showingSession) {
                          setSessionView({ ...sessionView, visible: false });
                          onSessionNavigation?.(null);
                        } else navigateToAssignmentSession(detail.assignment.id);
                      }}
                    >
                      <UiIcon icon={LucideArrowLeftRight} size={16} strokeWidth={1.9} aria-hidden="true" />
                    </button>
                  }
                  sessionTitle={showingSession ? sessionView.title : null}
                  sessionView={showingSession ? (
                    <AssignmentWorkbench
                      assignmentId={detail.assignment.id}
                      key={sessionView.forkSessionId ?? detail.assignment.id}
                      initialShowProcess={initialShowProcess}
                      onShortcutSessionChange={onShortcutSessionChange}
                      onToolPresetControlChange={onToolPresetControlChange}
                      forkSessionId={sessionView.forkSessionId}
                      renderProcessShortcut={renderProcessShortcut ? (control) => renderProcessShortcut(control, () => setRecordsAssignmentId(detail.assignment.id)) : undefined}
                      onSessionTitleChange={updateAssignmentSessionTitle}
                      onForkCreated={({ assignmentId, sessionId }) => {
                        setSessionView((current) => current?.assignmentId === assignmentId
                          ? { ...current, forkSessionId: sessionId, title: null }
                          : current);
                      }}
                    />
                  ) : null}
                />
                {!showingSession && (
                  <footer className="assignment-data-note"><span aria-hidden="true">i</span>页面显示数据库中的客观记录；教师结论与高风险操作仍需人工确认。</footer>
                )}
              </div>
            ) : (
              <div className="assignment-detail-loading">从左侧选择一份作业查看学生数据。</div>
            )}
          </main>
        </div>
      )}

      {recordsAssignmentId && recordsAssignmentId === detail?.assignment.id && (
        <AssignmentSessionRecords
          key={recordsAssignmentId}
          assignmentId={recordsAssignmentId}
          onClose={() => setRecordsAssignmentId(null)}
          onOpen={(forkSessionId) => {
            setRecordsAssignmentId(null);
            navigateToAssignmentSession(recordsAssignmentId, forkSessionId);
          }}
          onAssignmentMoved={() => { void loadAssignments({ background: true }); }}
          onRecordArchived={(forkSessionId) => {
            if (showingSession && (sessionView.forkSessionId ?? null) === forkSessionId) onSessionNavigation?.(null);
            setSessionView((current) => current?.assignmentId === recordsAssignmentId
              && (current.forkSessionId ?? null) === forkSessionId ? null : current);
          }}
        />
      )}

      {archivePrompt && (
        <div
          className="assignment-confirm-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !archivingId) setArchivePrompt(null);
          }}
        >
          <div className="assignment-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="archive-assignment-title">
            <h2 id="archive-assignment-title">归档这份作业？</h2>
            <p className="assignment-confirm-lead">{archivePrompt.title}</p>
            <p className="assignment-confirm-copy">归档后当前列表不再显示。记录仍保存在数据库中，可在「已归档」里随时查看。</p>
            <div className="assignment-confirm-actions">
              <button type="button" className="assignment-confirm-secondary" disabled={Boolean(archivingId)} onClick={() => setArchivePrompt(null)}>取消</button>
              <button type="button" className="assignment-confirm-primary" disabled={Boolean(archivingId)} onClick={() => void setAssignmentStatus(archivePrompt.id, "archived")}>
                {archivingId ? "归档中…" : "归档"}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteFolderPrompt && (
        <div
          className="assignment-confirm-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !folderBusy) setDeleteFolderPrompt(null);
          }}
        >
          <div className="assignment-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-folder-title">
            <h2 id="delete-folder-title">删除这个文件夹？</h2>
            <p className="assignment-confirm-lead">{deleteFolderPrompt.name}</p>
            <p className="assignment-confirm-copy">
              {deleteFolderPrompt.count > 0
                ? `仅删除文件夹本身，其中的 ${deleteFolderPrompt.count} 份作业将回到「未分类」，所有批改记录都会完整保留。`
                : "仅删除文件夹本身，不会影响数据库中的任何作业与批改记录。"}
            </p>
            <div className="assignment-confirm-actions">
              <button type="button" className="assignment-confirm-secondary" disabled={folderBusy} onClick={() => setDeleteFolderPrompt(null)}>取消</button>
              <button type="button" className="assignment-confirm-primary" disabled={folderBusy} onClick={() => void deleteFolder(deleteFolderPrompt.id)}>
                {folderBusy ? "删除中…" : "删除文件夹"}
              </button>
            </div>
          </div>
        </div>
      )}

      {importOpen && (
        <div
          className="student-modal-backdrop assignment-import-backdrop"
          data-closing={importClosing ? "" : undefined}
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget && !importing) requestCloseImport(); }}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            importDragDepthRef.current = 0;
            setImportDragOver(false);
          }}
        >
          <div
            className={`student-modal assignment-import-modal${importDragOver ? " is-drag-over" : ""}${importDropSettling ? " is-dropped" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="import-assignment-title"
            inert={importClosing}
            onDragEnter={handleImportDragEnter}
            onDragOver={handleImportDragOver}
            onDragLeave={handleImportDragLeave}
            onDrop={(event) => void handleImportDrop(event)}
            onTransitionEnd={(event) => {
              if (importClosing && event.target === event.currentTarget && event.propertyName === "transform") {
                setImportOpen(false);
                setImportClosing(false);
              }
            }}
          >
            <div className="assignment-import-veil" aria-hidden="true">
              <div className="assignment-import-veil-inner">
                <div className="assignment-import-sheet-stack">
                  <span />
                  <span />
                  <span>
                    <UiIcon icon={LucideUpload} size={18} aria-hidden="true" />
                  </span>
                </div>
                <strong className="assignment-import-veil-title">松手放入作业</strong>
              </div>
            </div>
            <div className="student-modal-header">
              <div>
                <h2 id="import-assignment-title">导入作业</h2>
              </div>
              <button type="button" onClick={requestCloseImport} aria-label="关闭" disabled={importing}>
                <UiIcon icon={LucideX} aria-hidden="true" />
              </button>
            </div>
            <div className="student-modal-body">
              <div className="assignment-import-form">
                <label>
                  <span>作业标题</span>
                  <input value={importTitle} onChange={(event) => setImportTitle(event.target.value)} placeholder="例如：函数定义域 9月4日" maxLength={240} />
                </label>
                <label>
                  <span>班级</span>
                  <select value={importClassId} onChange={(event) => setImportClassId(event.target.value)} aria-label="选择班级">
                    {classes.length === 0 && <option value="">暂无班级</option>}
                    {classes.map((item) => (
                      <option key={item.id} value={item.id}>{item.name} · {item.student_count} 人</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>文件夹</span>
                  <select value={importFolderId} onChange={(event) => setImportFolderId(event.target.value)} aria-label="选择文件夹">
                    <option value="">未分类</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>{folder.name}</option>
                    ))}
                  </select>
                </label>
                <input
                  ref={importInputRef}
                  type="file"
                  hidden
                  multiple
                  accept=".zip,.pdf,.jpg,.jpeg,.png,.webp,.gif,application/zip,application/pdf,image/*"
                  onChange={(event) => {
                    applyImportBundle(bundleFromInputFiles(event.target.files));
                    event.target.value = "";
                  }}
                />
                <button
                  type="button"
                  className={`student-import-drop assignment-import-drop${importDragOver ? " is-drag-over" : ""}`}
                  onClick={() => importInputRef.current?.click()}
                  disabled={importing || importScanning}
                >
                  <span>
                    <UiIcon icon={LucideUpload} aria-hidden="true" />
                  </span>
                  <strong>{importFiles.length ? `已选择 ${importFiles.length} 个文件` : "选择 zip、照片或 PDF"}</strong>
                  <small>答卷可用学号、姓名或「学号_姓名」命名，识别到的新学生会加入所选班级。</small>
                </button>
                {importError && <p className="assignment-import-error" role="alert">{importError}</p>}
                {importResult && (
                  <div className="assignment-import-summary">
                    <strong>已导入 {importResult.imported_students} 名学生到「{importResult.title}」</strong>
                    {importResult.unmatched.length > 0
                      ? <span>未匹配 {importResult.unmatched.length} 个文件：{importResult.unmatched.map((item) => item.filename).join("、")}</span>
                      : <span>全部文件已匹配。分数仍为空，等待后续批改。</span>}
                  </div>
                )}
              </div>
            </div>
            <div className="student-modal-footer">
              <button className="student-secondary-button" type="button" onClick={requestCloseImport} disabled={importing}>关闭</button>
              <button className="student-primary-button" type="button" onClick={() => void submitImport()} disabled={importing}>
                {importing ? "导入中…" : "导入作业"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
