// Kasayı durağan bir web sitesi olarak dışa aktarmanın yan etkisiz mantığı: adres üretimi, yol güvenliği,
// not seçimi, bağlantı çevirme, işaret dosyası (manifest), arama dizini ve stil ayıklama.
// Çizim src/site/ içinde, dosya yazma electron/site.js içindedir.
import { stripComments } from './extras.js';
import { basename, dirname, findBlock, fold, isNotePath, listBlocks, noteName, parseHeadings } from './links.js';

/** Dışa aktarılan klasörü tanıtan ve yazılan dosyaların listesini tutan işaret dosyası. */
export const MARKER = '.defter-site';
/** Kök dizinde sitenin kendi kullandığı adlar; notlar ve klasörler bunları alamaz. */
export const ROOT_RESERVED = ['index', 'assets', 'etiketler', 'graf', 'search', '404'];
/** Klasörün "boş" sayılmasını engellemeyen adlar (işletim sistemi artıkları ve git deposu). */
export const IGNORABLE = ['.ds_store', 'thumbs.db', 'desktop.ini', '.git', '.gitignore', '.gitattributes'];

export const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- Adresler ----------

const TRANSLIT = { ı: 'i', İ: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ç: 'c', Ç: 'c', ö: 'o', Ö: 'o', ü: 'u', Ü: 'u', ß: 'ss', æ: 'ae', Æ: 'ae', ø: 'o', Ø: 'o', đ: 'd', Đ: 'd', ł: 'l', Ł: 'l' };
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/;

/**
 * Adı adres parçasına çevirir: Türkçe harfler ve aksanlar sadeleşir ("Çalışma Günlüğü" -> "calisma-gunlugu"),
 * harf ve rakam dışındaki her şey tire olur. Latin dışı yazılar korunur (bağlantılarda yüzde kodlanır).
 * Sonuç hiçbir zaman boş, "." / ".." ya da Windows'ta ayrılmış bir ad olmaz; `/` ve `\` içermez.
 */
export function slugify(text, fallback = 'not') {
  let s = String(text ?? '')
    .replace(/[ıİşŞğĞçÇöÖüÜßæÆøØđĐłŁ]/g, (c) => TRANSLIT[c])
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  s = [...s].slice(0, 80).join('').replace(/-+$/, '');
  if (!s) s = fallback;
  return WINDOWS_RESERVED.test(s) ? s + '-1' : s;
}

/** Aynı dizinde çakışmayan ad: "ad", "ad-2", "ad-3"… `used` güncellenir. */
function unique(used, base) {
  let name = base;
  for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
  used.add(name);
  return name;
}

/**
 * Notların site içindeki dosya yollarını belirler; klasör yapısı korunur.
 *   "Projeler/Defter Projesi.md" -> "projeler/defter-projesi.html"
 * Ana sayfa notu kökteki index.html olur. Her klasörün index.html'i klasör dizinine ayrılmıştır.
 * @param {string[]} paths dışa aktarılacak not yolları
 * @param {{home?: string | null}} [opts]
 * @returns {{pages: Map<string, string>, dirs: Map<string, string>}} not yolu -> çıktı yolu, klasör -> çıktı dizini ('' = kök)
 */
export function planSite(paths, opts = {}) {
  const sorted = [...new Set(paths)].filter(isNotePath).sort();
  const home = opts.home && sorted.includes(opts.home) ? opts.home : null;
  const dirs = new Map([['', '']]);
  const used = new Map([['', new Set(ROOT_RESERVED)]]);
  const namespace = (out) => {
    if (!used.has(out)) used.set(out, new Set(['index']));
    return used.get(out);
  };
  const dirOut = (dir) => {
    if (dirs.has(dir)) return dirs.get(dir);
    const parent = dirOut(dirname(dir));
    const out = (parent ? parent + '/' : '') + unique(namespace(parent), slugify(basename(dir), 'klasor'));
    dirs.set(dir, out);
    return out;
  };
  // Önce klasörler: bir not eklemek klasör adreslerini değiştirmesin.
  for (const p of sorted) dirOut(dirname(p));
  const pages = new Map();
  for (const p of sorted) {
    if (p === home) {
      pages.set(p, 'index.html');
      continue;
    }
    const out = dirOut(dirname(p));
    pages.set(p, (out ? out + '/' : '') + unique(namespace(out), slugify(noteName(p))) + '.html');
  }
  return { pages, dirs };
}

/**
 * Kopyalanan ek dosyaların (görsel, ses, video, PDF) site içindeki yollarını dağıtır:
 * "Ekler/Şema 1.PNG" -> "assets/media/ekler/sema-1.png". Aynı dosya hep aynı yolu alır.
 */
export function createAssetPlanner(prefix = 'assets/media') {
  const out = new Map();
  const used = new Set();
  return (vaultPath) => {
    if (out.has(vaultPath)) return out.get(vaultPath);
    const parts = vaultPath.split('/').filter(Boolean);
    const file = parts.pop() ?? '';
    const dot = file.lastIndexOf('.');
    const ext = (dot > 0 ? file.slice(dot + 1) : '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
    const dir = [prefix, ...parts.map((p) => slugify(p, 'klasor'))].join('/');
    const base = dir + '/' + slugify(dot > 0 ? file.slice(0, dot) : file, 'dosya');
    let path = base + (ext ? '.' + ext : '');
    for (let n = 2; used.has(path); n++) path = `${base}-${n}${ext ? '.' + ext : ''}`;
    used.add(path);
    out.set(vaultPath, path);
    return path;
  };
}

/** Etiket sayfalarının yolları: "proje/defter" -> "etiketler/proje-defter.html". */
export function planTags(tags) {
  const used = new Set(['index']);
  const out = new Map();
  for (const tag of [...new Set(tags)].sort()) out.set(tag, `etiketler/${unique(used, slugify(tag, 'etiket'))}.html`);
  return out;
}

const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

/**
 * Site içindeki bir dosyadan ötekine göreli bağlantı; site `file://` altında ve bir alt dizinde de çalışsın diye
 * hiçbir bağlantı kökten (`/`) başlamaz. Parçalar yüzde kodlanır.
 * @param {string} fromOut bağlantının bulunduğu sayfa ("projeler/a.html")
 * @param {string} toOut hedef dosya ("index.html")
 * @param {string} [anchor] sayfa içi kimlik (kodlanmamış)
 */
export function relativeHref(fromOut, toOut, anchor = '') {
  const from = fromOut.split('/').slice(0, -1);
  const to = toOut.split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  const rel = [...from.slice(i).map(() => '..'), ...to.slice(i)].join('/');
  const hash = anchor ? '#' + encodeURIComponent(anchor) : '';
  if (fromOut === toOut && hash) return hash;
  return encodePath(rel) + hash;
}

/** Sayfadan site köküne göreli önek: "a/b/c.html" -> "../../", kökteki sayfa için "". */
export const rootPrefix = (out) => '../'.repeat(out.split('/').length - 1);

// ---------- Yol güvenliği ----------

/**
 * Arayüzden gelen göreli çıktı yolunu doğrular. Yalnız `/` ile ayrılmış, köke göre aşağı inen yollar geçer;
 * `..`, `.`, boş parça, mutlak yol, sürücü harfi, ters bölü, denetim karakteri ve Windows'ta geçersiz
 * karakterler reddedilir. İşaret dosyasının kendisi de yazılamaz.
 * @returns {string | null} temiz yol ya da null
 */
export function safeRelPath(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 1000) return null;
  if (/[\\\u0000-\u001f\u007f<>:"|?*]/.test(rel)) return null;
  if (rel.startsWith('/')) return null;
  const parts = rel.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return null;
    if (/[. ]$/.test(part) || /^ /.test(part)) return null;
    if ([...part].length > 200) return null;
    if (WINDOWS_RESERVED.test(part.toLowerCase().replace(/\..*$/, ''))) return null;
  }
  if (parts.some((p) => p.toLowerCase() === MARKER)) return null;
  return parts.join('/');
}

/** `target`, `root` dizininin kendisi ya da altında mı? (İkisi de çözülmüş mutlak yol olmalı.) */
export function isInside(root, target, sep = '/') {
  if (!root || !target) return false;
  if (target === root) return true;
  return target.startsWith(root.endsWith(sep) ? root : root + sep);
}

// ---------- Not seçimi ----------

const PUBLISH_KEYS = new Set(['publish', 'yayinla', 'yayimla']);
const YES = new Set(['true', 'evet', 'yes', '1']);
const NO = new Set(['false', 'hayir', 'no', '0']);

/**
 * Frontmatter'daki `publish` / `yayınla` değeri: true, false ya da (yoksa / anlaşılmıyorsa) null.
 * @param {Record<string, unknown> | null | undefined} props
 */
export function publishFlag(props) {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (!PUBLISH_KEYS.has(fold(key.trim()))) continue;
    if (typeof value === 'boolean') return value;
    const text = fold(String(value ?? '').trim());
    if (YES.has(text)) return true;
    if (NO.has(text)) return false;
  }
  return null;
}

/**
 * Kapsama göre dışa aktarılacak notları seçer. `publish: false` olan not hiçbir kapsamda çıkmaz.
 * @param {{path: string, publish: boolean | null}[]} notes
 * @param {{kind: 'all' | 'folder' | 'query' | 'flag', folder?: string, matches?: Iterable<string>}} scope
 *   folder: klasör yolu ('' = kök, yani hepsi); matches: arama sorgusuna uyan not yolları
 * @returns {string[]} sıralı not yolları
 */
export function selectNotes(notes, scope) {
  const folder = String(scope.folder ?? '').replace(/^\/+|\/+$/g, '');
  const matches = scope.kind === 'query' ? new Set(scope.matches ?? []) : null;
  const inScope = (n) => {
    switch (scope.kind) {
      case 'folder':
        return !folder || n.path.startsWith(folder + '/');
      case 'query':
        return matches.has(n.path);
      case 'flag':
        return n.publish === true;
      default:
        return true;
    }
  };
  return notes
    .filter((n) => isNotePath(n.path) && n.publish !== false && inScope(n))
    .map((n) => n.path)
    .sort();
}

/** Ana sayfa için öneri: adı tanıdık olan (kökteki önce) ilk not; yoksa ilk not. */
export function guessHome(paths) {
  const names = ['index', 'ana sayfa', 'anasayfa', 'ana', 'giris', 'home', 'readme', 'baslangic'];
  const rank = (p) => {
    const at = names.indexOf(fold(noteName(p)).replace(/ş/g, 's').replace(/ç/g, 'c').replace(/ğ/g, 'g'));
    return at < 0 ? Infinity : at + (p.includes('/') ? 100 : 0);
  };
  const sorted = [...paths].sort((a, b) => rank(a) - rank(b) || a.split('/').length - b.split('/').length || a.localeCompare(b));
  return sorted[0] ?? null;
}

// ---------- Bağlantılar ----------

/**
 * Notun bağlantı verilebilen yerleri: başlıklar (sayfada benzersiz kimliklerle) ve `^blok` kimlikleri.
 * Yorumlar (`%%…%%`) içindeki başlıklar sayılmaz.
 * @returns {{headings: {level: number, text: string, line: number, id: string}[], blocks: {id: string, line: number, anchor: string}[]}}
 *   blocks[].line: bloğun ilk satırı
 */
export function noteAnchors(content) {
  const clean = stripComments(content);
  const used = new Set();
  const headings = parseHeadings(clean).map((h) => ({ ...h, id: unique(used, slugify(h.text, 'bolum')) }));
  const blocks = listBlocks(clean).map((b) => ({ id: b.id, line: findBlock(clean, b.id)?.from ?? b.line, anchor: 'b-' + b.id.toLowerCase() }));
  return { headings, blocks };
}

/** `Başlık` ya da `^blok` parçasının sayfadaki kimliği; bulunamazsa null. */
export function findAnchor(anchors, fragment) {
  const frag = String(fragment ?? '').trim();
  if (!frag || !anchors) return null;
  if (frag.startsWith('^')) return anchors.blocks.find((b) => b.id.toLowerCase() === frag.slice(1).toLowerCase())?.anchor ?? null;
  return anchors.headings.find((h) => fold(h.text) === fold(frag))?.id ?? null;
}

/**
 * Markdown bağlantısının (`[metin](adres)`) hedefini ayırır.
 * @returns {{external: true} | {external: false, target: string, fragment: string}}
 *   target '' ise bağlantı aynı sayfanın içine gider.
 */
export function parseHref(href) {
  const raw = String(href ?? '');
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return { external: true };
  let decoded = raw;
  try {
    decoded = decodeURI(raw);
  } catch {}
  const hash = decoded.indexOf('#');
  let fragment = hash < 0 ? '' : decoded.slice(hash + 1);
  try {
    fragment = decodeURIComponent(fragment);
  } catch {}
  return { external: false, target: (hash < 0 ? decoded : decoded.slice(0, hash)).replace(/\.md$/i, ''), fragment };
}

/**
 * Çözülmüş bir bağlantı hedefini site adresine çevirir.
 * @param {{pages: Map<string, string>, anchorsOf: (path: string) => ReturnType<typeof noteAnchors> | null, asset: (path: string) => string | null}} site
 *   asset: kopyalanacak ek dosyanın çıktı yolu (dosya yoksa ya da tür desteklenmiyorsa null)
 * @param {string | null} resolved kasadaki hedef yol (çözülemediyse null)
 * @param {string} fragment `#` sonrası ("Başlık", "^blok", "page=3")
 * @param {string} fromOut bağlantının bulunduğu sayfanın çıktı yolu
 * @returns {{kind: 'page' | 'asset', href: string, path: string} | {kind: 'none'}}
 *   'none': hedef sitede yok; bağlantı düz, soluk metin olarak yazılır.
 */
export function siteLink(site, resolved, fragment, fromOut) {
  if (!resolved) return { kind: 'none' };
  const page = site.pages.get(resolved);
  if (page) {
    const anchor = fragment ? findAnchor(site.anchorsOf(resolved), fragment) : null;
    return { kind: 'page', path: resolved, href: relativeHref(fromOut, page, anchor ?? '') };
  }
  if (isNotePath(resolved)) return { kind: 'none' };
  const asset = site.asset(resolved);
  if (!asset) return { kind: 'none' };
  const page_ = /^page=\d+$/i.test(fragment) ? '#' + fragment.toLowerCase() : '';
  return { kind: 'asset', path: resolved, href: relativeHref(fromOut, asset) + page_ };
}

// ---------- İşaret dosyası (manifest) ----------

/** İşaret dosyasının ilk satırı; ardından her satıra bir dosya yolu (JSON dizgisi) eklenir. */
export function markerHeader(meta = {}) {
  return JSON.stringify({ 'defter-site': 1, ...meta }) + '\n';
}

export const markerLine = (rel) => JSON.stringify(rel) + '\n';

/**
 * İşaret dosyasını okur. Biçim satır tabanlıdır ki dışa aktarma yarıda kesilse bile o ana dek yazılan
 * dosyalar listede olsun. Güvenli olmayan yollar (`..`, mutlak yol…) listeye alınmaz.
 * @returns {{meta: Record<string, unknown>, files: string[]} | null} dosya bir Onedaisy Note işareti değilse null
 */
export function parseMarker(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  let meta;
  try {
    meta = JSON.parse(lines[0]);
  } catch {
    return null;
  }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta) || meta['defter-site'] !== 1) return null;
  const files = new Set();
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    let rel;
    try {
      rel = JSON.parse(line);
    } catch {
      continue; // Yarım kalmış son satır.
    }
    const safe = safeRelPath(rel);
    if (safe) files.add(safe);
  }
  return { meta, files: [...files] };
}

/**
 * Hedef klasöre yazılabilir mi?
 * @param {string[]} entries klasördeki adlar
 * @param {boolean} hasMarker geçerli bir işaret dosyası var mı
 * @returns {'empty' | 'site' | 'blocked'} blocked: boş değil ve Onedaisy Note'un yazdığı bir site de değil
 */
export function folderState(entries, hasMarker) {
  if (hasMarker) return 'site';
  return entries.every((name) => IGNORABLE.includes(name.toLowerCase())) ? 'empty' : 'blocked';
}

// ---------- Arama ----------

const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * İstemci tarafı aramanın dizini (search.json). Metin tek satıra indirilir ve uzunluğu sınırlanır.
 * @param {{title: string, url: string, text: string}[]} pages url: site köküne göre yol
 * @returns {{t: string, u: string, x: string}[]}
 */
export function buildSearchIndex(pages, maxText = 40000) {
  return pages.map((p) => ({ t: squash(p.title), u: p.url, x: squash(p.text).slice(0, maxText) }));
}

/**
 * Dizinde arar (sitedeki betik aynı mantığı kullanır: src/site/client.js). Sorgudaki her sözcük başlıkta ya da
 * metinde geçmelidir; karşılaştırma Türkçe İ/I/ı/i ayrımına duyarsızdır. Başlık eşleşmeleri önde gelir.
 * @returns {{t: string, u: string, snippet: string}[]}
 */
export function searchSite(index, query, limit = 20) {
  const terms = fold(String(query ?? '')).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const out = [];
  for (const entry of index) {
    const title = fold(entry.t);
    const text = fold(entry.x);
    if (!terms.every((t) => title.includes(t) || text.includes(t))) continue;
    let score = 0;
    for (const t of terms) score += title.includes(t) ? (title === t ? 100 : 20) : 1;
    const at = Math.max(0, ...terms.map((t) => text.indexOf(t)).filter((i) => i >= 0).slice(0, 1));
    const start = Math.max(0, at - 40);
    out.push({ t: entry.t, u: entry.u, score, snippet: (start ? '…' : '') + entry.x.slice(start, start + 140) });
  }
  return out
    .sort((a, b) => b.score - a.score || a.t.localeCompare(b.t, 'tr'))
    .slice(0, limit)
    .map(({ score: _score, ...rest }) => rest);
}

// ---------- Gezinme ağacı ----------

/**
 * Sayfalardan klasör ağacı kurar (gezinme paneli ve klasör dizinleri için).
 * @param {Map<string, string>} pages not yolu -> çıktı yolu
 * @param {Map<string, string>} dirs klasör -> çıktı dizini
 * @returns {{path: string, name: string, out: string, dirs: any[], notes: {path: string, title: string, out: string}[]}} kök düğüm
 */
export function buildNav(pages, dirs) {
  const nodes = new Map();
  const node = (dir) => {
    if (nodes.has(dir)) return nodes.get(dir);
    const made = { path: dir, name: basename(dir), out: dirs.get(dir) ?? '', dirs: [], notes: [] };
    nodes.set(dir, made);
    if (dir) node(dirname(dir)).dirs.push(made);
    return made;
  };
  node('');
  for (const [path, out] of pages) node(dirname(path)).notes.push({ path, title: noteName(path), out });
  const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
  for (const n of nodes.values()) {
    n.dirs.sort((a, b) => collator.compare(a.name, b.name));
    n.notes.sort((a, b) => collator.compare(a.title, b.title));
  }
  return nodes.get('');
}

/** Klasör dizin sayfasının yolu: "" -> "index.html", "projeler" -> "projeler/index.html". */
export const dirIndex = (out) => (out ? out + '/' : '') + 'index.html';

// ---------- Stil ----------

/** CSS metnini üst düzey kurallara böler: [{prelude, body}] (bloksuz @kurallar için body null). */
function splitRules(css) {
  const out = [];
  let depth = 0;
  let start = 0;
  let open = -1;
  let quote = '';
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '{') {
      if (depth++ === 0) open = i;
    } else if (c === '}') {
      if (--depth === 0) {
        out.push({ prelude: css.slice(start, open).trim(), body: css.slice(open + 1, i).trim() });
        start = i + 1;
      }
    } else if (c === ';' && depth === 0) {
      out.push({ prelude: css.slice(start, i).trim(), body: null });
      start = i + 1;
    }
  }
  return out;
}

function splitSelectors(prelude) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < prelude.length; i++) {
    if (prelude[i] === '(' || prelude[i] === '[') depth++;
    else if (prelude[i] === ')' || prelude[i] === ']') depth--;
    else if (prelude[i] === ',' && depth === 0) {
      out.push(prelude.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(prelude.slice(start).trim());
  return out.filter(Boolean);
}

/** Okuma görünümüne ait sınıf önekleri: sitenin stil dosyasına yalnız bunları kullanan kurallar alınır. */
const KEEP_CLASSES = /^(markdown|callout|embed|math-|katex-error|diagram|props$|prop$|prop-|media-|tableview|tv-|task-chip|tc-|tasklist|tk-)/;
const DROP_CLASSES = /^(cm-|embed-edit$|modal$|tree-row$)/;
const LIGHT = ":root[data-theme='light']";

function keepSelector(selector) {
  if (selector === ':root' || selector === LIGHT) return true;
  if (selector.includes('#') || selector.includes(":not([data-theme='light'])")) return false;
  const classes = [...selector.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
  return classes.some((c) => KEEP_CLASSES.test(c)) && !classes.some((c) => DROP_CLASSES.test(c));
}

/**
 * Uygulamanın stil dosyalarından okuma görünümünü ilgilendiren kuralları ayıklar (editör, paneller, pencereler
 * dışarıda kalır). Renk değişkenleri korunur: `:root` koyu temadır; `:root[data-theme='light']` kuralları ayrıca
 * "ziyaretçinin sistemi açık renkliyse ve tema elle seçilmemişse" koşuluyla da yazılır.
 * @param {string} css
 * @returns {string}
 */
export function pickCss(css) {
  const source = String(css ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
  const keyframes = new Map();
  const walk = (text) => {
    const out = [];
    for (const { prelude, body } of splitRules(text)) {
      if (body == null) continue; // @import, @charset
      if (/^@(-webkit-)?keyframes\b/.test(prelude)) {
        keyframes.set(prelude.split(/\s+/)[1], `${prelude} { ${body} }`);
        continue;
      }
      if (/^@(media|supports)\b/.test(prelude)) {
        const inner = walk(body);
        if (inner.length) out.push(`${prelude} {\n${inner.join('\n')}\n}`);
        continue;
      }
      if (prelude.startsWith('@')) continue; // @font-face vb.
      const selectors = splitSelectors(prelude).filter(keepSelector);
      if (!selectors.length) continue;
      out.push(`${selectors.join(', ')} { ${body} }`);
      const light = selectors.filter((s) => s.includes(LIGHT));
      if (light.length) {
        const auto = light.map((s) => s.replaceAll(LIGHT, ":root:not([data-theme='dark'])"));
        out.push(`@media (prefers-color-scheme: light) {\n${auto.join(', ')} { ${body} }\n}`);
      }
    }
    return out;
  };
  const rules = walk(source);
  const text = rules.join('\n');
  for (const [name, rule] of keyframes) if (new RegExp(`\\b${name.replace(/[^\w-]/g, '')}\\b`).test(text)) rules.push(rule);
  return rules.join('\n') + '\n';
}

/** KaTeX stilinde yalnız woff2 yazı tiplerini bırakır; adresler stil dosyasına göre `fonts/` altındadır. */
export function katexCss(css) {
  return String(css ?? '').replace(/src:url\((?:\.\/)?fonts\/([\w-]+\.woff2)\) format\("woff2"\)[^;}]*/g, 'src:url(fonts/$1) format("woff2")');
}
