"use client";

import { Plus as LucidePlus, TriangleAlert as LucideTriangleAlert } from "lucide-react";
import { UiIcon } from "./UiIcon";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { type SessionFamily } from "@/lib/session-family";
import { projectNavigationState } from "@/lib/minerva-project-navigation";
import { settingsCache, settingsKeys } from "@/lib/settings-cache";
import { AGENT_WORKSPACE } from "@/lib/workspace-area";
import type { SessionInfo } from "@/lib/types";
import { DirectoryPicker } from "./DirectoryPicker";
import { NewChatIcon } from "./NewChatIcon";
import { WorkspaceFolderSidebar, type WorkspaceSidebarFolder } from "./WorkspaceFolderSidebar";
import { WorkspaceSlidingList } from "./WorkspaceSlidingList";
import { useI18n } from "@/hooks/useI18n";

export interface ProjectView {
  id: string;
  name: string;
  folderPath: string;
  folderKey: string;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
  available: boolean;
}
const VISIBLE = 6;
const RECENT_VISIBLE = 16;

export function ProjectNavigation({ sessions, initialProjects, refreshKey, selectedSessionId, activeProjectId, onCreateProject, onNewIndependentChat, independentChatBusy = false, onNewProjectSession, onProjectArchived, onProjectChanged, renderSession }: {
  sessions: SessionInfo[];
  initialProjects?: ProjectView[] | null;
  refreshKey?: number;
  selectedSessionId: string | null;
  activeProjectId?: string | null;
  onCreateProject: () => void;
  onNewIndependentChat: () => void;
  independentChatBusy?: boolean;
  onNewProjectSession: (project: ProjectView) => void;
  onProjectArchived: (project: ProjectView) => void;
  onProjectChanged: () => void;
  renderSession: (family: SessionFamily) => ReactNode;
}) {
  const { t } = useI18n();
  const [projects, setProjects] = useState<ProjectView[]>(() => initialProjects ?? []);
  const [loaded, setLoaded] = useState(() => initialProjects != null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const [expandedProjects, setExpandedProjects] = useState(false);
  const [expandedRecent, setExpandedRecent] = useState(false);
  const [expandedSessions, setExpandedSessions] = useState<Set<string>>(new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [relocateProject, setRelocateProject] = useState<ProjectView | null>(null);
  const loadVersion = useRef(0);

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    const response = await fetch("/api/projects", { cache: "no-store" });
    const body = await response.json() as { projects?: ProjectView[]; error?: string };
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
    if (version === loadVersion.current) {
      setProjects(body.projects ?? []);
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (initialProjects == null) return;
    loadVersion.current++;
    setProjects(initialProjects);
    setLoaded(true);
    setError(null);
  }, [initialProjects]);

  useEffect(() => {
    if (initialProjects != null) return;
    void load().catch((cause) => setError(String(cause)));
  }, [initialProjects, load, refreshKey]);

  useEffect(() => () => { loadVersion.current++; }, []);

  const { sortedProjects, byProject, recent } = useMemo(() => projectNavigationState(projects, sessions), [projects, sessions]);

  useEffect(() => {
    if (!activeProjectId || !sortedProjects.some((project) => project.id === activeProjectId)) return;
    setOpenIds((ids) => ids.has(activeProjectId) ? ids : new Set(ids).add(activeProjectId));
    if (sortedProjects.findIndex((project) => project.id === activeProjectId) >= VISIBLE) setExpandedProjects(true);
  }, [activeProjectId, sortedProjects]);

  useEffect(() => {
    if (!selectedSessionId) return;
    const selected = (family: SessionFamily) => family.root.id === selectedSessionId || family.subagents.some((session) => session.id === selectedSessionId);
    if (recent.findIndex(selected) >= VISIBLE) setExpandedRecent(true);
    for (const [id, families] of byProject) {
      if (families.findIndex(selected) >= VISIBLE) setExpandedSessions((ids) => ids.has(id) ? ids : new Set(ids).add(id));
    }
  }, [selectedSessionId, byProject, recent]);

  const visibleRecent = useMemo(
    () => (expandedRecent ? recent : recent.slice(0, RECENT_VISIBLE)),
    [expandedRecent, recent],
  );
  const visibleRecentOrderKey = useMemo(
    () => visibleRecent.map((family) => family.root.id).join(","),
    [visibleRecent],
  );

  const update = async (project: ProjectView, change: { name?: string; archived?: boolean; folderPath?: string }) => {
    setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      settingsCache.invalidate(settingsKeys.archives);
      onProjectChanged();
      if (change.archived) onProjectArchived(project);
      await load();
      setRenamingId(null); setActiveMenuId(null);
      if (change.folderPath) setRelocateProject(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const renderFamilies = (items: typeof recent, key: string, open: boolean) => {
    const visible = expandedSessions.has(key) ? items : items.slice(0, VISIBLE);
    const orderKey = visible.map((family) => family.root.id).join(",");
    return (
      <>
        <WorkspaceSlidingList
          workspace={AGENT_WORKSPACE}
          className="minerva-project-session-list"
          activeKey={selectedSessionId}
          orderKey={orderKey}
          open={open}
        >
          {visible.map((family) => <div className="minerva-project-session" key={family.root.id}>{renderSession(family)}</div>)}
        </WorkspaceSlidingList>
        {items.length > VISIBLE && (
          <button
            type="button"
            className="minerva-project-more"
            onClick={() => setExpandedSessions((ids) => {
              const next = new Set(ids);
              if (next.has(key)) next.delete(key);
              else next.add(key);
              return next;
            })}
          >
            {expandedSessions.has(key) ? "收起" : `展开更多（${items.length - VISIBLE}）`}
          </button>
        )}
      </>
    );
  };

  const sidebarFolders: WorkspaceSidebarFolder[] = sortedProjects.map((project) => {
    const projectSessions = byProject.get(project.id) ?? [];
    const isOpen = openIds.has(project.id);
    return {
      id: project.id,
      name: project.name,
      tooltip: project.folderPath,
      isOpen,
      onToggle: () => {
        setOpenIds((ids) => {
          const next = new Set(ids);
          if (next.has(project.id)) next.delete(project.id);
          else next.add(project.id);
          return next;
        });
      },
      badge: !project.available
        ? <small title="文件夹不可用"><UiIcon icon={LucideTriangleAlert} size={12} /></small>
        : undefined,
      rowActions: (
        <button
          type="button"
          className="minerva-project-icon-button"
          title={`在${project.name}中新建会话`}
          disabled={!project.available}
          onClick={() => onNewProjectSession(project)}
        >
          <UiIcon icon={LucidePlus} size={16} />
        </button>
      ),
      menuOpen: activeMenuId === project.id,
      onToggleMenu: () => setActiveMenuId((id) => (id === project.id ? null : project.id)),
      menuContent: (
        <>
          <button type="button" onClick={() => { setActiveMenuId(null); setRenamingId(project.id); setRenameValue(project.name); }}>重命名</button>
          <button type="button" onClick={() => { setActiveMenuId(null); void navigator.clipboard?.writeText(project.folderPath); }}>复制工作文件夹路径</button>
          <button type="button" onClick={() => { setActiveMenuId(null); setRelocateProject(project); setPickerOpen(true); }}>重新定位工作文件夹</button>
          <button type="button" disabled={busy} onClick={() => void update(project, { archived: true })}>归档项目</button>
        </>
      ),
      belowRowSlot: renamingId === project.id ? (
        <form className="minerva-project-rename" onSubmit={(event) => { event.preventDefault(); void update(project, { name: renameValue }); }}>
          <input aria-label="项目名称" autoFocus value={renameValue} onChange={(event) => setRenameValue(event.target.value)} />
          <button type="submit" disabled={busy}>保存</button>
          <button type="button" onClick={() => setRenamingId(null)}>取消</button>
        </form>
      ) : null,
      children: (
        <>
          {!project.available && <p className="minerva-project-empty">文件夹不可用，历史会话仍可查看。</p>}
          {projectSessions.length
            ? renderFamilies(projectSessions, project.id, isOpen)
            : (
              <button type="button" className="minerva-project-empty-action" disabled={!project.available} onClick={() => onNewProjectSession(project)}>
                新建项目会话
              </button>
            )}
        </>
      ),
    };
  });

  return (
    <WorkspaceFolderSidebar
      workspace={AGENT_WORKSPACE}
      as="nav"
      className="minerva-project-nav"
      loaded={loaded}
      error={error}
      onCreateProject={onCreateProject}
      folders={sidebarFolders}
      visibleFolderLimit={VISIBLE}
      foldersExpanded={expandedProjects}
      onToggleFoldersExpanded={() => setExpandedProjects((value) => !value)}
      defaultSectionHeaderAction={
        <button
          type="button"
          className="minerva-recent-new-chat"
          title={t("sidebar.newChat")}
          aria-label={t("sidebar.newChat")}
          disabled={independentChatBusy}
          onClick={onNewIndependentChat}
        >
          <NewChatIcon />
        </button>
      }
      defaultSectionContent={
        recent.length === 0 ? (
          <p className="minerva-project-empty">{AGENT_WORKSPACE.emptyDefaultCopy(sortedProjects.length > 0)}</p>
        ) : (
          <>
            <WorkspaceSlidingList
              workspace={AGENT_WORKSPACE}
              className="minerva-recent-list"
              activeKey={selectedSessionId}
              orderKey={visibleRecentOrderKey}
            >
              {visibleRecent.map((family) => <div className="minerva-recent-row" key={family.root.id}>{renderSession(family)}</div>)}
            </WorkspaceSlidingList>
            {recent.length > RECENT_VISIBLE && (
              <button type="button" className="minerva-project-more" onClick={() => setExpandedRecent((value) => !value)}>
                {expandedRecent ? "收起" : `展开更多（${recent.length - RECENT_VISIBLE}）`}
              </button>
            )}
          </>
        )
      }
      footerSlot={
        pickerOpen ? (
          <DirectoryPicker
            initialPath={relocateProject?.folderPath ?? ""}
            onCancel={() => { setPickerOpen(false); setRelocateProject(null); }}
            onSelect={(path) => {
              setPickerOpen(false);
              if (relocateProject) { void update(relocateProject, { folderPath: path }); return; }
            }}
          />
        ) : null
      }
    />
  );
}
