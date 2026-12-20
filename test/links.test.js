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
