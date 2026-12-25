import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GitSync } from '../electron/gitsync.js';
import { MemoryFs } from '../shared/core/fs.js';
import { createSamplePlugin, listPlugins, PLUGIN_DIR } from '../shared/core/plugins.js';
import { encryptNote, passwordKey } from '../shared/crypt.js';
import { commitMessage, conflictCopyName, conflictKindLabel, DEFAULT_GITIGNORE, describeResult, validateRemoteUrl } from '../shared/gitsync.js';
import { setLang } from '../shared/i18n.js';
import { moment } from '../shared/obsidian/moment.js';

afterEach(() => setLang('tr'));
/** Aynı işi iki dilde yapar: [türkçe, ingilizce]. */
const both = (fn) => ['tr', 'en'].map((l) => (setLang(l), fn()));

test('eşitleme iletileri iki dilde; çoğullar doğru', () => {
  setLang('en');
  assert.equal(describeResult({ outcome: 'synced', pulled: 1, pushed: 2, files: ['a', 'b'] }), 'Synced: pulled 1 commit (2 files updated), pushed 2 commits.');
  assert.equal(describeResult({ outcome: 'conflict', conflicts: [1] }), 'Conflict: 1 file changed on both sides. Nothing was merged; waiting for your choice.');
  assert.match(describeResult({ outcome: 'offline', committed: 3 }), /later\. 3 files committed locally\.$/);
  assert.equal(conflictKindLabel('both-modified'), 'changed on both sides');
  assert.equal(validateRemoteUrl('').error, "The URL can't be empty.");
  setLang('tr');
  assert.equal(describeResult({ outcome: 'synced', pulled: 1, files: ['a'] }), 'Eşitlendi: 1 kayıt alındı (1 dosya güncellendi).');
});

test('saklanan metinler ve dosya adları dile bağlı değildir', async () => {
  const at = new Date(2026, 11, 21, 14, 32);
  for (const fn of [
    () => commitMessage(3, at),
    () => conflictCopyName('a/Not.md', at),
    () => DEFAULT_GITIGNORE,
    () => moment(at).format('dddd MMMM Do gggg-ww'),
    () => moment.locale(),
  ]) {
    const [tr, en] = both(fn);
    assert.equal(tr, en);
  }
  const key = await passwordKey('parola123');
  const sealed = async () => (await encryptNote('x', key)).replace(/defter-enc:.*/, '');
  const tr = await sealed();
  setLang('en');
  const en = await sealed();
  assert.equal(tr, en);
  assert.match(en, /Bu not Onedaisy Note ile parola korumalı/);
});

test('son eşitleme sonucu dil değişince yeni dilde okunur; eski kayıt olduğu gibi kalır', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-i18n-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const git = new GitSync(root);
  assert.equal((await git.init()).message, 'Depo başlatıldı ve ilk kayıt yapıldı.');
  await fs.writeFile(path.join(root, 'Not.md'), 'x');
  await git.sync();
  assert.equal((await git.status()).lastResult.message, 'Uzak depo adresi ayarlanmamış. 1 dosya yerelde kaydedildi.');
  setLang('en');
  const { lastResult } = await git.status();
  assert.equal(lastResult.message, 'No remote repository URL is set. 1 file committed locally.');
  assert.deepEqual(Object.keys(lastResult), ['outcome', 'message', 'at']);
  assert.match(execFileSync('git', ['log', '--format=%s'], { cwd: root, encoding: 'utf8' }), /\(1 dosya\)\nOnedaisy Note: ilk kayıt/);
  const file = path.join(root, '.git', 'defter-sync.json');
  await fs.writeFile(file, JSON.stringify({ lastSync: null, lastResult: { outcome: 'synced', message: 'Eşitlendi.', at: 'x' } }));
  assert.equal((await git.status()).lastResult.message, 'Eşitlendi.');
});

test('örnek eklenti geçerli dilde yazılır; kimlikler aynıdır, var olan dosya değişmez', async () => {
  const make = async (l) => {
    setLang(l);
    const vfs = new MemoryFs();
    assert.equal(await createSamplePlugin(vfs), 'ornek');
    const read = () => vfs.readText(`${PLUGIN_DIR}/ornek/main.js`);
    const main = await read();
    assert.ok(main.includes("id: 'tarih-damgasi'") && main.includes("registerCodeBlock('ilerleme'"));
    setLang(l === 'tr' ? 'en' : 'tr');
    await createSamplePlugin(vfs);
    assert.equal(await read(), main);
    return { main, name: (await listPlugins(vfs))[0].name };
  };
  const [tr, en] = [await make('tr'), await make('en')];
  assert.equal(tr.name, 'Örnek eklenti');
  assert.equal(en.name, 'Sample plugin');
  assert.ok(tr.main.includes("name: 'Tarih damgası ekle'") && en.main.includes("name: 'Insert timestamp'"));
  assert.doesNotMatch(en.main, /[çğışÇĞİŞ]/);
});
