import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { validProjectFolder } from "./minerva-project-store";

const exec = promisify(execFile);

// Windows Common Item Dialog. Keep COM methods in native vtable order.
// https://learn.microsoft.com/windows/win32/shell/common-file-dialog
export const WINDOWS_FOLDER_DIALOG_SOURCE = String.raw`
using System;
using System.Runtime.InteropServices;
public static class MinervaFolderDialog {
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr owner);
    void SetFileTypes(uint count, IntPtr filters);
    void SetFileTypeIndex(uint index);
    void GetFileTypeIndex(out uint index);
    void Advise(IntPtr events, out uint cookie);
    void Unadvise(uint cookie);
    void SetOptions(uint options);
    void GetOptions(out uint options);
    void SetDefaultFolder(IShellItem folder);
    void SetFolder(IShellItem folder);
    void GetFolder(out IShellItem folder);
    void GetCurrentSelection(out IShellItem item);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
    void GetFileName(out IntPtr name);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void GetResult(out IShellItem item);
  }
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IntPtr result);
    void GetParent(out IShellItem parent);
    void GetDisplayName(uint kind, out IntPtr name);
    void GetAttributes(uint mask, out uint attributes);
    void Compare(IShellItem other, uint hint, out int order);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();

  public static string Pick(string initialPath) { return Run(initialPath, true); }
  // Exercise COM creation, vtable, options and path marshalling without opening UI.
  public static string Validate(string initialPath) { return Run(initialPath, false); }
  static string Run(string initialPath, bool show) {
    if (!Environment.UserInteractive) throw new InvalidOperationException("Windows desktop is unavailable");
    object instance = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("dc1c5a9c-e88a-4dde-a5a1-60f82a20aef7")));
    IFileDialog dialog = (IFileDialog)instance;
    IShellItem folder = null, result = null;
    IntPtr name = IntPtr.Zero;
    try {
      uint options;
      dialog.GetOptions(out options);
      // FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR | FOS_PATHMUSTEXIST
      dialog.SetOptions(options | 0x20u | 0x40u | 0x8u | 0x800u);
      dialog.SetTitle("Minerva · 选择项目工作文件夹");
      dialog.SetOkButtonLabel("选择文件夹");
      Guid iid = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
      SHCreateItemFromParsingName(initialPath, IntPtr.Zero, ref iid, out folder);
      dialog.SetFolder(folder);
      if (show) {
        int hr = dialog.Show(GetForegroundWindow());
        if (hr == unchecked((int)0x800704c7)) return null;
        Marshal.ThrowExceptionForHR(hr);
        dialog.GetResult(out result);
      } else {
        dialog.GetFolder(out result);
      }
      result.GetDisplayName(0x80058000u, out name); // SIGDN_FILESYSPATH
      return Marshal.PtrToStringUni(name);
    } finally {
      if (name != IntPtr.Zero) Marshal.FreeCoTaskMem(name);
      if (result != null) Marshal.ReleaseComObject(result);
      if (folder != null) Marshal.ReleaseComObject(folder);
      Marshal.ReleaseComObject(instance);
    }
  }
}`;

export const WINDOWS_FOLDER_DIALOG_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -TypeDefinition @'
${WINDOWS_FOLDER_DIALOG_SOURCE}
'@
$selected = [MinervaFolderDialog]::Pick($env:MINERVA_PICK_INITIAL_PATH)
if ($null -eq $selected) { @{ cancelled = $true } | ConvertTo-Json -Compress }
else { @{ path = $selected } | ConvertTo-Json -Compress }
`;

type FolderDialogResult = { cancelled: true } | { path: string };
type DialogRunner = (initialPath: string, signal?: AbortSignal) => Promise<string>;
const nativeGlobal = globalThis as typeof globalThis & { __minervaFolderDialogBusy?: boolean };

export class FolderDialogError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "FolderDialogError";
  }
}

async function runWindowsDialog(initialPath: string, signal?: AbortSignal): Promise<string> {
  const shell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const { stdout } = await exec(shell, ["-NoLogo", "-NoProfile", "-STA", "-EncodedCommand", Buffer.from(WINDOWS_FOLDER_DIALOG_SCRIPT, "utf16le").toString("base64")], {
    windowsHide: true,
    encoding: "utf8",
    env: { ...process.env, MINERVA_PICK_INITIAL_PATH: initialPath },
    signal,
    timeout: 5 * 60_000,
    maxBuffer: 64 * 1024,
  });
  return stdout;
}

export async function pickNativeFolder(initialPath = "", signal?: AbortSignal, runner: DialogRunner = runWindowsDialog): Promise<FolderDialogResult> {
  if (nativeGlobal.__minervaFolderDialogBusy) throw new FolderDialogError("文件夹选择窗口已打开，请先完成或取消当前选择。", 409);
  nativeGlobal.__minervaFolderDialogBusy = true;
  try {
    let start = homedir();
    if (initialPath.trim()) {
      try { start = (await validProjectFolder(initialPath)).folderPath; }
      catch { /* Invalid/removed initial folders start at the user's home. */ }
    }
    signal?.throwIfAborted();
    const output: unknown = JSON.parse((await runner(start, signal)).replace(/^\uFEFF/, "").trim());
    if (!output || typeof output !== "object") throw new Error("Invalid dialog response");
    const result = output as { path?: unknown; cancelled?: unknown };
    if (result.cancelled === true) return { cancelled: true };
    if (typeof result.path !== "string" || !result.path.trim()) throw new Error("Missing selected path");
    return { path: (await validProjectFolder(result.path)).folderPath };
  } catch (cause) {
    if (signal?.aborted) throw cause;
    throw new FolderDialogError("无法完成 Windows 文件夹选择，请重试或手动粘贴完整路径。", 503);
  } finally {
    nativeGlobal.__minervaFolderDialogBusy = false;
  }
}

export function isLocalFolderDialogRequest(request: Request): boolean {
  const isLoopback = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);
  try {
    const internalUrl = new URL(request.url);
    // Next.js may normalize Request.url to localhost even when the browser uses
    // 127.0.0.1. Host is the browser-facing authority, as in request-security.ts.
    const authority = request.headers.get("host") || internalUrl.host;
    if (/[\s/@\\]/.test(authority)) return false;
    const target = new URL(`${internalUrl.protocol}//${authority}`);
    if (!isLoopback(target.hostname) || target.search || target.hash) return false;
    // A LAN/remote page must not open a chooser on the server's desktop.
    const forwardedHost = request.headers.get("x-forwarded-host");
    if (forwardedHost && forwardedHost !== authority) return false;
    const origin = request.headers.get("origin");
    if (origin && new URL(origin).origin !== target.origin) return false;
    const site = request.headers.get("sec-fetch-site");
    return site !== "cross-site" && site !== "same-site";
  } catch { return false; }
}
