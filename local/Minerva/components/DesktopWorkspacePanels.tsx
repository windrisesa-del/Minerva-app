"use client";

import { File, GitBranch, MessageSquare, RefreshCw, Search, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useI18n } from "@/hooks/useI18n";
import { getFileName, getRelativeFilePath, joinFilePath } from "@/lib/file-paths";
import type { FileIndexEntry } from "@/lib/file-fuzzy";
import type { GitStatusResponse } from "@/lib/git-types";
import type { SessionInfo } from "@/lib/types";
import { UiIcon } from "./UiIcon";

const PAGE_SIZE = 80;

export function DesktopChatSearch({ sessions, titleFor, onSelect, onClose, windowChrome }: {
  sessions: SessionInfo[];
  titleFor: (session: SessionInfo) => string;
  onSelect: (session: SessionInfo) => void;
  onClose: () => void;
  windowChrome?: ReactNode;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = sessions.filter((session) => {
    const text = [titleFor(session), session.cwd, session.firstMessage].join(" ").toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  const select = (session: SessionInfo) => {
    onClose();
    onSelect(session);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (matches[0]) select(matches[0]);
  };

  return (
    <dialog className={windowChrome ? "minerva-desktop-search is-window-scoped" : "minerva-desktop-search"}
      ref={dialog} aria-label={t("desktop.searchChats")}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="minerva-desktop-search-surface">
        <form onSubmit={submit}>
          <UiIcon icon={Search} size={18} aria-hidden="true" />
          <input type="search" autoFocus
            aria-label={t("desktop.searchChats")} placeholder={t("desktop.searchChats")} value={query}
            onChange={(event) => { setQuery(event.target.value); setLimit(PAGE_SIZE); }}
          />
          <button type="button" className="minerva-desktop-icon" onClick={onClose} aria-label={t("i18n.close")}>
            <UiIcon icon={X} size={17} />
          </button>
        </form>
        <div className="minerva-desktop-search-results">
          {matches.length === 0 && <p role="status">{t("desktop.noChats")}</p>}
          {matches.slice(0, limit).map((session) => (
            <button key={session.id} type="button" className="minerva-desktop-list-row" onClick={() => select(session)}>
              <UiIcon icon={MessageSquare} aria-hidden="true" size={16} />
              <span><strong>{titleFor(session)}</strong><small title={session.cwd}>{session.cwd}</small></span>
            </button>
          ))}
          {limit < matches.length && (
            <button className="minerva-desktop-action" type="button" onClick={() => setLimit((count) => count + PAGE_SIZE)}>{t("desktop.moreResults")}</button>
          )}
        </div>
      </div>
      {windowChrome}
    </dialog>
  );
}

interface WorkspaceResult {
  key: string;
  files?: string[];
  git?: GitStatusResponse;
  truncated?: boolean;
  error?: string;
}

export function DesktopWorkspaceFiles({ mode, cwd, onOpen }: {
  mode: "files" | "changes";
  cwd: string | null;
  onOpen: (filePath: string, diff: boolean) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<WorkspaceResult>();
  const [limit, setLimit] = useState(PAGE_SIZE);
  const filter = query.trim();
  const key = JSON.stringify([mode, cwd, filter, revision]);
  const current = result?.key === key ? result : undefined;
  const git = current?.git;
  const rows = git?.files.map((file) => ({ path: file.filePath, code: file.code }))
    ?? current?.files?.map((file) => ({ path: joinFilePath(cwd ?? "", file), code: undefined }))
    ?? [];

  useEffect(() => {
    if (!cwd) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ cwd });
    if (mode === "files" && filter) params.set("q", filter);
    const endpoint = mode === "changes" ? "/api/git/status" : "/api/file-index";
    const load = async () => {
      try {
        const response = await fetch(endpoint + "?" + params, { signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "HTTP " + response.status);
        if (controller.signal.aborted) return;
        if (mode === "changes") setResult({ key, git: body as GitStatusResponse });
        else setResult({
          key,
          files: body.files ?? (body.matches as FileIndexEntry[] | undefined)?.filter((file) => !file.isDir).map((file) => file.path) ?? [],
          truncated: body.truncated,
        });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ key, error: error instanceof Error ? error.message : String(error) });
      }
    };
    const timer = window.setTimeout(load, filter ? 160 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [cwd, filter, key, mode]);

  if (!cwd) return <p className="minerva-desktop-panel-copy">{t("desktop.noWorkspace")}</p>;
  return (
    <section className="minerva-desktop-resource">
      <div className="minerva-desktop-resource-toolbar">
        {mode === "files" ? (
          <input type="search" value={query}
            onChange={(event) => { setQuery(event.target.value); setLimit(PAGE_SIZE); }}
            aria-label={t("desktop.findFiles")} placeholder={t("desktop.findFiles")}
          />
        ) : <span title={cwd}>{getFileName(cwd)}</span>}
        <button type="button" className="minerva-desktop-icon" aria-label={t("sidebar.refresh")}
          title={t("sidebar.refresh")} onClick={() => { setLimit(PAGE_SIZE); setRevision((value) => value + 1); }}
        ><UiIcon icon={RefreshCw} size={15} /></button>
      </div>
      {git?.isGitRepository && (git.additions > 0 || git.deletions > 0) && (
        <p className="minerva-desktop-change-count"><span>+{git.additions}</span> <span>−{git.deletions}</span></p>
      )}
      <div className="minerva-desktop-resource-list" aria-busy={!current}>
        {!current && <p role="status">{t("sidebar.loading")}</p>}
        {current?.error && <p role="alert">{current.error}</p>}
        {current && !current.error && rows.length === 0 && (
          <p role="status">{git ? t(git.isGitRepository ? "desktop.noChanges" : "desktop.notRepository") : t("desktop.noFiles")}</p>
        )}
        {rows.slice(0, limit).map((row) => (
          <button key={row.path} type="button" className="minerva-desktop-list-row"
            title={row.path} onClick={() => onOpen(row.path, mode === "changes")}
          >
            <UiIcon icon={row.code ? GitBranch : File} aria-hidden="true" size={15} />
            <span><strong>{getFileName(row.path)}</strong><small>{getRelativeFilePath(row.path, cwd)}</small></span>
            {row.code && <b className="minerva-desktop-change-code" data-status={row.code}>{row.code}</b>}
          </button>
        ))}
        {limit < rows.length && <button className="minerva-desktop-action" type="button" onClick={() => setLimit((count) => count + PAGE_SIZE)}>{t("desktop.moreResults")}</button>}
        {current?.truncated && <p>{t("desktop.fileSearchHint")}</p>}
      </div>
    </section>
  );
}
