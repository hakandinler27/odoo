// Eğik çizgi (`/`) menüsünün yan etkisiz mantığı: komut listesi, menünün ne zaman açılacağı, süzme ve
// seçilen komutun satıra uygulanması. Arayüz tarafı src/slash.ts içindedir.
// i18n-ignore-file: eş adlar iki dilde de aranır; görünen adlar L ile alınır.
import { L } from './i18n.js';
import { fold } from './links.js';

/**
 * @typedef {{ id: string, label: string, aliases: string[], hint: string, icon: string, inline?: boolean }} SlashCommand
 *   label: arayüz dilinde görünen ad (Türkçesi de eş adlardadır), inline: imlecin olduğu yere metin ekler (alıntı satırında da kullanılabilir), hint: menüde sağda gösterilen yazım
 */

/** @type {SlashCommand[]} */
export const SLASH_COMMANDS = [
  { id: 'h1', get label() { return L('Başlık 1'); }, aliases: ['Başlık 1', 'heading 1', 'h1', 'title'], hint: '#', icon: 'h1' },
  { id: 'h2', get label() { return L('Başlık 2'); }, aliases: ['Başlık 2', 'heading 2', 'h2'], hint: '##', icon: 'h2' },
  { id: 'h3', get label() { return L('Başlık 3'); }, aliases: ['Başlık 3', 'heading 3', 'h3'], hint: '###', icon: 'h3' },
  { id: 'h4', get label() { return L('Başlık 4'); }, aliases: ['Başlık 4', 'heading 4', 'h4'], hint: '####', icon: 'h4' },
  { id: 'bullet', get label() { return L('Madde listesi'); }, aliases: ['Madde listesi', 'bulleted list', 'unordered list', 'ul', 'liste'], hint: '-', icon: 'bullet' },
  { id: 'ordered', get label() { return L('Numaralı liste'); }, aliases: ['Numaralı liste', 'numbered list', 'ordered list', 'ol', 'liste'], hint: '1.', icon: 'ordered' },
  { id: 'task', get label() { return L('Görev'); }, aliases: ['Görev', 'task', 'todo', 'to-do', 'checkbox', 'yapılacak', 'onay kutusu'], hint: '- [ ]', icon: 'task' },
  { id: 'table', get label() { return L('Tablo'); }, aliases: ['Tablo', 'table', 'grid'], hint: '| |', icon: 'table' },
  { id: 'callout', get label() { return L('Bilgi kutusu'); }, aliases: ['Bilgi kutusu', 'callout', 'info', 'note', 'not kutusu'], hint: '> [!note]', icon: 'callout' },
  { id: 'callout-tip', get label() { return L('İpucu kutusu'); }, aliases: ['İpucu kutusu', 'callout tip', 'tip callout', 'hint'], hint: '> [!tip]', icon: 'callout' },
  { id: 'callout-warning', get label() { return L('Uyarı kutusu'); }, aliases: ['Uyarı kutusu', 'callout warning', 'warning callout', 'dikkat'], hint: '> [!warning]', icon: 'callout' },
  { id: 'code', get label() { return L('Kod bloğu'); }, aliases: ['Kod bloğu', 'code', 'code block', 'fence', 'snippet'], hint: '```', icon: 'code' },
  { id: 'math', get label() { return L('Matematik'); }, aliases: ['Matematik', 'math', 'equation', 'latex', 'formül', 'denklem'], hint: '$$', icon: 'math' },
  { id: 'mermaid', get label() { return L('Mermaid diyagramı'); }, aliases: ['Mermaid diyagramı', 'mermaid', 'mermaid diagram', 'diagram', 'flowchart', 'akış şeması'], hint: 'mermaid', icon: 'diagram' },
  { id: 'divider', get label() { return L('Ayırıcı çizgi'); }, aliases: ['Ayırıcı çizgi', 'divider', 'horizontal rule', 'hr', 'separator', 'yatay çizgi'], hint: '---', icon: 'divider' },
  { id: 'quote', get label() { return L('Alıntı'); }, aliases: ['Alıntı', 'quote', 'blockquote'], hint: '>', icon: 'quote' },
  { id: 'link', get label() { return L('Not bağlantısı'); }, aliases: ['Not bağlantısı', 'note link', 'link to note', 'page link', 'wikilink', 'bağlantı'], hint: '[[ ]]', icon: 'link', inline: true },
  { id: 'image', get label() { return L('Görsel'); }, aliases: ['Görsel', 'image', 'picture', 'photo', 'resim', 'fotoğraf'], get hint() { return L('dosya seç'); }, icon: 'image', inline: true },
  { id: 'date', get label() { return L('Bugünün tarihi'); }, aliases: ['Bugünün tarihi', 'date', 'today', 'tarih'], hint: '', icon: 'date', inline: true },
  { id: 'time', get label() { return L('Saat'); }, aliases: ['Saat', 'time', 'now', 'şimdi'], hint: '', icon: 'time', inline: true },
  { id: 'template', get label() { return L('Şablon ekle'); }, aliases: ['Şablon ekle', 'template', 'insert template'], hint: '', icon: 'template', inline: true },
  { id: 'table-view', get label() { return L('Tablo görünümü'); }, aliases: ['Tablo görünümü', 'table view', 'database', 'query', 'veritabanı', 'sorgu'], hint: '```tablo', icon: 'database' },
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
    case 'table': return [`| \u0001${L('Başlık 1@@tablo')}\u0001 | ${L('Başlık 2@@tablo')} |`, '| --- | --- |', '|  |  |', '|  |  |'];
    case 'callout': return ['> [!note] \u0001'];
    case 'callout-tip': return ['> [!tip] \u0001'];
    case 'callout-warning': return ['> [!warning] \u0001'];
    case 'code': return ['```', '\u0001', '```'];
    case 'math': return ['$$', '\u0001', '$$'];
    case 'mermaid': return ['```mermaid', 'flowchart TD', `  A[\u0001${L('Başla@@diyagram')}\u0001] --> B[${L('Bitir@@diyagram')}]`, '```'];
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
