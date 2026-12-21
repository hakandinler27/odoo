import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BURST_GAP, historyKey, MAX_AGE, MAX_SNAPSHOTS, SNAPSHOT_INTERVAL } from '../electron/history.js';
import { Vault } from '../electron/vault.js';

const SEC = 1000;
const MIN = 60 * SEC;
const DAY = 24 * 60 * MIN;

/** Saati elle ilerletilen geçici bir kasa. */
async function makeVault(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-gecmis-'));
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
  const v = await new Vault(root).open({ watch: false });
  const clock = { t: Date.UTC(2026, 0, 15, 9, 0, 0) };
  v.history.now = () => clock.t;
  v.history.log = () => {};
  return { v, clock, tick: (ms) => (clock.t += ms) };
}
/** Notun sürümlerinin metinleri, yeniden eskiye. */
const texts = async (v, rel) => Promise.all((await v.history.list(rel)).map((s) => v.history.read(rel, s.id)));

test('sürüm kuralı: oturumun ilk yazısı, yazma dalgası ve 5 dakikalık ara sürümler', async () => {
  const { v, clock, tick } = await makeVault({ 'Not.md': 'v0' });

  // Kasa açıldıktan sonraki ilk yazı: önceki oturumun hâli saklanır.
  await v.write('Not.md', 'v1');
  assert.deepEqual(await texts(v, 'Not.md'), ['v0']);
  const [first] = await v.history.list('Not.md');
  assert.deepEqual(first, { id: '2026-01-15T09-00-00-000Z', time: clock.t, size: 2 });

  // Aynı dalgadaki otomatik kayıtlar yeni sürüm üretmez.
  for (let i = 2; i <= 6; i++) {
    tick(20 * SEC);
    await v.write('Not.md', 'v' + i);
  }
  assert.deepEqual(await texts(v, 'Not.md'), ['v0']);

  // Kesintisiz yazma 5 dakikayı aşınca üzerine yazılmak üzere olan metin ara sürüm olur.
  for (let i = 7; i <= 20; i++) {
    tick(20 * SEC);
    await v.write('Not.md', 'v' + i);
  }
  assert.equal(SNAPSHOT_INTERVAL, 5 * MIN);
  assert.deepEqual(await texts(v, 'Not.md'), ['v15', 'v0']);

  // Kısa bir aradan sonra dalga sürer; 2 dakikalık aradan sonra yeni dalga başlar ve önceki hâl saklanır.
  tick(BURST_GAP - SEC);
  await v.write('Not.md', 'v21');
  assert.deepEqual(await texts(v, 'Not.md'), ['v15', 'v0']);
  tick(BURST_GAP);
  await v.write('Not.md', 'v22');
  assert.deepEqual(await texts(v, 'Not.md'), ['v21', 'v15', 'v0']);

  // İçerik değişmiyorsa hiçbir şey olmaz ve dalga başlamış sayılmaz.
  tick(10 * MIN);
  await v.write('Not.md', 'v22');
  tick(SEC);
  await v.write('Not.md', 'v23');
  assert.deepEqual(await texts(v, 'Not.md'), ['v22', 'v21', 'v15', 'v0']);

  // Geçmiş dosyaları kasa taramasına, ağaca ve indekse karışmaz.
  assert.deepEqual([...v.index.notes.keys()], ['Not.md']);
  assert.deepEqual((await v.tree()).map((n) => n.path), ['Not.md']);
  const dir = path.join(v.root, '.defter', 'history', historyKey('Not.md'));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'meta.json'), 'utf8')), { path: 'Not.md' });
});

test('yeni oturum (kasa yeniden açılınca) önceki oturumun son hâlini saklar; boş ve yinelenen metin saklanmaz', async () => {
  const { v, tick } = await makeVault({ 'a.md': 'eski' });
  await v.write('a.md', 'oturum 1');
  tick(10 * SEC);
  await v.write('a.md', 'oturum 1 sonu');

  const again = await new Vault(v.root).open({ watch: false });
  again.history.now = v.history.now;
  tick(10 * SEC); // 5 dakika dolmadan uygulama yeniden başlatılsa bile
  await again.write('a.md', 'oturum 2');
  assert.deepEqual(await texts(again, 'a.md'), ['oturum 1 sonu', 'eski']);

  // Yeni oluşturulmuş boş notun "boş" hâli saklanmaz.
  await again.create('yeni.md');
  await again.write('yeni.md', 'ilk satır');
  assert.deepEqual(await again.history.list('yeni.md'), []);

  // En yeni sürümle aynı metin ikinci kez yazılmaz.
  await again.history.snapshot('a.md', 'oturum 1 sonu');
  assert.equal((await again.history.list('a.md')).length, 2);
  // Geri yüklemeden önceki koşulsuz sürüm; aynı milisaniyede bile kimlikler ayrı ve sıralı kalır.
  await again.history.snapshot('a.md', 'geri yüklemeden önce');
  await again.history.snapshot('a.md', 'bir tane daha');
  assert.deepEqual(await texts(again, 'a.md'), ['bir tane daha', 'geri yüklemeden önce', 'oturum 1 sonu', 'eski']);
  await assert.rejects(again.history.read('a.md', '../../a'), /Geçersiz sürüm/);
});

test('yeniden adlandırma ve klasör taşıma geçmişi yeni yola bağlar', async () => {
  const { v, tick } = await makeVault({ 'işler/Plan.md': 'plan 0', 'işler/alt/Liste.md': 'liste 0', 'Ana.md': '[[Plan]]' });
  await v.write('işler/Plan.md', 'plan 1');
  await v.write('işler/alt/Liste.md', 'liste 1');

  await v.rename('işler/Plan.md', 'işler/Yol haritası.md');
  assert.deepEqual(await texts(v, 'işler/Yol haritası.md'), ['plan 0']);
  assert.deepEqual(await v.history.list('işler/Plan.md'), []);
  // Bağlantısı güncellenen notun eski hâli de saklanır.
  assert.deepEqual(await texts(v, 'Ana.md'), ['[[Plan]]']);

  await v.rename('işler', 'arşiv');
  assert.deepEqual(await texts(v, 'arşiv/Yol haritası.md'), ['plan 0']);
  assert.deepEqual(await texts(v, 'arşiv/alt/Liste.md'), ['liste 0']);
  assert.deepEqual(await v.history.deleted(), []);

  // Taşınan not aynı yazma dalgasını sürdürür; dalga bitince geçmişi yeni yolda büyür.
  tick(SEC);
  await v.write('arşiv/Yol haritası.md', 'plan 2');
  assert.deepEqual(await texts(v, 'arşiv/Yol haritası.md'), ['plan 0']);
  tick(BURST_GAP);
  await v.write('arşiv/Yol haritası.md', 'plan 3');
  assert.deepEqual(await texts(v, 'arşiv/Yol haritası.md'), ['plan 2', 'plan 0']);
  const names = await fs.readdir(path.join(v.root, '.defter', 'history'));
  assert.deepEqual(names.sort(), ['Ana.md', 'arşiv/Yol haritası.md', 'arşiv/alt/Liste.md'].map(historyKey).sort());
});

test('silmeden önceki sürüm ve silinen notların listesi', async () => {
  const { v, tick } = await makeVault({ 'Tek.md': 'tek', 'klasör/A.md': 'a', 'klasör/iç/B.md': 'b', 'klasör/resim.png': '', 'Kalan.md': 'k' });
  await v.write('Kalan.md', 'k2');
  assert.deepEqual(await v.history.deleted(), []);

  // entry:delete işleyicisinin yaptığı: sürüm al, dosyayı kaldır, indeksten düşür.
  const trash = async (rel) => {
    await v.history.snapshotTree(rel);
    await fs.rm(path.join(v.root, rel), { recursive: true });
    v.forget(rel);
  };
  await trash('Tek.md');
  tick(MIN);
  await trash('klasör');

  const deleted = await v.history.deleted();
  assert.deepEqual(deleted.map((d) => d.path).sort(), ['Tek.md', 'klasör/A.md', 'klasör/iç/B.md']);
  assert.equal(deleted.at(-1).path, 'Tek.md'); // Son sürümü en yeni olan başta.
  assert.deepEqual(deleted.at(-1), { path: 'Tek.md', time: v.history.now() - MIN, count: 1 });
  assert.deepEqual(await texts(v, 'klasör/iç/B.md'), ['b']);

  // Geri getirilen not listeden düşer, geçmişi yerinde kalır.
  await v.create('Tek.md', (await texts(v, 'Tek.md'))[0]);
  assert.deepEqual((await v.history.deleted()).map((d) => d.path).sort(), ['klasör/A.md', 'klasör/iç/B.md']);
  assert.equal((await v.history.list('Tek.md')).length, 1);

  await v.history.remove('klasör/A.md');
  assert.deepEqual((await v.history.deleted()).map((d) => d.path), ['klasör/iç/B.md']);
});

test('saklama: en çok 50 sürüm, en çok 30 gün; yakın geçmiş sık, eski geçmiş seyrek kalır', async () => {
  const { v, clock, tick } = await makeVault({ 'n.md': 's0' });
  const start = clock.t;
  for (let i = 1; i <= 120; i++) {
    tick(10 * MIN);
    await v.history.snapshot('n.md', 's' + i);
  }
  let list = await v.history.list('n.md');
  assert.equal(list.length, MAX_SNAPSHOTS);
  const all = await texts(v, 'n.md');
  assert.deepEqual(all.slice(0, 5), ['s120', 's119', 's118', 's117', 's116']); // En yeniler duruyor.
  assert.equal(all.at(-1), 's1'); // En eski sürüm de duruyor: seyreltme aradan yapılır.
  assert.equal(list.at(-1).time, start + 10 * MIN);

  // 30 günü geçenler bir sonraki sürüm yazılırken atılır.
  tick(MAX_AGE - 60 * MIN);
  await v.history.snapshot('n.md', 'yeni');
  list = await v.history.list('n.md');
  assert.ok(list.length > 1 && list.length < MAX_SNAPSHOTS);
  assert.ok(list.every((s) => clock.t - s.time <= MAX_AGE));
  tick(2 * DAY);
  await v.history.snapshot('n.md', 'en yeni');
  assert.deepEqual(await texts(v, 'n.md'), ['en yeni', 'yeni']);
});

test('geçmiş hataları kaydetmeyi, taşımayı ve silmeyi bozmaz', async () => {
  const { v, tick } = await makeVault({ 'a.md': 'bir', 'b.md': 'x' });
  const errors = [];
  v.history.log = (err) => errors.push(err);
  // .defter/history bir dosyaysa hiçbir sürüm yazılamaz.
  await fs.mkdir(path.join(v.root, '.defter'));
  await fs.writeFile(path.join(v.root, '.defter', 'history'), 'klasör değil');

  await v.write('a.md', 'iki');
  assert.equal(await fs.readFile(path.join(v.root, 'a.md'), 'utf8'), 'iki');
  assert.equal(v.index.search('iki').length, 1);
  assert.equal(errors.length, 1);
  await v.rename('a.md', 'c.md');
  assert.equal(await fs.readFile(path.join(v.root, 'c.md'), 'utf8'), 'iki');
  await v.history.snapshotTree('c.md');
  await v.history.snapshot('c.md', 'metin');
  assert.deepEqual(await v.history.list('c.md'), []);
  assert.deepEqual(await v.history.deleted(), []);

  // Saat ya da dosya sistemi beklenmedik biçimde patlasa da yazma sürer.
  v.history.now = () => {
    throw new Error('saat bozuk');
  };
  tick(10 * MIN);
  await v.write('b.md', 'y');
  assert.equal(await fs.readFile(path.join(v.root, 'b.md'), 'utf8'), 'y');
  assert.ok(errors.some((e) => /saat bozuk/.test(e.message)));
});
