export interface DroppedAssignmentFile {
  file: File;
  relativePath: string;
}

export interface DroppedAssignmentBundle {
  files: DroppedAssignmentFile[];
  rootFolderName: string | null;
  skippedCount: number;
}

const SYSTEM_SKIP_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

function cleanRelativePath(raw: string): string {
  return raw
    .replaceAll("\\", "/")
    .split("/")
    .filter((part) => Boolean(part) && part !== "." && part !== "..")
    .join("/");
}

export function shouldSkipDroppedPath(relativePath: string): boolean {
  const parts = cleanRelativePath(relativePath).split("/").filter(Boolean);
  if (parts.length === 0) return true;
  if (parts.some((part) => part === "__MACOSX" || part.startsWith("._"))) return true;
  const filename = parts[parts.length - 1];
  if (filename.startsWith("~$")) return true;
  return SYSTEM_SKIP_NAMES.has(filename.toLowerCase());
}

/**
 * Normalize dropped or directory-picked files:
 * - Drops OS metadata junk (.DS_Store, Thumbs.db, desktop.ini, __MACOSX, Office lock files).
 * - When a single top-level folder is dropped/picked (e.g. "高一函数周测/题目.pdf"),
 *   unwraps that outer folder name so root spec files and student subfolders match
 *   the same layout as an unpacked zip archive.
 */
export function normalizeDroppedAssignmentFiles(
  entries: readonly DroppedAssignmentFile[],
  explicitRootFolderName: string | null = null,
): DroppedAssignmentBundle {
  let skippedCount = 0;
  const cleaned: DroppedAssignmentFile[] = [];

  for (const entry of entries) {
    const relativePath = cleanRelativePath(entry.relativePath || entry.file.name);
    if (shouldSkipDroppedPath(relativePath)) {
      skippedCount += 1;
      continue;
    }
    cleaned.push({ file: entry.file, relativePath });
  }

  let rootFolderName = explicitRootFolderName?.trim() || null;
  if (!rootFolderName && cleaned.length > 0) {
    const firstSegments = cleaned.map((item) => item.relativePath.split("/"));
    if (firstSegments.every((parts) => parts.length >= 2)) {
      const candidate = firstSegments[0][0];
      if (candidate && firstSegments.every((parts) => parts[0] === candidate)) {
        rootFolderName = candidate;
      }
    }
  }

  const files = rootFolderName
    ? cleaned.map((item) => {
        const prefix = `${rootFolderName}/`;
        return item.relativePath.startsWith(prefix)
          ? { file: item.file, relativePath: item.relativePath.slice(prefix.length) }
          : item;
      })
    : cleaned;

  return { files, rootFolderName, skippedCount };
}

export function bundleFromInputFiles(
  fileList: FileList | readonly File[] | null,
): DroppedAssignmentBundle {
  if (!fileList || fileList.length === 0) {
    return { files: [], rootFolderName: null, skippedCount: 0 };
  }
  const entries: DroppedAssignmentFile[] = Array.from(fileList).map((file) => {
    const withRelative = file as File & { webkitRelativePath?: string };
    const relativePath = withRelative.webkitRelativePath?.trim() || file.name;
    return { file, relativePath };
  });
  return normalizeDroppedAssignmentFiles(entries);
}

interface WebkitFileSystemEntry {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  readonly fullPath: string;
}

interface WebkitFileSystemFileEntry extends WebkitFileSystemEntry {
  readonly isFile: true;
  file(
    successCallback: (file: File) => void,
    errorCallback?: (error: DOMException) => void,
  ): void;
}

interface WebkitFileSystemDirectoryReader {
  readEntries(
    successCallback: (entries: WebkitFileSystemEntry[]) => void,
    errorCallback?: (error: DOMException) => void,
  ): void;
}

interface WebkitFileSystemDirectoryEntry extends WebkitFileSystemEntry {
  readonly isDirectory: true;
  createReader(): WebkitFileSystemDirectoryReader;
}

type DataTransferItemWithEntry = DataTransferItem & {
  webkitGetAsEntry?: () => WebkitFileSystemEntry | null;
};

function readFileEntry(entry: WebkitFileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

async function readAllDirectoryEntries(
  directory: WebkitFileSystemDirectoryEntry,
): Promise<WebkitFileSystemEntry[]> {
  const reader = directory.createReader();
  const collected: WebkitFileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<WebkitFileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    collected.push(...batch);
  }
  return collected;
}

async function walkEntry(
  entry: WebkitFileSystemEntry,
  prefix: string,
  output: DroppedAssignmentFile[],
): Promise<void> {
  const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await readFileEntry(entry as WebkitFileSystemFileEntry);
    output.push({ file, relativePath });
    return;
  }
  if (entry.isDirectory) {
    if (entry.name === "__MACOSX") return;
    const children = await readAllDirectoryEntries(entry as WebkitFileSystemDirectoryEntry);
    for (const child of children) {
      await walkEntry(child, relativePath, output);
    }
  }
}

export async function extractDroppedAssignmentFiles(
  dataTransfer: DataTransfer,
): Promise<DroppedAssignmentBundle> {
  // Capture FileSystemEntry handles synchronously before awaiting anything,
  // because Chromium clears DataTransferItemList once the drop turn yields.
  const entries: WebkitFileSystemEntry[] = [];
  const items = Array.from(dataTransfer.items ?? []);
  for (const item of items) {
    if (item.kind !== "file") continue;
    const entry = (item as DataTransferItemWithEntry).webkitGetAsEntry?.();
    if (entry) entries.push(entry);
  }

  if (entries.length === 0) {
    return bundleFromInputFiles(dataTransfer.files);
  }

  const singleRootFolder = entries.length === 1 && entries[0].isDirectory ? entries[0].name : null;
  const collected: DroppedAssignmentFile[] = [];
  for (const entry of entries) {
    await walkEntry(entry, "", collected);
  }
  return normalizeDroppedAssignmentFiles(collected, singleRootFolder);
}
