// Blok ve liste mantığı (yan etkisiz): notun satırlarını bloklara ayırır; blokları taşıma, çoğaltma, silme,
// başka türe çevirme ve liste girintisi işlemlerini hesaplar. Editör (src/blocks.ts) sonucu tek bir
// CodeMirror işlemi olarak uygular. İç içe listeler CommonMark'taki gibi içerik sütununa göre belirlenir.
import { BLOCK_ID_RE, splitFrontmatter } from './links.js';

/**
 * @typedef {'frontmatter' | 'heading' | 'item' | 'code' | 'math' | 'table' | 'quote' | 'callout' | 'hr' | 'paragraph'} BlockType
 * @typedef {{
 *   index: number, type: BlockType, parent: number,
 *   from: number, to: number, end: number,
 *   level: number, setext: boolean,
 *   indent: string, col: number, contentCol: number, marker: string, num: number, delim: string, task: string,
 * }} Block
 *   from..to: bloğun kendi satırları (liste öğesinde ilk alt öğeye kadar), from..end: taşınan bütün aralık
 *   (başlıkta bölümün tamamı, liste öğesinde alt öğeler, sonraki satırdaki `^kimlik`). Satırlar 0 tabanlı, uçlar dahil.
 * @typedef {{ lines: string[], blocks: Block[], owner: Int32Array, verbatim: Uint8Array }} Doc
 *   owner[satır]: satırın ait olduğu en içteki blok (-1: boş satır), verbatim[satır]: kod / matematik satırı.
 * @typedef {{ t: string, o: number, m?: boolean }} Entry  t: metin, o: özgün satır (-1: yeni), m: taşınan / değişen satır
 * @typedef {{ changes: { from: number, to: number, insert: string }[], lines: string[], line: number, map(line: number, ch: number): { line: number, ch: number } | null }} Edit
 *   line: işlem gören bloğun yeni ilk satırı (silindiyse yerine gelen satır)
 * @typedef {{ at: number, indent: string }} Target  at: bloğun önüne konacağı satır, indent: yeni girintisi
 * @typedef {'paragraph' | 'h1' | 'h2' | 'h3' | 'h4' | 'bullet' | 'ordered' | 'task' | 'quote' | 'callout' | 'code'} TurnKind
 */

const ITEM_RE = /^([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/;
const HEADING_RE = /^(#{1,6})(?:[ \t]+|$)/;
const FENCE_OPEN_RE = /^(`{3,}(?=[^`]*$)|~{3,})/;
const HR_RE = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
// Tek `-` alt çizgi değil, yeni yazılmaya başlanan boş liste öğesi sayılır (CommonMark'tan bilinçli sapma).
const SETEXT_RE = /^(=+|-{2,})[ \t]*$/;
const DELIM_RE = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const CALLOUT_RE = /^>\s?\[!([\p{L}\p{N}_-]+)\]([+-]?)[ \t]*(.*)$/u;
const TASK_RE = /^\[([ xX])\](?=[ \t]|$)/;
const ID_LINE_RE = /^\^[A-Za-z0-9-]+[ \t]*$/;

/** Satır başındaki boşluk: sütun genişliği (sekme = 4'ün katı) ve karakter sayısı. @param {string} text */
export function indentOf(text) {
  let col = 0;
  let len = 0;
  for (; len < text.length; len++) {
    if (text[len] === ' ') col++;
    else if (text[len] === '\t') col += 4 - (col % 4);
    else break;
  }
  return { col, len };
}
const blank = (/** @type {string} */ text) => !text.trim();
const isTableHead = (/** @type {string} */ line, /** @type {string | undefined} */ next) =>
  line.includes('|') && next !== undefined && next.includes('|') && DELIM_RE.test(next.trim());

/**
 * Satır yeni bir blok başlatır mı? inPara: aynı kapsayıcıda süren bir paragrafı bölebilir mi (1'den
 * başlamayan numara bölemez; işaretinden sonra boşluk olan boş öğe, yazılmakta olduğundan böler).
 * @param {string} body @param {boolean} inPara
 */
function startsBlock(body, inPara) {
  if (HEADING_RE.test(body) || FENCE_OPEN_RE.test(body) || body.startsWith('$$') || body[0] === '>' || HR_RE.test(body)) return true;
  const m = ITEM_RE.exec(body);
  return !!m && !(inPara && ((!m[3] && !m[2]) || (/^\d/.test(m[1]) && parseInt(m[1], 10) !== 1)));
}

/** Notu bloklara ayırır. @param {string[]} lines @returns {Doc} */
export function parseBlocks(lines) {
  const n = lines.length;
  /** @type {Block[]} */
  const blocks = [];
  const owner = new Int32Array(n).fill(-1);
  const verbatim = new Uint8Array(n);
  /** Açık liste öğeleri (dıştan içe). @type {Block[]} */
  const stack = [];
  /** Süren paragrafın bloğu. @type {Block | null} */
  let para = null;
  /** @type {boolean[]} */
  const hasChild = [];

  const add = (/** @type {BlockType} */ type, /** @type {number} */ line, /** @type {Partial<Block>} */ extra = {}) => {
    /** @type {Block} */
    const b = {
      index: blocks.length, type, parent: stack.length ? stack[stack.length - 1].index : -1, from: line, to: line, end: line, level: 0, setext: false,
      indent: '', col: 0, contentCol: 0, marker: '', num: 0, delim: '', task: '', ...extra,
    };
    blocks.push(b);
    hasChild.push(false);
    return b;
  };
  /** a..b satırlarını bloğa ve onu içeren öğelere ekler. */
  const own = (/** @type {Block} */ b, /** @type {number} */ a, /** @type {number} */ z, raw = false) => {
    for (let i = a; i <= z; i++) {
      if (!blank(lines[i])) owner[i] = b.index;
      if (raw) verbatim[i] = 1;
    }
    if (!hasChild[b.index]) b.to = Math.max(b.to, z);
    b.end = Math.max(b.end, z);
    for (let p = b.parent; p >= 0; p = blocks[p].parent) blocks[p].end = Math.max(blocks[p].end, z);
  };
  /** Sondaki boş satırları atar. */
  const trimEnd = (/** @type {number} */ from, /** @type {number} */ to) => {
    while (to > from && blank(lines[to])) to--;
    return to;
  };
  /** i satırında açılan kod çitinin son satırı. */
  const fenceEnd = (/** @type {number} */ i, /** @type {string} */ open, /** @type {number} */ base) => {
    const close = new RegExp(`^\\${open[0]}{${open.length},}[ \\t]*$`);
    for (let j = i + 1; j < n; j++) {
      if (blank(lines[j])) continue;
      const { col, len } = indentOf(lines[j]);
      if (col < base) return trimEnd(i, j - 1);
      if (col - base < 4 && close.test(lines[j].slice(len))) return j;
    }
    return trimEnd(i, n - 1);
  };
  /** `$$` bloğunun son satırı; kapanmıyorsa -1. */
  const mathEnd = (/** @type {number} */ i) => {
    const text = lines[i].trim();
    if (text.length > 4 && text.endsWith('$$')) return i;
    for (let j = i + 1; j < n && j <= i + 200; j++) if (lines[j].trim().endsWith('$$')) return j;
    return -1;
  };

  let i = splitFrontmatter(lines.join('\n')).lines;
  if (i > 0) {
    i = Math.min(i, n);
    own(add('frontmatter', 0), 0, trimEnd(0, i - 1), true);
  }
  while (i < n) {
    const text = lines[i];
    if (blank(text)) {
      para = null;
      i++;
      continue;
    }
    const { col, len } = indentOf(text);
    const body = text.slice(len);
    let depth = 0;
    while (depth < stack.length && col >= stack[depth].contentCol) depth++;
    const base = depth ? stack[depth - 1].contentCol : 0;
    const rel = col - base;
    if (para) {
      const same = depth === stack.length;
      if (same && rel < 4 && SETEXT_RE.test(body)) {
        if (para.type === 'paragraph') {
          para.type = 'heading';
          para.setext = true;
          para.level = body[0] === '=' ? 1 : 2;
        }
        own(para, i, i);
        para = null;
        i++;
        continue;
      }
      if (!(rel < 4 && startsBlock(body, same))) {
        own(para, i, i);
        i++;
        continue;
      }
      para = null;
    }
    stack.length = depth;
    const container = depth ? stack[depth - 1] : null;
    if (rel >= 4) {
      // Girintili kod bloğu.
      let j = i;
      while (j + 1 < n && (blank(lines[j + 1]) || indentOf(lines[j + 1]).col - base >= 4)) j++;
      j = trimEnd(i, j);
      own(container ?? add('code', i), i, j, true);
      i = j + 1;
      continue;
    }
    const fence = FENCE_OPEN_RE.exec(body);
    if (fence) {
      const j = fenceEnd(i, fence[1], base);
      own(container ?? add('code', i), i, j, true);
      i = j + 1;
      continue;
    }
    if (body.startsWith('$$')) {
      const j = mathEnd(i);
      if (j >= 0) {
        own(container ?? add('math', i), i, j, true);
        i = j + 1;
        continue;
      }
    }
    const head = HEADING_RE.exec(body);
    if (head) {
      own(container ?? add('heading', i, { level: head[1].length }), i, i);
      i++;
      continue;
    }
    if (HR_RE.test(body)) {
      own(container ?? add('hr', i), i, i);
      i++;
      continue;
    }
    if (body[0] === '>') {
      let j = i;
      while (j + 1 < n && !blank(lines[j + 1])) {
        const next = lines[j + 1].trimStart();
        // Tembel devam: `>` ile başlamayan ama paragrafı sürdüren satır.
        if (next[0] !== '>' && (startsBlock(next, true) || /^\s*>\s*$/.test(lines[j]) || indentOf(lines[j + 1]).col < base)) break;
        j++;
      }
      own(container ?? add(CALLOUT_RE.test(body) ? 'callout' : 'quote', i), i, j);
      i = j + 1;
      continue;
    }
    const item = ITEM_RE.exec(body);
    if (item) {
      if (container) hasChild[container.index] = true;
      // İçerik sütunu: işaretten sonraki 1-4 boşluk; fazlası girintili kod sayılır.
      const after = col + item[1].length;
      let contentCol = after + 1;
      if (item[3]) {
        let c = after;
        for (const ch of item[2]) c += ch === '\t' ? 4 - (c % 4) : 1;
        if (c - after <= 4) contentCol = c;
      }
      const ordered = /^\d/.test(item[1]);
      const b = add('item', i, {
        indent: text.slice(0, len), col, contentCol, marker: item[1],
        num: ordered ? parseInt(item[1], 10) : 0, delim: ordered ? item[1].slice(-1) : '', task: TASK_RE.exec(item[3])?.[1] ?? '',
      });
      stack.push(b);
      const inner = FENCE_OPEN_RE.exec(item[3]);
      if (inner) {
        const j = fenceEnd(i, inner[1], contentCol);
        own(b, i, j, true);
        verbatim[i] = 0;
        i = j + 1;
        continue;
      }
      own(b, i, i);
      if (item[3] && !HEADING_RE.test(item[3]) && !HR_RE.test(item[3])) para = b;
      i++;
      continue;
    }
    if (isTableHead(body, lines[i + 1])) {
      let j = i + 1;
      while (j + 1 < n && !blank(lines[j + 1]) && !startsBlock(lines[j + 1].trimStart(), false)) j++;
      own(container ?? add('table', i), i, j);
      i = j + 1;
      continue;
    }
    // Tek başına `^kimlik` satırı üstündeki bloğa aittir.
    const prev = blocks[blocks.length - 1];
    if (!container && ID_LINE_RE.test(body) && prev && prev.type !== 'heading' && prev.type !== 'frontmatter') {
      const root = rootOf(blocks, prev);
      owner[i] = root.index;
      root.end = i;
      i++;
      continue;
    }
    para = container ?? add('paragraph', i);
    own(para, i, i);
    i++;
  }

  // Başlığın bölümü: aynı ya da üst düzeydeki bir sonraki başlığa kadar.
  let last = -1; // Son kök bloğun sonu
  /** @type {Block[]} */
  const open = [];
  for (const b of blocks) {
    if (b.parent >= 0) continue;
    if (b.type === 'heading') {
      while (open.length && open[open.length - 1].level >= b.level) open.pop();
      open.push(b);
    }
    last = Math.max(last, b.end);
    for (const h of open) h.end = Math.max(h.end, last);
  }
  return { lines, blocks, owner, verbatim };
}

/** @param {Block[]} blocks @param {Block} b */
function rootOf(blocks, b) {
  while (b.parent >= 0) b = blocks[b.parent];
  return b;
}

/** Satırın en içteki bloğu (boş satırda null). @param {Doc} doc @param {number} line */
export const blockAt = (doc, line) => (doc.owner[line] >= 0 ? doc.blocks[doc.owner[line]] : null);

/** Boş satırlar dışında a ile b arasında satır yok mu? @param {Doc} doc @param {number} a @param {number} b */
function onlyBlank(doc, a, b) {
  for (let i = a + 1; i < b; i++) if (!blank(doc.lines[i])) return false;
  return true;
}
/** Bitişik önceki / sonraki kardeş liste öğesi. @param {Doc} doc @param {Block} b @param {1 | -1} dir */
export function sibling(doc, b, dir) {
  for (let i = b.index + dir; i >= 0 && i < doc.blocks.length; i += dir) {
    const s = doc.blocks[i];
    if (s.parent !== b.parent) {
      if (s.parent < b.parent) return null;
      continue;
    }
    if (s.type !== 'item') return null;
    return (dir < 0 ? onlyBlank(doc, s.end, b.from) : onlyBlank(doc, b.end, s.from)) ? s : null;
  }
  return null;
}
/** @param {Doc} doc @param {Block} b */
export const childrenOf = (doc, b) => doc.blocks.filter((c) => c.parent === b.index);

/** Öğenin alt öğelerinin girintisi (henüz yoksa eklenecek olanınki). @param {Doc} doc @param {Block} b */
function childIndent(doc, b) {
  const kids = childrenOf(doc, b);
  if (kids.length) return kids[kids.length - 1].indent;
  const tab = b.indent + '\t';
  if (doc.blocks.some((x) => x.type === 'item' && x.indent.includes('\t')) && indentOf(tab).col >= b.contentCol) return tab;
  return b.indent + ' '.repeat(b.contentCol - b.col);
}

/** Satırın girintisini taban sütundan yeni girintiye taşır (göreli girinti korunur). @param {string} text @param {number} base @param {string} indent */
function reindentLine(text, base, indent) {
  if (blank(text)) return text;
  const { col, len } = indentOf(text);
  const body = text.slice(len);
  const rel = Math.max(0, col - base);
  if (!rel) return indent + body;
  const target = indentOf(indent).col;
  // Sekmeler yalnız iki taban da sekme durağındaysa aynı genişlikte kalır.
  if (text.slice(0, len).includes('\t') && base % 4 === 0 && target % 4 === 0) {
    let c = 0;
    let k = 0;
    while (c < base) c += text[k++] === '\t' ? 4 - (c % 4) : 1;
    return indent + ' '.repeat(c - base) + text.slice(k);
  }
  return indent + ' '.repeat(rel) + body;
}

/**
 * Taşınan öğenin satırı. Numaralı kök öğeler 1'e çekilir: üstünde boş satır olmayan "2." yeni bir liste
 * başlatamaz ve öğe olarak tanınmazdı; gerçek numarayı renumber verir.
 * @param {Doc} doc @param {number} line @param {number} base @param {string} indent @param {Block[]} roots
 */
function movedLine(doc, line, base, indent, roots) {
  const text = reindentLine(doc.lines[line], base, indent);
  const root = roots.find((b) => b.from === line && b.delim && !/^0\d/.test(b.marker));
  return root ? indent + '1' + root.delim + text.slice(indent.length + root.marker.length) : text;
}

// ---------- Düzenleme ----------

/** @param {Doc} doc @returns {Entry[]} */
const entriesOf = (doc) => doc.lines.map((t, o) => ({ t, o }));

/** Boş satır sayısı için iki komşunun türü. @param {Doc} parsed @param {number} line */
function kindAt(parsed, line) {
  const b = blockAt(parsed, line);
  return b ? rootOf(parsed.blocks, b).type : 'paragraph';
}
/** a bloğundan sonra b gelirken gereken en az boş satır. @param {string} a @param {string} b */
const needGap = (a, b) => (a === 'heading' || a === 'frontmatter' || (a === 'item' && b === 'item') ? 0 : 1);

/**
 * p ile n (entries sırası) arasındaki boş satırları `want` sayısına getirir. Var olan boş satırlar korunur.
 * @param {Entry[]} list @param {number} p @param {number} n @param {number} want
 */
function setGap(list, p, n, want) {
  const have = n - p - 1;
  if (have > want) list.splice(p + 1 + want, have - want);
  else if (have < want) list.splice(n, 0, ...Array.from({ length: want - have }, () => ({ t: '', o: -1 })));
}
const filled = (/** @type {Entry[]} */ list, /** @type {number} */ from, /** @type {1 | -1} */ dir) => {
  let i = from;
  while (i >= 0 && i < list.length && blank(list[i].t)) i += dir;
  return i;
};

/**
 * a..z satırlarını çıkarır ve kalan komşuların arasındaki boşluğu düzeltir.
 * @param {Doc} doc @param {number} a @param {number} z
 */
function removeRange(doc, a, z) {
  const list = entriesOf(doc);
  const p = filled(list, a - 1, -1);
  const n = filled(list, z + 1, 1);
  const before = a - p - 1;
  const after = n - z - 1;
  list.splice(a, z - a + 1);
  const next = n - (z - a + 1);
  if (p < 0) setGap(list, -1, next, next < list.length ? before : 0);
  else if (next >= list.length) list.splice(p + 1, before);
  else {
    const kp = kindAt(doc, p);
    const kn = kindAt(doc, n);
    setGap(list, p, next, kp === 'item' && kn === 'item' ? Math.min(before, after) : Math.max(before, after, needGap(kp, kn)));
  }
  return list;
}

/** İki satır metni arasındaki en küçük değişiklikleri çıkarır. @param {string[]} old @param {Entry[]} list */
function changesOf(old, list) {
  /** @type {number[]} */
  const start = [];
  let pos = 0;
  for (const l of old) {
    start.push(pos);
    pos += l.length + 1;
  }
  /** @type {{ from: number, to: number, insert: string }[]} */
  const changes = [];
  const push = (/** @type {number} */ from, /** @type {string} */ was, /** @type {string} */ now) => {
    if (was === now) return;
    let a = 0;
    const max = Math.min(was.length, now.length);
    while (a < max && was[a] === now[a]) a++;
    let z = 0;
    while (z < max - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++;
    changes.push({ from: from + a, to: from + was.length - z, insert: now.slice(a, now.length - z) });
  };
  let prev = -1; // Son korunan özgün satır
  /** @type {string[]} */
  let gap = [];
  for (const e of list) {
    if (e.o <= prev) {
      gap.push(e.t);
      continue;
    }
    const was = old.slice(prev + 1, e.o);
    if (prev < 0) push(0, was.map((l) => l + '\n').join(''), gap.map((l) => l + '\n').join(''));
    else push(start[prev] + old[prev].length, '\n' + was.map((l) => l + '\n').join(''), '\n' + gap.map((l) => l + '\n').join(''));
    push(start[e.o], old[e.o], e.t);
    prev = e.o;
    gap = [];
  }
  const rest = old.slice(prev + 1);
  if (prev < 0) push(0, old.join('\n'), gap.join('\n'));
  else push(start[prev] + old[prev].length, rest.map((l) => '\n' + l).join(''), gap.map((l) => '\n' + l).join(''));
  // Bitişik parçalar (satır sonu + satır içi) tek değişiklikte birleşir.
  /** @type {typeof changes} */
  const out = [];
  for (const c of changes) {
    const top = out[out.length - 1];
    if (top && top.to === c.from) {
      top.to = c.to;
      top.insert += c.insert;
    } else out.push(c);
  }
  return out;
}

/**
 * Taşınan satırlar silinip yeni yerine yazılır; kalanlar yerinde tutulur (artan sırada olmayanlar taşınan sayılır).
 * @param {Doc} doc @param {Entry[]} list @param {(e: Entry) => boolean} isFirst @returns {Edit | null}
 */
function finish(doc, list, isFirst) {
  // Taşınanları "yeni satır" gibi işle ki korunan satırların sırası bozulmasın.
  let max = -1;
  const kept = list.filter((e) => e.o >= 0 && !e.m);
  const ordered = kept.every((e) => (e.o > max ? ((max = e.o), true) : false));
  const inPlace = ordered && list.filter((e) => e.o >= 0).every((e, i, all) => !i || all[i - 1].o < e.o);
  const changes = changesOf(doc.lines, inPlace ? list : list.map((e) => (e.m ? { ...e, o: -1 } : e)));
  if (!changes.length) return null;
  const lines = list.map((e) => e.t);
  const at = list.findIndex(isFirst);
  return {
    changes,
    lines: lines.length ? lines : [''],
    line: Math.max(0, at),
    map(line, ch) {
      const i = list.findIndex((e) => e.o === line);
      if (i < 0) return null;
      const was = doc.lines[line];
      const now = list[i].t;
      if (was === now) return { line: i, ch };
      let same = 0;
      while (same < was.length && same < now.length && was[same] === now[same]) same++;
      // İşaret / girinti başta değişir: satır sonuna uzaklık korunur.
      return { line: i, ch: ch < same ? ch : Math.max(0, Math.min(now.length, now.length - (was.length - ch))) };
    },
  };
}

/** Bitişik, aynı ayraçlı numaralı öğe dizisi. @param {Doc} doc @param {Block} b */
function orderedRun(doc, b) {
  /** @type {Block[]} */
  const run = [b];
  for (let s = sibling(doc, b, -1); s && s.delim === b.delim; s = sibling(doc, s, -1)) run.unshift(s);
  for (let s = sibling(doc, b, 1); s && s.delim === b.delim; s = sibling(doc, s, 1)) run.push(s);
  return run;
}

/**
 * Dokunulan numaralı listeleri yeniden numaralandırır: taşınan (m) öğe içerenler ve taşınanların ayrıldığı listeler.
 * Listenin ilk numarası korunur; "1. 1. 1." gibi hep aynı numarayı kullanan listelere dokunulmaz.
 * @param {Doc} doc @param {Entry[]} list @param {Block[]} moved
 */
function renumber(doc, list, moved) {
  const source = new Set(moved.filter((b) => b.delim).flatMap((b) => orderedRun(doc, b).map((x) => x.index)));
  const movedIdx = new Set(moved.map((b) => b.index));
  const next = parseBlocks(list.map((e) => e.t));
  /** Yeni öğenin özgün bloğu. */
  const orig = (/** @type {Block} */ b) => {
    const o = list[b.from].o;
    const was = o >= 0 ? blockAt(doc, o) : null;
    return was && was.type === 'item' && was.from === o ? was : null;
  };
  const seen = new Set();
  for (const b of next.blocks) {
    if (!b.delim || seen.has(b.index)) continue;
    const run = orderedRun(next, b);
    for (const x of run) seen.add(x.index);
    const touched = run.some((x) => list[x.from].m || source.has(orig(x)?.index ?? -1));
    if (!touched || run.some((x) => /^0\d/.test(x.marker))) continue;
    const stay = run.map(orig).find((x) => x && x.delim && !movedIdx.has(x.index)) ?? null;
    const old = stay ?? orig(run[0]);
    const oldRun = old?.delim ? orderedRun(doc, old) : [];
    if (oldRun.length > 1 && oldRun.every((x) => x.num === oldRun[0].num)) {
      for (const x of run) setNumber(list, next, x, oldRun[0].num);
      continue;
    }
    const whole = oldRun.length > 0 && oldRun.every((x) => movedIdx.has(x.index)) && (!run[0].from || blank(list[run[0].from - 1].t));
    const first = stay || whole ? oldRun[0].num : 1;
    run.forEach((x, i) => setNumber(list, next, x, first + i));
  }
}
/** @param {Entry[]} list @param {Doc} next @param {Block} b @param {number} num */
function setNumber(list, next, b, num) {
  if (b.num === num) return;
  const e = list[b.from];
  const marker = num + b.delim;
  list[b.from] = { ...e, t: b.indent + marker + e.t.slice(b.indent.length + b.marker.length) };
  // İşaret genişledi (9. -> 10.): alt satırlar öğenin dışında kalmasın diye kaydırılır.
  const wider = marker.length - b.marker.length;
  if (wider > 0) shiftChildren(list, next, b, wider);
}
/** Öğenin alt satırlarını `by` sütun sağa (eksi: sola) kaydırır. @param {Entry[]} list @param {Doc} doc @param {Block} b @param {number} by */
function shiftChildren(list, doc, b, by) {
  for (let i = b.from + 1; i <= b.end; i++) {
    const { col, len } = indentOf(list[i].t);
    if (doc.owner[i] < 0 && !doc.verbatim[i]) continue;
    if (blank(list[i].t) || col < b.contentCol || list[i].t.slice(0, len).includes('\t')) continue;
    list[i] = { ...list[i], t: by > 0 ? ' '.repeat(by) + list[i].t : list[i].t.slice(Math.min(-by, len)) };
  }
}

/**
 * from..end aralığını hedefe taşır (gerekirse girintisini değiştirir). Değişiklik yoksa null.
 * @param {Doc} doc @param {Block[]} moved aralığın kök blokları @param {Target} target @returns {Edit | null}
 */
function moveRange(doc, moved, target) {
  const a = moved[0].from;
  const z = moved[moved.length - 1].end;
  if (target.at > a && target.at <= z) return null;
  const isItem = moved[0].type === 'item';
  const base = moved[0].col;
  /** @type {Entry[]} */
  const block = [];
  for (let o = a; o <= z; o++) block.push({ t: isItem ? movedLine(doc, o, base, target.indent, moved) : doc.lines[o], o, m: true });
  // Hedefin önündeki ilk dolu satır (taşınan aralık atlanır).
  let anchor = target.at;
  while (anchor < doc.lines.length && (blank(doc.lines[anchor]) || (anchor >= a && anchor <= z))) anchor++;
  const list = removeRange(doc, a, z);
  const n = anchor < doc.lines.length ? list.findIndex((e) => e.o === anchor) : list.length;
  const p = filled(list, n - 1, -1);
  const kind = moved[0].type;
  const lastKind = kindAt(doc, z);
  const kp = p >= 0 ? kindAt(doc, list[p].o) : null;
  const kn = anchor < doc.lines.length ? kindAt(doc, anchor) : null;
  if (kn === null) {
    // Notun sonu: sondaki boş satırlar bloğun ardında kalır.
    const tail = list.splice(p + 1);
    if (kp !== null) list.push(...Array.from({ length: needGap(kp, kind) }, () => ({ t: '', o: -1 })));
    list.push(...block, ...tail);
  } else {
    const g = p >= 0 ? n - p - 1 : 0;
    const gap = (/** @type {string} */ x, /** @type {string} */ y, /** @type {number} */ have) =>
      x === 'item' && y === 'item' ? (kp === 'item' && kn === 'item' ? have : 0) : Math.max(have, needGap(x, y));
    const before = kp === null ? n : gap(kp, kind, g);
    const after = gap(lastKind, kn, Math.min(g, 1));
    const start = kp === null ? 0 : p + 1;
    const spare = list.splice(start, n - start);
    const fill = (/** @type {number} */ k) => Array.from({ length: k }, () => spare.shift() ?? { t: '', o: -1 });
    const lead = fill(before);
    const trail = fill(after);
    list.splice(start, 0, ...lead, ...block, ...trail);
  }
  renumber(doc, list, isItem ? moved : []);
  return finish(doc, list, (e) => e.o === a);
}

// ---------- Hedefler ----------

/** Kökteki bitişik öğe dizisinin ilk / son öğesi. @param {Doc} doc @param {Block} b @param {1 | -1} dir */
function runEdge(doc, b, dir) {
  for (let s = sibling(doc, b, dir); s; s = sibling(doc, b, dir)) b = s;
  return b;
}
/** Önceki / sonraki kök blok. @param {Doc} doc @param {number} line @param {1 | -1} dir */
function rootNear(doc, line, dir) {
  const roots = doc.blocks.filter((b) => b.parent < 0 && (dir < 0 ? b.from < line : b.from > line));
  return (dir < 0 ? roots[roots.length - 1] : roots[0]) ?? null;
}

/**
 * Bloğun (ya da ardışık kardeş öğelerin) bir adım yukarı / aşağı taşınacağı yer; gidecek yer yoksa null.
 * @param {Doc} doc @param {Block[]} group @param {1 | -1} dir @returns {Target | null}
 */
function stepTarget(doc, group, dir) {
  const first = group[0];
  const last = group[group.length - 1];
  if (first.type === 'heading') {
    if (dir < 0) {
      const heads = doc.blocks.filter((b) => b.type === 'heading' && b.from < first.from);
      const prev = heads.reverse().find((b) => b.level <= first.level);
      if (prev) return { at: prev.from, indent: '' };
      const top = doc.blocks.find((b) => b.type !== 'frontmatter');
      return top && top !== first ? { at: top.from, indent: '' } : null;
    }
    const next = doc.blocks.find((b) => b.type === 'heading' && b.from > first.end);
    if (!next) return null;
    if (next.level === first.level) return { at: next.end + 1, indent: '' };
    const inner = doc.blocks.find((b) => b.type === 'heading' && b.from > next.from && b.from <= next.end);
    return { at: inner ? inner.from : next.end + 1, indent: '' };
  }
  if (first.type === 'item') {
    const s = dir < 0 ? sibling(doc, first, -1) : sibling(doc, last, 1);
    if (s) return { at: dir < 0 ? s.from : s.end + 1, indent: first.indent };
    if (first.parent >= 0) {
      const uncle = sibling(doc, doc.blocks[first.parent], dir);
      return uncle ? { at: dir < 0 ? uncle.end + 1 : uncle.to + 1, indent: childIndent(doc, uncle) } : null;
    }
  }
  if (dir < 0) {
    const prev = rootNear(doc, first.from, -1);
    if (!prev || prev.type === 'frontmatter') return null;
    return { at: (prev.type === 'item' ? runEdge(doc, prev, -1) : prev).from, indent: '' };
  }
  const next = rootNear(doc, last.end, 1);
  if (!next) return null;
  if (next.type === 'heading') return { at: next.to + 1, indent: '' };
  return { at: (next.type === 'item' ? runEdge(doc, next, 1) : next).end + 1, indent: '' };
}

/** @param {Doc} doc @param {Block[]} group @param {1 | -1} dir */
export function moveStep(doc, group, dir) {
  const target = group.length ? stepTarget(doc, group, dir) : null;
  return target && moveRange(doc, group, target);
}

/**
 * Sürüklenen bloğun, işaretçinin üstünde durduğu satıra göre bırakılacağı yer. lower: satırın alt yarısı.
 * Öğeler öğelerin arasına (o düzeyde) ya da alt öğe olarak; diğer bloklar yalnız en üst düzeye bırakılır.
 * @param {Doc} doc @param {Block} src @param {number} line @param {boolean} lower @returns {Target | null}
 */
export function dropTarget(doc, src, line, lower) {
  let at = line;
  while (at > 0 && doc.owner[at] < 0) at--;
  const below = at !== line; // Boş satır: üstündeki bloğun ardı
  let over = blockAt(doc, at);
  if (!over) {
    const first = doc.blocks[0];
    if (!first) return null;
    over = first;
    lower = false;
  } else if (below) lower = true;
  if (at >= src.from && at <= src.end) return null;
  /** @type {Target} */
  let target;
  if (over.type === 'item' && src.type === 'item') {
    // Çok satırlı öğede yalnız ilk satırın üst yarısı "öğenin önü" sayılır.
    if (!lower && at === over.from) target = { at: over.from, indent: over.indent };
    else {
      const kids = childrenOf(doc, over);
      target = kids.length && at < kids[0].from ? { at: over.to + 1, indent: childIndent(doc, over) } : { at: over.end + 1, indent: over.indent };
    }
  } else {
    const root = rootOf(doc.blocks, over);
    if (root.type === 'frontmatter') target = { at: root.end + 1, indent: '' };
    else if (root.type === 'heading') {
      // Aynı ya da daha alt düzeydeki başlığın altına bırakılan bölüm onun metnini yutmasın: bölümün sonuna gelir.
      const after = src.type === 'heading' && root.level >= src.level ? root.end + 1 : root.to + 1;
      target = { at: lower ? after : root.from, indent: '' };
    }
    else {
      const middle = (root.from + root.end) / 2;
      const front = at < middle || (at === middle && !lower);
      target = { at: front ? root.from : root.end + 1, indent: '' };
    }
  }
  return target.at > src.from && target.at <= src.end ? null : target;
}

/** @param {Doc} doc @param {Block} src @param {Target} target */
export const moveTo = (doc, src, target) => moveRange(doc, [src], target);

// ---------- Liste girintisi ----------

/**
 * a..z satırlarındaki seçimin kapsadığı en dıştaki liste öğeleri; seçimde öğe dışı (ya da kod) satır varsa null.
 * @param {Doc} doc @param {number} a @param {number} z @returns {Block[] | null}
 */
export function itemsIn(doc, a, z) {
  /** @type {Block[]} */
  const out = [];
  let any = false;
  for (let i = a; i <= z; i++) {
    if (doc.owner[i] < 0 && !doc.verbatim[i]) continue;
    const b = blockAt(doc, i);
    if (b?.type !== 'item' || doc.verbatim[i]) return null;
    any = true;
    if (!out.some((x) => b.from >= x.from && b.from <= x.end)) out.push(b);
  }
  // Seçim alt öğeden başlayıp üst düzeye çıkabilir; kapsanan torunlar atılır.
  return any ? out.filter((b) => !out.some((x) => x !== b && b.from > x.from && b.from <= x.end)) : null;
}
/** Öğeler ardışık kardeşler mi (birlikte taşınabilir mi)? @param {Doc} doc @param {Block[]} items */
export const areSiblings = (doc, items) => items.every((b, i) => !i || sibling(doc, items[i - 1], 1) === b);

/** @param {Doc} doc @param {Entry[]} list @param {Block} b @param {string} indent */
function reindentItem(doc, list, b, indent) {
  for (let i = b.from; i <= b.end; i++) list[i] = { t: movedLine(doc, i, b.col, indent, [b]), o: i, m: true };
}

/** Öğeleri (alt öğeleriyle) önceki kardeşinin altına alır. @param {Doc} doc @param {Block[]} items @returns {Edit | null} */
export function indentItems(doc, items) {
  const list = entriesOf(doc);
  const done = [];
  for (const b of items) {
    let prev = sibling(doc, b, -1);
    while (prev && items.includes(prev)) prev = sibling(doc, prev, -1);
    if (!prev) continue;
    reindentItem(doc, list, b, childIndent(doc, prev));
    done.push(b);
  }
  if (!done.length) return null;
  renumber(doc, list, done);
  return finish(doc, list, (e) => e.o === items[0].from);
}

/**
 * Öğeleri (alt öğeleriyle) bir üst düzeye çıkarır. Metindeki yerleri değişmez; ardından gelen kardeşler
 * çıkan öğenin altına girer.
 * @param {Doc} doc @param {Block[]} items @returns {Edit | null}
 */
export function outdentItems(doc, items) {
  const list = entriesOf(doc);
  const done = [];
  for (const b of items) {
    const parent = b.parent >= 0 ? doc.blocks[b.parent] : null;
    if (!parent && !b.col) continue;
    const indent = parent ? parent.indent : '';
    reindentItem(doc, list, b, indent);
    done.push(b);
    if (!parent) continue;
    // Ardından gelen kardeşler yeni içerik sütununun solunda kalırsa ("1." altında 2 boşluk) içine alınır.
    const content = indentOf(indent).col + (b.contentCol - b.col);
    for (let s = sibling(doc, b, 1); s && !items.includes(s); s = sibling(doc, s, 1)) {
      if (s.col < content) reindentItem(doc, list, s, indent + ' '.repeat(content - indentOf(indent).col));
      else if (s.delim) reindentItem(doc, list, s, s.indent); // Numarası yeni listede 1'den başlar.
    }
  }
  if (!done.length) return null;
  renumber(doc, list, done);
  return finish(doc, list, (e) => e.o === items[0].from);
}

// ---------- Silme, çoğaltma, dönüştürme ----------

/** @param {Doc} doc @param {Block} b @returns {Edit | null} */
export function deleteBlock(doc, b) {
  const list = removeRange(doc, b.from, b.end);
  renumber(doc, list, b.type === 'item' ? [b] : []);
  const edit = finish(doc, list, (e) => e.o > b.end && !blank(e.t));
  if (edit && !list.some((e) => e.o > b.end && !blank(e.t))) edit.line = Math.max(0, filled(list, list.length - 1, -1));
  return edit;
}

/** Bloğun kopyasını hemen altına ekler; kopyadaki blok kimlikleri atılır (kimlik notta tek olmalı). @param {Doc} doc @param {Block} b @returns {Edit | null} */
export function duplicateBlock(doc, b) {
  const list = entriesOf(doc);
  /** @type {Entry[]} */
  const copy = [];
  for (let i = b.from; i <= b.end; i++) {
    const t = doc.lines[i];
    if (doc.verbatim[i] || !BLOCK_ID_RE.test(t)) copy.push({ t, o: -1, m: true });
    else if (t.replace(BLOCK_ID_RE, '').trim()) copy.push({ t: t.replace(BLOCK_ID_RE, ''), o: -1, m: true });
  }
  while (copy.length > 1 && blank(copy[copy.length - 1].t)) copy.pop();
  const first = copy[0];
  const gap = Array.from({ length: needGap(kindAt(doc, b.end), b.type) }, () => ({ t: '', o: -1 }));
  list.splice(b.end + 1, 0, ...gap, ...copy);
  // Numaralar değişince girdi nesnesi yenilenebilir; ilk satır sırasından bulunur.
  const at = list.indexOf(first);
  renumber(doc, list, b.type === 'item' ? [b] : []);
  const edit = finish(doc, list, () => false);
  if (edit) edit.line = at;
  return edit;
}

/** Bloğun çevrilebileceği türler. İç içe öğeler yalnız liste türleri arasında çevrilir. @param {Block} b @returns {TurnKind[]} */
export function turnKinds(b) {
  if (b.type === 'item') {
    return b.parent >= 0 ? ['bullet', 'ordered', 'task'] : ['paragraph', 'h1', 'h2', 'h3', 'h4', 'bullet', 'ordered', 'task', 'quote', 'callout', 'code'];
  }
  if (!['paragraph', 'heading', 'quote', 'callout', 'code'].includes(b.type)) return [];
  return ['paragraph', 'h1', 'h2', 'h3', 'h4', 'bullet', 'ordered', 'task', 'quote', 'callout', 'code'];
}
/** Bloğun şu anki türü (menüde işaretlenir). @param {Block} b @returns {TurnKind | null} */
export function kindOf(b) {
  if (b.type === 'item') return b.task ? 'task' : b.delim ? 'ordered' : 'bullet';
  if (b.type === 'heading') return b.level <= 4 ? /** @type {TurnKind} */ ('h' + b.level) : null;
  return b.type === 'paragraph' || b.type === 'quote' || b.type === 'callout' || b.type === 'code' ? b.type : null;
}

/** Bloğun işaretleri atılmış satırları. @param {Doc} doc @param {Block} b @returns {Entry[]} */
function plainLines(doc, b) {
  /** @type {Entry[]} */
  const own = [];
  for (let o = b.from; o <= b.to; o++) own.push({ t: doc.lines[o], o, m: true });
  while (own.length > 1 && blank(own[own.length - 1].t)) own.pop();
  if (b.type === 'heading') {
    if (b.setext) own.pop();
    else own[0].t = own[0].t.trimStart().replace(HEADING_RE, '').replace(/[ \t]+#+[ \t]*$/, '');
  } else if (b.type === 'item') {
    own.forEach((e, i) => {
      if (i) e.t = reindentLine(e.t, b.contentCol, '');
      else e.t = e.t.slice(b.indent.length + b.marker.length).trimStart().replace(/^\[[ xX]\](?:[ \t]+|$)/, '');
    });
  } else if (b.type === 'quote' || b.type === 'callout') {
    for (const e of own) e.t = e.t.replace(/^[ \t]*>[ \t]?/, '');
    if (b.type === 'callout') own[0].t = own[0].t.replace(/^\[!([\p{L}\p{N}_-]+)\]([+-]?)[ \t]*/u, '');
  } else if (b.type === 'code') {
    if (FENCE_OPEN_RE.test(own[0].t.trimStart())) {
      const fence = own.shift();
      if (own.length && /^\s*(?:`{3,}|~{3,})[ \t]*$/.test(own[own.length - 1].t)) own.pop();
      if (!own.length) own.push({ t: '', o: fence?.o ?? -1, m: true });
    } else for (const e of own) e.t = reindentLine(e.t, 4, '');
  }
  while (own.length > 1 && blank(own[0].t)) own.shift();
  while (own.length > 1 && blank(own[own.length - 1].t)) own.pop();
  return own;
}

/**
 * Bloğu başka bir türe çevirir. Başlıkta yalnız başlık satırı, liste öğesinde yalnız öğenin kendisi değişir;
 * alt öğeler liste olarak kalır.
 * @param {Doc} doc @param {Block} b @param {TurnKind} kind @returns {Edit | null}
 */
export function turnInto(doc, b, kind) {
  if (!turnKinds(b).includes(kind) || kindOf(b) === kind) return null;
  const list = entriesOf(doc);
  const isList = kind === 'bullet' || kind === 'ordered' || kind === 'task';
  const marker = kind === 'ordered' ? '1. ' : kind === 'task' ? '- [ ] ' : '- ';

  if (b.type === 'item' && isList) {
    const text = doc.lines[b.from];
    const rest = text.slice(b.indent.length + b.marker.length).trimStart().replace(/^\[[ xX]\](?:[ \t]+|$)/, '');
    list[b.from] = { t: b.indent + marker + rest, o: b.from, m: true };
    const by = marker.replace('[ ] ', '').length - (b.contentCol - b.col);
    if (by) shiftChildren(list, doc, b, by);
    for (let i = b.from + 1; i <= b.end; i++) list[i].m = true;
    renumber(doc, list, [b]);
    return finish(doc, list, (e) => e.o === b.from);
  }

  let own = plainLines(doc, b);
  const first = own[0];
  if (kind[0] === 'h') {
    const text = own.map((e) => e.t.trim()).filter(Boolean).join(' ');
    own = [{ ...first, t: '#'.repeat(Number(kind[1])) + ' ' + text }];
  } else if (isList) {
    const pad = ' '.repeat(kind === 'ordered' ? 3 : 2);
    own.forEach((e, i) => (e.t = i ? (blank(e.t) ? '' : pad + e.t) : marker + e.t));
  } else if (kind === 'quote' || kind === 'callout') {
    for (const e of own) e.t = ('> ' + e.t).trimEnd();
    if (own.length === 1 && own[0].t === '>') own[0].t = '> ';
    if (kind === 'callout') own.unshift({ t: '> [!note]', o: -1, m: true });
  } else if (kind === 'code') {
    const longest = Math.max(2, ...own.map((e) => /^\s*(`{3,})/.exec(e.t)?.[1].length ?? 0));
    const fence = '`'.repeat(longest + 1);
    own = [{ t: fence, o: -1, m: true }, ...own, { t: fence, o: -1, m: true }];
  }
  // Öğeden çıkan alt öğeler bir düzey sola alınır.
  /** @type {Entry[]} */
  const rest = [];
  if (b.type === 'item') {
    for (let o = b.to + 1; o <= b.end; o++) rest.push({ t: reindentLine(doc.lines[o], b.contentCol, ''), o, m: true });
    while (rest.length && blank(rest[0].t)) rest.shift();
    if (rest.length) rest.unshift({ t: '', o: -1, m: true });
  }
  const zone = b.type === 'item' ? b.end : b.to;
  const mark = own[0];
  list.splice(b.from, zone - b.from + 1, ...own, ...rest);
  // Komşularla aradaki boş satır: paragrafa dönen başlık alttaki metne yapışmasın.
  const type = isList ? 'item' : kind[0] === 'h' ? 'heading' : 'paragraph';
  const p = filled(list, b.from - 1, -1);
  if (p >= 0) setGap(list, p, list.indexOf(mark), Math.max(list.indexOf(mark) - p - 1, needGap(kindAt(doc, list[p].o), type)));
  const tail = list.indexOf(rest.length ? rest[rest.length - 1] : own[own.length - 1]);
  const n = filled(list, tail + 1, 1);
  if (n < list.length) setGap(list, tail, n, Math.max(n - tail - 1, needGap(rest.length ? 'item' : type, kindAt(doc, list[n].o))));
  const at = list.indexOf(mark);
  renumber(doc, list, b.type === 'item' ? [b] : []);
  const edit = finish(doc, list, () => false);
  if (edit) edit.line = at;
  return edit;
}

// ---------- Yakınlaşma ve odak ----------

/**
 * Satırın yakınlaşılabilir bloğu: liste öğesi ya da satırı içeren başlık bölümü.
 * @param {Doc} doc @param {number} line @returns {Block | null}
 */
export function zoomBlock(doc, line) {
  const b = blockAt(doc, line);
  if (b?.type === 'item' || b?.type === 'heading') return b;
  return doc.blocks.filter((h) => h.type === 'heading' && h.from <= line && h.end >= line).pop() ?? null;
}

/** Bloğun gösterilecek kısa metni. @param {Doc} doc @param {Block} b */
export function blockLabel(doc, b) {
  const text = plainLines(doc, b).map((e) => e.t.trim()).find(Boolean) ?? '';
  return text
    .replace(BLOCK_ID_RE, '')
    .replace(/!?\[\[([^\[\]]+)\]\]/g, (_m, inner) => inner.split('|').pop() ?? '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`~]|==/g, '')
    .trim();
}

/** Bloğu içeren başlıklar ve üst öğeler, dıştan içe; sonda bloğun kendisi. @param {Doc} doc @param {Block} b @returns {Block[]} */
export function trailOf(doc, b) {
  /** @type {Block[]} */
  const items = [];
  for (let x = b; ; x = doc.blocks[x.parent]) {
    items.unshift(x);
    if (x.parent < 0) break;
  }
  const heads = doc.blocks.filter((h) => h.type === 'heading' && h !== b && h.from <= b.from && h.end >= b.end);
  return [...heads, ...items];
}

/** Odak modunda parlak kalan satırlar: satırın kendi paragrafı / öğesi / bloğu. @param {Doc} doc @param {number} line */
export function focusRange(doc, line) {
  const b = blockAt(doc, line);
  if (!b) {
    if (!doc.verbatim[line]) return { from: line, to: line };
    // Kod bloğunun içindeki boş satır
    const code = doc.blocks.find((x) => line > x.from && line <= x.to);
    return code ? { from: code.from, to: code.to } : { from: line, to: line };
  }
  if (line <= b.to) return { from: b.from, to: b.to };
  let from = line;
  let to = line;
  while (doc.owner[from - 1] === b.index) from--;
  while (doc.owner[to + 1] === b.index) to++;
  return { from, to };
}

/**
 * Blok kimliğinin yazılacağı yer: paragraf ve öğede son satırın sonu; tablo, kod ve matematikte (satıra
 * eklenirse söz dizimi bozulacağından) bloğun altında ayrı bir satır. Kimlik varsa `id` döner.
 * @param {Doc} doc @param {Block} b @returns {{ id: string } | { line: number, own: boolean } | null}
 */
export function idPlace(doc, b) {
  if (['heading', 'frontmatter', 'hr'].includes(b.type)) return null;
  if (b.end > b.to && b.parent < 0) {
    const own = ID_LINE_RE.exec(doc.lines[b.end].trim());
    if (own && b.type !== 'item') return { id: own[0].slice(1).trim() };
  }
  const separate = ['table', 'code', 'math'].includes(b.type);
  let last = b.to;
  if (b.type === 'item') {
    // Öğenin ilk paragrafının son satırı (altındaki kod ya da alt öğe değil).
    last = b.from;
    while (last < b.to && doc.owner[last + 1] === b.index && !doc.verbatim[last + 1]) last++;
  } else while (last > b.from && blank(doc.lines[last])) last--;
  const has = separate ? null : BLOCK_ID_RE.exec(doc.lines[last]);
  return has ? { id: has[1] } : { line: last, own: separate };
}
