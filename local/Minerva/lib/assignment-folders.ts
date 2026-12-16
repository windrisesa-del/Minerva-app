import type {
  AssignmentFolder,
  AssignmentStatus,
  AssignmentSummary,
} from "./student-assignment-types";

export interface AssignmentFolderGroup {
  folder: AssignmentFolder;
  assignments: AssignmentSummary[];
}

export interface GroupedAssignmentsResult {
  hasFolders: boolean;
  isFiltering: boolean;
  filteredAssignments: AssignmentSummary[];
  folderGroups: AssignmentFolderGroup[];
  uncategorized: AssignmentSummary[];
}

export function groupAssignmentsByFolder(
  assignments: readonly AssignmentSummary[],
  folders: readonly AssignmentFolder[],
  options: {
    query: string;
    status: "current" | AssignmentStatus;
  },
): GroupedAssignmentsResult {
  const normalized = options.query.trim().toLocaleLowerCase("zh-CN");
  const isFiltering = Boolean(normalized) || options.status !== "current";
  const folderMap = new Map(folders.map((folder) => [folder.id, folder]));

  const filteredAssignments = assignments.filter((item) => {
    const statusMatches = options.status === "current"
      ? item.status !== "archived"
      : item.status === options.status;
    if (!statusMatches) return false;
    if (!normalized) return true;
    const folderName = item.folder_id
      ? (folderMap.get(item.folder_id)?.name ?? item.folder_name ?? "")
      : "";
    return (
      item.title.toLocaleLowerCase("zh-CN").includes(normalized)
      || item.class_name.toLocaleLowerCase("zh-CN").includes(normalized)
      || folderName.toLocaleLowerCase("zh-CN").includes(normalized)
    );
  });

  const byFolder = new Map<string, AssignmentSummary[]>();
  const uncategorized: AssignmentSummary[] = [];

  for (const item of filteredAssignments) {
    if (item.folder_id && folderMap.has(item.folder_id)) {
      const bucket = byFolder.get(item.folder_id) ?? [];
      bucket.push(item);
      byFolder.set(item.folder_id, bucket);
    } else {
      uncategorized.push(item);
    }
  }

  const folderGroups: AssignmentFolderGroup[] = [];
  for (const folder of folders) {
    const items = byFolder.get(folder.id) ?? [];
    if (!isFiltering) {
      folderGroups.push({ folder, assignments: items });
      continue;
    }
    const nameMatched = Boolean(normalized)
      && options.status === "current"
      && folder.name.toLocaleLowerCase("zh-CN").includes(normalized);
    if (items.length > 0 || nameMatched) {
      folderGroups.push({ folder, assignments: items });
    }
  }

  return {
    hasFolders: folders.length > 0,
    isFiltering,
    filteredAssignments,
    folderGroups,
    uncategorized,
  };
}

export interface WorkbenchFolderGroup<T extends { folderId?: string | null }> {
  folder: AssignmentFolder;
  workbenches: T[];
}

export interface GroupedWorkbenchesResult<T extends { folderId?: string | null }> {
  hasFolders: boolean;
  folderGroups: WorkbenchFolderGroup<T>[];
  uncategorized: T[];
}

export function groupWorkbenchesByFolder<T extends { folderId?: string | null }>(
  workbenches: readonly T[],
  folders: readonly AssignmentFolder[],
): GroupedWorkbenchesResult<T> {
  const folderMap = new Map(folders.map((folder) => [folder.id, folder]));
  const byFolder = new Map<string, T[]>();
  const uncategorized: T[] = [];

  for (const workbench of workbenches) {
    if (workbench.folderId && folderMap.has(workbench.folderId)) {
      const bucket = byFolder.get(workbench.folderId) ?? [];
      bucket.push(workbench);
      byFolder.set(workbench.folderId, bucket);
    } else {
      uncategorized.push(workbench);
    }
  }

  return {
    hasFolders: folders.length > 0,
    folderGroups: folders.map((folder) => ({
      folder,
      workbenches: byFolder.get(folder.id) ?? [],
    })),
    uncategorized,
  };
}
