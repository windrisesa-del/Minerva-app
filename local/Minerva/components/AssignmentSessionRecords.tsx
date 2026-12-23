"use client";

import { useEffect, useId, useRef, useState } from "react";
import { apiErrorMessage } from "@/lib/api-error-message";
import type { AssignmentFolder } from "@/lib/student-assignment-types";

type SessionRecord = {
  kind: "assignment" | "fork";
  assignmentId: string;
  sessionId: string | null;
  title: string;
  displayTitle: string;
  folderId?: string | null;
  running: boolean;
  archivedAt?: string;
};

type RecordEdit = { key: string; action: "rename" | "move"; value: string };

export function AssignmentSessionRecords({ assignmentId, onClose, onOpen, onAssignmentMoved, onRecordArchived }: {
  assignmentId: string;
  onClose: () => void;
  onOpen: (forkSessionId: string | null) => void;
  onAssignmentMoved: () => void;
  onRecordArchived: (forkSessionId: string | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [records, setRecords] = useState<SessionRecord[] | null>(null);
  const [folders, setFolders] = useState<AssignmentFolder[]>([]);
  const [revision, setRevision] = useState(0);
  const [edit, setEdit] = useState<RecordEdit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => { dialog.current?.showModal(); }, []);

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/assignment-workbench?records_for=${encodeURIComponent(assignmentId)}`, {
          cache: "no-store",
          signal: request.signal,
        });
        const body = await response.json() as { workbenches?: SessionRecord[]; archivedWorkbenches?: SessionRecord[]; folders?: AssignmentFolder[]; error?: string };
        if (!response.ok) throw new Error(body.error || "会话记录读取失败");
        if (!request.signal.aborted) {
          setRecords([...(body.workbenches ?? []), ...(body.archivedWorkbenches ?? [])]
            .filter((record) => record.assignmentId === assignmentId)
            .sort((left, right) => Number(left.kind === "fork") - Number(right.kind === "fork")));
          setFolders(body.folders ?? []);
          setError("");
        }
      } catch (cause) {
        if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "会话记录读取失败");
      }
    })();
    return () => request.abort();
  }, [assignmentId, revision]);

  async function update(record: SessionRecord, patch: { title?: string; folderId?: string | null; archived?: boolean }) {
    const movingAssignment = record.kind === "assignment" && patch.folderId !== undefined;
    const url = movingAssignment
      ? `/api/student-assignments?id=${encodeURIComponent(assignmentId)}`
      : record.sessionId
        ? `/api/assignment-workbench/forks/${encodeURIComponent(record.sessionId)}`
        : `/api/assignment-workbench?assignment_id=${encodeURIComponent(assignmentId)}`;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(movingAssignment ? { folder_id: patch.folderId } : patch),
      });
      if (!response.ok) throw new Error(apiErrorMessage(await response.json().catch(() => ({})), "会话记录更新失败"));
      if (movingAssignment) onAssignmentMoved();
      if (patch.archived) onRecordArchived(record.sessionId);
      setEdit(null);
      setRevision((current) => current + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "会话记录更新失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="assignment-confirm-dialog assignment-session-records"
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
    >
      <h2 id={titleId}>会话记录</h2>
      {error && <p role="alert">{error} <button className="assignment-manage-button" type="button" onClick={() => setRevision((current) => current + 1)}>重试</button></p>}
      {!records && !error && <p role="status">正在读取会话记录…</p>}
      {records?.length === 0 && <p>这份试题暂无批改会话。</p>}
      {records && records.length > 0 && <ul className="assignment-session-record-list">
        {records.map((record) => {
          const key = record.sessionId ?? assignmentId;
          const currentEdit = edit?.key === key ? edit : null;
          return (
            <li key={key} className="assignment-session-record">
              <div className="assignment-session-record-heading">
                <button type="button" className="assignment-session-record-name" onClick={() => onOpen(record.sessionId)} disabled={busy} title={record.displayTitle}>
                  {record.displayTitle}
                </button>
                <span>{record.kind === "fork" ? "分支" : "主会话"}{record.archivedAt ? " · 已归档" : ""}</span>
              </div>
              <div className="assignment-session-record-actions">
                <button type="button" className="assignment-manage-button" disabled={busy} onClick={() => setEdit({ key, action: "rename", value: record.title })}>重命名</button>
                <button type="button" className="assignment-manage-button" disabled={busy} onClick={() => setEdit({ key, action: "move", value: record.folderId ?? "" })}>移动</button>
                <button type="button" className="assignment-manage-button" disabled={busy || (record.running && !record.archivedAt)} onClick={() => void update(record, { archived: !record.archivedAt })}>
                  {record.archivedAt ? "取消归档" : "归档"}
                </button>
              </div>
              {currentEdit && (
                <form className="assignment-session-record-actions" onSubmit={(event) => {
                  event.preventDefault();
                  const value = currentEdit.value.trim();
                  if (currentEdit.action === "rename" && !value) return;
                  void update(record, currentEdit.action === "rename" ? { title: value } : { folderId: value || null });
                }}>
                  {currentEdit.action === "rename"
                    ? <input autoFocus required maxLength={240} aria-label="会话记录名称" value={currentEdit.value} onChange={(event) => setEdit({ ...currentEdit, value: event.target.value })} />
                    : <select autoFocus aria-label="目标试题项目" value={currentEdit.value} onChange={(event) => setEdit({ ...currentEdit, value: event.target.value })}>
                        <option value="">未分类</option>
                        {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
                      </select>}
                  <button type="submit" className="assignment-manage-button" disabled={busy}>保存</button>
                  <button type="button" className="assignment-manage-button" disabled={busy} onClick={() => setEdit(null)}>取消</button>
                </form>
              )}
            </li>
          );
        })}
      </ul>}
      <div className="assignment-confirm-actions">
        <button type="button" className="assignment-confirm-secondary" disabled={busy} onClick={onClose}>关闭</button>
      </div>
    </dialog>
  );
}
