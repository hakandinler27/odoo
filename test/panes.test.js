import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLayout,
  cornerLeaf,
  cycleLeaf,
  findLeaf,
  leaves,
  legacyLayout,
  mapLayoutPaths,
  moveTab,
  neighbor,
  normalizeLayout,
  removeLeaf,
  resizePair,
  serializeLayout,
  splitLeaf,
} from '../shared/panes.js';
import { normalizeWorkspaces, putWorkspace, remapWorkspaces } from '../shared/workspaces.js';

const leaf = (id, tabs = [id + '.md'], active = 0) => ({ type: 'leaf', id, tabs, active });
const ids = (root) => leaves(root).map((l) => l.id);
/** Ağacın kısa yazımı: row(a, col(b, c)) */
const shape = (n) => (n.type === 'leaf' ? n.id : `${n.dir}(${n.children.map(shape).join(', ')})`);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

test('splitLeaf: tek yaprak bölünür, yeni yaprak sağa/alta ya da sola/üste gelir', () => {
  let root = leaf('a');
  root = splitLeaf(root, 'a', 'row', leaf('b'));
  assert.equal(shape(root), 'row(a, b)');
  assert.deepEqual(root.sizes, [1, 1]);
  root = splitLeaf(root, 'a', 'row', leaf('c'), true);
  assert.equal(shape(root), 'row(c, a, b)');
  assert.deepEqual(root.sizes, [0.5, 0.5, 1], 'bölünen yaprağın payı ikiye ayrılır');
  root = splitLeaf(root, 'b', 'col', leaf('d'));
  assert.equal(shape(root), 'row(c, a, col(b, d))');
  root = splitLeaf(root, 'd', 'col', leaf('e'), true);
  assert.equal(shape(root), 'row(c, a, col(b, e, d))');
  assert.equal(splitLeaf(root, 'yok', 'row', leaf('x')), root, 'bilinmeyen yaprak: değişmez');
  assert.equal(findLeaf(root, 'e').id, 'e');
  assert.equal(findLeaf(root, 'yok'), null);
});

test('removeLeaf: pay komşuya geçer, tek çocuklu bölünme kalkar, son yaprak kalır', () => {
  let root = leaf('a');
  assert.equal(removeLeaf(root, 'a'), root, 'son yaprak çıkarılamaz');
  root = splitLeaf(root, 'a', 'row', leaf('b'));
  root = splitLeaf(root, 'b', 'col', leaf('c'));
  root = splitLeaf(root, 'c', 'row', leaf('d'));
  assert.equal(shape(root), 'row(a, col(b, row(c, d)))');
  root = removeLeaf(root, 'b');
  assert.equal(shape(root), 'row(a, c, d)', 'iç içe aynı yönlü bölünme düzleşir');
  assert.ok(Math.abs(sum(root.sizes) - 2) < 1e-9, 'toplam pay korunur');
  assert.deepEqual(root.sizes, [1, 0.5, 0.5]);
  root = removeLeaf(root, 'c');
  assert.deepEqual([shape(root), root.sizes], ['row(a, d)', [1.5, 0.5]]);
  root = removeLeaf(root, 'a');
  assert.equal(shape(root), 'd');
  assert.equal(removeLeaf(root, 'yok'), root);
});

test('neighbor / cycleLeaf / cornerLeaf', () => {
  // row(a, col(b, row(c, d)), e)
  let root = splitLeaf(leaf('a'), 'a', 'row', leaf('b'));
  root = splitLeaf(root, 'b', 'row', leaf('e'));
  root = splitLeaf(root, 'b', 'col', leaf('c'));
  root = splitLeaf(root, 'c', 'row', leaf('d'));
  assert.equal(shape(root), 'row(a, col(b, row(c, d)), e)');
  const n = (id, side) => neighbor(root, id, side)?.id ?? null;
  assert.equal(n('a', 'right'), 'b');
  assert.equal(n('a', 'left'), null);
  assert.equal(n('b', 'down'), 'c');
  assert.equal(n('c', 'right'), 'd');
  assert.equal(n('d', 'right'), 'e');
  assert.equal(n('d', 'up'), 'b');
  assert.equal(n('e', 'left'), 'b', 'komşu alt ağacın ilk yaprağı');
  assert.equal(n('e', 'right'), null);
  assert.equal(n('b', 'up'), null);
  assert.equal(n('yok', 'right'), null);
  assert.deepEqual(ids(root), ['a', 'b', 'c', 'd', 'e']);
  assert.equal(cycleLeaf(root, 'e', 1).id, 'a');
  assert.equal(cycleLeaf(root, 'a', -1).id, 'e');
  assert.equal(cycleLeaf(root, 'c', 1).id, 'd');
  assert.equal(cornerLeaf(root, 'left').id, 'a');
  assert.equal(cornerLeaf(root, 'right').id, 'e');
  const tall = splitLeaf(splitLeaf(leaf('a'), 'a', 'col', leaf('b')), 'a', 'row', leaf('c'));
  assert.equal(shape(tall), 'col(row(a, c), b)');
  assert.equal(cornerLeaf(tall, 'right').id, 'c', 'sağ üst köşe');
});

test('moveTab: bölmeler arasında taşır, etkin sekmeleri korur', () => {
  const a = leaf('a', ['1', '2', '3'], 1);
  const b = leaf('b', ['x', 'y'], 1);
  assert.ok(moveTab(a, 1, b, 1));
  assert.deepEqual([a.tabs, a.active], [['1', '3'], 1], 'etkin sekme gidince yerindeki etkinleşir');
  assert.deepEqual([b.tabs, b.active], [['x', '2', 'y'], 1], 'taşınan sekme hedefte etkin');
  assert.ok(moveTab(a, 0, b));
  assert.deepEqual([a.tabs, a.active], [['3'], 0]);
  assert.deepEqual([b.tabs, b.active], [['x', '2', 'y', '1'], 3], 'yer verilmezse sona');
  assert.ok(moveTab(a, 0, b, 0));
  assert.deepEqual([a.tabs, a.active], [[], 0], 'kaynak boşalabilir');
  assert.equal(moveTab(a, 0, b), false);
  const c = leaf('c', ['1', '2', '3'], 2);
  moveTab(c, 0, leaf('d', []), 5);
  assert.deepEqual([c.tabs, c.active], [['2', '3'], 1], 'öndeki sekme gidince etkin sıra kayar');
});

test('moveTab: aynı bölmede yeniden sıralar', () => {
  const a = leaf('a', ['1', '2', '3', '4'], 0);
  moveTab(a, 0, a, 3); // "4"ün önüne
  assert.deepEqual([a.tabs, a.active], [['2', '3', '1', '4'], 2]);
  moveTab(a, 3, a, 0);
  assert.deepEqual([a.tabs, a.active], [['4', '2', '3', '1'], 3]);
  moveTab(a, 1, a, 4);
  assert.deepEqual([a.tabs, a.active], [['4', '3', '1', '2'], 2]);
  moveTab(a, 1, a, 1);
  assert.deepEqual([a.tabs, a.active], [['4', '3', '1', '2'], 2], 'yerine bırakmak değiştirmez');
});

test('resizePair: yalnız iki komşunun payı değişir, alt sınır korunur', () => {
  assert.deepEqual(resizePair([1, 1, 2], 0, 300, 400), [1.5, 0.5, 2]);
  assert.deepEqual(resizePair([1, 1], 0, 10, 400, 100), [0.5, 1.5]);
  assert.deepEqual(resizePair([1, 1], 0, 900, 400, 100), [1.5, 0.5]);
  assert.deepEqual(resizePair([1, 1], 0, 50, 0), [1, 1]);
});

test('serializeLayout -> buildLayout: ağaç, sekmeler, paylar ve odak geri gelir', () => {
  let root = leaf('a', [{ path: 'a.md' }, { path: null }, { path: 'b.md' }], 2);
  root = splitLeaf(root, 'a', 'row', { ...leaf('b', [{ path: 'c.md' }]), mode: 'preview' });
  root = splitLeaf(root, 'b', 'col', leaf('c', [{ path: 'Pano.canvas' }]));
  root.sizes = [3, 1];
  const saved = serializeLayout(root, 'c', (t) => t.path, (l) => (l.mode ? { mode: l.mode } : {}));
  assert.deepEqual(saved, {
    v: 1,
    focus: 2,
    root: {
      type: 'split',
      dir: 'row',
      sizes: [3, 1],
      children: [
        { type: 'leaf', tabs: ['a.md', null, 'b.md'], active: 2 },
        { type: 'split', dir: 'col', sizes: [1, 1], children: [{ type: 'leaf', tabs: ['c.md'], active: 0, mode: 'preview' }, { type: 'leaf', tabs: ['Pano.canvas'], active: 0 }] },
      ],
    },
  });
  const back = buildLayout(JSON.parse(JSON.stringify(saved)));
  assert.equal(shape(back.root), 'row(p1, col(p2, p3))');
  assert.equal(back.focus, 2);
  assert.deepEqual(back.root.sizes, [3, 1]);
  const [a, b, c] = leaves(back.root);
  assert.deepEqual([a.tabs, a.active], [['a.md', 'b.md'], 1], 'başka sekmesi olan bölmede boş sekme atılır, etkin not korunur');
  assert.equal(b.mode, 'preview');
  assert.deepEqual(c.tabs, ['Pano.canvas']);
});

test('buildLayout: olmayan yollar atılır, boşalan bölme kapanır, canvas tek bölmede kalır', () => {
  const saved = {
    v: 1,
    focus: 3,
    root: {
      type: 'split',
      dir: 'row',
      sizes: [1, 1, 1],
      children: [
        { type: 'leaf', tabs: ['a.md', 'a.md', 'yok.md', 'P.canvas'], active: 2 },
        { type: 'leaf', tabs: ['yok.md'], active: 0 },
        { type: 'split', dir: 'col', sizes: [2, 1], children: [{ type: 'leaf', tabs: [null], active: 0 }, { type: 'leaf', tabs: ['P.canvas', 'b.md'], active: 0 }] },
      ],
    },
  };
  const built = buildLayout(saved, { exists: (p) => p !== 'yok.md', single: (p) => p.endsWith('.canvas'), newId: (() => { let n = 0; return () => 'x' + ++n; })() });
  assert.equal(shape(built.root), 'row(x1, col(x2, x3))');
  const [a, empty, c] = leaves(built.root);
  assert.deepEqual([a.tabs, a.active], [['a.md', 'P.canvas'], 0]);
  assert.deepEqual(empty.tabs, [null], 'bilerek boş bırakılan bölme kalır');
  assert.deepEqual([c.tabs, c.active], [['b.md'], 0], 'canvas ikinci bölmede yinelenmez');
  assert.equal(built.focus, 2, 'odak aynı bölmeyi izler');
  assert.deepEqual(built.root.sizes, [1, 1]);
  // Her şey kaybolduysa tek boş bölme kalır.
  const none = buildLayout(saved, { exists: () => false });
  assert.equal(shape(none.root), 'p1');
  assert.deepEqual(leaves(none.root)[0].tabs, [null]);
  for (const bad of [null, 5, {}, { root: { type: 'split', children: [] } }, { root: { type: 'leaf' } }]) {
    const b = buildLayout(bad);
    assert.equal(leaves(b.root).length, 1);
    assert.deepEqual(leaves(b.root)[0].tabs, [null]);
  }
});

test('normalizeLayout: bozuk alanları onarır', () => {
  assert.equal(normalizeLayout(null), null);
  assert.equal(normalizeLayout({ root: { type: 'başka' } }), null);
  const fixed = normalizeLayout({ focus: 9, root: { type: 'split', dir: 'çapraz', sizes: [-1, 'x'], children: [{ type: 'leaf', tabs: ['a.md', 5, ''], active: 7 }, { type: 'split', dir: 'row', children: [{ type: 'leaf', tabs: [] }] }, null] } });
  assert.deepEqual(fixed, { v: 1, focus: 0, root: { type: 'split', dir: 'row', sizes: [1, 1], children: [{ type: 'leaf', tabs: ['a.md', null, null], active: 0 }, { type: 'leaf', tabs: [null], active: 0 }] } });
});

test('legacyLayout: eski oturum = ana sekmeler + sağa dizilmiş yan bölmeler', () => {
  const only = legacyLayout({ paths: ['a.md', null, 'b.md'], active: 2 }, []);
  assert.deepEqual(only, { v: 1, focus: 0, root: { type: 'leaf', tabs: ['a.md', null, 'b.md'], active: 2 } });
  const sides = legacyLayout({ paths: ['a.md'], active: 0 }, ['x.md', 5, 'y.md'], 'split');
  assert.equal(sides.root.dir, 'row');
  assert.deepEqual(sides.root.children.map((c) => [c.tabs, c.mode]), [[['a.md'], 'split'], [['x.md'], 'live'], [['y.md'], 'live']]);
  assert.ok(sides.root.sizes[0] > sides.root.sizes[1], 'ana bölme geniş kalır');
  assert.deepEqual(legacyLayout({ paths: [], active: 0 }, 'tek.md', 'edit').root.children.map((c) => [c.tabs, c.mode]), [[[null], 'edit'], [['tek.md'], 'edit']], 'en eski biçim: tek yol');
  assert.deepEqual(legacyLayout(undefined, null).root, { type: 'leaf', tabs: [null], active: 0 });
  const built = buildLayout(sides, { exists: (p) => p !== 'x.md' });
  assert.equal(shape(built.root), 'row(p1, p2)');
});

test('çalışma alanları: bölme ağacı saklanır, taşımada yolları güncellenir, eski kayıtlar bozulmaz', () => {
  const layout = serializeLayout(splitLeaf(leaf('a', ['iş/a.md', 'b.md']), 'a', 'col', leaf('b', ['iş/c.md'])), 'b');
  let list = putWorkspace([], { name: 'Ağaç', layout, tabs: ['iş/a.md', 'b.md'], active: 0, sides: ['iş/c.md'], mode: 'live' });
  assert.deepEqual(list[0].layout, layout);
  assert.deepEqual(normalizeWorkspaces(JSON.parse(JSON.stringify({ version: 1, items: list }))), list);
  const moved = remapWorkspaces(list, 'iş', 'arşiv/iş');
  assert.deepEqual(leaves(moved[0].layout.root).map((l) => l.tabs), [['arşiv/iş/a.md', 'b.md'], ['arşiv/iş/c.md']]);
  assert.deepEqual(moved[0].sides, ['arşiv/iş/c.md']);
  assert.equal(remapWorkspaces(list, 'yok', 'x'), list);
  const old = normalizeWorkspaces([{ name: 'Eski', tabs: ['a.md'], side: 'b.md' }, { name: 'Bozuk', tabs: [], layout: { root: 7 } }]);
  assert.ok(!('layout' in old[0]) && !('layout' in old[1]), 'layout yoksa alan yazılmaz');
  assert.deepEqual(old[0].sides, ['b.md']);
  assert.deepEqual(mapLayoutPaths(layout, (p) => 'x/' + p).root.children[1].tabs, ['x/iş/c.md']);
  assert.deepEqual(layout.root.children[1].tabs, ['iş/c.md'], 'girdi değişmez');
});
