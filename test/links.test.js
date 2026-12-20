import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createResolver, parseNote, rewriteLinks, splitLink } from '../shared/links.js';

test('splitLink hedef, başlık ve takma adı ayırır', () => {
  assert.deepEqual(splitLink('Not#Bölüm|görünen'), { target: 'Not', heading: 'Bölüm', alias: 'görünen' });
  assert.deepEqual(splitLink(' Not '), { target: 'Not', heading: '', alias: '' });
});

test('parseNote bağlantı ve etiketleri çıkarır, kodu atlar', () => {
  const { links, tags } = parseNote(
    ['# Başlık', 'Bak: [[A]] ve ![[resim.png]] #proje #alt/etiket', '`[[kod]]` #123', '```', '[[blok]] #yok', '```', '[[B#x|y]]'].join('\n'),
  );
  assert.deepEqual(
    links.map((l) => [l.target, l.line, l.embed]),
    [['A', 1, false], ['resim.png', 1, true], ['B', 6, false]],
  );
  assert.deepEqual(tags, ['proje', 'alt/etiket']);
});

test('createResolver: ad, yol, aynı klasör önceliği', () => {
  const resolve = createResolver(['Ana.md', 'a/Not.md', 'b/Not.md', 'b/c/Derin.md', 'img/foto.png']);
  assert.equal(resolve('ana'), 'Ana.md');
  assert.equal(resolve('Not', 'b/x.md'), 'b/Not.md');
  assert.equal(resolve('Not', 'Ana.md'), 'a/Not.md');
  assert.equal(resolve('a/Not'), 'a/Not.md');
  assert.equal(resolve('c/Derin'), 'b/c/Derin.md');
  assert.equal(resolve('../a/Not', 'b/x.md'), 'a/Not.md');
  assert.equal(resolve('foto.png'), 'img/foto.png');
  assert.equal(resolve('foto'), null);
  assert.equal(resolve('yok'), null);
});

test('rewriteLinks takma adı ve başlığı korur, kodu değiştirmez', () => {
  const src = '[[Eski]] [[Eski#b|ad]] ![[Eski]] `[[Eski]]` [[Diğer]]\n```\n[[Eski]]\n```';
  const out = rewriteLinks(src, (t) => (t === 'Eski' ? 'Yeni' : null));
  assert.equal(out, '[[Yeni]] [[Yeni#b|ad]] ![[Yeni]] `[[Eski]]` [[Diğer]]\n```\n[[Eski]]\n```');
  assert.equal(rewriteLinks(src, () => null), src);
});

test('frontmatter: etiketler, takma adlar ve satır kaydırma', async () => {
  const { splitFrontmatter, parseHeadings, extractSection } = await import('../shared/links.js');
  const src = '---\ntags: [iş, "#plan"]\naliases:\n  - Kısa Ad\nbaşlık: Deneme\n---\n# Bir\n[[A]] #gövde\n## İki\nmetin\n# Üç\nson';
  const fm = splitFrontmatter(src);
  assert.deepEqual(fm.data, { tags: ['iş', '#plan'], aliases: ['Kısa Ad'], başlık: 'Deneme' });
  assert.equal(fm.lines, 6);
  assert.ok(fm.body.startsWith('# Bir'));
  const note = parseNote(src);
  assert.deepEqual(note.tags, ['iş', 'plan', 'gövde']);
  assert.deepEqual(note.aliases, ['Kısa Ad']);
  assert.deepEqual(note.links, [{ target: 'A', line: 7, embed: false }]);
  assert.deepEqual(parseHeadings(src), [
    { level: 1, text: 'Bir', line: 6 },
    { level: 2, text: 'İki', line: 8 },
    { level: 1, text: 'Üç', line: 10 },
  ]);
  assert.equal(extractSection(src, 'iki'), '## İki\nmetin');
  assert.equal(extractSection(src, 'Bir'), '# Bir\n[[A]] #gövde\n## İki\nmetin');
  assert.equal(extractSection(src, 'yok'), null);
  assert.ok(extractSection(src).startsWith('# Bir'));
  assert.equal(splitFrontmatter('--- değil\nmetin').lines, 0);
  assert.equal(splitFrontmatter('---\n---\nx').body, 'x');
});

test('createResolver: takma ad yalnızca dosya adı eşleşmezse kullanılır', () => {
  const resolve = createResolver(['Uzun Not Adı.md', 'Kısa.md'], [['Uzun Not Adı.md', ['Kısa', 'UNA']]]);
  assert.equal(resolve('una'), 'Uzun Not Adı.md');
  assert.equal(resolve('Kısa'), 'Kısa.md');
});

test('Türkçe İ/ı harfleri bağlantı çözümlemede eşleşir', () => {
  const resolve = createResolver(['İki Işık.md']);
  assert.equal(resolve('iki ışık'), 'İki Işık.md');
  assert.equal(resolve('IKI IŞIK'), 'İki Işık.md');
});
