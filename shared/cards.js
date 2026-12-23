// Kartlarla çalışma (aralıklı tekrar): notlardaki kartların ayrıştırılması, kartların kayıtlı durumla
// eşleştirilmesi, sıradaki kartın seçimi ve `.defter/cards.json` biçimi. Yan etkisizdir.
//
// Sözdizimi (yalnız `#kart` ya da `#kart/deste` etiketinin kapsamında; `#card` ve `#flashcard` aynı işi görür):
//   soru :: cevap          tek yönlü          soru ::: cevap      iki yönlü
//   soru / ? / cevap       çok satırlı        soru / ?? / cevap   çok satırlı, iki yönlü
//   {{c1::gizli}}, {{c1::gizli::ipucu}}       boşluk doldurma (her numara bir kart)
import { fenceTracker } from './fences.js';
import { stripComments } from './extras.js';
import { addDays, dayDiff, dayOf, isLearning } from './fsrs.js';
import { BLOCK_ID_RE, fold, parseNote, splitFrontmatter } from './links.js';

/** Kart etiketleri arayüz dilinden bağımsızdır: üçü de her dilde geçerlidir. */
export const CARD_TAGS = ['kart', 'card', 'flashcard'];
export const DEFAULT_DECK = 'Genel';
export const DEFAULT_SETTINGS = { newPerDay: 20, retention: 0.9 };

/**
 * @typedef {{ kind: 'basic' | 'reverse' | 'cloze', deck: string, front: string, back: string, cloze?: number,
 *   line: number, group: number, base: string, backHash: string, excerpt: string, was?: { base: string, backHash: string } }} ParsedCard
 *   front/back: Markdown (boşluk doldurmada ikisi de işaretli özgün metindir), group: aynı kaynaktan üretilen kartlar,
 *   was: `#card` / `#flashcard` kart etiketi sayılmadan önceki kimlik (yalnız metninde bunlar geçen kartlarda)
 * @typedef {ParsedCard & { path: string, key: string }} Card
 */

const blanks = (m) => ' '.repeat(m.length);
const TAG_RE = /(^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu;
const ITEM_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;
const HEADING_RE = /^ {0,3}(#{1,6})\s+(.*)$/;

/** Etiket bir kart etiketiyse deste adı, değilse null. */
export function deckOf(tag) {
  const parts = tag.split('/').filter(Boolean);
  if (!parts.length || !CARD_TAGS.includes(fold(parts[0]))) return null;
  return parts.slice(1).join('/') || DEFAULT_DECK;
}

const CLOZE_OPEN_RE = /\{\{c(\d{1,3})::/g;
/**
 * `{{cN::metin::ipucu}}` parçalarını bulur. İçteki süslü ayraçlar dengelenir (`{{c1::\frac{1}{2}}}`).
 * @returns {{from: number, to: number, n: number, text: string, hint: string}[]}
 */
export function findClozes(text) {
  const out = [];
  CLOZE_OPEN_RE.lastIndex = 0;
  for (let m; (m = CLOZE_OPEN_RE.exec(text)); ) {
    const start = m.index + m[0].length;
    let depth = 0;
    let end = -1;
    for (let i = start; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') {
        if (depth) depth--;
        else if (text[i + 1] === '}') {
          end = i;
          break;
        }
      }
    }
    if (end < 0) break;
    const inner = text.slice(start, end);
    const sep = inner.lastIndexOf('::');
    const body = sep > 0 ? inner.slice(0, sep) : inner;
    if (body.trim()) out.push({ from: m.index, to: end + 2, n: Number(m[1]), text: body, hint: sep > 0 ? inner.slice(sep + 2).trim() : '' });
    CLOZE_OPEN_RE.lastIndex = end + 2;
  }
  return out;
}
const unclozed = (text) => {
  let out = '';
  let last = 0;
  for (const c of findClozes(text)) (out += text.slice(last, c.from) + c.text), (last = c.to);
  return out + text.slice(last);
};

// Gizlenen / gösterilen yerin işaretleri: Markdown işlendikten sonra arayüz bunları <span>'a çevirir.
export const MARK_OPEN = '\uE000';
export const MARK_CLOSE = '\uE001';
/**
 * Boşluk doldurma kartının Markdown'ı: `n` numaralı parçalar işaretlenir (gizliyken ipucu ya da "…"), ötekiler düz yazılır.
 * Formül içindeki boşluklar \boxed ile gösterilir (formülün içine işaret konamaz).
 */
export function clozeMarkdown(text, n, revealed) {
  const math = mathRanges(text);
  let out = '';
  let last = 0;
  for (const c of findClozes(text)) {
    const inMath = math.some(([a, b]) => c.from > a && c.to < b);
    let shown = c.text;
    if (c.n === n) {
      if (inMath) shown = revealed ? `\\boxed{${c.text}}` : `\\boxed{\\text{${(c.hint || '…').replace(/[\\{}$]/g, '')}}}`;
      else shown = MARK_OPEN + (revealed ? c.text : c.hint || '…') + MARK_CLOSE;
    }
    out += text.slice(last, c.from) + shown;
    last = c.to;
  }
  return out + text.slice(last);
}
/** Kod dışında kalan `$…$` / `$$…$$` aralıkları. */
function mathRanges(text) {
  const masked = text.replace(/`+[^`]*`+/g, blanks);
  return [...masked.matchAll(/\$\$[\s\S]+?\$\$|(?<![\\$])\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$(?!\d)/g)].map((m) => [m.index, m.index + m[0].length]);
}

/** Ayraç aramadan önce: kod, formül, bağlantı ve boşluk doldurma parçaları aynı uzunlukta boşlukla örtülür. */
function mask(text) {
  let out = text.replace(/`+[^`]*`+/g, blanks);
  for (const [a, b] of mathRanges(text)) out = out.slice(0, a) + ' '.repeat(b - a) + out.slice(b);
  for (const c of findClozes(text)) out = out.slice(0, c.from) + ' '.repeat(c.to - c.from) + out.slice(c.to);
  return out.replace(/!?\[\[[^[\]\n]*\]\]/g, blanks);
}

/** Satırdaki kart etiketi (deste adı) ve satırın yalnız etiketlerden oluşup oluşmadığı. */
function tagsIn(line) {
  const masked = mask(line);
  let deck = null;
  for (const m of masked.matchAll(TAG_RE)) deck ??= deckOf(m[2]);
  return { deck, only: deck != null && !line.replace(TAG_RE, '$1').trim() };
}
/** Karttan `#kart…` etiketlerini, blok kimliğini ve gereksiz boşluğu atar. isTag: hangi etiketlerin atılacağı. */
function clean(text, isTag = (tag) => deckOf(tag) != null) {
  const lines = text.split('\n').map((l) => {
    const masked = mask(l);
    let out = l;
    for (const m of [...masked.matchAll(TAG_RE)].reverse()) {
      if (!isTag(m[2])) continue;
      const at = m.index + m[1].length;
      out = out.slice(0, at).trimEnd() + (out.slice(at + m[2].length + 1).trim() ? ' ' + out.slice(at + m[2].length + 1).trimStart() : '');
    }
    return out.replace(BLOCK_ID_RE, '').trimEnd();
  });
  return lines.join('\n').replace(/^\s*\n/, '').trim();
}

/** `#card` / `#flashcard` eklenmeden önceki temizlik: kartın o zamanki kimliği bununla bulunur. */
const cleanOld = (text) => clean(text, (tag) => deckOf(tag) != null && fold(tag.split('/').find(Boolean) ?? '') === CARD_TAGS[0]);

// ---------- Kimlik ----------

/** 53 bitlik, 11 haneli (36 tabanında) özet; güvenlik için değil, kimlik için (cyrb53). */
export function hash(text) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0');
}
/** Boşluk ve büyük/küçük harf farkları kartın kimliğini değiştirmez. */
const canon = (text) => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
const excerptOf = (text) => canon(text).slice(0, 100);

function identity(kind, front, back, cloze) {
  const plain = kind === 'cloze' ? unclozed(front) : front;
  const answer = kind === 'cloze' ? findClozes(front).filter((c) => c.n === cloze).map((c) => c.text).join('\n') : back;
  const prefix = kind === 'basic' ? 'q' : kind === 'reverse' ? 'r' : `c${cloze}-`;
  return { base: prefix + hash(canon(plain)), backHash: hash(canon(answer)), excerpt: excerptOf(plain) };
}
/** old: kartın `cleanOld` ile temizlenmiş yüzleri. */
function make(kind, deck, front, back, line, group, old, cloze) {
  const id = identity(kind, front, back, cloze);
  const { base, backHash } = identity(kind, old[0], old[1], cloze);
  const was = base !== id.base || backHash !== id.backHash ? { was: { base, backHash } } : {};
  return { kind, deck, front, back, ...(cloze ? { cloze } : {}), line, group, ...id, ...was };
}

// ---------- Ayrıştırma ----------

/**
 * Nottaki kartlar, belge sırasıyla. Kod blokları, yorumlar ve frontmatter içindekiler sayılmaz.
 *
 * Kapsam: bir kart, içinden dışa doğru bölümlere (başlıklara) bakılarak desteye girer. Her bölümde sırayla:
 * kartın üstündeki en yakın etiketli paragraf → başlığın kendi etiketi → bölümde sonradan gelen, yalnız
 * etiketten oluşan bir satır. Hiçbiri yoksa frontmatter `tags`. Kartın kendi satırındaki etiket hepsinden önce
 * gelir ve yalnız o kartı etkiler.
 * @param {string} content
 * @returns {ParsedCard[]}
 */
export function parseCards(content) {
  const text = stripComments(content.replace(/\r\n?/g, '\n'));
  const skip = splitFrontmatter(text).lines;
  const lines = text.split('\n');
  const noteDeck = skip ? (parseNote(lines.slice(0, skip).join('\n')).tags.map(deckOf).find((d) => d != null) ?? null) : null;

  // 1) Bloklar: boş satırlarla ayrılan satır öbekleri; kod ve formül blokları bölünmez.
  /** @typedef {{ text: string, line: number, fenced: boolean }} Row */
  /** @type {{ rows: Row[], section: number }[]} */
  const blocks = [];
  const root = { level: 0, parent: -1, deck: null, tags: [] };
  /** @type {{ level: number, parent: number, deck: string | null, tags: { line: number, deck: string, only: boolean }[] }[]} */
  const sections = [root];
  let section = 0;
  /** @type {Row[]} */
  let rows = [];
  const flush = () => {
    if (rows.length) blocks.push({ rows, section });
    rows = [];
  };
  const track = fenceTracker();
  let afterList = false; // Liste sonrası girintili satırlar liste öğesinin devamıdır, kod değildir.
  for (let i = skip; i < lines.length; i++) {
    const line = lines[i];
    if (track(line)) {
      rows.push({ text: line, line: i, fenced: true });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const head = HEADING_RE.exec(line);
    if (head) {
      flush();
      const level = head[1].length;
      let parent = section;
      while (sections[parent].level >= level) parent = sections[parent].parent;
      sections.push({ level, parent, deck: tagsIn(head[2]).deck, tags: [] });
      section = sections.length - 1;
      afterList = false;
      // "## Soru" başlığının hemen altında `?` varsa başlık sorudur; yoksa kart üretmez.
      if (/^\s*\?\??\s*$/.test(lines[i + 1] ?? '')) rows.push({ text: head[2].replace(/\s+#+\s*$/, ''), line: i, fenced: false });
      continue;
    }
    if (!rows.length && /^(?: {4}|\t)/.test(line) && !afterList) {
      rows.push({ text: line, line: i, fenced: true }); // Girintili kod bloğu.
      continue;
    }
    if (ITEM_RE.test(line)) afterList = true;
    else if (!/^\s/.test(line) && !rows.length) afterList = false;
    const indentedCode = rows.length > 0 && rows.every((r) => r.fenced) && /^(?: {4}|\t)/.test(line) && /^(?: {4}|\t)/.test(rows[0].text);
    rows.push({ text: line.replace(/^(?:\s*>)+\s?/, ''), line: i, fenced: indentedCode });
  }
  flush();

  // 2) Her bloktan kart taslakları; kart içermeyen etiketli paragraflar bölümün destesini belirler.
  /** @type {{ kind: string, own: string | null, front: string, back: string, line: number, section: number, old: string[], two?: boolean }[]} */
  const drafts = [];
  for (const { rows, section } of blocks) {
    const before = drafts.length;
    const add = (kind, own, front, back, line, two = false) => {
      const [f, b] = [clean(front), clean(back)];
      if (f && b) drafts.push({ kind, own, front: f, back: b, line, section, old: [cleanOld(front), cleanOld(back)], two });
    };
    const own = (list) => list.filter((r) => !r.fenced).map((r) => tagsIn(r.text).deck).find((d) => d != null) ?? null;
    const at = rows.findIndex((r) => !r.fenced && /^\s*\?\??\s*$/.test(r.text));
    if (at > 0 && at < rows.length - 1) {
      const join = (list) => dedent(list.map((r) => r.text)).join('\n');
      add('basic', own(rows), join(rows.slice(0, at)), join(rows.slice(at + 1)), rows[0].line, rows[at].text.trim() === '??');
    } else {
      /** Boşluk doldurma birimi: bir paragraf ya da bir liste öğesi. */
      let unit = [];
      const endUnit = () => {
        const joined = unit.map((r) => r.text).join('\n');
        if (unit.length && findClozes(maskCode(joined)).length) {
          const first = joined.replace(ITEM_RE, '');
          add('cloze', own(unit), first, first, unit[0].line);
        }
        unit = [];
      };
      for (const r of rows) {
        if (r.fenced) {
          endUnit();
          continue;
        }
        const item = ITEM_RE.exec(r.text);
        if (item) endUnit();
        const line = r.text.replace(ITEM_RE, '');
        const sep = /\s(:{2,3})(?=\s)/.exec(mask(line));
        if (sep && !/^\s*\|/.test(line)) {
          endUnit();
          const pos = sep.index + 1;
          add('basic', tagsIn(line).deck, unclozed(line.slice(0, pos)), unclozed(line.slice(pos + sep[1].length)), r.line, sep[1].length === 3);
        } else unit.push(r);
      }
      endUnit();
    }
    // Kart içeren blokta yalnız etiketten oluşan satır bölümü etkiler; metin içindeki etiket o karta aittir.
    for (const r of rows) {
      const t = r.fenced ? null : tagsIn(r.text);
      if (t?.deck != null && (t.only || drafts.length === before)) sections[section].tags.push({ line: r.line, deck: t.deck, only: t.only });
    }
  }

  const scope = (d) => {
    for (let s = d.section; s >= 0; s = sections[s].parent) {
      const sec = sections[s];
      const above = sec.tags.filter((t) => t.line < d.line).at(-1);
      const found = above?.deck ?? sec.deck ?? sec.tags.find((t) => t.line > d.line && t.only)?.deck;
      if (found != null) return found;
    }
    return noteDeck;
  };

  /** @type {ParsedCard[]} */
  const out = [];
  for (const d of drafts) {
    const deck = d.own ?? scope(d);
    if (deck == null) continue;
    if (d.kind === 'cloze') {
      const numbers = [...new Set(findClozes(d.front).map((c) => c.n))].sort((a, b) => a - b);
      for (const n of numbers) out.push(make('cloze', deck, d.front, d.front, d.line, d.line, d.old, n));
      continue;
    }
    out.push(make('basic', deck, d.front, d.back, d.line, d.line, d.old));
    if (d.two) out.push(make('reverse', deck, d.back, d.front, d.line, d.line, [d.old[1], d.old[0]]));
  }
  return out;
}
const maskCode = (text) => text.replace(/`+[^`]*`+/g, blanks);
/** Ortak girintiyi atar (liste içinde yazılmış çok satırlı kartlar). */
function dedent(lines) {
  const width = Math.min(...lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)[0].length));
  return Number.isFinite(width) ? lines.map((l) => l.slice(width)) : lines;
}

// ---------- Kayıtlı durum ----------

/**
 * `.defter/cards.json`: her kart kendi satırlarında, anahtara göre sıralı yazılır; böylece iki cihazda farklı kartlar
 * çalışılınca git satırları kendisi birleştirir (aynı yere denk gelirse mergeStates devreye girer).
 * Kartın yolu yazılmaz: not taşınsa da yeniden adlandırılsa da durum kartın metniyle bulunur.
 * @typedef {import('./fsrs.js').CardState & { b: string, q: string }} Entry  b: cevabın özeti, q: sorunun başı
 * @typedef {{ version: 1, settings: { newPerDay: number, retention: number }, days: Record<string, { n: number, again: number }>, cards: Record<string, Entry> }} Store
 */

const DAY_RE = /^\d{4}-\d\d-\d\d$/;
const num = (v, lo, hi, fallback) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(v, lo), hi) : fallback);
const byKey = ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (obj) => Object.fromEntries(Object.entries(obj).sort(byKey));

/** Dosyadan (belki elle değiştirilmiş) okunan değeri düzgün bir duruma çevirir; bozuk kayıtlar atlanır. */
export function normalizeStore(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const cards = {};
  for (const [key, c] of Object.entries(obj(src.cards))) {
    if (!/^[a-z0-9~-]{4,80}$/.test(key) || !c || typeof c !== 'object') continue;
    if (!['learn', 'review', 'relearn'].includes(c.st) || !(c.s > 0) || !(c.d > 0)) continue;
    if (!(Date.parse(c.last) > 0) || typeof c.due !== 'string' || !(Date.parse(c.due) > 0)) continue;
    if (c.st === 'review' && !DAY_RE.test(c.due)) continue;
    cards[key] = {
      st: c.st,
      step: Math.round(num(c.step, 0, 9, 0)),
      s: num(c.s, 0.001, 36500, 1),
      d: num(c.d, 1, 10, 5),
      due: c.due,
      last: c.last,
      first: DAY_RE.test(c.first) ? c.first : dayOf(Date.parse(c.last)),
      n: Math.round(num(c.n, 1, 1e6, 1)),
      lapses: Math.round(num(c.lapses, 0, 1e6, 0)),
      b: typeof c.b === 'string' ? c.b : '',
      q: typeof c.q === 'string' ? c.q : '',
    };
  }
  const days = {};
  for (const [day, v] of Object.entries(obj(src.days))) {
    if (DAY_RE.test(day) && v?.n > 0) days[day] = { n: Math.round(v.n), again: Math.round(num(v.again, 0, v.n, 0)) };
  }
  const s = obj(src.settings);
  return {
    version: 1,
    settings: {
      newPerDay: Math.round(num(s.newPerDay, 0, 9999, DEFAULT_SETTINGS.newPerDay)),
      retention: Math.round(num(s.retention, 0.7, 0.97, DEFAULT_SETTINGS.retention) * 100) / 100,
    },
    days: sorted(days),
    cards: sorted(cards),
  };
}

/** Bir yanıtı (`entry`) kaydeder; `entry` null ise kart kaydını siler (yeni karta verilen yanıtı geri alma). */
export function putEntry(store, key, entry, day, { again = false, undo = false } = {}) {
  const cards = { ...store.cards };
  if (entry) cards[key] = entry;
  else delete cards[key];
  const old = store.days[day] ?? { n: 0, again: 0 };
  const step = undo ? -1 : 1;
  const next = { n: Math.max(0, old.n + step), again: Math.max(0, old.again + (again ? step : 0)) };
  const days = { ...store.days, [day]: next };
  if (!next.n) delete days[day];
  return { ...store, days: sorted(days), cards: sorted(cards) };
}

/**
 * İki cihazda ayrı ayrı değişmiş iki durumu birleştirir (`base`: ortak ata, bilinmiyorsa null).
 * Kart: yalnız bir taraf değiştirdiyse o, ikisi de değiştirdiyse son çalışılan kazanır. Gün sayaçları: farklar toplanır.
 */
export function mergeStores(base, mine, theirs) {
  const [o, a, b] = [normalizeStore(base), normalizeStore(mine), normalizeStore(theirs)];
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const cards = {};
  for (const key of new Set([...Object.keys(a.cards), ...Object.keys(b.cards)])) {
    const [x, y, z] = [a.cards[key], b.cards[key], o.cards[key]];
    if (x && y) cards[key] = same(x, z) ? y : same(y, z) ? x : Date.parse(y.last) > Date.parse(x.last) ? y : x;
    // Bir tarafta yok: öteki taraf ona ortak atadan beri dokunmadıysa silme (yeniden anahtarlama, geri alma) geçerlidir.
    else if (!z || !same(x ?? y, z)) cards[key] = x ?? y;
  }
  const days = {};
  for (const day of new Set([...Object.keys(a.days), ...Object.keys(b.days)])) {
    const zero = { n: 0, again: 0 };
    const [x, y, z] = [a.days[day] ?? zero, b.days[day] ?? zero, o.days[day] ?? zero];
    const n = Math.max(0, x.n + y.n - z.n);
    if (n) days[day] = { n, again: Math.min(n, Math.max(0, x.again + y.again - z.again)) };
  }
  const pick = (key) => (a.settings[key] === o.settings[key] ? b.settings[key] : a.settings[key]);
  return normalizeStore({ version: 1, settings: { newPerDay: pick('newPerDay'), retention: pick('retention') }, days, cards });
}

// ---------- Kart ↔ kayıt eşleştirme ----------

/** İki kısa metnin benzerliği (0-1): ortak harf ikilileri. */
export function similarity(a, b) {
  if (a === b) return 1;
  const grams = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
    return m;
  };
  const [x, y] = [grams(a), grams(b)];
  let common = 0;
  for (const [g, n] of x) common += Math.min(n, y.get(g) ?? 0);
  const total = Math.max(0, a.length - 1) + Math.max(0, b.length - 1);
  return total ? (2 * common) / total : 0;
}

/**
 * Kartlara kayıt anahtarı verir. Anahtar sorunun metninden türer: notun yeri, adı ve kartın cevabı değişse de aynı kalır.
 *  - Aynı soru farklı cevaplarla birden çok kez geçiyorsa her biri ayrı anahtar alır.
 *  - Aynı soru ve cevap birden çok notta geçiyorsa tek kart sayılır (ilki kalır).
 *  - Sorusu düzeltilmiş kart: sahipsiz kalmış, cevabı aynı ve sorusu çok benzeyen kayıt ona devredilir (`moves`).
 * @param {(ParsedCard & { path: string })[]} parsed
 * @param {Record<string, Entry>} entries
 * @param {{ complete?: boolean }} [opts] complete=false: notların bir bölümü okunamadı; devir yapılmaz
 * @returns {{ cards: Card[], moves: { from: string, to: string }[] }}
 */
export function assignKeys(parsed, entries, { complete = true } = {}) {
  /** @type {Map<string, (ParsedCard & { path: string })[]>} */
  const groups = new Map();
  const seen = new Set();
  const cards = [];
  for (const c of parsed) {
    const id = c.base + '|' + c.backHash;
    if (seen.has(id)) continue;
    seen.add(id);
    const card = { ...c, key: '' };
    cards.push(card);
    if (!groups.has(c.base)) groups.set(c.base, []);
    groups.get(c.base).push(card);
  }
  const used = new Set();
  const take = (card, key) => ((card.key = key), used.add(key));
  // `#card` / `#flashcard` geçen kartların önceden kalmış kaydı: anahtarı değişmeden kullanılmaya devam eder.
  const free = (key) => !!entries[key] && !used.has(key);
  for (const c of cards) {
    if (!c.was || free(c.base) || free(`${c.base}~${c.backHash}`)) continue;
    const { base, backHash } = c.was;
    if (free(`${base}~${backHash}`)) take(c, `${base}~${backHash}`);
    else if (free(base) && (entries[base].b === backHash || entries[base].b === c.backHash)) take(c, base);
  }
  // Cevabı da değişmiş olanlar (kaydı tam tutanlar yukarıda yerini aldıktan sonra).
  for (const c of cards) if (c.was && !c.key && c.was.base !== c.base && !free(c.base) && free(c.was.base)) take(c, c.was.base);
  for (const [base, list] of groups) {
    const alt = (card) => `${base}~${card.backHash}`;
    // Önce cevabı da tutan kayıtlar, sonra kalanlar (cevabı değişmiş kart) ana anahtarı alır.
    for (const c of list) {
      if (c.key) continue;
      if (entries[alt(c)] && !used.has(alt(c))) take(c, alt(c));
      else if (entries[base]?.b === c.backHash && !used.has(base)) take(c, base);
    }
    for (const c of list) if (!c.key) take(c, used.has(base) ? alt(c) : base);
  }
  const moves = [];
  if (complete) {
    const orphans = new Map();
    for (const [key, e] of Object.entries(entries)) {
      if (used.has(key) || !e.b) continue;
      if (!orphans.has(e.b)) orphans.set(e.b, []);
      orphans.get(e.b).push([key, e]);
    }
    const kind = (key) => /^[a-z]/.exec(key)[0];
    for (const c of cards) {
      if (entries[c.key]) continue;
      const pool = orphans.get(c.backHash) ?? [];
      const best = pool
        .filter(([key]) => kind(key) === kind(c.key))
        .map((item) => ({ item, score: similarity(item[1].q, c.excerpt) }))
        .sort((x, y) => y.score - x.score)[0];
      if (!best || best.score < 0.6) continue;
      pool.splice(pool.indexOf(best.item), 1);
      moves.push({ from: best.item[0], to: c.key });
    }
  }
  return { cards, moves };
}

/** Devirleri uygular: kaydı yeni anahtarına taşır ve soru özetini yeniler. */
export function applyMoves(store, moves, cards) {
  if (!moves.length) return store;
  const next = { ...store.cards };
  const byId = new Map(cards.map((c) => [c.key, c]));
  for (const { from, to } of moves) {
    if (!next[from] || next[to]) continue;
    next[to] = { ...next[from], q: byId.get(to)?.excerpt ?? next[from].q };
    delete next[from];
  }
  return { ...store, cards: sorted(next) };
}

// ---------- Sıra ve sayılar ----------

/** Bugün ilk kez çalışılan kart sayısı (günlük yeni kart sınırı için). */
export const newToday = (store, now) => {
  const today = dayOf(now);
  return Object.values(store.cards).filter((c) => c.first === today).length;
};
export const newLeft = (store, now) => Math.max(0, store.settings.newPerDay - newToday(store, now));

export const inDeck = (card, deck) => !deck || fold(card.deck) === fold(deck) || fold(card.deck).startsWith(fold(deck) + '/');

/** Bu süre içinde gelecek öğrenme kartları, başka kart kalmadıysa beklemeden sorulur. */
export const LEARN_AHEAD = 20 * 60_000;

/** Kartların bugünkü sayıları. `new` günlük sınırla kısıtlıdır, `fresh` hiç çalışılmamış bütün kartlardır. */
export function countCards(cards, store, now) {
  const today = dayOf(now);
  const out = { total: cards.length, new: 0, fresh: 0, learning: 0, due: 0 };
  for (const c of cards) {
    const e = store.cards[c.key];
    if (!e) out.fresh++;
    else if (isLearning(e)) out.learning += dayOf(Date.parse(e.due)) <= today ? 1 : 0;
    else if (e.due <= today) out.due++;
  }
  out.new = Math.min(out.fresh, newLeft(store, now));
  return out;
}

/** Desteler, üst desteleriyle birlikte ağaç sırasında; üst destenin sayıları alt desteleri de içerir. */
export function deckList(cards, store, now) {
  /** @type {Map<string, string>} */
  const names = new Map();
  for (const c of cards) {
    const parts = c.deck.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const name = parts.slice(0, i).join('/');
      if (!names.has(fold(name))) names.set(fold(name), name);
    }
  }
  const compare = (a, b) => {
    const [x, y] = [a.split('/'), b.split('/')];
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      const c = x[i].localeCompare(y[i], 'tr', { sensitivity: 'base', numeric: true });
      if (c) return c;
    }
    return x.length - y.length;
  };
  return [...names.values()].sort(compare).map((name) => ({
    name,
    label: name.split('/').at(-1),
    depth: name.split('/').length - 1,
    ...countCards(cards.filter((c) => inDeck(c, name)), store, now),
  }));
}

/**
 * Sıradaki kart: zamanı gelmiş öğrenme kartı → bugünkü tekrarlar → yeni kartlar (günlük sınır kadar) →
 * yakında gelecek öğrenme kartı. `recent`: az önce gösterilen kartların grupları; aynı kaynaktan üretilen kardeş
 * kart (ters yön, öteki boşluk) cevabı ele vermesin diye mümkünse araya başka kart konur.
 * @param {Card[]} cards
 * @param {Store} store
 * @param {number} now
 * @param {string[]} [recent]
 * @returns {Card | null}
 */
export function nextCard(cards, store, now, recent = []) {
  const today = dayOf(now);
  const learning = [];
  const review = [];
  const fresh = [];
  for (const c of cards) {
    const e = store.cards[c.key];
    if (!e) fresh.push(c);
    else if (isLearning(e)) learning.push([Date.parse(e.due), c]);
    else if (e.due <= today) review.push([e.due, hash(c.key + today), c]);
  }
  learning.sort((a, b) => a[0] - b[0]);
  review.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1));
  const ready = learning.filter(([at]) => at <= now).map(([, c]) => c);
  const rest = [...review.map((r) => r[2]), ...(newLeft(store, now) ? fresh : [])];
  const ahead = learning.filter(([at]) => at > now && at <= now + LEARN_AHEAD).map(([, c]) => c);
  const order = [...ready, ...rest];
  const free = (c) => !recent.includes(groupId(c));
  return order.find(free) ?? order[0] ?? ahead.find(free) ?? ahead[0] ?? null;
}
export const groupId = (card) => `${card.path}\n${card.group}`;

/** Bugün daha sonra (LEARN_AHEAD'den sonra) gelecek ilk öğrenme kartının anı; yoksa null. */
export function nextLearning(cards, store) {
  const times = cards.map((c) => store.cards[c.key]).filter(isLearning).map((e) => Date.parse(e.due));
  return times.length ? Math.min(...times) : null;
}

/** Olgun kart: aralığı üç haftayı geçmiş. */
const MATURE_DAYS = 21;
/** İstatistikler: aşamalara göre kartlar, son `span` günün yanıtları, gelecek `ahead` günün yükü, seri ve başarı. */
export function stats(cards, store, now, { span = 30, ahead = 14 } = {}) {
  const today = dayOf(now);
  const stages = { new: 0, learning: 0, young: 0, mature: 0 };
  const forecast = Array.from({ length: ahead }, (_, i) => ({ day: addDays(today, i), n: 0 }));
  for (const c of cards) {
    const e = store.cards[c.key];
    if (!e) stages.new++;
    else {
      if (isLearning(e)) stages.learning++;
      else if (dayDiff(dayOf(Date.parse(e.last)), e.due) >= MATURE_DAYS) stages.mature++;
      else stages.young++;
      const at = Math.max(0, dayDiff(today, isLearning(e) ? dayOf(Date.parse(e.due)) : e.due));
      if (at < ahead) forecast[at].n++;
    }
  }
  const history = Array.from({ length: span }, (_, i) => {
    const day = addDays(today, i - span + 1);
    return { day, n: store.days[day]?.n ?? 0, again: store.days[day]?.again ?? 0 };
  });
  const answers = history.reduce((sum, d) => sum + d.n, 0);
  const misses = history.reduce((sum, d) => sum + d.again, 0);
  // Bugün henüz çalışılmadıysa seri dünden sayılır.
  let streak = 0;
  for (let day = store.days[today] ? today : addDays(today, -1); store.days[day]; day = addDays(day, -1)) streak++;
  return { stages, forecast, history, today: store.days[today]?.n ?? 0, success: answers ? 1 - misses / answers : null, streak };
}
