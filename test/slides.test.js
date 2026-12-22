import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitScale, parseSlides, slideAt } from '../shared/slides.js';

const md = (text) => parseSlides(text).map((s) => s.md);

test('slaytlar `---` satırından bölünür; frontmatter ve kod içi sayılmaz', () => {
  const text = '---\nbaşlık: x\n---\n# Bir\n\n---\n\n```yaml\n---\na: 1\n---\n```\n\n---\n$$\na\n---\nb\n$$\n\n----\n| a |\n|---|\n| b |\n***\nson\n';
  assert.deepEqual(md(text), ['# Bir', '```yaml\n---\na: 1\n---\n```', '$$\na\n---\nb\n$$', '| a |\n|---|\n| b |\n***\nson']);
  assert.deepEqual(parseSlides(text).map((s) => [s.line, s.end]), [[3, 4], [6, 12], [14, 19], [21, 26]]);
});

test('boş slaytlar atlanır; boş not slayt üretmez', () => {
  assert.deepEqual(md('---\n---\n\n---\na\n\n---\n\n---\nb\n\n---\n'), ['a', 'b']);
  assert.deepEqual(md('  \n'), []);
  assert.deepEqual(md('tek'), ['tek']);
  assert.deepEqual(md('a\r\n\r\n---\r\nb\r\n'), ['a', 'b']);
});

test('konuşmacı notları: paragraf ya da slaytın sonuna dek', () => {
  const s = parseSlides('# A\n\nnot: girişte selam ver\ndevamı\n\ngörünen\n\nnote: ikinci\n\n---\n# B\nnot:\nbir\n\n- iki\n\n---\nNot: bu cümle slaytta kalır\n\n```\nnot: kod\n```\n%%gizli%%\n');
  assert.deepEqual(s.map((x) => x.md), ['# A\n\n\ngörünen', '# B', 'Not: bu cümle slaytta kalır\n\n```\nnot: kod\n```']);
  assert.deepEqual(s.map((x) => x.notes), ['girişte selam ver\ndevamı\n\nikinci', 'bir\n\n- iki', '']);
});

test('bağlantı ve dipnot tanımları her slaytta geçerlidir, tek başına slayt olmaz', () => {
  const s = parseSlides('[a][x] ve b[^1]\n\n---\nöteki\n\n---\n[x]: https://example.com\n[^1]: açıklama\n');
  assert.equal(s.length, 2);
  for (const x of s) assert.match(x.md, /\n\n\[x\]: https:\/\/example\.com\n\n\[\^1\]: açıklama$/);
});

test('imleçten başlama ve sığdırma', () => {
  const s = parseSlides('a\n\n---\nb\n\n---\nc\n');
  assert.deepEqual([0, 2, 3, 6, 99].map((l) => slideAt(s, l)), [0, 0, 1, 2, 2]);
  assert.equal(fitScale(() => true), 1);
  const k = fitScale((x) => x <= 0.62);
  assert.ok(k <= 0.62 && k > 0.6);
  assert.ok(fitScale(() => false) === 0.3);
});
