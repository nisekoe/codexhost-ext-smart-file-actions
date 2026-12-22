import {
  CATEGORY_DEFINITIONS,
  DEFAULT_SETTINGS,
  buildFileContextMenuItems,
  decideAction,
  formatExpandedLink,
  getBasename,
  isExplicitDirectoryPath,
  isLightboxRenderableImagePath,
  normalizeDisplayPath,
  normalizeSettings,
  parseFileHref,
  toFileHref,
} from '../shared/rules.mjs';

const EXTENSION_ID = 'smart-file-actions';
const OPEN_IMAGE_LIGHTBOX_EVENT = 'dsh:open-image-lightbox';
const UI_CHROME_CONTROL_SELECTOR = [
  '[role="listbox"]',
  '[role="option"]',
  '[role="menu"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="combobox"]',
  '[role="tablist"]',
  '[role="tab"]',
  '[role="menubar"]',
  'select',
  'option',
].join(',');

const TITLE_FILE_LINK_SELECTOR = [
  'button[data-ref-chip="file"][title]',
  'button[class*="fileMention"][title]',
  'button[class*="fileLink"][title]',
  'span[role="button"][class*="fileLink"][title]',
  'span[role="button"][class*="fileMention"][title]',
  'span[role="button"][aria-haspopup="menu"][title]',
  'code button[title]',
].join(',');

const PATH_LINK_SELECTOR = [
  '[data-file-path]',
  '[data-copy-path]',
  'a[href^="file:"]',
  'a[href^="FILE:"]',
  TITLE_FILE_LINK_SELECTOR,
  'span[role="button"][class*="fileLink"]',
  'span[role="button"][class*="fileMention"]',
].join(',');

function isUiChromeControl(el) {
  if (!el || el.nodeType !== 1) return false;
  if (typeof el.closest === 'function') {
    return Boolean(el.closest(UI_CHROME_CONTROL_SELECTOR));
  }
  let cur = el;
  while (cur && cur.nodeType === 1) {
    const role = String(cur.getAttribute?.('role') || '').toLowerCase();
    const tag = String(cur.tagName || '').toUpperCase();
    if (
      tag === 'SELECT' ||
      tag === 'OPTION' ||
      role === 'listbox' ||
      role === 'option' ||
      role === 'menu' ||
      role === 'menuitem' ||
      role === 'menuitemcheckbox' ||
      role === 'menuitemradio' ||
      role === 'combobox' ||
      role === 'tablist' ||
      role === 'tab' ||
      role === 'menubar'
    ) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function isTitleFileLinkElement(el) {
  if (!el || el.nodeType !== 1) return false;
  if (typeof el.matches === 'function') {
    return Boolean(el.matches(TITLE_FILE_LINK_SELECTOR));
  }
  const tag = String(el.tagName || '').toUpperCase();
  const cls = String(el.className || '');
  const role = String(el.getAttribute?.('role') || '').toLowerCase();
  if (tag === 'BUTTON') {
    if (el.getAttribute?.('data-ref-chip') === 'file') return true;
    if (/fileMention|fileLink/u.test(cls)) return true;
    let p = el.parentElement;
    while (p && p.nodeType === 1) {
      if (String(p.tagName || '').toUpperCase() === 'CODE') return true;
      p = p.parentElement;
    }
  }
  if (tag === 'SPAN' && role === 'button') {
    if (/fileMention|fileLink/u.test(cls)) return true;
    if (el.getAttribute?.('aria-haspopup') === 'menu') return true;
  }
  return false;
}

function isZhLocale() {
  const lang = String(document.documentElement.lang || navigator.language || 'zh-CN');
  return /^zh\b/iu.test(lang);
}

function isEditableTarget(node) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  if (!el || typeof el.closest !== 'function') return false;
  return Boolean(el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

function isLikelyLocalPath(value) {
  if (typeof value !== 'string') return false;
  const s = value.trim();
  if (!s || s.length > 1024 || /[\r\n\t\x00-\x1f]/u.test(s)) return false;
  if (/^file:\/\//iu.test(s)) return true;
  if (/^\/?[A-Za-z]:[/\\]/u.test(s)) return true;
  if (s.startsWith('/') && !s.startsWith('//') && s.length > 2) return true;
  if (s.startsWith('~/') || s.startsWith('~\\')) return true;
  return false;
}

function findActiveCwd() {
  const el = document.querySelector('[data-workspace-root], [data-cwd], [data-session-cwd]');
  if (!el) return undefined;
  return (
    el.getAttribute('data-workspace-root') ||
    el.getAttribute('data-cwd') ||
    el.getAttribute('data-session-cwd') ||
    undefined
  );
}

function extractPathFromReactFiber(el) {
  if (!el || typeof el !== 'object') return null;
  let fiberKey = null;
  try {
    for (const key of Object.keys(el)) {
      if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
        fiberKey = key;
        break;
      }
    }
  } catch {
    return null;
  }
  if (!fiberKey) return null;
  let fiber = el[fiberKey];
  for (let depth = 0; fiber && depth < 12; depth += 1) {
    const props = fiber.memoizedProps || fiber.pendingProps;
    if (props && typeof props === 'object') {
      const filePath = typeof props.file?.path === 'string' ? props.file.path.trim() : '';
      if (filePath && (isLikelyLocalPath(filePath) || (!/^[a-z][a-z0-9+.-]*:/iu.test(filePath) && (filePath.includes('/') || filePath.includes('\\') || /\.[a-z0-9]{1,10}$/iu.test(filePath))))) {
        const norm = isLikelyLocalPath(filePath) ? normalizeDisplayPath(filePath) : filePath;
        const rawHref = typeof props.href === 'string' && props.href.trim() ? props.href.trim() : toFileHref(norm);
        const line = typeof props.file?.line === 'number' ? props.file.line : undefined;
        return {
          path: norm,
          rawPath: filePath,
          href: rawHref,
          line,
        };
      }
      if (typeof props.href === 'string') {
        const parsed = parseFileHref(props.href);
        if (parsed) {
          return {
            path: parsed.path,
            rawPath: parsed.path,
            href: parsed.rawHref,
            line: parsed.line,
          };
        }
      }
    }
    fiber = fiber.return;
  }
  return null;
}

export function extractPathFromElement(el) {
  if (!el || el.nodeType !== 1) return null;
  if (isUiChromeControl(el)) return null;
  const direct = el.getAttribute('data-copy-path') || el.getAttribute('data-file-path');
  if (direct && direct.trim()) {
    const lineAttr = el.getAttribute('data-file-line');
    return {
      kind: 'file',
      path: normalizeDisplayPath(direct),
      rawPath: direct.trim(),
      href: toFileHref(direct),
      line: lineAttr ? Number(lineAttr) : undefined,
      label: (el.textContent || '').trim(),
      el,
    };
  }
  if (el.tagName === 'A') {
    const href = el.getAttribute('href') || '';
    const parsed = parseFileHref(href);
    if (parsed) {
      return {
        kind: 'file',
        path: parsed.path,
        rawPath: parsed.path,
        href: parsed.rawHref,
        line: parsed.line,
        label: (el.textContent || '').trim(),
        el,
      };
    }
    if (/^https?:\/\//iu.test(href)) {
      return {
        kind: 'url',
        url: href,
        label: (el.textContent || '').trim(),
        el,
      };
    }
  }
  if (isTitleFileLinkElement(el)) {
    const title = (el.getAttribute('title') || '').trim();
    if (title && isLikelyLocalPath(title)) {
      const norm = normalizeDisplayPath(title);
      return {
        kind: 'file',
        path: norm,
        rawPath: title,
        href: toFileHref(norm),
        label: (el.textContent || '').trim(),
        el,
      };
    }
  }
  // Fallback for hover-preview image links where CodexHost omits title/data-file-path
  // (to avoid colliding with HoverCard): resolve exact file.path from React Fiber or text.
  if (el.getAttribute('role') === 'button' && /fileLink|fileMention/u.test(String(el.className || ''))) {
    const fromFiber = extractPathFromReactFiber(el);
    if (fromFiber) {
      return {
        kind: 'file',
        path: fromFiber.path,
        rawPath: fromFiber.rawPath,
        href: fromFiber.href,
        line: fromFiber.line,
        label: (el.textContent || '').trim(),
        el,
      };
    }
    const text = (el.textContent || '').trim();
    if (isLikelyLocalPath(text)) {
      const norm = normalizeDisplayPath(text);
      return {
        kind: 'file',
        path: norm,
        rawPath: text,
        href: toFileHref(norm),
        label: text,
        el,
      };
    }
  }
  return null;
}

export function tryOpenInHostLightbox(target) {
  if (!target || target.kind !== 'file' || !target.path || !target.el) return false;
  if (!isLightboxRenderableImagePath(target.path)) return false;
  if (typeof CustomEvent !== 'function' || typeof target.el.dispatchEvent !== 'function') {
    return false;
  }
  const ev = new CustomEvent(OPEN_IMAGE_LIGHTBOX_EVENT, {
    bubbles: true,
    cancelable: true,
    detail: {
      path: target.path,
      alt: target.label || getBasename(target.path),
      fileName: getBasename(target.path),
      returnFocusTarget: target.el,
    },
  });
  target.el.dispatchEvent(ev);
  return Boolean(ev.defaultPrevented);
}

export function findInteractiveTarget(startNode, ownRoot) {
  let cur = startNode?.nodeType === 1 ? startNode : startNode?.parentElement;
  if (!cur || isUiChromeControl(cur)) return null;
  const body = typeof document !== 'undefined' ? document.body : null;
  const docEl = typeof document !== 'undefined' ? document.documentElement : null;
  while (cur && cur !== body && cur !== docEl) {
    if (ownRoot && ownRoot.contains(cur)) return null;
    const hit = extractPathFromElement(cur);
    if (hit) return hit;
    cur = cur.parentElement;
  }
  return null;
}

function isRangeTouchingElement(range, el) {
  if (!el || !el.isConnected || !(el.textContent || '').length) return false;
  const rStart = document.createRange();
  rStart.setStart(range.startContainer, range.startOffset);
  rStart.collapse(true);

  const rEnd = document.createRange();
  rEnd.setStart(range.endContainer, range.endOffset);
  rEnd.collapse(true);

  const lStart = document.createRange();
  lStart.selectNodeContents(el);
  lStart.collapse(true);

  const lEnd = document.createRange();
  lEnd.selectNodeContents(el);
  lEnd.collapse(false);

  // Strict open-interval overlap: rStart < lEnd && rEnd > lStart (>= 1 char selected)
  return (
    rStart.compareBoundaryPoints(Range.START_TO_START, lEnd) < 0 &&
    rEnd.compareBoundaryPoints(Range.START_TO_START, lStart) > 0
  );
}

function collectTouchedPathLinks(range, ownRoot) {
  const touched = [];
  const seen = new Set();
  const pushIfValid = (el) => {
    if (!el || seen.has(el) || (ownRoot && ownRoot.contains(el))) return;
    const meta = extractPathFromElement(el);
    if (!meta || meta.kind !== 'file' || !meta.path) return;
    if (isRangeTouchingElement(range, el)) {
      seen.add(el);
      touched.push({ el, meta });
    }
  };

  // 1) Check ancestor chain of start, end, and commonAncestor (handles 1-char inside-link selection)
  for (const node of [range.commonAncestorContainer, range.startContainer, range.endContainer]) {
    let cur = node?.nodeType === 1 ? node : node?.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (cur.matches?.(PATH_LINK_SELECTOR)) pushIfValid(cur);
      cur = cur.parentElement;
    }
  }

  // 2) Check descendants inside commonAncestorContainer
  const root =
    range.commonAncestorContainer?.nodeType === 1
      ? range.commonAncestorContainer
      : range.commonAncestorContainer?.parentElement;
  if (root && typeof root.querySelectorAll === 'function') {
    for (const el of root.querySelectorAll(PATH_LINK_SELECTOR)) {
      pushIfValid(el);
    }
  }

  // Sort in document order and drop nested duplicates
  touched.sort((a, b) => {
    if (a.el === b.el) return 0;
    return a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });
  return touched.filter(
    (item, idx) => !touched.some((other, j) => j !== idx && other.el.contains(item.el)),
  );
}

function buildExpandedClipboardText(selection, mode, ownRoot) {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0 || mode === 'off') {
    return null;
  }
  const range = selection.getRangeAt(0);
  const touched = collectTouchedPathLinks(range, ownRoot);
  if (!touched.length) return null;

  // Snap start/end boundaries to include full link elements whenever >= 1 char of a link is touched
  const snapped = range.cloneRange();
  const first = touched[0].el;
  const last = touched[touched.length - 1].el;

  const rStart = document.createRange();
  rStart.setStart(range.startContainer, range.startOffset);
  rStart.collapse(true);
  const firstStart = document.createRange();
  firstStart.selectNodeContents(first);
  firstStart.collapse(true);
  if (rStart.compareBoundaryPoints(Range.START_TO_START, firstStart) >= 0) {
    snapped.setStartBefore(first);
  }

  const rEnd = document.createRange();
  rEnd.setStart(range.endContainer, range.endOffset);
  rEnd.collapse(true);
  const lastEnd = document.createRange();
  lastEnd.selectNodeContents(last);
  lastEnd.collapse(false);
  if (rEnd.compareBoundaryPoints(Range.START_TO_START, lastEnd) <= 0) {
    snapped.setEndAfter(last);
  }

  const frag = snapped.cloneContents();
  const linkNodes = Array.from(frag.querySelectorAll(PATH_LINK_SELECTOR));
  for (const node of linkNodes) {
    if (!node.isConnected && !frag.contains(node)) continue;
    const meta = extractPathFromElement(node);
    if (!meta || meta.kind !== 'file' || !meta.path) continue;
    const expanded = formatExpandedLink(meta.label, meta.path, mode);
    node.replaceWith(document.createTextNode(expanded));
  }

  // Fallback: if single-link selection produced a bare text fragment without wrapper
  if (!linkNodes.length && touched.length === 1) {
    const only = touched[0].meta;
    return formatExpandedLink(only.label, only.path, mode);
  }

  const probe = document.createElement('div');
  probe.className = 'sfa-copy-probe';
  probe.setAttribute('aria-hidden', 'true');
  probe.append(frag);
  document.body.append(probe);
  try {
    const text = probe.innerText ?? probe.textContent ?? '';
    return text.replace(/\r\n/gu, '\n');
  } finally {
    probe.remove();
  }
}

async function copyPlainText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.className = 'sfa-copy-probe';
  document.body.append(ta);
  ta.select();
  try {
    return document.execCommand('copy');
  } finally {
    ta.remove();
  }
}

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function activate(api) {
  const slot = api.dom.mount(document.body);
  const hostRoot = slot?.container || document.body;
  const zh = isZhLocale();

  let settings = { ...DEFAULT_SETTINGS };
  let toastTimer = null;
  let activeMenuTarget = null;
  const settingsRenderers = new Set();

  const overlayRoot = document.createElement('div');
  overlayRoot.className = 'sfa-overlay-root';
  hostRoot.append(overlayRoot);

  // Cursor-anchored invisible element + native popover context menu (Modern Web Guidance)
  const menuAnchor = document.createElement('span');
  menuAnchor.className = 'sfa-menu-anchor';
  menuAnchor.setAttribute('aria-hidden', 'true');

  const menuEl = document.createElement('div');
  menuEl.id = `sfa-context-menu-${Math.random().toString(36).slice(2, 8)}`;
  menuEl.className = 'sfa-context-menu';
  menuEl.setAttribute('role', 'menu');
  menuEl.setAttribute('aria-label', zh ? '文件操作菜单' : 'File Actions');
  const supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover');
  if (supportsPopover) {
    menuEl.setAttribute('popover', 'auto');
  } else {
    menuEl.hidden = true;
  }

  const toastEl = document.createElement('div');
  toastEl.className = 'sfa-toast';
  toastEl.setAttribute('role', 'status');
  toastEl.setAttribute('aria-live', 'polite');
  toastEl.hidden = true;

  overlayRoot.append(menuAnchor, menuEl, toastEl);

  function showToast(message, tone = 'info') {
    toastEl.textContent = message;
    toastEl.dataset.tone = tone;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2200);
  }

  function closeMenu() {
    activeMenuTarget = null;
    if (supportsPopover) {
      try {
        if (menuEl.matches(':popover-open')) menuEl.hidePopover();
      } catch {
        // Ignore if already closed
      }
    } else {
      menuEl.hidden = true;
    }
  }

  function refreshSettingsViews() {
    for (const fn of settingsRenderers) {
      try {
        fn();
      } catch {
        // Ignore detached view
      }
    }
  }

  async function loadSettings() {
    let loaded = false;
    try {
      const fromStorage = api.storage?.get ? await api.storage.get() : null;
      if (fromStorage && typeof fromStorage === 'object' && Object.keys(fromStorage).length > 0) {
        settings = normalizeSettings(fromStorage);
        loaded = true;
      }
    } catch {
      // Fallback to backend readSettings
    }
    if (!loaded) {
      try {
        const res = await api.backend.invoke('getSettings', {});
        if (res?.ok && res.settings) {
          settings = normalizeSettings(res.settings);
        }
      } catch {
        // Keep defaults
      }
    }
    refreshSettingsViews();
  }

  function formatBackendFailure(res, fallbackPath, fallbackZh, fallbackEn) {
    const name = getBasename(res?.target || fallbackPath || '');
    const suffix = name ? (zh ? `：${name}` : `: ${name}`) : '';
    switch (res?.code) {
      case 'NOT_FOUND':
        return zh ? `文件不存在或已被移除${suffix}` : `File or folder not found${suffix}`;
      case 'PERMISSION_DENIED':
        return zh ? `无权限访问该路径${suffix}` : `Permission denied${suffix}`;
      case 'INVALID_PATH':
        return zh ? '无效的本地路径' : 'Invalid local path';
      case 'NEED_ABSOLUTE':
        return zh ? '需要绝对路径或已知工作目录' : 'Absolute path or workspace directory required';
      case 'NOT_FILE_OR_DIR':
        return zh ? `目标既不是文件也不是文件夹${suffix}` : `Target is not a file or folder${suffix}`;
      case 'INVALID_URL':
        return zh ? '无效的链接地址' : 'Invalid URL';
      case 'UNSUPPORTED_SCHEME':
        return zh ? '不支持的链接协议' : 'Unsupported URL protocol';
      default:
        return res?.error || (zh ? fallbackZh : fallbackEn);
    }
  }

  async function requestDesktopForegroundGrant() {
    try {
      const fn = window.__codexhostWindows?.allowForeground;
      if (typeof fn !== 'function') return false;
      return Boolean(await fn());
    } catch {
      return false;
    }
  }

  async function runFileAction(target, explicitAction) {
    const foregroundGranted = await requestDesktopForegroundGrant();
    const payload = { path: target.path };
    if (explicitAction === 'open' || explicitAction === 'reveal') {
      payload.action = explicitAction;
    }
    if (foregroundGranted) payload.foregroundGranted = true;
    const cwd = findActiveCwd();
    if (cwd) payload.cwd = cwd;
    try {
      const res = await api.backend.invoke('openPath', payload);
      if (res?.ok) {
        const name = getBasename(res.target || target.path);
        if (res.action === 'reveal') {
          showToast(zh ? `已定位：${name}` : `Revealed: ${name}`, 'ok');
        } else {
          showToast(zh ? `已打开：${name}` : `Opened: ${name}`, 'ok');
        }
      } else {
        showToast(formatBackendFailure(res, target.path, '打开失败', 'Failed to open'), 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : zh ? '打开失败' : 'Failed to open', 'error');
    }
  }

  async function runMenuCommand(itemId, target) {
    closeMenu();
    if (!target) return;
    if (target.kind === 'url') {
      if (itemId === 'open-url') {
        try {
          const foregroundGranted = await requestDesktopForegroundGrant();
          const payload = { url: target.url };
          if (foregroundGranted) payload.foregroundGranted = true;
          const res = await api.backend.invoke('openUrl', payload);
          if (res && res.ok === false) {
            showToast(formatBackendFailure(res, target.url, '打开链接失败', 'Failed to open URL'), 'error');
          }
        } catch {
          window.open(target.url, '_blank', 'noopener,noreferrer');
        }
      } else if (itemId === 'copy-link') {
        await copyPlainText(target.url);
        showToast(zh ? '已复制链接' : 'Link copied', 'ok');
      }
      return;
    }

    if (itemId === 'open' || itemId === 'reveal') {
      await runFileAction(target, itemId);
    } else if (itemId === 'copy-path') {
      await copyPlainText(target.path);
      showToast(zh ? '已复制路径' : 'Path copied', 'ok');
    } else if (itemId === 'copy-file') {
      const payload = { path: target.path };
      const cwd = findActiveCwd();
      if (cwd) payload.cwd = cwd;
      try {
        const res = await api.backend.invoke('copyFile', payload);
        if (res?.ok) {
          showToast(
            zh ? `已复制文件：${getBasename(res.target || target.path)}` : `File copied: ${getBasename(res.target || target.path)}`,
            'ok',
          );
        } else {
          showToast(formatBackendFailure(res, target.path, '复制文件失败', 'Failed to copy file'), 'error');
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : zh ? '复制文件失败' : 'Failed to copy file', 'error');
      }
    }
  }

  function openContextMenuAt(x, y, target) {
    activeMenuTarget = target;
    menuEl.replaceChildren();

    const items =
      target.kind === 'url'
        ? [
            { id: 'open-url', label: zh ? '在默认浏览器打开' : 'Open in Default Browser' },
            { id: 'copy-link', label: zh ? '复制链接' : 'Copy Link' },
          ]
        : buildFileContextMenuItems(target.path, isExplicitDirectoryPath(target.path), settings, zh ? 'zh' : 'en');

    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sfa-menu-item';
      btn.setAttribute('role', 'menuitem');
      btn.dataset.sfaCmd = item.id;
      btn.textContent = item.label;
      btn.addEventListener('click', () => void runMenuCommand(item.id, target));
      menuEl.append(btn);
    }

    const useAnchor = supportsPopover && CSS.supports('anchor-name: --a');
    if (useAnchor) {
      menuAnchor.style.left = `${Math.round(x)}px`;
      menuAnchor.style.top = `${Math.round(y)}px`;
      menuEl.style.removeProperty('left');
      menuEl.style.removeProperty('top');
      try {
        menuEl.showPopover({ source: menuAnchor });
      } catch {
        menuEl.showPopover();
      }
    } else {
      if (supportsPopover) {
        try {
          menuEl.showPopover();
        } catch {
          // Ignore
        }
      } else {
        menuEl.hidden = false;
      }
      const rect = menuEl.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const left = Math.max(8, Math.min(x, vw - rect.width - 8));
      const top = Math.max(8, Math.min(y, vh - rect.height - 8));
      menuEl.style.left = `${Math.round(left)}px`;
      menuEl.style.top = `${Math.round(top)}px`;
    }

    const firstBtn = menuEl.querySelector('button');
    firstBtn?.focus({ preventScroll: true });
  }

  menuEl.addEventListener('keydown', (event) => {
    const buttons = Array.from(menuEl.querySelectorAll('button'));
    if (!buttons.length) return;
    const idx = buttons.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      buttons[(idx + 1 + buttons.length) % buttons.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      buttons[(idx - 1 + buttons.length) % buttons.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      buttons[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      buttons[buttons.length - 1]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
    }
  });

  function handleOutsidePointer(event) {
    if (!supportsPopover && !menuEl.hidden && !menuEl.contains(event.target)) {
      closeMenu();
    }
  }

  function handleClick(event) {
    if (event.button !== 0 || event.defaultPrevented) return;
    const sel = window.getSelection?.();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

    const target = findInteractiveTarget(event.target, overlayRoot);
    if (!target) return;

    if (target.kind === 'url') {
      if (settings.webLinksAction !== 'browser') return;
      // Only intercept chat links, not app navigation chrome
      const insideChat = Boolean(target.el.closest?.('[data-selection-answer], main, article, [class*="markdown"], [class*="Markdown"]'));
      if (!insideChat) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      closeMenu();
      void (async () => {
        try {
          const foregroundGranted = await requestDesktopForegroundGrant();
          const payload = { url: target.url };
          if (foregroundGranted) payload.foregroundGranted = true;
          const res = await api.backend.invoke('openUrl', payload);
          if (res && res.ok === false) {
            showToast(formatBackendFailure(res, target.url, '打开链接失败', 'Failed to open URL'), 'error');
          }
        } catch {
          window.open(target.url, '_blank', 'noopener,noreferrer');
        }
      })();
      return;
    }

    const isDir = isExplicitDirectoryPath(target.path);
    const decision = decideAction(target.path, isDir, settings);
    if (decision.action === 'sidebar') {
      // User explicitly chose native sidebar for this category: let Host handle it.
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    closeMenu();
    const overrideReveal = event.ctrlKey || event.metaKey;
    if (!overrideReveal && decision.action === 'lightbox') {
      if (tryOpenInHostLightbox(target)) return;
      void runFileAction(target, 'open');
      return;
    }
    void runFileAction(target, overrideReveal ? 'reveal' : undefined);
  }

  function handleContextMenu(event) {
    const target = findInteractiveTarget(event.target, overlayRoot);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    openContextMenuAt(event.clientX, event.clientY, target);
  }

  function handleCopy(event) {
    if (settings.copyExpandMode === 'off') return;
    if (isEditableTarget(event.target)) return;
    const sel = window.getSelection?.();
    const expanded = buildExpandedClipboardText(sel, settings.copyExpandMode, overlayRoot);
    if (expanded === null) return;
    if (event.clipboardData) {
      event.preventDefault();
      event.stopPropagation();
      event.clipboardData.setData('text/plain', expanded);
      showToast(zh ? '已自动解析路径并复制' : 'Copied with resolved paths', 'ok');
    }
  }

  document.addEventListener('click', handleClick, true);
  document.addEventListener('contextmenu', handleContextMenu, true);
  document.addEventListener('copy', handleCopy, true);
  document.addEventListener('pointerdown', handleOutsidePointer, true);

  const stopStorageWatch = api.storage?.onChange?.((next) => {
    settings = normalizeSettings(next);
    refreshSettingsViews();
  });

  // Dedicated Settings Page ("设置 → 文件打开与复制")
  const stopSettingsPage = api.settings?.registerPage?.({
    id: EXTENSION_ID,
    title: { 'zh-CN': '文件打开与复制', en: 'File Open & Copy' },
    render(container) {
      const root = document.createElement('div');
      root.className = 'sfa-settings-page';
      container.append(root);

      const draw = () => {
        const rowsHtml = CATEGORY_DEFINITIONS.map((cat) => {
          const cur = settings[cat.key] || cat.defaultAction;
          const exts = cat.extensions.length
            ? cat.extensions.slice(0, 8).join(' ') + (cat.extensions.length > 8 ? ' …' : '')
            : cat.id === 'folders'
              ? zh ? '目录路径' : 'Directories'
              : zh ? '未在上方列出的后缀' : 'Unlisted extensions';
          const openLabel =
            cat.id === 'folders'
              ? zh ? '资源管理器直接打开' : 'Open in File Manager'
              : cat.id === 'executables' || cat.id === 'batch'
                ? zh ? '直接启动' : 'Launch Directly'
                : cat.id === 'html'
                  ? zh ? '默认浏览器打开' : 'Open in Browser'
                  : zh ? '系统默认应用打开' : 'Open with Default App';
          const revealLabel =
            cat.id === 'folders'
              ? zh ? '在上一级目录定位' : 'Reveal in Parent'
              : zh ? '定位到所在文件夹' : 'Reveal in Folder';
          const opts = [
            ...(cat.allowLightbox
              ? [
                  `<option value="lightbox" ${cur === 'lightbox' ? 'selected' : ''}>${esc(
                    zh
                      ? '内置看图与标注（不支持时用默认应用）'
                      : 'Built-in Lightbox & Annotator (fallback: Default App)',
                  )}</option>`,
                ]
              : []),
            `<option value="open" ${cur === 'open' ? 'selected' : ''}>${esc(openLabel)}</option>`,
            `<option value="reveal" ${cur === 'reveal' ? 'selected' : ''}>${esc(revealLabel)}</option>`,
            ...(cat.allowSidebar
              ? [`<option value="sidebar" ${cur === 'sidebar' ? 'selected' : ''}>${esc(zh ? '原版侧栏预览' : 'Native Sidebar')}</option>`]
              : []),
          ].join('');
          return `
            <div class="sfa-rule-row">
              <div class="sfa-rule-meta">
                <label class="sfa-rule-title" for="sfa-${esc(cat.key)}">${esc(zh ? cat.label.zh : cat.label.en)}</label>
                <span class="sfa-rule-exts">${esc(exts)}</span>
              </div>
              <select class="sfa-select" id="sfa-${esc(cat.key)}" name="${esc(cat.key)}">${opts}</select>
            </div>
          `;
        }).join('');

        root.innerHTML = `
          <form class="sfa-form" data-sfa-form>
            <header class="sfa-header">
              <div>
                <h2>${esc(zh ? '智能文件直开与路径复制' : 'Smart File Actions & Path Copy')}</h2>
                <p class="sfa-subtitle">${esc(
                  zh
                    ? '按文件类别自由选择点击行为；文件右键精简 3 项互补操作（打开/定位、复制路径、复制文件），网页右键只留打开与复制链接。'
                    : 'Choose per-category click actions. File right-click shows 3 clean complementary actions (Open/Reveal, Copy Path, Copy File); web links show Open & Copy Link.',
                )}</p>
              </div>
              <div class="sfa-header-actions">
                <button type="button" class="sfa-btn" data-sfa-reset>${esc(zh ? '恢复默认' : 'Reset Defaults')}</button>
                <button type="submit" class="sfa-btn sfa-btn-primary">${esc(zh ? '保存配置' : 'Save')}</button>
              </div>
            </header>

            <fieldset class="sfa-card">
              <legend>${esc(zh ? '按文件类型配置点击动作' : 'Click Action by File Type')}</legend>
              <div class="sfa-rule-list">${rowsHtml}</div>
            </fieldset>

            <fieldset class="sfa-card">
              <legend>${esc(zh ? '网址、复制解析与自定义后缀' : 'Web Links, Copy Expansion & Overrides')}</legend>
              <div class="sfa-rule-row">
                <div class="sfa-rule-meta">
                  <label class="sfa-rule-title" for="sfa-webLinksAction">${esc(zh ? '普通网址 (http/https)' : 'Web URLs (http/https)')}</label>
                  <span class="sfa-rule-exts">${esc(zh ? '跳过侧栏浏览器，直接拉起默认浏览器' : 'Open directly in OS default browser')}</span>
                </div>
                <select class="sfa-select" id="sfa-webLinksAction" name="webLinksAction">
                  <option value="browser" ${settings.webLinksAction === 'browser' ? 'selected' : ''}>${esc(zh ? '系统默认浏览器打开' : 'Default Browser')}</option>
                  <option value="sidebar" ${settings.webLinksAction === 'sidebar' ? 'selected' : ''}>${esc(zh ? '跟随客户端默认' : 'Follow Host Default')}</option>
                </select>
              </div>

              <div class="sfa-rule-row">
                <div class="sfa-rule-meta">
                  <label class="sfa-rule-title" for="sfa-copyExpandMode">${esc(zh ? '划选复制自动解析路径超链接' : 'Auto-expand path links on Copy')}</label>
                  <span class="sfa-rule-exts">${esc(zh ? '只要选中文字沾到超链接里 1 个字，复制即自动带出完整本地路径' : 'Selecting even 1 char of a path link expands its full path')}</span>
                </div>
                <select class="sfa-select" id="sfa-copyExpandMode" name="copyExpandMode">
                  <option value="smart" ${settings.copyExpandMode === 'smart' ? 'selected' : ''}>${esc(zh ? '智能展开（文件名直替路径，中文描述括上路径）' : 'Smart (filename -> path, label -> label (path))')}</option>
                  <option value="path-only" ${settings.copyExpandMode === 'path-only' ? 'selected' : ''}>${esc(zh ? '一律替换为纯路径' : 'Always replace with full path')}</option>
                  <option value="off" ${settings.copyExpandMode === 'off' ? 'selected' : ''}>${esc(zh ? '关闭' : 'Off')}</option>
                </select>
              </div>

              <div class="sfa-field-col">
                <label class="sfa-rule-title" for="sfa-customRules">${esc(zh ? '按后缀自定义覆盖（优先级最高，可选）' : 'Custom Extension Overrides (optional)')}</label>
                <span class="sfa-rule-exts">${esc(zh ? '格式：.ext=open|reveal|sidebar|lightbox，用逗号或换行分隔。例：.log=open, .md=reveal, .png=open' : 'Format: .ext=open|reveal|sidebar|lightbox, separated by commas or newlines.')}</span>
                <textarea class="sfa-textarea" id="sfa-customRules" name="customRules" rows="3" placeholder=".log=open, .md=reveal">${esc(settings.customRules)}</textarea>
              </div>
            </fieldset>
          </form>
        `;

        const form = root.querySelector('[data-sfa-form]');
        form?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const fd = new FormData(form);
          const next = {};
          for (const [k, v] of fd.entries()) next[k] = String(v);
          try {
            const normalized = normalizeSettings(next);
            if (api.storage?.set) {
              const saved = await api.storage.set(normalized);
              settings = normalizeSettings(saved);
            } else {
              const res = await api.backend.invoke('saveSettings', { settings: normalized });
              if (res?.ok && res.settings) settings = normalizeSettings(res.settings);
            }
            refreshSettingsViews();
            showToast(zh ? '配置已保存并即时生效' : 'Settings saved', 'ok');
          } catch (err) {
            showToast(err instanceof Error ? err.message : zh ? '保存失败' : 'Save failed', 'error');
          }
        });

        root.querySelector('[data-sfa-reset]')?.addEventListener('click', async () => {
          try {
            const defaults = normalizeSettings({});
            if (api.storage?.set) {
              const saved = await api.storage.set(defaults);
              settings = normalizeSettings(saved);
            } else {
              const res = await api.backend.invoke('resetSettings', {});
              if (res?.ok && res.settings) settings = normalizeSettings(res.settings);
            }
            refreshSettingsViews();
            showToast(zh ? '已恢复默认规则' : 'Reset to defaults', 'ok');
          } catch (err) {
            showToast(err instanceof Error ? err.message : zh ? '重置失败' : 'Reset failed', 'error');
          }
        });
      };

      settingsRenderers.add(draw);
      draw();
      return () => {
        settingsRenderers.delete(draw);
        root.remove();
      };
    },
  });

  void loadSettings();

  return () => {
    clearTimeout(toastTimer);
    document.removeEventListener('click', handleClick, true);
    document.removeEventListener('contextmenu', handleContextMenu, true);
    document.removeEventListener('copy', handleCopy, true);
    document.removeEventListener('pointerdown', handleOutsidePointer, true);
    stopStorageWatch?.();
    stopSettingsPage?.();
    overlayRoot.remove();
  };
}
