import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  adjacency,
  buildGraph,
  compileGroups,
  DEFAULT_SETTINGS,
  groupColor,
  matchNode,
  neighborhood,
  normalizeSettings,
} from '../shared/graph.js';
import { parseQuery } from '../shared/search.js';

// A -> B -> C -> D, E -> A, A -> ?yok ; Yalnız bağlantısız.
const data = {
  nodes: [
    { id: 'A.md', label: 'A', exists: true, tags: ['proje'] },
    { id: 'işler/B.md', label: 'B', exists: true, tags: ['Proje/alt', 'iş'] },
    { id: 'işler/C.md', label: 'C', exists: true, tags: [] },
    { id: 'D.md', label: 'D', exists: true, tags: ['iş'] },
    { id: 'E.md', label: 'Elma', exists: true, tags: [] },
    { id: 'Yalnız.md', label: 'Yalnız', exists: true, tags: [] },
    { id: '?yok', label: 'Yok', exists: false },
  ],
  edges: [
    { source: 'A.md', target: 'işler/B.md' },
    { source: 'işler/B.md', target: 'işler/C.md' },
    { source: 'işler/C.md', target: 'D.md' },
    { source: 'E.md', target: 'A.md' },
    { source: 'A.md', target: '?yok' },
  ],
  files: [{ id: 'img/foto.png', label: 'foto.png' }],
  fileEdges: [{ source: 'Yalnız.md', target: 'img/foto.png' }],
};
const ids = (g) => g.nodes.map((n) => n.id).sort();
const node = (id) => buildGraph(data, { showTags: true, showAttachments: true }).nodes.find((n) => n.id === id);
const match = (query, id) => matchNode(parseQuery(query), node(id));

test('neighborhood bağlantıları iki yönde izler ve derinliğe uyar', () => {
  const adj = adjacency(data.edges);
  assert.deepEqual([...neighborhood(adj, 'A.md', 0)], ['A.md']);
  assert.deepEqual([...neighborhood(adj, 'A.md', 1)].sort(), ['?yok', 'A.md', 'E.md', 'işler/B.md']);
  assert.deepEqual([...neighborhood(adj, 'D.md', 2)].sort(), ['D.md', 'işler/B.md', 'işler/C.md']);
  assert.equal(neighborhood(adj, 'A.md', 3).size, 6);
  assert.deepEqual([...neighborhood(adj, 'Yalnız.md', 3)], ['Yalnız.md']);
});

test('adjacency kendine bağlantıyı ve yinelenen kenarı saymaz', () => {
  const adj = adjacency([
    { source: 'a', target: 'b' },
    { source: 'b', target: 'a' },
    { source: 'a', target: 'a' },
  ]);
  assert.deepEqual([...adj.get('a')], ['b']);
  assert.deepEqual([...adj.get('b')], ['a']);
});

test('buildGraph varsayılanlarla her notu ve olmayan hedefleri gösterir', () => {
  const g = buildGraph(data);
  assert.equal(g.nodes.length, 7);
  assert.equal(g.edges.length, 5);
  assert.equal(g.nodes.find((n) => n.id === '?yok').kind, 'missing');
});

test('buildGraph tür seçenekleri: olmayan notlar, yetimler, ekler, etiketler', () => {
  const noMissing = buildGraph(data, { showMissing: false });
  assert.ok(!ids(noMissing).includes('?yok'));
  assert.equal(noMissing.edges.length, 4);

  assert.ok(!ids(buildGraph(data, { showOrphans: false })).includes('Yalnız.md'));
  // Ek gösterilince not artık yetim değildir.
  const files = buildGraph(data, { showOrphans: false, showAttachments: true });
  assert.ok(ids(files).includes('Yalnız.md') && ids(files).includes('img/foto.png'));
  assert.equal(files.nodes.find((n) => n.id === 'img/foto.png').kind, 'attachment');

  const tags = buildGraph(data, { showTags: true });
  assert.deepEqual(tags.nodes.filter((n) => n.kind === 'tag').map((n) => n.label), ['#proje', '#Proje/alt', '#iş']);
  assert.deepEqual(
    tags.edges.filter((e) => e.target === '#iş').map((e) => e.source),
    ['işler/B.md', 'D.md'],
  );
});

test('buildGraph yerel kapsam: merkez ve N adım, merkez filtreye takılmaz', () => {
  assert.deepEqual(ids(buildGraph(data, { center: 'işler/C.md', depth: 1 })), ['D.md', 'işler/B.md', 'işler/C.md']);
  assert.equal(buildGraph(data, { center: 'işler/C.md', depth: 1 }).edges.length, 2);
  assert.deepEqual(ids(buildGraph(data, { center: 'işler/C.md', depth: 2 })), ['A.md', 'D.md', 'işler/B.md', 'işler/C.md']);
  // Etiket düğümleri de adım sayılır: D -#iş- B.
  assert.ok(ids(buildGraph(data, { center: 'D.md', depth: 2, showTags: true })).includes('işler/B.md'));
  assert.deepEqual(ids(buildGraph(data, { center: 'işler/C.md', depth: 3, filter: 'tag:iş' })), ['D.md', 'işler/B.md', 'işler/C.md']);
  assert.deepEqual(ids(buildGraph(data, { center: 'Yalnız.md', depth: 2, showOrphans: false })), ['Yalnız.md']);
  // Bilinmeyen merkez: tüm kasa.
  assert.equal(buildGraph(data, { center: 'yok.md', depth: 1 }).nodes.length, 7);
});

test('buildGraph filtre sorgusu düğümleri ve kenarlarını süzer', () => {
  assert.deepEqual(ids(buildGraph(data, { filter: 'path:işler' })), ['işler/B.md', 'işler/C.md']);
  assert.deepEqual(buildGraph(data, { filter: 'path:işler' }).edges, [{ source: 'işler/B.md', target: 'işler/C.md' }]);
  assert.deepEqual(ids(buildGraph(data, { filter: '#proje OR elma' })), ['A.md', 'E.md', 'işler/B.md']);
  assert.deepEqual(ids(buildGraph(data, { filter: 'tag:iş -path:işler' })), ['D.md']);
  assert.equal(buildGraph(data, { filter: '   ' }).nodes.length, 7);
});

test('matchNode: ad, etiket, yol, dosya, olumsuzlama, VEYA, regex', () => {
  assert.ok(match('elm', 'E.md'));
  assert.ok(match('ELMA', 'E.md'));
  assert.ok(!match('elma', 'A.md'));
  assert.ok(match('file:yaln', 'Yalnız.md'));
  assert.ok(match('tag:proje', 'A.md'));
  assert.ok(match('#proje', 'işler/B.md'), 'üst etiket alt etiketi kapsar');
  assert.ok(!match('#proj', 'A.md'));
  assert.ok(match('path:İŞLER', 'işler/B.md'));
  assert.ok(!match('path:işler', 'A.md'));
  assert.ok(match('-path:işler', 'A.md'));
  assert.ok(!match('-tag:proje', 'A.md'));
  assert.ok(match('tag:iş -b', 'D.md'));
  assert.ok(!match('tag:iş -b', 'işler/B.md'));
  assert.ok(match('yok OR elma', 'E.md'));
  assert.ok(match('/^el/', 'E.md'));
  assert.ok(!match('/^lma/', 'E.md'));
  assert.ok(!match('', 'A.md'), 'boş sorgu eşleşmez');
});

test('matchNode etiket, ek ve olmayan not düğümleri', () => {
  assert.ok(match('tag:proje', '#proje'));
  assert.ok(match('tag:proje', '#proje/alt'));
  assert.ok(match('proje', '#proje'));
  assert.ok(!match('path:proje', '#proje'));
  assert.ok(match('path:img', 'img/foto.png'));
  assert.ok(match('yok', '?yok'));
  assert.ok(!match('path:yok', '?yok'));
});

test('groupColor ilk uyan grubun rengini verir', () => {
  const groups = compileGroups([
    { query: '', color: '#000000' },
    { query: 'tag:proje', color: '#ff0000' },
    { query: 'path:işler OR elma', color: '#00ff00' },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groupColor(groups, node('A.md')), '#ff0000');
  assert.equal(groupColor(groups, node('işler/B.md')), '#ff0000');
  assert.equal(groupColor(groups, node('işler/C.md')), '#00ff00');
  assert.equal(groupColor(groups, node('E.md')), '#00ff00');
  assert.equal(groupColor(groups, node('D.md')), null);
  assert.equal(groupColor([], node('A.md')), null);
});

test('normalizeSettings bozuk veriyi varsayılana çeker ve sınırlar', () => {
  assert.deepEqual(normalizeSettings(null), { ...DEFAULT_SETTINGS });
  assert.deepEqual(normalizeSettings('x'), { ...DEFAULT_SETTINGS });
  const s = normalizeSettings({
    scope: 'local',
    depth: 9,
    filter: 5,
    showTags: 'evet',
    showMissing: false,
    nodeSize: 100,
    repel: Number.NaN,
    groups: [{ query: 'tag:a', color: '#4a90e8' }, { query: 'b', color: 'javascript:1' }, { color: '#fff' }, null],
  });
  assert.equal(s.scope, 'local');
  assert.equal(s.depth, 3);
  assert.equal(s.filter, '');
  assert.equal(s.showTags, false);
  assert.equal(s.showMissing, false);
  assert.equal(s.nodeSize, 2.5);
  assert.equal(s.repel, DEFAULT_SETTINGS.repel);
  assert.equal(s.groups.length, 2);
  assert.equal(s.groups[0].color, '#4a90e8');
  assert.match(s.groups[1].color, /^#[0-9a-f]{6}$/);
});

test('VaultIndex.graph etiketleri ve ekleri de verir', async () => {
  const { VaultIndex } = await import('../electron/vault-index.js');
  const index = new VaultIndex();
  index.setNote('Ana.md', '#proje [[Alt]] ![[foto.png]] [[Yok]]');
  index.setNote('k/Alt.md', '[[Ana]] ![[foto.png]]');
  index.addFile('img/foto.png');
  const g = index.graph();
  assert.deepEqual(g.nodes, [
    { id: 'Ana.md', label: 'Ana', exists: true, tags: ['proje'] },
    { id: 'k/Alt.md', label: 'Alt', exists: true, tags: [] },
    { id: '?yok', label: 'Yok', exists: false },
  ]);
  assert.equal(g.edges.length, 3);
  assert.deepEqual(g.files, [{ id: 'img/foto.png', label: 'foto.png' }]);
  assert.deepEqual(g.fileEdges, [
    { source: 'Ana.md', target: 'img/foto.png' },
    { source: 'k/Alt.md', target: 'img/foto.png' },
  ]);
  assert.equal(buildGraph(g, { showAttachments: true, showTags: true }).nodes.length, 5);
});
