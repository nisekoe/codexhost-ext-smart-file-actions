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
  const exeMenu = buildFileContextMenuItems('C:\\workspace\\demo.exe', false, exeRevealSettings, 'zh');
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
