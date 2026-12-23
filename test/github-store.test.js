import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { registerGitHubIpc, stateStore, tokenStore } from '../electron/github.js';
import { GitSync } from '../electron/gitsync.js';
import { Vault } from '../electron/vault.js';
import { FakeGitHub } from './helpers/fake-github.js';

const TOKEN = 'github_pat_' + 'A'.repeat(30);
const temp = async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-ghs-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
};
/** safeStorage taklidi: "şifreleme" baytları ters çevirir. */
const safe = (over = {}) => ({
  getSelectedStorageBackend: () => 'gnome_libsecret',
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (s) => Buffer.from(s).map((b) => b ^ 255),
  decryptStringAsync: async (b) => {
    const result = Buffer.from(b).map((x) => x ^ 255).toString();
    if (!result.startsWith('github_pat_')) throw new Error('çözülemedi');
    return { result, shouldReEncrypt: false };
  },
  ...over,
});

test('anahtar dosyası: şifreli yazılır, bozuksa yok sayılır, silinir', async (t) => {
  const file = path.join(await temp(t), 'alt', 'k.key');
  const s = tokenStore(file, safe(), 'win32');
  assert.equal(await s.has(), false);
  await s.set(TOKEN);
  assert.ok(!(await fs.readFile(file)).includes(TOKEN));
  assert.equal(await tokenStore(file, safe(), 'win32').get(), TOKEN);
  await fs.writeFile(file, 'başka bilgisayardan');
  assert.equal(await tokenStore(file, safe(), 'win32').get(), null);
  await s.clear();
  assert.equal(await s.has(), false);
  await assert.rejects(fs.access(file));
});

test('şifreleme yoksa anahtar açık metin olarak saklanmaz', async (t) => {
  const dir = await temp(t);
  for (const [storage, platform] of [[safe({ isAsyncEncryptionAvailable: async () => false }), 'win32'], [safe({ getSelectedStorageBackend: () => 'basic_text' }), 'linux']]) {
    const s = tokenStore(path.join(dir, 'k.key'), storage, platform);
    assert.equal(await s.available(), false);
    await assert.rejects(s.set(TOKEN), /şifreli saklama/);
  }
  assert.deepEqual(await fs.readdir(dir), []);
});

test('durum dosyası: yazılır, bozuksa boş sayılır (birleştirme güvenlidir)', async (t) => {
  const dir = await temp(t);
  const s = stateStore(path.join(dir, 'github'), 'a.json');
  assert.equal(await s.load(), null);
  await s.save({ a: 1 });
  assert.deepEqual(await s.load(), { a: 1 });
  await fs.writeFile(path.join(dir, 'github', 'a.json'), '{yarım');
  assert.equal(await s.load(), null);
  await s.clear();
  await s.clear();
});

test('IPC: anahtar hiçbir yanıtta yok; git ile GitHub aynı kasada birbirini kilitler; indeks güncellenir', async (t) => {
  const dir = await temp(t);
  const root = path.join(dir, 'kasa');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'a.md'), 'a\n');
  const vault = await new Vault(root).open({ watch: false });
  const gh = new FakeGitHub();
  gh.addRepo('ayse/notlar', { files: { 'u.md': 'uzak #etiket\n' } });
  gh.addToken(TOKEN, ['ayse/notlar']);
  const handlers = new Map();
  const events = [];
  let gitActive = true;
  const reg = registerGitHubIpc({
    ipcMain: /** @type {any} */ ({ handle: (name, fn) => handlers.set(name, fn) }),
    safeStorage: /** @type {any} */ (safe()), fetch: gh.fetch, getVault: () => vault, dir: path.join(dir, 'github'),
    broadcast: (...a) => events.push(a),
    git: { flush: async () => {}, merged: async (files) => void events.push(['merged', files]), active: async () => gitActive },
  });
  const all = [];
  const call = async (name, ...args) => {
    const r = await handlers.get('github:' + name)({}, ...args);
    all.push(r);
    return r;
  };
  assert.equal(await reg.active(), false);
  assert.equal((await call('connect', { token: TOKEN, repo: 'ayse/notlar' })).outcome, 'other-method');
  gitActive = false;
  assert.equal((await call('connect', { token: TOKEN, repo: 'ayse/notlar' })).outcome, 'connected');
  assert.equal((await call('sync')).outcome, 'synced');
  assert.equal(await reg.active(), true);
  assert.ok((await vault.snapshot()).notes.some((n) => n.path === 'u.md'));
  assert.ok(events.some(([n, files]) => n === 'merged' && files.includes('u.md')));
  await call('status');
  assert.ok(!JSON.stringify([all, events]).includes('github_pat_'));
  for (const f of await fs.readdir(path.join(dir, 'github'))) assert.ok(!(await fs.readFile(path.join(dir, 'github', f))).includes(TOKEN));

  const git = new GitSync(root, { otherMethod: reg.active });
  for (const run of [() => git.init(), () => git.setRemote('https://github.com/a/b.git'), () => git.sync()]) assert.equal((await run()).outcome, 'other-method');
  assert.equal((await git.status()).blocked, true);
  await call('disconnect');
  assert.equal((await git.status()).blocked, false);
});
