"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api-error-message";
import type { AssignmentFolder } from "@/lib/student-assignment-types";
import { WorkspaceProjectCreatePage } from "./WorkspaceProjectCreatePage";
import { GRADING_WORKSPACE } from "@/lib/workspace-area";

export function WorkbenchProjectStartPage({ onCancel, onCreated }: {
  onCancel: () => void;
  onCreated: (folder: AssignmentFolder) => void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => { requestRef.current?.abort(); }, []);

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const response = await fetch("/api/assignment-folders", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const body = await response.json() as AssignmentFolder & { error?: unknown; detail?: unknown };
      if (controller.signal.aborted) return;
      if (!response.ok || !body.id) {
        throw new Error(apiErrorMessage(body, `创建项目失败（HTTP ${response.status}）`));
      }
      onCreated(body);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return (
    <WorkspaceProjectCreatePage
      workspace={GRADING_WORKSPACE}
      name={name}
      onNameChange={(value) => { setName(value); setError(null); }}
      autoFocusName
      busy={busy}
      submitDisabled={!name.trim()}
      error={error}
      onSubmit={(event) => void create(event)}
      onCancel={onCancel}
    />
  );
}
