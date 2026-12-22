import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DATA_FILES, readData, writeData } from '../electron/data.js';
import {
  addBookmark,
  bookmarkKey,
  bookmarkTitle,
  findBookmark,
  isMissing,
  moveBookmark,
  normalizeBookmarks,
  remapBookmarks,
  removeBookmark,
  renameBookmark,
} from '../shared/bookmarks.js';
import {
  findWorkspace,
  normalizeWorkspaces,
  putWorkspace,
  remapWorkspaces,
  removeWorkspace,
  renameWorkspace,
} from '../shared/workspaces.js';

const build = (...probes) => probes.reduce((list, p) => addBookmark(list, p).list, []);
const sample = () =>
  build(
    { kind: 'note', path: 'işler/Plan.md' },
    { kind: 'heading', path: 'işler/Plan.md', sub: 'Hedefler' },
    { kind: 'folder', path: 'işler' },
    { kind: 'search', query: 'tag:proje -taslak' },
    { kind: 'canvas', path: 'Pano.canvas' },
  );
const ids = (list) => list.map((b) => b.id);

test('yer imi ekleme: beş tür, benzersiz kimlik, aynı hedef ikinci kez eklenmez', () => {
  const list = sample();
  assert.deepEqual(list.map((b) => b.kind), ['note', 'heading', 'folder', 'search', 'canvas']);
  assert.equal(new Set(ids(list)).size, 5);
  const again = addBookmark(list, { kind: 'note', path: 'işler/Plan.md' });
  assert.equal(again.added, false);
  assert.equal(again.list, list);
  assert.equal(again.item.id, list[0].id);
  // Başlıklar harf duyarsız eşleşir; not ile başlığı ayrı yer imleridir.
  assert.equal(addBookmark(list, { kind: 'heading', path: 'işler/Plan.md', sub: 'HEDEFLER' }).added, false);
  assert.equal(addBookmark(list, { kind: 'heading', path: 'işler/Plan.md', sub: 'Başka' }).added, true);
  assert.equal(findBookmark(list, { kind: 'folder', path: 'işler' }).id, list[2].id);
  assert.equal(findBookmark(list, { kind: 'folder', path: 'yok' }), null);
});

test('yer imi ekleme: geçersiz kayıtlar reddedilir, yol temizlenir', () => {
  assert.equal(addBookmark([], { kind: 'note' }).added, false);
  assert.equal(addBookmark([], { kind: 'heading', path: 'a.md' }).added, false);
  assert.equal(addBookmark([], { kind: 'search', query: '   ' }).added, false);
  assert.equal(addBookmark([], { kind: 'tuhaf', path: 'a.md' }).added, false);
  assert.equal(addBookmark([], { kind: 'note', path: '../dışarı.md' }).added, false);
  assert.equal(addBookmark([], { kind: 'folder', path: '/a//b/' }).item.path, 'a/b');
});

test('yer imi adı: varsayılan ad hedeften türetilir, özel ad üstüne yazar', () => {
  let list = sample();
  assert.deepEqual(list.map(bookmarkTitle), ['Plan', 'Plan › Hedefler', 'işler', 'tag:proje -taslak', 'Pano']);
  list = renameBookmark(list, list[0].id, '  Yol haritası ');
  assert.equal(list[0].title, 'Yol haritası');
  assert.equal(bookmarkTitle(list[0]), 'Yol haritası');
  // Boş ya da varsayılanla aynı ad özel adı kaldırır.
  assert.equal('title' in renameBookmark(list, list[0].id, '')[0], false);
  assert.equal('title' in renameBookmark(list, list[0].id, 'Plan')[0], false);
});

test('yer imi kaldırma ve sıralama', () => {
  const list = sample();
  const [a, b, c, d, e] = ids(list);
  assert.deepEqual(ids(removeBookmark(list, c)), [a, b, d, e]);
  assert.deepEqual(ids(moveBookmark(list, e, a)), [e, a, b, c, d]);
  assert.deepEqual(ids(moveBookmark(list, a, d)), [b, c, a, d, e]);
  assert.deepEqual(ids(moveBookmark(list, a, null)), [b, c, d, e, a]);
  assert.deepEqual(ids(moveBookmark(list, a)), [b, c, d, e, a]);
  assert.deepEqual(ids(moveBookmark(list, b, 'yok')), [a, c, d, e, b]);
  assert.equal(moveBookmark(list, 'yok', a), list);
  assert.equal(moveBookmark(list, a, a), list);
  assert.deepEqual(ids(list), [a, b, c, d, e], 'girdi değişmez');
});

test('yer imleri taşınan notu ve klasörü izler', () => {
  const list = sample();
  const renamed = remapBookmarks(list, 'işler/Plan.md', 'işler/Yol.md');
  assert.deepEqual(renamed.map((b) => b.path), ['işler/Yol.md', 'işler/Yol.md', 'işler', undefined, 'Pano.canvas']);
  assert.equal(renamed[1].sub, 'Hedefler');
  assert.deepEqual(ids(renamed), ids(list));
  // Klasör taşınınca kendisi ve içindekiler güncellenir; benzer önekli yollar etkilenmez.
  const withSibling = addBookmark(list, { kind: 'note', path: 'işler-eski/Not.md' }).list;
  const moved = remapBookmarks(withSibling, 'işler', 'arşiv/işler');
  assert.deepEqual(moved.map((b) => b.path), ['arşiv/işler/Plan.md', 'arşiv/işler/Plan.md', 'arşiv/işler', undefined, 'Pano.canvas', 'işler-eski/Not.md']);
  assert.equal(remapBookmarks(list, 'başka.md', 'yeni.md'), list, 'değişiklik yoksa aynı dizi');
  // Taşıma iki yer imini aynı hedefe getirirse biri kalır.
  const two = build({ kind: 'note', path: 'a.md' }, { kind: 'note', path: 'b.md' });
  assert.deepEqual(remapBookmarks(two, 'a.md', 'b.md').map((b) => b.path), ['b.md']);
});

test('silinen hedefler eksik sayılır, aramalar hep geçerlidir', () => {
  const exists = (p, kind) => (kind === 'folder' ? p === 'işler' : p === 'işler/Plan.md');
  assert.deepEqual(sample().map((b) => isMissing(b, exists)), [false, false, false, false, true]);
});

test('dosyadan okuma: bozuk ve yinelenen kayıtlar atılır, eksik kimlikler üretilir', () => {
  const list = normalizeBookmarks({
    version: 1,
    items: [
      { id: 'x', kind: 'note', path: 'a.md', title: 'Özel' },
      { id: 'x', kind: 'folder', path: 'klasör\\alt' },
      { kind: 'note', path: 'a.md' },
      { kind: 'heading', path: 'a.md' },
      { kind: 'search', query: 'elma' },
      null,
      'metin',
      { kind: 'bilinmeyen', path: 'a.md' },
    ],
  });
  assert.deepEqual(list.map((b) => bookmarkKey(b)), ['note:a.md', 'folder:klasör/alt', 'search:elma']);
  assert.equal(list[0].title, 'Özel');
  assert.equal(new Set(ids(list)).size, 3);
  assert.ok(list.every((b) => b.id));
  assert.deepEqual(normalizeBookmarks(null), []);
  assert.deepEqual(normalizeBookmarks({ items: 'yok' }), []);
  assert.equal(normalizeBookmarks([{ kind: 'note', path: 'a.md' }]).length, 1);
  // Yazılan liste aynen geri okunur.
  const list2 = sample();
  assert.deepEqual(normalizeBookmarks(JSON.parse(JSON.stringify({ version: 1, items: list2 }))), list2);
});

const layout = (extra = {}) => ({ tabs: ['a.md', null, 'iş/b.md'], active: 2, side: 'iş/c.md', mode: 'live', hideLeft: false, hideRight: true, sideTab: 'files', ...extra });

test('çalışma alanları: kaydet, üzerine yaz, yeniden adlandır, sil', () => {
  let list = putWorkspace([], { ...layout(), name: ' Yazı ' });
  list = putWorkspace(list, { ...layout({ tabs: ['x.md'], active: 5 }), name: 'Okuma' });
  assert.deepEqual(list.map((w) => w.name), ['Yazı', 'Okuma']);
  assert.equal(list[1].active, 0, 'geçersiz etkin sekme sıfırlanır');
  // Aynı ad (harf duyarsız) yerinde değişir.
  const over = putWorkspace(list, { ...layout({ tabs: [] }), name: 'yazı' });
  assert.deepEqual(over.map((w) => [w.name, w.tabs.length]), [['yazı', 0], ['Okuma', 1]]);
  assert.equal(findWorkspace(list, 'OKUMA').name, 'Okuma');
  assert.equal(findWorkspace(list, 'yok'), null);
  assert.equal(putWorkspace(list, { ...layout(), name: '  ' }), list);
  assert.deepEqual(renameWorkspace(list, 'Yazı', 'Taslak').map((w) => w.name), ['Taslak', 'Okuma']);
  assert.equal(renameWorkspace(list, 'Yazı', 'okuma'), list, 'kullanılan ada çevrilemez');
  assert.deepEqual(removeWorkspace(list, 'yazı').map((w) => w.name), ['Okuma']);
});

test('çalışma alanları taşınan yolları izler ve dosyadan temizlenerek okunur', () => {
  const list = putWorkspace([], { ...layout(), name: 'A' });
  const moved = remapWorkspaces(list, 'iş', 'arşiv/iş');
  assert.deepEqual(moved[0].tabs, ['a.md', null, 'arşiv/iş/b.md']);
  assert.equal(moved[0].side, 'arşiv/iş/c.md');
  assert.deepEqual(moved[0].sides, ['arşiv/iş/c.md']);
  assert.equal(remapWorkspaces(list, 'yok.md', 'var.md'), list);
  const read = normalizeWorkspaces({ items: [{ name: 'A', tabs: ['a.md', 5, ''], active: 'x', side: 7, hideLeft: 1 }, { tabs: [] }, null, { name: 'a', tabs: ['z.md'] }] });
  assert.deepEqual(read, [{ name: 'a', tabs: ['z.md'], active: 0, sides: [], side: null, mode: '', hideLeft: false, hideRight: false, sideTab: '' }]);
  assert.deepEqual(normalizeWorkspaces(undefined), []);
  assert.deepEqual(normalizeWorkspaces(JSON.parse(JSON.stringify({ version: 1, items: list }))), list);
});

test('çalışma alanları: birden çok yan bölme ve eski tek `side` alanı', () => {
  // Eski kayıt (yalnız side) tek bölmeli listeye çevrilir.
  const old = normalizeWorkspaces({ items: [{ name: 'Eski', tabs: ['a.md'], side: 'iş/c.md' }] });
  assert.deepEqual(old[0].sides, ['iş/c.md']);
  assert.equal(old[0].side, 'iş/c.md');
  // Yeni kayıt: sides esastır, side ilk bölmeyi yansıtır; geçersiz girdiler atılır.
  const list = putWorkspace([], { ...layout({ sides: ['x.md', 7, '', 'iş/y.md', 'x.md'], side: 'başka.md' }), name: 'Çok' });
  assert.deepEqual(list[0].sides, ['x.md', 'iş/y.md', 'x.md']);
  assert.equal(list[0].side, 'x.md');
  assert.deepEqual(putWorkspace([], { ...layout({ sides: [], side: 'c.md' }), name: 'Boş' })[0], { ...layout({ sides: [], side: null }), name: 'Boş' });
  const moved = remapWorkspaces(list, 'iş', 'arşiv');
  assert.deepEqual(moved[0].sides, ['x.md', 'arşiv/y.md', 'x.md']);
  assert.equal(remapWorkspaces(list, 'x.md', 'z.md')[0].side, 'z.md');
  assert.deepEqual(normalizeWorkspaces(JSON.parse(JSON.stringify({ version: 1, items: list }))), list);
});

test('.defter veri dosyaları: yalnız sabit adlar okunup yazılır', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-data-'));
  assert.deepEqual(DATA_FILES, ['bookmarks.json', 'workspaces.json', 'cards.json']);
  assert.equal(await readData(root, 'bookmarks.json'), null, 'dosya yoksa null');
  await writeData(root, 'bookmarks.json', { version: 1, items: sample() });
  assert.deepEqual((await readData(root, 'bookmarks.json')).items.map((b) => b.kind), ['note', 'heading', 'folder', 'search', 'canvas']);
  assert.deepEqual(await fs.readdir(path.join(root, '.defter')), ['bookmarks.json'], 'geçici dosya kalmaz');
  for (const name of ['../Not.md', 'plugins/x.json', 'bookmarks.json/../../a.json', 'başka.json', '']) {
    await assert.rejects(readData(root, name), /Geçersiz veri dosyası/);
    await assert.rejects(writeData(root, name, {}), /Geçersiz veri dosyası/);
  }
  // Bozuk dosya kenara alınır, üzerine yazılıp kaybolmaz.
  await fs.writeFile(path.join(root, '.defter', 'workspaces.json'), '{ bozuk');
  assert.equal(await readData(root, 'workspaces.json'), null);
  assert.equal(await fs.readFile(path.join(root, '.defter', 'workspaces.json.bak'), 'utf8'), '{ bozuk');
});
