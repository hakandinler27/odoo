// TAR okuyucu (Joplin .jex): ustar, pax ve GNU uzun adları. Yalnız olağan dosyalar verilir; sembolik ve
// katı bağlar, aygıtlar atlanır. Dosya içeriği kopyalanmadan özgün belleğin dilimi olarak döner.
import { L } from '../i18n.js';

const text = (bytes) => {
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(end < 0 ? bytes : bytes.subarray(0, end));
};

/** Sekizlik sayı alanı; büyük dosyalarda GNU'nun ikili (0x80) biçimi. */
function number(bytes) {
  if (bytes[0] & 0x80) {
    let n = bytes[0] & 0x7f;
    for (let i = 1; i < bytes.length; i++) n = n * 256 + bytes[i];
    return n;
  }
  const s = text(bytes).trim();
  return s === '' ? 0 : /^[0-7]+$/.test(s) ? parseInt(s, 8) : NaN;
}

/** pax kaydı: "<uzunluk> anahtar=değer\n" dizisi. */
function pax(bytes) {
  const out = {};
  for (let at = 0; at < bytes.length; ) {
    const space = bytes.indexOf(32, at);
    const len = space < 0 ? NaN : Number(text(bytes.subarray(at, space)));
    if (!Number.isInteger(len) || len <= space - at || at + len > bytes.length) break;
    const pair = new TextDecoder().decode(bytes.subarray(space + 1, at + len - 1));
    const eq = pair.indexOf('=');
    if (eq > 0) out[pair.slice(0, eq)] = pair.slice(eq + 1);
    at += len;
  }
  return out;
}

/**
 * @param {Uint8Array} bytes
 * @returns {{ path: string, dir: boolean, size: number, mtime: number, read: () => Promise<Uint8Array> }[]}
 */
export function untar(bytes) {
  const out = [];
  let next = {};
  let longName = null;
  for (let at = 0; at + 512 <= bytes.length; ) {
    const head = bytes.subarray(at, at + 512);
    if (head.every((b) => b === 0)) break;
    let sum = 256; // Sağlama alanı boşluk sayılır (8 × 32).
    for (let i = 0; i < 512; i++) if (i < 148 || i >= 156) sum += head[i];
    if (number(head.subarray(148, 156)) !== sum) throw new Error(out.length ? L('TAR arşivi bozuk') : L('Geçerli bir TAR arşivi değil'));
    const size = next.size != null ? Number(next.size) : number(head.subarray(124, 136));
    const type = String.fromCharCode(head[156] || 48);
    const start = at + 512;
    if (!Number.isSafeInteger(size) || size < 0 || start + size > bytes.length) throw new Error(L('TAR arşivi bozuk ya da yarım'));
    const data = bytes.subarray(start, start + size);
    at = start + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      next = pax(data);
      continue;
    }
    if (type === 'g') continue;
    if (type === 'L') {
      longName = text(data);
      continue;
    }
    const prefix = text(head.subarray(257, 263)).startsWith('ustar') ? text(head.subarray(345, 500)) : '';
    const name = next.path ?? longName ?? (prefix ? prefix + '/' : '') + text(head.subarray(0, 100));
    const mtime = (next.mtime != null ? Number(next.mtime) : number(head.subarray(136, 148))) * 1000 || 0;
    next = {};
    longName = null;
    if (type === '0' || type === '7') out.push({ path: name.replace(/^\.\//, ''), dir: false, size, mtime, read: async () => data });
    else if (type === '5') out.push({ path: name.replace(/^\.\//, '').replace(/\/+$/, ''), dir: true, size: 0, mtime, read: async () => new Uint8Array(0) });
  }
  return out;
}
