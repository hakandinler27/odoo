import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  areSiblings,
  blockAt,
  blockLabel,
  deleteBlock,
  dropTarget,
  duplicateBlock,
  focusRange,
  idPlace,
  indentItems,
  itemsIn,
  kindOf,
  moveStep,
  moveTo,
  outdentItems,
  parseBlocks,
  trailOf,
  turnInto,
  turnKinds,
  zoomBlock,
} from '../shared/blocks.js';

const parse = (text) => parseBlocks(text.split('\n'));
/** Değişiklikleri metne uygular; sonuç satırlarıyla tutarlı olmalı. */
function apply(text, edit) {
  if (!edit) return null;
  let out = text;
  for (const c of [...edit.changes].reverse()) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  assert.equal(out, edit.lines.join('\n'), 'changes ile lines aynı sonucu vermeli');
  return out;
}
const lineOf = (text, part) => text.split('\n').findIndex((l) => l.includes(part));
const at = (doc, text, part) => blockAt(doc, lineOf(text, part));
const run = (text, part, fn) => {
  const doc = parse(text);
  return apply(text, fn(doc, at(doc, text, part)));
};
const step = (text, part, dir) => run(text, part, (d, b) => moveStep(d, [b], dir));
const drop = (text, src, over, lower) =>
  run(text, src, (d, b) => {
    const target = dropTarget(d, b, typeof over === 'number' ? over : lineOf(text, over), lower);
    return target && moveTo(d, b, target);
  });
const indent = (text, a, z = a) => {
  const doc = parse(text);
  const items = itemsIn(doc, lineOf(text, a), lineOf(text, z));
  return items && apply(text, indentItems(doc, items));
};
const outdent = (text, a, z = a) => {
  const doc = parse(text);
  const items = itemsIn(doc, lineOf(text, a), lineOf(text, z));
  return items && apply(text, outdentItems(doc, items));
};
const turn = (text, part, kind) => run(text, part, (d, b) => turnInto(d, b, kind));
const shape = (text) => parse(text).blocks.map((b) => `${b.type}${b.level || ''}:${b.from}-${b.to}-${b.end}`).join(' ');

test('parseBlocks: blok türleri ve aralıkları', () => {
  assert.equal(
    shape('---\na: 1\n---\n# H\npara\ndevam\n\n- a\n  - b\n\n  a sürüyor\n- c\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> alıntı\ntembel\n\n> [!note] x\n> y\n\n$$\nx\n\ny\n$$'),
    'frontmatter:0-2-2 heading1:3-3-30 paragraph:4-5-5 item:7-7-10 item:8-8-8 item:11-11-11 hr:13-13-13 table:15-17-17 quote:19-20-20 callout:22-23-23 math:25-29-29'.replace('3-3-30', '3-3-29'),
  );
});

test('parseBlocks: kod içindeki işaretler blok sayılmaz', () => {
  assert.equal(shape('```\n- a\n\n# b\n```\n- c\n  ```\n  - d\n  ```\n- e'), 'code:0-4-4 item:5-8-8 item:9-9-9');
  // Kapanmayan çit notun sonuna kadar sürer; öğenin içindeki çit öğeyle biter.
  assert.equal(shape('~~~\nx\n\n- y\n'), 'code:0-3-3');
  assert.equal(shape('- ```\n  x\n- y'), 'item:0-1-1 item:2-2-2');
  assert.equal(shape('p\n\n    kod\n\n    kod2\n\nq'), 'paragraph:0-0-0 code:2-4-4 paragraph:6-6-6');
});

test('parseBlocks: setext başlık, tembel satır ve paragrafı bölemeyen numara', () => {
  assert.equal(shape('Başlık\n===\nmetin\n2. değil\n- öğe\ntembel'), 'heading1:0-1-5 paragraph:2-3-3 item:4-5-5');
  assert.equal(shape('a\n---\n\n---'), 'heading2:0-1-3 hr:3-3-3');
});

test('parseBlocks: başlık bölümü aynı ya da üst düzeyde biter', () => {
  assert.equal(shape('# A\n\n## B\nx\n\n### C\ny\n\n## D\n\n# E\n'), 'heading1:0-0-8 heading2:2-2-6 paragraph:3-3-3 heading3:5-5-6 paragraph:6-6-6 heading2:8-8-8 heading1:10-10-10');
});

test('parseBlocks: iç içelik içerik sütununa göredir', () => {
  const parents = (t) => parse(t).blocks.map((b) => b.parent);
  assert.deepEqual(parents('- a\n  - b\n    - c\n- d'), [-1, 0, 1, -1]);
  assert.deepEqual(parents('1. a\n   - b\n2. c'), [-1, 0, -1]);
  assert.deepEqual(parents('- a\n\t- b\n\t\t- c'), [-1, 0, 1]);
  assert.deepEqual(parents('1. a\n  - b'), [-1, -1]);
});

test('parseBlocks: tek başına ^kimlik üstteki bloğa aittir', () => {
  assert.equal(shape('| a | b |\n|--|--|\n| 1 | 2 |\n\n^t1\n\nson'), 'table:0-2-4 paragraph:6-6-6');
});

test('moveStep: liste öğesi alt öğeleriyle taşınır', () => {
  assert.equal(step('- a\n  - a1\n- b\n- c', '- a', 1), '- b\n- a\n  - a1\n- c');
  assert.equal(step('- a\n- b\n  - b1\n\n  b metni\n- c', '- b', -1), '- b\n  - b1\n\n  b metni\n- a\n- c');
});

test('moveStep: ilk/son alt öğe komşu üst öğenin altına geçer', () => {
  assert.equal(step('- a\n  - a1\n- b\n  - b1', 'b1', -1), '- a\n  - a1\n  - b1\n- b');
  assert.equal(step('- a\n  - a1\n- b\n  - b1', 'a1', 1), '- a\n- b\n  - a1\n  - b1');
  assert.equal(step('- a\n  - a1', 'a1', 1), null);
});

test('moveStep: numaralı liste yeniden numaralanır', () => {
  assert.equal(step('1. a\n2. b\n3. c', 'a', 1), '1. b\n2. a\n3. c');
  assert.equal(step('5. a\n6. b\n7. c', 'c', -1), '5. a\n6. c\n7. b');
  assert.equal(step('1. a\n1. b\n1. c', 'c', -1), '1. a\n1. c\n1. b');
  assert.equal(step('1) a\n2) b', 'a', 1), '1) b\n2) a');
});

test('moveStep: listeden dışarı ve listenin üstünden', () => {
  assert.equal(step('giriş\n\n- a\n- b', 'a', -1), '- a\n\ngiriş\n\n- b');
  assert.equal(step('- a\n- b\n\nson', 'son', -1), 'son\n\n- a\n- b');
  assert.equal(step('ilk\n\n- a\n- b', 'ilk', 1), '- a\n- b\n\nilk');
  assert.equal(step('- a\n- b', 'a', -1), null);
});

test('moveStep: paragraf, başlığın altına ve üstüne', () => {
  assert.equal(step('# H\n\na\n\nb', 'b', -1), '# H\n\nb\n\na');
  assert.equal(step('a\n\n# H\n\nb', 'a', 1), '# H\n\na\n\nb');
  assert.equal(step('---\nx: 1\n---\na\n\nb', 'a', -1), null);
  assert.equal(step('a\n\nb\n', 'a', 1), 'b\n\na\n');
});

test('moveStep: başlık bölümüyle taşınır', () => {
  assert.equal(step('# A\na\n\n# B\nb\n', '# B', -1), '# B\nb\n\n# A\na\n');
  assert.equal(step('# A\na\n\n# B\nb', '# A', 1), '# B\nb\n\n# A\na');
  // Bölümün ilk alt başlığı önceki bölümün sonuna geçer.
  assert.equal(step('# A\n\n## A1\n\n# B\n\n## B1', 'B1', -1), '# A\n\n## A1\n\n## B1\n\n# B');
  assert.equal(step('# A\n\n## A1\nx\n\n# B\n\n## B1', 'A1', 1), '# A\n\n# B\n\n## A1\nx\n\n## B1');
});

test('dropTarget/moveTo: öğe hedef düzeyin girintisini alır', () => {
  const list = '- a\n  - a1\n  - a2\n- b\n  - b1';
  assert.equal(drop(list, '- b', 'a1', false), '- a\n  - b\n    - b1\n  - a1\n  - a2');
  assert.equal(drop(list, 'a1', '- b', true), '- a\n  - a2\n- b\n  - a1\n  - b1');
  assert.equal(drop(list, 'a2', '- b', false), '- a\n  - a1\n- a2\n- b\n  - b1');
  assert.equal(drop(list, '- a', 'a2', true), null, 'kendi içine bırakılamaz');
  assert.equal(drop(list, 'a1', 'a1', true), null);
  assert.equal(drop(list, 'a1', 'a2', false), null, 'aynı yer');
});

test('dropTarget/moveTo: numaralar iki listede de düzelir', () => {
  assert.equal(drop('1. a\n2. b\n3. c\n\nara\n\n1. x\n2. y', 'b', 'x', true), '1. a\n2. c\n\nara\n\n1. x\n2. b\n3. y');
  assert.equal(drop('1. a\n2. b\n3. c', 'a', 'c', true), '1. b\n2. c\n3. a');
  // 9 -> 10: işaret genişleyince alt öğe içeride kalmalı.
  const long = Array.from({ length: 9 }, (_, i) => `${i + 1}. n${i + 1}`).join('\n') + '\n   - alt\n\nson\n\n- yeni';
  const out = drop(long.replace('- yeni', '1. yeni'), 'yeni', 'n1', false);
  assert.match(out, /10\. n9\n    - alt/);
  assert.equal(parse(out).blocks.find((b) => b.end !== b.to)?.num, 10);
});

test('dropTarget/moveTo: paragraf, tablo ve kod yalnız üst düzeye bırakılır', () => {
  assert.equal(drop('p\n\n- a\n  - a1\n- b', 'p', 'a1', true), '- a\n  - a1\n\np\n\n- b');
  assert.equal(drop('p\n\n```\nx\n\ny\n```\n\nson', 'p', 'y', true), '```\nx\n\ny\n```\n\np\n\nson');
  assert.equal(drop('| a | b |\n|--|--|\n| 1 | 2 |\n\n^t\n\nson', '| a', 'son', true), 'son\n\n| a | b |\n|--|--|\n| 1 | 2 |\n\n^t');
  assert.equal(drop('a\n\nb', 'b', 'a', false), 'b\n\na');
  assert.equal(drop('---\nx: 1\n---\n\na\n\nb', 'b', 'x: 1', false), '---\nx: 1\n---\n\nb\n\na');
  // Boş satır: üstündeki bloğun ardı.
  assert.equal(drop('a\n\nb\n\nc', 'c', 1, false), 'a\n\nc\n\nb');
});

test('dropTarget/moveTo: başlık bölümü', () => {
  const text = '# A\na\n\n# B\nb\n\n## B1\nb1';
  assert.equal(drop(text, '# A', '# B', true), '# B\nb\n\n## B1\nb1\n\n# A\na');
  assert.equal(drop(text, '## B1', '# A', true), '# A\n## B1\nb1\n\na\n\n# B\nb');
  assert.equal(drop(text, '# B', '# A', false), '# B\nb\n\n## B1\nb1\n\n# A\na');
});

test('dropTarget/moveTo: öğe listeden paragrafların arasına', () => {
  assert.equal(drop('- a\n  - a1\n    - a2\n\nson', 'a1', 'son', true), '- a\n\nson\n\n- a1\n  - a2');
  assert.equal(drop('# H\n\n- a\n- b\n\n# K\nx', '- a', '# K', true), '# H\n\n- b\n\n# K\n- a\n\nx');
});

test('indentItems / outdentItems: alt öğeler, numara ve sekme', () => {
  assert.equal(indent('- a\n- b\n  - b1\n- c', '- b'), '- a\n  - b\n    - b1\n- c');
  assert.equal(indent('1. a\n2. b\n3. c', 'b'), '1. a\n   1. b\n2. c');
  assert.equal(indent('1. a\n   1. a1\n2. b\n3. c', 'b'), '1. a\n   1. a1\n   2. b\n2. c');
  assert.equal(indent('- a\n\t- a1\n- b\n- c', '- c'), '- a\n\t- a1\n- b\n\t- c');
  assert.equal(indent('- a\n- b', '- a'), null);
  assert.equal(indent('- a\n- b\n- c', '- b', '- c'), '- a\n  - b\n  - c');
  assert.equal(outdent('1. a\n   1. x\n   2. y\n2. b', 'x'), '1. a\n2. x\n   1. y\n3. b');
  assert.equal(outdent('- a\n  - b\n    - c\n- d', '- b'), '- a\n- b\n  - c\n- d');
  assert.equal(outdent('- a\n  1. x\n  2. y', 'x'), '- a\n1. x\n   1. y');
  assert.equal(outdent('- a', '- a'), null);
  // Yeni açılmış boş öğe de öğedir (Enter, Tab, Shift+Tab akışı).
  const doc = parse('1. a\n2. ');
  const deeper = apply('1. a\n2. ', indentItems(doc, itemsIn(doc, 1, 1)));
  assert.equal(deeper, '1. a\n   1. ');
  assert.equal(apply(deeper, outdentItems(parse(deeper), itemsIn(parse(deeper), 1, 1))), '1. a\n2. ');
  assert.equal(outdent('- a\n  - ', '  - '), '- a\n- ');
});

test('indentItems: öğenin devam satırları ve kodu birlikte kayar', () => {
  assert.equal(indent('- a\n- b\n  devam\n\n  ```\n    x\n  ```', '- b'), '- a\n  - b\n    devam\n\n    ```\n      x\n    ```');
});

test('itemsIn / areSiblings', () => {
  const text = '- a\n  - a1\n- b\n\np\n\n- c\n  ```\n  kod\n  ```';
  const doc = parse(text);
  const names = (a, z) => itemsIn(doc, a, z)?.map((b) => b.from) ?? null;
  assert.deepEqual(names(0, 2), [0, 2]);
  assert.deepEqual(names(1, 2), [1, 2]);
  assert.equal(names(2, 4), null);
  assert.equal(names(8, 8), null, 'öğenin içindeki kod');
  assert.equal(areSiblings(doc, itemsIn(doc, 0, 2)), true);
  assert.equal(areSiblings(doc, itemsIn(doc, 1, 2)), false);
});

test('deleteBlock', () => {
  const del = (t, p) => run(t, p, deleteBlock);
  assert.equal(del('a\n\nb\n\nc', 'b'), 'a\n\nc');
  assert.equal(del('1. a\n2. b\n   - b1\n3. c', '2. b'), '1. a\n2. c');
  assert.equal(del('# H\nx\n\n# K\ny', '# H'), '# K\ny');
  assert.equal(del('a\n\nb\n', 'b'), 'a\n');
  assert.equal(del('a', 'a'), '');
  assert.equal(del('- a\n\nx\n\nson', '- a'), 'x\n\nson');
});

test('duplicateBlock: kimlik kopyalanmaz', () => {
  const dup = (t, p) => run(t, p, duplicateBlock);
  assert.equal(dup('a ^id1\n\nb', 'a '), 'a ^id1\n\na\n\nb');
  assert.equal(dup('1. a\n   - x\n2. b', '1. a'), '1. a\n   - x\n2. a\n   - x\n3. b');
  assert.equal(dup('| a | b |\n|--|--|\n\n^t\n\nson', '| a'), '| a | b |\n|--|--|\n\n^t\n\n| a | b |\n|--|--|\n\nson');
  assert.equal(dup('# H\nx', '# H'), '# H\nx\n\n# H\nx');
  const doc = parse('a\n\nb');
  assert.equal(duplicateBlock(doc, doc.blocks[0]).line, 2);
});

test('turnInto: paragraf ve başlık', () => {
  assert.equal(turn('a\nb\n\nc', 'a', 'h2'), '## a b\n\nc');
  assert.equal(turn('# H\nmetin', '# H', 'paragraph'), 'H\n\nmetin');
  assert.equal(turn('Başlık\n===\n\nx', 'Başlık', 'h3'), '### Başlık\n\nx');
  assert.equal(turn('a\nb', 'a', 'bullet'), '- a\n  b');
  assert.equal(turn('a\nb', 'a', 'quote'), '> a\n> b');
  assert.equal(turn('a\nb', 'a', 'callout'), '> [!note]\n> a\n> b');
  assert.equal(turn('a', 'a', 'code'), '```\na\n```');
  assert.equal(turn('a', 'a', 'paragraph'), null);
});

test('turnInto: liste öğeleri', () => {
  assert.equal(turn('- a\n  - a1\n- b', '- a', 'task'), '- [ ] a\n  - a1\n- b');
  assert.equal(turn('- [x] a', 'a', 'bullet'), '- a');
  assert.equal(turn('1. a\n- b', '- b', 'ordered'), '1. a\n2. b');
  assert.equal(turn('- a\n  - a1', '- a', 'ordered'), '1. a\n   - a1');
  assert.equal(turn('1. a\n   - a1\n2. b\n3. c', '1. a', 'bullet'), '- a\n  - a1\n1. b\n2. c');
  assert.equal(turn('- a\n- b\n  - b1\n- c', '- b', 'paragraph'), '- a\n\nb\n\n- b1\n\n- c'.replace('- b1\n\n- c', '- b1\n- c'));
  assert.equal(turn('- a\n- [ ] b', 'b', 'h1'), '- a\n\n# b');
  assert.equal(turn('- a\n  - a1', 'a1', 'h1'), null);
});

test('turnInto: alıntı, bilgi kutusu ve kod', () => {
  assert.equal(turn('> a\n> b', '> a', 'paragraph'), 'a\nb');
  assert.equal(turn('> [!tip] Başlık\n> gövde', 'Başlık', 'paragraph'), 'Başlık\ngövde');
  assert.equal(turn('```js\nx\n\ny\n```', 'x', 'paragraph'), 'x\n\ny');
  assert.equal(turn('> ```\n> x\n> ```', 'x', 'code'), '````\n```\nx\n```\n````');
  assert.deepEqual(turnKinds(parse('| a | b |\n|--|--|').blocks[0]), []);
  assert.deepEqual(['- [ ] a', '1. a', '## a', '> a'].map((t) => kindOf(parse(t).blocks[0])), ['task', 'ordered', 'h2', 'quote']);
});

test('Edit.map: imleç taşınan satırda aynı karakterde kalır', () => {
  const doc = parse('- a\n- bcd\n- e');
  const edit = indentItems(doc, itemsIn(doc, 1, 1));
  assert.deepEqual(edit.map(1, 4), { line: 1, ch: 6 });
  const up = moveStep(doc, itemsIn(doc, 1, 1), -1);
  assert.deepEqual(up.map(1, 4), { line: 0, ch: 4 });
  assert.deepEqual(up.map(0, 3), { line: 1, ch: 3 });
});

test('zoomBlock, trailOf, blockLabel, focusRange', () => {
  const text = '# A\n\nx\n\n## B [[Not|ad]]\n\n- *a*\n  - b ^k\n    sürer\n\n  a sonu\n';
  const doc = parse(text);
  assert.equal(zoomBlock(doc, 2)?.from, 0);
  assert.equal(zoomBlock(doc, 7)?.from, 7);
  assert.deepEqual(trailOf(doc, zoomBlock(doc, 7)).map((b) => blockLabel(doc, b)), ['A', 'B ad', 'a', 'b']);
  assert.equal(zoomBlock(parse('düz'), 0), null);
  assert.deepEqual(focusRange(doc, 8), { from: 7, to: 8 });
  assert.deepEqual(focusRange(doc, 10), { from: 10, to: 10 });
  assert.deepEqual(focusRange(doc, 3), { from: 3, to: 3 });
  assert.deepEqual(focusRange(parse('```\na\n\nb\n```'), 2), { from: 0, to: 4 });
});

test('idPlace: kimliğin yazılacağı yer', () => {
  const place = (t, i = 0) => idPlace(parse(t), parse(t).blocks[i]);
  assert.deepEqual(place('a\nb'), { line: 1, own: false });
  assert.deepEqual(place('a ^x1'), { id: 'x1' });
  assert.deepEqual(place('- a\n  sürer\n  - b'), { line: 1, own: false });
  assert.deepEqual(place('```\nx\n```'), { line: 2, own: true });
  assert.deepEqual(place('```\nx\n```\n\n^kod'), { id: 'kod' });
  assert.equal(place('# a'), null);
});

test('rastgele notlarda taşıma ve girinti metni kaybetmez', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const parts = ['- m', '  - alt', '    - alt2', '1. bir', '2. iki', '   - uc', '# H', '## K', 'metin', 'devam', '', '', '> alinti', '```\nkod\n- x\n```', '| a | b |\n|---|---|\n| 1 | 2 |', '$$\nx\n$$', '\t- sekme', '---'];
  // Boşluk, liste numarası ve sıra dışında bütün satırlar korunmalı.
  const bag = (t) => t.split('\n').map((l) => l.trim().replace(/^\d+(?=[.)])/, 'N')).filter(Boolean).sort().join('\n');
  let edits = 0;
  for (let k = 0; k < 3000; k++) {
    let id = 0;
    const text = Array.from({ length: 3 + rnd(12) }, () => parts[rnd(parts.length)]).map((l) => l.replace(/^(\s*(?:[-*]|\d\.) )?([a-zA-Z]\w+)$/, (_m, a, b) => `${a ?? ''}${b}${id++}`)).join('\n');
    const doc = parse(text);
    if (!doc.blocks.length) continue;
    const b = doc.blocks[rnd(doc.blocks.length)];
    const target = b.type === 'frontmatter' ? null : dropTarget(doc, b, rnd(doc.lines.length), !!rnd(2));
    const items = itemsIn(doc, b.from, b.from);
    for (const edit of [target && moveTo(doc, b, target), b.type !== 'frontmatter' && moveStep(doc, [b], rnd(2) ? 1 : -1), items && indentItems(doc, items), items && outdentItems(doc, items)]) {
      if (!edit) continue;
      edits++;
      const out = apply(text, edit);
      assert.equal(bag(out), bag(text), JSON.stringify({ text, out }));
      if (b.type === 'item' || b.type === 'heading') assert.ok(edit.lines[edit.line].includes(doc.lines[b.from].trim().replace(/^\d+[.)] /, '')), JSON.stringify({ text, out, line: edit.line }));
    }
    for (const fn of [deleteBlock, duplicateBlock]) if (b.type !== 'frontmatter') apply(text, fn(doc, b));
    for (const kind of turnKinds(b)) apply(text, turnInto(doc, b, kind));
  }
  assert.ok(edits > 3000);
});
