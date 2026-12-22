import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterAnchors, findBlock, linkContext, listBlocks } from '../shared/links.js';

const NOTE = [
  '---',
  'title: x ^fm',
  '---',
  '# Başlık',
  'İlk satır',
  'ikinci satır ^para',
  '',
  '- madde bir ^m1',
  '- madde iki',
  '',
  'Üstteki blok',
  '',
  '^ayri',
  '',
  '```',
  'kod ^kod',
  '```',
  'yinelenen ^PARA',
  'kimliksiz satır ^ değil',
].join('\n');

test('listBlocks kimlikli blokları belge sırasıyla, kod ve frontmatter dışından listeler', () => {
  assert.deepEqual(listBlocks(NOTE), [
    { id: 'para', line: 5, text: 'İlk satır ikinci satır' },
    { id: 'm1', line: 7, text: '- madde bir' },
    { id: 'ayri', line: 12, text: 'Üstteki blok' },
  ]);
  assert.deepEqual(listBlocks('düz metin'), []);
});

test('listBlocks ile findBlock aynı kimlikleri bulur', () => {
  for (const b of listBlocks(NOTE)) assert.ok(findBlock(NOTE, b.id), b.id);
  assert.deepEqual(findBlock(NOTE, 'para'), { from: 4, to: 5 });
  assert.deepEqual(findBlock(NOTE, 'ayri'), { from: 10, to: 10 });
  assert.equal(findBlock(NOTE, 'kod'), null);
});

test('linkContext imlecin bağlantının hangi parçasında olduğunu bulur', () => {
  assert.deepEqual(linkContext('bak [[No'), { kind: 'note', target: '', query: 'No', from: 6 });
  assert.deepEqual(linkContext('[['), { kind: 'note', target: '', query: '', from: 2 });
  assert.deepEqual(linkContext('bak [[Not#'), { kind: 'heading', target: 'Not', query: '', from: 10 });
  assert.deepEqual(linkContext('[[klasör/Not#Baş lık'), { kind: 'heading', target: 'klasör/Not', query: 'Baş lık', from: 13 });
  assert.deepEqual(linkContext('[[Not#^'), { kind: 'block', target: 'Not', query: '', from: 7 });
  assert.deepEqual(linkContext('[[Not#^ab'), { kind: 'block', target: 'Not', query: 'ab', from: 7 });
  assert.deepEqual(linkContext('[[#'), { kind: 'heading', target: '', query: '', from: 3 });
  assert.deepEqual(linkContext('[[#^x'), { kind: 'block', target: '', query: 'x', from: 4 });
  // Gömmeler de aynı.
  assert.deepEqual(linkContext('![[Not#Gi'), { kind: 'heading', target: 'Not', query: 'Gi', from: 7 });
  // Başlık metninde # olabilir.
  assert.deepEqual(linkContext('[[Not#C# not'), { kind: 'heading', target: 'Not', query: 'C# not', from: 6 });
  // Yalnız en son açılan bağlantı.
  assert.deepEqual(linkContext('[[A#x]] ve [[B#y'), { kind: 'heading', target: 'B', query: 'y', from: 15 });
});

test('linkContext bağlantı dışında ya da takma ad kısmında null döner', () => {
  assert.equal(linkContext('düz metin #etiket'), null);
  assert.equal(linkContext('[[Not]] sonrası'), null);
  assert.equal(linkContext('[[Not|takma'), null);
  assert.equal(linkContext('[[Not#Başlık|takma'), null);
  assert.equal(linkContext('[tek'), null);
});

test('filterAnchors Türkçe duyarlı süzer, sırayı korur', () => {
  const headings = [
    { text: 'İlk Işık', level: 1 },
    { text: 'Giriş', level: 2 },
    { text: 'ILIK su', level: 2 },
  ];
  assert.deepEqual(filterAnchors(headings, ''), headings);
  assert.deepEqual(filterAnchors(headings, 'ilk').map((h) => h.text), ['İlk Işık']);
  assert.deepEqual(filterAnchors(headings, 'IŞIK').map((h) => h.text), ['İlk Işık']);
  assert.deepEqual(filterAnchors(headings, 'ılık').map((h) => h.text), ['ILIK su']);
  assert.deepEqual(filterAnchors(headings, 'i').map((h) => h.text), ['İlk Işık', 'Giriş', 'ILIK su']);
  assert.deepEqual(filterAnchors(headings, 'yok'), []);
  const blocks = [
    { id: 'abc', text: 'Önemli İş' },
    { id: 'x1', text: 'başka' },
  ];
  assert.deepEqual(filterAnchors(blocks, 'AB').map((b) => b.id), ['abc']);
  assert.deepEqual(filterAnchors(blocks, 'iş').map((b) => b.id), ['abc']);
});

test('findBlock: ayrı satırdaki kimlik, içinde boş satır olan kod bloğunun bütününü gösterir', () => {
  assert.deepEqual(findBlock('üst\n\n```js\na\n\nb\n```\n\n^kod\n', 'kod'), { from: 2, to: 6 });
  assert.deepEqual(findBlock('$$\na\n\nb\n$$\n\n^mat', 'mat'), { from: 0, to: 4 });
  assert.deepEqual(findBlock('| a | b |\n|---|---|\n| 1 | 2 |\n\n^t', 't'), { from: 0, to: 2 });
});
