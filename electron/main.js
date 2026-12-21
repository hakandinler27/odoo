import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSamplePlugin, listPlugins, pluginDir, servePlugin } from './plugins.js';
import { listSnippets, snippetDir } from './snippets.js';
import { readData, writeData } from './data.js';
import { isStreamedPath } from '../shared/media.js';
import { serveFile } from './serve.js';
import { Vault } from './vault.js';

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const here = import.meta.dirname;

// Kasadaki görselleri arayüze güvenli biçimde sunmak için özel şema.
// stream: <video>/<audio> bu şemadan akış (Range istekleriyle sarma) yapabilsin.
protocol.registerSchemesAsPrivileged([
  { scheme: 'vault-file', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  // Eklenti kodu bu şemadan ES modülü olarak yüklenir (sayfadan farklı köken olduğu için CORS gerekir).
  { scheme: 'defter-plugin', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

/** @type {BrowserWindow | null} */
let win = null;
/** @type {Vault | null} */
let vault = null;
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
  if (!stat.isDirectory()) throw new Error('Klasör değil');
  await vault?.close();
  vault = await new Vault(root).open();
  vault.on('changed', (paths) => win?.webContents.send('vault:changed', paths));
  return vaultInfo();
}

const vaultInfo = () => (vault ? { root: vault.root, name: vault.name } : null);

function requireVault() {
  if (!vault) throw new Error('Açık kasa yok');
  return vault;
}

function registerIpc() {
  const handle = (channel, fn) => ipcMain.handle(channel, (_e, ...args) => fn(...args));

  handle('vault:get', vaultInfo);
  handle('vault:choose', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Kasa klasörünü seç',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const info = await openVault(res.filePaths[0]);
    await writeConfig({ vaultPath: res.filePaths[0] });
    return info;
  });
  handle('vault:snapshot', () => requireVault().snapshot());

  handle('note:read', (rel) => requireVault().read(rel));
  handle('note:write', (rel, content) => requireVault().write(rel, String(content)));
  handle('note:create', (rel, content) => requireVault().create(rel, content ?? ''));
  handle('folder:create', (rel) => requireVault().mkdir(rel));
  handle('attachment:save', (name, bytes, dir) => {
    const data = Buffer.from(bytes);
    if (data.length > 500 * 1024 * 1024) throw new Error('Dosya çok büyük (en çok 500 MB)');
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
  handle('export:pdf', async (name) => {
    const clean = String(name ?? '').replace(/[\\/:*?"<>|]/g, ' ').trim() || 'not';
    const dir = (await readConfig()).exportDir || app.getPath('documents');
    const res = await dialog.showSaveDialog(win, {
      title: 'PDF olarak dışa aktar',
      defaultPath: path.join(dir, clean + '.pdf'),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return null;
    const data = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.75, bottom: 0.8, left: 0.75, right: 0.75 }, // inç
      generateTaggedPDF: true,
      generateDocumentOutline: true,
    });
    await fs.writeFile(res.filePath, data);
    lastExport = res.filePath;
    await writeConfig({ exportDir: path.dirname(res.filePath) }).catch(() => {});
    return res.filePath;
  });
  // Yalnızca az önce dışa aktarılan dosya açılabilir; arayüz keyfi bir yol veremez.
  handle('export:open', () => (lastExport ? shell.openPath(lastExport) : 'Dosya yok'));
  handle(
    'export:print',
    () =>
      new Promise((resolve) => {
        win.webContents.print({ printBackground: true }, (ok, reason) => resolve({ ok, reason: reason ?? '' }));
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

  handle('shell:openExternal', (url) => {
    if (/^(https?|mailto):/i.test(url)) return shell.openExternal(url);
  });
  handle('shell:openFile', (rel) => shell.openPath(requireVault().abs(rel)));
  // Yer imleri ve çalışma alanları: .defter/ altındaki sabit adlı JSON dosyaları (electron/data.js).
  handle('data:read', (name) => readData(requireVault().root, String(name)));
  handle('data:write', (name, value) => writeData(requireVault().root, String(name), value));
  handle('snippets:list', () => listSnippets(requireVault().root));
  handle('snippets:openFolder', async () => {
    const dir = snippetDir(requireVault().root);
    await fs.mkdir(dir, { recursive: true });
    return shell.openPath(dir);
  });
}

function registerProtocol() {
  protocol.handle('defter-plugin', (request) =>
    vault ? servePlugin(vault.root, request.url) : new Response('Bulunamadı', { status: 404 }),
  );
  protocol.handle('vault-file', (request) => {
    try {
      const rel = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '');
      // Ses, video ve PDF Range destekli akışla sunulur (sarma için 206 yanıtları gerekir).
      if (isStreamedPath(rel)) return serveFile(requireVault().abs(rel), request);
      return net.fetch(pathToFileURL(requireVault().abs(rel)).toString());
    } catch {
      return new Response('Bulunamadı', { status: 404 });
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
      label: 'Düzen',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      ],
    },
    {
      label: 'Görünüm',
      submenu: [
        { role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { label: 'Pencere', submenu: [{ role: 'minimize' }, ...(isMac ? [] : [{ role: 'quit' }])] },
  ]);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    backgroundColor: '#1e1f22',
    title: 'Defter',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      plugins: true, // Chromium'un yerleşik PDF görüntüleyicisi (gömülü PDF'ler) için.
    },
  });
  // Arayüz hiçbir zaman başka bir sayfaya gitmesin; dış bağlantılar tarayıcıda açılır.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (!DEV_URL || !url.startsWith(DEV_URL)) e.preventDefault();
  });
  win.on('closed', () => (win = null));

  if (DEV_URL) win.loadURL(DEV_URL);
  else win.loadFile(path.join(here, '..', 'dist', 'index.html'));
}

app.whenReady().then(async () => {
  registerIpc();
  registerProtocol();
  Menu.setApplicationMenu(buildMenu());
  const initial = process.env.DEFTER_VAULT || (await readConfig()).vaultPath;
  if (initial) await openVault(initial).catch(() => {});
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', async () => {
  await vault?.close();
  if (process.platform !== 'darwin') app.quit();
});
