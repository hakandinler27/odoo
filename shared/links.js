// Ana süreç ve arayüz tarafından ortak kullanılan, yan etkisiz bağlantı mantığı.

const WIKILINK_RE = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
const TAG_RE = /(?:^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu;
const FENCE_RE = /^\s*(```|~~~)/;

/**
 * Büyük/küçük harf duyarsız karşılaştırma anahtarı. Türkçe İ/I/ı/i dördü de aynı sayılır;
 * böylece [[iki]] bağlantısı "İki.md" notunu bulur.
 */
export const fold = (s) => s.toLowerCase().replace(/i\u0307/g, 'i').replace(/ı/g, 'i');

export const isNotePath = (p) => p.toLowerCase().endsWith('.md');

export function dirname(p) {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

export function basename(p) {
  return p.slice(p.lastIndexOf('/') + 1);
}

/** Not yolundan görünen ad: "klasör/Not.md" -> "Not" */
export function noteName(p) {
  const b = basename(p);
  return isNotePath(b) ? b.slice(0, -3) : b;
}

/** "a/./b/../c" -> "a/c" */
export function normalizePath(p) {
  const out = [];
  for (const part of p.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/** "[[hedef#başlık|takma ad]]" içindeki metni parçalar. */
export function splitLink(inner) {
  const pipe = inner.indexOf('|');
  const left = pipe >= 0 ? inner.slice(0, pipe) : inner;
  const alias = pipe >= 0 ? inner.slice(pipe + 1).trim() : '';
  const hash = left.indexOf('#');
  return {
    target: (hash >= 0 ? left.slice(0, hash) : left).trim(),
    heading: hash >= 0 ? left.slice(hash + 1).trim() : '',
    alias,
  };
}

const unquote = (v) => v.trim().replace(/^(['"])(.*)\1$/, '$2');

/** Küçük bir YAML alt kümesi: `anahtar: değer`, `anahtar: [a, b]` ve `- öğe` listeleri. */
function parseYaml(text) {
  const data = {};
  let listKey = null;
  for (const line of text.split(/\r?\n/)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && listKey) {
      data[listKey].push(unquote(item[1]));
      continue;
    }
    const m = /^([^\s:#][^:]*):\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].trim();
    const value = m[2].trim();
    listKey = null;
    if (!value) {
      data[key] = [];
      listKey = key;
    } else if (value.startsWith('[') && value.endsWith(']')) {
      data[key] = value.slice(1, -1).split(',').map(unquote).filter(Boolean);
    } else {
      data[key] = unquote(value);
    }
  }
  return data;
}

function toList(value, separator) {
  if (Array.isArray(value)) return value.map(String);
  if (value == null || value === '') return [];
  return separator ? String(value).split(separator).filter(Boolean) : [String(value)];
}

/**
 * Notun başındaki `---` ile çevrili YAML bloğunu ayırır.
 * @param {string} content
 * @returns {{data: Record<string, string | string[]>, body: string, lines: number}} lines: bloğun kapladığı satır sayısı
 */
export function splitFrontmatter(content) {
  const m = content.startsWith('---') ? /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(content) : null;
  if (!m) return { data: {}, body: content, lines: 0 };
  return { data: parseYaml(m[1] ?? ''), body: content.slice(m[0].length), lines: m[0].split('\n').length - 1 };
}

/** Başlık metnindeki biçimlendirme işaretlerini atar. */
const plainHeading = (text) =>
  text
    .replace(/!?\[\[([^\[\]]+)\]\]/g, (_m, inner) => splitLink(inner).alias || splitLink(inner).target)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .trim();

/**
 * Nottaki `#` başlıklarını satır numaralarıyla listeler.
 * @param {string} content
 * @returns {{level: number, text: string, line: number}[]}
 */
export function parseHeadings(content) {
  const out = [];
  eachProseLine(content, (line, _masked, i) => {
    const m = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
    if (m && m[2]) out.push({ level: m[1].length, text: plainHeading(m[2]), line: i });
  });
  return out;
}

/** Satır sonundaki blok kimliği: "metin ^kimlik" ya da tek başına "^kimlik". */
export const BLOCK_ID_RE = /(?:^|[ \t]+)\^([A-Za-z0-9-]+)[ \t]*$/;

/**
 * `[[Not#^kimlik]]` hedefini bulur. Kimlik paragrafın son satırındaysa tüm paragraf,
 * liste öğesindeyse yalnız o öğe, tek başına bir satırdaysa üstündeki blok döner.
 * @param {string} content
 * @param {string} id
 * @returns {{from: number, to: number} | null} satır aralığı (ikisi de dahil)
 */
export function findBlock(content, id) {
  const lines = content.split('\n');
  let at = -1;
  eachProseLine(content, (line, _masked, i) => {
    if (at < 0 && BLOCK_ID_RE.exec(line)?.[1].toLowerCase() === id.trim().toLowerCase()) at = i;
  });
  return at < 0 ? null : blockRange(lines, at);
}

/** Kimliğin bulunduğu satırdan bloğun satır aralığını çıkarır (bkz. findBlock). */
function blockRange(lines, at) {
  const blank = (i) => !lines[i].trim();
  const isItem = (i) => /^\s*(?:[-*+]|\d+[.)])\s/.test(lines[i]);
  let to = at;
  if (/^\s*\^/.test(lines[at])) {
    // Kimlik kendi satırında: bir üstteki bloğu gösterir.
    to = at - 1;
    while (to >= 0 && blank(to)) to--;
    if (to < 0) return { from: at, to: at };
  }
  if (isItem(to)) return { from: to, to };
  let from = to;
  while (from > 0 && !blank(from - 1) && !isItem(from) && !/^#{1,6}\s/.test(lines[from - 1])) from--;
  return { from, to };
}

/**
 * Nottaki kimlikli blokları (satır sonu ` ^kimlik`) belge sırasıyla listeler; `[[Not#^` önerileri için.
 * Aynı kimlik yinelenirse findBlock gibi yalnız ilki sayılır.
 * @param {string} content
 * @returns {{id: string, line: number, text: string}[]} line: kimliğin satırı, text: bloğun kimliksiz, tek satırlık metni
 */
export function listBlocks(content) {
  const lines = content.split('\n');
  const seen = new Set();
  const out = [];
  eachProseLine(content, (line, _masked, i) => {
    const id = BLOCK_ID_RE.exec(line)?.[1];
    if (!id || seen.has(id.toLowerCase())) return;
    seen.add(id.toLowerCase());
    const { from, to } = blockRange(lines, i);
    const text = lines
      .slice(from, to + 1)
      .map((l) => l.replace(BLOCK_ID_RE, '').trim())
      .filter(Boolean)
      .join(' ');
    out.push({ id, line: i, text });
  });
  return out;
}

/**
 * İmleçten önceki satır metnine bakıp açık (henüz kapanmamış) bir `[[` bağlantısının hangi
 * parçasının yazıldığını söyler: not adı, `#başlık` ya da `#^blok`.
 * @param {string} before satırın imlece kadarki kısmı
 * @returns {{kind: 'note' | 'heading' | 'block', target: string, query: string, from: number} | null}
 *   target: bağlantının not kısmı ('' = bu not), query: o ana dek yazılan parça, from: query'nin `before` içindeki başlangıcı
 */
export function linkContext(before) {
  const m = /\[\[([^\[\]|#\n]*)(?:#(\^?)([^\[\]|\n]*))?$/.exec(before);
  if (!m) return null;
  const query = m[3] ?? m[1];
  const kind = m[3] == null ? 'note' : m[2] ? 'block' : 'heading';
  return { kind, target: kind === 'note' ? '' : m[1].trim(), query, from: before.length - query.length };
}

/**
 * Başlık/blok önerilerini yazılan parçaya göre süzer (büyük/küçük harf ve Türkçe İ/ı duyarsız,
 * belge sırası korunur). Bloklar kimliğe ya da metne göre eşleşir.
 * @template {{text: string, id?: string}} T
 * @param {T[]} items
 * @param {string} query
 * @returns {T[]}
 */
export function filterAnchors(items, query) {
  const q = fold(query.trim());
  if (!q) return items;
  return items.filter((it) => fold(it.text).includes(q) || (it.id != null && fold(it.id).includes(q)));
}

/**
 * Gömme için: başlık verilmişse o bölümü (bir sonraki aynı/üst düzey başlığa kadar),
 * verilmemişse frontmatter'sız tüm gövdeyi döndürür. Başlık bulunamazsa null.
 */
export function extractSection(content, heading = '') {
  if (!heading) return splitFrontmatter(content).body;
  if (heading.startsWith('^')) {
    const block = findBlock(content, heading.slice(1));
    if (!block) return null;
    return content
      .split('\n')
      .slice(block.from, block.to + 1)
      .map((l) => l.replace(BLOCK_ID_RE, ''))
      .join('\n')
      .trimEnd();
  }
  const headings = parseHeadings(content);
  const at = headings.findIndex((h) => fold(h.text) === fold(heading.trim()));
  if (at < 0) return null;
  const next = headings.slice(at + 1).find((h) => h.level <= headings[at].level);
  return content.split('\n').slice(headings[at].line, next ? next.line : undefined).join('\n');
}

// Satır içi kod parçalarını aynı uzunlukta boşlukla maskeler (konumlar bozulmaz).
const maskInlineCode = (line) => line.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));

/**
 * Kod blokları dışındaki her satırı gezer.
 * @param {string} content
 * @param {(line: string, masked: string, index: number) => void} cb
 */
function eachProseLine(content, cb) {
  const lines = content.split('\n');
  let fence = null;
  for (let i = splitFrontmatter(content).lines; i < lines.length; i++) {
    const m = FENCE_RE.exec(lines[i]);
    if (m) {
      if (!fence) fence = m[1];
      else if (m[1] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    cb(lines[i], maskInlineCode(lines[i]), i);
  }
}

/**
 * Bir notun bağlantılarını ve etiketlerini çıkarır.
 * @param {string} content
 * @returns {{links: {target: string, line: number, embed: boolean}[], tags: string[], aliases: string[]}}
 */
export function parseNote(content) {
  const links = [];
  const { data } = splitFrontmatter(content);
  const tags = new Set(toList(data.tags ?? data.tag, /[,\s]+/).map((t) => t.replace(/^#/, '')).filter(Boolean));
  const aliases = toList(data.aliases ?? data.alias);
  eachProseLine(content, (_line, masked, i) => {
    for (const m of masked.matchAll(WIKILINK_RE)) {
      const { target } = splitLink(m[2]);
      if (target) links.push({ target, line: i, embed: m[1] === '!' });
    }
    // Bağlantı içindeki "#başlık" etiket sayılmasın.
    const noLinks = masked.replace(WIKILINK_RE, (m) => ' '.repeat(m.length));
    for (const m of noLinks.matchAll(TAG_RE)) {
      if (!/^\d+$/.test(m[1])) tags.add(m[1]);
    }
  });
  return { links, tags: [...tags], aliases };
}

/**
 * Bağlantı hedeflerini yeniden yazar. fn yeni hedefi ya da (değişmeyecekse) null döndürür.
 * @param {string} content
 * @param {(target: string) => string | null} fn
 */
export function rewriteLinks(content, fn) {
  const lines = content.split('\n');
  let changed = false;
  eachProseLine(content, (line, masked, i) => {
    let out = '';
    let last = 0;
    for (const m of masked.matchAll(WIKILINK_RE)) {
      const inner = line.slice(m.index + m[1].length + 2, m.index + m[0].length - 2);
      const { target } = splitLink(inner);
      const next = target ? fn(target) : null;
      if (next == null || next === target) continue;
      const rest = inner.slice(inner.search(/[#|]/) >= 0 ? inner.search(/[#|]/) : inner.length);
      out += line.slice(last, m.index) + m[1] + '[[' + next + rest + ']]';
      last = m.index + m[0].length;
    }
    if (last > 0) {
      lines[i] = out + line.slice(last);
      changed = true;
    }
  });
  return changed ? lines.join('\n') : content;
}

/** Taşınan/yeniden adlandırılan bir dosya için, eski yazım biçimini koruyan bağlantı metni. */
export function linkTextFor(newPath, originalTarget) {
  const full = isNotePath(newPath) ? newPath.slice(0, -3) : newPath;
  return originalTarget.includes('/') ? full : basename(full);
}

/**
 * Kasadaki tüm yollar için bağlantı çözücü üretir.
 * Kural: tam yol > kaynak nota göre göreli yol > dosya adı
 * (aynı adda birden çok dosya varsa önce aynı klasör, sonra en sığ yol).
 * Hiçbir dosya adı eşleşmezse frontmatter'daki takma adlara (aliases) bakılır.
 * @param {Iterable<string>} paths
 * @param {Iterable<[string, string[]]>} [aliases] not yolu -> takma adlar
 * @returns {(target: string, from?: string) => string | null}
 */
export function createResolver(paths, aliases = []) {
  const byPath = new Map();
  const byName = new Map();
  const byAlias = new Map();
  for (const [p, list] of aliases) {
    for (const a of list) if (!byAlias.has(fold(a))) byAlias.set(fold(a), p);
  }
  const add = (key, p) => {
    const list = byName.get(key);
    if (list) list.push(p);
    else byName.set(key, [p]);
  };
  for (const p of paths) {
    const lower = fold(p);
    const base = basename(lower);
    byPath.set(lower, p);
    add(base, p);
    if (isNotePath(lower)) {
      if (!byPath.has(lower.slice(0, -3))) byPath.set(lower.slice(0, -3), p);
      add(base.slice(0, -3), p);
    }
  }
  return (target, from = '') => {
    const t = fold(target.trim().replace(/\\/g, '/').replace(/^\/+/, ''));
    if (!t) return null;
    const dir = dirname(from);
    const hasDir = t.includes('/');
    if (hasDir) {
      const exact = byPath.get(t) ?? byPath.get(fold(normalizePath(dir + '/' + t)));
      if (exact) return exact;
    }
    let candidates = byName.get(basename(t)) ?? [];
    if (hasDir) {
      candidates = candidates.filter((p) => {
        const l = '/' + fold(p);
        return l.endsWith('/' + t) || l.endsWith('/' + t + '.md');
      });
    }
    if (!candidates.length) return hasDir ? null : (byAlias.get(t) ?? null);
    if (candidates.length === 1) return candidates[0];
    return (
      candidates.find((p) => dirname(p) === dir) ??
      [...candidates].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0]
    );
  };
}
