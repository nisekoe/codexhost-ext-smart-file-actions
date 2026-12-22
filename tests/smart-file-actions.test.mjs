import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  buildFileContextMenuItems,
  decideAction,
  formatExpandedLink,
  normalizeDisplayPath,
  normalizeSettings,
  parseCustomRules,
  parseFileHref,
  toFileHref,
} from '../shared/rules.mjs';
import { activate as activateBackend, buildWindowsLaunchScript } from '../backend/index.mjs';
import { findInteractiveTarget } from '../web/index.mjs';

test('default routing matches user checklist across all categories', () => {
  const s = DEFAULT_SETTINGS;
  // Direct open: media, documents, html, executables, batch (.cmd/.bat), folders
  for (const p of [
    'C:\\workspace\\pic.png',
    'C:\\workspace\\voice.mp3',
    'C:\\workspace\\clip.mp4',
    'C:\\workspace\\notes.md',
    'C:\\workspace\\report.pdf',
    'C:\\workspace\\sheet.xlsx',
    'C:\\workspace\\doc.txt',
    'C:\\workspace\\deep-research.html',
    'C:\\workspace\\app.exe',
    'C:\\workspace\\bin\\start.cmd',
    'C:\\workspace\\run.bat',
    'C:\\Users\\demo\\Desktop\\Tool.lnk',
  ]) {
    assert.equal(decideAction(p, false, s).action, 'open', `expected open for ${p}`);
  }
  assert.equal(decideAction('C:\\workspace\\backup\\', true, s).action, 'open');

  // Reveal in folder: APK/packages, Python/PS1/SH scripts, code/json/logs, 3D/design, archives, unknown
  for (const p of [
    'C:\\workspace\\app.apk',
    'C:\\workspace\\setup.msi',
    'C:\\workspace\\tools\\helper.py',
    'C:\\workspace\\run.ps1',
    'C:\\workspace\\deploy.sh',
    'C:\\workspace\\src\\index.ts',
    'C:\\workspace\\config.json',
    'C:\\workspace\\logs\\app.log',
    'C:\\workspace\\model.blend',
    'C:\\workspace\\cover.psd',
    'C:\\workspace\\backup.7z',
    'C:\\workspace\\data.sqlite',
    'C:\\workspace\\Makefile',
    'C:\\workspace\\mystery.xyz123',
  ]) {
    assert.equal(decideAction(p, false, s).action, 'reveal', `expected reveal for ${p}`);
  }
});

test('custom extension overrides and user sidebar opt-in work cleanly', () => {
  const custom = normalizeSettings({
    cat_documents: 'sidebar',
    customRules: '.log=open, md=reveal, .py = sidebar',
  });
  assert.equal(parseCustomRules(custom.customRules).get('.log'), 'open');
  assert.equal(decideAction('C:\\workspace\\a.log', false, custom).action, 'open');
  assert.equal(decideAction('C:\\workspace\\readme.md', false, custom).action, 'reveal');
  assert.equal(decideAction('C:\\workspace\\script.py', false, custom).action, 'sidebar');
  assert.equal(decideAction('C:\\workspace\\notes.txt', false, custom).action, 'sidebar');
  // Executables disallow sidebar fallback
  const badExec = normalizeSettings({ cat_executables: 'sidebar' });
  assert.equal(badExec.cat_executables, 'open');
});

test('right-click context menu has exact 3 complementary items for files', () => {
  // Default reveal (.py) -> Open with Default App + Copy Path + Copy File
  const pyMenu = buildFileContextMenuItems('C:\\workspace\\tools\\helper.py', false, DEFAULT_SETTINGS, 'zh');
  assert.deepEqual(
    pyMenu.map((x) => x.id),
    ['open', 'copy-path', 'copy-file'],
  );
  assert.equal(pyMenu[0].label, '在默认应用中打开');

  // Default open (.png) -> Reveal in Folder + Copy Path + Copy File
  const pngMenu = buildFileContextMenuItems('C:\\workspace\\a.png', false, DEFAULT_SETTINGS, 'zh');
  assert.deepEqual(
    pngMenu.map((x) => x.id),
    ['reveal', 'copy-path', 'copy-file'],
  );
  assert.equal(pngMenu[0].label, '定位到所在文件夹');

  // Executable overridden to reveal -> primary menu says 直接启动
  const exeRevealSettings = normalizeSettings({ cat_executables: 'reveal' });
  const exeMenu = buildFileContextMenuItems('C:\\workspace\\app\\demo.exe', false, exeRevealSettings, 'zh');
  assert.equal(exeMenu[0].id, 'open');
  assert.equal(exeMenu[0].label, '直接启动');

  // Folder default open -> primary menu reveals in parent
  const dirMenu = buildFileContextMenuItems('C:\\workspace\\backup', true, DEFAULT_SETTINGS, 'zh');
  assert.deepEqual(
    dirMenu.map((x) => x.id),
    ['reveal', 'copy-path', 'copy-file'],
  );
  assert.equal(dirMenu[2].label, '复制文件夹');
});

test('copy expansion Scheme A (smart) & Scheme B (path-only) & file URL parsing', () => {
  const parsed = parseFileHref('file:///C:/workspace/docs/%E6%8A%A5%E5%91%8A.md#L2558');
  assert.equal(parsed.path, 'C:\\workspace\\docs\\报告.md');
  assert.equal(parsed.line, 2558);

  // Filename label -> replaced directly with full path
  assert.equal(
    formatExpandedLink('helper.py', 'file:///C:/workspace/tools/helper.py', 'smart'),
    'C:\\workspace\\tools\\helper.py',
  );
  assert.equal(
    formatExpandedLink('helper.py:42', 'C:/workspace/tools/helper.py', 'smart'),
    'C:\\workspace\\tools\\helper.py',
  );
  assert.equal(
    formatExpandedLink('tools/helper.py', 'C:\\workspace\\tools\\helper.py', 'smart'),
    'C:\\workspace\\tools\\helper.py',
  );

  // Descriptive Chinese label -> preserved with full path in parentheses
  assert.equal(
    formatExpandedLink('bak 目录', 'file:///C:/workspace/backup/20261221', 'smart'),
    'bak 目录 (C:\\workspace\\backup\\20261221)',
  );

  // Path-only mode always replaces label
  assert.equal(
    formatExpandedLink('bak 目录', 'file:///C:/workspace/backup/20261221', 'path-only'),
    'C:\\workspace\\backup\\20261221',
  );

  // Off mode preserves label untouched
  assert.equal(formatExpandedLink('bak 目录', 'C:\\workspace\\backup', 'off'), 'bak 目录');

  // Round-trip display path & file href
  assert.equal(normalizeDisplayPath('/c:/workspace/a.txt'), 'C:\\workspace\\a.txt');
  assert.equal(toFileHref('C:\\workspace\\a b.txt'), 'file:///C:/workspace/a%20b.txt');
  assert.equal(
    parseFileHref(toFileHref('C:\\workspace\\50%完成.pdf'))?.path,
    'C:\\workspace\\50%完成.pdf',
  );
  assert.equal(
    parseFileHref(toFileHref('/tmp/what?.txt'))?.path,
    '/tmp/what?.txt',
  );
});

test('backend returns structured failure results instead of throwing for missing/invalid paths and URLs', async () => {
  const handlers = new Map();
  await activateBackend({
    readSettings: async () => ({}),
    writeSettings: async () => {},
    handle: (name, fn) => handlers.set(name, fn),
  });

  const missing = await handlers.get('openPath')({
    path: 'C:\\definitely-does-not-exist-sfa-test\\pending.json',
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'NOT_FOUND');

  const missingInspect = await handlers.get('inspectPath')({
    path: 'C:\\definitely-does-not-exist-sfa-test\\pending.json',
  });
  assert.equal(missingInspect.ok, false);
  assert.equal(missingInspect.code, 'NOT_FOUND');

  const missingCopy = await handlers.get('copyFile')({
    path: 'C:\\definitely-does-not-exist-sfa-test\\pending.json',
  });
  assert.equal(missingCopy.ok, false);
  assert.equal(missingCopy.code, 'NOT_FOUND');

  const badPath = await handlers.get('openPath')({ path: 'bad\u0000path.json' });
  assert.equal(badPath.ok, false);
  assert.equal(badPath.code, 'INVALID_PATH');

  const relNoCwd = await handlers.get('openPath')({ path: 'relative/file.ts' });
  assert.equal(relNoCwd.ok, false);
  assert.equal(relNoCwd.code, 'NEED_ABSOLUTE');

  const badUrl = await handlers.get('openUrl')({ url: 'javascript:alert(1)' });
  assert.equal(badUrl.ok, false);
  assert.equal(badUrl.code, 'UNSUPPORTED_SCHEME');
});

test('Windows launch script uses native Shell APIs, caches helper DLL, and honors foregroundGranted', () => {
  const revealScript = buildWindowsLaunchScript({
    mode: 'reveal',
    target: 'C:\\workspace\\repo\\packages\\host-runtime\\src\\index.ts',
    expectedFolder: 'C:\\workspace\\repo\\packages\\host-runtime\\src',
    hints: ['src'],
    foregroundGranted: true,
    helperDllPath: 'C:\\data\\SfaWin32-test.dll',
  });
  assert.match(revealScript, /SHOpenFolderAndSelectItems/);
  assert.match(revealScript, /RevealItem\('C:\\workspace\\repo\\packages\\host-runtime\\src\\index\.ts'\)/);
  assert.match(revealScript, /Add-Type -Path \$dllPath/);
  assert.match(revealScript, /\$promoteMinMs = 450/);
  assert.doesNotMatch(revealScript, /SwitchToThisWindow/);
  assert.doesNotMatch(revealScript, /Win32_ProcessStartup/);

  const folderScript = buildWindowsLaunchScript({
    mode: 'folder',
    target: 'C:\\workspace\\repo\\packages\\host-runtime\\src',
    expectedFolder: 'C:\\workspace\\repo\\packages\\host-runtime\\src',
    hints: ['src'],
  });
  assert.match(folderScript, /Shell\.Application/);
  assert.match(folderScript, /\$shellApp\.Open\('C:\\workspace\\repo\\packages\\host-runtime\\src'\)/);
  assert.match(folderScript, /\$promoteMinMs = 0/);
  assert.doesNotMatch(folderScript, /SwitchToThisWindow/);
  assert.doesNotMatch(folderScript, /Win32_ProcessStartup/);

  const mdScript = buildWindowsLaunchScript({
    mode: 'shell',
    target: 'C:\\workspace\\docs\\notes.md',
    execFile: 'C:\\workspace\\docs\\notes.md',
    hints: ['notes.md', 'notes'],
    foregroundGranted: true,
  });
  assert.match(mdScript, /\$shellApp\.ShellExecute\('C:\\workspace\\docs\\notes\.md', '', '', 'open', 1\)/);
  assert.doesNotMatch(mdScript, /SwitchToThisWindow/);
  assert.doesNotMatch(mdScript, /Win32_ProcessStartup/);

  const cmdScript = buildWindowsLaunchScript({
    mode: 'shell',
    target: 'C:\\workspace\\tools\\run.cmd',
    execFile: 'C:\\Windows\\System32\\cmd.exe',
    execArgs: '/d /c ""C:\\workspace\\tools\\run.cmd""',
    workDir: 'C:\\workspace\\tools',
    hints: ['run.cmd'],
  });
  assert.match(
    cmdScript,
    /\$shellApp\.ShellExecute\('C:\\Windows\\System32\\cmd\.exe', '\/d \/c ""C:\\workspace\\tools\\run\.cmd""', 'C:\\workspace\\tools', 'open', 1\)/,
  );
  assert.doesNotMatch(cmdScript, /Win32_ProcessStartup/);
  assert.doesNotMatch(cmdScript, /SwitchToThisWindow/);
});

function makeEl({ tag = 'DIV', attrs = {}, className = '', textContent = '', parent = null } = {}) {
  return {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className,
    textContent,
    parentElement: parent,
    getAttribute(name) {
      return Object.hasOwn(attrs, name) ? attrs[name] : null;
    },
  };
}

test('does not hijack project picker options or generic chrome buttons with path titles', () => {
  // Exact DOM structure of HeroLocationWorkspacePicker project dropdown
  const listbox = makeEl({ tag: 'DIV', attrs: { role: 'listbox' } });
  const optionBtn = makeEl({
    tag: 'BUTTON',
    attrs: { type: 'button', role: 'option', title: 'C:\\workspace\\demo' },
    textContent: 'hub F:',
    parent: listbox,
  });
  const labelSpan = makeEl({ tag: 'SPAN', textContent: 'hub', parent: optionBtn });
  assert.equal(findInteractiveTarget(labelSpan, null), null);
  assert.equal(findInteractiveTarget(optionBtn, null), null);

  // Generic sidebar/header workspace button whose title happens to be a directory path
  const genericBtn = makeEl({
    tag: 'BUTTON',
    attrs: { type: 'button', title: 'C:\\workspace\\my-project' },
    textContent: 'my-project',
  });
  assert.equal(findInteractiveTarget(genericBtn, null), null);

  // Menu item inside a role="menu" even if carrying data-file-path
  const menu = makeEl({ tag: 'DIV', attrs: { role: 'menu' } });
  const menuItem = makeEl({
    tag: 'BUTTON',
    attrs: { role: 'menuitem', 'data-file-path': 'C:\\workspace\\demo' },
    parent: menu,
  });
  assert.equal(findInteractiveTarget(menuItem, null), null);

  // Genuine chat file links continue to match cleanly
  const fileAnchor = makeEl({
    tag: 'A',
    attrs: { href: 'file:///C:/workspace/demo/README.md' },
    textContent: 'README.md',
  });
  assert.equal(findInteractiveTarget(fileAnchor, null)?.path, 'C:\\workspace\\demo\\README.md');

  const refChip = makeEl({
    tag: 'BUTTON',
    attrs: { 'data-ref-chip': 'file', title: 'C:\\workspace\\demo\\README.md' },
    textContent: 'README.md',
  });
  assert.equal(findInteractiveTarget(refChip, null)?.path, 'C:\\workspace\\demo\\README.md');

  const fileMention = makeEl({
    tag: 'BUTTON',
    className: 'MarkdownText_fileMention_abc',
    attrs: { title: 'C:\\workspace\\demo\\notes.md' },
    textContent: 'notes.md',
  });
  assert.equal(findInteractiveTarget(fileMention, null)?.path, 'C:\\workspace\\demo\\notes.md');

  const codeEl = makeEl({ tag: 'CODE' });
  const inlineCodeBtn = makeEl({
    tag: 'BUTTON',
    attrs: { title: 'C:\\workspace\\demo\\src\\index.ts' },
    textContent: 'src/index.ts',
    parent: codeEl,
  });
  assert.equal(findInteractiveTarget(inlineCodeBtn, null)?.path, 'C:\\workspace\\demo\\src\\index.ts');

  const menuFileSpan = makeEl({
    tag: 'SPAN',
    attrs: { role: 'button', 'aria-haspopup': 'menu', title: 'C:\\workspace\\demo\\doc.md' },
    textContent: 'doc.md',
  });
  assert.equal(findInteractiveTarget(menuFileSpan, null)?.path, 'C:\\workspace\\demo\\doc.md');
});
