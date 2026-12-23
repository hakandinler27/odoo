// İçe aktarma kaynakları: seçilen dosya ve klasörlerden düz bir girdi listesi çıkarır. Arşivler (zip, iç içe zip,
// textpack, bear2bk, jex) burada açılır. Arşivler düşmanca sayılır: yollar doğrulanır, boyutlar açılmadan önce ve
// açılırken denetlenir, iç içe açma derinliği ve girdi sayısı sınırlıdır.
import { untar } from '../core/tar.js';
import { unzip } from '../core/zip.js';
import { L } from '../i18n.js';

const MB = 1024 * 1024;
export const LIMITS = {
  /** Bütün arşivlerdeki toplam girdi sayısı. */
  entries: 200_000,
  /** Açılmış toplam boyut. */
  total: 8192 * MB,
  /** Tek bir ek dosya. */
  file: 500 * MB,
  /** Bellekte işlenecek tek bir metin dosyası (not, HTML, JSON, CSV). */
  text: 25 * MB,
  /** Tek bir arşiv ya da .enex dosyası. */
  archive: 2000 * MB,
  /** İç içe arşiv derinliği. */
  depth: 3,
  /** Bu boyutun üstünde, açılmış/sıkışık oranı `ratio`yu aşan arşiv reddedilir. */
  ratioFrom: 300 * MB,
  ratio: 100,
};

/** Kullanıcıya gösterilecek, içe aktarmayı durduran hata. */
export class ImportError extends Error {}

/**
 * @typedef {{ path: string, size: number, mtime?: number, read: () => Promise<Uint8Array> }} Entry
 *   path: `/` ayraçlı, doğrulanmış göreli yol
 */

const JUNK = /(?:^|\/)(?:__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)(?:\/|$)/i;

/** Arşiv yolunu doğrular. 'unsafe': dışarı çıkıyor ya da bozuk; 'hidden': gizli ya da sistem dosyası. */
export function checkPath(raw) {
  const path = String(raw).replace(/\\/g, '/');
  if (/[\u0000-\u001f]/.test(path) || path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.length > 2000) return { problem: 'unsafe' };
  const parts = path.split('/').filter((p) => p && p !== '.');
  if (!parts.length || parts.includes('..')) return { problem: 'unsafe' };
  if (JUNK.test(path) || parts.some((p) => p.startsWith('.') || p === 'node_modules')) return { problem: 'hidden' };
  return { path: parts.join('/').normalize('NFC') };
}

/** Notion'ın iç içe parçaları; öteki zip'ler (kullanıcının ekleri) açılmaz. */
const NOTION_PART = /(?:^|\/)(?:ExportBlock-[\da-f-]+(?:-Part-\d+)?|[\da-f-]{36}_ExportBlock[^/]*|Part-\d+)\.zip$/i;

const mb = (n) => `${Math.round(n / MB)} MB`;

/**
 * @param {Entry[]} inputs seçilen dosyalar (ya da klasördeki dosyalar, klasöre göre yollarıyla)
 * @param {{ limits?: Partial<typeof LIMITS>, warn?: (kind: string, item: string) => void }} [opts]
 * @returns {Promise<Entry[]>}
 */
export async function openSources(inputs, { limits: custom = {}, warn = () => {} } = {}) {
  const limits = { ...LIMITS, ...custom };
  const out = [];
  let total = 0;
  let count = 0;

  const account = (size) => {
    if (++count > limits.entries) throw new ImportError(L`Kaynakta çok fazla dosya var (en çok ${limits.entries}).`);
    total += size;
    if (total > limits.total) throw new ImportError(L`Kaynak açılınca çok büyük oluyor (en çok ${mb(limits.total)}).`);
  };

  async function expand(entry, depth, prefix) {
    if (entry.size > limits.archive) throw new ImportError(L`Arşiv çok büyük: ${entry.path} (en çok ${mb(limits.archive)}).`);
    if (depth > limits.depth) return warn('nested', entry.path);
    const bytes = await entry.read();
    let list;
    try {
      list = /\.jex$/i.test(entry.path) ? untar(bytes) : unzip(bytes);
    } catch (err) {
      // En dıştaki arşiv okunamıyorsa içe aktarılacak bir şey yoktur; içtekiler rapora yazılır.
      if (depth === 1) throw new ImportError(L`“${entry.path}” açılamadı: ${err instanceof RangeError ? L('arşiv bozuk') : err.message}`);
      return warn('corrupt', entry.path);
    }
    const files = list.filter((e) => !e.dir);
    const unpacked = files.reduce((n, e) => n + e.size, 0);
    if (unpacked > limits.ratioFrom && unpacked > bytes.length * limits.ratio) {
      throw new ImportError(L`“${entry.path}” güvenli değil: ${mb(bytes.length)} arşiv ${mb(unpacked)} olarak açılıyor (zip bombası olabilir).`);
    }
    const onlyZips = files.length > 0 && files.every((e) => /\.zip$/i.test(e.path) || JUNK.test(e.path));
    for (const e of files) {
      const { path, problem } = checkPath(e.path);
      account(problem ? 0 : e.size); // atlananlar da girdi sayısı sınırına girer
      if (problem === 'unsafe') warn('unsafe', e.path.slice(0, 200));
      if (problem) continue;
      await place({ path: prefix + path, size: e.size, mtime: e.mtime, read: e.read }, depth + 1, onlyZips);
    }
  }

  /** Girdi bir arşivse açar, değilse listeye ekler. */
  async function place(entry, depth, forceZip) {
    const pack = /\.(?:textpack|bear2bk|bearbk|jex)$/i.test(entry.path);
    if (pack || (/\.zip$/i.test(entry.path) && (forceZip || NOTION_PART.test(entry.path)))) {
      const dir = entry.path.split('/').slice(0, -1).join('/');
      return expand(entry, depth, dir ? dir + '/' : '');
    }
    if (entry.size > (/\.enex$/i.test(entry.path) ? limits.archive : limits.file)) return warn('too-big', entry.path);
    out.push(entry);
  }

  for (const input of inputs) {
    const { path, problem } = checkPath(input.path);
    if (problem) {
      if (problem === 'unsafe') warn('unsafe', String(input.path).slice(0, 200));
      continue;
    }
    account(input.size);
    // Tek tek seçilen zip'ler her zaman açılır; klasördeki zip'ler yalnız Notion parçasıysa.
    await place({ ...input, path }, 1, input.picked === true);
  }
  return out;
}

/** Metin dosyasını okur (UTF-8; UTF-16 işareti varsa ona göre). Çok büyükse null. */
export async function readText(entry, limit = LIMITS.text) {
  if (entry.size > limit) return null;
  const bytes = await entry.read();
  if (bytes.length > limit) return null;
  const label = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(label).decode(bytes).replace(/\r\n?/g, '\n').replace(/\0/g, '');
}
