"use client";

import { ArrowDown as LucideArrowDown, ArrowUp as LucideArrowUp, Bot as LucideBot, Check as LucideCheck, Copy as LucideCopy, Ellipsis as LucideEllipsis, Gauge as LucideGauge, GitBranch as LucideGitBranch, PanelLeftClose as LucidePanelLeftClose, PanelLeftOpen as LucidePanelLeftOpen, PanelRightClose as LucidePanelRightClose, PanelRightOpen as LucidePanelRightOpen, RotateCcw as LucideRotateCcw, ShieldAlert as LucideShieldAlert, X as LucideX } from "lucide-react";
import { UiIcon } from "./UiIcon";
import { ArrowLeft, ArrowRight, MessageSquare, NotebookPen, Search, Settings as LucideSettings, UsersRound } from "lucide-react";

import { useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useGlobalKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { SessionSidebar } from "./SessionSidebar";
import { SessionTopBarTitle, sessionTopBarRowStyle, TOP_BAR_ROW_HEIGHT } from "./SessionTopBarTitle";
import { ChatWindow } from "./ChatWindow";
import { StudentCenter } from "./StudentCenter";
import { StudentAssignments } from "./StudentAssignments";
import type { WorkbenchProcessControl, WorkbenchShortcutSession } from "./AssignmentWorkbench";
import { AssignmentSessionRecords } from "./AssignmentSessionRecords";
import { ProjectStartPage } from "./ProjectStartPage";
import type { ProjectView } from "./ProjectNavigation";
import { StartupSplash } from "./StartupSplash";
import { FileViewer } from "./FileViewer";
import { TabBar, type Tab } from "./TabBar";
import { openFileTab, saveFileViewerState } from "./file-tab-state";
import { SettingsPanel } from "./SettingsPanel";
import { ProjectTrustDialog } from "./ProjectTrustDialog";
import { BranchNavigator, hasSessionBranches } from "./BranchNavigator";
import { AgentSessionPanel } from "./AgentSessionPanel";
import { ShortcutOrb } from "./ShortcutOrb";
import { DesktopChatSearch, DesktopWorkspaceFiles } from "./DesktopWorkspacePanels";
import { DesktopWindowChrome } from "./DesktopWindowChrome";
import { useTheme } from "@/hooks/useTheme";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile, useIsNarrowMobile } from "@/hooks/useIsMobile";
import { useViewportHeight } from "@/hooks/useViewportHeight";
import { useResizablePanel } from "@/hooks/useResizablePanel";
import { useSidebarWindow } from "@/hooks/useSidebarWindow";
import { useSidebarTitlePlacement } from "@/hooks/useSidebarTitlePlacement";
import { useAudio } from "@/hooks/useAudio";
import { copyText } from "@/lib/clipboard";
import { getFileName, normalizeFilePathSlashes } from "@/lib/file-paths";
import { buildAtMentionText, buildFileLineMentionText } from "@/lib/file-fuzzy";
import {
  claimExtensionAttentionNotification,
  shouldShowBrowserNotification,
  showBrowserNotification,
} from "@/lib/browser-notifications";
import { setupPushSubscription } from "@/lib/push-client";
import { getInitialNavigation } from "@/lib/initial-navigation";
import { workspaceKeyOf } from "@/lib/workspace-memory";
import {
  clampPanelWidth,
  getDefaultRightPanelWidth,
  getRightPanelMaxWidth,
  RIGHT_PANEL_FALLBACK_WIDTH,
  RIGHT_PANEL_MAX_WIDTH,
  RIGHT_PANEL_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SPLIT_PANEL_MIN_WIDTH,
} from "@/lib/panel-layout";
import type { BlockingExtensionUiRequest, SessionInfo, SessionTreeNode } from "@/lib/types";
import type { ProjectTrustStatus } from "@/lib/api-types";
import type { ChatInputHandle } from "./ChatInput";
import type { SessionStatsInfo } from "@/lib/pi-types";
import type { FileViewerState } from "@/lib/file-viewer-state";
import { TOOL_PRESET_VALUES, type ToolEntry, type ToolPresetControl } from "@/lib/tool-presets";
import { getSessionFamily } from "@/lib/session-family";
import type { SettingsSection } from "@/lib/settings-navigation";
import { settingsCache, settingsKeys } from "@/lib/settings-cache";
import type { SystemInfoLoader } from "@/hooks/useAgentSession";
import { sessionDisplayTitle } from "@/lib/session-display-title";

type SessionCopyField = "file" | "id" | "projectDir" | "gitBranch" | "gitWorktree";
type AutoNameStatus =
  | { kind: "idle" }
  | { kind: "naming" }
  | { kind: "success" }
  | { kind: "error"; message: string };

const TOP_BAR_ICON_BUTTON_SIZE = 44;
const AGENT_PANEL_WIDTH = 420;

type DesktopArea = "agent" | "students" | "assignments";

function assignmentSessionLocation(assignmentId: string | null, forkSessionId?: string | null) {
  if (!assignmentId) return "?view=assignments";
  const location = `?view=assignments&workbench=${encodeURIComponent(assignmentId)}`;
  return forkSessionId ? `${location}&fork=${encodeURIComponent(forkSessionId)}` : location;
}

type DesktopPanel = "files" | "changes" | "session" | "preview";

function subscribeToDesktopHost() {
  return () => {};
}

function isDesktopHost() {
  const desktopWindow = window as Window & { chrome?: { webview?: { postMessage?: unknown } } };
  return typeof desktopWindow.chrome?.webview?.postMessage === "function";
}

type NativeNavigationWindow = Window & {
  __minervaNativeNavigation?: boolean;
  __minervaUnifiedTitleBar?: boolean;
  __minervaCaptionForeground?: boolean;
  __minervaWebCaption?: boolean;
  chrome?: { webview?: EventTarget & { postMessage: (message: string) => void } };
};

function hasNativeNavigation() {
  const host = window as NativeNavigationWindow;
  return host.__minervaNativeNavigation === true && Boolean(host.chrome?.webview);
}

function hasUnifiedTitleBar() {
  return hasNativeNavigation() && (window as NativeNavigationWindow).__minervaUnifiedTitleBar === true;
}

function hasWebCaption() {
  return hasUnifiedTitleBar() && (window as NativeNavigationWindow).__minervaWebCaption === true;
}

export function AppShell() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [initialNavigation] = useState(() => getInitialNavigation(searchParams));
  const { preference, setThemePreference, isDark } = useTheme();
  const { locale, setLocale, t: translate, supportedLocales } = useI18n();
  const desktop = useSyncExternalStore(subscribeToDesktopHost, isDesktopHost, () => false);
  const nativeNavigation = useSyncExternalStore(subscribeToDesktopHost, hasNativeNavigation, () => false);
  const unifiedTitleBar = useSyncExternalStore(subscribeToDesktopHost, hasUnifiedTitleBar, () => false);
  const webCaption = useSyncExternalStore(subscribeToDesktopHost, hasWebCaption, () => false);
  const isMobile = useIsMobile();
  const isNarrowMobile = useIsNarrowMobile();
  useViewportHeight();

  // Once the user has granted notification permission, register a Web Push
  // subscription so the server can notify backgrounded PWAs (notably iOS,
  // which suspends page JS and never receives the SSE completion event).
  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    void setupPushSubscription(locale);
  }, [locale]);
  // Audio ownership lives here (not in ChatWindow) so the completion tone can
  // also fire for tasks finishing in a non-active workspace whose ChatWindow
  // is not mounted. ChatWindow receives the audio callbacks as props.
  const { soundEnabled, onSoundToggle, playDoneSound, unlockAudio, soundEnabledRef } = useAudio();
  const notifiedAttentionRequestIdsRef = useRef(new Set<string>());
  const handleBackgroundTaskDone = useCallback(() => {
    if (soundEnabledRef.current) playDoneSound();
  }, [playDoneSound, soundEnabledRef]);
  const [selectedSession, setSelectedSession] = useState<SessionInfo | null>(null);
  const [sessionCatalog, setSessionCatalog] = useState<SessionInfo[]>([]);
  const [startupSessionCount, setStartupSessionCount] = useState<number | null>(null);
  const [startupChatReadyKey, setStartupChatReadyKey] = useState<number | null>(null);
  const [startupStudentCenterReady, setStartupStudentCenterReady] = useState(false);
  const [startupAssignmentCenterReady, setStartupAssignmentCenterReady] = useState(false);
  const handleSessionsChange = useCallback((sessions: SessionInfo[]) => {
    setSessionCatalog(sessions);
  }, []);
  const handleInitialSessionLoadComplete = useCallback((sessions: SessionInfo[]) => {
    setSessionCatalog(sessions);
    setStartupSessionCount(sessions.length);
  }, []);
  const handleStartupStudentCenterReady = useCallback(() => setStartupStudentCenterReady(true), []);
  const handleStartupAssignmentCenterReady = useCallback(() => setStartupAssignmentCenterReady(true), []);
  const sessionsWithSelection = useMemo(() => {
    if (!selectedSession) return sessionCatalog;
    return [
      ...sessionCatalog.filter((session) => session.id !== selectedSession.id),
      selectedSession,
    ];
  }, [selectedSession, sessionCatalog]);
  const activeSessionFamily = useMemo(
    () => getSessionFamily(sessionsWithSelection, selectedSession?.id),
    [selectedSession?.id, sessionsWithSelection],
  );
  const hasSubagentSessions = Boolean(activeSessionFamily?.subagents.length);
  const [runningSessionIds, setRunningSessionIds] = useState<Set<string>>(() => new Set());
  const handleRunningSessionIdsChange = useCallback((ids: Set<string>) => {
    setRunningSessionIds((previous) => {
      if (previous.size === ids.size && [...ids].every((id) => previous.has(id))) return previous;
      return ids;
    });
  }, []);
  // The temporary id distinguishes consecutive fresh composers in one cwd.
  const [newSessionCwd, setNewSessionCwd] = useState<string | null>(null);
  const [newSessionProjectId, setNewSessionProjectId] = useState<string | null>(null);
  const [independentChatBusy, setIndependentChatBusy] = useState(false);
  const [independentChatError, setIndependentChatError] = useState<string | null>(null);
  const independentChatRequestRef = useRef(false);
  const [activeMinervaProject, setActiveMinervaProject] = useState<{ id: string; name: string; folderPath: string } | null>(null);
  const [newSessionDraftId, setNewSessionDraftId] = useState("initial");
  const activeNewSessionDraftKeyRef = useRef<string | null>(null);
  const isNewSessionDraftActive = useCallback((key: string) => activeNewSessionDraftKeyRef.current === key, []);
  const [initialCwdStatus, setInitialCwdStatus] = useState<"idle" | "validating" | "ready" | "error">(
    () => initialNavigation.requestedCwd ? "validating" : "idle",
  );
  const [initialCwdError, setInitialCwdError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [sessionKey, setSessionKey] = useState(0);
  const handleStartupChatReady = useCallback(() => setStartupChatReadyKey(sessionKey), [sessionKey]);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const settingsTriggerRef = useRef<HTMLButtonElement>(null);
  const closeSettings = useCallback(() => setSettingsSection(null), []);
  const [studentCenterOpen, setStudentCenterOpen] = useState(() => searchParams.get("view") === "students");
  const [assignmentCenterOpen, setAssignmentCenterOpen] = useState(() => searchParams.get("view") === "assignments");
  const [projectStartOpen, setProjectStartOpen] = useState(() => searchParams.get("view") === "new-project");
  const projectStartOriginRef = useRef<"students" | "assignments" | "workbench" | "chat">("chat");
  const projectStartWorkbenchIdRef = useRef<string | null>(null);
  const [workbenchAssignmentId, setWorkbenchAssignmentId] = useState<string | null>(() => (
    searchParams.get("view") === "assignments" ? searchParams.get("workbench") : null
  ));
  const [workbenchForkSessionId, setWorkbenchForkSessionId] = useState<string | null>(() => (
    searchParams.get("view") === "assignments" ? searchParams.get("fork") : null
  ));
  const [modelsRefreshKey, setModelsRefreshKey] = useState(0);
  const handleSettingsResourcesChanged = useCallback(() => {
    setModelsRefreshKey((key) => key + 1);
  }, []);
  const [projectTrust, setProjectTrust] = useState<ProjectTrustStatus | null>(null);
  const [projectTrustDialogOpen, setProjectTrustDialogOpen] = useState(false);
  const [projectTrustBusy, setProjectTrustBusy] = useState(false);
  const [projectTrustError, setProjectTrustError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  const restoreSidebarToggleFocus = useRef(false);
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [desktopPanel, setDesktopPanel] = useState<DesktopPanel>("files");
  const [desktopSearchOpen, setDesktopSearchOpen] = useState(false);
  const [desktopGradingOpen, setDesktopGradingOpen] = useState(() => searchParams.get("panel") === "grading");
  const needsDefaultWorkbench = assignmentCenterOpen && desktopGradingOpen && !workbenchAssignmentId;
  const [desktopHistory, setDesktopHistory] = useState<{ entries: DesktopArea[]; index: number }>({ entries: [], index: -1 });
  useEffect(() => {
    if (!desktop) return;
    const handleSearchShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !event.ctrlKey || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (!settingsSection) setDesktopSearchOpen(true);
    };
    window.addEventListener("keydown", handleSearchShortcut);
    return () => window.removeEventListener("keydown", handleSearchShortcut);
  }, [desktop, settingsSection]);
  const [mobileToolbarMoreOpen, setMobileToolbarMoreOpen] = useState(false);
  const [mobileSidebarReady, setMobileSidebarReady] = useState(false);
  const desktopArea: DesktopArea = studentCenterOpen ? "students"
    : assignmentCenterOpen ? "assignments" : "agent";
  const desktopHasSidebar = desktopArea === "agent";
  const sidebarVisible = sidebarOpen && (!desktop || desktopHasSidebar);
  const desktopBodyRef = useRef<HTMLDivElement>(null);
  const desktopAreaRailRef = useRef<HTMLElement>(null);
  const desktopAreaPrevTopRef = useRef<number | null>(null);
  const desktopAreaBarTimerRef = useRef<number | null>(null);
  const desktopSidebarWidthRef = useRef(250);
  const rightPanelWidthRef = useRef(RIGHT_PANEL_FALLBACK_WIDTH);

  useLayoutEffect(() => {
    const rail = desktopAreaRailRef.current;
    if (!desktop || !rail) {
      if (desktopAreaBarTimerRef.current !== null) {
        window.clearTimeout(desktopAreaBarTimerRef.current);
        desktopAreaBarTimerRef.current = null;
      }
      desktopAreaPrevTopRef.current = null;
      return;
    }

    const active = rail.querySelector<HTMLButtonElement>('button[data-desktop-area][aria-current="page"]');
    if (!active) {
      rail.dataset.indicatorActive = "false";
      desktopAreaPrevTopRef.current = null;
      return;
    }

    const nextX = active.offsetLeft;
    const nextY = active.offsetTop;
    const nextW = active.offsetWidth;
    const nextH = active.offsetHeight;
    const baseBarH = Math.max(12, nextH - 18);
    const barInset = Math.round((nextH - baseBarH) / 2);
    const baseBarY = nextY + barInset;

    if (desktopAreaBarTimerRef.current !== null) {
      window.clearTimeout(desktopAreaBarTimerRef.current);
      desktopAreaBarTimerRef.current = null;
    }

    rail.style.setProperty("--area-tile-x", `${nextX}px`);
    rail.style.setProperty("--area-tile-y", `${nextY}px`);
    rail.style.setProperty("--area-tile-w", `${nextW}px`);
    rail.style.setProperty("--area-tile-h", `${nextH}px`);

    const prevY = desktopAreaPrevTopRef.current;
    desktopAreaPrevTopRef.current = nextY;
    const reducedMotion = typeof window !== "undefined"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let frameId = 0;
    if (prevY === null) {
      rail.dataset.indicatorAnimated = "false";
      rail.style.setProperty("--area-bar-y", `${baseBarY}px`);
      rail.style.setProperty("--area-bar-h", `${baseBarH}px`);
      rail.dataset.indicatorReady = "true";
      rail.dataset.indicatorActive = "true";
      frameId = window.requestAnimationFrame(() => {
        if (desktopAreaRailRef.current === rail && rail.dataset.indicatorActive === "true") {
          rail.dataset.indicatorAnimated = "true";
        }
      });
    } else if (prevY === nextY || reducedMotion) {
      rail.style.setProperty("--area-bar-y", `${baseBarY}px`);
      rail.style.setProperty("--area-bar-h", `${baseBarH}px`);
      rail.dataset.indicatorReady = "true";
      rail.dataset.indicatorActive = "true";
    } else {
      const minY = Math.min(prevY, nextY);
      const span = Math.abs(nextY - prevY);
      const stretchBarY = minY + barInset;
      const stretchBarH = baseBarH + Math.min(Math.round(span * 0.72), 54);
      rail.dataset.indicatorAnimated = "true";
      rail.style.setProperty("--area-bar-y", `${stretchBarY}px`);
      rail.style.setProperty("--area-bar-h", `${stretchBarH}px`);
      rail.dataset.indicatorReady = "true";
      rail.dataset.indicatorActive = "true";
      desktopAreaBarTimerRef.current = window.setTimeout(() => {
        desktopAreaBarTimerRef.current = null;
        if (desktopAreaRailRef.current === rail) {
          rail.style.setProperty("--area-bar-y", `${baseBarY}px`);
          rail.style.setProperty("--area-bar-h", `${baseBarH}px`);
        }
      }, 115);
    }

    return () => {
      if (frameId) window.cancelAnimationFrame(frameId);
      if (desktopAreaBarTimerRef.current !== null) {
        window.clearTimeout(desktopAreaBarTimerRef.current);
        desktopAreaBarTimerRef.current = null;
      }
    };
  }, [desktop, desktopArea]);

  useEffect(() => {
    const rail = desktopAreaRailRef.current;
    if (!desktop || !rail || typeof ResizeObserver !== "function") return;
    let firstObservation = true;
    const observer = new ResizeObserver(() => {
      if (firstObservation) {
        firstObservation = false;
        return;
      }
      const active = rail.querySelector<HTMLButtonElement>('button[data-desktop-area][aria-current="page"]');
      if (!active) return;
      const baseBarH = Math.max(12, active.offsetHeight - 18);
      const barInset = Math.round((active.offsetHeight - baseBarH) / 2);
      rail.style.setProperty("--area-tile-x", `${active.offsetLeft}px`);
      rail.style.setProperty("--area-tile-y", `${active.offsetTop}px`);
      rail.style.setProperty("--area-tile-w", `${active.offsetWidth}px`);
      rail.style.setProperty("--area-tile-h", `${active.offsetHeight}px`);
      rail.style.setProperty("--area-bar-y", `${active.offsetTop + barInset}px`);
      rail.style.setProperty("--area-bar-h", `${baseBarH}px`);
      desktopAreaPrevTopRef.current = active.offsetTop;
    });
    observer.observe(rail);
    return () => observer.disconnect();
  }, [desktop]);
  const getDesktopSplitSpace = useCallback((split: boolean) => {
    const bodyWidth = desktopBodyRef.current?.clientWidth || window.innerWidth;
    const areaRailWidth = desktopAreaRailRef.current?.offsetWidth || 53;
    const rightPanelMargin = split ? 8 : 0;
    return bodyWidth - areaRailWidth - rightPanelMargin - 400;
  }, []);
  const getDefaultDesktopSidebarWidth = useCallback(
    () => clampPanelWidth(window.innerWidth * 0.2, 192, 250),
    [],
  );
  const getDesktopSidebarMaxWidth = useCallback(() => {
    if (!desktop || isMobile || !sidebarVisible) return SIDEBAR_MAX_WIDTH;
    const split = rightPanelOpen && window.innerWidth >= SPLIT_PANEL_MIN_WIDTH;
    const space = getDesktopSplitSpace(split);
    if (!split) return space;
    const workspaceWidth = clampPanelWidth(rightPanelWidthRef.current, RIGHT_PANEL_MIN_WIDTH, space - SIDEBAR_MIN_WIDTH);
    return space - workspaceWidth;
  }, [desktop, getDesktopSplitSpace, isMobile, rightPanelOpen, sidebarVisible]);
  const desktopSidebarResizer = useResizablePanel({
    ariaLabel: translate("layout.resizeSidebar"),
    cssVariable: "--desktop-rail-width",
    defaultWidth: 250,
    enabled: desktop,
    getDefaultWidth: getDefaultDesktopSidebarWidth,
    getMaxWidth: getDesktopSidebarMaxWidth,
    growthDirection: "right",
    maxWidth: SIDEBAR_MAX_WIDTH,
    minWidth: SIDEBAR_MIN_WIDTH,
    storageKey: "pi-desktop-sidebar-width",
    widthRef: desktopSidebarWidthRef,
  });
  const getResponsiveRightPanelWidth = useCallback(
    () => typeof window === "undefined"
      ? RIGHT_PANEL_FALLBACK_WIDTH
      : getDefaultRightPanelWidth(window.innerWidth),
    [],
  );
  const getResponsiveRightPanelMaxWidth = useCallback(() => {
    if (!desktop) return getRightPanelMaxWidth(window.innerWidth);
    if (!rightPanelOpen || window.innerWidth < SPLIT_PANEL_MIN_WIDTH) return RIGHT_PANEL_MAX_WIDTH;
    return getDesktopSplitSpace(true) - (sidebarVisible ? desktopSidebarWidthRef.current : 0);
  }, [desktop, getDesktopSplitSpace, rightPanelOpen, sidebarVisible]);
  const sidebarCanMove = sidebarOpen && !isMobile && !desktop;
  const chatColumnRef = useRef<HTMLDivElement>(null);
  const sidebarWindow = useSidebarWindow(sidebarCanMove, chatColumnRef);
  const rightPanelResizer = useResizablePanel({
    ariaLabel: translate("layout.resizeFilePanel"),
    cssVariable: "--right-panel-width",
    defaultWidth: RIGHT_PANEL_FALLBACK_WIDTH,
    getDefaultWidth: getResponsiveRightPanelWidth,
    getMaxWidth: getResponsiveRightPanelMaxWidth,
    growthDirection: "left",
    maxWidth: RIGHT_PANEL_MAX_WIDTH,
    minWidth: RIGHT_PANEL_MIN_WIDTH,
    storageKey: "pi-right-panel-width",
    widthRef: rightPanelWidthRef,
  });
  // On mobile the sidebar is an overlay drawer; hide it by default so the chat
  // is visible on load. Runs once the breakpoint resolves after hydration.
  useEffect(() => {
    if (isMobile) setSidebarOpen(false);
  }, [isMobile]);
  useEffect(() => {
    setMobileSidebarReady(true);
  }, []);
  const chatInputRef = useRef<ChatInputHandle | null>(null);
  const topBarRef = useRef<HTMLDivElement>(null);
  const topBarTitleRef = useRef<HTMLHeadingElement>(null);
  const mobileToolbarRef = useRef<HTMLDivElement>(null);

  // Branch navigator state — populated by ChatWindow via onBranchDataChange
  const [branchTree, setBranchTree] = useState<SessionTreeNode[]>([]);
  const [branchActiveLeafId, setBranchActiveLeafId] = useState<string | null>(null);
  const branchLeafChangeFnRef = useRef<((leafId: string | null) => void) | null>(null);
  const sessionHasBranches = hasSessionBranches(branchTree);

  const handleBranchDataChange = useCallback((tree: SessionTreeNode[], activeLeafId: string | null, onLeafChange: (leafId: string | null) => void) => {
    setBranchTree(tree);
    setBranchActiveLeafId(activeLeafId);
    branchLeafChangeFnRef.current = onLeafChange;
  }, []);

  const handleBranchLeafChange = useCallback((leafId: string | null) => {
    branchLeafChangeFnRef.current?.(leafId);
  }, []);

  const [systemPrompt, setSystemPrompt] = useState<string | null>(null);
  const [systemTools, setSystemTools] = useState<ToolEntry[] | null>(null);
  const [toolPresetControl, setToolPresetControl] = useState<ToolPresetControl | null>(null);
  const [workbenchToolControl, setWorkbenchToolControl] = useState<ToolPresetControl | null>(null);
  const [workbenchShortcutSession, setWorkbenchShortcutSession] = useState<WorkbenchShortcutSession | null>(null);
  const [chatAssignment, setChatAssignment] = useState<{ sessionId: string; id: string; fork: boolean } | null>(null);
  const [openRawProcess, setOpenRawProcess] = useState(false);
  const [recordsSessionId, setRecordsSessionId] = useState<string | null>(null);
  const [systemInfoLoading, setSystemInfoLoading] = useState(false);
  const systemInfoLoaderRef = useRef<SystemInfoLoader | null>(null);
  const systemInfoLoadIdRef = useRef(0);
  const systemInfoLoadingRef = useRef(false);

  const handleSystemPromptChange = useCallback((prompt: string | null) => {
    setSystemPrompt(prompt);
  }, []);

  const handleSystemToolsChange = useCallback((tools: ToolEntry[] | null) => {
    setSystemTools(tools);
  }, []);

  const handleSystemInfoLoaderChange = useCallback((loader: SystemInfoLoader | null) => {
    systemInfoLoadIdRef.current += 1;
    systemInfoLoaderRef.current = loader;
    systemInfoLoadingRef.current = false;
    setSystemInfoLoading(false);
  }, []);

  // Session stats (tokens + cost) — populated by ChatWindow, displayed in top bar
  const [sessionStats, setSessionStats] = useState<SessionStatsInfo | null>(null);
  const [autoNameStatus, setAutoNameStatus] = useState<AutoNameStatus>({ kind: "idle" });
  const autoNameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shortcutSession = assignmentCenterOpen ? workbenchShortcutSession?.session : selectedSession;
  const activeSessionIdRef = useRef<string | null>(null);
  activeSessionIdRef.current = shortcutSession?.id ?? null;
  const handleSessionStatsChange = useCallback((stats: SessionStatsInfo | null) => {
    setSessionStats(stats);
  }, []);
  const [copiedSessionField, setCopiedSessionField] = useState<SessionCopyField | null>(null);
  const sessionCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleCopySessionField = useCallback((field: SessionCopyField, value: string) => {
    void copyText(value).then(() => {
      if (sessionCopyTimerRef.current) clearTimeout(sessionCopyTimerRef.current);
      setCopiedSessionField(field);
      sessionCopyTimerRef.current = setTimeout(() => setCopiedSessionField(null), 1400);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (sessionCopyTimerRef.current) clearTimeout(sessionCopyTimerRef.current);
      if (autoNameTimerRef.current) clearTimeout(autoNameTimerRef.current);
    };
  }, []);

  // Context usage — populated by ChatWindow, displayed in top bar
  const [contextUsage, setContextUsage] = useState<{ percent: number | null; contextWindow: number; tokens: number | null } | null>(null);
  const handleContextUsageChange = useCallback((usage: { percent: number | null; contextWindow: number; tokens: number | null } | null) => {
    setContextUsage(usage);
  }, []);

  // Single active panel — only one dropdown open at a time
  const [activeTopPanel, setActiveTopPanel] = useState<"agents" | "branches" | "session" | null>(null);
  const [topPanelPos, setTopPanelPos] = useState<{ top: number; left: number; width: number } | null>(null);

  useEffect(() => {
    if (!sessionHasBranches) {
      setActiveTopPanel((panel) => panel === "branches" ? null : panel);
    }
  }, [sessionHasBranches]);

  useEffect(() => {
    if (!hasSubagentSessions) {
      setActiveTopPanel((panel) => panel === "agents" ? null : panel);
    }
  }, [hasSubagentSessions]);

  const toggleTopPanel = useCallback((
    panel: "agents" | "branches" | "session",
    keepMobileToolbarOpen = false,
  ) => {
    if (isMobile) setSidebarOpen(false);
    setActiveTopPanel((cur) => cur === panel ? null : panel);
    if (isMobile && isNarrowMobile && keepMobileToolbarOpen) setMobileToolbarMoreOpen(true);
  }, [isMobile, isNarrowMobile]);

  const requestSystemInfo = useCallback<SystemInfoLoader>(async (prefetch = false) => {
    if (systemInfoLoadingRef.current) return;
    const load = systemInfoLoaderRef.current;
    if (!load) return;
    if (prefetch) return load(true);
    const loadId = ++systemInfoLoadIdRef.current;
    systemInfoLoadingRef.current = true;
    setSystemInfoLoading(true);
    try {
      await load();
    } catch (error) {
      console.error("Failed to load system information:", error);
    } finally {
      if (systemInfoLoadIdRef.current === loadId) {
        systemInfoLoadingRef.current = false;
        setSystemInfoLoading(false);
      }
    }
  }, []);

  const openSessionStatsPanel = useCallback(() => {
    if (isMobile) setSidebarOpen(false);
    setMobileToolbarMoreOpen(false);
    setActiveTopPanel("session");
  }, [isMobile]);

  const handleSidebarToggle = useCallback(() => {
    restoreSidebarToggleFocus.current = true;
    if (isMobile) {
      setActiveTopPanel(null);
      setMobileToolbarMoreOpen(false);
    }
    setSidebarOpen((open) => !open);
  }, [isMobile]);

  useEffect(() => {
    if (!restoreSidebarToggleFocus.current) return;
    restoreSidebarToggleFocus.current = false;
    sidebarToggleRef.current?.focus({ preventScroll: true });
  }, [sidebarOpen]);

  const handleMobileToolbarMoreToggle = useCallback(() => {
    setSidebarOpen(false);
    setActiveTopPanel(null);
    setMobileToolbarMoreOpen((open) => !open);
  }, []);

  const openDesktopSessionPanel = useCallback(() => {
    setDesktopPanel("session");
    setRightPanelOpen(true);
  }, []);

  const handleRightPanelToggle = useCallback(() => {
    if (isMobile) {
      setSidebarOpen(false);
      setActiveTopPanel(null);
      setMobileToolbarMoreOpen(false);
    }
    setRightPanelOpen((open) => !open);
  }, [isMobile]);

  useEffect(() => {
    if (!mobileToolbarMoreOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const toolbar = mobileToolbarRef.current;
      if (toolbar && event.composedPath().includes(toolbar)) return;
      setMobileToolbarMoreOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setMobileToolbarMoreOpen(false);
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [mobileToolbarMoreOpen]);

  useEffect(() => {
    setMobileToolbarMoreOpen(false);
  }, [isMobile, isNarrowMobile, selectedSession?.id, newSessionDraftId]);

  useEffect(() => {
    if (!activeTopPanel || !topBarRef.current) return;
    const update = () => {
      const topBarRect = topBarRef.current!.getBoundingClientRect();
      if (activeTopPanel === "agents") {
        setTopPanelPos({
          top: topBarRect.bottom,
          left: topBarRect.left,
          width: Math.min(AGENT_PANEL_WIDTH, topBarRect.width),
        });
        return;
      }
      setTopPanelPos({ top: topBarRect.bottom, left: topBarRect.left, width: topBarRect.width });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(topBarRef.current);
    return () => ro.disconnect();
  }, [activeTopPanel, isMobile]);

  useEffect(() => {
    if (!activeTopPanel) return;

    const handlePointerDown = (event: PointerEvent) => {
      const topBar = topBarRef.current;
      if (topBar && event.composedPath().includes(topBar)) return;
      setActiveTopPanel(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setActiveTopPanel(null);
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeTopPanel]);

  // Right panel — file tabs only
  const [fileTabs, setFileTabs] = useState<Tab[]>([]);
  const [activeFileTabId, setActiveFileTabId] = useState<string | null>(null);

  const handleFileViewerStateChange = useCallback((
    tabId: string,
    viewerRevision: number,
    viewerState: FileViewerState,
  ) => {
    setFileTabs((prev) => saveFileViewerState(prev, tabId, viewerRevision, viewerState));
  }, []);

  // Same @mention format as the chat input's @ autocomplete, so the agent's
  // read tool resolves it the same way (it strips the @ prefix).
  const handleAtMention = useCallback((relativePath: string, isDir: boolean) => {
    chatInputRef.current?.insertText(buildAtMentionText(relativePath, isDir));
    if (isMobile) { setRightPanelOpen(false); setSidebarOpen(false); }
  }, [isMobile]);

  const handleFileLineMention = useCallback((relativePath: string, startLine: number, endLine: number) => {
    chatInputRef.current?.insertText(buildFileLineMentionText(relativePath, startLine, endLine));
    if (isMobile) { setRightPanelOpen(false); setSidebarOpen(false); }
  }, [isMobile]);

  const initialSessionId = initialNavigation.sessionId;
  const [activeCwd, setActiveCwd] = useState<string | null>(null);
  // True once the initial ?session= URL param has been resolved (or confirmed absent)
  const [initialSessionRestored, setInitialSessionRestored] = useState<boolean>(() => !initialSessionId);
  // Ignore delayed navigation results after the user navigates away.
  const navigationGenerationRef = useRef(0);

  const invalidatePendingNavigation = useCallback(() => {
    navigationGenerationRef.current += 1;
  }, []);

  useEffect(() => {
    const requestedCwd = initialNavigation.requestedCwd;
    if (!requestedCwd) return;

    const controller = new AbortController();
    setInitialCwdStatus("validating");
    setInitialCwdError(null);

    void fetch("/api/cwd/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd: requestedCwd }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({})) as { cwd?: string; error?: string };
        if (!response.ok || !data.cwd) {
          throw new Error(data.error ?? `HTTP ${response.status}`);
        }

        setActiveCwd(data.cwd);
        const draftId = `initial:${requestedCwd}`;
        setNewSessionDraftId(draftId);
        activeNewSessionDraftKeyRef.current = `new:${draftId}:${data.cwd}`;
        setNewSessionCwd(data.cwd);
        setInitialCwdStatus("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setInitialCwdError(error instanceof Error ? error.message : String(error));
        setInitialCwdStatus("error");
      });

    return () => controller.abort();
  }, [initialNavigation]);

  const handleSelectSession = useCallback((session: SessionInfo, isRestore = false) => {
    invalidatePendingNavigation();
    if (activeCwd !== session.cwd) {
      setFileTabs([]);
      setActiveFileTabId(null);
      setRightPanelOpen(false);
    }
    setActiveCwd(session.cwd);
    activeNewSessionDraftKeyRef.current = null;
    const wasDataCenterOpen = studentCenterOpen || assignmentCenterOpen || projectStartOpen;
    setProjectStartOpen(false);
    setStudentCenterOpen(false);
    setAssignmentCenterOpen(false);
    setWorkbenchAssignmentId(null);
    setWorkbenchForkSessionId(null);
    // Re-clicking the already-open session must not remount the chat and
    // re-run the full load/positioning cycle. Only skip when the effective
    // session identity already matches.
    if (!isRestore && selectedSession) {
      const sameProject =
        workspaceKeyOf(selectedSession) === workspaceKeyOf(session);
      if (selectedSession.id === session.id && sameProject) {
        if (isMobile) setSidebarOpen(false);
        if (wasDataCenterOpen && !isRestore) {
          router.replace(`?session=${encodeURIComponent(session.id)}`, { scroll: false });
        }
        return;
      }
    }
    setNewSessionCwd(null);
    setNewSessionProjectId(null);
    setSelectedSession(session);
    setSessionKey((k) => k + 1);
    setBranchTree([]);
    setBranchActiveLeafId(null);
    branchLeafChangeFnRef.current = null;
    setSystemPrompt(null);
    setSystemTools(null);
    setSystemInfoLoading(false);
    setInitialSessionRestored(true);
    // On mobile, collapse the overlay drawer so the chat is revealed after pick.
    if (isMobile && !isRestore) setSidebarOpen(false);
    // Skip router.replace when restoring from URL — the param is already correct
    // and calling replace in production Next.js triggers a Suspense remount loop
    if (!isRestore) {
      router.replace(`?session=${encodeURIComponent(session.id)}`, { scroll: false });
    }
  }, [activeCwd, invalidatePendingNavigation, router, isMobile, selectedSession, studentCenterOpen, assignmentCenterOpen, projectStartOpen]);

  const handleNewSession = useCallback((sessionId: string, cwd: string, projectId: string | null = null) => {
    invalidatePendingNavigation();
    if (activeCwd !== cwd) {
      setFileTabs([]);
      setActiveFileTabId(null);
      setRightPanelOpen(false);
    }
    setStudentCenterOpen(false);
    setAssignmentCenterOpen(false);
    setProjectStartOpen(false);
    setWorkbenchAssignmentId(null);
    setWorkbenchForkSessionId(null);
    const draftKey = `new:${sessionId}:${cwd}`;
    activeNewSessionDraftKeyRef.current = draftKey;
    setNewSessionDraftId(sessionId);
    setSelectedSession(null);
    setNewSessionCwd(cwd);
    setNewSessionProjectId(projectId);
    setActiveCwd(cwd);
    setSessionKey((k) => k + 1);
    setBranchTree([]);
    setBranchActiveLeafId(null);
    setSystemPrompt(null);
    setSystemTools(null);
    setSystemInfoLoading(false);
    setActiveTopPanel(null);
    if (isMobile) setSidebarOpen(false);
    router.replace("/", { scroll: false });
  }, [activeCwd, invalidatePendingNavigation, router, isMobile]);

  const handleNewIndependentSession = useCallback(async () => {
    if (independentChatRequestRef.current) return;
    independentChatRequestRef.current = true;
    setIndependentChatBusy(true);
    setIndependentChatError(null);
    const navigationToken = navigationGenerationRef.current;
    try {
      const response = await fetch("/api/default-cwd?independent=1", { method: "POST" });
      const body = await response.json() as { cwd?: string; error?: string };
      if (!response.ok || !body.cwd) throw new Error(body.error || `HTTP ${response.status}`);
      if (navigationToken !== navigationGenerationRef.current) return;
      const draftId = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      handleNewSession(draftId, body.cwd, null);
    } catch (cause) {
      if (navigationToken === navigationGenerationRef.current) setIndependentChatError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      independentChatRequestRef.current = false;
      setIndependentChatBusy(false);
    }
  }, [handleNewSession]);

  const handleOpenStudentCenter = useCallback(() => {
    invalidatePendingNavigation();
    setProjectStartOpen(false);
    setStudentCenterOpen(true);
    setAssignmentCenterOpen(false);
    setWorkbenchAssignmentId(null);
    setWorkbenchForkSessionId(null);
    setActiveTopPanel(null);
    setRightPanelOpen(false);
    if (isMobile) setSidebarOpen(false);
    router.replace("?view=students", { scroll: false });
  }, [invalidatePendingNavigation, isMobile, router]);

  const handleOpenAssignmentCenter = useCallback(() => {
    setDesktopGradingOpen(false);
    invalidatePendingNavigation();
    setProjectStartOpen(false);
    setStudentCenterOpen(false);
    setAssignmentCenterOpen(true);
    setWorkbenchAssignmentId(null);
    setWorkbenchForkSessionId(null);
    setActiveTopPanel(null);
    setRightPanelOpen(false);
    if (isMobile) setSidebarOpen(false);
    router.replace("?view=assignments", { scroll: false });
  }, [invalidatePendingNavigation, isMobile, router]);

  const handleOpenAssignmentWorkbench = useCallback((assignmentId: string, forkSessionId: string | null = null, showProcess = false) => {
    invalidatePendingNavigation();
    setProjectStartOpen(false);
    setStudentCenterOpen(false);
    setAssignmentCenterOpen(true);
    setDesktopGradingOpen(false);
    setWorkbenchAssignmentId(assignmentId);
    setWorkbenchForkSessionId(forkSessionId);
    setOpenRawProcess(showProcess);
    setActiveTopPanel(null);
    setRightPanelOpen(false);
    if (isMobile) setSidebarOpen(false);
    router.replace(assignmentSessionLocation(assignmentId, forkSessionId), { scroll: false });
  }, [invalidatePendingNavigation, isMobile, router]);

  const syncAssignmentSessionLocation = useCallback((assignmentId: string | null, forkSessionId?: string | null) => {
    setDesktopGradingOpen(false);
    setWorkbenchAssignmentId(null);
    setWorkbenchForkSessionId(null);
    setOpenRawProcess(false);
    router.replace(assignmentSessionLocation(assignmentId, forkSessionId), { scroll: false });
  }, [router]);

  useEffect(() => {
    if (!needsDefaultWorkbench) return;
    const controller = new AbortController();
    const navigationToken = navigationGenerationRef.current;
    const isCurrent = () => !controller.signal.aborted && navigationToken === navigationGenerationRef.current;

    async function openLatestWorkbench() {
      try {
        const response = await fetch("/api/assignment-workbench", { cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const { workbenches = [] } = await response.json() as {
          workbenches?: { assignmentId: string; createdAt: string; sessionCount: number }[];
        };
        if (!isCurrent()) return;
        const latest = workbenches
          .filter((workbench) => workbench.sessionCount > 0)
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
        if (latest) handleOpenAssignmentWorkbench(latest.assignmentId);
      } catch {
        // The sidebar and Assignments entry remain available if the request fails.
      }
    }
    void openLatestWorkbench();
    return () => controller.abort();
  }, [handleOpenAssignmentWorkbench, needsDefaultWorkbench]);

  const handleOpenProjectStart = useCallback(() => {
    invalidatePendingNavigation();
    projectStartOriginRef.current = studentCenterOpen ? "students" : assignmentCenterOpen
      ? (workbenchAssignmentId ? "workbench" : "assignments") : "chat";
    projectStartWorkbenchIdRef.current = workbenchAssignmentId;
    setProjectStartOpen(true);
    setStudentCenterOpen(false);
    setAssignmentCenterOpen(false);
    setWorkbenchAssignmentId(null);
    setWorkbenchForkSessionId(null);
    setActiveTopPanel(null);
    setRightPanelOpen(false);
    if (isMobile) setSidebarOpen(false);
    router.replace("?view=new-project", { scroll: false });
  }, [invalidatePendingNavigation, studentCenterOpen, assignmentCenterOpen, workbenchAssignmentId, isMobile, router]);

  const handleCancelProjectStart = useCallback(() => {
    if (projectStartOriginRef.current === "students") { handleOpenStudentCenter(); return; }
    if (projectStartOriginRef.current === "assignments") { handleOpenAssignmentCenter(); return; }
    if (projectStartOriginRef.current === "workbench" && projectStartWorkbenchIdRef.current) {
      handleOpenAssignmentWorkbench(projectStartWorkbenchIdRef.current); return;
    }
    setProjectStartOpen(false);
    router.replace(selectedSession ? `?session=${encodeURIComponent(selectedSession.id)}` : "/", { scroll: false });
  }, [handleOpenStudentCenter, handleOpenAssignmentCenter, handleOpenAssignmentWorkbench, router, selectedSession]);

  const handleProjectCreated = useCallback((project: ProjectView) => {
    setRefreshKey((key) => key + 1);
    const draftId = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : String(Date.now());
    handleNewSession(draftId, project.folderPath, project.id);
  }, [handleNewSession]);

  // Global keyboard shortcuts (handles Esc, Ctrl+Alt+N etc.)
  useGlobalKeyboardShortcuts({
    onNewSession: () => { void handleNewIndependentSession(); },
  });

  // Hydrate client-built sessions with server-computed identity and project
  // membership so newly created or forked sessions enter the correct list.
  const hydrateSelectedSession = useCallback((sessionId: string) => {
    void fetch("/api/sessions", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ sessions: SessionInfo[] }>) : null))
      .then((d) => {
        const full = d?.sessions.find((s) => s.id === sessionId);
        if (!full) return;
        setSelectedSession((prev) => (
          prev?.id === sessionId
            ? { ...prev, ...full, transient: full.transient ?? false }
            : prev
        ));
      })
      .catch(() => {});
  }, []);

  const handleOpenSession = useCallback(async (sessionId: string) => {
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { cache: "no-store" });
      const data = await response.json() as { info?: SessionInfo; error?: string };
      if (!response.ok || !data.info) throw new Error(data.error ?? `HTTP ${response.status}`);
      handleSelectSession(data.info);
    } catch (error) {
      console.error("[pi-web] failed to open session:", error instanceof Error ? error.message : error);
    }
  }, [handleSelectSession]);

  // Called by ChatWindow when a new session gets its real id from pi
  const handleSessionCreated = useCallback((session: SessionInfo, sourceDraftKey: string) => {
    setRefreshKey((k) => k + 1);
    if (activeNewSessionDraftKeyRef.current !== sourceDraftKey) return;
    invalidatePendingNavigation();
    activeNewSessionDraftKeyRef.current = null;
    if (activeCwd !== session.cwd) {
      setActiveCwd(session.cwd);
      setFileTabs([]);
      setActiveFileTabId(null);
      setRightPanelOpen(false);
    }
    setNewSessionCwd(null);
    setSelectedSession(session);
    hydrateSelectedSession(session.id);
    router.replace(`?session=${encodeURIComponent(session.id)}`, { scroll: false });
  }, [activeCwd, invalidatePendingNavigation, router, hydrateSelectedSession]);

  const deliverSessionNotification = useCallback(({
    targetSession,
    title,
    body,
    tag,
  }: {
    targetSession: SessionInfo | null;
    title: string;
    body: string;
    tag?: string;
  }) => {
    if (!("Notification" in window)) return;

    const fire = () => {
      const sessionUrl = targetSession ? `/?session=${encodeURIComponent(targetSession.id)}` : "/";
      void showBrowserNotification({
        title,
        body,
        sessionUrl,
        tag,
        onClick: () => {
          window.focus();
          if (targetSession) handleSelectSession(targetSession);
        },
      });
    };

    if (Notification.permission === "granted") {
      fire();
      void setupPushSubscription(locale);
    } else if (Notification.permission === "default") {
      void Notification.requestPermission().then((p) => {
        if (p === "granted") {
          fire();
          void setupPushSubscription(locale);
        }
      });
    }
  }, [handleSelectSession, locale]);

  const handleAgentEnd = useCallback(() => {
    setRefreshKey((k) => k + 1);
    if (selectedSession) hydrateSelectedSession(selectedSession.id);

    if (selectedSession?.relation?.kind === "subagent") return;
    if (!shouldShowBrowserNotification()) return;
    const targetSession = selectedSession;
    deliverSessionNotification({
      targetSession,
      title: targetSession?.name ?? translate("i18n.sessionComplete"),
      body: translate("i18n.taskFinished"),
      tag: targetSession ? `pi-session-complete:${targetSession.id}` : "pi-session-complete",
    });
  }, [deliverSessionNotification, hydrateSelectedSession, selectedSession, translate]);

  const handleAttentionNeeded = useCallback((request: BlockingExtensionUiRequest) => {
    if (selectedSession?.relation?.kind === "subagent") return;
    if (!shouldShowBrowserNotification()) return;
    if (!claimExtensionAttentionNotification(request, notifiedAttentionRequestIdsRef.current)) return;

    deliverSessionNotification({
      targetSession: selectedSession,
      title: translate("i18n.attentionNeeded"),
      body: request.method === "custom"
        ? translate("i18n.extensionInputNeeded")
        : request.title,
      tag: `pi-extension-ui:${request.id}`,
    });
  }, [deliverSessionNotification, selectedSession, translate]);

  const renameWorkbenchSession = assignmentCenterOpen ? workbenchShortcutSession?.rename : undefined;
  const handleAutoName = useCallback(async () => {
    const sessionId = shortcutSession?.id;
    if (!sessionId || autoNameStatus.kind === "naming") return;
    if (autoNameTimerRef.current) clearTimeout(autoNameTimerRef.current);
    setActiveTopPanel(null);
    setAutoNameStatus({ kind: "naming" });

    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/auto-name`, {
        method: "POST",
      });
      const body = (await response.json().catch(() => ({}))) as { title?: string; error?: string };
      if (!response.ok || !body.title) {
        throw new Error(body.error || `HTTP ${response.status}`);
      }

      const title = body.title.trim();
      setRefreshKey((key) => key + 1);
      if (activeSessionIdRef.current !== sessionId) return;
      if (renameWorkbenchSession) {
        renameWorkbenchSession(sessionId, title);
      } else {
        setSelectedSession((current) => current?.id === sessionId ? { ...current, name: title } : current);
      }
      setSessionStats((current) => current?.sessionId === sessionId ? { ...current, sessionName: title } : current);
      setAutoNameStatus({ kind: "success" });
      autoNameTimerRef.current = setTimeout(() => setAutoNameStatus({ kind: "idle" }), 1800);
    } catch (error) {
      if (activeSessionIdRef.current !== sessionId) return;
      const message = error instanceof Error ? error.message : String(error);
      setAutoNameStatus({ kind: "error", message });
      autoNameTimerRef.current = setTimeout(() => setAutoNameStatus({ kind: "idle" }), 5000);
    }
  }, [autoNameStatus.kind, renameWorkbenchSession, shortcutSession?.id]);

  useEffect(() => {
    if (autoNameTimerRef.current) clearTimeout(autoNameTimerRef.current);
    setAutoNameStatus({ kind: "idle" });
  }, [shortcutSession?.id]);

  // 上下文压缩后当前消息可能不再包含 user 消息，需同时参考会话文件的消息总数。
  const hasMessages = Boolean(
    shortcutSession
    && (shortcutSession.messageCount > 0
      || (sessionStats?.sessionId === shortcutSession.id && sessionStats.userMessages > 0)),
  );
  const disabled = !shortcutSession || shortcutSession.transient || !hasMessages || autoNameStatus.kind === "naming";
  const titleSuccess = autoNameStatus.kind === "success";
  const titleError = autoNameStatus.kind === "error";
  const titleLabel = autoNameStatus.kind === "naming"
    ? translate("title.generating")
    : titleSuccess
      ? translate("title.updated")
      : titleError
        ? translate("title.failed")
        : translate("title.generate");
  const titleHint = !shortcutSession || shortcutSession.transient
    ? translate("title.unsaved")
    : !hasMessages
      ? translate("title.noMessages")
      : titleError
        ? autoNameStatus.message
        : translate("title.generateSession");

  const handleSessionForked = useCallback((newSessionId: string) => {
    invalidatePendingNavigation();
    activeNewSessionDraftKeyRef.current = null;
    setRefreshKey((k) => k + 1);
    setSessionKey((k) => k + 1);
    setNewSessionCwd(null);
    setSelectedSession((prev) => ({
      ...(prev ?? { path: "", cwd: "", created: "", modified: "", messageCount: 0, firstMessage: "" }),
      id: newSessionId,
      transient: false,
    }));
    hydrateSelectedSession(newSessionId);
    router.replace(`?session=${encodeURIComponent(newSessionId)}`, { scroll: false });
  }, [invalidatePendingNavigation, router, hydrateSelectedSession]);

  const handleInitialRestoreDone = useCallback(() => {
    setInitialSessionRestored(true);
  }, []);

  const handleSessionArchived = useCallback((sessionId: string) => {
    invalidatePendingNavigation();
    setRefreshKey((k) => k + 1);
    if (selectedSession?.id === sessionId) {
      const cwd = selectedSession.cwd;
      const draftId = typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      setNewSessionDraftId(draftId);
      setNewSessionProjectId(selectedSession.minervaProjectId ?? null);
      activeNewSessionDraftKeyRef.current = cwd ? `new:${draftId}:${cwd}` : null;
      setSelectedSession(null);
      setNewSessionCwd(cwd ?? null);
      setSessionKey((k) => k + 1);
      setBranchTree([]);
      setBranchActiveLeafId(null);
      setSystemPrompt(null);
      setSystemTools(null);
      setSystemInfoLoading(false);
      setActiveTopPanel(null);
      router.replace("/", { scroll: false });
    }
  }, [invalidatePendingNavigation, selectedSession, router]);

  const handleOpenFile = useCallback((
    filePath: string,
    fileName: string,
    options?: { sourceSessionId?: string | null; modeHint?: "diff" },
  ) => {
    const sourceSessionId = options?.sourceSessionId;
    const modeHint = options?.modeHint;
    const viewerPath = desktop ? normalizeFilePathSlashes(filePath) : filePath;
    const tabId = `file:${viewerPath}`;
    setFileTabs((prev) => openFileTab(prev, {
      fileName,
      filePath: viewerPath,
      modeHint,
      sourceSessionId,
      tabId,
    }));
    setActiveFileTabId(tabId);
    if (desktop) setDesktopPanel("preview");
    setRightPanelOpen(true);
    // On mobile the file panel is full-screen; close the drawer so it shows.
    if (isMobile) setSidebarOpen(false);
  }, [desktop, isMobile]);

  const handleOpenLinkedFile = useCallback((filePath: string) => {
    handleOpenFile(filePath, getFileName(filePath), { sourceSessionId: selectedSession?.id ?? null });
  }, [handleOpenFile, selectedSession?.id]);

  const handleCloseFileTab = useCallback((tabId: string) => {
    setFileTabs((prev) => {
      const next = prev.filter((t) => t.id !== tabId);
      if (next.length === 0 && !desktop) setRightPanelOpen(false);
      return next;
    });
    setActiveFileTabId((cur) => {
      if (cur !== tabId) return cur;
      const remaining = fileTabs.filter((t) => t.id !== tabId);
      return remaining.length > 0 ? remaining[remaining.length - 1].id : null;
    });
  }, [desktop, fileTabs]);

  const handleViewFullHistory = useCallback(() => {
    if (!shortcutSession) return;
    window.open(
      `/api/sessions/${encodeURIComponent(shortcutSession.id)}/export?inline=1`,
      "_blank",
      "noopener,noreferrer",
    );
  }, [shortcutSession]);

  // Legacy startup cwd is not a user-selected directory for a new independent
  // chat. Allocate before mounting its composer or exposing its file browser.
  useEffect(() => {
    if (!selectedSession && !newSessionCwd && !newSessionProjectId
      && initialSessionRestored && initialCwdStatus === "idle" && startupSessionCount !== null
      && !independentChatError
      && !studentCenterOpen && !assignmentCenterOpen && !projectStartOpen) {
      void handleNewIndependentSession();
    }
  }, [selectedSession, newSessionCwd, newSessionProjectId, initialSessionRestored, initialCwdStatus, startupSessionCount, independentChatError, studentCenterOpen, assignmentCenterOpen, projectStartOpen, handleNewIndependentSession]);
  const effectiveNewSessionCwd = newSessionCwd ?? (selectedSession === null && newSessionProjectId ? activeCwd : null);
  const newSessionDraftKey = selectedSession === null && effectiveNewSessionCwd
    ? `new:${newSessionDraftId}:${effectiveNewSessionCwd}`
    : null;
  useLayoutEffect(() => {
    activeNewSessionDraftKeyRef.current = newSessionDraftKey;
  }, [newSessionDraftKey]);
  const showDataCenter = studentCenterOpen || assignmentCenterOpen;

  useEffect(() => {
    if (!desktop) return;
    setDesktopHistory((history) => {
      if (history.entries[history.index] === desktopArea) return history;
      const entries = [...history.entries.slice(0, history.index + 1), desktopArea].slice(-40);
      return { entries, index: entries.length - 1 };
    });
  }, [desktop, desktopArea]);

  const openDesktopArea = (area: DesktopArea) => {
    if (area === desktopArea && !projectStartOpen) return;
    switch (area) {
      case "students":
        handleOpenStudentCenter();
        break;
      case "assignments":
        handleOpenAssignmentCenter();
        break;
      case "agent":
        invalidatePendingNavigation();
        setStudentCenterOpen(false);
        setAssignmentCenterOpen(false);
        setWorkbenchAssignmentId(null);
        setWorkbenchForkSessionId(null);
        setProjectStartOpen(false);
        setActiveTopPanel(null);
        router.replace(selectedSession ? "?session=" + encodeURIComponent(selectedSession.id) : "/", { scroll: false });
        break;
    }
  };

  const navigateDesktopHistory = (direction: -1 | 1) => {
    const index = desktopHistory.index + direction;
    const area = desktopHistory.entries[index];
    if (!area) return;
    setDesktopHistory({ entries: desktopHistory.entries, index });
    openDesktopArea(area);
  };
  const settingsOpen = settingsSection !== null;
  useLayoutEffect(() => {
    if (settingsOpen) return;
    settingsTriggerRef.current?.focus({ preventScroll: true });
    settingsTriggerRef.current = null;
  }, [settingsOpen]);

  const navigationAvailable = !settingsOpen && !desktopSearchOpen && !projectTrustDialogOpen;
  const canNavigateBack = navigationAvailable && desktopHistory.index > 0;
  const canNavigateForward = navigationAvailable && desktopHistory.index < desktopHistory.entries.length - 1;
  const syncNativeSearchPalette = desktopSearchOpen && !webCaption;

  useLayoutEffect(() => {
    if (webCaption) (window as NativeNavigationWindow).chrome?.webview?.postMessage("minerva-window:ready");
  }, [webCaption]);

  useEffect(() => {
    if (!nativeNavigation || webCaption) return;
    const bridge = (window as NativeNavigationWindow).chrome?.webview;
    bridge?.postMessage("minerva-history:state:" + Number(canNavigateBack) + ":" + Number(canNavigateForward) + ":" + locale);
  }, [nativeNavigation, webCaption, canNavigateBack, canNavigateForward, locale]);

  useEffect(() => {
    if (!nativeNavigation || webCaption) return;
    const bridge = (window as NativeNavigationWindow).chrome?.webview;
    const onMessage = (event: Event) => {
      const command = (event as MessageEvent).data;
      if (command === "minerva-history:back" && canNavigateBack) navigateDesktopHistory(-1);
      else if (command === "minerva-history:forward" && canNavigateForward) navigateDesktopHistory(1);
    };
    bridge?.addEventListener("message", onMessage);
    return () => bridge?.removeEventListener("message", onMessage);
  }, [nativeNavigation, webCaption, canNavigateBack, canNavigateForward, navigateDesktopHistory]);

  useLayoutEffect(() => {
    if (!nativeNavigation) return;
    const shell = document.querySelector(".minerva-desktop");
    const pixel = document.createElement("canvas").getContext("2d");
    if (!shell || !pixel) return;
    const shellStyle = getComputedStyle(shell);
    const searchDialog = unifiedTitleBar && syncNativeSearchPalette
      ? document.querySelector(".minerva-desktop-search[open]")
      : null;
    const backdrop = searchDialog ? getComputedStyle(searchDialog, "::backdrop").backgroundColor : null;

    // Match the WebView backdrop on both the caption surface and its glyphs.
    const composeColor = (base: string) => {
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = base;
      pixel.fillRect(0, 0, 1, 1);
      if (backdrop) {
        pixel.fillStyle = backdrop;
        pixel.fillRect(0, 0, 1, 1);
      }
      const [red, green, blue] = pixel.getImageData(0, 0, 1, 1).data;
      return [red, green, blue].map((channel) => channel.toString(16).padStart(2, "0")).join("");
    };

    const host = window as NativeNavigationWindow;
    const background = composeColor(shellStyle.backgroundColor);
    const foreground = host.__minervaCaptionForeground ? composeColor(shellStyle.color) : null;
    host.chrome?.webview?.postMessage("minerva-frame:palette:#" + background + (foreground ? ":#" + foreground : ""));
  }, [syncNativeSearchPalette, isDark, nativeNavigation, unifiedTitleBar]);
  const showPageSidebarToggle = !projectStartOpen && (studentCenterOpen || assignmentCenterOpen);
  const showChat = !showDataCenter && !projectStartOpen && (selectedSession !== null || effectiveNewSessionCwd !== null);
  const activeMinervaProjectId = selectedSession ? selectedSession.minervaProjectId ?? null : newSessionProjectId;
  useEffect(() => {
    if (!activeMinervaProjectId) { setActiveMinervaProject(null); return; }
    let cancelled = false;
    void fetch("/api/projects", { cache: "no-store" }).then((response) => response.json())
      .then((body: { projects?: { id: string; name: string; folderPath: string }[] }) => {
        if (!cancelled) setActiveMinervaProject(body.projects?.find((project) => project.id === activeMinervaProjectId) ?? null);
      }).catch(() => { if (!cancelled) setActiveMinervaProject(null); });
    return () => { cancelled = true; };
  }, [activeMinervaProjectId, refreshKey]);
  const topBarTitle = projectStartOpen
    ? "新建项目"
    : studentCenterOpen
    ? "学生中心"
    : assignmentCenterOpen
      ? "试题"
      : selectedSession
        ? sessionDisplayTitle(selectedSession)
        : showChat
          ? translate("i18n.newSession")
          : null;
  useSidebarTitlePlacement(sidebarWindow.panelRef, topBarTitleRef, sidebarCanMove && !showPageSidebarToggle, topBarTitle);
  const projectTrustCwd = selectedSession?.cwd ?? effectiveNewSessionCwd;
  const openSettings = (trigger: HTMLButtonElement, section: SettingsSection = "general") => {
    settingsTriggerRef.current = trigger;
    setSettingsSection(section);
  };
  // While restoring initial session from URL, don't show the placeholder
  const showPlaceholder = initialSessionRestored && !showChat && !projectStartOpen;
  const startupContentReady = projectStartOpen
    ? true
    : studentCenterOpen
    ? startupStudentCenterReady
    : assignmentCenterOpen
      ? startupAssignmentCenterReady
    : showChat
      ? startupChatReadyKey === sessionKey
      : startupSessionCount === 0 || initialCwdStatus === "error" || Boolean(independentChatError);
  const startupReady = startupSessionCount !== null
    && initialSessionRestored
    && initialCwdStatus !== "validating"
    && startupContentReady;

  useEffect(() => {
    if (startupReady) window.dispatchEvent(new Event("minerva:startup-ready"));
  }, [startupReady]);

  useEffect(() => {
    setProjectTrust(null);
    setProjectTrustDialogOpen(false);
    setProjectTrustError(null);
    if (!projectTrustCwd) return;

    const controller = new AbortController();
    fetch(`/api/project-trust?cwd=${encodeURIComponent(projectTrustCwd)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json() as ProjectTrustStatus & { error?: string };
        if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
        setProjectTrust(data);
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        console.error("Failed to load project trust:", error);
      });
    return () => controller.abort();
  }, [projectTrustCwd]);

  const handleTrustProject = useCallback(async () => {
    if (!projectTrustCwd || projectTrustBusy) return;
    setProjectTrustBusy(true);
    setProjectTrustError(null);
    try {
      const response = await fetch("/api/project-trust", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd: projectTrustCwd }),
      });
      const data = await response.json() as ProjectTrustStatus & { error?: string };
      if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
      setProjectTrust(data);
      setProjectTrustDialogOpen(false);
      settingsCache.invalidate(settingsKeys.runtimeModels(projectTrustCwd));
      settingsCache.invalidate(settingsKeys.skills(projectTrustCwd));
      settingsCache.invalidate(settingsKeys.plugins(projectTrustCwd));
      settingsCache.invalidateFamilies("grading");
      setModelsRefreshKey((key) => key + 1);
      setSessionKey((key) => key + 1);
    } catch (error) {
      setProjectTrustError(error instanceof Error ? error.message : String(error));
    } finally {
      setProjectTrustBusy(false);
    }
  }, [projectTrustBusy, projectTrustCwd]);

  const activeFileTab = fileTabs.find((tab) => tab.id === activeFileTabId) ?? null;
  const workspaceMode = desktopPanel === "preview" && !activeFileTab ? "files" : desktopPanel;
  const showWorkspacePreview = !desktop || workspaceMode === "preview";
  const desktopPanelModes: { id: DesktopPanel; label: string }[] = [
    { id: "files", label: translate("desktop.files") },
    { id: "changes", label: translate("desktop.changes") },
    { id: "session", label: translate("desktop.session") },
  ];
  if (activeFileTab) desktopPanelModes.push({ id: "preview", label: translate("desktop.preview") });
  const activeCwdName = activeMinervaProjectId
    ? activeMinervaProject?.name ?? (activeCwd ? getFileName(activeCwd) || activeCwd : null)
    : activeCwd ? "常规聊天" : null;
  const windowTitle = projectStartOpen
    ? "新建项目 - Minerva"
    : studentCenterOpen
    ? "学生中心 - Minerva"
    : assignmentCenterOpen
      ? "试题 - Minerva"
    : activeCwdName ? `${activeCwdName} - Minerva` : "Minerva";

  useEffect(() => {
    const syncWindowTitle = () => {
      if (document.title !== windowTitle) document.title = windowTitle;
    };

    syncWindowTitle();
    const observer = new MutationObserver(syncWindowTitle);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [windowTitle]);

  const sidebarContent = (
    <>
      <SessionSidebar
        desktopView={desktop ? "agent" : undefined}
        headerDrag={sidebarCanMove ? {
          ...sidebarWindow.moveProps,
          tabIndex: 0,
          role: "group",
          "aria-label": translate("sidebar.moveWindow"),
          title: translate("sidebar.moveWindow"),
        } : undefined}
        headerAction={desktop ? (desktopArea === "agent" && (
          <button
            type="button"
            className="minerva-sidebar-header-button"
            title={translate("desktop.searchChats")}
            aria-label={translate("desktop.searchChats")}
            aria-keyshortcuts="Control+K"
            onClick={() => setDesktopSearchOpen(true)}
          >
            <UiIcon icon={Search} size={16} aria-hidden="true" />
          </button>
        )) : sidebarOpen && (
          <button
            ref={sidebarToggleRef}
            type="button"
            className="minerva-sidebar-header-button"
            onClick={handleSidebarToggle}
            title={translate("sidebar.hide")}
            aria-label={translate("sidebar.hide")}
            aria-expanded={true}
            aria-controls="session-sidebar"
          >
            <UiIcon icon={LucidePanelLeftClose} aria-hidden="true" width="16" height="16" />
          </button>
        )}
        selectedSessionId={showDataCenter || projectStartOpen ? null : selectedSession?.id ?? null}
        studentCenterActive={studentCenterOpen}
        onOpenStudentCenter={handleOpenStudentCenter}
        assignmentCenterActive={assignmentCenterOpen}
        onOpenAssignmentCenter={handleOpenAssignmentCenter}
        onOpenAssignmentWorkbench={handleOpenAssignmentWorkbench}
        onSelectSession={handleSelectSession}
        onNewSession={handleNewSession}
        onNewIndependentSession={handleNewIndependentSession}
        independentChatBusy={independentChatBusy}
        independentChatError={independentChatError}
        onCreateProject={handleOpenProjectStart}
        onProjectsChanged={() => setRefreshKey((key) => key + 1)}
        activeMinervaProjectId={showChat && !independentChatBusy ? activeMinervaProjectId : null}
        initialSessionId={initialSessionId}
        onInitialRestoreDone={handleInitialRestoreDone}
        refreshKey={refreshKey}
        onSessionArchived={handleSessionArchived}
        onBackgroundTaskDone={handleBackgroundTaskDone}
        onRunningSessionIdsChange={handleRunningSessionIdsChange}
        onSessionsChange={handleSessionsChange}
        onInitialLoadComplete={handleInitialSessionLoadComplete}
      />
      {!desktop && <div className="minerva-sidebar-settings" style={{ padding: "8px", flexShrink: 0, display: "flex" }}>
        <button
          type="button"
          onClick={(event) => openSettings(event.currentTarget)}
          title={translate("common.settings")}
          aria-label={translate("common.settings")}
          style={{
            flex: 1, display: "flex", alignItems: "center", justifyContent: "flex-start", gap: 6,
            height: 32, padding: "0 11px", background: "none", border: "none",
            borderRadius: 9, color: "var(--text-muted)", cursor: "pointer",
            fontSize: 12, transition: "background 0.12s, color 0.12s",
          }}
          onMouseEnter={(event) => { event.currentTarget.style.background = "var(--bg-hover)"; event.currentTarget.style.color = "var(--text)"; }}
          onMouseLeave={(event) => { event.currentTarget.style.background = "none"; event.currentTarget.style.color = "var(--text-muted)"; }}
        >
          <UiIcon icon={LucideSettings} size={16} />
          <span>{translate("common.settings")}</span>
        </button>
      </div>}
    </>
  );

  const renderProjectTrustWarning = (mobileBanner: boolean) => {
    if (!showChat || !projectTrust?.requiresTrust || projectTrust.trusted) return null;
    return (
      <button
        type="button"
        onClick={() => {
          setProjectTrustError(null);
          setProjectTrustDialogOpen(true);
        }}
        title={translate("trust.resourcesNotLoaded")}
        aria-label={translate("trust.resourcesNotLoaded")}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: mobileBanner ? "flex-start" : "center",
          gap: 6,
          width: mobileBanner ? "100%" : undefined,
          minHeight: mobileBanner ? 32 : undefined,
          height: mobileBanner ? undefined : "100%",
          padding: mobileBanner ? "6px 12px" : "0 12px",
          background: mobileBanner ? "color-mix(in srgb, #d97706 8%, var(--bg-panel))" : "none",
          border: "none",
          borderRight: mobileBanner ? "none" : "1px solid var(--border)",
          borderBottom: mobileBanner ? "1px solid var(--border)" : "none",
          color: "#d97706",
          cursor: "pointer",
          flexShrink: 0,
          fontSize: 11,
          lineHeight: 1.35,
          textAlign: "left",
        }}
        data-mobile-trust-banner={mobileBanner ? "true" : undefined}
      >
        <UiIcon icon={LucideShieldAlert} aria-hidden="true" width="13" height="13" style={{ flexShrink: 0 }} />
        <span>{translate("trust.resourcesNotLoaded")}</span>
      </button>
    );
  };

  const renderChatToolbarActions = (mobile: boolean) => {
    if (!hasSubagentSessions && !sessionHasBranches) return null;
    if (!mobile && !showChat) return null;
    return (
      <div className="minerva-chat-toolbar-actions" style={{ display: "flex", alignItems: "stretch", height: "100%" }}>
        {hasSubagentSessions && (
          <button
            type="button"
            onClick={() => {
              if (desktop) { setDesktopPanel("session"); setRightPanelOpen(true); }
              else toggleTopPanel("agents", mobile);
            }}
            title={translate("agentSwitcher.title")}
            aria-label={translate("agentSwitcher.title")}
            aria-pressed={desktop ? rightPanelOpen && workspaceMode === "session" : activeTopPanel === "agents"}
            style={{
              position: "relative",
              display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
              width: mobile ? TOP_BAR_ICON_BUTTON_SIZE : undefined,
              height: "100%", padding: mobile ? 0 : "0 12px",
              background: activeTopPanel === "agents" ? "var(--bg-selected)" : "none",
              border: "none",
              borderTop: activeTopPanel === "agents" ? "2px solid var(--accent)" : "2px solid transparent",
              borderRight: "1px solid var(--border)",
              color: activeTopPanel === "agents" ? "var(--text)" : "var(--text-muted)",
              cursor: "pointer", flexShrink: 0, fontSize: 11, whiteSpace: "nowrap",
              transition: "color 0.1s, background 0.1s",
            }}
            data-mobile-toolbar-action={mobile ? "agents" : undefined}
          >
            <UiIcon icon={LucideBot} aria-hidden="true" width="13" height="13" />
            {!mobile && <span>{translate("agentSwitcher.title")}</span>}
            <span
              aria-hidden="true"
              style={{
                minWidth: 15, height: 15, padding: "0 4px", display: "grid", placeItems: "center",
                borderRadius: 7, background: "var(--bg-selected)", color: "var(--accent)",
                fontSize: 10, lineHeight: 1, fontVariantNumeric: "tabular-nums",
                ...(mobile ? { position: "absolute", top: 2, right: 2, minWidth: 13, height: 13, padding: "0 3px", fontSize: 9 } : {}),
              }}
            >
              {activeSessionFamily!.subagents.length}
            </span>
          </button>
        )}
        {sessionHasBranches && (mobile ? (
          <button
            type="button"
            onClick={() => toggleTopPanel("branches", true)}
            title={translate("i18n.branches")}
            aria-label={translate("i18n.branches")}
            aria-pressed={activeTopPanel === "branches"}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center",
              width: TOP_BAR_ICON_BUTTON_SIZE, height: "100%", padding: 0,
              background: activeTopPanel === "branches" ? "var(--bg-selected)" : "none",
              border: "none",
              borderTop: activeTopPanel === "branches" ? "2px solid var(--accent)" : "2px solid transparent",
              borderRight: "1px solid var(--border)",
              color: activeTopPanel === "branches" ? "var(--text)" : "var(--text-muted)",
              cursor: "pointer", flexShrink: 0,
            }}
            data-mobile-toolbar-action="branches"
          >
            <UiIcon icon={LucideGitBranch} aria-hidden="true" width="12" height="12" style={{ color: branchTree.length > 0 ? "var(--accent)" : "var(--text-dim)" }} />
          </button>
        ) : (
          <BranchNavigator
            tree={branchTree}
            activeLeafId={branchActiveLeafId}
            onLeafChange={handleBranchLeafChange}
            inline
            containerRef={topBarRef}
            open={activeTopPanel === "branches"}
            onToggle={() => toggleTopPanel("branches")}
            hasSession
          />
        ))}
      </div>
    );
  };

  const renderSessionStatsButton = (mobile: boolean) => {
    if (!mobile && (!showChat || (!sessionStats && !contextUsage))) return null;

    const tokens = sessionStats?.tokens;
    const cost = sessionStats?.cost ?? 0;
    const formatCompact = (value: number) => value >= 1_000_000
      ? `${(value / 1_000_000).toFixed(1)}M`
      : value >= 1000
        ? `${(value / 1000).toFixed(0)}k`
        : String(value);
    const costText = cost > 0 ? (cost >= 0.01 ? `$${cost.toFixed(2)}` : `<$0.01`) : null;

    let contextColor = "var(--text-muted)";
    let desktopContextText: string | null = null;
    let mobileContextText: string | null = null;
    if (contextUsage?.contextWindow) {
      const percent = contextUsage.percent;
      if (percent !== null && percent > 90) contextColor = "#ef4444";
      else if (percent !== null && percent > 70) contextColor = "rgba(234,179,8,0.95)";
      desktopContextText = percent !== null
        ? `${percent.toFixed(0)}% / ${formatCompact(contextUsage.contextWindow)}`
        : `? / ${formatCompact(contextUsage.contextWindow)}`;
      mobileContextText = percent !== null ? `${percent.toFixed(0)}%` : null;
    }

    const tooltipParts: string[] = [];
    if (tokens) {
      tooltipParts.push(`in: ${tokens.input.toLocaleString(locale)}`);
      tooltipParts.push(`out: ${tokens.output.toLocaleString(locale)}`);
      tooltipParts.push(`cache read: ${tokens.cacheRead.toLocaleString(locale)}`);
      tooltipParts.push(`cache write: ${tokens.cacheWrite.toLocaleString(locale)}`);
      if (cost > 0) tooltipParts.push(`cost: $${cost.toFixed(4)}`);
    }
    if (contextUsage?.contextWindow) {
      const percent = contextUsage.percent;
      tooltipParts.push(`context: ${percent !== null ? percent.toFixed(1) + "%" : "unknown"} of ${contextUsage.contextWindow.toLocaleString()} tokens`);
    }
    const tooltip = tooltipParts.join("  |  ");
    const covered = mobile && isNarrowMobile && mobileToolbarMoreOpen;
    const hasMobileValues = Boolean(
      (tokens && (tokens.input > 0 || tokens.output > 0))
      || costText
      || mobileContextText,
    );

    return (
      <button
        type="button"
        onClick={() => toggleTopPanel("session")}
        disabled={!showChat || covered}
        tabIndex={covered ? -1 : undefined}
        title={tooltip || translate("session.title")}
        aria-label={translate("session.title")}
        aria-pressed={activeTopPanel === "session"}
        aria-hidden={covered ? true : undefined}
        className={mobile ? "mobile-session-stats" : undefined}
        data-mobile-toolbar-stats={mobile ? "true" : undefined}
        style={{
          marginLeft: mobile ? 0 : "auto",
          display: "flex", alignItems: "center", justifyContent: "flex-end",
          flex: mobile ? 1 : undefined,
          minWidth: 0,
          gap: mobile ? 7 : 10,
          paddingLeft: mobile ? 6 : 12,
          paddingRight: mobile ? 6 : 12,
          height: "100%",
          overflow: "hidden",
          visibility: covered ? "hidden" : "visible",
          pointerEvents: covered ? "none" : "auto",
          background: activeTopPanel === "session" ? "var(--bg-selected)" : "none",
          border: "none",
          borderTop: activeTopPanel === "session" ? "2px solid var(--accent)" : "2px solid transparent",
          fontSize: 11, color: "var(--text-muted)",
          whiteSpace: "nowrap", cursor: showChat ? "pointer" : "default",
          fontVariantNumeric: "tabular-nums",
          transition: "color 0.1s, background 0.1s",
        }}
        onMouseEnter={(event) => {
          if (showChat && !covered) event.currentTarget.style.color = "var(--text)";
        }}
        onMouseLeave={(event) => {
          event.currentTarget.style.color = activeTopPanel === "session" ? "var(--text)" : "var(--text-muted)";
        }}
      >
        {mobile ? (
          <>
            {tokens && tokens.input > 0 && (
              <span className="mobile-session-stat-io" style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
                <UiIcon icon={LucideArrowUp} aria-hidden="true" width="10" height="10" />
                {formatCompact(tokens.input)}
              </span>
            )}
            {tokens && tokens.output > 0 && (
              <span className="mobile-session-stat-io" style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
                <UiIcon icon={LucideArrowDown} aria-hidden="true" width="10" height="10" />
                {formatCompact(tokens.output)}
              </span>
            )}
            {costText && (
              <span className="mobile-session-stat-cost" style={{ flexShrink: 0 }}>
                {costText}
              </span>
            )}
            {mobileContextText && (
              <span style={{ color: contextColor, flexShrink: 0 }}>
                {mobileContextText}
              </span>
            )}
            {!hasMobileValues && showChat && (
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", color: "var(--text-dim)" }}>
                {translate("session.title")}
              </span>
            )}
          </>
        ) : (
          <>
            {tokens && tokens.input > 0 && (
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <UiIcon icon={LucideArrowUp} aria-hidden="true" width="12" height="12" />
                {formatCompact(tokens.input)}
              </span>
            )}
            {tokens && tokens.output > 0 && (
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <UiIcon icon={LucideArrowDown} aria-hidden="true" width="12" height="12" />
                {formatCompact(tokens.output)}
              </span>
            )}
            {tokens && tokens.cacheRead > 0 && (
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <UiIcon icon={LucideRotateCcw} aria-hidden="true" width="12" height="12" />
                {formatCompact(tokens.cacheRead)}
              </span>
            )}
            {costText && (
              <span style={{ display: "flex", alignItems: "center" }}>
                {costText}
              </span>
            )}
            {desktopContextText && (
              <span style={{ display: "flex", alignItems: "center", gap: 4, color: contextColor }}>
                <UiIcon icon={LucideGauge} aria-hidden="true" width="12" height="12" />
                {desktopContextText}
              </span>
            )}
          </>
        )}
      </button>
    );
  };

  const renderMainFileToggle = (mobile: boolean) => {
    const covered = mobile && isNarrowMobile && mobileToolbarMoreOpen;
    return (
      <button
        type="button"
        onClick={handleRightPanelToggle}
        className={desktop ? "minerva-desktop-workspace-toggle" : undefined}
        disabled={covered}
        tabIndex={covered ? -1 : undefined}
        aria-controls="file-panel"
        aria-expanded={rightPanelOpen}
        aria-hidden={covered ? true : undefined}
        title={desktop ? translate("desktop.workspace") : rightPanelOpen ? translate("files.hidePanel") : translate("files.showPanel")}
        aria-label={desktop ? translate("desktop.workspace") : rightPanelOpen ? translate("files.hidePanel") : translate("files.showPanel")}
        data-mobile-toolbar-file={mobile ? "true" : undefined}
        style={{
          marginLeft: !mobile && !sessionStats && !contextUsage ? "auto" : 0,
          display: "flex", alignItems: "center", justifyContent: "center",
          width: TOP_BAR_ICON_BUTTON_SIZE, height: TOP_BAR_ICON_BUTTON_SIZE, padding: 0,
          visibility: covered ? "hidden" : "visible",
          pointerEvents: covered ? "none" : "auto",
          background: rightPanelOpen ? "var(--bg-selected)" : "none",
          border: "none", borderLeft: "1px solid var(--border)",
          color: rightPanelOpen ? "var(--text)" : "var(--text-muted)",
          cursor: "pointer", flexShrink: 0, transition: "color 0.12s, background 0.12s",
        }}
        onMouseEnter={(event) => { if (!covered) event.currentTarget.style.color = "var(--text)"; }}
        onMouseLeave={(event) => { event.currentTarget.style.color = rightPanelOpen ? "var(--text)" : "var(--text-muted)"; }}
      >
        <UiIcon icon={rightPanelOpen ? LucidePanelRightClose : LucidePanelRightOpen} aria-hidden="true" width="16" height="16" />
        {desktop && <span>{translate("desktop.workspace")}</span>}
      </button>
    );
  };

  const sidebarToggle = !desktop && !sidebarOpen && (
    <button
      ref={sidebarToggleRef}
      type="button"
      onClick={handleSidebarToggle}
      title={translate("sidebar.show")}
      aria-label={translate("sidebar.show")}
      aria-expanded={false}
      aria-controls="session-sidebar"
      className={showPageSidebarToggle ? "minerva-page-sidebar-toggle" : undefined}
      style={showPageSidebarToggle ? undefined : {
        display: "flex", alignItems: "center", justifyContent: "center",
        width: TOP_BAR_ICON_BUTTON_SIZE, height: TOP_BAR_ICON_BUTTON_SIZE, padding: 0,
        background: "none", border: "none", borderRight: "1px solid var(--border)",
        color: "var(--text-muted)", cursor: "pointer", flexShrink: 0, transition: "color 0.12s",
      }}
      onMouseEnter={(event) => { event.currentTarget.style.color = "var(--text)"; }}
      onMouseLeave={(event) => { event.currentTarget.style.color = "var(--text-muted)"; }}
    >
      <UiIcon icon={LucidePanelLeftOpen} aria-hidden="true" width="18" height="18" />
    </button>
  );

  const chatSessionId = showChat && !selectedSession?.transient ? selectedSession?.id : undefined;
  useEffect(() => {
    setChatAssignment(null);
    setRecordsSessionId(null);
    if (!chatSessionId) return;
    const controller = new AbortController();
    void fetch(`/api/assignment-workbench?session_id=${encodeURIComponent(chatSessionId)}`, {
      cache: "no-store", signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) return;
      const { assignment } = await response.json() as { assignment: { id: string; fork: boolean } | null };
      if (assignment && !controller.signal.aborted) {
        setChatAssignment({ sessionId: chatSessionId, ...assignment });
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [chatSessionId]);

  const linkedAssignment = chatAssignment?.sessionId === chatSessionId ? chatAssignment : null;
  const linkedProcess: WorkbenchProcessControl | undefined = linkedAssignment ? {
    available: true,
    visible: false,
    onToggle: () => handleOpenAssignmentWorkbench(linkedAssignment.id,
      linkedAssignment.fork ? linkedAssignment.sessionId : null, true),
  } : undefined;

  const renderShortcutOrb = (process?: WorkbenchProcessControl, placement: "inline" | "floating" = desktop ? "inline" : "floating", onOpenSessionRecords?: () => void) => <ShortcutOrb
    placement={placement}
    themeLabel={translate("shortcut.theme")}
    themePreference={preference}
    themeOptions={[
      { id: "light", label: translate("settings.themeLight") },
      { id: "dark", label: translate("settings.themeDark") },
      { id: "auto", label: translate("settings.themeSystem") },
    ]}
    languageLabel={translate("shortcut.language")}
    toolsLabel={translate("shortcut.tools")}
    toolControl={showChat ? toolPresetControl : workbenchToolControl}
    toolOptions={desktop ? TOOL_PRESET_VALUES.map((id) => ({ id, label: translate("desktop.preset." + id) })) : [
      { id: "none", label: translate("chat.chatOnly"), hint: translate("chat.chatOnly") },
      { id: "read-only", label: "read-only", hint: translate("chat.readOnlyTools", { count: 4 }) },
      { id: "default", label: "default", hint: translate("chat.builtInTools", { count: 4 }) },
      { id: "full", label: "full", hint: translate("chat.allBuiltInTools") },
    ]}
    locale={locale}
    locales={supportedLocales.map((plugin) => ({ id: plugin.id, label: plugin.label }))}
    titleLabel={titleLabel}
    titleHint={titleHint}
    titleDisabled={disabled}
    titleBusy={autoNameStatus.kind === "naming"}
    titleSuccess={titleSuccess}
    titleError={titleError}
    historyLabel={translate("history.label")}
    historyHint={shortcutSession ? translate("history.full") : translate("history.unsaved")}
    historyDisabled={!shortcutSession || shortcutSession.transient === true}
    showSessionActions={Boolean(shortcutSession && !shortcutSession.transient)}
    sessionRecordsLabel={translate("workbench.sessionRecords")}
    onOpenSessionRecords={onOpenSessionRecords}
    contextActionLabel={process?.available
      ? translate(process.visible ? "workbench.returnCurrent" : "workbench.viewRawProcess")
      : undefined}
    contextActionHint={process?.available
      ? translate(process.visible ? "workbench.returnCurrentHint" : "workbench.viewRawProcessHint")
      : undefined}
    openLabel={translate("shortcut.orb")}
    closeLabel={translate("shortcut.close")}
    onSetTheme={setThemePreference}
    onSetLocale={(next) => setLocale(next as typeof locale)}
    onGenerateTitle={() => { void handleAutoName(); }}
    onViewHistory={handleViewFullHistory}
    onContextAction={process?.available ? process.onToggle : undefined}
  />;

  const shortcutOrb = showChat && renderShortcutOrb(linkedProcess, undefined,
    linkedAssignment ? () => setRecordsSessionId(linkedAssignment.sessionId) : undefined);

  return (
    <>
      {linkedAssignment && recordsSessionId === linkedAssignment.sessionId && (
        <AssignmentSessionRecords
          assignmentId={linkedAssignment.id}
          onClose={() => setRecordsSessionId(null)}
          onOpen={(forkSessionId) => {
            setRecordsSessionId(null);
            handleOpenAssignmentWorkbench(linkedAssignment.id, forkSessionId);
          }}
          onAssignmentMoved={() => setRefreshKey((key) => key + 1)}
          onRecordArchived={(forkSessionId) => {
            if (forkSessionId === (linkedAssignment.fork ? linkedAssignment.sessionId : null)) {
              setRecordsSessionId(null);
              handleSessionArchived(linkedAssignment.sessionId);
            }
          }}
        />
      )}
    <StartupSplash ready={startupReady} />
    <style>{`
      @keyframes session-info-pop {
        0% {
          opacity: 0;
          transform: translateY(-24px);
          filter: blur(6px);
          box-shadow: 0 2px 8px rgba(0,0,0,0);
        }
        55% {
          opacity: 1;
          transform: translateY(0);
          filter: blur(0);
          background: color-mix(in srgb, var(--accent) 8%, var(--bg-panel));
          box-shadow: 0 18px 44px color-mix(in srgb, var(--accent) 18%, transparent);
        }
        100% {
          opacity: 1;
          transform: translateY(0);
          filter: blur(0);
          background: var(--bg-panel);
          box-shadow: 0 10px 28px rgba(0,0,0,0.10);
        }
      }
      @keyframes session-info-light-wash {
        0% {
          opacity: 0;
          transform: translateX(-110%) skewX(-16deg);
        }
        24% {
          opacity: 0.42;
        }
        100% {
          opacity: 0;
          transform: translateX(115%) skewX(-16deg);
        }
      }
      .session-info-popover {
        position: relative;
        overflow: hidden;
        transform-origin: top right;
        animation: session-info-pop 360ms ease-out both;
        will-change: transform, opacity, filter, background, box-shadow;
      }
      .session-info-popover::after {
        content: "";
        position: absolute;
        top: 0;
        bottom: 0;
        left: 0;
        width: 44%;
        pointer-events: none;
        background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent) 24%, transparent), transparent);
        animation: session-info-light-wash 620ms ease-out both;
      }
      @media (prefers-reduced-motion: reduce) {
        .session-info-popover,
        .session-info-popover::after {
          animation: none;
        }
      }
      .mobile-session-stats {
        container-type: inline-size;
      }
      @container (max-width: 158px) {
        .mobile-session-stat-io {
          display: none !important;
        }
      }
      @container (max-width: 88px) {
        .mobile-session-stat-cost {
          display: none !important;
        }
      }
      @media (max-width: 640px) {
        .sidebar-overlay-backdrop.sidebar-mobile-pending {
          opacity: 0 !important;
          pointer-events: none !important;
        }
      }
    `}</style>
    <div className={webCaption ? "minerva-app minerva-desktop has-web-caption" : desktop ? "minerva-app minerva-desktop" : "minerva-app"}
      inert={settingsOpen} style={{
      display: "flex",
      width: "100%",
      height: "var(--app-viewport-height, 100dvh)",
      paddingLeft: "env(safe-area-inset-left)",
      paddingRight: "env(safe-area-inset-right)",
      overflow: "hidden",
      background: "var(--bg)",
    }}>
      {desktop && (
        <header className={unifiedTitleBar ? "minerva-desktop-appbar is-window-titlebar" : "minerva-desktop-appbar"}
          aria-label="Minerva"
          >
          {webCaption && (
            <div className="minerva-desktop-caption-left">
              <div className="minerva-desktop-caption-identity">
                <span className="minerva-desktop-caption-mark" aria-hidden="true" />
                Minerva
              </div>
              <button type="button" className="minerva-desktop-caption-button"
                aria-label={translate("desktop.previousArea")} title={translate("desktop.previousArea")}
                disabled={!canNavigateBack} onClick={() => navigateDesktopHistory(-1)}>
                <span aria-hidden="true">{"\uE72B"}</span>
              </button>
              <button type="button" className="minerva-desktop-caption-button"
                aria-label={translate("desktop.nextArea")} title={translate("desktop.nextArea")}
                disabled={!canNavigateForward} onClick={() => navigateDesktopHistory(1)}>
                <span aria-hidden="true">{"\uE72A"}</span>
              </button>
            </div>
          )}
          <div className="minerva-desktop-app-navigation">
            {desktopHasSidebar && (
              <button ref={sidebarToggleRef} type="button" className="minerva-desktop-icon"
                aria-controls="session-sidebar" aria-expanded={sidebarVisible}
                title={translate(sidebarVisible ? "sidebar.hide" : "sidebar.show")}
                aria-label={translate(sidebarVisible ? "sidebar.hide" : "sidebar.show")}
                onClick={handleSidebarToggle}>
                <UiIcon icon={sidebarVisible ? LucidePanelLeftClose : LucidePanelLeftOpen} size={17} />
              </button>
            )}
            {!nativeNavigation && <>
            <button type="button" className="minerva-desktop-icon" title={translate("desktop.previousArea")}
              aria-label={translate("desktop.previousArea")} disabled={desktopHistory.index <= 0}
              onClick={() => navigateDesktopHistory(-1)}><UiIcon icon={ArrowLeft} size={17} /></button>
            <button type="button" className="minerva-desktop-icon" title={translate("desktop.nextArea")}
              aria-label={translate("desktop.nextArea")} disabled={desktopHistory.index >= desktopHistory.entries.length - 1}
              onClick={() => navigateDesktopHistory(1)}><UiIcon icon={ArrowRight} size={17} /></button>
            </>}
          </div>
        </header>
      )}
      <div ref={desktopBodyRef} className="minerva-shell-body">
      {desktop && (
        <nav ref={desktopAreaRailRef} className="minerva-desktop-area-rail" aria-label={translate("desktop.areas")}>
          <span className="minerva-desktop-area-tile" aria-hidden="true" />
          <span className="minerva-desktop-area-bar" aria-hidden="true" />
          {([
            { id: "agent", icon: MessageSquare },
            { id: "students", icon: UsersRound },
            { id: "assignments", icon: NotebookPen },
          ] as const).map(({ id, icon }) => (
            <button key={id} type="button" className="minerva-desktop-icon" data-desktop-area={id}
              aria-current={desktopArea === id ? "page" : undefined}
              title={translate("desktop.area." + id)} aria-label={translate("desktop.area." + id)}
              onClick={() => openDesktopArea(id)}><UiIcon icon={icon} size={19} /></button>
          ))}
          <button type="button" className="minerva-desktop-icon minerva-desktop-settings"
            title={translate("common.settings")} aria-label={translate("common.settings")}
            aria-haspopup="dialog" aria-expanded={settingsOpen}
            aria-controls={settingsOpen ? "minerva-settings" : undefined}
            onClick={(event) => openSettings(event.currentTarget)}>
            <UiIcon icon={LucideSettings} size={18} />
          </button>
        </nav>
      )}
      {/* Mobile overlay backdrop */}
      <div
        className={`sidebar-overlay-backdrop${mobileSidebarReady ? "" : " sidebar-mobile-pending"}`}
        onClick={() => setSidebarOpen(false)}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 199,
          background: "rgba(0,0,0,0.4)",
          opacity: sidebarVisible ? 1 : 0,
          pointerEvents: sidebarVisible ? "auto" : "none",
          transition: "opacity 0.25s ease",
        }}
      />

      {/* Floating navigation */}
      <div
        ref={desktop ? desktopSidebarResizer.panelRef : sidebarWindow.panelRef}
        id="session-sidebar"
        inert={!sidebarVisible}
        className={`sidebar-container${sidebarVisible ? " sidebar-open" : " sidebar-closed"}${mobileSidebarReady ? "" : " sidebar-mobile-pending"}`}
      >
        <div className="minerva-sidebar-frame">{sidebarContent}</div>
        {!desktop && <>
        <div
          {...sidebarWindow.widthProps}
          aria-label={translate("layout.resizeSidebar")}
          aria-controls="session-sidebar"
          className="panel-resize-handle sidebar-resize-handle"
          data-resize-handle="sidebar"
          title={`${translate("layout.resizeSidebar")}: ${translate("layout.resizeHint")}`}
        />
        <div
          {...sidebarWindow.leftProps}
          aria-label={translate("layout.resizeSidebarLeft")}
          aria-controls="session-sidebar"
          className="panel-resize-handle sidebar-resize-handle sidebar-left-handle"
          data-resize-handle="sidebar-left"
          title={translate("layout.resizeSidebarLeft")}
        />
        <div
          {...sidebarWindow.heightProps}
          aria-label={translate("layout.resizeSidebarHeight")}
          aria-controls="session-sidebar"
          className="sidebar-height-handle"
          data-resize-handle="sidebar-height"
          title={translate("layout.resizeSidebarHeight")}
        />
        <div
          {...sidebarWindow.topProps}
          aria-label={translate("layout.resizeSidebarTop")}
          aria-controls="session-sidebar"
          className="sidebar-height-handle sidebar-top-handle"
          data-resize-handle="sidebar-top"
          title={translate("layout.resizeSidebarTop")}
        />
        <div
          {...sidebarWindow.cornerProps}
          aria-hidden="true"
          className="sidebar-corner-handle"
          data-resize-handle="sidebar-corner"
          title={translate("layout.resizeSidebarCorner")}
        />
        </>}
      </div>

      {desktop && sidebarVisible && (
        <div
          {...desktopSidebarResizer.separatorProps}
          aria-controls="session-sidebar"
          className={`panel-resize-handle desktop-sidebar-resize-handle${desktopSidebarResizer.isResizing ? " is-resizing" : ""}`}
          data-resize-handle="desktop-sidebar"
          title={`${translate("layout.resizeSidebar")}: ${translate("layout.resizeHint")}`}
        />
      )}

      {/* Center: chat */}
      <div ref={chatColumnRef} className="minerva-main-column" data-chat-active={showChat ? "true" : undefined} style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0, position: "relative" }}>
        {/* Top bar with sidebar toggle */}
        {!showPageSidebarToggle && (
        <div ref={topBarRef} className="minerva-topbar" style={{ flexShrink: 0, background: "var(--bg-panel)" }}>
        <div className="minerva-topbar-row" style={sessionTopBarRowStyle}>
          {sidebarToggle}
          {topBarTitle ? (
            <SessionTopBarTitle titleRef={topBarTitleRef} title={topBarTitle} />
          ) : null}
          {showChat && activeMinervaProject?.id === activeMinervaProjectId && (
            <span className="minerva-chat-project-label" title={activeMinervaProject.folderPath}>{activeMinervaProject.name}</span>
          )}
          {isMobile && (
            <div
              ref={mobileToolbarRef}
              data-mobile-toolbar="true"
              style={{
                position: "relative",
                display: "flex",
                alignItems: "stretch",
                flex: 1,
                minWidth: 0,
                height: "100%",
              }}
            >
              {isNarrowMobile && (hasSubagentSessions || sessionHasBranches) && (
                <button
                  type="button"
                  onClick={handleMobileToolbarMoreToggle}
                  title={mobileToolbarMoreOpen ? translate("chat.close") : translate("chat.moreControls")}
                  aria-label={mobileToolbarMoreOpen ? translate("chat.close") : translate("chat.moreControls")}
                  aria-controls="mobile-toolbar-actions"
                  aria-expanded={mobileToolbarMoreOpen}
                  data-mobile-toolbar-more="true"
                  style={{
                    position: "relative",
                    zIndex: mobileToolbarMoreOpen ? 21 : undefined,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    width: TOP_BAR_ICON_BUTTON_SIZE, height: TOP_BAR_ICON_BUTTON_SIZE, padding: 0,
                    background: mobileToolbarMoreOpen ? "var(--bg-selected)" : "none",
                    border: "none", borderRight: "1px solid var(--border)",
                    color: mobileToolbarMoreOpen ? "var(--text)" : "var(--text-muted)",
                    cursor: "pointer", flexShrink: 0, transition: "color 0.12s, background 0.12s",
                  }}
                >
                  {mobileToolbarMoreOpen ? (
                    <UiIcon icon={LucideX} aria-hidden="true" width="15" height="15" />
                  ) : (
                    <UiIcon icon={LucideEllipsis} aria-hidden="true" width="17" height="17" />
                  )}
                </button>
              )}
              {!isNarrowMobile && renderChatToolbarActions(true)}
              {renderSessionStatsButton(true)}
              {!showDataCenter && renderMainFileToggle(true)}
              {isNarrowMobile && mobileToolbarMoreOpen && (hasSubagentSessions || sessionHasBranches) && (
                <div
                  id="mobile-toolbar-actions"
                  role="toolbar"
                  aria-label={translate("chat.moreControls")}
                  data-mobile-toolbar-actions="true"
                  style={{
                    position: "absolute",
                    top: 0,
                    right: 0,
                    bottom: 0,
                    left: TOP_BAR_ICON_BUTTON_SIZE,
                    zIndex: 20,
                    display: "flex",
                    alignItems: "stretch",
                    background: "color-mix(in srgb, var(--bg-panel) 94%, var(--bg))",
                    boxShadow: "4px 0 18px rgba(0,0,0,0.12)",
                    backdropFilter: "blur(10px)",
                  }}
                >
                  {renderChatToolbarActions(true)}
                </div>
              )}
            </div>
          )}
          {!isMobile && (
            <>
              {renderProjectTrustWarning(false)}
              {renderChatToolbarActions(false)}
              {renderSessionStatsButton(false)}
            </>
          )}
          {!isMobile && !showDataCenter && renderMainFileToggle(false)}
          {isMobile && sessionHasBranches && (
            <BranchNavigator
              tree={branchTree}
              activeLeafId={branchActiveLeafId}
              onLeafChange={handleBranchLeafChange}
              inline
              compact
              containerRef={topBarRef}
              open={activeTopPanel === "branches"}
              onToggle={() => toggleTopPanel("branches")}
              hasSession={showChat}
              hideInlineButton
            />
          )}
          {/* Top panel dropdown — shared, only one active at a time */}
          {activeTopPanel && topPanelPos && (
            <div className="minerva-topbar-panel" style={{
              position: "fixed",
              top: topPanelPos.top,
              left: topPanelPos.left,
              width: topPanelPos.width,
              maxHeight: `calc(100dvh - ${topPanelPos.top}px)`,
              overflowY: "auto",
              zIndex: 500,
            }}>
              {activeTopPanel === "agents" && activeSessionFamily && selectedSession && (
                <AgentSessionPanel
                  rootSession={activeSessionFamily.root}
                  subagents={activeSessionFamily.subagents}
                  selectedSessionId={selectedSession.id}
                  runningSessionIds={runningSessionIds}
                  onSelectSession={handleSelectSession}
                />
              )}
              {activeTopPanel === "session" && (
                <div className="session-info-popover" style={{
                  background: "var(--bg-panel)",
                  borderBottom: "1px solid var(--border)",
                  boxShadow: "0 10px 28px rgba(0,0,0,0.10)",
                  padding: "12px 16px",
                }}>
                  {sessionStats ? (() => {
                    const formatDuration = (ms: number) => {
                      if (ms <= 0) return "0s";
                      const totalSec = Math.floor(ms / 1000);
                      const h = Math.floor(totalSec / 3600);
                      const m = Math.floor((totalSec % 3600) / 60);
                      const s = totalSec % 60;
                      if (h > 0) return `${h}h ${m}m`;
                      if (m > 0) return `${m}m ${s}s`;
                      return `${s}s`;
                    };
                    const totalActiveMs = sessionStats.totalActiveMs ?? 0;
                    const ws = selectedSession;
                    const sessionRows = [
                       ...(sessionStats.sessionName ? [{ label: translate("session.name"), value: sessionStats.sessionName, copyField: null }] : []),
                       { label: translate("session.file"), value: sessionStats.sessionFile ?? translate("session.inMemory"), copyField: "file" as const },
                       { label: translate("session.id"), value: sessionStats.sessionId, copyField: "id" as const },
                       ...(totalActiveMs > 0 ? [{ label: translate("session.totalActive"), value: formatDuration(totalActiveMs), copyField: null }] : []),
                    ];
                    const projectRows = [
                      ...(ws ? [{ label: translate("session.projectDir"), value: ws.projectRoot ?? ws.cwd, copyField: "projectDir" as const }] : []),
                      ...(ws?.branch ? [{ label: translate("session.gitBranch"), value: ws.branch, copyField: "gitBranch" as const }] : []),
                      ...(ws?.isWorktree ? [{ label: translate("session.gitWorktree"), value: ws.cwd, copyField: "gitWorktree" as const }] : []),
                    ];
                    const messageRows = [
                       [translate("session.user"), sessionStats.userMessages.toLocaleString(locale)],
                       [translate("session.assistant"), sessionStats.assistantMessages.toLocaleString(locale)],
                       [translate("session.toolCalls"), sessionStats.toolCalls.toLocaleString(locale)],
                       [translate("session.toolResults"), sessionStats.toolResults.toLocaleString(locale)],
                       [translate("session.total"), sessionStats.totalMessages.toLocaleString(locale)],
                    ];
                    const tokenRows = [
                       [translate("session.input"), sessionStats.tokens.input.toLocaleString(locale)],
                       [translate("session.output"), sessionStats.tokens.output.toLocaleString(locale)],
                       ...(sessionStats.tokens.cacheRead > 0 ? [[translate("session.cacheRead"), sessionStats.tokens.cacheRead.toLocaleString(locale)]] : []),
                       ...(sessionStats.tokens.cacheWrite > 0 ? [[translate("session.cacheWrite"), sessionStats.tokens.cacheWrite.toLocaleString(locale)]] : []),
                       [translate("session.total"), sessionStats.tokens.total.toLocaleString(locale)],
                    ];
                    const ctx = contextUsage ?? sessionStats.contextUsage;
                    const formatCompact = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(0)}k` : String(n);
                    const extraTokenRows = [
                       ...(sessionStats.cost > 0 ? [[translate("session.cost"), `$${sessionStats.cost.toFixed(4)}`]] : []),
                       ...(ctx?.contextWindow ? [[translate("session.context"), `${ctx.percent !== null ? `${ctx.percent.toFixed(1)}%` : "?"} / ${formatCompact(ctx.contextWindow)}`]] : []),
                       // Cache hit rate = cache reads / (input + cache writes + cache reads) — the denominator covers all input-class tokens.
                       ...(sessionStats.tokens.cacheRead + sessionStats.tokens.cacheWrite > 0 && sessionStats.tokens.cacheRead + sessionStats.tokens.cacheWrite + sessionStats.tokens.input > 0
                         ? [[translate("session.cacheHitRate"), `${(sessionStats.tokens.cacheRead / (sessionStats.tokens.cacheRead + sessionStats.tokens.cacheWrite + sessionStats.tokens.input) * 100).toFixed(1)}%`]]
                         : []),
                    ];
                    const section = (
                      title: string,
                      sectionRows: string[][],
                      valueAlign: "left" | "right" = "left",
                      compact = false,
                    ) => (
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>{title}</div>
                          <div style={{
                            display: "grid",
                            gridTemplateColumns: compact ? "max-content max-content" : "auto minmax(0, 1fr)",
                            columnGap: compact ? 14 : 12,
                            rowGap: 4,
                            justifyContent: compact ? "start" : undefined,
                          }}>
                            {sectionRows.map(([label, value]) => (
                              <div key={`${title}:${label}`} style={{ display: "contents" }}>
                                <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>{label}</div>
                                <div style={{
                                  color: "var(--text-muted)",
                                  minWidth: 0,
                                  overflowWrap: compact ? "normal" : "anywhere",
                                  textAlign: valueAlign,
                                  whiteSpace: valueAlign === "right" ? "nowrap" : "normal",
                                }}>{value}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    const copyTitleKey: Record<SessionCopyField, string> = {
                      file: "session.copyFile",
                      id: "session.copyId",
                      projectDir: "session.copyProjectDir",
                      gitBranch: "session.copyGitBranch",
                      gitWorktree: "session.copyGitWorktree",
                    };
                    const copyButton = (field: SessionCopyField, value: string) => {
                      const copied = copiedSessionField === field;
                      return (
                        <button
                          type="button"
                          title={copied ? translate("session.copied") : translate(copyTitleKey[field])}
                          onClick={() => handleCopySessionField(field, value)}
                          style={{
                            alignSelf: "start",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: 22,
                            height: 22,
                            marginTop: -2,
                            color: copied ? "var(--accent)" : "var(--text-dim)",
                            background: "transparent",
                            border: "1px solid var(--border)",
                            borderRadius: 4,
                            cursor: "pointer",
                            flex: "0 0 auto",
                            transition: "color 0.12s, border-color 0.12s, background 0.12s",
                          }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.color = "var(--accent)";
                            e.currentTarget.style.borderColor = "var(--accent)";
                            e.currentTarget.style.background = "var(--bg-hover)";
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.color = copied ? "var(--accent)" : "var(--text-dim)";
                            e.currentTarget.style.borderColor = "var(--border)";
                            e.currentTarget.style.background = "transparent";
                          }}
                        >
                          {copied ? (
                            <UiIcon icon={LucideCheck} aria-hidden="true" width="12" height="12" />
                          ) : (
                            <UiIcon icon={LucideCopy} aria-hidden="true" width="12" height="12" />
                          )}
                        </button>
                      );
                    };
                    const sessionInfoSection = (
                      <div style={{ minWidth: 0 }}>
                         <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>{translate("session.infoSection")}</div>
                        <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr) auto", columnGap: 12, rowGap: 8, alignItems: "start" }}>
                          {sessionRows.map((row) => (
                            <div key={`session-info:${row.label}`} style={{ display: "contents" }}>
                              <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>{row.label}</div>
                              <div style={{
                                color: "var(--text-muted)",
                                minWidth: 0,
                                overflowWrap: "anywhere",
                                wordBreak: "break-word",
                                whiteSpace: "normal",
                              }}>{row.value}</div>
                              <div>{row.copyField ? copyButton(row.copyField, row.value) : null}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                    const projectInfoSection = projectRows.length > 0 ? (
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>{translate("session.projectSection")}</div>
                        <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr) auto", columnGap: 12, rowGap: 8, alignItems: "start" }}>
                          {projectRows.map((row) => (
                            <div key={`project-info:${row.label}`} style={{ display: "contents" }}>
                              <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>{row.label}</div>
                              <div style={{
                                color: "var(--text-muted)",
                                minWidth: 0,
                                overflowWrap: "anywhere",
                                wordBreak: "break-word",
                                whiteSpace: "normal",
                              }}>{row.value}</div>
                              <div>{row.copyField ? copyButton(row.copyField, row.value) : null}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null;

                    return (
                      <div style={{
                        display: "grid",
                        gridTemplateColumns: isMobile
                          ? "1fr"
                          : "minmax(360px, 1.7fr) minmax(140px, 0.55fr) minmax(190px, 0.75fr)",
                        gap: isMobile ? 16 : 24,
                        fontSize: 12,
                        lineHeight: 1.5,
                        fontFamily: "var(--font-mono)",
                      }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: isMobile ? 16 : 20 }}>
                          {sessionInfoSection}
                          {projectInfoSection}
                        </div>
                         {section(translate("session.messages"), messageRows)}
                         {section(translate("session.tokens"), [...tokenRows, ...extraTokenRows], "right", true)}
                      </div>
                    );
                  })() : (
                    <div style={{ fontSize: 12, color: "var(--text-muted)", fontStyle: "italic" }}>
                       {translate("session.load")}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

        </div>
        {isMobile && renderProjectTrustWarning(true)}
        </div>
        )}

        {/* Chat content */}
        <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
          {projectStartOpen ? (
            <ProjectStartPage onCancel={handleCancelProjectStart} onCreated={handleProjectCreated} />
          ) : studentCenterOpen ? (
            <StudentCenter onInitialReady={handleStartupStudentCenterReady} sidebarToggle={sidebarToggle} />
          ) : assignmentCenterOpen ? (
            <StudentAssignments
              onInitialReady={handleStartupAssignmentCenterReady}
              sidebarToggle={sidebarToggle}
              workspaceCwd={activeCwd}
              renderProcessShortcut={(control, openRecords) => renderShortcutOrb(control, "inline", openRecords)}
              initialShowProcess={Boolean(workbenchAssignmentId && openRawProcess)}
              onShortcutSessionChange={setWorkbenchShortcutSession}
              onToolPresetControlChange={setWorkbenchToolControl}
              requestedAssignmentId={workbenchAssignmentId}
              requestedForkSessionId={workbenchForkSessionId}
              onSessionNavigation={syncAssignmentSessionLocation}
            />
          ) : showChat ? (
            <ChatWindow
              key={sessionKey}
              desktopWorkspace={desktop}
              composerShortcut={desktop ? shortcutOrb : undefined}
              isNewSessionDraftActive={desktop ? isNewSessionDraftActive : undefined}
              session={selectedSession}
              sessionRunning={Boolean(selectedSession && runningSessionIds.has(selectedSession.id))}
              newSessionCwd={effectiveNewSessionCwd}
              minervaProjectId={selectedSession ? selectedSession.minervaProjectId ?? null : newSessionProjectId}
              newSessionDraftKey={newSessionDraftKey}
              onAgentEnd={handleAgentEnd}
              onAttentionNeeded={handleAttentionNeeded}
              onSessionCreated={handleSessionCreated}
              onSessionForked={handleSessionForked}
              modelsRefreshKey={modelsRefreshKey}
              chatInputRef={chatInputRef}
              onBranchDataChange={handleBranchDataChange}
              onSystemPromptChange={handleSystemPromptChange}
              onSystemToolsChange={handleSystemToolsChange}
              onToolPresetControlChange={setToolPresetControl}
              onSystemInfoLoaderChange={handleSystemInfoLoaderChange}
              onSessionStatsChange={handleSessionStatsChange}
              onSessionStatsPanelOpen={desktop ? openDesktopSessionPanel : openSessionStatsPanel}
              onContextUsageChange={handleContextUsageChange}
              onOpenFile={handleOpenLinkedFile}
              onOpenSession={handleOpenSession}
              soundEnabled={soundEnabled}
              playDoneSound={playDoneSound}
              unlockAudio={unlockAudio}
              onInitialReady={handleStartupChatReady}
            />
          ) : initialCwdStatus === "validating" ? (
            <div
              role="status"
              style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, padding: 24, color: "var(--text-muted)", textAlign: "center" }}
            >
               <div style={{ fontSize: 14, color: "var(--text)" }}>{translate("workspace.opening")}</div>
              <div style={{ maxWidth: "min(720px, 100%)", overflowWrap: "anywhere", fontFamily: "var(--font-mono)", fontSize: 12 }}>
                {initialNavigation.requestedCwd}
              </div>
            </div>
          ) : initialCwdStatus === "error" ? (
            <div
              role="alert"
              style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, padding: 24, color: "var(--text-muted)", textAlign: "center" }}
            >
               <div style={{ fontSize: 14, color: "#dc2626" }}>{translate("workspace.unable")}</div>
              <div style={{ maxWidth: "min(720px, 100%)", overflowWrap: "anywhere", fontFamily: "var(--font-mono)", fontSize: 12 }}>
                {initialNavigation.requestedCwd}
              </div>
              <div style={{ maxWidth: 720, fontSize: 12 }}>{initialCwdError}</div>
            </div>
          ) : showPlaceholder ? (
            activeCwd ? (
              <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)", fontSize: 15 }}>
                 {translate("workspace.selectSession")}
              </div>
            ) : (
              <div style={{ height: "100%", display: "grid", placeItems: "center", padding: 24 }}>
                <div>
                   <div style={{ fontSize: 18, fontWeight: 600, color: "var(--text)", marginBottom: 8 }}>{translate("workspace.getStarted")}</div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.8 }}>
                     <span style={{ color: "var(--text-dim)", marginRight: 6 }}>1.</span>{translate("workspace.selectProject")}<br />
                     <span style={{ color: "var(--text-dim)", marginRight: 6 }}>2.</span>{translate("workspace.addModels")}
                  </div>
                </div>
              </div>
            )
          ) : null}
        </div>
        {!desktop && shortcutOrb}
      </div>

      <div
        aria-hidden="true"
        className={`right-panel-overlay-backdrop${rightPanelOpen ? " is-open" : ""}`}
        onClick={() => setRightPanelOpen(false)}
      />
      {rightPanelOpen && (
        <div
          {...rightPanelResizer.separatorProps}
          aria-controls="file-panel"
          className={`panel-resize-handle right-panel-resize-handle${rightPanelResizer.isResizing ? " is-resizing" : ""}`}
          data-resize-handle="right-panel"
          title={`${translate("layout.resizeFilePanel")}: ${translate("layout.resizeHint")}`}
        />
      )}

      {/* Right panel: file viewer — always mounted, width animated via CSS */}
      <div
        ref={rightPanelResizer.panelRef}
        id="file-panel"
        className={`minerva-right-panel right-panel-container${rightPanelOpen ? " right-panel-open" : " right-panel-closed"}${rightPanelResizer.isResizing ? " right-panel-resizing" : ""}`}
        style={{
          "--right-panel-width": `${rightPanelResizer.width}px`,
          display: "flex",
          flexDirection: "column",
          borderLeft: "1px solid var(--border)",
          background: "var(--bg)",
        } as React.CSSProperties}
      >
        {/* Right panel tab bar */}
        <div className="minerva-right-panel-header" style={{
          display: "flex",
          alignItems: "center",
          flexShrink: 0,
          height: `calc(${TOP_BAR_ROW_HEIGHT}px + env(safe-area-inset-top))`,
          paddingTop: "env(safe-area-inset-top)",
          background: "var(--bg-panel)",
          borderBottom: "1px solid var(--border)",
        }}>
          {desktop && <nav className="minerva-desktop-workspace-nav" aria-label={translate("desktop.workspace")}>
            {desktopPanelModes.map(({ id, label }) => (
              <button key={id} type="button" className="minerva-desktop-action"
                data-desktop-panel-mode={id} aria-pressed={workspaceMode === id}
                onClick={() => setDesktopPanel(id)}>{label}</button>
            ))}
          </nav>}
          {!desktop && <div style={{ flex: 1, overflow: "hidden" }}>
            <TabBar
              tabs={fileTabs}
              activeTabId={activeFileTabId ?? ""}
              onSelectTab={setActiveFileTabId}
              onCloseTab={handleCloseFileTab}
            />
          </div>}
          <button
            type="button"
            onClick={() => setRightPanelOpen(false)}
            aria-controls="file-panel"
            aria-expanded={rightPanelOpen}
            title={translate("files.hidePanel")}
            aria-label={translate("files.hidePanel")}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center",
              width: TOP_BAR_ICON_BUTTON_SIZE, height: TOP_BAR_ICON_BUTTON_SIZE, padding: 0,
              background: "var(--bg-selected)", border: "none", borderLeft: "1px solid var(--border)",
              color: "var(--text)", cursor: "pointer", flexShrink: 0, transition: "color 0.12s",
            }}
            onMouseEnter={(event) => { event.currentTarget.style.color = "var(--accent)"; }}
            onMouseLeave={(event) => { event.currentTarget.style.color = "var(--text)"; }}
          >
            <UiIcon icon={LucidePanelRightClose} aria-hidden="true" width="16" height="16" />
          </button>
        </div>

        {desktop && rightPanelOpen && showWorkspacePreview && (
          <TabBar tabs={fileTabs} activeTabId={activeFileTabId ?? ""} onSelectTab={setActiveFileTabId} onCloseTab={handleCloseFileTab} />
        )}
        {/* Only the active viewer is mounted. Lightweight per-tab state is restored on activation. */}
        <div style={{ flex: 1, overflow: "hidden", paddingBottom: "env(safe-area-inset-bottom)" }}>
          {desktop && rightPanelOpen && (workspaceMode === "files" || workspaceMode === "changes") ? (
            <DesktopWorkspaceFiles
              key={JSON.stringify([workspaceMode, activeCwd])}
              mode={workspaceMode} cwd={activeCwd}
              onOpen={(filePath, diff) => handleOpenFile(filePath, getFileName(filePath), {
                sourceSessionId: selectedSession?.id ?? null, modeHint: diff ? "diff" : undefined,
              })}
            />
          ) : desktop && rightPanelOpen && workspaceMode === "session" ? (
            <section className="minerva-desktop-session-panel" aria-label={translate("desktop.session")}>
              <header>
                <strong>{topBarTitle ?? translate("desktop.session")}</strong>
                {activeCwd && <p title={activeCwd}>{activeCwd}</p>}
                <div className="minerva-desktop-session-actions">
                  <button type="button" className="minerva-desktop-action" disabled={!selectedSession} onClick={handleViewFullHistory}>{translate("history.label")}</button>
                  <button type="button" className="minerva-desktop-action" disabled={disabled} title={titleHint} onClick={() => { void handleAutoName(); }}>{titleLabel}</button>
                  <button type="button" className="minerva-desktop-action" onClick={(event) => openSettings(event.currentTarget, "system")}>{translate("system.label")}</button>
                  <button type="button" className="minerva-desktop-action" onClick={(event) => openSettings(event.currentTarget, "tools")}>{translate("tools.label")}</button>
                </div>
                {titleError && <p role="alert">{titleHint}</p>}
                {sessionStats && <p>{translate("session.messages")} · {sessionStats.totalMessages.toLocaleString(locale)}</p>}
              </header>
              {activeSessionFamily && selectedSession && activeSessionFamily.subagents.length > 0 && (
                <AgentSessionPanel rootSession={activeSessionFamily.root} subagents={activeSessionFamily.subagents}
                  selectedSessionId={selectedSession.id} runningSessionIds={runningSessionIds} onSelectSession={handleSelectSession} />
              )}
            </section>
          ) : showWorkspacePreview && activeFileTab?.filePath ? (
            <FileViewer
              key={`${activeFileTab.id}:${activeFileTab.viewerRevision ?? 0}`}
              filePath={activeFileTab.filePath}
              cwd={activeCwd ?? undefined}
              sourceSessionId={activeFileTab.sourceSessionId}
              initialDisplayMode={activeFileTab.initialDisplayMode}
              initialState={activeFileTab.viewerState}
              watchEnabled={rightPanelOpen}
              onStateChange={(viewerState) => handleFileViewerStateChange(
                activeFileTab.id,
                activeFileTab.viewerRevision ?? 0,
                viewerState,
              )}
              onMentionLines={rightPanelOpen ? handleFileLineMention : undefined}
              onAtMention={handleAtMention}
              onOpenFile={(filePath) => handleOpenFile(
                filePath,
                getFileName(filePath),
                { sourceSessionId: activeFileTab.sourceSessionId },
              )}
            />
          ) : (
            <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-dim)", fontSize: 12 }}>
               {translate("files.noneOpen")}
            </div>
          )}
        </div>
      </div>
      </div>
    </div>
    {webCaption && !desktopSearchOpen && <DesktopWindowChrome />}
    {desktop && desktopSearchOpen && (
      <DesktopChatSearch sessions={sessionCatalog} titleFor={sessionDisplayTitle}
        windowChrome={webCaption ? <DesktopWindowChrome /> : undefined}
        onSelect={handleSelectSession} onClose={() => setDesktopSearchOpen(false)} />
    )}
    {settingsSection && (
      <SettingsPanel
        soundEnabled={soundEnabled}
        onSoundToggle={onSoundToggle}
        cwd={projectTrustCwd}
        sessionId={selectedSession?.id ?? null}
        initialSection={settingsSection}
        hasChat={showChat}
        systemPrompt={systemPrompt}
        systemTools={systemTools}
        systemInfoLoading={systemInfoLoading}
        onRequestSystemInfo={requestSystemInfo}
        onClose={closeSettings}
        onModelsChanged={handleSettingsResourcesChanged}
        onSessionReloaded={() => setSessionKey((key) => key + 1)}
        onArchivesChanged={() => setRefreshKey((key) => key + 1)}
      />
    )}
    {projectTrustDialogOpen && projectTrustCwd && (
      <ProjectTrustDialog
        cwd={projectTrustCwd}
        busy={projectTrustBusy}
        error={projectTrustError}
        onCancel={() => {
          if (!projectTrustBusy) setProjectTrustDialogOpen(false);
        }}
        onConfirm={() => void handleTrustProject()}
      />
    )}
    </>
  );
}
