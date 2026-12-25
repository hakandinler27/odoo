import { app, BrowserWindow, dialog, ipcMain, Menu, net, Notification, powerMonitor, protocol, safeStorage, session, shell, Tray } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSamplePlugin, listPlugins, pluginDir, servePlugin } from './plugins.js';
import { createObsidianBackend, serveObsidian } from './obsidian.js';
import { listSnippets, snippetDir } from './snippets.js';
import { readData, writeData } from './data.js';
import { isStreamedPath } from '../shared/media.js';
import { serveFile } from './serve.js';
import { initBackground } from './background.js';
import { initReminders, openState } from './reminders.js';
import { initUpdater, install as installUpdate, updateReady } from './updater.js';
import { registerGitSyncIpc } from './gitsync.js';
import { registerGitHubIpc } from './github.js';
import { registerSiteIpc } from './site.js';
import { initClipProtocol, registerClipIpc } from './clipper.js';
import { registerImportIpc } from './importer.js';
import { attachSpellMenu, setSpellcheck } from './spell.js';
import { Vault } from './vault.js';
import { L, lang, setLang, validLang } from '../shared/i18n.js';

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const here = import.meta.dirname;

// Kasadaki görselleri arayüze güvenli biçimde sunmak için özel şema.
// stream: <video>/<audio> bu şemadan akış (Range istekleriyle sarma) yapabilsin.
protocol.registerSchemesAsPrivileged([
  { scheme: 'vault-file', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  // Eklenti kodu bu şemadan ES modülü olarak yüklenir (sayfadan farklı köken olduğu için CORS gerekir).
  { scheme: 'defter-plugin', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

/** Ana pencere. Ek pencereler ("Yeni pencerede aç") `popouts` içindedir; hepsi aynı kasayı paylaşır. */
/** @type {BrowserWindow | null} */
let win = null;
/** @type {Set<BrowserWindow>} */
const popouts = new Set();
/** @type {Vault | null} */
let vault = null;
/** Hatırlatmalar (electron/reminders.js) ve arka planda çalışma (electron/background.js); uygulama hazır olunca kurulur. */
/** @type {ReturnType<typeof initReminders> | null} */
let reminders = null;
/** @type {ReturnType<typeof initBackground> | null} */
let background = null;
/** En son dışa aktarılan PDF'in yolu ("Aç" düğmesi için). */
let lastExport = null;

const configPath = () => path.join(app.getPath('userData'), 'config.json');

async function readConfig() {
  try {
    return JSON.parse(await fs.readFile(configPath(), 'utf8'));
  } catch {
    return {};
  }
}

async function writeConfig(patch) {
  const next = { ...(await readConfig()), ...patch };
  await fs.mkdir(path.dirname(configPath()), { recursive: true });
  await fs.writeFile(configPath(), JSON.stringify(next, null, 2));
}

async function openVault(root) {
  const stat = await fs.stat(root);
  if (!stat.isDirectory()) throw new Error(L('Klasör değil'));
  await vault?.close();
  vault = await new Vault(root).open();
  // Değişiklikler bütün pencerelere duyurulur: bir pencerede kaydedilen not ötekinde yenilenir.
  vault.on('changed', (paths) => broadcast('vault:changed', paths));
  reminders?.vaultOpened(vault);
  return vaultInfo();
}

function broadcast(channel, payload, except = null) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed() && w.webContents !== except) w.webContents.send(channel, payload);
  }
}

/**
 * Ek pencereleri kapatır (kasa değişmeden ya da ana pencere kapanınca). Her pencereden önce
 * kaydetmesi istenir; yanıt vermeyen pencere kısa bir süre sonra zorla kapatılır.
 */
function closePopouts() {
  return Promise.all(
    [...popouts].map(
      (w) =>
        new Promise((resolve) => {
          if (w.isDestroyed()) return resolve();
          const timer = setTimeout(() => !w.isDestroyed() && w.destroy(), 3000);
          w.once('closed', () => (clearTimeout(timer), resolve()));
          w.webContents.send('window:flush');
        }),
    ),
  );
}

const vaultInfo = () => (vault ? { root: vault.root, name: vault.name } : null);

function requireVault() {
  if (!vault) throw new Error(L('Açık kasa yok'));
  return vault;
}

function registerIpc() {
  const handle = (channel, fn) => ipcMain.handle(channel, (_e, ...args) => fn(...args));
  // Çağıran pencereyi de alan işleyiciler (pencereler, yazdırma, dışa aktarma).
  const handleFrom = (channel, fn) =>
    ipcMain.handle(channel, (e, ...args) => fn(BrowserWindow.fromWebContents(e.sender), ...args));

  handle('vault:get', vaultInfo);
  handleFrom('vault:choose', async (from) => {
    if (popouts.has(from)) throw new Error(L('Kasa yalnız ana pencereden değiştirilir'));
    const res = await dialog.showOpenDialog(from, {
      title: L('Kasa klasörünü seç'),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    await closePopouts(); // Ek pencereler eski kasaya aittir; yeni kasaya yazmasınlar diye önce kapanır.
    const info = await openVault(res.filePaths[0]);
    await writeConfig({ vaultPath: res.filePaths[0] });
    return info;
  });
  handle('vault:snapshot', () => requireVault().snapshot());

  handle('note:read', (rel) => requireVault().read(rel));
  // PDF görüntüleyici (src/pdfview.ts) dosyayı bayt olarak okur; yol denetimi abs() içindedir.
  handle('file:readBytes', (rel) => fs.readFile(requireVault().abs(String(rel))));
  handle('note:write', (rel, content, opts) => requireVault().write(rel, String(content), { decrypt: opts?.decrypt === true }));
  handle('note:create', (rel, content) => requireVault().create(rel, content ?? ''));
  handle('folder:create', (rel) => requireVault().mkdir(rel));
  handle('attachment:save', (name, bytes, dir) => {
    const data = Buffer.from(bytes);
    if (data.length > 500 * 1024 * 1024) throw new Error(L('Dosya çok büyük (en çok 500 MB)'));
    // dir: ayarlardaki ek klasörü (verilmezse kasanın varsayılanı).
    const folder = typeof dir === 'string' ? dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim() : '';
    return requireVault().saveAttachment(name, data, folder || undefined);
  });
  handle('entry:rename', (from, to) => requireVault().rename(from, to));
  handle('entry:delete', async (rel) => {
    const v = requireVault();
    await v.history.snapshotTree(rel); // Silinen notlar “Dosya kurtarma”dan geri getirilebilsin.
    await shell.trashItem(v.abs(rel));
    v.forget(rel);
  });

  handle('index:backlinks', (rel) => requireVault().index.backlinks(rel));
  handle('index:outgoing', (rel) => requireVault().index.outgoing(rel));
  handle('index:search', (q) => requireVault().index.search(String(q)));
  // Tablo görünümü (```tablo): satırlar indeksten gelir; hücre düzenleme tek bir frontmatter anahtarını yazar.
  handle('index:table', (q, counts) => requireVault().tableRows(String(q ?? ''), { counts: !!counts }));
  // Görevler (src/tasks.ts): kasadaki `- [ ]` satırları.
  handle('index:tasks', (paths) => requireVault().index.tasks(Array.isArray(paths) ? paths.map(String) : null));
  handle('note:setProperty', (rel, key, value) => requireVault().setProperty(String(rel), String(key), value));
  // Bul ve değiştir: önizleme yalnız okur; uygulama eşleşmeleri güncel içerikten yeniden hesaplar.
  handle('replace:preview', (q, replacement, caseSensitive) => {
    const plan = requireVault().index.replacePlan(q, replacement, { caseSensitive: !!caseSensitive });
    return { reason: plan.reason ?? null, notes: plan.notes.map(({ content: _content, ...rest }) => rest) };
  });
  handle('replace:apply', (q, replacement, caseSensitive, paths) =>
    requireVault().replaceAll(String(q), String(replacement), {
      caseSensitive: !!caseSensitive,
      paths: Array.isArray(paths) ? paths.map(String) : [],
    }),
  );
  // Dışa aktarma: arayüz yazdırılacak içeriği #print-root içine hazırladıktan sonra çağırır.
  handleFrom('export:pdf', async (from, name, opts) => {
    const clean = String(name ?? '').replace(/[\\/:*?"<>|]/g, ' ').trim() || 'not';
    const dir = (await readConfig()).exportDir || app.getPath('documents');
    const res = await dialog.showSaveDialog(from, {
      title: L('PDF olarak dışa aktar'),
      defaultPath: path.join(dir, clean + '.pdf'),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return null;
    const data = await from.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.75, bottom: 0.8, left: 0.75, right: 0.75 }, // inç
      generateTaggedPDF: true,
      generateDocumentOutline: true,
      // Sunum slaytları (src/slides.ts): sayfa 1280×720 px, yani slaytın kendisi.
      ...(opts?.slides ? { pageSize: { width: 1280 / 96, height: 720 / 96 }, margins: { top: 0, bottom: 0, left: 0, right: 0 } } : {}),
    });
    await fs.writeFile(res.filePath, data);
    lastExport = res.filePath;
    await writeConfig({ exportDir: path.dirname(res.filePath) }).catch(() => {});
    return res.filePath;
  });
  // Yalnızca az önce dışa aktarılan dosya açılabilir; arayüz keyfi bir yol veremez.
  handle('export:open', () => (lastExport ? shell.openPath(lastExport) : L('Dosya yok')));
  handleFrom(
    'export:print',
    (from) =>
      new Promise((resolve) => {
        from.webContents.print({ printBackground: true }, (ok, reason) => resolve({ ok, reason: reason ?? '' }));
      }),
  );
  handle('index:graph', () => requireVault().index.graph());
  handle('index:unlinked', (rel) => requireVault().index.unlinkedMentions(rel));
  handle('index:linkMention', (rel, line, start, end, text, link) =>
    requireVault().linkMention(rel, line, start, end, text, link),
  );

  handle('history:list', (rel) => requireVault().history.list(String(rel)));
  handle('history:read', (rel, id) => requireVault().history.read(String(rel), String(id)));
  handle('history:deleted', () => requireVault().history.deleted());
  handle('history:snapshot', (rel, content) => requireVault().history.snapshot(String(rel), String(content)));
  handle('history:remove', (rel) => requireVault().history.remove(String(rel)));

  handle('plugins:list', () => listPlugins(requireVault().root));
  handle('plugins:createSample', () => createSamplePlugin(requireVault().root));
  handle('plugins:openFolder', async () => {
    const dir = pluginDir(requireVault().root);
    await fs.mkdir(dir, { recursive: true });
    return shell.openPath(dir);
  });

  // Obsidian eklentileri (uyumluluk katmanı): tek kanal, sabit yöntem listesi (electron/obsidian.js).
  const obsidian = createObsidianBackend({ fetch: (url, init) => net.fetch(url, init), openPath: (p) => shell.openPath(p), trashItem: (p) => shell.trashItem(p) });
  handle('obsidian:call', (method, ...args) => obsidian.call(requireVault(), method, args));

  // Yazım denetimi (electron/spell.js): ayar arayüzdedir; açılışta ve değişince bildirilir.
  handleFrom('spell:set', (from, enabled) => setSpellcheck(from.webContents.session, enabled));

  handle('app:setLanguage', async (next) => {
    if (validLang(next) === lang()) return;
    setLang(next);
    Menu.setApplicationMenu(buildMenu());
    background?.refresh();
    await writeConfig({ language: lang() });
  });
  handle('shell:openExternal', (url) => {
    if (/^(https?|mailto):/i.test(url)) return shell.openExternal(url);
  });
  handle('shell:openFile', (rel) => shell.openPath(requireVault().abs(rel)));
  // Yer imleri ve çalışma alanları: .defter/ altındaki sabit adlı JSON dosyaları (electron/data.js).
  handle('data:read', (name) => readData(requireVault().root, String(name)));
  // Yazılan dosya öteki pencerelere duyurulur ki eski listeyle üzerine yazmasınlar.
  ipcMain.handle('data:write', async (e, name, value) => {
    await writeData(requireVault().root, String(name), value);
    broadcast('data:changed', String(name), e.sender);
  });
  // "Yeni pencerede aç": aynı kasada yalnız bu dosyayı gösteren ek pencere.
  handle('window:popout', (rel) => {
    const v = requireVault();
    v.abs(String(rel)); // Kasa dışına çıkan yol burada reddedilir.
    createWindow(String(rel));
  });
  // Ek pencere kaydetmesini bitirince kendini kapattırır (closePopouts).
  handleFrom('window:close', (from) => {
    if (popouts.has(from)) from.destroy();
  });
  // Git ile eşitleme (electron/gitsync.js): kasa başına tek kilit; birleştirmeden önce pencereler kaydeder.
  // GitHub ile eşitleme (electron/github.js): git kurulu olmadan. İkisi aynı kasada birlikte çalışmaz; her biri ötekine sorar.
  // DEFTER_TEST_GITHUB_API yalnız uçtan uca sınama içindir ve paketlenmiş uygulamada okunmaz.
  let github = null;
  const git = registerGitSyncIpc({
    ipcMain, getRoot: () => vault?.root ?? null, windows: () => BrowserWindow.getAllWindows(), broadcast,
    otherMethod: async () => !!(await github?.active()),
  });
  github = registerGitHubIpc({
    ipcMain, safeStorage, broadcast, git, fetch: (url, init) => net.fetch(url, init), getVault: () => vault,
    dir: path.join(app.getPath('userData'), 'github'), testApi: app.isPackaged ? null : process.env.DEFTER_TEST_GITHUB_API || null,
  });
  // Web sitesi olarak dışa aktarma (electron/site.js): site:chooseFolder, site:begin, site:write, site:copy, site:finish, site:open.
  registerSiteIpc({ ipcMain, dialog, shell, BrowserWindow, readConfig, writeConfig, requireVault, documents: () => app.getPath('documents') });
  // İçe aktarma (electron/importer.js) ve web sayfası kaydetme (electron/clipper.js). DEFTER_TEST_CLIP_ALLOW yalnız uçtan
  // uca sınama içindir: ortam değişkenidir (bağlantı, arayüz ya da kasa ayarlayamaz) ve paketlenmiş uygulamada okunmaz.
  registerImportIpc({ ipcMain, dialog, BrowserWindow, requireVault });
  registerClipIpc({ ipcMain, requireVault, testAllow: app.isPackaged ? null : process.env.DEFTER_TEST_CLIP_ALLOW || null });
  handle('snippets:list', () => listSnippets(requireVault().root));
  handle('snippets:openFolder', async () => {
    const dir = snippetDir(requireVault().root);
    await fs.mkdir(dir, { recursive: true });
    return shell.openPath(dir);
  });
}

function registerProtocol() {
  protocol.handle('defter-plugin', (request) =>
    // `o` sunucusu: Obsidian eklentisinin CommonJS sarmalayıcısıyla sunulan main.js'i.
    !vault
      ? new Response(L('Bulunamadı'), { status: 404 })
      : new URL(request.url).hostname === 'o'
        ? serveObsidian(vault.root, request.url)
        : servePlugin(vault.root, request.url),
  );
  protocol.handle('vault-file', (request) => {
    try {
      const rel = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '');
      // Ses, video ve PDF Range destekli akışla sunulur (sarma için 206 yanıtları gerekir).
      if (isStreamedPath(rel)) return serveFile(requireVault().abs(rel), request);
      return net.fetch(pathToFileURL(requireVault().abs(rel)).toString());
    } catch {
      return new Response(L('Bulunamadı'), { status: 404 });
    }
  });
}

// Varsayılan menüdeki Ctrl+W pencereyi kapatır; sekme kapatma kısayolu arayüzde kalsın diye
// menüyü kendimiz kuruyoruz (pano ve yakınlaştırma kısayolları roller üzerinden çalışmaya devam eder).
function buildMenu() {
  const isMac = process.platform === 'darwin';
  return Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: L('Düzen@@menü'),
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      ],
    },
    {
      label: L('Görünüm@@menü'),
      submenu: [
        { role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { label: L('Pencere'), submenu: [{ role: 'minimize' }, ...(isMac ? [] : [{ role: 'quit' }])] },
  ]);
}

/** Ana pencereyi öne getirir (gizliyse gösterir, yoksa açar). */
function showWindow() {
  const w = win && !win.isDestroyed() ? win : createWindow();
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  return w;
}

/**
 * Hatırlatmalar ve arka planda çalışma. Arka plan yalnız Windows'ta vardır; DEFTER_TEST_BACKGROUND başka sistemlerde uçtan
 * uca sınama içindir ve paketlenmiş uygulamada okunmaz.
 */
function initBackgroundWork() {
  const state = openState(path.join(app.getPath('userData'), 'reminders.json'));
  const common = { ipcMain, state, getWindow: () => win, showWindow };
  reminders = initReminders({ ...common, Notification, powerMonitor, shell, getVault: () => vault, changed: () => background?.refresh() });
  const supported = process.platform === 'win32' || (!app.isPackaged && !!process.env.DEFTER_TEST_BACKGROUND);
  background = initBackground({
    ...common, app, Menu, Tray, dialog, supported, closePopouts,
    send: reminders.send,
    flush: () => reminders?.timer.flush(),
    update: { ready: updateReady, install: installUpdate },
  });
  ipcMain.handle('background:supported', () => supported);
}

/** popout verilirse (kasaya göre dosya yolu) ek pencere, verilmezse ana pencere açılır; hidden: gösterilmeden. */
function createWindow(popout = null, { hidden = false } = {}) {
  const isPopout = popout != null;
  const w = new BrowserWindow({
    width: isPopout ? 860 : 1280,
    height: isPopout ? 720 : 820,
    minWidth: isPopout ? 420 : 720,
    minHeight: isPopout ? 320 : 480,
    backgroundColor: '#1e1f22',
    title: 'Onedaisy Note',
    show: !hidden,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      plugins: true, // Chromium'un yerleşik PDF görüntüleyicisi (gömülü PDF'ler) için.
    },
  });
  attachSpellMenu(w);
  // Arayüz hiçbir zaman başka bir sayfaya gitmesin; dış bağlantılar tarayıcıda açılır.
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e, url) => {
    if (url === w.webContents.getURL()) return; // Sayfanın kendini yenilemesi (dil değişimi, src/i18n.ts).
    if (!DEV_URL || !url.startsWith(DEV_URL)) e.preventDefault();
  });
  if (isPopout) {
    popouts.add(w);
    w.on('closed', () => popouts.delete(w));
  } else {
    win = w;
    reminders?.attach(w);
    background?.attach(w);
    // Ana pencere kapanınca ek pencereler de kapanır (uygulama tek pencereymiş gibi kapanır).
    w.on('closed', () => {
      win = null;
      void closePopouts();
    });
  }

  // Ek pencere hangi notu açacağını adresteki sorgudan okur (src/main.ts: POPOUT).
  const query = isPopout ? { popout: '1', note: popout } : {};
  if (DEV_URL) w.loadURL(DEV_URL + (isPopout ? '?' + new URLSearchParams(query) : ''));
  else w.loadFile(path.join(here, '..', 'dist', 'index.html'), { query });
  return w;
}

// Windows bildirimleri yalnız kurulum kısayoluyla aynı kimliği taşıyan uygulamadan gösterir (package.json: appId).
if (process.platform === 'win32') app.setAppUserModelId('local.defter.app');

// defter:// bağlantıları ve tek kopya kilidi (electron/clipper.js). İkinci kopya pencere açmadan kapanır.
const primary = initClipProtocol({
  app,
  focusWindow: () => (win ? showWindow() : null), // Uygulama henüz açılıyorsa pencere zaten gelecek.
});

app.whenReady().then(async () => {
  if (!primary) return;
  setLang((await readConfig()).language);
  registerIpc();
  setSpellcheck(session.defaultSession, false); // Arayüz ayara göre açar; kapalıyken sözlük indirilmez.
  registerProtocol();
  Menu.setApplicationMenu(buildMenu());
  initBackgroundWork();
  const initial = process.env.DEFTER_VAULT || (await readConfig()).vaultPath;
  if (initial) await openVault(initial).catch(() => {});
  createWindow(null, { hidden: background?.startHidden() });
  // Güncelleme: sürüm bilgisi her yerde; denetim yalnız kurulu Windows uygulamasında (electron/updater.js).
  void initUpdater({ broadcast, readConfig, writeConfig, beforeInstall: closePopouts, onReady: () => void background?.installHidden() }).catch(() => {});
  app.on('activate', () => {
    if (!win) createWindow();
  });
});

app.on('window-all-closed', async () => {
  reminders?.timer.stop();
  await vault?.close();
  if (process.platform !== 'darwin') app.quit();
});
