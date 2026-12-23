"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { DirectoryPicker } from "./DirectoryPicker";
import type { ProjectView } from "./ProjectNavigation";
import { WorkspaceProjectCreatePage } from "./WorkspaceProjectCreatePage";
import { AGENT_WORKSPACE } from "@/lib/workspace-area";

export function ProjectStartPage({ onCancel, onCreated }: {
  onCancel: () => void;
  onCreated: (project: ProjectView) => void;
}) {
  const [name, setName] = useState("");
  const [folderPath, setFolderPath] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selectingFolder, setSelectingFolder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => { requestRef.current?.abort(); }, []);

  const selectFolder = (path: string) => {
    setFolderPath(path);
    setName((current) => current.trim() ? current : path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path);
    setPickerOpen(false);
    setError(null);
  };

  const browseFolder = async () => {
    if (busy || selectingFolder || requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setSelectingFolder(true);
    setError(null);
    try {
      const response = await fetch("/api/cwd/pick", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ initialPath: folderPath }),
      });
      const result = await response.json() as { supported?: boolean; cancelled?: boolean; path?: string; error?: string };
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      if (result.supported === false) setPickerOpen(true);
      else if (result.path) selectFolder(result.path);
      else if (!result.cancelled) throw new Error("文件夹选择没有返回有效路径，请重试。");
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted) setSelectingFolder(false);
    }
  };

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!folderPath.trim() || busy || selectingFolder) return;
    setBusy(true);
    setError(null);
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, folderPath }),
      });
      const body = await response.json() as { project?: ProjectView; error?: string };
      if (!response.ok || !body.project) throw new Error(body.error || `HTTP ${response.status}`);
      if (!controller.signal.aborted) onCreated(body.project);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return (
    <WorkspaceProjectCreatePage
      workspace={AGENT_WORKSPACE}
      name={name}
      onNameChange={setName}
      busy={busy}
      submitDisabled={!folderPath.trim() || selectingFolder}
      cancelDisabled={selectingFolder}
      error={error}
      onSubmit={(event) => void create(event)}
      onCancel={onCancel}
      extraFields={
        <>
          <label htmlFor="minerva-new-project-folder">工作文件夹</label>
          <div className="minerva-project-start-folder">
            <input
              id="minerva-new-project-folder"
              value={folderPath}
              onChange={(event) => { setFolderPath(event.target.value); setError(null); }}
              placeholder="选择文件夹或粘贴完整路径"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="button" disabled={busy || selectingFolder} onClick={() => void browseFolder()}>
              {selectingFolder ? "选择窗口已打开…" : "浏览文件夹"}
            </button>
          </div>
        </>
      }
      extraNotices={
        selectingFolder
          ? <p className="minerva-project-start-hint" role="status">请在 Windows 文件夹选择窗口中完成选择，或取消后返回此页面。</p>
          : null
      }
      overlay={
        pickerOpen ? (
          <DirectoryPicker
            initialPath={folderPath}
            onCancel={() => setPickerOpen(false)}
            onSelect={selectFolder}
          />
        ) : null
      }
    />
  );
}
