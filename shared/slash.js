// Eğik çizgi (`/`) menüsünün yan etkisiz mantığı: komut listesi, menünün ne zaman açılacağı, süzme ve
// seçilen komutun satıra uygulanması. Arayüz tarafı src/slash.ts içindedir.
import { fold } from './links.js';

/**
 * @typedef {{ id: string, label: string, aliases: string[], hint: string, icon: string, inline?: boolean }} SlashCommand
 *   inline: imlecin olduğu yere metin ekler (alıntı satırında da kullanılabilir), hint: menüde sağda gösterilen yazım
 */

/** @type {SlashCommand[]} */
export const SLASH_COMMANDS = [
  { id: 'h1', label: 'Başlık 1', aliases: ['heading 1', 'h1', 'title'], hint: '#', icon: 'h1' },
  { id: 'h2', label: 'Başlık 2', aliases: ['heading 2', 'h2'], hint: '##', icon: 'h2' },
  { id: 'h3', label: 'Başlık 3', aliases: ['heading 3', 'h3'], hint: '###', icon: 'h3' },
  { id: 'h4', label: 'Başlık 4', aliases: ['heading 4', 'h4'], hint: '####', icon: 'h4' },
  { id: 'bullet', label: 'Madde listesi', aliases: ['bulleted list', 'unordered list', 'ul', 'liste'], hint: '-', icon: 'bullet' },
  { id: 'ordered', label: 'Numaralı liste', aliases: ['numbered list', 'ordered list', 'ol', 'liste'], hint: '1.', icon: 'ordered' },
  { id: 'task', label: 'Görev', aliases: ['task', 'todo', 'to-do', 'checkbox', 'yapılacak', 'onay kutusu'], hint: '- [ ]', icon: 'task' },
  { id: 'table', label: 'Tablo', aliases: ['table', 'grid'], hint: '| |', icon: 'table' },
  { id: 'callout', label: 'Bilgi kutusu', aliases: ['callout', 'info', 'note', 'not kutusu'], hint: '> [!note]', icon: 'callout' },
  { id: 'callout-tip', label: 'İpucu kutusu', aliases: ['callout tip', 'hint'], hint: '> [!tip]', icon: 'callout' },
  { id: 'callout-warning', label: 'Uyarı kutusu', aliases: ['callout warning', 'dikkat'], hint: '> [!warning]', icon: 'callout' },
  { id: 'code', label: 'Kod bloğu', aliases: ['code', 'fence', 'snippet'], hint: '```', icon: 'code' },
  { id: 'math', label: 'Matematik', aliases: ['math', 'equation', 'latex', 'formül', 'denklem'], hint: '$$', icon: 'math' },
  { id: 'mermaid', label: 'Mermaid diyagramı', aliases: ['mermaid', 'diagram', 'flowchart', 'akış şeması'], hint: 'mermaid', icon: 'diagram' },
  { id: 'divider', label: 'Ayırıcı çizgi', aliases: ['divider', 'horizontal rule', 'hr', 'separator', 'yatay çizgi'], hint: '---', icon: 'divider' },
  { id: 'quote', label: 'Alıntı', aliases: ['quote', 'blockquote'], hint: '>', icon: 'quote' },
  { id: 'link', label: 'Not bağlantısı', aliases: ['link to note', 'page link', 'wikilink', 'bağlantı'], hint: '[[ ]]', icon: 'link', inline: true },
  { id: 'image', label: 'Görsel', aliases: ['image', 'picture', 'photo', 'resim', 'fotoğraf'], hint: 'dosya seç', icon: 'image', inline: true },
  { id: 'date', label: 'Bugünün tarihi', aliases: ['date', 'today', 'tarih'], hint: '', icon: 'date', inline: true },
  { id: 'time', label: 'Saat', aliases: ['time', 'now', 'şimdi'], hint: '', icon: 'time', inline: true },
  { id: 'template', label: 'Şablon ekle', aliases: ['template'], hint: '', icon: 'template', inline: true },
  { id: 'table-view', label: 'Tablo görünümü', aliases: ['table view', 'database', 'query', 'veritabanı', 'sorgu'], hint: '```tablo', icon: 'database' },
];

/** Aramada büyük/küçük harf ve Türkçe harfler fark etmez: "baslik" -> "Başlık". @param {string} s */
const key = (s) => fold(s).normalize('NFD').replace(/\p{M}/gu, '');

/**
 * İmlecin solundaki satır metni bir menü komutu yazıyor mu? `/` satır başında ya da boşluktan sonra olmalı;
 * yarım kalmış satır içi kod, matematik, bağlantı ve HTML etiketi içinde menü açılmaz.
 * @param {string} before
 * @returns {{ from: number, query: string } | null} from: `/` işaretinin satırdaki yeri
 */
export function slashContext(before) {
  const m = /(?:^|\s)\/((?:[\p{L}\p{N}][\p{L}\p{N} -]{0,30})?)$/u.exec(before);
  if (!m || / {2}$/.test(m[1])) return null;
  const from = before.length - m[1].length - 1;
  const head = before.slice(0, from);
  if ((head.match(/`+/g) ?? []).length % 2) return null;
  if (/\[\[[^\]]*$/.test(head) || /\]\([^)]*$/.test(head) || /<[a-zA-Z!/][^>]*$/.test(head)) return null;
  // Kapanmamış `$x`: rakam ve boşluktan önceki `$` para birimidir.
  const dollars = head.replace(/\\\$/g, '').replace(/\$\$?[^$\s](?:[^$]*[^$\s])?\$\$?/g, '');
  if (/\$[^\s\d$]/.test(dollars)) return null;
  return { from, query: m[1] };
}

/**
 * Komutları sorguya göre süzer; adın başındaki eşleşme önce, sonra kelime başı, sonra eş adlar gelir.
 * @param {string} query @param {SlashCommand[]} [list]
 * @returns {SlashCommand[]}
 */
export function filterSlash(query, list = SLASH_COMMANDS) {
  const q = key(query).trim();
  if (!q) return list;
  const score = (/** @type {SlashCommand} */ c) => {
    const label = key(c.label);
    if (label.startsWith(q)) return 0;
    const names = c.aliases.map(key);
    if (names.includes(q)) return 1;
    if (label.includes(' ' + q)) return 2;
    if (names.some((a) => a.startsWith(q))) return 3;
    if (names.some((a) => a.includes(' ' + q))) return 4;
    return q.length > 2 && (label.includes(q) || names.some((a) => a.includes(q))) ? 5 : -1;
  };
  return list
    .map((c, i) => ({ c, i, s: score(c) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((x) => x.c);
}

const PREFIX = /** @type {Record<string, string>} */ ({
  h1: '# ', h2: '## ', h3: '### ', h4: '#### ', bullet: '- ', ordered: '1. ', task: '- [ ] ', quote: '> ',
});
const MARKER_RE = /^(?:#{1,6}[ \t]+|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\](?:[ \t]+|$))?)/;

/** Blok gövdeleri; U+0001 imlecin yerini (iki tane ise seçimi) gösterir. @param {string} id @param {string} starter */
function bodyOf(id, starter) {
  switch (id) {
    case 'table': return ['| \u0001Başlık 1\u0001 | Başlık 2 |', '| --- | --- |', '|  |  |', '|  |  |'];
    case 'callout': return ['> [!note] \u0001'];
    case 'callout-tip': return ['> [!tip] \u0001'];
    case 'callout-warning': return ['> [!warning] \u0001'];
    case 'code': return ['```', '\u0001', '```'];
    case 'math': return ['$$', '\u0001', '$$'];
    case 'mermaid': return ['```mermaid', 'flowchart TD', '  A[\u0001Başla\u0001] --> B[Bitir]', '```'];
    case 'divider': return ['---', '', '\u0001'];
    case 'table-view': return [...starter.replace(/\n+$/, '').split('\n'), '', '\u0001'];
    default: return null;
  }
}

/**
 * Blok komutunu uygular: `/sorgu` satırdan çıkarılır, satır yeni metinle değiştirilir. Başlık, liste ve alıntı
 * satırın türünü değiştirir; tablo, kod gibi bloklar boş satırın yerine, dolu satırın altına gelir.
 * @param {{ id: string, line: string, from: number, to: number, prev?: string | null, next?: string | null, starter?: string }} o
 *   from..to: satırdaki `/sorgu` aralığı, prev/next: komşu satırlar (yoksa null)
 * @returns {{ insert: string, anchor: number, head: number } | null} insert satırın yerine geçer; anchor/head ona göre
 */
export function slashEdit({ id, line, from, to, prev = null, next = null, starter = '' }) {
  const text = (line.slice(0, from) + line.slice(to)).replace(/[ \t]+$/, to >= line.length ? '' : '$&');
  const indent = /^[ \t]*/.exec(line)?.[0] ?? '';
  const inner = text.slice(indent.length);
  const marker = MARKER_RE.exec(inner + (inner && !/\s$/.test(inner) ? ' ' : ''))?.[0] ?? '';
  const rest = inner.slice(marker.length);
  const prefix = PREFIX[id];
  if (prefix) {
    // Başlık girintisizdir; öteki türler öğenin düzeyini korur.
    const start = (id[0] === 'h' ? '' : indent) + prefix;
    const at = start.length + Math.max(0, Math.min(rest.length, from - indent.length - marker.length));
    return { insert: start + rest, anchor: at, head: at };
  }
  const body = bodyOf(id, starter);
  if (!body) return null;
  const blank = (/** @type {string | null} */ s) => s === null || !s.trim();
  const empty = !rest.trim();
  const isItem = /^(?:[-*+]|\d+[.)])/.test(marker);
  const pad = !empty && isItem ? indent + ' '.repeat(marker.replace(/\[[ xX]\][ \t]*$/, '').length) : indent;
  const lines = body.map((l) => (l ? pad + l : l));
  // Ayırıcı ve tablo görünümünün gövdesi zaten imlecin geleceği boş satırla biter.
  if (empty) {
    if (!blank(prev)) lines.unshift('');
  } else lines.unshift(text.trimEnd(), '');
  if (!blank(next) && lines[lines.length - 1].trim() !== '\u0001') lines.push('');
  const raw = lines.join('\n');
  const a = raw.indexOf('\u0001');
  const insert = raw.replaceAll('\u0001', '');
  const z = raw.lastIndexOf('\u0001');
  return { insert, anchor: a, head: z > a ? z - 1 : a };
}
