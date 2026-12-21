import test from 'node:test';
import assert from 'node:assert/strict';
import { diffSeq, diffTexts, diffWords } from '../shared/diff.js';

const rebuild = (a, b) => {
  const steps = diffSeq(a, b);
  assert.deepEqual(steps.filter((s) => s.op !== 'add').map((s) => a[s.a]), a);
  assert.deepEqual(steps.filter((s) => s.op !== 'del').map((s) => b[s.b]), b);
  return steps;
};

test('diffSeq: her iki dizi de işlemlerden geri kurulur', () => {
  rebuild([], []);
  rebuild(['a'], []);
  rebuild([], ['a', 'b']);
  rebuild(['a', 'b', 'c'], ['a', 'x', 'c']);
  rebuild('ABCABBA'.split(''), 'CBABAC'.split(''));
  rebuild(['x', 'a', 'b'], ['a', 'b', 'y']);
  const steps = rebuild('ABCABBA'.split(''), 'CBABAC'.split(''));
  assert.equal(steps.filter((s) => s.op === 'eq').length, 4); // en uzun ortak alt dizi
});

test('diffSeq: rastgele dizilerde tutarlı', () => {
  let seed = 7;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
  for (let t = 0; t < 200; t++) {
    const a = Array.from({ length: rnd(12) }, () => 'abcd'[rnd(4)]);
    const b = Array.from({ length: rnd(12) }, () => 'abcd'[rnd(4)]);
    rebuild(a, b);
  }
});

test('diffTexts: aynı metinler', () => {
  const d = diffTexts('a\nb\n', 'a\r\nb\r\n');
  assert.equal(d.identical, true);
  assert.ok(d.rows.every((r) => r.type === 'eq'));
});

test('diffTexts: ekleme, silme ve değişiklik', () => {
  const d = diffTexts('# Başlık\nelma armut kiraz\nsilinecek\nson', '# Başlık\nelma ayva kiraz\nson\nyeni satır');
  assert.deepEqual(d.rows.map((r) => r.type), ['eq', 'change', 'del', 'eq', 'add']);
  assert.deepEqual([d.added, d.removed, d.changed], [1, 1, 1]);
  const ch = d.rows[1];
  assert.deepEqual([ch.ln, ch.rn], [2, 2]);
  assert.equal(ch.left.slice(...ch.marks.a[0]), 'armut');
  assert.equal(ch.right.slice(...ch.marks.b[0]), 'ayva');
  assert.deepEqual([d.rows[2].ln, d.rows[2].rn], [3, null]);
  assert.deepEqual([d.rows[4].ln, d.rows[4].rn], [null, 4]);
});

test('diffTexts: benzemeyen satırlar değişiklik sayılmaz', () => {
  const d = diffTexts('tamamen başka bir cümle', 'xyz 123');
  assert.deepEqual(d.rows.map((r) => r.type), ['del', 'add']);
});

test('diffWords: Türkçe harfler kelime içinde bölünmez', () => {
  const m = diffWords('çığ düştü', 'çiğ düştü');
  assert.deepEqual(m.a, [[0, 3]]);
  assert.deepEqual(m.b, [[0, 3]]);
});
