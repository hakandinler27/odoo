// Node'suz çekirdek (shared/core): mobil sürümün kullandığı katman. Dosya sistemi arayüzünün iki
// uyarlaması (node:fs ve bellek) aynı uyum sınamasından geçer; kasa takımı bellek üzerinde yeniden koşar.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { nodeFs } from '../electron/node-fs.js';
import { readData, writeData } from '../shared/core/data.js';
import { MemoryFs } from '../shared/core/fs.js';
import { historyKey } from '../shared/core/history.js';
import { basename, dirname, extname, join, normalize } from '../shared/core/path.js';
import { createSamplePlugin, listPlugins, readPluginFile } from '../shared/core/plugins.js';
import { sha1Hex } from '../shared/core/sha1.js';
import { listSnippets } from '../shared/core/snippets.js';
import { TRASH_DIR, VaultCore } from '../shared/core/vault.js';
import { vaultSuite } from './vault-suite.js';

const memVault = async (files, opts = {}) => new VaultCore({ fs: new MemoryFs(files), root: 'mem://kasa', name: 'kasa', ...opts }).open();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

vaultSuite('bellek: ', memVault, (v, rel) => v.fs.readText(rel));

test('yol yardımcıları', () => {
  assert.equal(normalize('a//b/./c/../d'), 'a/b/d');
  assert.equal(normalize('../a'), '../a');
  assert.equal(normalize('a/../..'), '..');
  assert.equal(join('', 'a', 'b/c'), 'a/b/c');
  assert.equal(dirname('a/b/c.md'), 'a/b');
  assert.equal(dirname('c.md'), '');
  assert.equal(basename('a/b/c.md'), 'c.md');
  assert.equal(extname('a/b.c/d.tar.gz'), '.gz');
  assert.equal(extname('.gizli'), '');
});

test('sha1Hex node:crypto ile aynı sonucu verir (geçmiş klasörü adları masaüstüyle ortak)', () => {
  for (const text of ['', 'abc', 'Not.md', 'arşiv/Yol haritası.md', 'ğüşiöç İI 😀', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(1000)]) {
    assert.equal(sha1Hex(text), crypto.createHash('sha1').update(text).digest('hex'), JSON.stringify(text.slice(0, 20)));
  }
  assert.equal(historyKey('arşiv/Yol haritası.md'), 'Yol haritası-' + crypto.createHash('sha1').update('arşiv/Yol haritası.md').digest('hex').slice(0, 16));
});

// Dosya sistemi arayüzü uyum sınaması: her uyarlama aynı davranmalı.
for (const [label, make] of [
  ['node:fs', async () => nodeFs(await fs.mkdtemp(path.join(os.tmpdir(), 'defter-fs-')))],
  ['bellek', async () => new MemoryFs()],
]) {
  test(`dosya sistemi arayüzü (${label})`, async () => {
    const f = await make();
    const code = (c) => (err) => err.code === c;
    assert.equal(await f.exists('a'), false);
    await assert.rejects(f.readText('a/b.md'), code('ENOENT'));
    await assert.rejects(f.stat('yok'), code('ENOENT'));
    await assert.rejects(f.readdir('yok'), code('ENOENT'));
    await assert.rejects(f.writeText('a/b.md', 'x'), code('ENOENT')); // Üst klasör yok.
    await f.mkdir('a/b/c');
    await f.mkdir('a/b'); // Var olan klasör hata değildir.
    await f.writeText('a/b.md', 'çığ');
    await assert.rejects(f.writeText('a/b.md', 'y', { exclusive: true }), code('EEXIST'));
    assert.equal(await f.readText('a/b.md'), 'çığ');
    await f.writeText('a/b.md', 'üzerine');
    assert.equal(await f.readText('a/b.md'), 'üzerine');
    await f.writeBytes('a/b/c/ikili.png', new Uint8Array([0, 255, 128]), { exclusive: true });
    assert.deepEqual([...(await f.readBytes('a/b/c/ikili.png'))], [0, 255, 128]);
    const st = await f.stat('a/b.md');
    assert.deepEqual([st.isFile, st.isDir, st.size], [true, false, new TextEncoder().encode('üzerine').length]);
    assert.ok(st.mtime > 0 && st.ctime > 0);
    assert.deepEqual([(await f.stat('a/b')).isDir, (await f.stat('a/b')).isFile], [true, false]);
    assert.deepEqual(
      (await f.readdir('a')).sort((x, y) => x.name.localeCompare(y.name)),
      [{ name: 'b', isDir: true, isFile: false }, { name: 'b.md', isDir: false, isFile: true }],
    );
    assert.deepEqual((await f.readdir('')).map((e) => e.name), ['a']);
    // Dosya taşıma (var olanın üzerine de) ve klasör taşıma.
    await f.writeText('a/eski.md', '1');
    await f.rename('a/eski.md', 'a/b.md');
    assert.equal(await f.readText('a/b.md'), '1');
    assert.equal(await f.exists('a/eski.md'), false);
    await f.rename('a', 'z');
    assert.equal(await f.readText('z/b.md'), '1');
    assert.deepEqual([...(await f.readBytes('z/b/c/ikili.png'))], [0, 255, 128]);
    assert.equal(await f.exists('a'), false);
    await assert.rejects(f.rename('yok', 'q'), code('ENOENT'));
    // Silme: içiyle birlikte; olmayan yol hata değildir.
    await f.remove('z/b');
    assert.equal(await f.exists('z/b/c/ikili.png'), false);
    assert.equal(await f.exists('z/b.md'), true);
    await f.remove('z/b.md');
    await f.remove('hiç/yok');
    assert.deepEqual(await f.readdir('z'), []);
  });
}

test('bellek: kendi yazdıklarını duyurur (dosya izleyici olmayan ortam), çöp kutusu ve yenile', async () => {
  const v = await memVault({ 'Ana.md': '[[Proje]]', 'işler/Proje.md': 'metin', 'işler/alt/Liste.md': 'liste' }, { selfNotify: true });
  const events = [];
  v.on('changed', (paths) => events.push(paths.sort()));
  await v.write('Ana.md', '[[Proje]] yeni');
  await v.create('Yeni.md', 'x');
  await sleep(200);
  assert.deepEqual(events, [['Ana.md', 'Yeni.md']]);

  // Yeniden adlandırma: eski ve yeni yol ile bağlantısı düzeltilen not duyurulur.
  events.length = 0;
  assert.deepEqual(await v.rename('işler/Proje.md', 'işler/Plan.md'), ['Ana.md']);
  await sleep(200);
  assert.deepEqual(events, [['Ana.md', 'işler/Plan.md', 'işler/Proje.md']]);
  assert.equal(await v.read('Ana.md'), '[[Plan]] yeni');

  // Çöp kutusu: dosya .trash/ altına taşınır, indeks boşalır, son hâli geçmişte durur.
  events.length = 0;
  v.history.log = () => {};
  assert.equal(await v.trash('Ana.md'), `${TRASH_DIR}/Ana.md`);
  assert.equal(await v.fs.readText('.trash/Ana.md'), '[[Plan]] yeni');
  assert.equal(v.index.notes.has('Ana.md'), false);
  assert.deepEqual((await v.history.deleted()).map((d) => d.path), ['Ana.md']);
  // Aynı adla ikinci silme üzerine yazmaz.
  await v.create('Ana.md', 'ikinci');
  const second = await v.trash('Ana.md', Date.UTC(2026, 0, 2, 3, 4, 5, 6));
  assert.equal(second, '.trash/Ana 2026-01-02T03-04-05-006Z.md');
  assert.equal(await v.fs.readText('.trash/Ana.md'), '[[Plan]] yeni');
  // Klasör silme içindeki notları da indeksten düşürür.
  await v.trash('işler');
  assert.deepEqual([...v.index.notes.keys()].sort(), ['Yeni.md']);
  assert.equal(await v.fs.exists('.trash/işler/alt/Liste.md'), true);
  assert.deepEqual((await v.tree()).map((n) => n.name), ['Yeni']); // .trash ağaçta görünmez.
  await sleep(200);
  assert.ok(events.flat().includes('işler/alt/Liste.md'));

  // Yenile: kasanın dışından yazılan dosya (içe aktarma, eşitleme) indekse girer ve duyurulur.
  events.length = 0;
  await v.fs.writeText('Dışarıdan.md', '#etiket');
  await v.fs.remove('Yeni.md');
  await v.rescan();
  await sleep(200);
  assert.deepEqual([...v.index.notes.keys()], ['Dışarıdan.md']);
  assert.ok(events[0].includes('Dışarıdan.md') && events[0].includes('Yeni.md'));
  await v.close();
});

test('bellek: geçmiş, veri dosyaları, eklentiler ve parçacıklar aynı arayüzle çalışır', async () => {
  const v = await memVault({ 'Not.md': 'v0', '.defter/snippets/a.css': 'body{}', '.defter/snippets/b.txt': 'x' });
  let t = Date.UTC(2026, 0, 15, 9, 0, 0);
  v.history.now = () => t;
  await v.write('Not.md', 'v1');
  t += 10 * 60 * 1000;
  await v.write('Not.md', 'v2');
  const list = await v.history.list('Not.md');
  assert.deepEqual(list.map((s) => s.size), [2, 2]);
  assert.deepEqual(await Promise.all(list.map((s) => v.history.read('Not.md', s.id))), ['v1', 'v0']);
  await v.rename('Not.md', 'arşiv/Not.md');
  assert.equal((await v.history.list('arşiv/Not.md')).length, 2);
  assert.equal((await v.history.list('Not.md')).length, 0);

  assert.equal(await readData(v.fs, 'bookmarks.json'), null);
  await writeData(v.fs, 'bookmarks.json', { items: [1] });
  assert.deepEqual(await readData(v.fs, 'bookmarks.json'), { items: [1] });
  await v.fs.writeText('.defter/workspaces.json', '{bozuk');
  assert.equal(await readData(v.fs, 'workspaces.json'), null);
  assert.equal(await v.fs.exists('.defter/workspaces.json.bak'), true);
  await assert.rejects(readData(v.fs, '../Not.md'), /Geçersiz veri dosyası/);

  assert.deepEqual(await listPlugins(v.fs), []);
  assert.equal(await createSamplePlugin(v.fs), 'ornek');
  await v.fs.writeText('.defter/plugins/tek.js', 'export function activate() {}');
  const plugins = await listPlugins(v.fs);
  assert.deepEqual(plugins.map((p) => [p.id, p.entry, p.name]), [['ornek', 'ornek/main.js', 'Örnek eklenti'], ['tek', 'tek.js', 'tek']]);
  const file = await readPluginFile(v.fs, 'ornek/main.js');
  assert.equal(file.mime, 'text/javascript');
  assert.match(new TextDecoder().decode(file.bytes), /export function activate/);
  assert.equal(await readPluginFile(v.fs, '../../Not.md'), null);
  assert.equal(await readPluginFile(v.fs, 'ornek/yok.js'), null);
  assert.equal(await readPluginFile(v.fs, 'ornek/main.exe'), null);

  assert.deepEqual(await listSnippets(v.fs), [{ name: 'a', css: 'body{}' }]);
});
