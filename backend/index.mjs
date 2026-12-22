import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_SETTINGS,
  decideAction,
  getLowerExtension,
  normalizeDisplayPath,
  normalizeSettings,
  toFileHref,
} from '../shared/rules.mjs';

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;
const ALLOWED_URL_SCHEMES = new Set(['http:', 'https:', 'mailto:']);
const DIRECT_EXEC_EXTS = new Set(['.exe', '.cmd', '.bat', '.com']);

const SFA_WIN32_CS = [
  'using System;',
  'using System.Collections.Generic;',
  'using System.Runtime.InteropServices;',
  'using System.Text;',
  'public static class SfaWin32 {',
  '  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);',
  '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);',
  '  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);',
  '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
  '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
  '  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);',
  '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);',
  '  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);',
  '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);',
  '  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);',
  '  [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int dwProcessId);',
  '  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr hWnd);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);',
  '  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);',
  '  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr ShellExecute(IntPtr hwnd, string lpOperation, string lpFile, string lpParameters, string lpDirectory, int nShowCmd);',
  '  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SHParseDisplayName(string pszName, IntPtr pbc, out IntPtr ppidl, uint sfgaoIn, out uint psfgaoOut);',
  '  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SHOpenFolderAndSelectItems(IntPtr pidlFolder, uint cidl, IntPtr apidl, uint dwFlags);',
  '  [DllImport("ole32.dll")] public static extern void CoTaskMemFree(IntPtr pv);',
  '  public static int RevealItem(string path) {',
  '    IntPtr pidl = IntPtr.Zero;',
  '    uint sfgao = 0;',
  '    int hr = SHParseDisplayName(path, IntPtr.Zero, out pidl, 0, out sfgao);',
  '    if (hr != 0 || pidl == IntPtr.Zero) return hr != 0 ? hr : -1;',
  '    try {',
  '      return SHOpenFolderAndSelectItems(pidl, 0, IntPtr.Zero, 0);',
  '    } finally {',
  '      CoTaskMemFree(pidl);',
  '    }',
  '  }',
  '  public static bool IsVisibleOnCurrentDesktop(IntPtr hWnd) {',
  '    if (hWnd == IntPtr.Zero || !IsWindowVisible(hWnd)) return false;',
  '    int cloaked = 0;',
  '    if (DwmGetWindowAttribute(hWnd, 14, out cloaked, sizeof(int)) == 0 && cloaked != 0) return false;',
  '    return true;',
  '  }',
  '  public static Dictionary<long, string> SnapshotVisible() {',
  '    var map = new Dictionary<long, string>();',
  '    EnumWindows((hWnd, lParam) => {',
  '      if (!IsVisibleOnCurrentDesktop(hWnd)) return true;',
  '      int exStyle = GetWindowLong(hWnd, -20);',
  '      if ((exStyle & 0x00000080) != 0) return true;',
  '      int len = GetWindowTextLength(hWnd);',
  '      if (len <= 0) return true;',
  '      var sb = new StringBuilder(len + 1);',
  '      GetWindowText(hWnd, sb, sb.Capacity);',
  '      string title = sb.ToString();',
  '      if (!string.IsNullOrWhiteSpace(title)) map[hWnd.ToInt64()] = title;',
  '      return true;',
  '    }, IntPtr.Zero);',
  '    return map;',
  '  }',
  '  public static bool Promote(IntPtr target) {',
  '    if (!IsVisibleOnCurrentDesktop(target)) return false;',
  '    AllowSetForegroundWindow(-1);',
  '    if (IsIconic(target)) ShowWindow(target, 9);',
  '    IntPtr fg = GetForegroundWindow();',
  '    if (fg == target) return true;',
  '    uint dummy;',
  '    uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;',
  '    uint targetTid = GetWindowThreadProcessId(target, out dummy);',
  '    bool attached = false;',
  '    try {',
  '      if (fgTid != 0 && targetTid != 0 && fgTid != targetTid) attached = AttachThreadInput(fgTid, targetTid, true);',
  '      BringWindowToTop(target);',
  '      SetForegroundWindow(target);',
  '    } finally {',
  '      if (attached) AttachThreadInput(fgTid, targetTid, false);',
  '    }',
  '    if (GetForegroundWindow() == target) return true;',
  '    SetWindowPos(target, new IntPtr(-1), 0, 0, 0, 0, 0x0003);',
  '    SetWindowPos(target, new IntPtr(-2), 0, 0, 0, 0, 0x0003);',
  '    return SetForegroundWindow(target);',
  '  }',
  '}',
].join('\n');

const SFA_WIN32_DLL_NAME = `SfaWin32-${createHash('sha256').update(SFA_WIN32_CS).digest('hex').slice(0, 12)}.dll`;

class ActionError extends Error {
  constructor(code, message, target = undefined) {
    super(message);
    this.name = 'ActionError';
    this.code = code;
    if (target !== undefined) this.target = target;
  }
}

function toFailureResult(error, fallbackTarget = undefined) {
  if (error instanceof ActionError) {
    return {
      ok: false,
      code: error.code,
      error: error.message,
      ...(error.target !== undefined
        ? { target: error.target }
        : fallbackTarget !== undefined
          ? { target: fallbackTarget }
          : {}),
    };
  }
  const fsCode = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : '';
  if (fsCode === 'ENOENT' || fsCode === 'ENOTDIR') {
    return {
      ok: false,
      code: 'NOT_FOUND',
      error: '文件或文件夹不存在（可能已被移动或删除）',
      ...(fallbackTarget !== undefined ? { target: fallbackTarget } : {}),
    };
  }
  if (fsCode === 'EACCES' || fsCode === 'EPERM') {
    return {
      ok: false,
      code: 'PERMISSION_DENIED',
      error: '没有权限访问该路径',
      ...(fallbackTarget !== undefined ? { target: fallbackTarget } : {}),
    };
  }
  return {
    ok: false,
    code: 'ACTION_FAILED',
    error: error instanceof Error && error.message ? error.message : '操作失败',
    ...(fallbackTarget !== undefined ? { target: fallbackTarget } : {}),
  };
}

function stripWinExtendedPrefix(filePath) {
  if (typeof filePath !== 'string') return '';
  if (filePath.startsWith('\\\\?\\UNC\\')) return `\\\\${filePath.slice(8)}`;
  if (filePath.startsWith('\\\\?\\')) return filePath.slice(4);
  return filePath;
}

function execFileAsync(command, args, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { shell: false, timeout: timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) reject(error);
        else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      },
    );
  });
}

function spawnDetached(command, args, { windowsHide = false, detached = true } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let child;
    try {
      child = spawn(command, args, {
        shell: false,
        detached,
        stdio: 'ignore',
        windowsHide,
      });
    } catch (error) {
      reject(error);
      return;
    }
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      try {
        child.unref();
      } catch {
        // Ignore unref failures on constrained handles.
      }
      resolve();
    });
  });
}

function psSingleQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function encodePowerShell(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function cmdExe() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  return path.win32.join(root, 'System32', 'cmd.exe');
}

function explorerExe() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  return path.win32.join(root, 'explorer.exe');
}

function powershellExe() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  return path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

async function resolveTargetPath(rawPath, cwd) {
  if (typeof rawPath !== 'string' || !rawPath.trim() || CONTROL_CHAR_RE.test(rawPath)) {
    throw new ActionError('INVALID_PATH', '无效的本地路径');
  }
  let candidate = normalizeDisplayPath(rawPath, process.platform === 'win32');
  if (candidate.startsWith('~/') || candidate.startsWith('~\\')) {
    candidate = path.join(os.homedir(), candidate.slice(2));
  }
  if (!path.isAbsolute(candidate)) {
    if (typeof cwd === 'string' && cwd.trim() && path.isAbsolute(cwd.trim())) {
      candidate = path.resolve(cwd.trim(), candidate);
    } else {
      throw new ActionError('NEED_ABSOLUTE', '需要绝对路径或已知工作目录', candidate);
    }
  }
  let info;
  try {
    info = await stat(candidate);
  } catch (error) {
    const code = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : '';
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new ActionError('NOT_FOUND', '文件或文件夹不存在（可能已被移动或删除）', candidate);
    }
    if (code === 'EACCES' || code === 'EPERM') {
      throw new ActionError('PERMISSION_DENIED', '没有权限访问该路径', candidate);
    }
    throw new ActionError(
      'STAT_FAILED',
      error instanceof Error && error.message ? error.message : '无法读取路径信息',
      candidate,
    );
  }
  if (!info.isFile() && !info.isDirectory()) {
    throw new ActionError('NOT_FILE_OR_DIR', '目标既不是文件也不是文件夹', candidate);
  }
  const resolvedRaw = await realpath(candidate).catch(() => candidate);
  const resolved = process.platform === 'win32' ? stripWinExtendedPrefix(resolvedRaw) : resolvedRaw;
  return { target: resolved, isDir: info.isDirectory() };
}

/**
 * Build a self-contained Windows native Shell launcher + foreground handoff script.
 *
 * Why this exists:
 * 1. All Windows launches delegate directly to the user's running desktop shell (`Explorer.EXE`):
 *    - `reveal`: `SHOpenFolderAndSelectItems` (`shell32.dll`)
 *    - `folder`: `Shell.Application.Open` (`IShellDispatch`)
 *    - `shell` (files, URLs, `.exe`, `.cmd`/`.bat`): `Shell.Application.ShellExecute` (`IShellDispatch2`)
 *    This keeps every launched app cleanly outside the Host's Windows Job Object without
 *    WMI `Win32_Process.Create`, Session 0 detours, or `/factory` Explorer ghost windows.
 * 2. The tiny `SfaWin32` P/Invoke helper is compiled once into a versioned DLL cache
 *    (`Add-Type -Path`) so subsequent clicks skip `csc.exe` completely.
 * 3. When the focused desktop shell already called `AllowSetForegroundWindow(ASFW_ANY)`
 *    (`foregroundGranted = true`), Windows natively brings the opened/activated app to
 *    the foreground and this script exits immediately with zero promotion hacks. Only if
 *    a stubborn single-instance app (or stock host without `allowForeground`) fails to
 *    take foreground does the `AttachThreadInput + SetForegroundWindow` fallback run.
 */
function buildWin32HelperLoadBlock(helperDllPath) {
  const csBlock = [
    '$sfaCs = @"',
    SFA_WIN32_CS,
    '"@',
  ];
  if (!helperDllPath) {
    return [...csBlock, 'Add-Type -TypeDefinition $sfaCs'];
  }
  return [
    `$dllPath = ${psSingleQuote(helperDllPath)}`,
    'if (Test-Path -LiteralPath $dllPath) {',
    '  try { Add-Type -Path $dllPath } catch {}',
    '}',
    "if (-not ('SfaWin32' -as [type])) {",
    ...csBlock,
    '  $tmpDll = "$dllPath.$PID.tmp.dll"',
    '  try {',
    '    Add-Type -TypeDefinition $sfaCs -OutputAssembly $tmpDll -ErrorAction Stop',
    '    Move-Item -LiteralPath $tmpDll -Destination $dllPath -Force -ErrorAction SilentlyContinue',
    '    if (Test-Path -LiteralPath $dllPath) { Add-Type -Path $dllPath }',
    '    elseif (Test-Path -LiteralPath $tmpDll) { Add-Type -Path $tmpDll }',
    '  } catch {',
    '    Remove-Item -LiteralPath $tmpDll -Force -ErrorAction SilentlyContinue',
    '  }',
    "  if (-not ('SfaWin32' -as [type])) {",
    '    Add-Type -TypeDefinition $sfaCs',
    '  }',
    '}',
  ];
}

export function buildWindowsWarmHelperScript(helperDllPath) {
  return [
    '$ErrorActionPreference = "SilentlyContinue"',
    ...buildWin32HelperLoadBlock(helperDllPath),
  ].join('\n');
}

export function buildWindowsLaunchScript({
  mode,
  target,
  execFile = '',
  execArgs = '',
  workDir = '',
  expectedFolder = '',
  hints = [],
  foregroundGranted = false,
  helperDllPath = '',
}) {
  const safeHints = hints
    .map((h) => String(h || '').trim())
    .filter((h) => h.length >= 2);
  const hintsArrayExpr = safeHints.length
    ? `@(${safeHints.map((h) => psSingleQuote(h)).join(', ')})`
    : '@()';

  const expectedFolderExpr = expectedFolder ? psSingleQuote(expectedFolder) : "''";
  const promoteMinMs = foregroundGranted ? 450 : 0;

  let launchBlock;
  if (mode === 'reveal') {
    launchBlock = [
      `$revealHr = [SfaWin32]::RevealItem(${psSingleQuote(target)})`,
      'if ($revealHr -ne 0) {',
      `  [void][SfaWin32]::ShellExecute([IntPtr]::Zero, "open", ${psSingleQuote(explorerExe())}, ('/select,"' + ${psSingleQuote(target)} + '"'), $null, 1)`,
      '}',
    ];
  } else if (mode === 'folder') {
    launchBlock = [
      '$folderOpened = $false',
      'try {',
      '  $shellApp = New-Object -ComObject Shell.Application',
      `  $shellApp.Open(${psSingleQuote(target)})`,
      '  $folderOpened = $true',
      '} catch {}',
      'if (-not $folderOpened) {',
      `  [void][SfaWin32]::ShellExecute([IntPtr]::Zero, "explore", ${psSingleQuote(target)}, $null, $null, 1)`,
      '}',
    ];
  } else {
    const fileToRun = execFile || target;
    const argsToPass = execArgs || '';
    const dirToUse = workDir || '';
    launchBlock = [
      '$launched = $false',
      'try {',
      '  $shellApp = New-Object -ComObject Shell.Application',
      `  $shellApp.ShellExecute(${psSingleQuote(fileToRun)}, ${psSingleQuote(argsToPass)}, ${psSingleQuote(dirToUse)}, 'open', 1)`,
      '  $launched = $true',
      '} catch {}',
      'if (-not $launched) {',
      `  [void][SfaWin32]::ShellExecute([IntPtr]::Zero, "open", ${psSingleQuote(fileToRun)}, ${argsToPass ? psSingleQuote(argsToPass) : '$null'}, ${dirToUse ? psSingleQuote(dirToUse) : '$null'}, 1)`,
      '}',
    ];
  }

  return [
    '$ErrorActionPreference = "SilentlyContinue"',
    ...buildWin32HelperLoadBlock(helperDllPath),
    '$fgBefore = [SfaWin32]::GetForegroundWindow()',
    '$fgBeforeVal = $fgBefore.ToInt64()',
    '$before = [SfaWin32]::SnapshotVisible()',
    `$hints = ${hintsArrayExpr}`,
    `$expectedFolder = (${expectedFolderExpr}).TrimEnd('\\')`,
    `$promoteMinMs = ${promoteMinMs}`,
    ...launchBlock,
    '$sw = [System.Diagnostics.Stopwatch]::StartNew()',
    'while ($sw.ElapsedMilliseconds -lt 2500) {',
    '  Start-Sleep -Milliseconds 45',
    '  $curFg = [SfaWin32]::GetForegroundWindow()',
    '  if ($curFg -ne [IntPtr]::Zero -and $curFg.ToInt64() -ne $fgBeforeVal) { break }',
    '  if ($sw.ElapsedMilliseconds -lt $promoteMinMs) { continue }',
    '  $now = [SfaWin32]::SnapshotVisible()',
    '  $cand = [IntPtr]::Zero',
    '  foreach ($kv in $now.GetEnumerator()) {',
    '    if ($kv.Key -eq $fgBeforeVal) { continue }',
    '    if (-not $before.ContainsKey($kv.Key)) { $cand = [IntPtr]$kv.Key; break }',
    '  }',
    '  if ($cand -eq [IntPtr]::Zero -and $expectedFolder -and $sw.ElapsedMilliseconds -ge 160) {',
    '    try {',
    '      $sh = New-Object -ComObject Shell.Application',
    '      foreach ($w in $sh.Windows()) {',
    '        $u = [string]$w.LocationURL',
    '        if (-not $u) { continue }',
    '        try {',
    '          $loc = ([System.Uri]$u).LocalPath.TrimEnd("\\")',
    '          if ($loc.Equals($expectedFolder, [System.StringComparison]::OrdinalIgnoreCase)) {',
    '            $h = [IntPtr]([int64]$w.HWND)',
    '            if ($h -ne [IntPtr]::Zero -and $h.ToInt64() -ne $fgBeforeVal -and [SfaWin32]::IsVisibleOnCurrentDesktop($h)) {',
    '              $cand = $h; break',
    '            }',
    '          }',
    '        } catch {}',
    '      }',
    '    } catch {}',
    '  }',
    '  if ($cand -eq [IntPtr]::Zero -and $sw.ElapsedMilliseconds -ge 300) {',
    '    foreach ($kv in $now.GetEnumerator()) {',
    '      if ($kv.Key -eq $fgBeforeVal) { continue }',
    '      if ($before.ContainsKey($kv.Key) -and $before[$kv.Key] -ne $kv.Value) { $cand = [IntPtr]$kv.Key; break }',
    '    }',
    '  }',
    '  if ($cand -eq [IntPtr]::Zero -and $sw.ElapsedMilliseconds -ge 650 -and $hints.Count -gt 0) {',
    '    foreach ($kv in $now.GetEnumerator()) {',
    '      if ($kv.Key -eq $fgBeforeVal) { continue }',
    '      foreach ($h in $hints) {',
    '        if ($kv.Value.IndexOf($h, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {',
    '          $cand = [IntPtr]$kv.Key; break',
    '        }',
    '      }',
    '      if ($cand -ne [IntPtr]::Zero) { break }',
    '    }',
    '  }',
    '  if ($cand -ne [IntPtr]::Zero) {',
    '    Start-Sleep -Milliseconds 60',
    '    $curFg2 = [SfaWin32]::GetForegroundWindow()',
    '    if ($curFg2 -ne [IntPtr]::Zero -and $curFg2.ToInt64() -ne $fgBeforeVal) { break }',
    '    if ([SfaWin32]::IsVisibleOnCurrentDesktop($cand)) {',
    '      [void][SfaWin32]::Promote($cand)',
    '      break',
    '    }',
    '  }',
    '}',
  ].join('\n');
}

async function launchWindowsAndFocus(options) {
  const script = buildWindowsLaunchScript(options);
  // IMPORTANT: On Windows, `detached: true` + `windowsHide: true` causes PowerShell 5.1
  // to exit immediately with code 0 without executing any code. Using `detached: false`
  // keeps PowerShell hidden and reliable, while SHOpenFolderAndSelectItems /
  // Shell.Application.Open / Shell.Application.ShellExecute delegate directly to
  // Explorer.EXE outside the Host's Job Object.
  await spawnDetached(
    powershellExe(),
    ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encodePowerShell(script)],
    { windowsHide: true, detached: false },
  );
}

async function openTargetNative(
  target,
  isDir,
  action,
  { foregroundGranted = false, helperDllPath = '' } = {},
) {
  if (process.platform === 'win32') {
    const base = path.win32.basename(target);
    const parentDir = path.win32.dirname(target);
    const parentName = path.win32.basename(parentDir);
    const ext = getLowerExtension(target);
    const stem = ext && base.toLowerCase().endsWith(ext) ? base.slice(0, -ext.length) : base;

    if (action === 'reveal') {
      await launchWindowsAndFocus({
        mode: 'reveal',
        target,
        expectedFolder: parentDir,
        hints: [parentName],
        foregroundGranted,
        helperDllPath,
      });
      return;
    }
    if (isDir) {
      await launchWindowsAndFocus({
        mode: 'folder',
        target,
        expectedFolder: target,
        hints: [base],
        foregroundGranted,
        helperDllPath,
      });
      return;
    }
    if (DIRECT_EXEC_EXTS.has(ext)) {
      const isBatch = ext === '.cmd' || ext === '.bat';
      await launchWindowsAndFocus({
        mode: 'shell',
        target,
        execFile: isBatch ? cmdExe() : target,
        execArgs: isBatch ? `/d /c ""${target}""` : '',
        workDir: parentDir,
        hints: [base, stem],
        foregroundGranted,
        helperDllPath,
      });
      return;
    }
    await launchWindowsAndFocus({
      mode: 'shell',
      target,
      execFile: target,
      hints: [base, stem],
      foregroundGranted,
      helperDllPath,
    });
    return;
  }

  if (process.platform === 'darwin') {
    await spawnDetached('/usr/bin/open', action === 'reveal' ? ['-R', target] : [target]);
    return;
  }

  const openPath = action === 'reveal' && !isDir ? path.dirname(target) : target;
  await spawnDetached('xdg-open', [openPath]);
}

async function copyFileNative(target) {
  if (process.platform === 'win32') {
    const script = [
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$sc = New-Object System.Collections.Specialized.StringCollection',
      `[void]$sc.Add(${psSingleQuote(target)})`,
      '[System.Windows.Forms.Clipboard]::SetFileDropList($sc)',
    ].join('\n');
    await execFileAsync(
      powershellExe(),
      ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encodePowerShell(script)],
      8000,
    );
    return;
  }

  if (process.platform === 'darwin') {
    const escaped = target.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    await execFileAsync(
      '/usr/bin/osascript',
      ['-e', `set the clipboard to (POSIX file "${escaped}")`],
      6000,
    );
    return;
  }

  const uri = `${toFileHref(target)}\n`;
  await execFileAsync(
    'sh',
    [
      '-c',
      'command -v wl-copy >/dev/null && printf %s "$1" | wl-copy -t text/uri-list || printf %s "$1" | xclip -selection clipboard -t text/uri-list',
      '_',
      uri,
    ],
    6000,
  );
}

async function openUrlNative(rawUrl, { foregroundGranted = false, helperDllPath = '' } = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.length > 4096 || CONTROL_CHAR_RE.test(rawUrl)) {
    throw new ActionError('INVALID_URL', '无效的链接地址');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ActionError('INVALID_URL', '无效的链接地址');
  }
  if (!ALLOWED_URL_SCHEMES.has(parsed.protocol)) {
    throw new ActionError('UNSUPPORTED_SCHEME', `不支持的链接协议: ${parsed.protocol}`);
  }
  const href = parsed.href.replaceAll('"', '%22');
  if (process.platform === 'win32') {
    await launchWindowsAndFocus({
      mode: 'shell',
      target: href,
      execFile: href,
      hints: [],
      foregroundGranted,
      helperDllPath,
    });
  } else if (process.platform === 'darwin') {
    await spawnDetached('/usr/bin/open', [href]);
  } else {
    await spawnDetached('xdg-open', [href]);
  }
  return { ok: true, url: href };
}

export async function activate(ctx) {
  const helperCacheDir =
    process.platform === 'win32'
      ? typeof ctx?.dataDir === 'string' && ctx.dataDir.trim()
        ? ctx.dataDir.trim()
        : os.tmpdir()
      : '';
  const helperDllPath = helperCacheDir ? path.win32.join(helperCacheDir, SFA_WIN32_DLL_NAME) : '';

  // Pre-compile the small Win32 helper DLL once asynchronously on startup so even the
  // very first click skips csc.exe compilation latency.
  if (process.platform === 'win32' && helperDllPath && ctx?.dataDir && !existsSync(helperDllPath)) {
    const warmScript = buildWindowsWarmHelperScript(helperDllPath);
    void spawnDetached(
      powershellExe(),
      ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encodePowerShell(warmScript)],
      { windowsHide: true, detached: false },
    ).catch(() => {});
  }

  const readCurrentSettings = async () => {
    try {
      const saved = await ctx.readSettings();
      return normalizeSettings(saved);
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  };

  ctx.handle('health', async () => ({
    ok: true,
    platform: process.platform,
    settings: await readCurrentSettings(),
  }));

  ctx.handle('getSettings', async () => ({
    ok: true,
    settings: await readCurrentSettings(),
  }));

  ctx.handle('saveSettings', async (params) => {
    const normalized = normalizeSettings(params?.settings ?? params);
    await ctx.writeSettings(normalized);
    return { ok: true, settings: normalized };
  });

  ctx.handle('resetSettings', async () => {
    const defaults = { ...DEFAULT_SETTINGS };
    await ctx.writeSettings(defaults);
    return { ok: true, settings: defaults };
  });

  ctx.handle('inspectPath', async (params) => {
    try {
      const { target, isDir } = await resolveTargetPath(params?.path, params?.cwd);
      const settings = await readCurrentSettings();
      const decision = decideAction(target, isDir, settings);
      return { ok: true, target, isDir, ...decision };
    } catch (error) {
      return toFailureResult(error, typeof params?.path === 'string' ? params.path : undefined);
    }
  });

  ctx.handle('openPath', async (params) => {
    try {
      const { target, isDir } = await resolveTargetPath(params?.path, params?.cwd);
      const settings = await readCurrentSettings();
      const explicit = params?.action === 'open' || params?.action === 'reveal' ? params.action : null;
      const decision = decideAction(target, isDir, settings);
      const effectiveAction =
        explicit || (decision.action === 'sidebar' || decision.action === 'lightbox' ? 'open' : decision.action);
      await openTargetNative(target, isDir, effectiveAction, {
        foregroundGranted: params?.foregroundGranted === true,
        helperDllPath,
      });
      return {
        ok: true,
        target,
        isDir,
        action: effectiveAction,
        category: decision.category,
      };
    } catch (error) {
      return toFailureResult(error, typeof params?.path === 'string' ? params.path : undefined);
    }
  });

  ctx.handle('openUrl', async (params) => {
    try {
      return await openUrlNative(params?.url, {
        foregroundGranted: params?.foregroundGranted === true,
        helperDllPath,
      });
    } catch (error) {
      return toFailureResult(error);
    }
  });

  ctx.handle('copyFile', async (params) => {
    try {
      const { target, isDir } = await resolveTargetPath(params?.path, params?.cwd);
      await copyFileNative(target);
      return { ok: true, target, isDir };
    } catch (error) {
      return toFailureResult(error, typeof params?.path === 'string' ? params.path : undefined);
    }
  });
}
