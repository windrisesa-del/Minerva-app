"use client";

import {
  Ellipsis as LucideEllipsis,
  FolderClosed as LucideFolderClosed,
  FolderOpen as LucideFolderOpen,
  Plus as LucidePlus,
  X as LucideX,
} from "lucide-react";
import type { ReactNode } from "react";
import { AnimatedCollapse } from "./AnimatedCollapse";
import { UiIcon } from "./UiIcon";
import type { ChatWorkspaceDefinition } from "@/lib/workspace-area";

export interface WorkspaceSidebarFolder {
  id: string;
  name: string;
  tooltip?: string;
  isOpen: boolean;
  onToggle: () => void;
  badge?: ReactNode;
  rowActions?: ReactNode;
  menuOpen?: boolean;
  onToggleMenu?: () => void;
  menuTriggerClassName?: string;
  menuContent?: ReactNode;
  belowRowSlot?: ReactNode;
  childrenClassName?: string;
  children: ReactNode;
}

export function WorkspaceFolderSidebar({
  workspace,
  as = "nav",
  className,
  headingClassName,
  defaultSectionHeadingClassName,
  folderIconSize = 18,
  loaded,
  error = null,
  onDismissError,
  onCreateProject,
  createInlineSlot,
  hideEmptyProjectsNotice = false,
  folders,
  visibleFolderLimit,
  foldersExpanded = false,
  onToggleFoldersExpanded,
  defaultSectionHeaderAction,
  defaultSectionContent,
  footerSlot,
}: {
  workspace: ChatWorkspaceDefinition;
  as?: "nav" | "div";
  className?: string;
  headingClassName?: string;
  defaultSectionHeadingClassName?: string;
  folderIconSize?: number;
  loaded: boolean;
  error?: string | null;
  onDismissError?: () => void;
  onCreateProject: () => void;
  createInlineSlot?: ReactNode;
  hideEmptyProjectsNotice?: boolean;
  folders: WorkspaceSidebarFolder[];
  visibleFolderLimit?: number;
  foldersExpanded?: boolean;
  onToggleFoldersExpanded?: () => void;
  defaultSectionHeaderAction?: ReactNode;
  defaultSectionContent: ReactNode;
  footerSlot?: ReactNode;
}) {
  const {
    id,
    ariaLabel,
    projectsHeading,
    createProjectLabel,
    emptyProjectsCopy,
    defaultSectionHeading,
  } = workspace.policy;

  const visibleFolders = visibleFolderLimit && !foldersExpanded
    ? folders.slice(0, visibleFolderLimit)
    : folders;
  const hiddenFolderCount = visibleFolderLimit && folders.length > visibleFolderLimit
    ? folders.length - visibleFolderLimit
    : 0;

  const content = (
    <>
      {error && (
        onDismissError ? (
          <div className="minerva-workbench-folder-error" role="alert">
            <span>{error}</span>
            <button type="button" aria-label="关闭提示" onClick={onDismissError}>
              <UiIcon icon={LucideX} size={12} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <p className="minerva-project-error" role="alert">{error}</p>
        )
      )}

      <div className={headingClassName ? `minerva-project-heading ${headingClassName}` : "minerva-project-heading"}>
        <span>{projectsHeading}</span>
        <button type="button" title={createProjectLabel} aria-label={createProjectLabel} onClick={onCreateProject}>
          <UiIcon icon={LucidePlus} size={16} />
        </button>
      </div>

      {createInlineSlot}

      {loaded && folders.length === 0 && !hideEmptyProjectsNotice && (
        <p className="minerva-project-empty">{emptyProjectsCopy}</p>
      )}

      {visibleFolders.map((folder) => {
        const panelId = `minerva-${id}-folder-${folder.id}`;
        return (
          <div className="minerva-project-group" key={folder.id}>
            <div className="minerva-project-row">
              <button
                type="button"
                className="minerva-project-toggle"
                aria-expanded={folder.isOpen}
                aria-controls={panelId}
                title={folder.tooltip ?? folder.name}
                onClick={folder.onToggle}
              >
                <UiIcon
                  icon={folder.isOpen ? LucideFolderOpen : LucideFolderClosed}
                  size={folderIconSize}
                  style={{ flexShrink: 0 }}
                />
                <span className="minerva-project-name">{folder.name}</span>
                {folder.badge}
              </button>
              {folder.rowActions}
              {folder.onToggleMenu && (
                <button
                  type="button"
                  className={
                    folder.menuTriggerClassName
                      ? `minerva-project-icon-button ${folder.menuTriggerClassName}`
                      : "minerva-project-icon-button"
                  }
                  aria-label={`${folder.name}菜单`}
                  aria-expanded={Boolean(folder.menuOpen)}
                  onClick={folder.onToggleMenu}
                >
                  <UiIcon icon={LucideEllipsis} size={16} />
                </button>
              )}
            </div>

            {folder.menuOpen && folder.menuContent && (
              <div className="minerva-project-menu" role="menu">
                {folder.menuContent}
              </div>
            )}

            {folder.belowRowSlot}

            <AnimatedCollapse open={folder.isOpen} id={panelId}>
              <div className={folder.childrenClassName ? `minerva-project-children ${folder.childrenClassName}` : "minerva-project-children"}>
                {folder.children}
              </div>
            </AnimatedCollapse>
          </div>
        );
      })}

      {hiddenFolderCount > 0 && onToggleFoldersExpanded && (
        <button type="button" className="minerva-project-more" onClick={onToggleFoldersExpanded}>
          {foldersExpanded ? "收起项目" : `展开更多项目（${hiddenFolderCount}）`}
        </button>
      )}

      <div
        className={
          defaultSectionHeadingClassName
            ? `minerva-project-heading minerva-recent-heading ${defaultSectionHeadingClassName}`
            : "minerva-project-heading minerva-recent-heading"
        }
      >
        <span>{defaultSectionHeading}</span>
        {defaultSectionHeaderAction}
      </div>

      {defaultSectionContent}
      {footerSlot}
    </>
  );

  if (as === "div") {
    return <div className={className}>{content}</div>;
  }
  return <nav className={className} aria-label={ariaLabel}>{content}</nav>;
}
