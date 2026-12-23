// Küçük bir ZIP okuyucu/yazıcı (kasa içe/dışa aktarma). Bağımlılığı yoktur: sıkıştırma için
// ortamın CompressionStream/DecompressionStream ('deflate-raw') API'sini kullanır (Chromium 103+,
// Android WebView, Node 18+). ZIP64 (4 GB üstü) ve şifreli arşivler desteklenmez.
import { L } from '../i18n.js';

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;
const UTF8_FLAG = 0x0800;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function pipe(bytes, stream) {
  const out = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
const deflate = (bytes) => pipe(bytes, new CompressionStream('deflate-raw'));
/** Açılan veri dizinde yazan boyutu aşarsa hemen durur (boyutunu gizleyen zip bombaları belleği doldurmasın). */
async function inflate(bytes, size) {
  const out = new Uint8Array(size);
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return at === size ? out : out.subarray(0, at);
    if (at + value.length > size) {
      await reader.cancel().catch(() => {});
      throw new Error(L('Arşivdeki dosya, dizinde yazan boyuttan büyük'));
    }
    out.set(value, at);
    at += value.length;
  }
}

// UTF-8 bayrağı olmayan adlar için: Türkçe Windows'un eski kod sayfası (CP857), 0x80–0xFF. i18n-ignore
const CP857 = '\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u0131\u00c4\u00c5\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u0130\u00d6\u00dc\u00f8\u00a3\u00d8\u015e\u015f\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u011e\u011f\u00bf\u00ae\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb\u2591\u2592\u2593\u2502\u2524\u00c1\u00c2\u00c0\u00a9\u2563\u2551\u2557\u255d\u00a2\u00a5\u2510\u2514\u2534\u252c\u251c\u2500\u253c\u00e3\u00c3\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u00a4\u00ba\u00aa\u00ca\u00cb\u00c8\ufffd\u00cd\u00ce\u00cf\u2518\u250c\u2588\u2584\u00a6\u00cc\u2580\u00d3\u00df\u00d4\u00d2\u00f5\u00d5\u00b5\ufffd\u00d7\u00da\u00db\u00d9\u00ec\u00ff\u00af\u00b4\u00ad\u00b1\ufffd\u00be\u00b6\u00a7\u00f7\u00b8\u00b0\u00a8\u00b7\u00b9\u00b3\u00b2\u25a0\u00a0';
function decodeName(bytes, utf8) {
  if (!utf8) {
    try {
      // Bayrak olmasa da çoğu araç UTF-8 yazar; geçerli UTF-8 ise öyle okunur.
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return [...bytes].map((b) => (b < 128 ? String.fromCharCode(b) : CP857[b - 128])).join('');
    }
  }
  return new TextDecoder().decode(bytes);
}

const dosTime = (ms) => {
  const d = new Date(ms);
  const year = Math.max(d.getFullYear(), 1980);
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
};

/**
 * @param {{ path: string, bytes?: Uint8Array, dir?: boolean, mtime?: number }[]} entries yollar `/` ayraçlı
 * @returns {Promise<Uint8Array>}
 */
export async function zip(entries) {
  const encoder = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = encoder.encode(e.dir ? e.path.replace(/\/*$/, '/') : e.path);
    const raw = e.dir ? new Uint8Array(0) : e.bytes;
    const packed = raw.length > 64 ? await deflate(raw) : raw;
    const method = packed.length < raw.length ? 8 : 0;
    const data = method ? packed : raw;
    const { time, date } = dosTime(e.mtime || Date.now());
    const head = new DataView(new ArrayBuffer(26));
    head.setUint16(0, 20, true); // gereken sürüm
    head.setUint16(2, UTF8_FLAG, true);
    head.setUint16(4, method, true);
    head.setUint16(6, time, true);
    head.setUint16(8, date, true);
    head.setUint32(10, crc32(raw), true);
    head.setUint32(14, data.length, true);
    head.setUint32(18, raw.length, true);
    head.setUint16(22, name.length, true);
    head.setUint16(24, 0, true);
    const local = new Uint8Array(4 + 26);
    new DataView(local.buffer).setUint32(0, SIG_LOCAL, true);
    local.set(new Uint8Array(head.buffer), 4);
    parts.push(local, name, data);

    const cen = new Uint8Array(46);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, SIG_CENTRAL, true);
    cv.setUint16(4, 20, true); // oluşturan sürüm
    cen.set(new Uint8Array(head.buffer), 6);
    cv.setUint32(38, e.dir ? 0x10 : 0, true); // dış öznitelikler: klasör
    cv.setUint32(42, offset, true);
    central.push(cen, name);
    offset += local.length + name.length + data.length;
  }
  const centralSize = central.reduce((n, p) => n + p.length, 0);
  if (offset + centralSize > 0xffffffff || entries.length > 0xffff) throw new Error(L('Arşiv çok büyük (ZIP64 desteklenmiyor)'));
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, SIG_END, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let at = 0;
  for (const p of [...parts, ...central, end]) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * Arşivin içindekileri listeler; `read()` çağrılınca dosya açılır (CRC denetlenir).
 * @param {Uint8Array} bytes
 * @returns {{ path: string, dir: boolean, size: number, mtime: number, read: () => Promise<Uint8Array> }[]}
 */
export function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Merkezi dizinin sonu kaydı dosyanın sonundadır (ardında en çok 64 KB yorum olabilir).
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === SIG_END) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error(L('Geçerli bir ZIP dosyası değil'));
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error(L('ZIP64 arşivleri desteklenmiyor'));
  const out = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length) throw new Error(L('ZIP dizini bozuk'));
    if (view.getUint32(at, true) !== SIG_CENTRAL) throw new Error(L('ZIP dizini bozuk'));
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const time = view.getUint16(at + 12, true);
    const date = view.getUint16(at + 14, true);
    const crc = view.getUint32(at + 16, true);
    const packedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const localAt = view.getUint32(at + 42, true);
    let path = decodeName(bytes.subarray(at + 46, at + 46 + nameLen), !!(flags & UTF8_FLAG));
    // Info-ZIP "Unicode Path" ek alanı (0x7075) varsa ad oradan alınır.
    for (let x = at + 46 + nameLen, stop = x + extraLen; x + 4 <= stop; ) {
      const id = view.getUint16(x, true);
      const len = view.getUint16(x + 2, true);
      if (id === 0x7075 && len > 5) path = new TextDecoder().decode(bytes.subarray(x + 9, x + 4 + len));
      x += 4 + len;
    }
    path = path.replace(/\\/g, '/');
    const dir = path.endsWith('/');
    const mtime = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime();
    out.push({
      path: path.replace(/^\/+|\/+$/g, ''),
      dir,
      size,
      mtime,
      async read() {
        if (flags & 1) throw new Error(L('Şifreli arşivler desteklenmiyor'));
        if (localAt + 30 > bytes.length || view.getUint32(localAt, true) !== SIG_LOCAL) throw new Error(L('ZIP kaydı bozuk'));
        const start = localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
        const packed = bytes.subarray(start, start + packedSize);
        // Sıkıştırma oranı 1032:1'i aşamaz; aşan boyut bildirimi için bellek ayrılmaz.
        if (method === 8 && size > packed.length * 1100 + 1024) throw new Error(L('ZIP kaydı bozuk'));
        const raw = method === 0 ? packed.slice() : method === 8 ? await inflate(packed, size) : null;
        if (!raw) throw new Error(L`Desteklenmeyen sıkıştırma yöntemi: ${method}`);
        if (raw.length !== size || crc32(raw) !== crc) throw new Error(L`Arşivdeki dosya bozuk: ${path}`);
        return raw;
      },
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// .defter/sync: kasanın bu cihazdaki eşitleme kimliği; başka yere kopyalanan kasa aynı cihaz sanılmasın.
const hidden = (path) => path === '.defter/sync' || path.startsWith('.defter/sync/') || path.split('/').some((part) => part.startsWith('.') && part !== '.defter');

/**
 * Kasayı ZIP'e yazar. `.defter/` (geçmiş, yer imleri, eklentiler) dahildir; öteki gizli klasörler
 * (.trash, .git, .obsidian…) dahil değildir.
 * @param {import('./fs.js').VaultFs} fs
 */
export async function exportVault(fs) {
  const entries = [];
  const walk = async (dir) => {
    const list = await fs.readdir(dir);
    if (dir && !list.length) entries.push({ path: dir, dir: true });
    for (const e of list.sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (hidden(rel) || e.name === 'node_modules') continue;
      if (e.isDir) await walk(rel);
      else if (e.isFile) entries.push({ path: rel, bytes: await fs.readBytes(rel), mtime: (await fs.stat(rel).catch(() => null))?.mtime });
    }
  };
  await walk('');
  return zip(entries);
}

/**
 * ZIP'i kasaya açar. Arşivdeki her şey tek bir üst klasörün içindeyse (klasörü sıkıştırınca öyle olur)
 * o klasör atılır. Var olan dosyaların üzerine yazılır; arşivde olmayan dosyalara dokunulmaz.
 * Kasa dışına çıkan ve gizli (`.defter` dışındaki) yollar atlanır.
 * @param {import('./fs.js').VaultFs} fs
 * @returns {Promise<{ files: number, skipped: number }>}
 */
export async function importVault(fs, bytes) {
  let entries = unzip(bytes).filter((e) => e.path && !e.path.startsWith('__MACOSX/'));
  const tops = new Set(entries.map((e) => e.path.split('/')[0]));
  const [top] = tops;
  if (tops.size === 1 && top !== '.defter' && entries.every((e) => e.path !== top || e.dir)) {
    entries = entries.map((e) => ({ ...e, path: e.path.slice(top.length + 1) })).filter((e) => e.path);
  }
  let files = 0;
  let skipped = 0;
  for (const e of entries) {
    const parts = e.path.split('/');
    if (parts.some((p) => !p || p === '.' || p === '..') || hidden(e.path) || parts.includes('node_modules')) {
      skipped++;
      continue;
    }
    if (e.dir) {
      await fs.mkdir(e.path);
      continue;
    }
    if (parts.length > 1) await fs.mkdir(parts.slice(0, -1).join('/'));
    await fs.writeBytes(e.path, await e.read());
    files++;
  }
  return { files, skipped };
}
