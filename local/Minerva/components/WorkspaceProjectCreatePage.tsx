"use client";

import type { FormEvent, ReactNode } from "react";
import { MinervaMark } from "./MinervaMark";
import type { ChatWorkspaceDefinition } from "@/lib/workspace-area";

export function WorkspaceProjectCreatePage({
  workspace,
  name,
  onNameChange,
  autoFocusName = false,
  busy = false,
  submitDisabled = false,
  cancelDisabled = false,
  error = null,
  extraFields,
  extraNotices,
  overlay,
  onSubmit,
  onCancel,
}: {
  workspace: ChatWorkspaceDefinition;
  name: string;
  onNameChange: (value: string) => void;
  autoFocusName?: boolean;
  busy?: boolean;
  submitDisabled?: boolean;
  cancelDisabled?: boolean;
  error?: string | null;
  extraFields?: ReactNode;
  extraNotices?: ReactNode;
  overlay?: ReactNode;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const {
    id,
    createPageTitle,
    createPageNameLabel,
    createPageNamePlaceholder,
    createPageHint,
    createPageSubmitLabel,
    createPageSubmittingLabel,
    createPageCancelLabel,
  } = workspace.policy;
  const titleId = `minerva-${id}-project-start-title`;
  const nameInputId = `minerva-${id}-new-project-name`;

  return (
    <section className="minerva-welcome minerva-project-start" aria-labelledby={titleId}>
      <div className="minerva-welcome-card minerva-project-start-card">
        <div className="minerva-welcome-brand minerva-project-start-brand">
          <MinervaMark />
          <span className="minerva-wordmark">Minerva</span>
        </div>
        <h1 id={titleId} className="minerva-project-start-title">{createPageTitle}</h1>
        <form className="minerva-project-start-form" onSubmit={onSubmit}>
          <label htmlFor={nameInputId}>{createPageNameLabel}</label>
          <input
            id={nameInputId}
            autoFocus={autoFocusName}
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            placeholder={createPageNamePlaceholder}
            maxLength={120}
            autoComplete="off"
          />
          {extraFields}
          <p className="minerva-project-start-hint">{createPageHint}</p>
          {extraNotices}
          {error && <p className="minerva-project-start-error" role="alert">{error}</p>}
          <div className="minerva-project-start-actions">
            <button type="button" onClick={onCancel} disabled={cancelDisabled || busy}>{createPageCancelLabel}</button>
            <button type="submit" disabled={submitDisabled || busy}>{busy ? createPageSubmittingLabel : createPageSubmitLabel}</button>
          </div>
        </form>
      </div>
      {overlay}
    </section>
  );
}
