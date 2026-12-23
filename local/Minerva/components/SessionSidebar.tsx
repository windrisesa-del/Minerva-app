"use client";

import { Archive as LucideArchive, Bot as LucideBot, Check as LucideCheck, ChevronDown as LucideChevronDown, LoaderCircle as LucideLoaderCircle, NotebookPen as LucideNotebookPen, Pencil as LucidePencil, RefreshCw as LucideRefreshCw, UsersRound as LucideUsersRound } from "lucide-react";
import { UiIcon } from "./UiIcon";

import { useEffect, useState, useCallback, useMemo, useRef, type HTMLAttributes, type ReactNode } from "react";
import type { SessionInfo } from "@/lib/types";
import { dispatchSessionRowContextMenu } from "@/lib/session-row-context-menu";
import { skillExpansionToCommand } from "@/lib/slash-display";
import { settingsCache, settingsKeys } from "@/lib/settings-cache";
import { formatRelativeTime } from "@/lib/i18n/format";
import { useI18n } from "@/hooks/useI18n";
import { ProjectNavigation, type ProjectView } from "./ProjectNavigation";
import { NewChatIcon } from "./NewChatIcon";

interface Props {
  desktopView?: "agent";
  headerAction?: ReactNode;
  headerDrag?: HTMLAttributes<HTMLDivElement>;
  selectedSessionId: string | null;
  onSelectSession: (session: SessionInfo, isRestore?: boolean) => void;
  studentCenterActive?: boolean;
  onOpenStudentCenter?: () => void;
  assignmentCenterActive?: boolean;
  onOpenAssignmentCenter?: () => void;
  onOpenAssignmentWorkbench?: (assignmentId: string, forkSessionId?: string | null) => void;
  onNewSession?: (sessionId: string, cwd: string, projectId?: string | null) => void;
  onNewIndependentSession?: () => Promise<void>;
  independentChatBusy?: boolean;
  independentChatError?: string | null;
  onCreateProject?: () => void;
  onProjectsChanged?: () => void;
  activeMinervaProjectId?: string | null;
  initialSessionId?: string | null;
  onInitialRestoreDone?: () => void;
  refreshKey?: number;
  onSessionArchived?: (sessionId: string) => void;
  /** Fired when a session that is not currently selected finishes running.
   *  Lets the app play a cross-workspace completion tone. */
  onBackgroundTaskDone?: () => void;
  onRunningSessionIdsChange?: (ids: Set<string>) => void;
  onSessionsChange?: (sessions: SessionInfo[]) => void;
  /** Fired once the first session-catalog request settles, including errors. */
  onInitialLoadComplete?: (sessions: SessionInfo[]) => void;
}

const UNREAD_SESSIONS_STORAGE_KEY = "pi-web:unread-session-ids";
const RUNNING_SESSIONS_POLL_MS = 2500;

function loadUnreadSessionIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(UNREAD_SESSIONS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return new Set(parsed.filter((id): id is string => typeof id === "string"));
    return new Set();
  } catch {
    return new Set();
  }
}

function saveUnreadSessionIds(ids: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    if (ids.size === 0) window.localStorage.removeItem(UNREAD_SESSIONS_STORAGE_KEY);
    else window.localStorage.setItem(UNREAD_SESSIONS_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // ignore storage quota / privacy-mode errors
  }
}

const SCRAMBLE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*";

function useScramble(target: string, running: boolean): string {
  const [display, setDisplay] = useState(target);
  const frameRef = useRef<number | null>(null);
  const iterRef = useRef(0);

  useEffect(() => {
    if (!running) {
      setDisplay(target);
      return;
    }
    iterRef.current = 0;
    const totalFrames = target.length * 4;

    const step = () => {
      iterRef.current += 1;
      const progress = iterRef.current / totalFrames;
      const resolved = Math.floor(progress * target.length);

      setDisplay(
        target
          .split("")
          .map((char, i) => {
            if (char === " ") return " ";
            if (i < resolved) return char;
            return SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
          })
          .join("")
      );

      if (iterRef.current < totalFrames) {
        frameRef.current = requestAnimationFrame(step);
      } else {
        setDisplay(target);
      }
    };

    frameRef.current = requestAnimationFrame(step);
    return () => { if (frameRef.current) cancelAnimationFrame(frameRef.current); };
  }, [target, running]);

  return display;
}

function PiWebTitle() {
  const [showVersion, setShowVersion] = useState(false);
  const [scrambling, setScrambling] = useState(false);
  const revertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const target = showVersion ? `${process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0"}p${process.env.NEXT_PUBLIC_PI_VERSION ?? "0.0.0"}` : "Minerva";
  const display = useScramble(target, scrambling);

  const triggerScramble = useCallback((toVersion: boolean) => {
    setShowVersion(toVersion);
    setScrambling(true);
    setTimeout(() => setScrambling(false), (toVersion ? 6 : 8) * 4 * (1000 / 60) + 100);
  }, []);

  const handleClick = useCallback(() => {
    if (revertTimerRef.current) clearTimeout(revertTimerRef.current);

    const next = !showVersion;
    triggerScramble(next);

    if (next) {
      revertTimerRef.current = setTimeout(() => triggerScramble(false), 3000);
    }
  }, [showVersion, triggerScramble]);

  useEffect(() => () => { if (revertTimerRef.current) clearTimeout(revertTimerRef.current); }, []);

  return (
    <button
      className="minerva-brand-button"
      onClick={handleClick}
      style={{
        background: "none", border: "none", padding: 0, cursor: "default",
        fontWeight: 700, fontSize: 15, letterSpacing: "-0.01em",
        color: showVersion ? "var(--accent)" : "var(--text)",
        fontFamily: "var(--font-mono)",
        minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left",
      }}
    >
      {display}
    </button>
  );
}

export function SessionSidebar({ desktopView, headerAction, headerDrag, selectedSessionId, onSelectSession, studentCenterActive = false, onOpenStudentCenter, assignmentCenterActive = false, onOpenAssignmentCenter, onOpenAssignmentWorkbench, onNewSession, onNewIndependentSession, independentChatBusy = false, independentChatError, onCreateProject, onProjectsChanged, activeMinervaProjectId, initialSessionId, onInitialRestoreDone, refreshKey, onSessionArchived, onBackgroundTaskDone, onRunningSessionIdsChange, onSessionsChange, onInitialLoadComplete }: Props) {
  const { t } = useI18n();
  const [allSessions, setAllSessions] = useState<SessionInfo[]>([]);
  const [projects, setProjects] = useState<ProjectView[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sessionRefreshDone, setSessionRefreshDone] = useState(false);
  const [runningSessionIds, setRunningSessionIds] = useState<Set<string>>(() => new Set());
  const [unreadSessionIds, setUnreadSessionIds] = useState<Set<string>>(() => loadUnreadSessionIds());
  const previousRunningSessionIdsRef = useRef<Set<string>>(new Set());
  const currentSuppressedCompletionSessionIdsRef = useRef<Set<string>>(new Set());
  const previousSuppressedCompletionSessionIdsRef = useRef<Set<string>>(new Set());
  // Once polling has delivered a snapshot it is the source of truth for
  // running state; late /api/sessions responses must not overwrite it.
  const runningPollAuthoritativeRef = useRef(false);
  const sessionRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const catalogSessions = useMemo(
    () => allSessions.filter((session) => !session.minervaInternal),
    [allSessions],
  );

  const loadSessions = useCallback(async (showLoading = false, force = false) => {
    let loadedSessions: SessionInfo[] | null = null;
    try {
      if (showLoading) setLoading(true);
      const res = await fetch(force ? "/api/sessions?force=1" : "/api/sessions", {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as {
        sessions: SessionInfo[];
        archivedSessions?: SessionInfo[];
        projects?: ProjectView[];
        runningSessionIds?: string[];
        completionNotificationSuppressedSessionIds?: string[];
      };
      loadedSessions = data.sessions;
      setAllSessions(data.sessions);
      if (Array.isArray(data.projects)) {
        setProjects(data.projects);
      }
      // Treat the fetched running set as an initial fallback only. Once the
      // lightweight poll is live, a slow session-list fetch cannot overwrite it.
      if (!runningPollAuthoritativeRef.current) {
        currentSuppressedCompletionSessionIdsRef.current = new Set(
          data.completionNotificationSuppressedSessionIds ?? [],
        );
        setRunningSessionIds(new Set(data.runningSessionIds ?? []));
      }
      // Drop markers for deleted sessions and for subagents, whose completion
      // is intentionally silent even if an older client marked them unread.
      const unreadEligibleIds = new Set(
        data.sessions
          .filter((session) => session.relation?.kind !== "subagent" && !session.minervaInternal)
          .map((session) => session.id),
      );
      setUnreadSessionIds((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set([...prev].filter((id) => unreadEligibleIds.has(id)));
        return next.size === prev.size ? prev : next;
      });
      setError(null);
      if (!showLoading) {
        setSessionRefreshDone(true);
        if (sessionRefreshTimerRef.current) clearTimeout(sessionRefreshTimerRef.current);
        sessionRefreshTimerRef.current = setTimeout(() => setSessionRefreshDone(false), 2000);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      if (showLoading) {
        setLoading(false);
        onInitialLoadComplete?.(loadedSessions ?? []);
      }
    }
  }, [onInitialLoadComplete]);

  const initialLoadDone = useRef(false);
  useEffect(() => {
    const isFirst = !initialLoadDone.current;
    initialLoadDone.current = true;
    loadSessions(isFirst, !isFirst);
  }, [loadSessions, refreshKey]);

  // Persist unread markers so they survive a browser refresh before the user
  // has actually opened the completed session.
  useEffect(() => {
    saveUnreadSessionIds(unreadSessionIds);
  }, [unreadSessionIds]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;

    const clearTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };

    const schedule = () => {
      clearTimer();
      if (stopped || document.visibilityState !== "visible") return;
      timer = setTimeout(() => void poll(), RUNNING_SESSIONS_POLL_MS);
    };

    const poll = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      const current = new AbortController();
      controller?.abort();
      controller = current;
      try {
        const res = await fetch("/api/agent/running", {
          cache: "no-store",
          signal: current.signal,
        });
        if (!res.ok) return;
        const data = await res.json() as {
          runningSessionIds?: string[];
          completionNotificationSuppressedSessionIds?: string[];
        };
        if (stopped || controller !== current) return;
        runningPollAuthoritativeRef.current = true;
        currentSuppressedCompletionSessionIdsRef.current = new Set(
          data.completionNotificationSuppressedSessionIds ?? [],
        );
        setRunningSessionIds(new Set(data.runningSessionIds ?? []));
      } catch {
        // Keep the last known state; the next visible-tab poll retries.
      } finally {
        if (controller === current) controller = null;
        schedule();
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void poll();
        return;
      }
      clearTimer();
      controller?.abort();
      controller = null;
    };

    void poll();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stopped = true;
      clearTimer();
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    onRunningSessionIdsChange?.(runningSessionIds);
  }, [onRunningSessionIdsChange, runningSessionIds]);

  useEffect(() => {
    onSessionsChange?.(allSessions);
  }, [allSessions, onSessionsChange]);

  useEffect(() => {
    const previous = previousRunningSessionIdsRef.current;
    const completedInBackground = [...previous].filter((id) => !runningSessionIds.has(id) && id !== selectedSessionId);
    const knownSubagentIds = new Set(
      allSessions
        .filter((session) => session.relation?.kind === "subagent")
        .map((session) => session.id),
    );
    const completedWithNotifications = completedInBackground.filter(
      (id) => !previousSuppressedCompletionSessionIdsRef.current.has(id) && !knownSubagentIds.has(id),
    );
    const newlyRunning = [...runningSessionIds].filter((id) => !previous.has(id));

    if (completedWithNotifications.length > 0 || newlyRunning.length > 0) {
      setUnreadSessionIds((prev) => {
        const next = new Set(prev);
        runningSessionIds.forEach((id) => next.delete(id));
        completedWithNotifications.forEach((id) => next.add(id));
        return next;
      });
    }
    const hasUnlistedRunningSession = newlyRunning.some(
      (id) => !allSessions.some((session) => session.id === id),
    );
    if (completedInBackground.length > 0 || hasUnlistedRunningSession) {
      loadSessions(false, true);
    }
    if (completedWithNotifications.length > 0) {
      onBackgroundTaskDone?.();
    }

    previousRunningSessionIdsRef.current = runningSessionIds;
    previousSuppressedCompletionSessionIdsRef.current = new Set(
      [...runningSessionIds].filter(
        (id) => currentSuppressedCompletionSessionIdsRef.current.has(id) || knownSubagentIds.has(id),
      ),
    );
  }, [runningSessionIds, selectedSessionId, allSessions, loadSessions, onBackgroundTaskDone]);

  useEffect(() => {
    if (!selectedSessionId) return;
    setUnreadSessionIds((prev) => {
      if (!prev.has(selectedSessionId)) return prev;
      const next = new Set(prev);
      next.delete(selectedSessionId);
      return next;
    });
  }, [selectedSessionId]);

  // Restore only the explicitly requested session. Directory selection is
  // owned by the selected session or project draft, never by this sidebar.
  const restoredRef = useRef(false);
  useEffect(() => {
    if (loading || restoredRef.current) return;
    restoredRef.current = true;
    const target = initialSessionId ? allSessions.find((session) => session.id === initialSessionId) : undefined;
    if (target) {
      if (target.minervaInternal) {
        if (target.minervaAssignmentId) onOpenAssignmentWorkbench?.(target.minervaAssignmentId, target.minervaAssignmentFork ? target.id : null);
        onInitialRestoreDone?.();
      } else {
        onSelectSession(target, true);
      }
      return;
    }
    onInitialRestoreDone?.();
  }, [loading, allSessions, initialSessionId, onOpenAssignmentWorkbench, onSelectSession, onInitialRestoreDone]);

  const startNewSession = useCallback((cwd: string, projectId: string | null = null) => {
    // Generate a temporary UUID client-side — no backend call needed.
    // Pi will be spawned lazily when the user sends the first message.
    const tempId = typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    onNewSession?.(tempId, cwd, projectId);
  }, [onNewSession]);

  const handleNewSession = useCallback(async () => {
    if (onNewIndependentSession) { await onNewIndependentSession(); return; }
    try {
      const response = await fetch("/api/default-cwd?independent=1", { method: "POST" });
      const body = await response.json() as { cwd?: string; error?: string };
      if (!response.ok || !body.cwd) throw new Error(body.error || `HTTP ${response.status}`);
      startNewSession(body.cwd);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }, [onNewIndependentSession, startNewSession]);

  return (
    <div className="minerva-sidebar-content" style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
      {/* Header */}
      <div
        {...headerDrag}
        className="minerva-sidebar-header"
        data-sidebar-drag-handle={headerDrag ? "" : undefined}
        style={{
          padding: "12px 10px 10px",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {desktopView ? <strong className="minerva-desktop-sidebar-title" data-desktop-view={desktopView}>{t("desktop.area." + desktopView)}</strong> : <PiWebTitle />}
          <div style={{ display: "flex", gap: 6 }}>
            {!desktopView && (
              <button
                type="button"
                className="minerva-sidebar-header-button"
                aria-label={t("sidebar.refresh")}
                onClick={() => void loadSessions(false, true)}
                style={{
                  background: sessionRefreshDone ? "rgba(74,222,128,0.18)" : "var(--bg-hover)",
                  border: `1px solid ${sessionRefreshDone ? "rgba(74,222,128,0.4)" : "var(--border)"}`,
                  color: sessionRefreshDone ? "#4ade80" : "var(--text-muted)",
                }}
                onMouseEnter={(e) => {
                  if (sessionRefreshDone) return;
                  e.currentTarget.style.background = "var(--bg-selected)";
                  e.currentTarget.style.color = "var(--accent)";
                  e.currentTarget.style.borderColor = "color-mix(in srgb, var(--accent) 35%, var(--border))";
                }}
                onMouseLeave={(e) => {
                  if (sessionRefreshDone) return;
                  e.currentTarget.style.background = "var(--bg-hover)";
                  e.currentTarget.style.color = "var(--text-muted)";
                  e.currentTarget.style.borderColor = "var(--border)";
                }}
                title={t("sidebar.refresh")}
              >
                {sessionRefreshDone ? (
                  <UiIcon icon={LucideCheck} width="15" height="15" />
                ) : (
                  <UiIcon icon={LucideRefreshCw} width="15" height="15" />
                )}
              </button>
            )}
            {headerAction}
          </div>
        </div>

      </div>

      <div className="minerva-sidebar-scroll">
        <button
          type="button"
          className="minerva-student-entry minerva-new-chat-entry"
          disabled={independentChatBusy}
          onClick={() => void handleNewSession()}
          title={t("sidebar.newChat")}
        >
          <NewChatIcon />
          <span>{t("sidebar.newChat")}</span>
        </button>

        {!desktopView && <>
        <button
          type="button"
          className="minerva-student-entry"
          aria-current={studentCenterActive ? "page" : undefined}
          onClick={onOpenStudentCenter}
        >
          <UiIcon icon={LucideUsersRound} aria-hidden="true" width="16" height="16" />
          <span>学生中心</span>
        </button>

        <button
          type="button"
          className="minerva-student-entry minerva-assignment-entry"
          aria-current={assignmentCenterActive ? "page" : undefined}
          onClick={onOpenAssignmentCenter}
        >
          <UiIcon icon={LucideNotebookPen} aria-hidden="true" width="16" height="16" />
          <span>试题</span>
        </button>
        </>}

        {/* Project tree and unified recent sessions */}
        {loading && (
          <div style={{ padding: "16px 14px", color: "var(--text-muted)", fontSize: 13 }}>
            {t("sidebar.loading")}
          </div>
        )}
        {(independentChatError || error) && (
          <div role="alert" style={{ padding: "12px 14px", color: "#f87171", fontSize: 13 }}>
            {independentChatError || error}
          </div>
        )}
        {!loading && <ProjectNavigation
          sessions={catalogSessions}
          initialProjects={projects}
          refreshKey={refreshKey}
          selectedSessionId={selectedSessionId}
          activeProjectId={activeMinervaProjectId}
          onCreateProject={() => onCreateProject?.()}
          onNewIndependentChat={() => void handleNewSession()}
          independentChatBusy={independentChatBusy}
          onNewProjectSession={(project: ProjectView) => startNewSession(project.folderPath, project.id)}
          onProjectChanged={onProjectsChanged ?? (() => void loadSessions(false, true))}
          onProjectArchived={(project: ProjectView) => {
            if (activeMinervaProjectId === project.id) void handleNewSession();
          }}
          renderSession={(family) => (
            <SessionItem
              key={family.root.id}
              session={family.latestModified === family.root.modified ? family.root : { ...family.root, modified: family.latestModified }}
              isSelected={[family.root, ...family.subagents].some((session) => session.id === selectedSessionId)}
              isRunning={[family.root, ...family.subagents].some((session) => runningSessionIds.has(session.id))}
              isUnread={[family.root, ...family.subagents].some((session) => unreadSessionIds.has(session.id))}
              onClick={() => onSelectSession(family.root)}
              onRenamed={loadSessions}
              onArchived={(id) => {
                onSessionArchived?.(id);
                void loadSessions(false, true);
              }}
            />
          )}
        />}
      </div>

    </div>
  );
}

function RunningSessionIndicator() {
  const { t } = useI18n();
  return (
    <span
      title={t("sidebar.agentRunning")}
      aria-label={t("sidebar.agentRunning")}
      style={{
        width: 14,
        height: 14,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        color: "var(--accent)",
      }}
    >
      <UiIcon icon={LucideLoaderCircle} aria-hidden="true" width="14" height="14" style={{ display: "block", animation: "spin 0.9s linear infinite" }} />
    </span>
  );
}

function UnreadSessionIndicator() {
  const { t } = useI18n();
  return (
    <span
      title={t("sidebar.newActivity")}
      aria-label={t("sidebar.newSessionActivity")}
      style={{
        width: 14,
        height: 14,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        color: "#0891b2",
      }}
    >
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" style={{ display: "block" }}>
        <circle cx="7" cy="7" r="2.5" fill="currentColor" />
        <circle cx="7" cy="7" r="3" stroke="currentColor" strokeWidth="1.4" opacity="0.32">
          <animate attributeName="r" values="3;6;3" dur="1.6s" repeatCount="indefinite" />
          <animate attributeName="opacity" values="0.32;0;0.32" dur="1.6s" repeatCount="indefinite" />
        </circle>
      </svg>
    </span>
  );
}

function SessionItem({
  session,
  isSelected,
  isRunning,
  isUnread,
  onClick,
  onRenamed,
  onArchived,
  depth = 0,
  hasChildren = false,
  collapsed = false,
  onToggleCollapse,
}: {
  session: SessionInfo;
  isSelected: boolean;
  isRunning?: boolean;
  isUnread?: boolean;
  onClick: () => void;
  onRenamed?: () => void;
  onArchived?: (id: string) => void;
  depth?: number;
  hasChildren?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) {
  const { locale, t } = useI18n();
  const [hovered, setHovered] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Select the whole name once the rename input is mounted (startRename's
  // immediate setTimeout can fire before the input exists).
  useEffect(() => {
    if (renaming) {
      const id = requestAnimationFrame(() => inputRef.current?.select());
      return () => cancelAnimationFrame(id);
    }
  }, [renaming]);

  // A stored first message may be an SDK-expanded <skill> block; collapse it
  // back to the compact /skill:name args command the user typed before using
  // it as the auto-name fallback, mirroring MessageView's rendering.
  const displayFirstMessage = skillExpansionToCommand(session.firstMessage) ?? session.firstMessage;
  const title = session.name || displayFirstMessage.slice(0, 50) || session.id.slice(0, 12);
  const sessionDetails = [
    title,
    formatRelativeTime(session.modified, locale),
    t("sidebar.messagesCount", { count: session.messageCount }),
    session.isWorktree && session.branch ? `Worktree: ${session.branch}` : null,
  ].filter(Boolean).join("\n");

  const startRename = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    if (session.transient) return;
    setRenameValue(session.name || displayFirstMessage.slice(0, 50) || session.id.slice(0, 12));
    setRenaming(true);
  }, [session.name, session.transient, displayFirstMessage, session.id]);

  const commitRename = useCallback(async () => {
    const name = renameValue.trim();
    setRenaming(false);
    // No-op when unchanged: the fallback title (first message / id) isn't a
    // real stored name, so don't persist it as one. (The rename input seeds
    // from the same collapsed displayFirstMessage, so an untouched rename of
    // a skill-invoked session stays a no-op instead of persisting raw XML.)
    if (renameValue === title || name === (session.name ?? "")) return;
    try {
      await fetch(`/api/sessions/${encodeURIComponent(session.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      onRenamed?.();
    } catch {
      // ignore
    }
  }, [renameValue, session.id, session.name, onRenamed, title]);

  const updateArchive = useCallback(async (event: React.MouseEvent) => {
    event.stopPropagation();
    if (session.transient) return;
    setArchiveBusy(true);
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(session.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: true }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      settingsCache.invalidate(settingsKeys.archives);
      onArchived?.(session.id);
    } catch {
      setArchiveBusy(false);
    }
  }, [onArchived, session.id, session.transient]);

  const handleContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const handled = dispatchSessionRowContextMenu({
      id: session.id,
      path: session.path,
      cwd: session.cwd,
      name: session.name,
      clientX: e.clientX,
      clientY: e.clientY,
      refresh: () => { onRenamed?.(); },
    });
    if (!handled) return;
    e.preventDefault();
    e.stopPropagation();
  }, [onRenamed, session.cwd, session.id, session.name, session.path]);

  // Shared single-row sizing keeps project and recent sessions aligned.

  return (
    <div
      className="minerva-session-item"
      data-selected={isSelected ? "true" : "false"}
      title={sessionDetails}
      onClick={renaming ? undefined : onClick}
      onContextMenu={renaming ? undefined : handleContextMenu}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => { setHovered(false); }}
      style={{
        height: "var(--sidebar-row-height)",
        display: "flex",
        alignItems: "center",
        paddingLeft: depth > 0 ? `calc(var(--sidebar-session-indent) + ${depth * 12}px)` : "var(--sidebar-session-indent)",
        paddingRight: 8,
        cursor: renaming ? "default" : "pointer",
        background: isSelected ? "var(--bg-selected)" : hovered ? "var(--bg-hover)" : "transparent",
        transition: "background 0.1s",
        opacity: archiveBusy ? 0.5 : 1,
        gap: 6,
        overflow: "hidden",
      }}
    >
      {renaming ? (
        /* ── Rename: input fills the same row ── */
        <input
          ref={inputRef}
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRename();
            if (e.key === "Escape") setRenaming(false);
          }}
          autoFocus
          style={{
            flex: 1,
            fontSize: 12,
            padding: "5px 8px",
            border: "1px solid var(--accent)",
            borderRadius: 5,
            outline: "none",
            background: "var(--bg)",
            color: "var(--text)",
            height: 30,
          }}
        />
      ) : (
        /* ── Normal view ── */
        <>
          {/* Subagent indicator for child sessions */}
          {depth > 0 && (
            <UiIcon icon={LucideBot} width="11" height="11" style={{ flexShrink: 0 }} />
          )}
          <div className="minerva-session-copy" style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                minWidth: 0,
                 fontSize: "var(--sidebar-row-font-size)",
                 fontWeight: 400,
                 lineHeight: "var(--sidebar-row-line-height)",
                 color: "var(--text)",
                 letterSpacing: "-0.012em",
              }}
              title={sessionDetails}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
                {title}
              </span>
            </div>
          </div>
          {isRunning ? <RunningSessionIndicator /> : isUnread ? <UnreadSessionIndicator /> : null}

          {/* Collapse toggle — always visible when has children */}
          {hasChildren && (
            <button
              onClick={(e) => { e.stopPropagation(); onToggleCollapse?.(); }}
              title={t(collapsed ? "sidebar.expandSubagents" : "sidebar.collapseSubagents")}
              style={{
                display: "flex", alignItems: "center", justifyContent: "center",
                width: 20, height: 20, padding: 0, flexShrink: 0,
                background: "none", border: "none",
                color: "var(--text-dim)", cursor: "pointer",
                transform: collapsed ? "rotate(-90deg)" : "none",
                transition: "transform 0.15s",
              }}
            >
              <UiIcon icon={LucideChevronDown} width="10" height="10" />
            </button>
          )}

          {/* Action buttons — shown on hover */}
          {hovered && !session.transient && (
            <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
              <button
                onClick={startRename}
                title={t("sidebar.rename")}
                className="minerva-session-action"
                style={{
                  display: "flex", alignItems: "center", justifyContent: "center",
                  width: 32, height: 32, padding: 0,
                  background: "transparent", border: 0, borderRadius: 7,
                  color: "var(--text-dim)", transition: "color 140ms ease",
                  cursor: "pointer", flexShrink: 0,
                }}
                onMouseEnter={(e) => { e.currentTarget.style.color = "var(--text-muted)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-dim)"; }}
              >
                <UiIcon icon={LucidePencil} width="14" height="14" />
              </button>
              <button
                onClick={updateArchive}
                title={t("sidebar.archiveSession")}
                className="minerva-session-action"
                disabled={archiveBusy || isRunning}
                style={{
                  display: "flex", alignItems: "center", justifyContent: "center",
                  width: 32, height: 32, padding: 0,
                  background: "transparent", border: 0, borderRadius: 7,
                  color: "var(--text-dim)", transition: "color 140ms ease",
                  opacity: archiveBusy || isRunning ? 0.4 : 1,
                  cursor: archiveBusy || isRunning ? "default" : "pointer", flexShrink: 0,
                }}
                onMouseEnter={(e) => { if (!archiveBusy && !isRunning) e.currentTarget.style.color = "var(--text-muted)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-dim)"; }}
              >
                <UiIcon icon={LucideArchive} width="14" height="14" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
