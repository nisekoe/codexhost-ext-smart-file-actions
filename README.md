# Smart File Actions & Path Copy (`smart-file-actions`)

A zero-dependency CodexHost Host Extension v2 plugin that puts **you** in control of every file link, right-click menu, and clipboard copy in chat.

> 按文件类型自由定制点击行为（默认应用直开 / 定位到文件夹 / 侧栏预览），极简右键菜单，并在划选复制包含路径超链接的文字时自动展开完整本地路径。

## Features

1. **Per-Category Click Routing (No Unwanted Sidebar)**:
   - Independently configure **14 file categories** (Images, Audio, Video, Text & Office Docs, Local HTML, Executables, Batch/CMD, Installers/APK, Python & Scripts, Code/Config/Logs, 3D & Design Projects, Archives/Binaries, Folders, Unknown Extensions) plus Web URLs.
   - Each category can choose **Open with Default App / Launch Directly**, **Reveal in Folder**, or **Native Sidebar Preview** — plus per-extension overrides (e.g. `.log=open, .md=reveal`).
2. **Minimal Complementary Context Menu**:
   - Right-click any **file/folder link** for 3 clean actions:
     - Complementary action (**Open in Default App / Launch** when default is Reveal, or **Reveal in Folder** when default is Open)
     - **Copy Path** (full local path)
     - **Copy File** (native OS file clipboard — paste the actual file directly into chat apps, desktop, or Explorer/Finder!)
   - Right-click any **web URL** for 2 clean actions: **Open in Default Browser** and **Copy Link**.
3. **Auto-Expand Path Hyperlinks on Copy (Even 1 Character)**:
   - Selecting text that touches **even a single character** of a path hyperlink automatically resolves and expands the full local path into the copied plain text:
     - Filename labels (`[notes.md](file:///...)`) -> `C:\path\to\notes.md`
     - Descriptive labels (`[Backup Folder](file:///...)`) -> `Backup Folder (C:\path\to\backup)`
     - Configurable to `smart`, `path-only`, or `off`.
4. **Native Windows Shell Integration & Job-Object Isolation**:
   - Uses native Windows Shell APIs (`SHOpenFolderAndSelectItems`, `Shell.Application.Open`, and `Shell.Application.ShellExecute`) with a cached Win32 helper DLL and optional desktop-shell foreground handoff (`window.__codexhostWindows.allowForeground()`), keeping every opened app/folder outside the host's Windows Job Object without flashing/hidden Explorer windows or per-click C# compilation.

## Install

- **From Marketplace**: Search `Smart File Actions & Path Copy` in CodexHost **Settings -> Extensions**.
- **From Release ZIP**: Download `smart-file-actions-v1.2.0.zip` from Releases and install via **Settings -> Extensions -> Install Extension**.
- **From Local Directory**: Clone this repository and install via **Settings -> Extensions -> Install Local Extension**.

## Test

```bash
node --test tests/smart-file-actions.test.mjs
```

## License

MIT