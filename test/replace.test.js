import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Vault } from '../electron/vault.js';
import { fold } from '../shared/links.js';
import { findMatches, foldWithMap, planReplace, planVaultReplace, replaceTarget } from '../shared/replace.js';

const clauseOf = (query) => {
  const target = replaceTarget(query);
  assert.ok(target.clause, target.reason);
  return target.clause;
};
const run = (content, query, replacement, opts) => planReplace(content, clauseOf(query), replacement, opts);

async function makeVault(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-'));
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
  return new Vault(root).open({ watch: false });
}
const read = (v, rel) => fs.readFile(path.join(v.root, rel), 'utf8');

test('değiştirilecek koşul: tek metin / ifade / regex, süzgeçler serbest', () => {
  assert.equal(replaceTarget('elma').clause.value, 'elma');
  assert.equal(replaceTarget('"İki Kelime" tag:proje -taslak path:işler').clause.raw, 'İki Kelime');
  assert.equal(replaceTarget('/a(\\d)/ file:not').clause.kind, 'regex');
  assert.match(replaceTarget('').reason, /Önce/);
  assert.match(replaceTarget('   ').reason, /Önce/);
  assert.match(replaceTarget('tag:proje path:x').reason, /Değiştirilecek metin yok/);
  assert.match(replaceTarget('-elma').reason, /Değiştirilecek metin yok/);
  assert.match(replaceTarget('#proje').reason, /Değiştirilecek metin yok/);
  assert.match(replaceTarget('elma armut').reason, /tek bir/);
  assert.match(replaceTarget('elma /arm.t/').reason, /tek bir/);
  assert.match(replaceTarget('elma OR armut').reason, /OR/);
});

test('katlama eşlemesi fold ile aynı sonucu verir ve özgün konumları korur', () => {
  for (const s of ['İstanbul ILIK ılık', 'I\u0307ki i\u0307ki', 'Ağaç ÇİÇEK 😀 Şiir', 'düz metin', '', 'İİİ', '\u0307baş']) {
    const map = foldWithMap(s);
    assert.equal(map.folded, fold(s), JSON.stringify(s));
    assert.equal(map.start.length, map.folded.length);
    assert.equal(map.end.length, map.folded.length);
  }
  // "İ" tek birim olarak katlanır; ardından gelenlerin konumu kaymaz.
  const { start, end } = foldWithMap('İa😀b');
  assert.deepEqual(start, [0, 1, 2, 2, 4]);
  assert.deepEqual(end, [1, 2, 4, 4, 5]);
});

test('Türkçe büyük/küçük harf: eşleşme özgün metinde doğru yerde değişir', () => {
  assert.equal(run('İSTANBUL ve istanbul ve İstanbul.', 'istanbul', 'Ankara').content, 'Ankara ve Ankara ve Ankara.');
  // Arama gibi ı / I / i / İ eş sayılır (noktasız ı da i ile eşleşir); ayırmak için duyarlı kip kullanılır.
  assert.equal(run('ILIK su, ılık çay, ilik', 'ılık', 'sıcak').content, 'sıcak su, sıcak çay, sıcak');
  assert.equal(run('ILIK su, ılık çay, ilik', 'ılık', 'sıcak', { caseSensitive: true }).content, 'ILIK su, sıcak çay, ilik');
  assert.equal(run('Işık IŞIK ışık', 'IŞIK', 'x').content, 'x x x');
  // "İ" katlanınca kısalır; sonraki eşleşmelerin yeri bozulmamalı.
  const r = run('İİİ kedi İİ Kedi\nKEDİ', 'kedi', 'köpek');
  assert.equal(r.content, 'İİİ köpek İİ köpek\nköpek');
  assert.equal(r.count, 3);
  // Ayrık yazılmış "I + birleşen nokta" tek harf sayılır ve bütün olarak değişir.
  assert.equal(run('I\u0307ki göz', 'iki', 'üç').content, 'üç göz');
  // Sorgunun kendisi büyük harfli yazılsa da aynı.
  assert.equal(run('çiçek ÇİÇEK Çiçek', 'ÇİÇEK', 'gül').content, 'gül gül gül');
  // Astral karakterler (emoji) konumları kaydırmaz.
  assert.equal(run('😀 Elma 😀 elma', 'elma', '🍐').content, '😀 🍐 😀 🍐');
});

test('büyük/küçük harfe duyarlı kip yalnızca yazıldığı gibi eşleşir', () => {
  const r = run('Elma elma ELMA', 'Elma', 'Armut', { caseSensitive: true });
  assert.equal(r.content, 'Armut elma ELMA');
  assert.equal(r.count, 1);
  assert.equal(run('İstanbul istanbul', 'istanbul', 'x', { caseSensitive: true }).content, 'İstanbul x');
  assert.equal(run('Foo foo', '/foo/', 'bar', { caseSensitive: true }).content, 'Foo bar');
  assert.equal(run('Foo foo', '/foo/', 'bar').content, 'bar bar');
});

test('boşluklu ifade ve özel karakterler düz metin olarak aranır', () => {
  assert.equal(run('Proje Planı hazır; proje  planı değil', '"proje planı"', 'Yol Haritası').content, 'Yol Haritası hazır; proje  planı değil');
  assert.equal(run('a.b a+b axb', '"a.b"', '$1').content, '$1 a+b axb'); // Metin koşulunda $1 düz metindir.
  assert.equal(run('fiyat (100$) [x]', '"(100$)"', '<$&>').content, 'fiyat <$&> [x]');
  assert.equal(run('sil bunu lütfen', '"bunu "', '').content, 'sil lütfen');
});

test('regex: gruplar, adlı gruplar, satır başı/sonu, özel yer tutucular', () => {
  assert.equal(run('2024-05-17 ve 2023-01-02', '/(\\d{4})-(\\d{2})-(\\d{2})/', '$3.$2.$1').content, '17.05.2024 ve 02.01.2023');
  assert.equal(run('ad: Ali', '/ad: (?<kim>\\p{L}+)/', '$<kim> ($&) $$1').content, 'Ali (ad: Ali) $1');
  assert.equal(run('- bir\n- iki\nüç - dört', '/^- /', '* ').content, '* bir\n* iki\nüç - dört');
  assert.equal(run('son \nbitti  ', '/ +$/', '').content, 'son\nbitti');
  // Olmayan grup olduğu gibi kalır; "$10" → 1. grup + "0".
  assert.equal(run('ab', '/(a)b/', '[$2|$10|$0]').content, '[$2|a0|$0]');
  assert.equal(run('x=1', '/x=(\\d)(z)?/', '<$2>').content, '<>');
  // Boş eşleşmeler atlanır (sonsuz ekleme olmaz).
  const r = run('baab', '/a*/', '-');
  assert.equal(r.content, 'b-b');
  assert.equal(r.count, 1);
  // Satır aşan eşleşme.
  assert.equal(run('bir\niki\nüç', '/bir\\niki/', 'tek').content, 'tek\nüç');
});

test('eşleşme yoksa içerik aynen döner', () => {
  const text = '---\ntags: [a]\n---\nmetin\n';
  const r = run(text, 'yok', 'x');
  assert.equal(r.content, text);
  assert.deepEqual({ count: r.count, lineCount: r.lineCount, lines: r.lines }, { count: 0, lineCount: 0, lines: [] });
  assert.equal(run(text, '/z+/', 'x').count, 0);
  assert.equal(run('', 'a', 'b').content, '');
});

test('örtüşen eşleşmeler soldan sağa, örtüşmeden değişir; değişen metin yeniden taranmaz', () => {
  assert.equal(run('aaaaa', 'aa', 'b').content, 'bba');
  assert.equal(run('aaaaa', 'aa', 'b').count, 2);
  assert.equal(run('abababa', 'aba', 'X').content, 'XbX');
  assert.equal(run('aaa', 'a', 'aa').content, 'aaaaaa');
  assert.equal(run('anana', '/ana/', 'n').content, 'nna');
  assert.deepEqual(
    findMatches('İİİ', clauseOf('ii'), 'x').map((m) => [m.start, m.end]),
    [[0, 2]],
  );
});

test('frontmatter dahil her yerde değişir; CRLF satır sonları korunur', () => {
  const r = run('---\r\ntitle: Eski Ad\r\n---\r\nEski ad burada\r\n', '"eski ad"', 'Yeni Ad');
  assert.equal(r.content, '---\r\ntitle: Yeni Ad\r\n---\r\nYeni Ad burada\r\n');
  assert.deepEqual(r.lines.map((l) => [l.line, l.before, l.after]), [
    [1, 'title: Eski Ad', 'title: Yeni Ad'],
    [3, 'Eski ad burada', 'Yeni Ad burada'],
  ]);
});

test('önizleme satırları: satır numarası, vurgular, kırpma ve sınır', () => {
  const r = run('ilk\nelma ve Elma\n\nson elma', 'elma', 'armut');
  assert.equal(r.count, 3);
  assert.equal(r.lineCount, 2);
  assert.deepEqual(r.lines, [
    { line: 1, before: 'elma ve Elma', after: 'armut ve armut', beforeMarks: [[0, 4], [8, 12]], afterMarks: [[0, 5], [9, 14]] },
    { line: 3, before: 'son elma', after: 'son armut', beforeMarks: [[4, 8]], afterMarks: [[4, 9]] },
  ]);
  // Silme: sonra tarafında vurgu olmaz.
  assert.deepEqual(run('a elma b', 'elma', '').lines[0].afterMarks, []);

  // Uzun satır ilk eşleşmenin çevresine kırpılır; vurgu kırpılmış metinde de eşleşmeyi gösterir.
  const long = 'x'.repeat(300) + ' hedef ' + 'y'.repeat(300);
  const [l] = run(long, 'hedef', 'YENİ').lines;
  assert.ok(l.before.startsWith('…') && l.before.endsWith('…') && l.before.length < 170);
  assert.equal(l.before.slice(...l.beforeMarks[0]), 'hedef');
  assert.equal(l.after.slice(...l.afterMarks[0]), 'YENİ');

  // maxLines yalnız önizlemeyi sınırlar, sayıları değil.
  const many = run('a\na\na\na', 'a', 'b', { maxLines: 2 });
  assert.equal(many.lines.length, 2);
  assert.equal(many.lineCount, 4);
  assert.equal(many.count, 4);
  assert.equal(many.content, 'b\nb\nb\nb');

  // Satır aşan eşleşme tek bölge olarak gösterilir.
  const multi = run('a\nbir\niki\nz', '/bir\\niki/', 'tek').lines;
  assert.deepEqual(multi.map((x) => [x.line, x.before, x.after]), [[1, 'bir↵iki', 'tek']]);
});

test('kasa planı: süzgeçler yalnız hangi notların etkileneceğini belirler', () => {
  const notes = [
    { path: 'a.md', content: 'elma #proje', tags: ['proje'] },
    { path: 'işler/b.md', content: 'Elma ve elma', tags: [] },
    { path: 'c.md', content: 'elma taslak', tags: ['proje'] },
    { path: 'elma.md', content: 'adında var, içinde yok', tags: [] },
  ];
  const paths = (q, opts) => planVaultReplace(notes, q, 'x', opts).notes.map((n) => [n.path, n.count]);
  assert.deepEqual(paths('elma'), [['a.md', 1], ['c.md', 1], ['işler/b.md', 2]]);
  assert.deepEqual(paths('elma tag:proje'), [['a.md', 1], ['c.md', 1]]);
  assert.deepEqual(paths('elma tag:proje -taslak'), [['a.md', 1]]);
  assert.deepEqual(paths('elma path:işler'), [['işler/b.md', 2]]);
  assert.deepEqual(paths('elma', { paths: ['c.md', 'yok.md'] }), [['c.md', 1]]);
  assert.deepEqual(paths('elma', { caseSensitive: true }), [['a.md', 1], ['c.md', 1], ['işler/b.md', 1]]);
  assert.equal(planVaultReplace(notes, 'tag:proje', 'x').reason, replaceTarget('tag:proje').reason);
  assert.equal(planVaultReplace(notes, 'elma', 'x').notes[0].content, 'x #proje');
});

test('Vault.replaceAll diske yazar, indeksi günceller ve yalnız seçili notlara dokunur', async () => {
  const v = await makeVault({
    'Ana.md': '---\ntags: [proje]\n---\nEski Ad ve eski ad\n[[Eski Ad]]',
    'işler/Plan.md': 'eski ad burada',
    'Diğer.md': 'eski ad ama seçilmedi',
    'Yok.md': 'ilgisiz',
  });
  const plan = v.index.replacePlan('"eski ad"', 'Yeni Ad');
  assert.deepEqual(plan.notes.map((n) => [n.path, n.count]), [['Ana.md', 3], ['Diğer.md', 1], ['işler/Plan.md', 1]]);

  const res = await v.replaceAll('"eski ad"', 'Yeni Ad', { paths: ['Ana.md', 'işler/Plan.md', 'Yok.md'] });
  assert.deepEqual({ notes: res.notes, matches: res.matches, failed: res.failed }, { notes: 2, matches: 4, failed: [] });
  assert.deepEqual(res.changed.sort(), ['Ana.md', 'işler/Plan.md']);
  assert.equal(await read(v, 'Ana.md'), '---\ntags: [proje]\n---\nYeni Ad ve Yeni Ad\n[[Yeni Ad]]');
  assert.equal(await read(v, 'işler/Plan.md'), 'Yeni Ad burada');
  assert.equal(await read(v, 'Diğer.md'), 'eski ad ama seçilmedi');
  assert.deepEqual(v.index.search('"yeni ad"').map((r) => r.path).sort(), ['Ana.md', 'işler/Plan.md']);
  assert.deepEqual(v.index.outgoing('Ana.md'), [{ target: 'Yeni Ad', path: null }]);

  // Diskteki içerik indeksten yeniyse eşleşmeler diskten hesaplanır (eski önizleme uygulanmaz).
  await fs.writeFile(path.join(v.root, 'Diğer.md'), 'eski ad, eski ad, eski ad');
  const again = await v.replaceAll('"eski ad"', 'x', { paths: ['Diğer.md'] });
  assert.equal(again.matches, 3);
  assert.equal(await read(v, 'Diğer.md'), 'x, x, x');

  // Regex + süzgeç; değiştirilemeyen sorgu hiçbir şey yazmaz.
  const re = await v.replaceAll('/(Yeni) (Ad)/ tag:proje', '$2 $1', { caseSensitive: true });
  assert.equal(re.matches, 3);
  assert.equal(await read(v, 'Ana.md'), '---\ntags: [proje]\n---\nAd Yeni ve Ad Yeni\n[[Ad Yeni]]');
  assert.equal(await read(v, 'işler/Plan.md'), 'Yeni Ad burada');
  const bad = await v.replaceAll('tag:proje', 'x');
  assert.equal(bad.notes, 0);
  assert.match(bad.reason, /Değiştirilecek metin yok/);
  assert.equal((await v.replaceAll('ilgisiz', 'x', { paths: [] })).notes, 0);
  assert.equal(await read(v, 'Yok.md'), 'ilgisiz');
});
