"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { useI18n } from "@/hooks/useI18n";
import { useSettingsResource } from "@/hooks/useSettingsResource";
import { settingsCache, settingsKeys } from "@/lib/settings-cache";
import { chatSessionCache } from "@/lib/chat-session-cache";
import { formatRelativeTime } from "@/lib/i18n/format";
import type { SessionInfo } from "@/lib/types";
import type { ProjectView } from "./ProjectNavigation";
import { UiIcon } from "./UiIcon";

interface ArchivedWorkbench {
  assignmentId: string;
  displayTitle: string;
  archivedAt?: string;
}

const DEFAULT_VISIBLE_COUNT = 6;

async function loadArchives() {
  const [sessionResponse, workbenchResponse, projectResponse] = await Promise.all([
    fetch("/api/sessions", { cache: "no-store" }),
    fetch("/api/assignment-workbench", { cache: "no-store" }),
    fetch("/api/projects", { cache: "no-store" }),
  ]);
  const sessionBody = await sessionResponse.json() as { archivedSessions?: SessionInfo[]; error?: string };
  const workbenchBody = await workbenchResponse.json() as { archivedWorkbenches?: ArchivedWorkbench[]; error?: string };
  const projectBody = await projectResponse.json() as { projects?: ProjectView[]; error?: string };
  if (!sessionResponse.ok) throw new Error(sessionBody.error || `HTTP ${sessionResponse.status}`);
  if (!workbenchResponse.ok) throw new Error(workbenchBody.error || `HTTP ${workbenchResponse.status}`);
  if (!projectResponse.ok) throw new Error(projectBody.error || `HTTP ${projectResponse.status}`);
  return {
    projects: (projectBody.projects ?? []).filter((project) => project.archivedAt).sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? "")),
    sessions: (sessionBody.archivedSessions ?? [])
      .filter((session) => !session.minervaInternal)
      .sort((left, right) => (right.archivedAt ?? "").localeCompare(left.archivedAt ?? "")),
    workbenches: (workbenchBody.archivedWorkbenches ?? [])
      .sort((left, right) => (right.archivedAt ?? "").localeCompare(left.archivedAt ?? "")),
  };
}

export function ArchivedItemsSettings({ onChanged, active = true }: { onChanged: () => void; active?: boolean }) {
  const { locale, t } = useI18n();
  const resource = useSettingsResource(settingsKeys.archives, loadArchives, { active });
  const { sessions = [], workbenches = [], projects = [] } = resource.data ?? {};
  const { loading, refresh: load } = resource;
  const [projectsExpanded, setProjectsExpanded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chatsExpanded, setChatsExpanded] = useState(false);
  const [workbenchesExpanded, setWorkbenchesExpanded] = useState(false);
  const [deletePrompt, setDeletePrompt] = useState<SessionInfo | null>(null);

  const confirmArchiveChange = (group: "sessions" | "workbenches" | "projects", id: string) => {
    const current = settingsCache.getSnapshot<Awaited<ReturnType<typeof loadArchives>>>(settingsKeys.archives).data;
    if (current) settingsCache.write(settingsKeys.archives, {
      ...current,
      sessions: group === "sessions" ? current.sessions.filter((item) => item.id !== id) : current.sessions,
      workbenches: group === "workbenches" ? current.workbenches.filter((item) => item.assignmentId !== id) : current.workbenches,
      projects: group === "projects" ? current.projects.filter((item) => item.id !== id) : current.projects,
    });
    settingsCache.invalidate(settingsKeys.archives);
    onChanged();
  };

  const restoreSession = async (sessionId: string) => {
    setBusyId(sessionId);
    setError(null);
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: false }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      confirmArchiveChange("sessions", sessionId);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyId(null);
    }
  };

  const requestDeleteSession = (session: SessionInfo) => {
    setError(null);
    setDeletePrompt(session);
  };

  const deleteSessionForever = async (session: SessionInfo) => {
    setBusyId(session.id);
    setError(null);
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(session.id)}`, {
        method: "DELETE",
      });
      const body = await response.json() as { error?: string; sessionIds?: string[] };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      for (const id of body.sessionIds ?? [session.id]) chatSessionCache.removeSession(id);
      setDeletePrompt(null);
      confirmArchiveChange("sessions", session.id);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyId(null);
    }
  };

  const restoreWorkbench = async (assignmentId: string) => {
    setBusyId(assignmentId);
    setError(null);
    try {
      const response = await fetch(`/api/assignment-workbench?assignment_id=${encodeURIComponent(assignmentId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: false }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      confirmArchiveChange("workbenches", assignmentId);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyId(null);
    }
  };

  const restoreProject = async (projectId: string) => {
    setBusyId(projectId);
    setError(null);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ archived: false }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      confirmArchiveChange("projects", projectId);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusyId(null); }
  };

  const sessionTitle = (session: SessionInfo) => session.name || session.firstMessage.slice(0, 50) || session.id.slice(0, 12);
  const visibleSessions = chatsExpanded ? sessions : sessions.slice(0, DEFAULT_VISIBLE_COUNT);
  const visibleWorkbenches = workbenchesExpanded ? workbenches : workbenches.slice(0, DEFAULT_VISIBLE_COUNT);

  return (
    <div className="settings-archives">
      <h2>{t("settings.archives")}</h2>
      <p className="settings-archives-description">{t("settings.archivesDescription")}</p>
      {(error || resource.error) && <p role="alert" className="settings-general-error">{error || resource.error}</p>}
      {loading ? <p className="settings-archives-empty">{t("sidebar.loading")}</p> : (
        <>
          <section className="settings-archive-group">
            <header><h3>项目</h3><span>{projects.length}</span></header>
            {projects.length === 0 ? <p className="settings-archives-empty">暂无已归档项目</p> : <div className="settings-archive-list">
              {(projectsExpanded ? projects : projects.slice(0, DEFAULT_VISIBLE_COUNT)).map((project) => <article key={project.id} className="settings-archive-row">
                <div><strong>{project.name}</strong><small>{project.folderPath} · {project.archivedAt ? formatRelativeTime(project.archivedAt, locale) : ""}</small></div>
                <div className="settings-archive-actions"><button type="button" onClick={() => void restoreProject(project.id)} disabled={busyId === project.id}>{t("settings.restore")}</button></div>
              </article>)}
              {projects.length > DEFAULT_VISIBLE_COUNT && <button type="button" className="settings-archive-expand" onClick={() => setProjectsExpanded((expanded) => !expanded)}>{projectsExpanded ? t("settings.collapseArchives") : t("settings.expandArchives", { count: projects.length - DEFAULT_VISIBLE_COUNT })}</button>}
            </div>}
          </section>
          <section className="settings-archive-group">
            <header><h3>{t("settings.archivedChats")}</h3><span>{sessions.length}</span></header>
            {sessions.length === 0 ? <p className="settings-archives-empty">{t("settings.noArchivedChats")}</p> : (
              <div className="settings-archive-list">
                {visibleSessions.map((session) => (
                  <article key={session.id} className="settings-archive-row">
                    <div><strong>{sessionTitle(session)}</strong><small>{session.cwd} · {session.archivedAt ? formatRelativeTime(session.archivedAt, locale) : ""}</small></div>
                    <div className="settings-archive-actions">
                      <button type="button" onClick={() => void restoreSession(session.id)} disabled={busyId === session.id}>{t("settings.restore")}</button>
                      <button
                        type="button"
                        className="settings-archive-delete"
                        aria-label={t("settings.deleteForever")}
                        title={t("settings.deleteForever")}
                        onClick={() => requestDeleteSession(session)}
                        disabled={busyId === session.id}
                      >
                        <UiIcon icon={Trash2} size={16} />
                      </button>
                    </div>
                  </article>
                ))}
                {sessions.length > DEFAULT_VISIBLE_COUNT && (
                  <button type="button" className="settings-archive-expand" onClick={() => setChatsExpanded((expanded) => !expanded)}>
                    {chatsExpanded ? t("settings.collapseArchives") : t("settings.expandArchives", { count: sessions.length - DEFAULT_VISIBLE_COUNT })}
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="settings-archive-group">
            <header><h3>{t("settings.archivedWorkbenches")}</h3><span>{workbenches.length}</span></header>
            {workbenches.length === 0 ? <p className="settings-archives-empty">{t("settings.noArchivedWorkbenches")}</p> : (
              <div className="settings-archive-list">
                {visibleWorkbenches.map((workbench) => (
                  <article key={workbench.assignmentId} className="settings-archive-row">
                    <div><strong>{workbench.displayTitle}</strong><small>{workbench.archivedAt ? formatRelativeTime(workbench.archivedAt, locale) : ""}</small></div>
                    <div className="settings-archive-actions">
                      <button type="button" onClick={() => void restoreWorkbench(workbench.assignmentId)} disabled={busyId === workbench.assignmentId}>{t("settings.restore")}</button>
                    </div>
                  </article>
                ))}
                {workbenches.length > DEFAULT_VISIBLE_COUNT && (
                  <button type="button" className="settings-archive-expand" onClick={() => setWorkbenchesExpanded((expanded) => !expanded)}>
                    {workbenchesExpanded ? t("settings.collapseArchives") : t("settings.expandArchives", { count: workbenches.length - DEFAULT_VISIBLE_COUNT })}
                  </button>
                )}
              </div>
            )}
          </section>
        </>
      )}
      {deletePrompt && (
        <div
          className="settings-confirm-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && busyId !== deletePrompt.id) setDeletePrompt(null);
          }}
        >
          <div className="settings-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-archived-chat-title">
            <h2 id="delete-archived-chat-title">{t("settings.deleteChatTitle")}</h2>
            <p className="settings-confirm-lead">{sessionTitle(deletePrompt)}</p>
            <p className="settings-confirm-copy">{t("settings.deleteChatConfirm")}</p>
            <div className="settings-confirm-actions">
              <button
                type="button"
                className="settings-confirm-secondary"
                disabled={busyId === deletePrompt.id}
                onClick={() => setDeletePrompt(null)}
              >
                {t("i18n.cancel")}
              </button>
              <button
                type="button"
                className="settings-confirm-danger"
                disabled={busyId === deletePrompt.id}
                onClick={() => void deleteSessionForever(deletePrompt)}
              >
                {busyId === deletePrompt.id ? t("settings.deletingForever") : t("settings.deleteForever")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
