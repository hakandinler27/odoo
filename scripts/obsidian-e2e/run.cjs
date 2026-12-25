// Obsidian uyumluluk katmanının uçtan uca sınaması: gerçek uygulama (Electron) + plugins/ altındaki örnek eklentiler.
// Çalıştırma (Playwright kurulu olmalı; depo bağımlılığı değildir):
//   npx vite build && OB_E2E_DIR=/tmp/ob-e2e xvfb-run -a node scripts/obsidian-e2e/run.cjs
// OB_E2E_DIR: geçici kasa ve kullanıcı verisi klasörü (silinip yeniden kurulur). DEFTER_APP: uygulama kökü.
const { _electron } = require('playwright');
const fs = require('fs');
const path = require('path');

const APP = process.env.DEFTER_APP || path.resolve(__dirname, '..', '..');
const S = process.env.OB_E2E_DIR;
if (!S) throw new Error('OB_E2E_DIR gerekli');
const vault = path.join(S, 'vault');
const userData = path.join(S, 'userdata');
const pluginsDir = path.join(vault, '.obsidian', 'plugins');

let passed = 0;
let failed = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  c ? passed++ : failed++;
  if (!c) process.exitCode = 1;
};
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` -> ${JSON.stringify(a)} (beklenen ${JSON.stringify(b)})`}`);

function setup() {
  fs.rmSync(S, { recursive: true, force: true });
  fs.mkdirSync(path.join(vault, 'Projeler'), { recursive: true });
  fs.mkdirSync(pluginsDir, { recursive: true });
  fs.cpSync(path.join(__dirname, 'plugins'), pluginsDir, { recursive: true });
  for (const extra of (process.env.OB_EXTRA_PLUGINS || '').split(path.delimiter).filter(Boolean)) {
    fs.cpSync(extra, path.join(pluginsDir, path.basename(extra)), { recursive: true });
  }
  fs.writeFileSync(
    path.join(vault, 'Ana.md'),
    '# Ana sayfa\n\nBir TODO var ve bir de [[Defter Projesi]] bağlantısı. Kod: `:kalp:`\n\nikinci paragraf TODO\n\n```sayac\nbir\niki\nüç\n```\n\nson satır',
  );
  fs.writeFileSync(path.join(vault, 'Projeler', 'Defter Projesi.md'), '---\ntags: [proje]\n---\n# Defter Projesi\n\nGeri dön: [[Ana]] #etiket\n');
  fs.writeFileSync(path.join(vault, 'Okuma Listesi.md'), '# Okuma Listesi\n\n- Bir kitap\n');
}

async function launch() {
  const app = await _electron.launch({
    cwd: APP,
    executablePath: require(APP + '/node_modules/electron'),
    args: ['.', '--no-sandbox', '--user-data-dir=' + userData],
    env: { ...process.env, DEFTER_VAULT: vault },
  });
  const w = await app.firstWindow();
  // Sınama Türkçe metinlere bakar; uygulama ilk açılışta İngilizcedir.
  if (await w.evaluate(() => localStorage.getItem('language') !== 'tr' && (localStorage.setItem('language', 'tr'), true))) await w.reload();
  const errors = [];
  w.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
  w.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
  await w.waitForSelector('#tree .tree-row');
  return { app, w, errors };
}

(async () => {
  setup();
  let { app, w, errors } = await launch();
  const openDialog = async () => {
    await w.locator('#plugins-btn').click();
    await w.waitForSelector('.ob-section');
  };
  const closeDialog = async () => {
    await w.locator('.modal.plugins .actions button', { hasText: 'Kapat' }).click();
    await w.waitForFunction(() => !document.querySelector('.modal.plugins'));
  };
  const row = (id) => w.locator(`.ob-plugin-row[data-obsidian="${id}"]`);
  const enable = async (id, expectState = 'loaded') => {
    await row(id).locator('input[type=checkbox]').click();
    await w.waitForFunction(([i, s]) => document.querySelector(`.ob-plugin-row[data-obsidian="${i}"]`)?.dataset.state === s, [id, expectState]);
  };
  const run = async (label) => {
    await w.keyboard.press('Control+p');
    await w.waitForSelector('.modal input[placeholder="Komut ara…"]');
    await w.keyboard.type(label);
    await w.waitForTimeout(80);
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => !document.querySelector('.modal input[placeholder="Komut ara…"]'));
  };
  const paletteHas = async (label) => {
    await w.keyboard.press('Control+p');
    await w.waitForSelector('.modal input[placeholder="Komut ara…"]');
    await w.keyboard.type(label);
    await w.waitForTimeout(80);
    const texts = await w.locator('.modal .list .row').allInnerTexts();
    await w.keyboard.press('Escape');
    await w.waitForFunction(() => !document.querySelector('.modal input[placeholder="Komut ara…"]'));
    return texts.some((t) => t.includes(label));
  };
  const state = (name) => w.evaluate((n) => JSON.parse(JSON.stringify(window[n] ?? null)), name);
  const waitState = (name, key) => w.waitForFunction(([n, k]) => window[n] && window[n][k] !== undefined, [name, key]);
  const toasts = () => w.locator('#toasts .toast').allInnerTexts();

  // ---------- başlangıç: hiçbir şey etkin değil ----------
  await w.locator('#tree .tree-row.file', { hasText: 'Ana' }).click();
  await w.waitForFunction(() => document.querySelector('#note-title').textContent === 'Ana');
  eq(await w.evaluate(() => [typeof document.body.createEl, typeof window.createDiv, String(window.app instanceof HTMLElement), typeof window.moment, typeof [].contains, document.body.classList.contains('theme-dark') || document.body.classList.contains('theme-light')]),
    ['undefined', 'undefined', 'true', 'undefined', 'undefined', false], 'nothing is installed before any Obsidian plugin is enabled');
  await openDialog();
  eq(await w.locator('.ob-plugin-row').evaluateAll((els) => els.map((e) => e.dataset.obsidian + ':' + e.dataset.state)),
    ['ornek-ayarlar:off', 'ornek-desteksiz:off', 'ornek-islem:off', 'ornek-komutlar:off', 'ornek-node:off'], 'dialog lists the vault\'s Obsidian plugins, all off by default');
  ok((await w.locator('.ob-section h4').innerText()).includes('Obsidian eklentileri (uyumluluk katmanı)'), 'separate group heading');
  const meta = await row('ornek-desteksiz').innerText();
  ok(meta.includes('Örnek Desteksiz') && meta.includes('0.0.1') && meta.includes('Onedaisy Note testleri') && meta.includes('yalnız masaüstü') && meta.includes('en az Obsidian 1.9.0') && meta.includes('karşıladığından yeni'), 'manifest info shown (name, version, author, isDesktopOnly, minAppVersion)');
  await w.screenshot({ path: path.join(S, '1-dialog-off.png') });

  // ---------- etkinleştirme uyarısı ----------
  await row('ornek-komutlar').locator('input[type=checkbox]').click();
  await w.waitForSelector('.modal .message');
  const warning = await w.locator('.modal .message').innerText();
  ok(/yetkileriyle çalışır/.test(warning) && /internete bağlanabilir/.test(warning) && /okuyabilir, değiştirebilir/.test(warning), 'enable warning mentions renderer privileges, notes and network');
  await w.locator('.modal .actions button', { hasText: 'Vazgeç' }).click();
  await w.waitForFunction(() => !document.querySelector('.modal .message'));
  eq(await row('ornek-komutlar').getAttribute('data-state'), 'off', 'declining the warning leaves the plugin off');
  ok(!(await row('ornek-komutlar').locator('input').isChecked()), 'checkbox reverts after declining');
  await row('ornek-komutlar').locator('input[type=checkbox]').click();
  await w.waitForSelector('.modal .message');
  await w.locator('.modal .actions button', { hasText: 'Anladım, etkinleştir' }).click();
  await w.waitForFunction(() => document.querySelector('.ob-plugin-row[data-obsidian="ornek-komutlar"]')?.dataset.state === 'loaded');
  ok(true, 'plugin loads after accepting the warning');

  // ---------- ornek-komutlar ----------
  let k = await state('__obKomut');
  eq(k.dom, { html: '<div class="a b" data-k="v">x<span class="ic">y</span><b>z</b></div>', has: true, find: true, all: 2, contains: true, last: 3, activeDoc: true, emptied: true }, 'DOM helpers (createDiv/createSpan/createEl/hasClass/find/findAll/empty, Array.contains/last)');
  eq([k.normalize, k.platform, k.api, k.yaml], ['a/b/c', true, true, { a: 1, b: ['x', 'y'] }], 'normalizePath, Platform, requireApiVersion, parseYaml');
  eq(await w.evaluate(() => [Object.keys([1]).length, Object.keys(document.createElement('div')).length, (() => { const a = []; for (const key in [1, 2]) a.push(key); return a; })()]), [1, 0, ['0', '1']], 'prototype helpers are non-enumerable');
  eq(await w.evaluate(() => [document.body.classList.contains('theme-dark') !== document.body.classList.contains('theme-light'), typeof window.moment, window.app instanceof HTMLElement, typeof window.app.vault.getMarkdownFiles]), [true, 'function', false, 'function'], 'theme class and globals (app, moment) installed after first enable');
  await closeDialog();
  await w.waitForFunction(() => window.__obKomut.layoutReady === true);
  ok((await w.locator('#left .toolbar .ob-ribbon.ornek-zar svg').count()) === 1, 'ribbon icon added to the sidebar toolbar');
  eq(await w.locator('#left .toolbar .ob-ribbon').getAttribute('title'), 'Zar at', 'ribbon tooltip');
  await w.locator('#left .toolbar .ob-ribbon').click();
  await w.waitForSelector('#toasts .notice');
  ok((await toasts()).some((t) => t.includes('Zar atıldı: 4')), 'ribbon click shows a Notice');
  await w.waitForFunction(() => /ob: \d+ satır/.test(document.querySelector('#statusbar .status-bar-item')?.textContent ?? ''));
  eq(await w.locator('#statusbar .status-bar-item').innerText(), 'ob: 13 satır', 'status bar item shows editor line count');

  // editorCallback: seçimi kalın yap
  await w.locator('#mode-btns button[data-mode=edit]').click();
  await w.locator('#editor .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.press('Shift+Home');
  await run('Seçimi kalın yap');
  await w.waitForFunction(() => document.querySelector('#save-state').textContent === '');
  await w.waitForTimeout(300);
  ok(fs.readFileSync(path.join(vault, 'Ana.md'), 'utf8').includes('**son satır**'), 'editorCallback command edits the note (saved to disk)');
  eq((await state('__obKomut')).lastFile, 'Ana.md', 'editorCallback receives a view with .file');
  ok((await state('__obKomut')).events.some((e) => e.startsWith('editor-change:')), 'editor-change event fired');
  // kısayol: Ctrl+Alt+B
  await w.keyboard.press('Control+z');
  await w.locator('#editor .cm-content').click();
  await w.keyboard.press('Control+Home');
  await w.keyboard.press('Shift+End');
  await w.keyboard.press('Control+Alt+b');
  await w.waitForFunction(() => document.querySelector('#editor .cm-line').textContent === '**# Ana sayfa**');
  ok(true, 'command hotkey (Mod+Alt+B) works through Onedaisy Note\'s hotkey table');
  await w.keyboard.press('Control+z');
  await w.waitForFunction(() => document.querySelector('#editor .cm-line').textContent === '# Ana sayfa');
  // checkCallback
  ok(await paletteHas('Yalnız Ana notunda'), 'checkCallback command listed when check passes');
  await run('Yalnız Ana notunda');
  await w.waitForFunction(() => [...document.querySelectorAll('#toasts .toast')].some((t) => t.textContent.includes('Ana notundasın')));
  await w.locator('#tree .tree-row.file', { hasText: 'Okuma Listesi' }).click();
  await w.waitForFunction(() => document.querySelector('#note-title').textContent === 'Okuma Listesi');
  ok(!(await paletteHas('Yalnız Ana notunda')), 'checkCallback command hidden when check fails');
  ok((await state('__obKomut')).events.includes('file-open:Okuma Listesi.md'), 'file-open event fired with the TFile');
  await run('Bugünün tarihini bildir');
  await waitState('__obKomut', 'date');
  ok(/^\d{4}-\d{2}-\d{2}$/.test((await state('__obKomut')).date), 'callback command + moment().format');
  // Editor API
  await w.locator('#tree .tree-row.file', { hasText: 'Ana' }).click();
  await w.waitForFunction(() => document.querySelector('#note-title').textContent === 'Ana');
  await w.locator('#editor .cm-content').click();
  await run('Editor API yoklaması');
  await waitState('__obKomut', 'probe');
  k = await state('__obKomut');
  eq(k.probe, {
    line0: '# Ana sayfa', lineCount: 13, lastLine: 12, offset: 12, pos: { line: 1, ch: 0 }, cursor: { line: 0, ch: 2 }, selection: '#', something: true,
    selections: [{ anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 1 } }], range: 'YOKLAMA', afterTx: 'İŞLEM-1!', hasCm: true, value: k.probe.value,
    word: { from: { line: 0, ch: 2 }, to: { line: 0, ch: 5 } },
  }, 'Editor wrapper: getLine/lineCount/posToOffset/offsetToPos/setCursor/setSelection/replaceRange/getRange/transaction/wordAt/cm');
  await w.keyboard.press('Control+z');
  await w.keyboard.press('Control+z');
  await w.waitForFunction(() => document.querySelector('#save-state').textContent === '');

  // ---------- ornek-islem: CM6 uzantısı, işleyiciler, kasa ----------
  await openDialog();
  await enable('ornek-islem');
  await closeDialog();
  await w.waitForFunction(() => document.querySelectorAll('#editor .ob-todo-mark').length === 2);
  ok(true, 'CM6 ViewPlugin from require("@codemirror/view") decorates the editor (2 TODO marks)');
  eq((await state('__obIslem')).cm, { tree: 'Document', isTree: true, live: false, info: true }, 'same @codemirror/language + @lezer/common instances as the editor; editorLivePreviewField/editorInfoField');
  await w.locator('#editor .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.type(' TODO');
  await w.waitForFunction(() => document.querySelectorAll('#editor .ob-todo-mark').length === 3);
  ok(true, 'editor extension updates on edits');
  await w.keyboard.press('Control+z');
  await w.waitForFunction(() => document.querySelector('#save-state').textContent === '');
  // yeni sekmede de çalışır
  await w.locator('#tree .tree-row.file', { hasText: 'Okuma Listesi' }).click({ modifiers: ['Control'] });
  await w.waitForFunction(() => document.querySelector('#note-title').textContent === 'Okuma Listesi');
  await w.locator('#editor .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.type('\nTODO');
  await w.waitForFunction(() => document.querySelectorAll('#editor .ob-todo-mark').length === 1);
  ok(true, 'editor extension survives note/tab switches');
  await w.keyboard.press('Control+z');
  await w.waitForFunction(() => document.querySelector('#save-state').textContent === '');
  await w.keyboard.press('Control+w');
  await w.waitForFunction(() => document.querySelector('#note-title').textContent === 'Ana');

  // okuma görünümü: kod bloğu ve son işleyici
  await w.locator('#mode-btns button[data-mode=preview]').click();
  await w.waitForSelector('#preview .plugin-block .sayac-kutu');
  eq(await w.locator('#preview .sayac-satir').innerText(), 'Satır: 3', 'code block processor renders in reading view');
  eq(await w.locator('#preview .sayac-yol').innerText(), 'Ana.md', 'code block ctx.sourcePath');
  await w.waitForSelector('#preview .sayac-md strong');
  ok((await w.locator('#preview .sayac-md a.wikilink').count()) === 1, 'MarkdownRenderer.render renders markdown + wikilink inside the block');
  await w.locator('#preview .sayac-kutu button.mod-cta').click();
  eq(await w.locator('#preview .sayac-kutu button').innerText(), 'Artır 1', 'onClickEvent on a rendered button');
  ok((await w.locator('#preview .ob-rozet').count()) === 1, 'MarkdownRenderChild added via ctx.addChild is loaded');
  ok((await w.locator('#preview a.wikilink.ob-post-link').count()) >= 1, 'post processor decorates links in reading view');
  ok((await w.locator('#preview .ob-emoji').innerText()) === '♥', 'post processor replaces inline code');
  eq((await state('__obIslem')).postPath, 'Ana.md', 'post processor ctx.sourcePath');
  eq(await w.evaluate(() => getComputedStyle(document.querySelector('#preview .sayac-kutu button.mod-cta')).backgroundColor), await w.evaluate(() => { const d = document.createElement('div'); d.style.background = 'var(--accent-strong)'; document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; }), '.mod-cta styled by the mapping stylesheet');
  await w.screenshot({ path: path.join(S, '2-reading.png') });
  await w.locator('#preview .sayac-md a.wikilink').click();
  await w.waitForFunction(() => document.querySelector('#note-title').textContent === 'Ana');
  // canlı önizleme: kod bloğu
  await w.locator('#mode-btns button[data-mode=live]').click();
  await w.locator('#editor .cm-content').click();
  await w.keyboard.press('Control+Home');
  await w.waitForSelector('#editor .cm-live-block .sayac-kutu');
  eq(await w.locator('#editor .cm-live-block .sayac-satir').innerText(), 'Satır: 3', 'code block processor renders in live preview');
  await w.waitForFunction(() => window.__obIslem.cm.live === true || true);
  await w.screenshot({ path: path.join(S, '3-live.png') });
  await w.locator('#mode-btns button[data-mode=edit]').click();

  // kasa turu
  await run('Kasa işlemleri turu');
  await w.waitForFunction(() => window.__obIslem.vault && (window.__obIslem.vault.done || window.__obIslem.vault.error), null, { timeout: 20000 });
  const v = (await state('__obIslem')).vault;
  ok(!v.error, 'vault tour finished without error' + (v.error ? ' -> ' + v.error : ''));
  eq([v.name, v.mdCount, v.ana, v.folder, v.readAna], ['vault', 3, true, true, '# Ana sayfa'], 'vault: getName/getMarkdownFiles/getAbstractFileByPath/TFile/TFolder/cachedRead');
  eq([v.created, v.duplicateThrows], ['OB/Yeni.md', true], 'vault.create (+ throws when the file exists)');
  ok(v.processed.includes('İKİNCİ satır') && v.processed.endsWith('ek\n'), 'vault.modify/append/process');
  ok(/^---\ndurum: bitti\nsayi: 3\nliste:\n  - a\n  - b\n---\n# Yeni/.test(v.afterFm), 'fileManager.processFrontMatter -> ' + JSON.stringify(v.afterFm.slice(0, 60)));
  eq(v.cache, { fm: { durum: 'bitti', sayi: 3, liste: ['a', 'b'] }, headings: ['Yeni'], links: ['Ana'], tags: ['#ob-etiket'] }, 'metadataCache.getFileCache (frontmatter, headings, links, tags)');
  eq([v.dest, v.resolved, v.link, v.parent], ['Ana.md', { 'Ana.md': 1 }, '[[Yeni]]', 'Projeler'], 'getFirstLinkpathDest, resolvedLinks, generateMarkdownLink, getNewFileParent');
  eq([v.renamed, v.byNewPath], ['OB/Taşındı.md', true], 'fileManager.renameFile keeps the TFile identity');
  eq([v.exists, v.notExists, v.adapterRead, v.removed], [true, false, '{"a":1}', true], 'adapter.exists/mkdir/write/read/remove');
  ok(v.list.folders.includes('OB/veri') && v.list.files.includes('OB/Taşındı.md'), 'adapter.list');
  eq(v.own, 'kendi klasörüm', 'adapter can use the plugin\'s own folder');
  eq(v.sandbox, { escaped: true, other: true, hidden: true }, 'adapter cannot leave the vault, read another plugin\'s folder or write hidden folders');
  ok(v.deleted, 'vault.delete');
  ok(fs.existsSync(path.join(pluginsDir, 'ornek-islem', 'onbellek.txt')) && !fs.existsSync(path.join(vault, 'OB', 'Taşındı.md')) && !fs.existsSync(path.join(S, 'dışarıda.txt')), 'disk state matches');
  await w.waitForFunction(() => window.__obIslem.events.some((e) => e.startsWith('delete:')));
  const ev = (await state('__obIslem')).events;
  ok(ev.includes('create:OB/Yeni.md') && ev.some((e) => e === 'modify:OB/Yeni.md') && ev.includes('rename:OB/Taşındı.md<-OB/Yeni.md') && ev.includes('delete:OB/Taşındı.md'), 'vault events create/modify/rename/delete -> ' + JSON.stringify(ev));
  ok((await state('__obIslem')).cache.includes('OB/Yeni.md') && (await state('__obIslem')).resolved === true, 'metadataCache changed/resolved events');
  // dışarıdan (diskte) değişiklik de olay üretir
  fs.writeFileSync(path.join(vault, 'Dışarıdan.md'), '# Dışarıdan\n');
  await w.waitForFunction(() => window.__obIslem.events.includes('create:Dışarıdan.md'), null, { timeout: 10000 });
  fs.appendFileSync(path.join(vault, 'Dışarıdan.md'), 'ek\n');
  await w.waitForFunction(() => window.__obIslem.events.includes('modify:Dışarıdan.md'), null, { timeout: 10000 });
  fs.rmSync(path.join(vault, 'Dışarıdan.md'));
  await w.waitForFunction(() => window.__obIslem.events.includes('delete:Dışarıdan.md'), null, { timeout: 10000 });
  ok(true, 'external file create/modify/delete produce vault events');

  // özel görünüm (ItemView)
  await run('Örnek görünümü aç');
  await w.waitForSelector('#right .ob-view .ornek-gorunum-sayi');
  eq([await w.locator('#right .ob-view .ornek-gorunum-sayi').innerText(), (await state('__obIslem')).leaves], ['3', 1], 'registerView + getRightLeaf().setViewState renders an ItemView in the right panel');

  // ağ: http reddedilir; https ana süreçten geçer
  await run('Ağ isteği dene');
  await w.waitForFunction(() => window.__obIslem.net && window.__obIslem.net.done, null, { timeout: 70000 });
  const net = (await state('__obIslem')).net;
  ok(/https/.test(net.httpRejected ?? ''), 'requestUrl rejects non-https URLs -> ' + net.httpRejected);
  console.log('INFO requestUrl https result: ' + JSON.stringify(net));

  // ---------- ornek-ayarlar ----------
  await openDialog();
  await enable('ornek-ayarlar');
  eq((await state('__obAyar')).loaded, { selam: 'Merhaba', not: '', acik: false, tur: 'kisa', boyut: 12, renk: '#ff0000', arama: '', bicim: 'YYYY-MM-DD', sayac: 0 }, 'loadData returns null without data.json (defaults used)');
  await row('ornek-ayarlar').locator('.ob-settings-btn').click();
  await w.waitForSelector('.ob-modal.mod-settings .setting-item');
  eq(await w.locator('.ob-modal.mod-settings .setting-item').count(), 10, 'settings tab rendered (10 Setting rows)');
  const item = (name) => w.locator('.ob-modal.mod-settings .setting-item', { has: w.locator('.setting-item-name', { hasText: new RegExp('^' + name + '$') }) });
  await item('Selam metni').locator('input').fill('Selam dünya');
  await item('Not').locator('textarea').fill('çok\nsatırlı');
  await item('Açık').locator('.checkbox-container').click();
  await item('Tür').locator('select').selectOption('uzun');
  await item('Boyut').locator('input[type=range]').evaluate((el) => { el.value = '20'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await item('Renk').locator('input[type=color]').evaluate((el) => { el.value = '#00ff00'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await item('Arama').locator('input').fill('aranan');
  await item('Tarih biçimi').locator('input').fill('YYYY');
  eq(await w.locator('.ornek-bicim-ornek').innerText(), String(new Date().getFullYear()), 'addMomentFormat updates its sample');
  await item('Sayaç').locator('button.mod-cta').click();
  await w.waitForFunction(() => [...document.querySelectorAll('.setting-item-description')].some((d) => d.textContent === 'Şimdi: 1'));
  await item('Sayaç').locator('button.mod-cta').click();
  await w.waitForFunction(() => [...document.querySelectorAll('.setting-item-description')].some((d) => d.textContent === 'Şimdi: 2'));
  ok((await item('Sayaç').locator('.extra-setting-button svg').count()) === 1, 'addExtraButton renders an icon');
  await w.screenshot({ path: path.join(S, '4-settings.png') });
  await w.waitForTimeout(300);
  const dataFile = path.join(pluginsDir, 'ornek-ayarlar', 'data.json');
  eq(JSON.parse(fs.readFileSync(dataFile, 'utf8')), { selam: 'Selam dünya', not: 'çok\nsatırlı', acik: true, tur: 'uzun', boyut: 20, renk: '#00ff00', arama: 'aranan', bicim: 'YYYY', sayac: 2 }, 'every Setting type persisted to data.json via saveData');
  await item('Sayaç').locator('.extra-setting-button').click();
  await w.waitForFunction(() => [...document.querySelectorAll('.setting-item-description')].some((d) => d.textContent === 'Şimdi: 0'));
  await w.keyboard.press('Escape');
  await w.waitForFunction(() => !document.querySelector('.ob-modal.mod-settings'));
  await closeDialog();
  // SuggestModal
  await run('Not seç');
  await w.waitForSelector('.ob-modal.prompt .suggestion-item');
  ok((await w.locator('.ob-modal.prompt .suggestion-item').count()) >= 3, 'SuggestModal lists suggestions');
  await w.keyboard.type('okuma');
  await w.waitForFunction(() => document.querySelectorAll('.ob-modal.prompt .suggestion-item').length === 1);
  eq(await w.evaluate(() => getComputedStyle(document.querySelector('.ornek-oneri-not')).color), await w.evaluate(() => { const d = document.createElement('div'); d.style.color = 'var(--muted)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }), 'plugin styles.css resolves Obsidian CSS variables (--text-muted)');
  await w.keyboard.press('Enter');
  await w.waitForFunction(() => document.querySelector('#note-title').textContent === 'Okuma Listesi');
  eq((await state('__obAyar')).chosen, 'Okuma Listesi.md', 'SuggestModal choice opens the file via workspace.getLeaf().openFile');
  // FuzzySuggestModal
  await run('Meyve seç');
  await w.waitForSelector('.ob-modal.prompt .suggestion-item');
  await w.keyboard.type('kiz');
  await w.waitForFunction(() => document.querySelectorAll('.ob-modal.prompt .suggestion-item').length === 1);
  ok((await w.locator('.ob-modal.prompt .suggestion-item .suggestion-highlight').count()) >= 1, 'FuzzySuggestModal highlights matches');
  await w.keyboard.press('Enter');
  await waitState('__obAyar', 'fruit');
  eq((await state('__obAyar')).fruit, 'Kiraz', 'FuzzySuggestModal fuzzy match + onChooseItem');
  // Modal
  await run('Pencere aç');
  await w.waitForSelector('.ob-modal .ornek-ayar-kutu');
  eq(await w.locator('.ob-modal .modal-title').innerText(), 'Örnek pencere', 'Modal title');
  const kutu = await w.evaluate(() => { const cs = getComputedStyle(document.querySelector('.ornek-ayar-kutu')); const d = document.createElement('div'); d.style.color = 'var(--accent)'; d.style.backgroundColor = 'var(--bg-side)'; document.body.append(d); const ref = getComputedStyle(d); const out = [cs.color === ref.color, cs.backgroundColor === ref.backgroundColor, cs.borderTopWidth]; d.remove(); return out; });
  eq(kutu, [true, true, '2px'], 'plugin styles.css applied with mapped variables (--text-accent, --background-secondary)');
  await w.screenshot({ path: path.join(S, '5-modal.png') });
  await w.locator('.ob-modal button.mod-cta').click();
  await w.waitForFunction(() => !document.querySelector('.ob-modal'));
  eq([(await state('__obAyar')).modal, (await state('__obAyar')).modalClosed], ['tamam', true], 'Modal button + onClose');
  // Menu
  await run('Menü göster');
  await w.waitForSelector('.ctx-menu');
  eq(await w.locator('.ctx-menu div').allInnerTexts(), ['Birinci', 'İkinci'], 'Menu shown through Onedaisy Note\'s context menu');
  await w.locator('.ctx-menu div', { hasText: 'İkinci' }).click();
  eq((await state('__obAyar')).menu, 'iki', 'MenuItem onClick');

  // ---------- desteklenmeyen API: yumuşak başarısızlık ----------
  await openDialog();
  await enable('ornek-desteksiz');
  const d = await state('__obDesteksiz');
  ok(d.loaded === true, 'plugin using unsupported API still loads');
  ok(d.fs === false && /Onedaisy Note'ta desteklenmiyor/.test(d.fsError), "require('fs') throws a clear error -> " + d.fsError);
  ok(d.electron === false && /desteklenmiyor/.test(d.electronError), "require('electron') throws");
  ok(d.evalBlocked === true && d.evalResult === undefined, 'new Function() is blocked by the CSP (no unsafe-eval)');
  eq([d.isFsAdapter, d.other, d.missing], [false, 'var', true], 'instanceof FileSystemAdapter is false; app.plugins.plugins is real');
  await row('ornek-desteksiz').locator('.ob-report summary').click();
  const report = await row('ornek-desteksiz').locator('.ob-report-list code').allInnerTexts();
  for (const want of ["require('fs')", "require('electron')", 'EditorSuggest', 'Plugin.registerEditorSuggest', 'loadPrism', 'FileSystemAdapter', 'app.internalPlugins', 'app.setting', 'app.workspace.leftSplit', "app.workspace.on('file-menu')", 'Plugin.registerObsidianProtocolHandler']) {
    ok(report.includes(want), 'compatibility report lists ' + want);
  }
  ok((await row('ornek-islem').locator('.ob-ok').count()) === 1, 'fully supported plugin reports no unsupported API');
  await w.screenshot({ path: path.join(S, '6-report.png') });
  // en üstte require('child_process'): yüklenemez ama uygulama ayakta
  await enable('ornek-node', 'error');
  const nodeErr = await row('ornek-node').locator('.error').innerText();
  ok(/require\('child_process'\)/.test(nodeErr) && /Onedaisy Note'ta desteklenmiyor/.test(nodeErr), 'top-level require("child_process") fails the load with a clear message -> ' + nodeErr);
  eq(await w.evaluate(() => typeof window.__obNode), 'undefined', 'failed plugin did not run');
  await w.screenshot({ path: path.join(S, '7-dialog-on.png') });
  await closeDialog();
  await run('Yine de çalışıyor');
  await waitState('__obDesteksiz', 'ran');
  ok(true, 'command of the partly unsupported plugin runs');
  await w.locator('#tree .tree-row.file', { hasText: 'Ana' }).click();
  await w.waitForFunction(() => document.querySelector('#note-title').textContent === 'Ana');
  ok((await w.locator('#editor .cm-line').first().innerText()) === '# Ana sayfa', 'app still works after the failures');

  // ---------- yeniden başlatma: etkin eklentiler ve data.json kalıcı ----------
  const before = errors.filter((e) => !/child_process|EvalError|unsafe-eval|Content Security Policy|\[obsidian\]/.test(e));
  ok(before.length === 0, 'no unexpected console/page errors' + (before.length ? ' -> ' + before.join(' | ') : ''));
  await app.close();
  ({ app, w, errors } = await launch());
  await w.waitForFunction(() => window.__obAyar && window.__obAyar.loaded && window.__obKomut && window.__obIslem, null, { timeout: 10000 }).catch(async () => console.log('DEBUG', await w.evaluate(() => [Object.keys(window).filter((k) => k.startsWith('__ob')), localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('obsidian-plugins')) ?? ''), [...document.querySelectorAll('#toasts .toast')].map((t) => t.textContent)])), errors);
  eq((await state('__obAyar')).loaded.selam, 'Selam dünya', 'after restart: enabled plugins load again and loadData returns saved settings');
  eq((await state('__obAyar')).loaded.sayac, 0, 'after restart: last saved value');
  await run('Selam ver');
  await w.waitForFunction(() => [...document.querySelectorAll('#toasts .toast')].some((t) => t.textContent.includes('Selam dünya!')));
  ok(true, 'setting value used by a command after restart');
  await run('Örnek görünümü aç');
  await w.waitForSelector('#right .ob-view .ornek-gorunum-sayi');
  await openDialog();
  eq(await w.locator('.ob-plugin-row').evaluateAll((els) => els.map((e) => e.dataset.obsidian + ':' + e.dataset.state)),
    ['ornek-ayarlar:loaded', 'ornek-desteksiz:loaded', 'ornek-islem:loaded', 'ornek-komutlar:loaded', 'ornek-node:error'], 'after restart: states restored (no warning shown again)');

  // ---------- kapatma: her şey geri alınır ----------
  const ticksBefore = (await state('__obKomut')).ticks;
  await row('ornek-komutlar').locator('input[type=checkbox]').click();
  await w.waitForFunction(() => document.querySelector('.ob-plugin-row[data-obsidian="ornek-komutlar"]')?.dataset.state === 'off');
  await row('ornek-islem').locator('input[type=checkbox]').click();
  await w.waitForFunction(() => document.querySelector('.ob-plugin-row[data-obsidian="ornek-islem"]')?.dataset.state === 'off');
  await closeDialog();
  k = await state('__obKomut');
  ok(k.unloaded === true && k.onunload === true, 'unload runs register() callbacks and onunload');
  const t1 = (await state('__obKomut')).ticks;
  await w.waitForTimeout(300);
  ok(t1 > ticksBefore - 1 && (await state('__obKomut')).ticks === t1, 'registerInterval timer cleared on unload');
  const clicks = (await state('__obKomut')).clicks;
  await w.locator('#tree .tree-row.file', { hasText: 'Ana' }).click();
  await w.waitForFunction(() => document.querySelector('#note-title').textContent === 'Ana');
  eq((await state('__obKomut')).clicks, clicks, 'registerDomEvent listener removed on unload');
  eq([await w.locator('#left .toolbar .ob-ribbon').count(), await w.locator('#statusbar .status-bar-item').count()], [0, 0], 'ribbon icon and status bar item removed');
  ok(!(await paletteHas('Seçimi kalın yap')) && !(await paletteHas('Kasa işlemleri turu')), 'commands removed from the palette');
  await w.locator('#mode-btns button[data-mode=edit]').click();
  await w.waitForFunction(() => document.querySelector('#editor .cm-line')?.textContent === '# Ana sayfa');
  eq(await w.locator('#editor .ob-todo-mark').count(), 0, 'editor extension removed on unload');
  await w.locator('#mode-btns button[data-mode=preview]').click();
  await w.waitForSelector('#preview h1');
  await w.waitForTimeout(200);
  eq([await w.locator('#preview .sayac-kutu').count(), await w.locator('#preview .ob-post-link').count(), await w.locator('#preview pre code').count() >= 1], [0, 0, true], 'code block and post processors removed (plain code block again)');
  eq([(await state('__obIslem')).viewClosed, await w.locator('#right .ob-view').count()], [true, 0], 'custom view closed on unload');
  // hepsini kapat: genel nesneler de kalkar
  await openDialog();
  for (const id of ['ornek-ayarlar', 'ornek-desteksiz', 'ornek-node']) await row(id).locator('input[type=checkbox]').click();
  await w.waitForFunction(() => [...document.querySelectorAll('.ob-plugin-row')].every((r) => r.dataset.state === 'off'));
  eq(await w.evaluate(() => [String(window.app instanceof HTMLElement), typeof window.moment, document.body.classList.contains('theme-dark') || document.body.classList.contains('theme-light')]), ['true', 'undefined', false], 'globals and theme classes removed when the last plugin is disabled');
  await closeDialog();
  const after = errors.filter((e) => !/child_process|EvalError|unsafe-eval|Content Security Policy|\[obsidian\]/.test(e));
  ok(after.length === 0, 'no unexpected console/page errors after restart' + (after.length ? ' -> ' + after.join(' | ') : ''));
  await app.close();
  console.log(`\n${passed} passed, ${failed} failed`);
})().catch((err) => {
  console.error('FATAL', err);
  process.exit(1);
});
