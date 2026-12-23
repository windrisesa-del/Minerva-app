export type WorkspaceForkScope = "same-folder" | "inherit-project";

export interface WorkspaceAreaPolicy {
  readonly id: string;
  readonly ariaLabel: string;
  readonly projectsHeading: string;
  readonly createProjectLabel: string;
  readonly emptyProjectsCopy: string;
  readonly defaultSectionHeading: string;
  readonly defaultSectionEmptyCopy: string;
  readonly defaultSectionEmptyWithFoldersCopy: string;
  readonly createPageTitle: string;
  readonly createPageNameLabel: string;
  readonly createPageNamePlaceholder: string;
  readonly createPageHint: string;
  readonly createPageSubmitLabel: string;
  readonly createPageSubmittingLabel: string;
  readonly createPageCancelLabel: string;
  readonly slidingListBaseClass: string;
  readonly slidingItemSelector: string;
  readonly indicatorCssPrefix: string;
  readonly forkScope: WorkspaceForkScope;
}

const DEFAULT_WORKSPACE_POLICY: Omit<WorkspaceAreaPolicy, "id" | "ariaLabel"> = {
  projectsHeading: "项目",
  createProjectLabel: "创建项目",
  emptyProjectsCopy: "还没有项目，点右上角 + 创建项目。",
  defaultSectionHeading: "未分类",
  defaultSectionEmptyCopy: "暂无会话",
  defaultSectionEmptyWithFoldersCopy: "暂无未分类内容",
  createPageTitle: "创建项目",
  createPageNameLabel: "项目名称",
  createPageNamePlaceholder: "输入项目名称",
  createPageHint: "项目用于归类和管理相关内容；未归类的条目会保留在默认分组中。",
  createPageSubmitLabel: "创建项目",
  createPageSubmittingLabel: "创建中…",
  createPageCancelLabel: "返回",
  slidingListBaseClass: "minerva-session-sliding-list",
  slidingItemSelector: '.minerva-session-item[data-selected="true"]',
  indicatorCssPrefix: "--session-indicator",
  forkScope: "same-folder",
};

/**
 * Shared base definition for chat-style Minerva workspace areas (main page,
 * grading workbench, and future workspaces). Centralizes visual layout tokens,
 * sidebar structure copy, creation page defaults, and fork scoping policy so
 * new areas inherit consistent behavior without duplicating constraints.
 */
export class ChatWorkspaceDefinition {
  readonly policy: WorkspaceAreaPolicy;

  constructor(overrides: Partial<WorkspaceAreaPolicy> & Pick<WorkspaceAreaPolicy, "id" | "ariaLabel">) {
    this.policy = Object.freeze({
      ...DEFAULT_WORKSPACE_POLICY,
      ...overrides,
    });
  }

  get id(): string {
    return this.policy.id;
  }

  get indicatorYVar(): string {
    return `${this.policy.indicatorCssPrefix}-y`;
  }

  get indicatorHVar(): string {
    return `${this.policy.indicatorCssPrefix}-h`;
  }

  emptyDefaultCopy(hasFolders: boolean): string {
    return hasFolders
      ? this.policy.defaultSectionEmptyWithFoldersCopy
      : this.policy.defaultSectionEmptyCopy;
  }
}

export function defineChatWorkspace(
  overrides: Partial<WorkspaceAreaPolicy> & Pick<WorkspaceAreaPolicy, "id" | "ariaLabel">,
): ChatWorkspaceDefinition {
  return new ChatWorkspaceDefinition(overrides);
}

export const AGENT_WORKSPACE = defineChatWorkspace({
  id: "agent",
  ariaLabel: "项目与最近会话",
  emptyProjectsCopy: "还没有项目。选择工作文件夹开始。",
  defaultSectionHeading: "最近",
  defaultSectionEmptyCopy: "暂无会话",
  defaultSectionEmptyWithFoldersCopy: "暂无会话",
  createPageTitle: "创建文件夹",
  createPageNamePlaceholder: "默认使用文件夹名称",
  createPageHint: "工作文件夹位于运行 Minerva 的电脑上；创建项目不会移动或复制其中的文件。",
  slidingListBaseClass: "minerva-session-sliding-list",
  slidingItemSelector: '.minerva-session-item[data-selected="true"]',
  indicatorCssPrefix: "--session-indicator",
  forkScope: "inherit-project",
});

export const GRADING_WORKSPACE = defineChatWorkspace({
  id: "grading",
  ariaLabel: "批改工作台项目与作业",
  emptyProjectsCopy: "还没有项目，点右上角 + 创建项目分类作业。",
  defaultSectionHeading: "未分类",
  defaultSectionEmptyCopy: "暂无处理记录",
  defaultSectionEmptyWithFoldersCopy: "暂无未分类作业",
  createPageTitle: "创建项目",
  createPageNamePlaceholder: "例如：高一上 · 第一章 函数、期中复习专项",
  createPageHint: "项目保存在学习数据库中，用来分类和管理相关作业；未放入项目的作业会留在「未分类」里，随时可以移动。",
  slidingListBaseClass: "minerva-workbench-sliding-list",
  slidingItemSelector: '.minerva-workbench-item[data-selected="true"]',
  indicatorCssPrefix: "--workbench-indicator",
  forkScope: "same-folder",
});
