// Arama sorgusu ayrıştırma ve eşleştirme (ana süreç arar, arayüz vurgular).
import { basename, fold, noteName } from './links.js';

const TOKEN_RE = /(-?)(?:(tag|path|file|etiket|yol|dosya):)?(?:"([^"]*)"|\/((?:\\.|[^/\\])+)\/|(\S+))/giu;
const KEYS = { tag: 'tag', etiket: 'tag', path: 'path', yol: 'path', file: 'file', dosya: 'file' };

/**
 * Sorguyu VEYA ile ayrılmış gruplara böler; grup içindeki tüm koşullar sağlanmalıdır.
 *   kelime · "tam ifade" · -hariç · tag:proje · #proje · path:klasör · file:ad · /regex/ · a OR b
 * @param {string} query
 * @returns {{neg: boolean, kind: 'text' | 'regex' | 'tag' | 'path' | 'file', value: string, raw?: string, re?: RegExp}[][]}
 */
export function parseQuery(query) {
  const groups = [[]];
  for (const m of query.matchAll(TOKEN_RE)) {
    const [, minus, key, phrase, regex, word] = m;
    if (!key && !minus && (word === 'OR' || word === 'VEYA')) {
      if (groups.at(-1).length) groups.push([]);
      continue;
    }
    const neg = minus === '-';
    let kind = key ? KEYS[key.toLowerCase()] : 'text';
    let value = phrase ?? word ?? '';
    if (regex != null && !key) {
      try {
        groups.at(-1).push({ neg, kind: 'regex', value: regex, re: new RegExp(regex, 'iu') });
        continue;
      } catch {
        value = regex; // Geçersiz ifade düz metin gibi aranır.
      }
    } else if (regex != null) value = regex;
    if (kind === 'text' && phrase == null && /^#[\p{L}\p{N}_]/u.test(value)) kind = 'tag';
    if (kind === 'tag') value = value.replace(/^#/, '');
    const raw = value; // Büyük/küçük harfe duyarlı değiştirme için yazıldığı hâli (shared/replace.js).
    value = fold(value);
    if (value) groups.at(-1).push({ neg, kind, value, raw });
  }
  return groups.filter((g) => g.length);
}

/** Sonuçlarda vurgulanacak metinler. */
export function highlightTerms(query) {
  return parseQuery(query)
    .flat()
    .filter((c) => !c.neg && (c.kind === 'text' || c.kind === 'tag'))
    .map((c) => (c.kind === 'tag' ? '#' + c.value : c.value));
}

const hasTag = (tags, value) => tags.some((t) => fold(t) === value || fold(t).startsWith(value + '/'));

function test(clause, note) {
  switch (clause.kind) {
    case 'tag':
      return hasTag(note.tags, clause.value);
    case 'path':
      return note.path.includes(clause.value);
    case 'file':
      return note.name.includes(clause.value);
    case 'regex':
      return clause.re.test(note.content);
    default:
      return note.body.includes(clause.value) || note.name.includes(clause.value);
  }
}

/**
 * @param {ReturnType<typeof parseQuery>} groups
 * @param {{path: string, content: string, tags: string[]}} raw
 * @returns {{hits: {line: number, text: string}[], score: number} | null}
 */
export function matchNote(groups, raw) {
  const note = {
    path: fold(raw.path),
    name: fold(noteName(basename(raw.path))),
    body: fold(raw.content),
    content: raw.content,
    tags: raw.tags,
  };
  const group = groups.find((g) => g.every((c) => test(c, note) !== c.neg));
  if (!group) return null;
  const positive = group.filter((c) => !c.neg);
  const inLine = (line, lower) =>
    positive.some((c) =>
      c.kind === 'text'
        ? lower.includes(c.value)
        : c.kind === 'regex'
          ? c.re.test(line)
          : c.kind === 'tag' && new RegExp(`(^|[\\s(])#${c.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_-])`, 'u').test(lower),
    );
  const hits = [];
  let count = 0;
  const lines = raw.content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim() || !inLine(lines[i], fold(lines[i]))) continue;
    count++;
    if (hits.length < 5) hits.push({ line: i, text: lines[i].trim().slice(0, 200) });
  }
  const texts = positive.filter((c) => c.kind === 'text');
  const nameMatch = texts.length > 0 && texts.every((c) => note.name.includes(c.value));
  return { hits, score: (nameMatch ? 1000 : 0) + count };
}
