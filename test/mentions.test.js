import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Vault } from '../electron/vault.js';
import { findMentions, linkMention, mentionLink } from '../shared/links.js';

const texts = (content, names) => findMentions(content, names).map((m) => m.text);

test('findMentions konumları ve özgün yazımı döndürür', () => {
  const content = 'İlk satır\nBugün Proje üzerinde çalıştım, proje iyi gidiyor.';
  assert.deepEqual(findMentions(content, ['Proje']), [
    { line: 1, start: 6, end: 11, text: 'Proje' },
    { line: 1, start: 31, end: 36, text: 'proje' },
  ]);
  for (const m of findMentions(content, ['Proje'])) {
    assert.equal(content.split('\n')[m.line].slice(m.start, m.end), m.text);
  }
});

test('Türkçe büyük/küçük harf: İ/I/ı/i aynı sayılır', () => {
  assert.deepEqual(texts('İSTANBUL, istanbul, Istanbul ve ıstanbul', ['İstanbul']), ['İSTANBUL', 'istanbul', 'Istanbul', 'ıstanbul']);
  assert.deepEqual(texts('IŞIK söndü; ışık yandı; Işık', ['ışık']), ['IŞIK', 'ışık', 'Işık']);
  assert.deepEqual(texts('ÇAĞRI ÖZGÜR şüphe', ['çağrı', 'Özgür', 'ŞÜPHE']), ['ÇAĞRI', 'ÖZGÜR', 'şüphe']);
});

test('katlama uzunluğu değiştirse de konumlar özgün satıra göredir', () => {
  // Ayrık yazılmış İ: "I" + U+0307 (iki kod birimi) katlanınca tek "i" olur.
  const line = 'I\u0307I\u0307 sonra I\u0307stanbul geldi, yine İstanbul';
  const found = findMentions(line, ['istanbul']);
  assert.deepEqual(found.map((m) => m.text), ['I\u0307stanbul', 'İstanbul']);
  for (const m of found) assert.equal(line.slice(m.start, m.end), m.text);
  // Önündeki İ'ler konumu kaydırmamalı.
  const shifted = 'İİİİ Ankara';
  assert.deepEqual(findMentions(shifted, ['ankara']), [{ line: 0, start: 5, end: 11, text: 'Ankara' }]);
  // Emoji (vekil çift) sonrası konum.
  const emoji = '😀 Ankara 😀';
  const [m] = findMentions(emoji, ['Ankara']);
  assert.equal(emoji.slice(m.start, m.end), 'Ankara');
});

test('yalnız tam sözcükler eşleşir (Unicode harf ve rakamlar sözcüğün parçasıdır)', () => {
  assert.deepEqual(texts('Projeler projemiz altproje proje2 2proje', ['Proje']), []);
  assert.deepEqual(texts('çProje Projeğ Projeİ éProje', ['Proje']), []);
  assert.deepEqual(texts('Proje\u0301', ['Proje']), [], 'birleşen işaret sözcüğü sürdürür');
  assert.deepEqual(
    texts("Proje'yi (Proje) \"Proje\", Proje. Proje-notu **Proje** _Proje_ Proje", ['Proje']),
    Array(8).fill('Proje'),
  );
  assert.deepEqual(texts('Proje', ['Proje']), ['Proje'], 'satırın tamamı');
});

test('bağlantıların içi atlanır', () => {
  assert.deepEqual(texts('[[Proje]] ve [[Proje|proje işi]] ve ![[Proje]] ve [[Başka#Proje]]', ['Proje']), []);
  assert.deepEqual(texts('[Proje sayfası](https://ornek.com/proje) ![Proje](proje.png) [Proje][ref]', ['Proje']), []);
  assert.deepEqual(texts('https://ornek.com/Proje/x www.proje.com <https://a.b/Proje> <span class="Proje">', ['Proje']), []);
  assert.deepEqual(texts('#Proje #proje/alt (#Proje)', ['Proje']), [], 'etiketler anma değildir');
  const line = '[[Proje]] sonra Proje, [Proje](x) sonra proje';
  assert.deepEqual(findMentions(line, ['Proje']), [
    { line: 0, start: 16, end: 21, text: 'Proje' },
    { line: 0, start: 40, end: 45, text: 'proje' },
  ]);
});

test('frontmatter, kod blokları ve satır içi kod atlanır', () => {
  const content = [
    '---',
    'title: Proje',
    'aliases: [Proje]',
    '---',
    '# Proje başlığı',
    '```js',
    'const Proje = 1;',
    '```',
    '~~~',
    'Proje',
    '~~~',
    'Satır içi `Proje` kodu, sonra Proje.',
  ].join('\n');
  assert.deepEqual(findMentions(content, ['Proje']), [
    { line: 4, start: 2, end: 7, text: 'Proje' },
    { line: 11, start: 30, end: 35, text: 'Proje' },
  ]);
});

test('takma adlar, çok sözcüklü adlar ve çakışmalar', () => {
  assert.deepEqual(texts('Defter uygulaması ve DEFTER APP birlikte', ['Proje', 'Defter App', 'Defter']), ['Defter', 'DEFTER APP']);
  assert.deepEqual(texts('büyük proje planı burada', ['Proje', 'Büyük Proje Planı']), ['büyük proje planı'], 'uzun ad önceliklidir');
  assert.deepEqual(texts('Yapay Zekâ ve yz, YZK', ['Yapay Zekâ', 'YZK']), ['Yapay Zekâ', 'YZK']);
  assert.deepEqual(texts('proje proje', ['Proje', 'PROJE', ' proje ']), ['proje', 'proje'], 'aynı ad bir kez aranır');
});

test('kısa ve bağlantıyı bozacak adlar yok sayılır', () => {
  assert.deepEqual(texts('ab AB ve de', ['ab', 've', '']), []);
  assert.deepEqual(texts('abc', ['abc']), ['abc']);
  assert.deepEqual(texts('a|bc ve [abc]', ['a|bc', '[abc]']), []);
  assert.deepEqual(findMentions('', ['Proje']), []);
  assert.deepEqual(findMentions('Proje', []), []);
});

test('mentionLink: ad aynıysa yalın, değilse görünen metin korunur', () => {
  assert.equal(mentionLink('Proje', 'Proje'), '[[Proje]]');
  assert.equal(mentionLink('Proje', 'PROJE'), '[[Proje]]');
  assert.equal(mentionLink('İstanbul', 'ISTANBUL'), '[[İstanbul]]');
  assert.equal(mentionLink('Proje', 'büyük iş'), '[[Proje|büyük iş]]');
  assert.equal(mentionLink('işler/Proje', 'Proje'), '[[işler/Proje|Proje]]');
});

test('linkMention tek bir anmayı çevirir, eskimiş konumu reddeder', () => {
  const content = 'ilk\nproje ve Proje ve [[Proje]]';
  const [a, b] = findMentions(content, ['Proje']);
  assert.equal(linkMention(content, b, 'Proje'), 'ilk\nproje ve [[Proje]] ve [[Proje]]');
  assert.equal(linkMention(content, a, 'Proje'), 'ilk\n[[Proje]] ve Proje ve [[Proje]]');
  assert.equal(linkMention(content, { ...a, text: 'büyük' }, 'Proje'), null);
  assert.equal(linkMention(content, { ...a, line: 5 }, 'Proje'), null);
  assert.equal(linkMention(content, { ...a, start: a.start + 1, end: a.end + 1 }, 'Proje'), null);
  // Konumdaki metin aynı ama artık bir bağlantının içinde.
  assert.equal(linkMention('[[Proje]]', { line: 0, start: 2, end: 7, text: 'Proje' }, 'Proje'), null);
  assert.equal(linkMention(content, a, 'Pro]]je'), null);
});

async function makeVault(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-'));
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
  return new Vault(root).open({ watch: false });
}

test('VaultIndex.unlinkedMentions: ad ve takma adlar, kendini anmaz', async () => {
  const v = await makeVault({
    'işler/Proje.md': '---\naliases: [Büyük İş]\n---\nProje kendini anıyor.',
    'Ana.md': 'Bugün proje üzerinde çalıştım.\n[[Proje]] zaten bağlı.\nBÜYÜK İŞ bitti.',
    'Bağlı.md': 'Yalnız [[Proje]] bağlantısı var.',
    'Alakasız.md': 'Projeler başka şeydir.',
  });
  assert.deepEqual(v.index.unlinkedMentions('işler/Proje.md'), [
    {
      path: 'Ana.md',
      lines: [
        { line: 0, start: 6, end: 11, match: 'proje', text: 'Bugün proje üzerinde çalıştım.', offset: 6 },
        { line: 2, start: 0, end: 8, match: 'BÜYÜK İŞ', text: 'BÜYÜK İŞ bitti.', offset: 0 },
      ],
    },
  ]);
  assert.deepEqual(v.index.unlinkedMentions('Yok.md'), []);
  assert.deepEqual(v.index.unlinkedMentions('Ana.md'), [], 'kısa ad (3 karakter) yine aranır ama geçmiyor');
});

test('unlinkedMentions: sınırlar, uzun satır kesiti ve indeks güncellemesi', async () => {
  const long = 'x'.repeat(300) + ' sonra Hedef geldi ' + 'y'.repeat(300);
  const files = { 'Hedef.md': '' , 'Uzun.md': `  - ${long}` };
  for (let i = 0; i < 8; i++) files[`n${i}.md`] = Array(9).fill('hedef burada').join('\n');
  const v = await makeVault(files);
  const all = v.index.unlinkedMentions('Hedef.md');
  assert.equal(all.length, 9);
  assert.ok(all.every((m) => m.lines.length <= 5));
  assert.equal(v.index.unlinkedMentions('Hedef.md', { maxNotes: 3 }).length, 3);
  const hit = all.find((m) => m.path === 'Uzun.md').lines[0];
  assert.ok(hit.text.length < 220 && hit.text.startsWith('…') && hit.text.endsWith('…'));
  assert.equal(hit.text.slice(hit.offset, hit.offset + hit.match.length), 'Hedef');
  for (const m of all) for (const l of m.lines) assert.equal(l.text.slice(l.offset, l.offset + l.match.length), l.match);

  // Not değişince saklanan katlanmış içerik de yenilenir.
  await v.write('n0.md', 'artık [[Hedef]]');
  assert.ok(!v.index.unlinkedMentions('Hedef.md').some((m) => m.path === 'n0.md'));
});

test('Vault.linkMention dosyayı yazar, indeksi günceller, eskimiş isteği reddeder', async () => {
  const v = await makeVault({
    'Proje.md': '---\naliases: [büyük iş]\n---\n',
    'Ana.md': 'Bugün PROJE ve büyük iş.',
  });
  const [{ lines }] = v.index.unlinkedMentions('Proje.md');
  const [first, second] = lines;
  // Sondaki anma önce çevrilir ki baştakinin konumu değişmesin.
  await v.linkMention('Ana.md', second.line, second.start, second.end, second.match, 'Proje');
  await v.linkMention('Ana.md', first.line, first.start, first.end, first.match, 'Proje');
  assert.equal(await fs.readFile(path.join(v.root, 'Ana.md'), 'utf8'), 'Bugün [[Proje]] ve [[Proje|büyük iş]].');
  assert.deepEqual(v.index.unlinkedMentions('Proje.md'), []);
  assert.deepEqual(v.index.backlinks('Proje.md').map((b) => b.path), ['Ana.md']);
  await assert.rejects(v.linkMention('Ana.md', first.line, first.start, first.end, first.match, 'Proje'), /değişmiş/);
  await assert.rejects(v.linkMention('../x.md', 0, 0, 5, 'Proje', 'Proje'), /Geçersiz yol/);
});
