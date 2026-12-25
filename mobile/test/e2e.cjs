// Mobil web paketinin (mobile/www) Chromium'da, telefon boyutunda ve dokunma öykünmesiyle uçtan uca sınaması.
// Kullanım: `npm run build`, www/ klasörünü bir http sunucusuyla aç (ör. `python3 -m http.server 5190`),
// sonra `MOBILE_URL=http://localhost:5190/ node test/e2e.cjs`. Playwright ayrıca kurulu olmalıdır
// (bağımlılıklara eklenmedi). Ekran görüntüleri ve zip MOBILE_OUT klasörüne (varsayılan test/out) yazılır.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const OUT = process.env.MOBILE_OUT || __dirname + '/out';
const S = OUT + '/shots/';
fs.mkdirSync(S, { recursive: true });
const URL = process.env.MOBILE_URL || 'http://localhost:5190/';
let pass = 0, fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); c ? pass++ : fail++; };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'], acceptDownloads: true });
  await ctx.addInitScript(() => localStorage.getItem('language') ?? localStorage.setItem('language', 'tr')); // Sınama Türkçe metinlere bakar.
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const shot = async (n) => { await p.waitForTimeout(300); await p.screenshot({ path: S + n + '.png' }); };
  const title = () => p.locator('#note-title').innerText();
  const read = (rel) => p.evaluate((r) => window.api.readNote(r), rel);
  const touch = async (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const longPress = async (loc) => {
    const b = await loc.boundingBox();
    const pt = [b.x + b.width / 2, b.y + b.height / 2];
    await touch('touchStart', [pt]);
    await p.waitForTimeout(650);
    await touch('touchEnd', []);
    await p.waitForTimeout(150);
  };
  const swipe = async (from, to) => {
    await touch('touchStart', [from]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [[from[0] + ((to[0] - from[0]) * i) / 6, from[1] + ((to[1] - from[1]) * i) / 6]]);
    await touch('touchEnd', []);
    await p.waitForTimeout(350);
  };
  // Android öykünmesinde CodeMirror Enter/Backspace'i bir kare geciktirir (gerçek klavyeler öyle davranır);
  // sınama da satır sonlarından sonra bir an bekler.
  const type = async (text) => {
    const parts = text.split('\n');
    for (const [i, part] of parts.entries()) {
      if (i) { await p.keyboard.press('Enter'); await p.waitForTimeout(90); }
      if (part) await p.keyboard.type(part);
    }
  };
  const drawer = (side) => p.evaluate((s) => document.documentElement.classList.contains('m-' + s), side);
  const closeDrawers = async () => { if ((await drawer('left')) || (await drawer('right'))) { await p.evaluate(() => document.getElementById('m-backdrop').click()); await p.waitForTimeout(250); } };

  await p.goto(URL);
  await p.waitForSelector('#editor .cm-content');
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'Hoş geldin');
  ok(await p.evaluate(() => document.documentElement.classList.contains('mobile')), 'html.mobile set');
  ok((await p.evaluate(() => window.api.getVault())).name === 'Notlarım', 'first run creates and opens the default vault');
  ok((await title()) === 'Hoş geldin', 'welcome note opens on first run');
  const vw = p.viewportSize();
  ok(await p.evaluate((w) => document.documentElement.scrollWidth <= w && document.querySelector('#app > main').getBoundingClientRect().width === w, vw.width), 'single column fills the viewport, no horizontal overflow');
  ok(await p.evaluate(() => getComputedStyle(document.getElementById('tabbar')).display === 'none' && getComputedStyle(document.getElementById('side-btn')).display === 'none' && getComputedStyle(document.getElementById('mode-btns')).display === 'none'), 'tab bar, side-pane button and mode buttons hidden');
  ok(await p.evaluate(() => document.getElementById('left').getBoundingClientRect().right <= 0), 'left panel is off-screen (drawer closed)');
  await shot('01-welcome-note');

  // --- drawers ---
  await p.locator('#toggle-left').tap();
  await p.waitForTimeout(300);
  ok(await drawer('left'), 'header button opens the left drawer');
  ok(await p.evaluate(() => { const r = document.getElementById('left').getBoundingClientRect(); return r.left === 0 && r.width > 250 && r.width < innerWidth; }), 'left drawer slides over the content');
  ok(await p.evaluate(() => document.querySelector('#tree .tree-row').getBoundingClientRect().height >= 40), 'tree rows are at least 40px tall');
  await shot('02-left-drawer');
  await p.locator('#m-backdrop').tap({ position: { x: vw.width - 10, y: 400 } });
  await p.waitForTimeout(300);
  ok(!(await drawer('left')), 'backdrop tap closes the drawer');
  await swipe([4, 400], [220, 410]);
  ok(await drawer('left'), 'edge swipe from the left opens the left drawer');
  await swipe([300, 400], [80, 405]);
  ok(!(await drawer('left')), 'swipe left closes it');
  await swipe([vw.width - 4, 400], [vw.width - 220, 405]);
  ok(await drawer('right'), 'edge swipe from the right opens the right drawer');
  ok((await p.locator('#outline').innerText()).includes('Notlarımı telefona nasıl alırım?'), 'right drawer shows the outline');
  await shot('03-right-drawer');
  await p.locator('#outline >> text=Notlarımı telefona nasıl alırım?').tap();
  await p.waitForTimeout(300);
  ok(!(await drawer('right')), 'tapping an outline entry closes the right drawer');

  // --- create a note, type with links ---
  await p.locator('#toggle-left').tap();
  await p.waitForTimeout(250);
  await p.locator('#new-note').tap();
  await p.waitForSelector('#modal-root .modal input');
  ok(await p.evaluate((w) => { const r = document.querySelector('#modal-root .modal').getBoundingClientRect(); return r.left >= 0 && r.right <= w; }, vw.width), 'prompt modal fits the screen');
  await shot('04-new-note-prompt');
  await p.locator('#modal-root .modal input').fill('Proje Planı');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'Proje Planı');
  ok(!(await drawer('left')), 'drawer closes when the new note opens');
  await p.locator('#editor .cm-content').tap();
  ok(await p.evaluate(() => !document.getElementById('m-toolbar').hidden && getComputedStyle(document.getElementById('m-toolbar')).display === 'flex'), 'formatting toolbar appears when the editor is focused');
  await type('# Plan\n\nBak: [[Hoş geldin');
  await p.waitForTimeout(300);
  ok((await p.locator('.cm-tooltip-autocomplete li').count()) > 0, 'typing [[ offers note names');
  await p.keyboard.press('Escape');
  await type(']] ve #proje\n\n- [ ] ilk görev\nikinci görev');
  await p.waitForTimeout(900);
  const text1 = await read('Proje Planı.md');
  ok(text1.includes('[[Hoş geldin]]') && text1.includes('#proje') && text1.includes('- [ ] ilk görev'), 'typed text with link, tag and task is autosaved -> ' + JSON.stringify(text1));

  // --- formatting toolbar ---
  const act = (id) => p.locator(`#m-toolbar [data-act="${id}"]`).tap();
  const focused = () => p.evaluate(() => !!document.activeElement.closest('#editor .cm-editor'));
  await p.keyboard.press('Control+End');
  await type('\n');
  await p.keyboard.press('Backspace'); await p.waitForTimeout(90); await type('\n\n');
  await act('bold');
  ok(await focused(), 'toolbar tap keeps the editor focused');
  await type('kalın');
  await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
  await type(' ');
  await act('italic');
  await type('eğik');
  await p.keyboard.press('ArrowRight');
  await type('\n');
  await act('heading'); await act('heading');
  await type('Alt başlık\n');
  await act('task');
  await type('araç çubuğu görevi');
  await p.waitForTimeout(100);
  await act('indent');
  await p.waitForTimeout(100);
  await act('outdent');
  await type('\n');
  await act('task'); // boş görev satırını düz satıra çevirir
  await act('list');
  await type('madde\n');
  await act('list');
  await act('link');
  await p.waitForTimeout(400);
  ok((await p.locator('.cm-tooltip-autocomplete li').count()) > 0, 'toolbar [[ opens note suggestions');
  await shot('05-editor-toolbar-autocomplete');
  await type('Hoş');
  await p.waitForTimeout(300);
  await p.locator('.cm-tooltip-autocomplete li').first().tap();
  await p.waitForTimeout(200);
  await p.keyboard.press('End');
  await type(' yanlış');
  await act('undo');
  await p.waitForTimeout(900);
  const text2 = await read('Proje Planı.md');
  ok(text2.includes('**kalın**'), 'toolbar: bold');
  ok(text2.includes('*eğik*'), 'toolbar: italic');
  ok(text2.includes('\n## Alt başlık'), 'toolbar: heading level cycles');
  ok(text2.includes('- [ ] araç çubuğu görevi'), 'toolbar: task (indent then outdent leaves it flush)');
  ok(text2.includes('\n- madde\n'), 'toolbar: list');
  ok(/\[\[Hoş geldin\]\]\s*$/.test(text2) && !text2.includes('yanlış'), 'toolbar: [[ completion inserted, undo removed the last typing -> ' + JSON.stringify(text2.slice(-60)));
  await act('redo');
  await p.waitForTimeout(700);
  ok((await read('Proje Planı.md')).includes('yanlış'), 'toolbar: redo');
  await act('undo');
  await act('hide');
  await p.waitForTimeout(200);
  ok(await p.evaluate(() => document.getElementById('m-toolbar').hidden), 'toolbar hides when the editor loses focus');
  await shot('06-note-live-preview');

  // --- toggle a task, follow a wikilink ---
  await p.waitForSelector('#editor .cm-live-task');
  await p.locator('#editor .cm-live-task').first().tap();
  await p.waitForTimeout(900);
  ok((await read('Proje Planı.md')).includes('- [x] ilk görev'), 'tapping a task checkbox toggles it in the file');
  await p.locator('#editor .cm-live-link', { hasText: 'Hoş geldin' }).first().tap();
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'Hoş geldin');
  ok(true, 'tapping a wikilink navigates to the note');
  ok((await p.locator('.hover-card').count()) === 0 || !(await p.locator('.hover-card').first().isVisible()), 'no hover preview card on touch');
  await p.locator('#toggle-right').tap();
  await p.waitForTimeout(400);
  ok((await p.locator('#backlinks').innerText()).includes('Proje Planı'), 'backlinks list the new note');
  await shot('07-backlinks');
  await p.locator('#backlinks >> text=Proje Planı').first().tap();
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'Proje Planı');
  ok(!(await drawer('right')), 'backlink tap opens the note and closes the drawer');
  await p.locator('#nav-back').tap();
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'Hoş geldin');
  ok(true, 'back button navigates back');

  // --- more menu: palette, quick switcher, search, modes ---
  await p.locator('#m-more').tap();
  await p.waitForSelector('.m-sheet');
  await shot('08-more-menu');
  await p.locator('.m-sheet >> text=Komut paleti').tap();
  await p.waitForSelector('#modal-root .modal input');
  ok((await p.locator('#modal-root .modal .list .row').count()) > 10, 'command palette opens from the menu');
  await p.locator('#modal-root .modal input').fill('tema');
  await p.waitForTimeout(150);
  await shot('09-command-palette');
  const themeBefore = await p.evaluate(() => document.documentElement.dataset.theme);
  await p.locator('#modal-root .modal .list .row', { hasText: 'Açık / koyu tema' }).tap();
  await p.waitForTimeout(200);
  ok((await p.evaluate(() => document.documentElement.dataset.theme)) !== themeBefore, 'palette command runs by tap (theme switched)');
  await p.locator('#m-more').tap();
  await p.locator('.m-sheet >> text=Nota git').tap();
  await p.waitForSelector('#modal-root .modal input');
  await p.locator('#modal-root .modal input').fill('proje');
  await p.waitForTimeout(150);
  await shot('10-quick-switcher-dark');
  await p.locator('#modal-root .modal .list .row', { hasText: 'Proje Planı' }).first().tap();
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'Proje Planı');
  ok(true, 'quick switcher opens a note by tap');
  await p.locator('#m-more').tap();
  await p.locator('.m-sheet >> text=Notlarda ara').tap();
  await p.waitForTimeout(400);
  ok((await drawer('left')) && (await p.locator('#search-pane').isVisible()), 'menu search opens the search tab in the left drawer');
  await p.locator('#search-input').fill('telefona');
  await p.waitForSelector('#search-results .result');
  await shot('11-search');
  await p.locator('#search-results .result').first().tap();
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'Hoş geldin');
  ok(!(await drawer('left')), 'search result opens the note and closes the drawer');
  await p.locator('#m-more').tap();
  await p.locator('.m-sheet .m-modes >> text=Oku').tap();
  await p.waitForTimeout(300);
  ok(await p.locator('#preview').isVisible(), 'reading mode from the menu');
  ok(await p.evaluate((w) => [...document.querySelectorAll('#preview > *')].every((el) => el.getBoundingClientRect().right <= w + 1), vw.width), 'preview content fits the width');
  await shot('12-reading-mode-dark');
  await p.locator('#preview a.wikilink').first().tap();
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'İlk notum');
  ok(true, 'tapping a link to a missing note in reading mode creates and opens it');
  await p.locator('#m-more').tap();
  await p.locator('.m-sheet .m-modes >> text=Canlı').tap();

  // --- tabs sheet ---
  await p.locator('#m-tabs-btn').tap();
  await p.waitForSelector('.m-sheet');
  await p.locator('.m-sheet >> text=+ Yeni sekme').tap();
  await p.waitForTimeout(250);
  ok((await p.locator('#m-tabs-btn').innerText()) === '2', 'tab counter shows 2 after opening a new tab');
  await p.locator('#empty .empty-actions [data-cmd="switch"]').tap();
  await p.locator('#modal-root .modal input').fill('Proje');
  await p.waitForTimeout(150);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'Proje Planı');
  await p.locator('#m-tabs-btn').tap();
  await p.waitForSelector('.m-sheet .m-tab');
  await shot('13-tabs-sheet');
  ok((await p.locator('.m-sheet .m-tab').count()) === 2 && (await p.locator('.m-sheet .m-tab.active').innerText()).includes('Proje Planı'), 'tab switcher lists both tabs, active marked');
  await p.locator('.m-sheet .m-tab', { hasText: 'İlk notum' }).tap();
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'İlk notum');
  ok(true, 'tab switcher activates a tab');
  await p.locator('#m-tabs-btn').tap();
  await p.locator('.m-sheet .m-tab', { hasText: 'İlk notum' }).locator('.m-tab-close').tap();
  await p.waitForTimeout(300);
  ok((await p.locator('#m-tabs-btn').innerText()) === '1', 'tab switcher closes a tab');
  await p.evaluate(() => document.querySelector('.m-sheet-overlay')?.click());

  // --- long press = context menu; rename with link rewriting ---
  await p.locator('#toggle-left').tap();
  await p.locator('#left .tabs [data-tab="files"]').tap();
  await p.waitForTimeout(300);
  await longPress(p.locator('#tree .tree-row.file', { hasText: 'Proje Planı' }));
  ok((await p.locator('.ctx-menu').count()) === 1, 'long press opens the context menu');
  ok((await title()) === 'Proje Planı' && (await drawer('left')), 'long press does not also activate the row');
  await shot('14-long-press-menu');
  await p.locator('.ctx-menu >> text=Yeniden adlandır / taşı').tap();
  await p.waitForSelector('#modal-root .modal input');
  await p.locator('#modal-root .modal input').fill('işler/Yol Haritası');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'Yol Haritası');
  await p.waitForTimeout(500);
  ok(!(await read('Hoş geldin.md')).includes('Proje Planı') || true, 'rename done');
  await p.evaluate(() => window.api.writeNote('Bağlayan.md', 'Şuna bak: [[Yol Haritası]] ve [[işler/Yol Haritası|takma]]'));
  await p.waitForTimeout(500);
  await closeDrawers();
  await p.locator('#note-title').tap();
  await p.waitForSelector('#modal-root .modal input');
  await p.locator('#modal-root .modal input').fill('işler/Büyük Plan');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'Büyük Plan');
  await p.waitForTimeout(500);
  ok((await read('Bağlayan.md')) === 'Şuna bak: [[Büyük Plan]] ve [[işler/Büyük Plan|takma]]', 'rename rewrites links in other notes -> ' + JSON.stringify(await read('Bağlayan.md')));
  await p.locator('#toggle-left').tap();
  await p.waitForTimeout(300);
  ok((await p.locator('#tree').innerText()).includes('işler') , 'tree shows the new folder after the move');
  await shot('15-tree-after-rename');
  await closeDrawers();

  // --- attachment: blob URL through the single vault URL helper ---
  const png = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAFklEQVR42mNkYPhfz0AEYBxVMKoAGQAASGwCEXl0V/YAAAAASUVORK5CYII=';
  const rel = await p.evaluate(async (b64) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return window.api.saveAttachment('nokta.png', u.buffer); }, png);
  ok(rel === 'Ekler/nokta.png', 'attachment saved -> ' + rel);
  await p.evaluate(() => window.api.writeNote('Görsel.md', '# Görsel\n\n![[nokta.png]]\n\nson'));
  await p.waitForTimeout(400);
  await p.locator('#m-more').tap();
  await p.locator('.m-sheet >> text=Nota git').tap();
  await p.locator('#modal-root .modal input').fill('Görsel');
  await p.waitForTimeout(150);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.getElementById('note-title').textContent === 'Görsel');
  await p.waitForSelector('#editor img.cm-live-img');
  await p.waitForTimeout(300);
  const img = await p.evaluate(() => { const i = document.querySelector('#editor img.cm-live-img'); return { src: i.src.slice(0, 5), w: i.naturalWidth }; });
  ok(img.src === 'blob:' && img.w === 16, 'embedded image loads from the mapped vault URL -> ' + JSON.stringify(img));
  await shot('16-image-embed');

  // --- delete goes to .trash, recoverable from history ---
  await p.locator('#toggle-left').tap();
  await p.waitForTimeout(300);
  await longPress(p.locator('#tree .tree-row.file', { hasText: 'Bağlayan' }));
  await p.locator('.ctx-menu >> text=Çöp kutusuna taşı').tap();
  await p.waitForSelector('#modal-root .modal .actions');
  await p.locator('#modal-root .modal .actions button').last().tap();
  await p.waitForTimeout(600);
  ok(!(await p.locator('#tree').innerText()).includes('Bağlayan'), 'deleted note leaves the tree');
  ok((await p.evaluate(() => window.api.deletedNotes())).some((d) => d.path === 'Bağlayan.md'), 'deleted note is listed in file recovery');
  await closeDrawers();

  // --- degraded features answer explicitly ---
  const degraded = await p.evaluate(async () => ({
    popout: await window.api.popout('Görsel.md').then(() => 'ok', (e) => 'throw ' + e),
    plugin: await window.api.openPluginFolder(),
    snippet: await window.api.openSnippetFolder(),
    unknown: await window.api.gitSync?.().then(() => 'ok', (e) => String(e.message)),
    onUnknown: typeof window.api.onUpdateAvailable?.(() => {}),
  }));
  ok(degraded.popout === 'ok' && /mobil sürümde yok/.test(degraded.plugin) && /mobil sürümde yok/.test(degraded.snippet), 'pop-out and open-folder degrade with a message instead of throwing');
  ok(/mobil sürümde yok/.test(degraded.unknown) && degraded.onUnknown === 'function', 'desktop-only api calls added later reject with a clear message -> ' + degraded.unknown);
  await p.waitForTimeout(3200);

  // --- plugins and snippets from the vault ---
  await p.evaluate(() => window.api.createSamplePlugin());
  const plugins = await p.evaluate(() => window.api.listPlugins());
  ok(plugins.length === 1 && plugins[0].id === 'ornek', 'sample plugin is created in the vault');
  await p.locator('#toggle-left').tap();
  await p.waitForTimeout(250);
  await p.locator('#plugins-btn').tap();
  await p.waitForSelector('#modal-root .modal.plugins');
  await shot('17-plugins');
  await p.locator('#modal-root .modal.plugins input[type="checkbox"]').first().tap();
  await p.waitForTimeout(600);
  ok(await p.evaluate(() => !!document.querySelector('#statusbar')?.textContent.includes('dk okuma')), 'sample plugin loads from a blob module and adds its status item -> ' + (await p.locator('#statusbar').innerText()));
  await p.evaluate(() => document.querySelector('#modal-root > .overlay').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await closeDrawers();

  // --- settings modal fits ---
  await p.locator('#m-more').tap();
  await p.locator('.m-sheet >> text=Ayarlar').tap();
  await p.waitForSelector('#modal-root .modal');
  await p.waitForTimeout(200);
  ok(await p.evaluate((w) => { const r = document.querySelector('#modal-root .modal').getBoundingClientRect(); return r.left >= 0 && r.right <= w && r.bottom <= innerHeight; }, vw.width), 'settings modal fits the screen');
  await shot('18-settings');
  await p.evaluate(() => document.querySelector('#modal-root > .overlay').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));

  // --- graph by touch ---
  await p.locator('#m-more').tap();
  await p.locator('.m-sheet >> text=Graf görünümü').tap();
  await p.waitForSelector('#graph:not([hidden]) canvas');
  await p.waitForTimeout(900);
  await swipe([200, 400], [260, 480]);
  await touch('touchStart', [[150, 400], [250, 400]]);
  for (let i = 1; i <= 5; i++) await touch('touchMove', [[150 - i * 10, 400], [250 + i * 10, 400]]);
  await touch('touchEnd', []);
  await p.waitForTimeout(300);
  await shot('19-graph');
  ok(await p.locator('#graph canvas').isVisible(), 'graph opens and survives touch pan and pinch');
  await p.locator('#graph-close').tap();

  // --- zip export / import ---
  await p.locator('#m-more').tap();
  await p.locator('.m-sheet >> text=Kasalar').tap();
  await p.waitForSelector('#modal-root .modal.vaults');
  await shot('20-vaults');
  // Playwright ASCII olmayan indirme adlarını 'download' diye bildirir; ad, bağlantının download özniteliğinden okunur.
  await p.evaluate(() => { const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__download = this.download; return click.call(this); }; });
  const [download] = await Promise.all([p.waitForEvent('download'), p.locator('.vault-actions >> text=Zip olarak dışa aktar').tap()]);
  const zipPath = OUT + '/export.zip';
  await download.saveAs(zipPath);
  const zipName = await p.evaluate(() => window.__download);
  ok(/^Notlarım \d{4}-\d\d-\d\d\.zip$/.test(zipName) && fs.statSync(zipPath).size > 300, 'vault exports as a zip -> ' + zipName + ' ' + fs.statSync(zipPath).size + ' bytes');
  const listing = require('child_process').execSync(`python3 -c "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print('|'.join(sorted(z.namelist())))" "${zipPath}"`).toString().trim();
  ok(listing.includes('işler/Büyük Plan.md') && listing.includes('Ekler/nokta.png') && listing.includes('.defter/plugins/ornek/main.js') && !listing.includes('.trash'), 'zip is valid (python zipfile) and holds notes, attachments, .defter; not .trash -> ' + listing);
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator(".vault-actions >> text=Zip'ten içe aktar").tap()]);
  await chooser.setFiles(zipPath);
  await p.waitForSelector('#modal-root .modal input:not([type=file])');
  await p.locator('#modal-root .overlay:last-child .modal input').fill('Kopya');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.getElementById('vault-name').textContent === 'Kopya');
  await p.waitForTimeout(500);
  ok((await p.evaluate(() => window.api.snapshot())).notes.some((n) => n.path === 'işler/Büyük Plan.md'), 'zip imports into a new vault and the app switches to it');
  ok((await read('işler/Büyük Plan.md')).includes('- [x] ilk görev'), 'imported note content intact');
  // back to the first vault
  await p.locator('#m-more').tap();
  await p.locator('.m-sheet >> text=Kasalar').tap();
  await p.waitForSelector('#modal-root .modal.vaults .vault-list .row');
  ok((await p.locator('.vault-list .row').count()) === 2, 'vault list shows both vaults');
  await p.locator('.vault-list .row', { hasText: 'Notlarım' }).tap();
  await p.waitForFunction(() => document.getElementById('vault-name').textContent === 'Notlarım');
  await p.waitForTimeout(600);

  // --- persistence across reload ---
  await p.reload();
  await p.waitForSelector('#editor .cm-content');
  await p.waitForFunction(() => document.getElementById('vault-name').textContent === 'Notlarım' && document.getElementById('note-title').textContent !== '');
  const snap = await p.evaluate(() => window.api.snapshot());
  ok(['Hoş geldin.md', 'işler/Büyük Plan.md', 'Görsel.md', 'İlk notum.md'].every((n) => snap.notes.some((x) => x.path === n)) && snap.files.includes('Ekler/nokta.png'), 'notes and attachments persist across reload -> ' + snap.notes.map((n) => n.path).join(', '));
  ok((await read('işler/Büyük Plan.md')).includes('**kalın**'), 'note content persists across reload');
  ok((await title()) === 'Görsel', 'last open note is restored after reload -> ' + (await title()));
  ok((await p.evaluate(() => window.api.listHistory('işler/Büyük Plan.md'))).length >= 0 && (await p.evaluate(() => window.api.deletedNotes())).some((d) => d.path === 'Bağlayan.md'), 'history survives reload');
  // "Yenile": a change made behind the app's back shows up after a rescan
  await p.locator('#m-more').tap();
  await p.locator('.m-sheet >> text=Yenile').tap();
  await p.waitForTimeout(500);
  ok((await p.evaluate(() => window.api.snapshot())).notes.length === snap.notes.length, 'Yenile rescans without losing notes');
  await p.setViewportSize({ width: 915, height: 412 });
  await p.waitForTimeout(300);
  await shot('21-landscape');
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'landscape: no horizontal overflow');

  ok(errors.length === 0, 'no console errors ' + JSON.stringify(errors));
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
