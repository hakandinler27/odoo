// Obsidian eklentileri için uyumluluk katmanının ana süreç tarafı:
//   <kasa>/.obsidian/plugins/<kimlik>/{manifest.json, main.js, styles.css, data.json}
// main.js bir CommonJS paketidir; `defter-plugin://o/<kimlik>/main.js` adresinden bir sarmalayıcı işlevin
// içinde sunulur ve arayüzde <script> olarak yüklenir (CSP'ye 'unsafe-eval' eklemek gerekmez).
// Bu dosya Electron'a doğrudan bağlı değildir (testlerde de yüklenir); ağ ve kabuk işlevleri dışarıdan verilir.
import fs from 'node:fs/promises';
import path from 'node:path';
import { L } from '../shared/i18n.js';
import { validPluginId, vaultPath } from '../shared/obsidian/util.js';

export const obsidianDir = (root) => path.join(root, '.obsidian', 'plugins');
const MAX_DATA = 16 * 1024 * 1024;
const MAX_RESPONSE = 32 * 1024 * 1024;
const readText = (file) => fs.readFile(file, 'utf8').catch(() => null);
const text = (value, max = 500) => (typeof value === 'string' ? value.slice(0, max) : '');

/**
 * Eklenti klasöründeki bir dosyanın mutlak yolu. Kimlik ve göreli yol doğrulanır: sonuç her zaman
 * `<kasa>/.obsidian/plugins/<kimlik>/` içinde kalır.
 * @param {string} root kasa kökü
 * @param {string} id eklenti kimliği (klasör adı)
 * @param {string} [rel] klasöre göre yol ('' = klasörün kendisi)
 */
export function pluginPath(root, id, rel = '') {
  if (!validPluginId(id)) throw new Error(L`Geçersiz eklenti kimliği: ${String(id)}`);
  const dir = path.join(obsidianDir(root), id);
  if (typeof rel !== 'string' || rel.includes('\0')) throw new Error(L('Geçersiz yol'));
  const file = path.resolve(dir, rel.replace(/\\/g, '/'));
  if (file !== dir && !file.startsWith(dir + path.sep)) throw new Error(L`Eklenti klasörünün dışına çıkılamaz: ${rel}`);
  return file;
}

/** Kasadaki Obsidian eklentilerini listeler (etkinleştirme arayüzün işidir; hepsi kapalı başlar). */
export async function listObsidianPlugins(root) {
  const dir = obsidianDir(root);
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isDirectory() || !validPluginId(e.name)) continue;
    const raw = await readText(path.join(dir, e.name, 'manifest.json'));
    if (raw == null) continue;
    let manifest = null;
    try {
      manifest = JSON.parse(raw);
    } catch {}
    const hasMain = await fs.stat(path.join(dir, e.name, 'main.js')).then((s) => s.isFile(), () => false);
    const m = manifest && typeof manifest === 'object' ? manifest : {};
    out.push({
      id: e.name, // Klasör adı esastır (veri yolu buna göre doğrulanır).
      manifestId: text(m.id, 120) || e.name,
      name: text(m.name, 200) || e.name,
      version: text(m.version, 40),
      author: text(m.author, 200),
      authorUrl: /^https?:\/\//i.test(m.authorUrl ?? '') ? text(m.authorUrl) : '',
      description: text(m.description, 1000),
      minAppVersion: text(m.minAppVersion, 40),
      isDesktopOnly: m.isDesktopOnly === true,
      css: (await readText(path.join(dir, e.name, 'styles.css'))) ?? '',
      error: !manifest ? L('manifest.json okunamadı') : !hasMain ? L('main.js yok') : '',
    });
  }
  return out;
}

/**
 * main.js'i CommonJS sarmalayıcısıyla döndürür. Sarmalayıcı, arayüzün tanımladığı kayıt işlevini çağırır;
 * eklenti kodu `module`, `exports`, `require` ile birlikte bir işlev gövdesi olarak çalışır.
 */
export function wrapCommonJs(id, source) {
  return `(window.__defterObsidianDefine || function () {})(${JSON.stringify(id)}, function (module, exports, require, global, process) {\n${source}\n});\n`;
}

/** `defter-plugin://o/<kimlik>/main.js` isteğini yanıtlar. */
export async function serveObsidian(root, url) {
  const missing = () => new Response(L('Bulunamadı'), { status: 404 });
  try {
    const parts = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '').split('/');
    if (parts.length !== 2 || parts[1] !== 'main.js') return missing();
    const source = await fs.readFile(pluginPath(root, parts[0], 'main.js'), 'utf8');
    return new Response(wrapCommonJs(parts[0], source), {
      headers: { 'content-type': 'text/javascript; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
    });
  } catch {
    return missing();
  }
}

/** data.json içeriği (yoksa null). */
export async function readPluginData(root, id) {
  const file = pluginPath(root, id, 'data.json');
  try {
    if ((await fs.stat(file)).size > MAX_DATA) throw new Error(L('data.json çok büyük'));
    return await fs.readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

/** data.json'u yazar (önce geçici dosyaya, sonra yerine taşıyarak). */
export async function writePluginData(root, id, content) {
  const file = pluginPath(root, id, 'data.json');
  const data = String(content ?? '');
  if (Buffer.byteLength(data) > MAX_DATA) throw new Error(L('data.json çok büyük'));
  await fs.stat(path.dirname(file)); // Klasör yoksa eklenti de yoktur.
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file);
}

/**
 * @param {{ fetch: typeof fetch, openPath(p: string): unknown, trashItem(p: string): Promise<void> }} deps
 *   Electron'dan gelen işlevler (net.fetch, shell.openPath, shell.trashItem)
 */
export function createObsidianBackend(deps) {
  /** Etkin eklentiler (arayüz bildirir); ağ istekleri yalnız bunlara açıktır. kasa kökü -> kimlikler */
  const enabled = new Map();
  const isEnabled = (root, id) => enabled.get(root)?.has(id) === true;

  /**
   * adapter yolları: kasanın içi (gizli klasörler hariç; vault.abs doğrular) ya da eklentinin kendi klasörü
   * (`.obsidian/plugins/<kimlik>/...`).
   */
  function resolve(vault, id, rel) {
    const clean = vaultPath(String(rel ?? ''));
    const own = `.obsidian/plugins/${id}`;
    if (validPluginId(id) && (clean === own || clean.startsWith(own + '/'))) return pluginPath(vault.root, id, clean.slice(own.length + 1));
    if (clean === '') return vault.root;
    return vault.abs(clean);
  }
  const bytes = (data) => {
    const buf = Buffer.from(data);
    if (buf.length > 500 * 1024 * 1024) throw new Error(L('Dosya çok büyük'));
    return buf;
  };

  const methods = {
    list: (vault) => listObsidianPlugins(vault.root),
    async openFolder(vault) {
      const dir = obsidianDir(vault.root);
      await fs.mkdir(dir, { recursive: true });
      return deps.openPath(dir);
    },
    setEnabled(vault, ids) {
      enabled.set(vault.root, new Set((Array.isArray(ids) ? ids : []).filter(validPluginId)));
    },
    readData: (vault, id) => readPluginData(vault.root, id),
    writeData: (vault, id, content) => writePluginData(vault.root, id, content),

    // ---- adapter (DataAdapter) ----
    'fs.exists': (vault, id, rel) => fs.stat(resolve(vault, id, rel)).then(() => true, () => false),
    async 'fs.stat'(vault, id, rel) {
      const st = await fs.stat(resolve(vault, id, rel)).catch(() => null);
      return st && { type: st.isDirectory() ? 'folder' : 'file', ctime: st.birthtimeMs || st.ctimeMs, mtime: st.mtimeMs, size: st.size };
    },
    async 'fs.list'(vault, id, rel) {
      const dir = resolve(vault, id, rel);
      const base = vaultPath(String(rel ?? ''));
      const files = [];
      const folders = [];
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        // Gizli adlar (kasa kökündeki .obsidian, .defter, .git ...) listelenmez; eklentinin kendi klasörü hariç.
        if ((e.name.startsWith('.') || e.name === 'node_modules') && !base.startsWith('.obsidian/plugins/')) continue;
        (e.isDirectory() ? folders : files).push(base ? `${base}/${e.name}` : e.name);
      }
      return { files, folders };
    },
    'fs.read': (vault, id, rel) => fs.readFile(resolve(vault, id, rel), 'utf8'),
    async 'fs.readBinary'(vault, id, rel) {
      const buf = await fs.readFile(resolve(vault, id, rel));
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    async 'fs.write'(vault, id, rel, data, exclusive) {
      const file = resolve(vault, id, rel);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, typeof data === 'string' ? data : bytes(data), exclusive ? { flag: 'wx' } : undefined);
    },
    'fs.append': (vault, id, rel, data) => fs.appendFile(resolve(vault, id, rel), String(data)),
    'fs.mkdir': (vault, id, rel) => fs.mkdir(resolve(vault, id, rel), { recursive: true }).then(() => {}),
    // Silme her zaman çöp kutusuna gider (kalıcı silme yok).
    async 'fs.remove'(vault, id, rel) {
      const file = resolve(vault, id, rel);
      if (file === vault.root) throw new Error(L('Kasa kökü silinemez'));
      await deps.trashItem(file);
    },
    async 'fs.rename'(vault, id, from, to) {
      const target = resolve(vault, id, to);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.rename(resolve(vault, id, from), target);
    },
    async 'fs.copy'(vault, id, from, to) {
      const target = resolve(vault, id, to);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(resolve(vault, id, from), target, fs.constants.COPYFILE_EXCL);
    },

    /** requestUrl: yalnız https ve yalnız etkin eklentiler için; yanıt gövdesi ArrayBuffer olarak döner. */
    async request(vault, id, opts) {
      if (!isEnabled(vault.root, id)) throw new Error(L('Ağ isteği yalnız etkin eklentilere açıktır'));
      const o = opts && typeof opts === 'object' ? opts : {};
      let url;
      try {
        url = new URL(String(o.url));
      } catch {
        throw new Error(L('Geçersiz adres'));
      }
      if (url.protocol !== 'https:') throw new Error(L('Yalnız https adreslerine istek yapılabilir'));
      const headers = {};
      for (const [k, v] of Object.entries(o.headers && typeof o.headers === 'object' ? o.headers : {})) headers[String(k)] = String(v);
      if (o.contentType && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = String(o.contentType);
      const method = String(o.method ?? 'GET').toUpperCase();
      const body = o.body == null || method === 'GET' || method === 'HEAD' ? undefined : typeof o.body === 'string' ? o.body : bytes(o.body);
      const res = await deps.fetch(url.toString(), { method, headers, body, redirect: 'follow', signal: AbortSignal.timeout(60_000), credentials: 'omit' });
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_RESPONSE) throw new Error(L('Yanıt çok büyük'));
      return {
        status: res.status,
        headers: Object.fromEntries(res.headers.entries()),
        body: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      };
    },
  };

  return {
    /** Arayüzden gelen tek IPC kanalı: yalnız yukarıdaki sabit yöntemler çağrılabilir. */
    call(vault, method, args) {
      if (typeof method !== 'string' || !Object.hasOwn(methods, method)) throw new Error(L`Bilinmeyen yöntem: ${String(method)}`);
      return methods[method](vault, ...(Array.isArray(args) ? args : []));
    },
    isEnabled,
  };
}
