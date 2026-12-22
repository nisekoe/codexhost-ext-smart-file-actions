/**
 * Pure, zero-dependency file routing, path normalization, and copy-expansion logic
 * shared by both web frontend and Node.js backend of `smart-file-actions`.
 */

export const CATEGORY_DEFINITIONS = Object.freeze([
  {
    id: 'images',
    key: 'cat_images',
    label: { zh: '图片', en: 'Images' },
    defaultAction: 'lightbox',
    allowLightbox: true,
    allowSidebar: true,
    extensions: [
      '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.ico',
      '.avif', '.heic', '.heif', '.tif', '.tiff', '.jfif',
    ],
  },
  {
    id: 'audio',
    key: 'cat_audio',
    label: { zh: '音频', en: 'Audio' },
    defaultAction: 'open',
    allowSidebar: true,
    extensions: [
      '.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.opus', '.wma', '.mid', '.midi',
    ],
  },
  {
    id: 'video',
    key: 'cat_video',
    label: { zh: '视频', en: 'Video' },
    defaultAction: 'open',
    allowSidebar: true,
    extensions: [
      '.mp4', '.mov', '.mkv', '.avi', '.webm', '.flv', '.wmv', '.m4v', '.mpg', '.mpeg', '.3gp',
    ],
  },
  {
    id: 'documents',
    key: 'cat_documents',
    label: { zh: '文本与办公文档', en: 'Text & Documents' },
    defaultAction: 'open',
    allowSidebar: true,
    extensions: [
      '.txt', '.md', '.markdown', '.mdx', '.pdf', '.doc', '.docx', '.xls', '.xlsx',
      '.ppt', '.pptx', '.csv', '.tsv', '.rtf', '.epub', '.wps', '.et', '.dps',
      '.odt', '.ods', '.odp', '.pages', '.numbers', '.key', '.xmind', '.chm',
    ],
  },
  {
    id: 'html',
    key: 'cat_html',
    label: { zh: '本地网页', en: 'Local HTML' },
    defaultAction: 'open',
    allowSidebar: true,
    extensions: ['.html', '.htm', '.mhtml'],
  },
  {
    id: 'executables',
    key: 'cat_executables',
    label: { zh: '可执行程序与快捷方式', en: 'Executables & Shortcuts' },
    defaultAction: 'open',
    allowSidebar: false,
    extensions: ['.exe', '.lnk', '.url', '.com', '.scr', '.app'],
  },
  {
    id: 'batch',
    key: 'cat_batch',
    label: { zh: '批处理与命令行', en: 'Batch & Command Scripts' },
    defaultAction: 'open',
    allowSidebar: true,
    extensions: ['.cmd', '.bat'],
  },
  {
    id: 'packages',
    key: 'cat_packages',
    label: { zh: '安卓与软件安装包', en: 'Installers & Packages' },
    defaultAction: 'reveal',
    allowSidebar: false,
    extensions: [
      '.apk', '.apks', '.aab', '.xapk', '.ipa', '.msi', '.msix', '.appx',
      '.deb', '.rpm', '.dmg', '.pkg', '.appimage',
    ],
  },
  {
    id: 'scripts',
    key: 'cat_scripts',
    label: { zh: 'Python 及其他脚本', en: 'Python & Other Scripts' },
    defaultAction: 'reveal',
    allowSidebar: true,
    extensions: [
      '.py', '.pyw', '.pyi', '.ps1', '.psm1', '.psd1', '.vbs', '.vbe', '.wsf',
      '.sh', '.bash', '.zsh', '.fish', '.ksh', '.csh', '.command', '.rb', '.pl', '.lua',
    ],
  },
  {
    id: 'code',
    key: 'cat_code',
    label: { zh: '代码 / 配置 / 日志', en: 'Code, Config & Logs' },
    defaultAction: 'reveal',
    allowSidebar: true,
    extensions: [
      '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts',
      '.rs', '.go', '.cs', '.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp',
      '.java', '.kt', '.kts', '.swift', '.php', '.m', '.mm',
      '.css', '.scss', '.sass', '.less', '.vue', '.svelte', '.astro',
      '.sql', '.graphql', '.gql', '.prisma',
      '.json', '.jsonl', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf',
      '.env', '.xml', '.log', '.patch', '.diff', '.lock', '.map', '.plist',
      '.gitignore', '.gitattributes', '.editorconfig', '.npmrc', '.dockerfile',
    ],
  },
  {
    id: 'design3d',
    key: 'cat_design3d',
    label: { zh: '3D 与设计工程', en: '3D & Design Projects' },
    defaultAction: 'reveal',
    allowSidebar: false,
    extensions: [
      '.blend', '.psd', '.ai', '.eps', '.fbx', '.obj', '.glb', '.gltf',
      '.stl', '.3mf', '.step', '.stp', '.sketch', '.fig', '.xd',
    ],
  },
  {
    id: 'archives',
    key: 'cat_archives',
    label: { zh: '压缩包与数据库/二进制', en: 'Archives & Binaries' },
    defaultAction: 'reveal',
    allowSidebar: false,
    extensions: [
      '.zip', '.7z', '.rar', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.iso',
      '.sqlite', '.sqlite3', '.db', '.parquet', '.dll', '.so', '.dylib', '.bin', '.pyc', '.pyo',
    ],
  },
  {
    id: 'folders',
    key: 'cat_folders',
    label: { zh: '文件夹路径', en: 'Folders' },
    defaultAction: 'open',
    allowSidebar: true,
    extensions: [],
  },
  {
    id: 'fallback',
    key: 'cat_fallback',
    label: { zh: '其他未知后缀文件', en: 'Other / Unknown Extensions' },
    defaultAction: 'reveal',
    allowSidebar: true,
    extensions: [],
  },
]);

export const EXTENSIONLESS_CODE_NAMES = new Set([
  'makefile', 'dockerfile', 'containerfile', 'procfile', 'gemfile', 'rakefile',
  'brewfile', 'vagrantfile', 'cmakelists', 'license', 'notice', 'changelog',
]);

const EXT_TO_CATEGORY = new Map();
for (const cat of CATEGORY_DEFINITIONS) {
  for (const ext of cat.extensions) {
    EXT_TO_CATEGORY.set(ext, cat.id);
  }
}

/** Image extensions natively decodable by browser `<img>` inside the built-in lightbox. */
export const LIGHTBOX_RENDERABLE_IMAGE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.ico', '.avif', '.jfif',
]);

export function isLightboxRenderableImagePath(filePath) {
  const ext = getLowerExtension(filePath);
  return Boolean(ext && LIGHTBOX_RENDERABLE_IMAGE_EXTENSIONS.has(ext));
}

export const VALID_ACTIONS = new Set(['open', 'reveal', 'sidebar', 'lightbox']);
export const VALID_WEB_ACTIONS = new Set(['browser', 'sidebar']);
export const VALID_COPY_MODES = new Set(['smart', 'path-only', 'off']);

export const DEFAULT_SETTINGS = Object.freeze({
  ...Object.fromEntries(CATEGORY_DEFINITIONS.map((c) => [c.key, c.defaultAction])),
  webLinksAction: 'browser',
  copyExpandMode: 'smart',
  customRules: '',
});

export function normalizeSettings(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const cat of CATEGORY_DEFINITIONS) {
    const val = input[cat.key];
    const allowed = new Set(['open', 'reveal']);
    if (cat.allowSidebar) allowed.add('sidebar');
    if (cat.allowLightbox) allowed.add('lightbox');
    out[cat.key] = allowed.has(val) ? val : cat.defaultAction;
  }
  out.webLinksAction = VALID_WEB_ACTIONS.has(input.webLinksAction)
    ? input.webLinksAction
    : DEFAULT_SETTINGS.webLinksAction;
  out.copyExpandMode = VALID_COPY_MODES.has(input.copyExpandMode)
    ? input.copyExpandMode
    : DEFAULT_SETTINGS.copyExpandMode;
  out.customRules = typeof input.customRules === 'string' ? input.customRules.slice(0, 4096) : '';
  return out;
}

export function parseCustomRules(rawText) {
  const map = new Map();
  if (typeof rawText !== 'string' || !rawText.trim()) return map;
  for (const part of rawText.split(/[\n,;]+/u)) {
    const trimmed = part.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    let ext = trimmed.slice(0, eq).trim().toLowerCase();
    const act = trimmed.slice(eq + 1).trim().toLowerCase();
    if (!ext || !VALID_ACTIONS.has(act)) continue;
    if (!ext.startsWith('.')) ext = `.${ext}`;
    map.set(ext, act);
  }
  return map;
}

export function getLowerExtension(filePath) {
  if (typeof filePath !== 'string' || !filePath) return '';
  const cleaned = filePath.replace(/[/\\]+$/u, '');
  const slash = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  const base = slash >= 0 ? cleaned.slice(slash + 1) : cleaned;
  if (!base || base === '.' || base === '..') return '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot).toLowerCase();
}

export function getBasename(filePath) {
  if (typeof filePath !== 'string' || !filePath) return '';
  const cleaned = filePath.replace(/[/\\]+$/u, '');
  const slash = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  return slash >= 0 ? cleaned.slice(slash + 1) : cleaned;
}

export function isExplicitDirectoryPath(filePath) {
  if (typeof filePath !== 'string' || !filePath) return false;
  const norm = filePath.replace(/\\/gu, '/');
  if (norm === '.' || norm === '..') return true;
  if (/^[A-Za-z]:\/$/u.test(norm) || norm === '/') return true;
  return norm.endsWith('/') && norm.replace(/\/+$/u, '') !== '';
}

export function isWindowsPathLike(filePath) {
  return typeof filePath === 'string' && /^\/?[A-Za-z]:[/\\]/u.test(filePath);
}

export function normalizeDisplayPath(rawPath, preferWindows = undefined) {
  if (typeof rawPath !== 'string') return '';
  let p = rawPath.trim();
  if (/^file:\/\//iu.test(p)) {
    const parsed = parseFileHref(p);
    if (parsed) p = parsed.path;
  }
  // Strip leading slash before Windows drive letter: /F:/hub/... -> F:/hub/...
  if (/^\/[A-Za-z]:[/\\]/u.test(p)) {
    p = p.slice(1);
  }
  const win = preferWindows ?? isWindowsPathLike(p);
  if (win) {
    p = p.replace(/\//gu, '\\');
    // Capitalize drive letter for neatness
    if (/^[a-z]:\\/u.test(p)) p = p[0].toUpperCase() + p.slice(1);
  }
  return p;
}

export function toFileHref(rawPath) {
  const norm = normalizeDisplayPath(rawPath, false).replace(/\\/gu, '/');
  if (!norm) return '';
  const prefixed = /^[A-Za-z]:\//u.test(norm) ? `/${norm}` : norm.startsWith('/') ? norm : `/${norm}`;
  const encoded = prefixed
    .split('/')
    .map((seg, idx) => (idx === 1 && /^[A-Za-z]:$/u.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/');
  return `file://${encoded}`;
}

export function parseFileHref(href) {
  if (typeof href !== 'string' || !/^file:\/\//iu.test(href.trim())) return null;
  try {
    const u = new URL(href.trim());
    if (u.protocol !== 'file:') return null;
    if (u.hostname && u.hostname.toLowerCase() !== 'localhost') return null;
    let pathname = u.pathname;
    if (/^\/[A-Za-z]:\//u.test(pathname)) pathname = pathname.slice(1);
    let line;
    let endLine;
    if (u.hash) {
      const m = /^#L(\d+)(?:-L?(\d+))?$/iu.exec(u.hash);
      if (m) {
        line = Number(m[1]);
        if (m[2]) endLine = Number(m[2]);
      }
    }
    const decoded = decodeURIComponent(pathname);
    if (!decoded) return null;
    return {
      path: normalizeDisplayPath(decoded),
      rawHref: href.trim(),
      ...(line !== undefined ? { line } : {}),
      ...(endLine !== undefined ? { endLine } : {}),
    };
  } catch {
    return null;
  }
}

export function classifyPathCategory(filePath, isDir = false) {
  if (isDir || isExplicitDirectoryPath(filePath)) return 'folders';
  const ext = getLowerExtension(filePath);
  if (ext && EXT_TO_CATEGORY.has(ext)) {
    return EXT_TO_CATEGORY.get(ext);
  }
  if (!ext) {
    const base = getBasename(filePath).toLowerCase();
    if (EXTENSIONLESS_CODE_NAMES.has(base)) return 'code';
  }
  return 'fallback';
}

export function decideAction(filePath, isDir, rawSettings) {
  const settings = normalizeSettings(rawSettings);
  const custom = parseCustomRules(settings.customRules);
  const dir = Boolean(isDir) || isExplicitDirectoryPath(filePath);
  if (!dir) {
    const ext = getLowerExtension(filePath);
    if (ext && custom.has(ext)) {
      return { action: custom.get(ext), category: classifyPathCategory(filePath, false), source: 'custom' };
    }
  }
  const category = classifyPathCategory(filePath, dir);
  const key = `cat_${category}`;
  const action = settings[key] || (dir ? 'open' : 'reveal');
  return { action, category, source: 'category' };
}

export function isDirectLaunchCategory(category) {
  return category === 'executables' || category === 'batch';
}

/**
 * Format a path hyperlink for plain-text clipboard copy.
 * - `mode === "path-only"`: always returns `fullPath`.
 * - `mode === "smart"` (Scheme A):
 *   - If `labelText` is empty, equals `fullPath`, equals basename (optionally with `:line` / `#L...`),
 *     or is a relative suffix of `fullPath`, returns `fullPath` directly.
 *   - Otherwise (e.g. a descriptive label like "bak 目录"), returns `${label} (${fullPath})`.
 */
export function formatExpandedLink(labelText, rawPath, mode = 'smart') {
  const fullPath = normalizeDisplayPath(rawPath);
  if (!fullPath) return String(labelText ?? '');
  if (mode === 'off') return String(labelText ?? '');
  if (mode === 'path-only') return fullPath;

  const label = String(labelText ?? '').trim();
  if (!label) return fullPath;

  const normFull = fullPath.replace(/\\/gu, '/').replace(/\/+$/u, '').toLowerCase();
  const base = getBasename(fullPath).toLowerCase();
  // Strip optional line/column suffix like `:42`, `:42-50`, `#L10-L20` from label for comparison
  const strippedLabel = label
    .replace(/(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?(?:-\d+(?::\d+)?)?)$/iu, '')
    .replace(/\\/gu, '/')
    .replace(/\/+$/u, '')
    .trim()
    .toLowerCase();

  if (
    !strippedLabel ||
    strippedLabel === normFull ||
    strippedLabel === base ||
    (base && normFull.endsWith(`/${strippedLabel}`))
  ) {
    return fullPath;
  }
  return `${label} (${fullPath})`;
}

/**
 * Build the minimal 3-item right-click menu descriptor for a local file/folder target,
 * complementary to its configured default left-click action.
 * (Web URLs use a separate 2-item menu: Open in Default Browser + Copy Link.)
 */
export function buildFileContextMenuItems(filePath, isDir, rawSettings, locale = 'zh') {
  const zh = /^zh\b/iu.test(String(locale || 'zh'));
  const dir = Boolean(isDir) || isExplicitDirectoryPath(filePath);
  const { action, category } = decideAction(filePath, dir, rawSettings);
  const launch = isDirectLaunchCategory(category);

  if (!dir && action === 'lightbox') {
    return [
      { id: 'open', label: zh ? '在默认应用中打开' : 'Open with Default App' },
      { id: 'reveal', label: zh ? '定位到所在文件夹' : 'Reveal in Folder' },
      { id: 'copy-path', label: zh ? '复制路径' : 'Copy Path' },
      { id: 'copy-file', label: zh ? '复制文件' : 'Copy File' },
    ];
  }

  let primary;
  if (dir) {
    if (action === 'open') {
      primary = {
        id: 'reveal',
        label: zh ? '在上一级目录定位' : 'Reveal in Parent Folder',
      };
    } else {
      primary = {
        id: 'open',
        label: zh ? '打开文件夹' : 'Open Folder',
      };
    }
  } else if (action === 'open') {
    primary = {
      id: 'reveal',
      label: zh ? '定位到所在文件夹' : 'Reveal in Folder',
    };
  } else {
    primary = {
      id: 'open',
      label: launch
        ? zh ? '直接启动' : 'Launch Directly'
        : zh ? '在默认应用中打开' : 'Open with Default App',
    };
  }

  return [
    primary,
    { id: 'copy-path', label: zh ? '复制路径' : 'Copy Path' },
    { id: 'copy-file', label: dir ? (zh ? '复制文件夹' : 'Copy Folder') : (zh ? '复制文件' : 'Copy File') },
  ];
}
