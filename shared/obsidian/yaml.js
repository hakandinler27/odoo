// parseYaml / stringifyYaml: shared/props.js'teki YAML alt kümesinin üstünde.
// Desteklenen: üst düzey `anahtar: değer`, metin/sayı/doğru-yanlış/null, tırnaklı metin, akış ve blok
// listeleri, bir-iki düzey iç içe eşlem ve liste. Desteklenmeyen (metin olarak kalır ya da atlanır):
// çapa/takma ad (&, *), etiketler (!!), çok belgeli akışlar, karmaşık anahtarlar, katlanmış (`>`) metnin
// ince kuralları, akış eşlemlerinin iç içe biçimleri.
import { formatProp, frontmatterBlock, parseProps } from '../props.js';

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;

/** Tırnaksız/tırnaklı tek bir değeri JS değerine çevirir. @param {string} src */
export function parseScalar(src) {
  const s = src.trim();
  if (s === '' || /^(?:null|~)$/i.test(s)) return null;
  if (/^true$/i.test(s)) return true;
  if (/^false$/i.test(s)) return false;
  if (NUMBER_RE.test(s)) return Number(s);
  if (s[0] === '"' && s.endsWith('"') && s.length > 1) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s[0] === "'" && s.endsWith("'") && s.length > 1) return s.slice(1, -1).replace(/''/g, "'");
  if (s[0] === '[' && s.endsWith(']')) return splitFlow(s.slice(1, -1)).map(parseScalar);
  if (s[0] === '{' && s.endsWith('}')) {
    const out = {};
    for (const part of splitFlow(s.slice(1, -1))) {
      const at = part.indexOf(':');
      if (at > 0) out[String(parseScalar(part.slice(0, at)))] = parseScalar(part.slice(at + 1));
    }
    return out;
  }
  return s.replace(/\s+#.*$/, '');
}

/** `a, "b, c", [d, e]` -> parçalar (tırnak ve parantez içindeki virgüller bölmez). */
function splitFlow(src) {
  const out = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      cur += c;
      if (c === '\\' && quote === '"') cur += src[++i] ?? '';
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
      cur += c;
    } else if (c === '[' || c === '{') {
      depth++;
      cur += c;
    } else if (c === ']' || c === '}') {
      depth--;
      cur += c;
    } else if (c === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur.trim() || out.length) out.push(cur);
  return out.map((p) => p.trim()).filter((p) => p !== '');
}

const indentOf = (line) => /^ */.exec(line)[0].length;
const KEY_RE = /^((?:"[^"]*"|'[^']*'|[^\s#:'"\-\[\]{}][^:#]*?))\s*:(?:\s+(.*))?$/;
const unquoteKey = (k) => (/^["']/.test(k) ? k.slice(1, -1) : k.trim());

/** Girintili blok (eşlem ya da liste) ayrıştırıcısı. @param {string[]} lines */
function parseBlock(lines, start, indent) {
  let i = start;
  const skip = () => {
    while (i < lines.length && (!lines[i].trim() || lines[i].trim().startsWith('#'))) i++;
  };
  skip();
  if (i >= lines.length || indentOf(lines[i]) < indent) return { value: null, next: i };
  const base = indentOf(lines[i]);
  const isSeq = /^-(\s|$)/.test(lines[i].trim());
  /** @type {any} */
  const out = isSeq ? [] : {};
  for (;;) {
    skip();
    if (i >= lines.length || indentOf(lines[i]) !== base) break;
    const text = lines[i].slice(base);
    if (isSeq) {
      const m = /^-(?:\s+(.*))?$/.exec(text);
      if (!m) break;
      const rest = (m[1] ?? '').trim();
      if (!rest) {
        const child = parseBlock(lines, i + 1, base + 1);
        out.push(child.value);
        i = child.next;
      } else if (KEY_RE.test(rest) && !/^["'\[{]/.test(rest)) {
        // `- anahtar: değer` : öğe bir eşlemdir; devam satırları `- `den sonraki hizadadır.
        const copy = lines.slice();
        copy[i] = ' '.repeat(base + 2) + rest;
        const child = parseBlock(copy, i, base + 2);
        out.push(child.value);
        i = child.next;
      } else {
        out.push(parseScalar(rest));
        i++;
      }
      continue;
    }
    const m = KEY_RE.exec(text);
    if (!m) break;
    const key = unquoteKey(m[1]);
    const rest = (m[2] ?? '').trim();
    if (/^[|>][-+]?$/.test(rest)) {
      // Blok metin: daha girintili satırlar olduğu gibi (|) ya da boşlukla birleştirilerek (>) alınır.
      const body = [];
      let j = i + 1;
      while (j < lines.length && (!lines[j].trim() || indentOf(lines[j]) > base)) body.push(lines[j++]);
      while (body.length && !body[body.length - 1].trim()) body.pop();
      const cut = Math.min(...body.filter((l) => l.trim()).map(indentOf), Infinity);
      const clean = body.map((l) => l.slice(Number.isFinite(cut) ? cut : 0));
      out[key] = (rest[0] === '|' ? clean.join('\n') : clean.join(' ').replace(/\s+/g, ' ')) + (rest.endsWith('-') || !clean.length ? '' : '\n');
      i = j;
    } else if (!rest) {
      const child = parseBlock(lines, i + 1, base + 1);
      // `anahtar:` altında aynı hizada `- öğe` de geçerli YAML'dır.
      if (child.value == null && i + 1 < lines.length) {
        let j = i + 1;
        while (j < lines.length && !lines[j].trim()) j++;
        if (j < lines.length && indentOf(lines[j]) === base && /^-(\s|$)/.test(lines[j].trim())) {
          const seq = parseBlock(lines, j, base);
          out[key] = seq.value;
          i = seq.next;
          continue;
        }
      }
      out[key] = child.value;
      i = child.next;
    } else {
      out[key] = parseScalar(rest);
      i++;
    }
  }
  return { value: out, next: i };
}

/**
 * YAML metnini JS değerine çevirir (alt küme; dosyanın başındaki açıklamaya bak).
 * @param {string} yaml
 * @returns {any}
 */
export function parseYaml(yaml) {
  const text = String(yaml ?? '').replace(/\r\n/g, '\n').replace(/^---[ \t]*\n/, '').replace(/\n---[ \t]*\n?$/, '\n');
  if (!text.trim()) return null;
  const lines = text.split('\n');
  const first = lines.find((l) => l.trim() && !l.trim().startsWith('#'));
  if (first == null) return null;
  // Tek bir değer ("42", "[a, b]") ya da blok.
  if (!/^-(\s|$)/.test(first.trim()) && !KEY_RE.test(first.trim())) return parseScalar(text.trim());
  return parseBlock(lines, 0, 0).value;
}

function quote(text) {
  return formatProp({ key: 'k', type: 'text', value: text, raw: null }).slice(3);
}

function emitScalar(v) {
  if (v == null) return 'null';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  if (v instanceof Date) return v.toISOString();
  const s = String(v);
  return s === '' ? '""' : quote(s);
}

function emit(value, indent) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (!value.length) return [pad + '[]'];
    return value.flatMap((item) => {
      if (item && typeof item === 'object' && !(item instanceof Date) && Object.keys(item).length) {
        const inner = emit(item, indent + 2);
        return [pad + '- ' + inner[0].slice(indent + 2), ...inner.slice(1)];
      }
      return [pad + '- ' + (item && typeof item === 'object' && !(item instanceof Date) ? (Array.isArray(item) ? '[]' : '{}') : emitScalar(item))];
    });
  }
  const out = [];
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined) continue;
    const key = /^[^\s\-#'"\[\]{}&*!|>%@`?:][^:#]*$/.test(k) && k === k.trim() ? k : JSON.stringify(k);
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if (Array.isArray(v) ? !v.length : !Object.keys(v).length) out.push(`${pad}${key}: ${Array.isArray(v) ? '[]' : '{}'}`);
      else out.push(`${pad}${key}:`, ...emit(v, indent + 2));
    } else if (typeof v === 'string' && v.includes('\n')) {
      out.push(`${pad}${key}: |${v.endsWith('\n') ? '' : '-'}`, ...v.replace(/\n$/, '').split('\n').map((l) => pad + '  ' + l));
    } else out.push(`${pad}${key}: ${emitScalar(v)}`);
  }
  return out;
}

/** JS değerini YAML metnine çevirir (sonunda satır sonu ile). @param {any} value */
export function stringifyYaml(value) {
  if (value == null) return '';
  if (typeof value !== 'object' || value instanceof Date) return emitScalar(value) + '\n';
  const lines = emit(value, 0);
  return lines.length ? lines.join('\n') + '\n' : Array.isArray(value) ? '[]\n' : '{}\n';
}

/** Notun frontmatter'ını nesne olarak döndürür (yoksa null). @param {string} text */
export function readFrontmatter(text) {
  const block = frontmatterBlock(text);
  if (!block) return null;
  const value = parseYaml(block.yaml);
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * processFrontMatter: frontmatter'ı nesne olarak `fn`e verir, değişiklikleri geri yazar.
 * Dokunulmayan anahtarların kaynak satırları (yorumlar, biçim) bire bir korunur.
 * @param {string} text notun tamamı
 * @param {(frontmatter: Record<string, any>) => void} fn
 * @returns {string} yeni metin
 */
export function editFrontmatter(text, fn) {
  const block = frontmatterBlock(text);
  const entries = block ? parseProps(block.yaml) : [];
  const before = {};
  for (const e of entries) if (e.key != null) before[e.key] = parseYaml(e.raw ?? '')?.[e.key] ?? null;
  const data = structuredClone(before);
  fn(data);
  const out = [];
  const seen = new Set();
  for (const e of entries) {
    if (e.key == null) out.push(e.raw ?? '');
    else if (seen.has(e.key)) continue;
    else if (Object.hasOwn(data, e.key) && data[e.key] !== undefined) {
      seen.add(e.key);
      out.push(same(before[e.key], data[e.key]) && e.raw != null ? e.raw : stringifyYaml({ [e.key]: data[e.key] }).replace(/\n$/, ''));
    } else seen.add(e.key);
  }
  for (const [k, v] of Object.entries(data)) {
    if (!seen.has(k) && v !== undefined) out.push(stringifyYaml({ [k]: v }).replace(/\n$/, ''));
  }
  const yaml = out.join('\n');
  if (!block) return yaml.trim() ? `---\n${yaml}\n---\n${text}` : text;
  return text.slice(0, block.from) + (yaml ? yaml + '\n' : '') + text.slice(block.to);
}
