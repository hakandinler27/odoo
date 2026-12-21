import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryFs } from '../shared/core/fs.js';
import { crc32, exportVault, importVault, unzip, zip } from '../shared/core/zip.js';

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

// Python zipfile ile üretilmiş arşiv: sıkıştırılmış ve sıkıştırılmamış kayıtlar, Türkçe adlar, boş klasör.
const PY_ZIP =
  'UEsDBBQAAAAIAFcLlV1Cz5KqJAAAAPIBAAALAAAAS2FzYS9BbmEubWTzTS3KSExKVIiODijKz0qNjVU4Mv/wnqPzMw9vO7x8lD0M2QBQSwMEFAAACAgAVwuVXUfnoIwKAAAACAAAABQAAABLYXNhL2nFn2xlci9Qcm9qZS5tZFNWCCjKz0rlAgBQSwMEFAAACAAAAAAhAAAAAAAAAAAAAAAAAAoAAABLYXNhL2JvxZ8vUEsDBBQAAAAAAFcLlV1zjAUpAAEAAAABAAAOAAAAS2FzYS9pbWcvYS5wbmcAAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4/QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl9gYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1+f4CBgoOEhYaHiImKi4yNjo+QkZKTlJWWl5iZmpucnZ6foKGio6SlpqeoqaqrrK2ur7CxsrO0tba3uLm6u7y9vr/AwcLDxMXGx8jJysvMzc7P0NHS09TV1tfY2drb3N3e3+Dh4uPk5ebn6Onq6+zt7u/w8fLz9PX29/j5+vv8/f7/UEsBAhQDFAAAAAgAVwuVXULPkqokAAAA8gEAAAsAAAAAAAAAAAAAAIABAAAAAEthc2EvQW5hLm1kUEsBAhQDFAAACAgAVwuVXUfnoIwKAAAACAAAABQAAAAAAAAAAAAAAIABTQAAAEthc2EvacWfbGVyL1Byb2plLm1kUEsBAhQDFAAACAAAAAAhAAAAAAAAAAAAAAAAAAoAAAAAAAAAAAAAAIABiQAAAEthc2EvYm/Fny9QSwECFAMUAAAAAABXC5Vdc4wFKQABAAAAAQAADgAAAAAAAAAAAAAAgAGxAAAAS2FzYS9pbWcvYS5wbmdQSwUGAAAAAAQABADvAAAA3QEAAAAA';

test('crc32', () => {
  assert.equal(crc32(enc('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test('zip yazılır ve geri okunur (sıkıştırma, Türkçe adlar, boş klasör)', async () => {
  const long = 'aynı satır yinelenir\n'.repeat(500);
  const bytes = await zip([
    { path: 'Ana.md', bytes: enc(long), mtime: new Date(2026, 4, 6, 7, 8, 10).getTime() },
    { path: 'işler/Çığ.md', bytes: enc('kısa') },
    { path: 'boş', dir: true },
    { path: 'img/a.png', bytes: new Uint8Array([0, 1, 2, 255]) },
  ]);
  assert.ok(bytes.length < long.length / 4, 'sıkıştırıldı');
  const entries = unzip(bytes);
  assert.deepEqual(entries.map((e) => [e.path, e.dir, e.size]), [['Ana.md', false, enc(long).length], ['işler/Çığ.md', false, 5], ['boş', true, 0], ['img/a.png', false, 4]]);
  assert.equal(dec(await entries[0].read()), long);
  assert.equal(entries[0].mtime, new Date(2026, 4, 6, 7, 8, 10).getTime());
  assert.equal(dec(await entries[1].read()), 'kısa');
  assert.deepEqual([...(await entries[3].read())], [0, 1, 2, 255]);
  // Bozulan veri fark edilir.
  const broken = bytes.slice();
  broken[40] ^= 0xff;
  await assert.rejects(unzip(broken)[0].read());
  assert.throws(() => unzip(enc('zip değil')), /Geçerli bir ZIP/);
});

test('başka bir araçla üretilmiş arşiv okunur ve kasaya açılır (tek üst klasör atılır)', async () => {
  const entries = unzip(Uint8Array.from(Buffer.from(PY_ZIP, 'base64')));
  assert.deepEqual(entries.map((e) => e.path), ['Kasa/Ana.md', 'Kasa/işler/Proje.md', 'Kasa/boş', 'Kasa/img/a.png']);
  assert.equal(dec(await entries[0].read()), 'Merhaba [[Proje]] ' + 'ğüşiöç '.repeat(40));

  const fs = new MemoryFs({ 'Ana.md': 'eski', 'Kalır.md': 'dokunulmaz' });
  assert.deepEqual(await importVault(fs, Uint8Array.from(Buffer.from(PY_ZIP, 'base64'))), { files: 3, skipped: 0 });
  assert.equal((await fs.readText('Ana.md')).slice(0, 17), 'Merhaba [[Proje]]');
  assert.equal(await fs.readText('işler/Proje.md'), '# Proje\n');
  assert.equal(await fs.readText('Kalır.md'), 'dokunulmaz');
  assert.equal((await fs.stat('boş')).isDir, true);
  assert.deepEqual([...(await fs.readBytes('img/a.png'))], [...Array(256).keys()]);
});

test('kasa dışa aktarılıp başka bir kasaya içe aktarılır; tehlikeli ve gizli yollar atlanır', async () => {
  const src = new MemoryFs({
    'Ana.md': '[[Proje]]',
    'işler/Proje.md': 'metin',
    '.defter/bookmarks.json': '{}',
    '.defter/history/Ana-0123/meta.json': '{"path":"Ana.md"}',
    '.trash/Silinen.md': 'çöp',
    '.git/config': 'x',
  });
  await src.mkdir('boş klasör');
  const bytes = await exportVault(src);
  assert.deepEqual(unzip(bytes).map((e) => e.path).sort(), ['.defter/bookmarks.json', '.defter/history/Ana-0123/meta.json', 'Ana.md', 'boş klasör', 'işler/Proje.md']);
  const dst = new MemoryFs();
  assert.deepEqual(await importVault(dst, bytes), { files: 4, skipped: 0 });
  assert.equal(await dst.readText('işler/Proje.md'), 'metin');
  assert.equal(await dst.readText('.defter/bookmarks.json'), '{}');
  assert.equal((await dst.stat('boş klasör')).isDir, true);

  const evil = await zip([
    { path: '../dışarı.md', bytes: enc('x') },
    { path: 'a/../../b.md', bytes: enc('x') },
    { path: '.git/hooks/pre-commit', bytes: enc('x') },
    { path: 'iyi.md', bytes: enc('tamam') },
    { path: 'alt/iyi.md', bytes: enc('tamam') },
  ]);
  const safe = new MemoryFs();
  assert.deepEqual(await importVault(safe, evil), { files: 2, skipped: 3 });
  assert.deepEqual([...safe.files.keys()].sort(), ['alt/iyi.md', 'iyi.md']);
});
