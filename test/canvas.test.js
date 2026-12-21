import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Vault } from '../electron/vault.js';
import {
  arrowHead,
  autoSides,
  bezierPoint,
  boundsOf,
  canvasName,
  distanceToEdge,
  edgeEnds,
  edgeGeometry,
  edgePath,
  fitView,
  isCanvasPath,
  nearestSide,
  newId,
  nodesInGroup,
  parseCanvas,
  parseColor,
  rectFromPoints,
  remapCanvasFiles,
  removeFromCanvas,
  renderOrder,
  resizeRect,
  serializeCanvas,
  sidePoint,
  toggleTaskLine,
  toScreen,
  toWorld,
  zoomAt,
} from '../shared/canvas.js';

const SAMPLE = {
  nodes: [
    { id: 'g', type: 'group', x: -20, y: -20, width: 400, height: 300, label: 'Grup', background: 'x.png', backgroundStyle: 'cover' },
    { id: 'a', type: 'text', x: 0, y: 0, width: 200, height: 100, text: '# Merhaba', color: '3', ozel: { derin: [1, 2] } },
    { id: 'b', type: 'file', x: 600, y: 0, width: 300, height: 200, file: 'işler/Proje.md', subpath: '#Başlık' },
    { id: 'c', type: 'link', x: 0, y: 500, width: 300, height: 100, url: 'https://example.com', color: '#ff0000' },
  ],
  edges: [
    { id: 'e1', fromNode: 'a', fromSide: 'right', toNode: 'b', toSide: 'left', label: 'bağ', gelecek: true },
    { id: 'e2', fromNode: 'a', toNode: 'c', toEnd: 'none', fromEnd: 'arrow' },
  ],
  metadata: { version: '1.0-1.0' },
};

test('yol yardımcıları', () => {
  assert.equal(isCanvasPath('a/Pano.canvas'), true);
  assert.equal(isCanvasPath('a/Pano.CANVAS'), true);
  assert.equal(isCanvasPath('a/Pano.md'), false);
  assert.equal(canvasName('a/b/Pano.canvas'), 'Pano');
  assert.equal(canvasName('Not.md'), 'Not.md');
});

test('ayrıştırma ve yazma bilinmeyen alanları korur', () => {
  const doc = parseCanvas(JSON.stringify(SAMPLE));
  assert.deepEqual(JSON.parse(serializeCanvas(doc)), SAMPLE);
  // Düzenleme sonrası da korunur.
  doc.nodes[1].x = 50;
  const again = JSON.parse(serializeCanvas(doc));
  assert.deepEqual(again.nodes[1].ozel, { derin: [1, 2] });
  assert.equal(again.nodes[0].backgroundStyle, 'cover');
  assert.equal(again.edges[0].gelecek, true);
  assert.deepEqual(again.metadata, { version: '1.0-1.0' });
  assert.match(serializeCanvas(doc), /^\{\n\t"nodes": \[\n\t\t\{/);
});

test('boş ve bozuk dosyalar', () => {
  assert.deepEqual(parseCanvas(''), { nodes: [], edges: [] });
  assert.deepEqual(parseCanvas('  \n'), { nodes: [], edges: [] });
  assert.deepEqual(parseCanvas('{}'), { nodes: [], edges: [] });
  assert.throws(() => parseCanvas('{nodes'), /Geçersiz canvas/);
  assert.throws(() => parseCanvas('[1]'), /Geçersiz canvas/);
  const doc = parseCanvas(
    JSON.stringify({
      nodes: [
        { id: 'a', type: 'text', x: '5', y: null, text: 'x' },
        { id: 'a', type: 'text', x: 1, y: 1, width: 10, height: 10 },
        { type: 'text' },
        'çöp',
        { id: 'z', type: 'gelecek-tür', x: 1, y: 2, width: 3, height: 4 },
      ],
      edges: [{ id: 'e', fromNode: 'a', toNode: 'yok' }, { id: 'f', fromNode: 'a', toNode: 'z' }, null],
    }),
  );
  assert.deepEqual(doc.nodes.map((n) => n.id), ['a', 'z']);
  assert.deepEqual([doc.nodes[0].x, doc.nodes[0].y, doc.nodes[0].width, doc.nodes[0].height], [0, 0, 260, 120]);
  assert.equal(doc.nodes[1].type, 'gelecek-tür');
  assert.deepEqual(doc.edges.map((e) => e.id), ['f']);
});

test('kimlik ve renk', () => {
  assert.match(newId(), /^[0-9a-f]{16}$/);
  assert.notEqual(newId(), newId());
  assert.deepEqual(parseColor('4'), { preset: '4' });
  assert.deepEqual(parseColor('#A1b2C3'), { hex: '#A1b2C3' });
  assert.equal(parseColor('7'), null);
  assert.equal(parseColor('red'), null);
  assert.equal(parseColor(undefined), null);
});

test('kenar bağlantı noktaları ve otomatik kenar seçimi', () => {
  const a = { x: 0, y: 0, width: 200, height: 100 };
  assert.deepEqual(sidePoint(a, 'top'), { x: 100, y: 0 });
  assert.deepEqual(sidePoint(a, 'right'), { x: 200, y: 50 });
  assert.deepEqual(sidePoint(a, 'bottom'), { x: 100, y: 100 });
  assert.deepEqual(sidePoint(a, 'left'), { x: 0, y: 50 });
  assert.deepEqual(autoSides(a, { x: 500, y: 20, width: 100, height: 100 }), { fromSide: 'right', toSide: 'left' });
  assert.deepEqual(autoSides(a, { x: -500, y: 20, width: 100, height: 100 }), { fromSide: 'left', toSide: 'right' });
  assert.deepEqual(autoSides(a, { x: 50, y: 400, width: 100, height: 100 }), { fromSide: 'bottom', toSide: 'top' });
  assert.deepEqual(autoSides(a, { x: 50, y: -400, width: 100, height: 100 }), { fromSide: 'top', toSide: 'bottom' });
  assert.equal(nearestSide(a, { x: 100, y: -30 }), 'top');
  assert.equal(nearestSide(a, { x: 190, y: 50 }), 'right');
  assert.equal(nearestSide(a, { x: 100, y: 90 }), 'bottom');
  assert.equal(nearestSide(a, { x: -5, y: 40 }), 'left');
});

test('kenar eğrisi, isabet sınaması ve ok ucu', () => {
  const a = { x: 0, y: 0, width: 100, height: 100 };
  const b = { x: 300, y: 0, width: 100, height: 100 };
  const g = edgeGeometry(a, b, 'right', 'left');
  assert.deepEqual(g.p1, { x: 100, y: 50 });
  assert.deepEqual(g.p2, { x: 300, y: 50 });
  assert.ok(g.c1.x > g.p1.x && g.c2.x < g.p2.x);
  assert.equal(edgePath(g), 'M100,50 C200,50 200,50 300,50');
  assert.deepEqual(bezierPoint(g, 0), g.p1);
  assert.deepEqual(bezierPoint(g, 1), g.p2);
  assert.deepEqual(bezierPoint(g, 0.5), { x: 200, y: 50 });
  assert.ok(distanceToEdge(g, { x: 200, y: 53 }) < 4);
  assert.ok(distanceToEdge(g, { x: 200, y: 120 }) > 60);
  // Kenar verilmemişse otomatik seçilir; geçersiz değer de yok sayılır.
  assert.equal(edgeGeometry(a, b).fromSide, 'right');
  assert.equal(edgeGeometry(a, b, 'çapraz').toSide, 'left');
  const head = arrowHead({ x: 300, y: 50 }, 'left', 10);
  assert.deepEqual(head[0], { x: 300, y: 50 });
  assert.ok(head[1].x === 290 && head[2].x === 290 && head[1].y !== head[2].y);
  assert.deepEqual(edgeEnds({}), { from: false, to: true });
  assert.deepEqual(edgeEnds({ fromEnd: 'arrow', toEnd: 'none' }), { from: true, to: false });
});

test('dikdörtgenler, gruplar ve çizim sırası', () => {
  const doc = parseCanvas(JSON.stringify(SAMPLE));
  assert.deepEqual(boundsOf(doc.nodes), { x: -20, y: -20, width: 920, height: 620 });
  assert.equal(boundsOf([]), null);
  assert.deepEqual(rectFromPoints({ x: 10, y: 5 }, { x: -10, y: 25 }), { x: -10, y: 5, width: 20, height: 20 });
  assert.deepEqual(nodesInGroup(doc.nodes, doc.nodes[0]).map((n) => n.id), ['a']);
  assert.deepEqual(renderOrder([...doc.nodes].reverse()).map((n) => n.id), ['g', 'c', 'b', 'a']);
  const small = { id: 's', type: 'group', x: 0, y: 0, width: 10, height: 10 };
  assert.deepEqual(renderOrder([small, doc.nodes[0]]).map((n) => n.id), ['g', 's']);
});

test('yeniden boyutlandırma', () => {
  const r = { x: 100, y: 100, width: 200, height: 100 };
  assert.deepEqual(resizeRect(r, 'se', 50, 20), { x: 100, y: 100, width: 250, height: 120 });
  assert.deepEqual(resizeRect(r, 'nw', 50, 20), { x: 150, y: 120, width: 150, height: 80 });
  assert.deepEqual(resizeRect(r, 'e', -500, 999), { x: 100, y: 100, width: 60, height: 100 });
  // Sol/üst tutamaçla en küçük boyuta inince karşı kenar yerinde kalır.
  assert.deepEqual(resizeRect(r, 'nw', 500, 500), { x: 240, y: 160, width: 60, height: 40 });
});

test('görünüm dönüşümleri', () => {
  const view = { x: 40, y: -20, zoom: 2 };
  const p = { x: 13, y: 7 };
  assert.deepEqual(toWorld(view, toScreen(view, p)), p);
  // Yakınlaştırırken imlecin altındaki dünya noktası sabit kalır.
  const before = toWorld(view, { x: 300, y: 200 });
  const next = zoomAt(view, 1.5, 300, 200);
  assert.equal(next.zoom, 3);
  const after = toWorld(next, { x: 300, y: 200 });
  assert.ok(Math.abs(after.x - before.x) < 1e-9 && Math.abs(after.y - before.y) < 1e-9);
  assert.equal(zoomAt(view, 100, 0, 0).zoom, 4);
  assert.equal(zoomAt(view, 0.0001, 0, 0).zoom, 0.1);
  const fit = fitView({ x: 0, y: 0, width: 2000, height: 1000 }, 1000, 800, 50);
  assert.equal(fit.zoom, 0.45);
  assert.deepEqual(toScreen(fit, { x: 1000, y: 500 }), { x: 500, y: 400 });
  // Küçük içerik büyütülmez, ortalanır.
  assert.equal(fitView({ x: 0, y: 0, width: 100, height: 100 }, 1000, 800).zoom, 1);
  assert.deepEqual(fitView(null, 1000, 800), { x: 500, y: 400, zoom: 1 });
});

test('silme bağlı kenarları da kaldırır', () => {
  const doc = parseCanvas(JSON.stringify(SAMPLE));
  const next = removeFromCanvas(doc, ['b']);
  assert.deepEqual(next.nodes.map((n) => n.id), ['g', 'a', 'c']);
  assert.deepEqual(next.edges.map((e) => e.id), ['e2']);
  assert.deepEqual(next.metadata, SAMPLE.metadata);
  assert.deepEqual(removeFromCanvas(doc, [], ['e2']).edges.map((e) => e.id), ['e1']);
  assert.equal(doc.nodes.length, 4);
});

test('görev kutusu işaretleme', () => {
  const text = 'Liste\n- [ ] bir\n  1. [x] iki\ndüz satır';
  assert.equal(toggleTaskLine(text, 1), 'Liste\n- [x] bir\n  1. [x] iki\ndüz satır');
  assert.equal(toggleTaskLine(text, 2), 'Liste\n- [ ] bir\n  1. [ ] iki\ndüz satır');
  assert.equal(toggleTaskLine(text, 3), text);
  assert.equal(toggleTaskLine(text, 99), text);
});

test('dosya yollarını yeniden eşleme', () => {
  const text = JSON.stringify(SAMPLE);
  const next = remapCanvasFiles(text, new Map([['işler/Proje.md', 'arşiv/Proje.md']]));
  const doc = JSON.parse(next);
  assert.equal(doc.nodes[2].file, 'arşiv/Proje.md');
  assert.equal(doc.nodes[2].subpath, '#Başlık');
  assert.equal(doc.nodes[1].ozel.derin[1], 2);
  assert.equal(remapCanvasFiles(text, new Map([['başka.md', 'x.md']])), null);
  assert.equal(remapCanvasFiles('bozuk{', new Map([['işler/Proje.md', 'x.md']])), null);
});

// ---------- Kasa ile birlikte ----------

async function makeVault(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-canvas-'));
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
  return new Vault(root).open({ watch: false });
}
const read = (v, rel) => fs.readFile(path.join(v.root, rel), 'utf8');

test('kasa: canvas dosyaları ağaçta görünür ama not olarak indekslenmez', async () => {
  const v = await makeVault({ 'Ana.md': 'x', 'Pano.canvas': '{}', 'alt/İç.canvas': '{}', 'img/a.png': '' });
  assert.deepEqual([...v.index.notes.keys()], ['Ana.md']);
  assert.ok(v.index.files.has('Pano.canvas'));
  const tree = await v.tree();
  assert.deepEqual(tree.map((n) => [n.name, n.path]), [['alt', 'alt'], ['img', 'img'], ['Ana', 'Ana.md'], ['Pano', 'Pano.canvas']]);
  assert.deepEqual(tree[0].children.map((n) => n.path), ['alt/İç.canvas']);
  assert.deepEqual(tree[1].children.map((n) => n.path), ['img/a.png']); // Ek dosyalar (görsel vb.) da listelenir.
});

test('kasa: canvas oluşturma, yazma ve okuma', async () => {
  const v = await makeVault({ 'Ana.md': 'x' });
  assert.equal(await v.create('panolar/Yeni.canvas', '{}'), 'panolar/Yeni.canvas');
  assert.equal(await read(v, 'panolar/Yeni.canvas'), '{}');
  // Var olan dosyaya dokunmaz.
  await v.create('panolar/Yeni.canvas', '{"nodes":[1]}');
  assert.equal(await v.read('panolar/Yeni.canvas'), '{}');
  await v.write('panolar/Yeni.canvas', serializeCanvas(parseCanvas(JSON.stringify(SAMPLE))));
  assert.deepEqual(JSON.parse(await v.read('panolar/Yeni.canvas')), SAMPLE);
  assert.ok(v.index.files.has('panolar/Yeni.canvas'));
  assert.equal(v.index.notes.has('panolar/Yeni.canvas'), false);
  assert.equal((await v.snapshot()).files.includes('panolar/Yeni.canvas'), true);
  // Başka uzantılar hâlâ yazılamaz.
  await assert.rejects(v.write('a.txt', 'x'));
});

test('kasa: taşınan dosyalar canvas içindeki file yollarında güncellenir', async () => {
  const v = await makeVault({
    'işler/Proje.md': '# Proje',
    'img/a.png': '',
    'Pano.canvas': JSON.stringify({
      nodes: [
        { id: 'a', type: 'file', file: 'işler/Proje.md', x: 0, y: 0, width: 10, height: 10, ozel: 1 },
        { id: 'b', type: 'file', file: 'img/a.png', x: 0, y: 0, width: 10, height: 10 },
        { id: 'c', type: 'text', text: 'işler/Proje.md', x: 0, y: 0, width: 10, height: 10 },
      ],
      edges: [],
    }),
    'Diğer.canvas': '{"nodes":[],"edges":[]}',
  });
  const changed = await v.rename('işler/Proje.md', 'arşiv/Plan.md');
  assert.deepEqual(changed, ['Pano.canvas']);
  let doc = JSON.parse(await read(v, 'Pano.canvas'));
  assert.deepEqual(doc.nodes.map((n) => n.file ?? n.text), ['arşiv/Plan.md', 'img/a.png', 'işler/Proje.md']);
  assert.equal(doc.nodes[0].ozel, 1);
  assert.equal(await read(v, 'Diğer.canvas'), '{"nodes":[],"edges":[]}');
  // Klasör taşıma ve canvas dosyasının kendisinin taşınması.
  await v.rename('img', 'görseller');
  await v.rename('Pano.canvas', 'panolar/Pano.canvas');
  doc = JSON.parse(await read(v, 'panolar/Pano.canvas'));
  assert.equal(doc.nodes[1].file, 'görseller/a.png');
  assert.ok(v.index.files.has('panolar/Pano.canvas'));
});
