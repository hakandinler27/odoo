// Ana süreç ve arayüz tarafından ortak kullanılan, yan etkisiz bağlantı mantığı.

const WIKILINK_RE = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
const TAG_RE = /(?:^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu;
const FENCE_RE = /^\s*(```|~~~)/;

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
  for (let i = 0; i < lines.length; i++) {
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
 * @returns {{links: {target: string, line: number, embed: boolean}[], tags: string[]}}
 */
export function parseNote(content) {
  const links = [];
  const tags = new Set();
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
  return { links, tags: [...tags] };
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
 * @param {Iterable<string>} paths
 * @returns {(target: string, from?: string) => string | null}
 */
export function createResolver(paths) {
  const byPath = new Map();
  const byName = new Map();
  const add = (key, p) => {
    const list = byName.get(key);
    if (list) list.push(p);
    else byName.set(key, [p]);
  };
  for (const p of paths) {
    const lower = p.toLowerCase();
    const base = basename(lower);
    byPath.set(lower, p);
    add(base, p);
    if (isNotePath(lower)) {
      if (!byPath.has(lower.slice(0, -3))) byPath.set(lower.slice(0, -3), p);
      add(base.slice(0, -3), p);
    }
  }
  return (target, from = '') => {
    const t = target.trim().replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    if (!t) return null;
    const dir = dirname(from);
    const hasDir = t.includes('/');
    if (hasDir) {
      const exact = byPath.get(t) ?? byPath.get(normalizePath(dir + '/' + t).toLowerCase());
      if (exact) return exact;
    }
    let candidates = byName.get(basename(t)) ?? [];
    if (hasDir) {
      candidates = candidates.filter((p) => {
        const l = '/' + p.toLowerCase();
        return l.endsWith('/' + t) || l.endsWith('/' + t + '.md');
      });
    }
    if (candidates.length <= 1) return candidates[0] ?? null;
    return (
      candidates.find((p) => dirname(p) === dir) ??
      [...candidates].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0]
    );
  };
}
