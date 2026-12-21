import { execFile, spawn } from 'node:child_process';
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
const DIRECT_WMI_EXTS = new Set(['.exe', '.cmd', '.bat', '.com']);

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
    throw new Error('无效的本地路径');
  }
  let candidate = normalizeDisplayPath(rawPath, process.platform === 'win32');
  if (candidate.startsWith('~/') || candidate.startsWith('~\\')) {
    candidate = path.join(os.homedir(), candidate.slice(2));
  }
  if (!path.isAbsolute(candidate)) {
    if (typeof cwd === 'string' && cwd.trim() && path.isAbsolute(cwd.trim())) {
      candidate = path.resolve(cwd.trim(), candidate);
    } else {
      throw new Error('需要绝对路径或已知工作目录');
    }
  }
  const info = await stat(candidate);
  if (!info.isFile() && !info.isDirectory()) {
    throw new Error('目标既不是文件也不是文件夹');
  }
  const resolved = await realpath(candidate).catch(() => candidate);
  return { target: resolved, isDir: info.isDirectory() };
}

/**
 * Build a self-contained Windows launcher + foreground promoter script.
 *
 * Why this exists:
 * 1. Passing `windowsHide: true` to `explorer.exe` causes Explorer to create invisible
 *    (`IsWindowVisible == false`) windows on Windows.
 * 2. Because the extension backend runs in a headless background Node process (and the
 *    host may even run elevated / High IL while Explorer & user apps run at Medium IL),
 *    Windows' UIPI & Foreground Lock otherwise trap newly opened or single-instance windows
 *    behind the host window.
 *
 * Launching via `explorer.exe` (with WindowStyle = Normal) or WMI `Win32_Process.Create`
 * (with `ShowWindow = SW_SHOWNORMAL`) keeps all launched apps completely outside the host's
 * Windows Job Object, while the promoter brings the new/updated window on the current
 * virtual desktop (`DWMWA_CLOAKED == 0`) cleanly to the foreground.
 */
function buildWindowsLaunchScript({ mode, target, workDir = '', cmdLine = '', hints = [] }) {
  const safeHints = hints
    .map((h) => String(h || '').trim())
    .filter((h) => h.length >= 2);
  const hintsArrayExpr = safeHints.length
    ? `@(${safeHints.map((h) => psSingleQuote(h)).join(', ')})`
    : '@()';

  const wmiCommandLine =
    mode === 'wmi'
      ? cmdLine
      : mode === 'reveal'
        ? `"${explorerExe()}" /select,"${target}"`
        : `"${explorerExe()}" "${target}"`;

  const wmiWorkDirExpr = mode === 'wmi' && workDir ? psSingleQuote(workDir) : '$null';

  const launchBlock = [
    `$cmdLine = ${psSingleQuote(wmiCommandLine)}`,
    '$launched = $false',
    'try {',
    '  $si = ([wmiclass]"Win32_ProcessStartup").CreateInstance()',
    '  $si.ShowWindow = [uint16]1',
    `  $res = ([wmiclass]"Win32_Process").Create($cmdLine, ${wmiWorkDirExpr}, $si)`,
    '  if ($res.ReturnValue -eq 0) { $launched = $true }',
    '} catch {}',
    'if (-not $launched) {',
    mode === 'reveal'
      ? `  [void][SfaWin32]::ShellExecute([IntPtr]::Zero, "open", ${psSingleQuote(explorerExe())}, ('/select,"' + ${psSingleQuote(target)} + '"'), $null, 1)`
      : `  [void][SfaWin32]::ShellExecute([IntPtr]::Zero, "open", ${psSingleQuote(explorerExe())}, ('"' + ${psSingleQuote(target)} + '"'), $null, 1)`,
    '}',
  ];

  return [
    '$ErrorActionPreference = "SilentlyContinue"',
    'Add-Type -TypeDefinition @"',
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
    '  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);',
    '  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);',
    '  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);',
    '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);',
    '  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);',
    '  [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int dwProcessId);',
    '  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);',
    '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr hWnd);',
    '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);',
    '  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();',
    '  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);',
    '  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr ShellExecute(IntPtr hwnd, string lpOperation, string lpFile, string lpParameters, string lpDirectory, int nShowCmd);',
    '  public static Dictionary<long, string> SnapshotVisible() {',
    '    var map = new Dictionary<long, string>();',
    '    EnumWindows((hWnd, lParam) => {',
    '      if (!IsWindowVisible(hWnd)) return true;',
    '      int exStyle = GetWindowLong(hWnd, -20);',
    '      if ((exStyle & 0x00000080) != 0) return true;',
    '      int cloaked = 0;',
    '      if (DwmGetWindowAttribute(hWnd, 14, out cloaked, sizeof(int)) == 0 && cloaked != 0) return true;',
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
    '    if (target == IntPtr.Zero) return false;',
    '    AllowSetForegroundWindow(-1);',
    '    if (IsIconic(target)) ShowWindow(target, 9);',
    '    SwitchToThisWindow(target, true);',
    '    if (GetForegroundWindow() == target) return true;',
    '    IntPtr fg = GetForegroundWindow();',
    '    uint dummy;',
    '    uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;',
    '    uint targetTid = GetWindowThreadProcessId(target, out dummy);',
    '    bool attached = false;',
    '    try {',
    '      if (fgTid != 0 && targetTid != 0 && fgTid != targetTid) attached = AttachThreadInput(fgTid, targetTid, true);',
    '      BringWindowToTop(target);',
    '      ShowWindow(target, 5);',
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
    '"@',
    '$fgBefore = [SfaWin32]::GetForegroundWindow()',
    '$fgBeforeVal = $fgBefore.ToInt64()',
    '$before = [SfaWin32]::SnapshotVisible()',
    `$hints = ${hintsArrayExpr}`,
    ...launchBlock,
    '$sw = [System.Diagnostics.Stopwatch]::StartNew()',
    'while ($sw.ElapsedMilliseconds -lt 2500) {',
    '  Start-Sleep -Milliseconds 55',
    '  $curFg = [SfaWin32]::GetForegroundWindow()',
    '  if ($curFg -ne [IntPtr]::Zero -and $curFg.ToInt64() -ne $fgBeforeVal) { break }',
    '  $now = [SfaWin32]::SnapshotVisible()',
    '  $cand = [IntPtr]::Zero',
    '  foreach ($kv in $now.GetEnumerator()) {',
    '    if ($kv.Key -eq $fgBeforeVal) { continue }',
    '    if (-not $before.ContainsKey($kv.Key)) { $cand = [IntPtr]$kv.Key; break }',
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
    '    Start-Sleep -Milliseconds 150',
    '    if ([SfaWin32]::IsWindowVisible($cand)) {',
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
  // keeps PowerShell hidden and reliable, while WMI [wmiclass]"Win32_Process" launches
  // explorer.exe / executables with ShowWindow=1 completely outside the Host's Job Object.
  await spawnDetached(
    powershellExe(),
    ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encodePowerShell(script)],
    { windowsHide: true, detached: false },
  );
}

async function openTargetNative(target, isDir, action) {
  if (process.platform === 'win32') {
    const base = path.win32.basename(target);
    const parentName = path.win32.basename(path.win32.dirname(target));
    const ext = getLowerExtension(target);
    const stem = ext && base.toLowerCase().endsWith(ext) ? base.slice(0, -ext.length) : base;

    if (action === 'reveal') {
      await launchWindowsAndFocus({
        mode: 'reveal',
        target,
        hints: [parentName],
      });
      return;
    }
    if (isDir) {
      await launchWindowsAndFocus({
        mode: 'explorer',
        target,
        hints: [base],
      });
      return;
    }
    if (DIRECT_WMI_EXTS.has(ext)) {
      const workDir = path.win32.dirname(target);
      const cmdLine =
        ext === '.cmd' || ext === '.bat'
          ? `"${cmdExe()}" /d /c ""${target}""`
          : `"${target}"`;
      await launchWindowsAndFocus({
        mode: 'wmi',
        target,
        workDir,
        cmdLine,
        hints: [base, stem],
      });
      return;
    }
    await launchWindowsAndFocus({
      mode: 'explorer',
      target,
      hints: [base, stem],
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
  await execFileAsync('sh', ['-c', 'command -v wl-copy >/dev/null && printf %s "$1" | wl-copy -t text/uri-list || printf %s "$1" | xclip -selection clipboard -t text/uri-list', '_', uri], 6000);
}

async function openUrlNative(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.length > 4096 || CONTROL_CHAR_RE.test(rawUrl)) {
    throw new Error('无效的链接地址');
  }
  const parsed = new URL(rawUrl.trim());
  if (!ALLOWED_URL_SCHEMES.has(parsed.protocol)) {
    throw new Error(`不支持的链接协议: ${parsed.protocol}`);
  }
  const href = parsed.href.replaceAll('"', '%22');
  if (process.platform === 'win32') {
    await launchWindowsAndFocus({ mode: 'explorer', target: href, hints: [] });
  } else if (process.platform === 'darwin') {
    await spawnDetached('/usr/bin/open', [href]);
  } else {
    await spawnDetached('xdg-open', [href]);
  }
  return { ok: true, url: href };
}

export async function activate(ctx) {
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
    const { target, isDir } = await resolveTargetPath(params?.path, params?.cwd);
    const settings = await readCurrentSettings();
    const decision = decideAction(target, isDir, settings);
    return { ok: true, target, isDir, ...decision };
  });

  ctx.handle('openPath', async (params) => {
    const { target, isDir } = await resolveTargetPath(params?.path, params?.cwd);
    const settings = await readCurrentSettings();
    const explicit = params?.action === 'open' || params?.action === 'reveal' ? params.action : null;
    const decision = decideAction(target, isDir, settings);
    const effectiveAction = explicit || (decision.action === 'sidebar' ? 'open' : decision.action);
    await openTargetNative(target, isDir, effectiveAction);
    return {
      ok: true,
      target,
      isDir,
      action: effectiveAction,
      category: decision.category,
    };
  });

  ctx.handle('openUrl', async (params) => openUrlNative(params?.url));

  ctx.handle('copyFile', async (params) => {
    const { target, isDir } = await resolveTargetPath(params?.path, params?.cwd);
    await copyFileNative(target);
    return { ok: true, target, isDir };
  });
}
