// Çeviri denetimi: `node scripts/i18n-scan.js [dosya…]` (verilmezse bütün arayüz kodu).
//  - L ile sarılmamış, Türkçe harf içeren metinleri,
//  - sözlükte karşılığı olmayan L anahtarlarını,
//  - (dosya verilmezse) hiçbir yerde kullanılmayan sözlük anahtarlarını listeler.
// Bilerek Türkçe kalan metin (dosya biçimi, ayrıştırılan sözdizimi…) satırına ya da bir üstüne `i18n-ignore`,
// dosyanın bütünü için ilk satırlara `i18n-ignore-file` yorumu yazılır.
import fs from 'node:fs';
import path from 'node:path';
import { parseSync } from 'vite';
import { en } from '../shared/i18n/en.js';

const root = path.join(import.meta.dirname, '..');
const TURKISH = /[çğıöşüÇĞİÖŞÜ]/;

export function uiFiles() {
  return ['src', 'shared', 'electron', 'mobile/src']
    .flatMap((dir) => (fs.existsSync(path.join(root, dir)) ? fs.readdirSync(path.join(root, dir), { recursive: true }).map((f) => path.join(dir, String(f))) : []))
    .filter((f) => /\.(ts|js|cjs)$/.test(f) && !f.endsWith('.d.ts') && !f.includes('i18n'));
}

export function scan(file) {
  const code = fs.readFileSync(path.resolve(root, file), 'utf8');
  const lines = code.split('\n');
  const result = { bare: [], keys: [] };
  const ignoreFile = lines.slice(0, 5).some((l) => l.includes('i18n-ignore-file'));
  const lineOf = (pos) => code.slice(0, pos).split('\n').length;
  const isL = (n) => n?.type === 'Identifier' && n.name === 'L';
  const template = (q) => q.quasis.reduce((out, part, i) => out + (i ? `{${i - 1}}` : '') + part.value.cooked, '');
  const add = (key, node) => result.keys.push({ key, line: lineOf(node.start), args: 0 });
  const visit = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(visit);
    if (n.type === 'TaggedTemplateExpression' && isL(n.tag)) return add(template(n.quasi), n), visit(n.quasi.expressions);
    if (n.type === 'CallExpression' && isL(n.callee)) {
      const walkArg = (a) => {
        if (a?.type === 'Literal' && typeof a.value === 'string') add(a.value, a);
        else if (a?.type === 'TemplateLiteral' && !a.expressions.length) add(a.quasis[0].value.cooked, a);
        else if (a?.type === 'ConditionalExpression') (visit(a.test), walkArg(a.consequent), walkArg(a.alternate));
        else visit(a);
      };
      walkArg(n.arguments[0]);
      return visit(n.arguments.slice(1));
    }
    const text = n.type === 'Literal' && typeof n.value === 'string' ? n.value : n.type === 'TemplateElement' ? n.value.cooked : null;
    if (text && TURKISH.test(text) && !ignoreFile) {
      const line = lineOf(n.start);
      if (![lines[line - 1], lines[line - 2]].some((l) => l?.includes('i18n-ignore'))) result.bare.push({ text: text.trim().slice(0, 100), line });
    }
    for (const k in n) if (k !== 'parent' && k !== 'start' && k !== 'end') visit(n[k]);
  };
  const parsed = parseSync(path.basename(file), code);
  if (parsed.errors?.length) throw new Error(`${file}: ${parsed.errors[0].message}`);
  visit(parsed.program);
  return result;
}

/** index.html'deki durağan metinler ve ipuçları. */
export function htmlKeys() {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/[\s\S]*<body>/, '');
  const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  return [...html.replace(/<[^>]*>/g, '\0').split('\0'), ...[...html.matchAll(/(?:title|placeholder|aria-label)="([^"]*)"/g)].map((m) => m[1])]
    .map((s) => decode(s).trim().replace(/\s+/g, ' '))
    .filter((s) => /\p{L}{2}/u.test(s));
}

export function report(files) {
  const bare = [];
  const missing = [];
  const used = new Set(htmlKeys());
  for (const f of files) {
    const r = scan(f);
    for (const b of r.bare) bare.push(`${f}:${b.line}  ${b.text}`);
    for (const k of r.keys) (used.add(k.key), Object.hasOwn(en, k.key) || missing.push(`${f}:${k.line}  ${k.key}`));
  }
  return { bare, missing, unused: Object.keys(en).filter((k) => !used.has(k)) };
}

if (process.argv[1] === import.meta.filename) {
  const files = process.argv.slice(2);
  const r = report(files.length ? files.map((f) => path.relative(root, path.resolve(f))) : uiFiles());
  console.log(`# sarılmamış: ${r.bare.length}\n${r.bare.join('\n')}\n\n# çevirisi yok: ${r.missing.length}\n${r.missing.join('\n')}`);
  if (!files.length) console.log(`\n# index.html: ${htmlKeys().filter((k) => !Object.hasOwn(en, k) && k !== 'Onedaisy Note').join(' | ')}\n\n# kullanılmayan: ${r.unused.length}\n${r.unused.join('\n')}`);
}
