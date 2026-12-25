// Gerçek `git` ile: çıplak bir "uzak" depo ve iki kopya (iki makine). Git yoksa testler atlanır.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { GitSync } from '../electron/gitsync.js';
import { schedule } from '../shared/fsrs.js';

const hasGit = spawnSync('git', ['--version']).status === 0;
const opts = { skip: hasGit ? false : 'git kurulu değil' };

// Makinenin git ayarları (ad, e-posta, imzalama, kancalar) testleri etkilemesin.
const tmp = fsSync.mkdtempSync(path.join(os.tmpdir(), 'defter-git-'));
fsSync.writeFileSync(path.join(tmp, 'gitconfig'), '');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL']) delete process.env[key];
test.after(() => fs.rm(tmp, { recursive: true, force: true }));

const NOW = new Date(2026, 11, 21, 14, 32);
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = async (root, rel, text) => {
  await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await fs.writeFile(path.join(root, rel), text);
};
const read = (root, rel) => fs.readFile(path.join(root, rel), 'utf8');
const exists = (root, rel) => fs.access(path.join(root, rel)).then(() => true, () => false);

/** Kasadaki bütün dosyalar ve içerikleri (.git hariç). */
async function tree(root, dir = '') {
  const out = {};
  for (const e of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.name === '.git') continue;
    if (e.isDirectory()) Object.assign(out, await tree(root, rel));
    else out[rel] = await read(root, rel);
  }
  return out;
}

let n = 0;
/** Çıplak uzak depo + A kasası (uygulamadan başlatılmış, bir kez eşitlenmiş) + B kasası (klon). */
async function setup(files = { 'Ana.md': 'bir\niki\nüç\n', 'işler/Proje.md': '# Proje\n' }) {
  const base = path.join(tmp, 'd' + ++n);
  const remote = path.join(base, 'uzak.git');
  const [rootA, rootB] = [path.join(base, 'A kasa'), path.join(base, 'B kasa')];
  await fs.mkdir(rootA, { recursive: true });
  git(base, 'init', '-q', '--bare', remote);
  for (const [rel, text] of Object.entries(files)) await write(rootA, rel, text);
  const a = new GitSync(rootA, { allowLocal: true, now: () => NOW });
  assert.equal((await a.init()).ok, true);
  assert.equal((await a.setRemote(remote)).ok, true);
  const first = await a.sync();
  git(remote, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(base, 'clone', '-q', remote, rootB);
  const b = new GitSync(rootB, { allowLocal: true, now: () => NOW });
  return { base, remote, rootA, rootB, a, b, first };
}

/** Aynı dosyayı iki tarafta farklı değiştirir; B gönderir, A'nın eşitlemesi çakışır. */
async function conflicting() {
  const s = await setup();
  await write(s.rootB, 'Ana.md', 'bir\nUZAK\nüç\n');
  assert.equal((await s.b.sync()).outcome, 'synced');
  await write(s.rootA, 'Ana.md', 'bir\nBENİM\nüç\n');
  await write(s.rootA, 'Yeni.md', 'yalnız bende\n');
  return s;
}

test('git yoksa: durum bunu bildirir, işlemler no-git döner', async () => {
  const root = await fs.mkdtemp(path.join(tmp, 'yok-'));
  const g = new GitSync(root, { gitPath: path.join(tmp, 'boyle-bir-git-yok') });
  assert.deepEqual([(await g.status()).git, (await g.status()).repo], [false, false]);
  for (const res of [await g.init(), await g.sync(), await g.setRemote('https://example.com/a.git'), await g.abort()]) {
    assert.equal(res.outcome, 'no-git');
    assert.match(res.message, /git-scm\.com/);
  }
  assert.equal(await exists(root, '.git'), false);
});

test('başlatma: depo, .gitignore, ilk kayıt, yerel kimlik', opts, async () => {
  const root = await fs.mkdtemp(path.join(tmp, 'init-'));
  await write(root, 'Ana.md', 'merhaba\n');
  await write(root, '.defter/history/Ana/1.md', 'eski sürüm\n');
  await write(root, '.defter/bookmarks.json', '[]');
  await write(root, '.defter/plugins/x/main.js', '//\n');
  await write(root, '.trash/silinen.md', 'x\n');
  const g = new GitSync(root, { now: () => NOW });
  let st = await g.status();
  assert.deepEqual([st.git, st.repo], [true, false]);
  assert.equal((await g.sync()).outcome, 'no-repo');

  const res = await g.init();
  assert.equal(res.ok, true, res.detail);
  st = await g.status();
  assert.deepEqual([st.repo, st.branch, st.changed, st.remote, st.merging], [true, 'main', 0, null, false]);
  assert.match(await read(root, '.gitignore'), /^\.defter\/history\/$/m);
  assert.deepEqual(git(root, 'ls-files').split('\n').sort(), ['.defter/bookmarks.json', '.defter/plugins/x/main.js', '.gitignore', 'Ana.md']);
  assert.equal(git(root, 'log', '-1', '--format=%an <%ae> %s'), 'Onedaisy Note <defter@localhost> Onedaisy Note: ilk kayıt');
  assert.equal(git(root, 'config', '--local', 'user.name'), 'Onedaisy Note');
  // İkinci kez başlatmak hiçbir şeyi değiştirmez; uzak depo yokken eşitleme yalnız yerelde kaydeder.
  const head = git(root, 'rev-parse', 'HEAD');
  assert.equal((await g.init()).ok, true);
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
  await write(root, 'Ana.md', 'değişti\n');
  await write(root, 'İki.md', 'yeni\n');
  assert.equal((await g.status()).changed, 2);
  const sync = await g.sync();
  assert.deepEqual([sync.outcome, sync.committed, sync.ok], ['no-remote', 2, false]);
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Onedaisy Note: 2026-12-21 14:32 (2 dosya)');
});

test('var olan .gitignore ve kullanıcının kimliği korunur', opts, async () => {
  const root = await fs.mkdtemp(path.join(tmp, 'init2-'));
  await write(root, '.gitignore', 'gizli/\n');
  await write(root, 'gizli/a.md', 'x');
  await write(root, 'Ana.md', 'x');
  process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig-kimlik');
  try {
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Ayşe\n\temail = ayse@example.com\n');
    assert.equal((await new GitSync(root).init()).ok, true);
  } finally {
    process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
  }
  assert.equal(await read(root, '.gitignore'), 'gizli/\n');
  assert.equal(git(root, 'log', '-1', '--format=%an <%ae>'), 'Ayşe <ayse@example.com>');
  assert.equal(spawnSync('git', ['config', '--local', 'user.name'], { cwd: root }).status, 1);
  assert.deepEqual(git(root, 'ls-files').split('\n').sort(), ['.gitignore', 'Ana.md']);
});

test('üst klasördeki depo kasanın deposu sayılmaz', opts, async () => {
  const outer = await fs.mkdtemp(path.join(tmp, 'ust-'));
  git(outer, 'init', '-q');
  await write(outer, 'kasa/Ana.md', 'x');
  const g = new GitSync(path.join(outer, 'kasa'));
  assert.equal((await g.status()).repo, false);
  assert.equal((await g.sync()).outcome, 'no-repo');
  assert.equal(git(outer, 'status', '--porcelain'), '?? kasa/'); // Üst depoya hiçbir şey eklenmedi.
});

test('uzak adres: doğrulama, ayarlama, değiştirme, kaldırma', opts, async () => {
  const root = await fs.mkdtemp(path.join(tmp, 'remote-'));
  const g = new GitSync(root);
  assert.equal((await g.setRemote('https://example.com/a.git')).outcome, 'no-repo');
  await g.init();
  for (const bad of ['-oProxyCommand=x', 'ext::sh -c x', '/yerel/yol', 'https://a:b@example.com/x.git', 'http://example.com/x.git']) {
    const res = await g.setRemote(bad);
    assert.deepEqual([res.outcome, res.ok], ['invalid', false], bad);
  }
  assert.equal(spawnSync('git', ['remote'], { cwd: root, encoding: 'utf8' }).stdout, '');
  assert.equal((await g.setRemote('https://example.com/a.git')).ok, true);
  assert.equal((await g.status()).remote, 'https://example.com/a.git');
  assert.equal((await g.setRemote(' git@example.com:ali/notlar.git ')).ok, true);
  assert.equal(git(root, 'remote', 'get-url', 'origin'), 'git@example.com:ali/notlar.git');
  assert.equal((await g.setRemote('')).ok, true);
  assert.equal((await g.status()).remote, null);
});

test('ilk eşitleme gönderir, ikinci kopya çeker', opts, async () => {
  const { remote, rootA, rootB, a, b, first } = await setup();
  assert.deepEqual([first.outcome, first.pushed, first.pulled, first.ok], ['synced', 1, 0, true]);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/main'), git(rootA, 'rev-parse', 'HEAD'));
  assert.equal(git(rootA, 'rev-parse', '--abbrev-ref', '@{u}'), 'origin/main');
  let st = await a.status();
  assert.deepEqual([st.ahead, st.behind, st.changed, st.upstream], [0, 0, 0, 'origin/main']);
  assert.ok(st.lastSync);
  assert.equal((await a.sync()).outcome, 'up-to-date');

  await write(rootA, 'Ana.md', 'bir\niki\nüç\ndört\n');
  await write(rootA, 'Yeni not.md', 'yeni\n');
  await fs.rm(path.join(rootA, 'işler/Proje.md'));
  const push = await a.sync();
  assert.deepEqual([push.outcome, push.committed, push.pushed, push.pulled], ['synced', 3, 1, 0]);
  assert.match(push.message, /1 kayıt gönderildi/);

  st = await b.status();
  assert.deepEqual([st.repo, st.branch, st.changed], [true, 'main', 0]);
  const pull = await b.sync();
  assert.deepEqual([pull.outcome, pull.pulled, pull.pushed, pull.committed], ['synced', 1, 0, 0]);
  assert.deepEqual(pull.files.sort(), ['Ana.md', 'Yeni not.md', 'işler/Proje.md'].sort());
  assert.deepEqual(await tree(rootB), await tree(rootA));
  assert.equal(await exists(rootB, 'işler/Proje.md'), false);
  assert.equal((await b.sync()).outcome, 'up-to-date');
});

test('iki taraf farklı dosyaları değiştirince kendiliğinden birleşir', opts, async () => {
  const { rootA, rootB, a, b } = await setup();
  await write(rootA, 'Ana.md', 'bir (A)\niki\nüç\n');
  await write(rootB, 'işler/Proje.md', '# Proje\nB ekledi\n');
  await write(rootB, 'B notu.md', 'b\n');
  assert.equal((await b.sync()).outcome, 'synced');
  const res = await a.sync();
  assert.deepEqual([res.outcome, res.committed, res.pulled, res.pushed], ['synced', 1, 1, 2], res.detail);
  assert.deepEqual(res.files.sort(), ['B notu.md', 'işler/Proje.md']);
  assert.equal((await b.sync()).outcome, 'synced');
  assert.deepEqual(await tree(rootB), await tree(rootA));
  assert.equal(await read(rootA, 'Ana.md'), 'bir (A)\niki\nüç\n');
  assert.equal(await read(rootA, 'işler/Proje.md'), '# Proje\nB ekledi\n');
  // Aynı dosyanın farklı satırları da çakışmadan birleşir.
  await write(rootA, 'Ana.md', 'bir (A2)\niki\nüç\n');
  await write(rootB, 'Ana.md', 'bir (A)\niki\nüç (B)\n');
  await a.sync();
  assert.equal((await b.sync()).outcome, 'synced');
  assert.equal(await read(rootB, 'Ana.md'), 'bir (A2)\niki\nüç (B)\n');
});

test('çakışma: hiçbir şey birleştirilmez, kasa ve HEAD eşitleme öncesindeki gibi kalır', opts, async () => {
  const { remote, rootA, a } = await conflicting();
  const before = await tree(rootA);
  const remoteHead = git(remote, 'rev-parse', 'refs/heads/main');
  const res = await a.sync();
  assert.deepEqual([res.outcome, res.ok, res.committed], ['conflict', false, 2]);
  assert.deepEqual(res.conflicts, [{ path: 'Ana.md', kind: 'both-modified' }]);
  // Yerel değişiklikler kaydedildi (HEAD = yerel kayıt), birleştirme geri alındı.
  assert.equal(git(rootA, 'log', '-1', '--format=%s'), 'Onedaisy Note: 2026-12-21 14:32 (2 dosya)');
  const head = git(rootA, 'rev-parse', 'HEAD');
  assert.deepEqual(await tree(rootA), before);
  assert.equal(git(rootA, 'status', '--porcelain'), '');
  const st = await a.status();
  assert.deepEqual([st.merging, st.conflicts.length, st.changed, st.ahead, st.behind], [false, 0, 0, 1, 1]);
  assert.equal(st.lastResult.outcome, 'conflict');
  assert.equal(git(remote, 'rev-parse', 'refs/heads/main'), remoteHead); // Hiçbir şey gönderilmedi.

  // Vazgeç: durum değişmez. Yeniden eşitlemek aynı çakışmayı yine geri alarak bildirir.
  assert.equal((await a.abort()).outcome, 'aborted');
  assert.equal((await a.sync()).outcome, 'conflict');
  assert.equal(git(rootA, 'rev-parse', 'HEAD'), head);
  assert.deepEqual(await tree(rootA), before);
  assert.equal(await exists(rootA, '.git/MERGE_HEAD'), false);
});

test('yarım kalmış birleştirme: Vazgeç (merge --abort) çalışma ağacını ve HEAD\'i aynen geri getirir', opts, async () => {
  const { rootA, a } = await conflicting();
  // Uygulamanın dışında başlatılıp yarım bırakılmış bir birleştirme.
  git(rootA, 'add', '-A');
  git(rootA, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'yerel');
  git(rootA, 'fetch', '-q', 'origin');
  const before = await tree(rootA);
  const head = git(rootA, 'rev-parse', 'HEAD');
  assert.equal(spawnSync('git', ['merge', '--no-edit', 'origin/main'], { cwd: rootA }).status, 1);
  assert.match(await read(rootA, 'Ana.md'), /^<<<<<<< /m);

  let st = await a.status();
  assert.deepEqual([st.merging, st.conflicts], [true, [{ path: 'Ana.md', kind: 'both-modified' }]]);
  const res = await a.sync();
  assert.deepEqual([res.outcome, res.merging, res.conflicts.length], ['conflict', true, 1]);
  assert.equal(await exists(rootA, '.git/MERGE_HEAD'), true); // Başkasının başlattığı birleştirme kendiliğinden bozulmaz.

  const back = await a.abort();
  assert.deepEqual([back.outcome, back.ok], ['aborted', true]);
  assert.equal(git(rootA, 'rev-parse', 'HEAD'), head);
  assert.deepEqual(await tree(rootA), before);
  assert.equal(git(rootA, 'status', '--porcelain'), '');
  st = await a.status();
  assert.deepEqual([st.merging, st.conflicts.length], [false, 0]);
});

test('yarım kalmış birleştirme seçimle yerinde tamamlanır', opts, async () => {
  const { rootA, rootB, a, b } = await conflicting();
  await a.sync(); // yerel kayıt + getirme; çakışma bildirildi
  assert.equal(spawnSync('git', ['merge', '--no-edit', 'origin/main'], { cwd: rootA }).status, 1);
  const res = await a.resolve({ 'Ana.md': 'theirs' });
  assert.deepEqual([res.outcome, res.ok], ['synced', true], res.detail);
  assert.equal(await read(rootA, 'Ana.md'), 'bir\nUZAK\nüç\n');
  assert.equal((await a.status()).merging, false);
  await b.sync();
  assert.deepEqual(await tree(rootB), await tree(rootA));
});

test('çakışma çözümü: Benimkini tut', opts, async () => {
  const { remote, rootA, rootB, a, b } = await conflicting();
  assert.equal((await a.sync()).outcome, 'conflict');
  const res = await a.resolve({ 'Ana.md': 'mine' });
  assert.deepEqual([res.outcome, res.pulled, res.pushed], ['synced', 1, 2], res.detail);
  assert.equal(await read(rootA, 'Ana.md'), 'bir\nBENİM\nüç\n');
  assert.equal(git(rootA, 'rev-list', '--count', '--merges', 'HEAD'), '1');
  assert.equal(git(remote, 'rev-parse', 'refs/heads/main'), git(rootA, 'rev-parse', 'HEAD'));
  assert.equal(git(rootA, 'status', '--porcelain'), '');
  assert.equal((await b.sync()).outcome, 'synced');
  assert.deepEqual(await tree(rootB), await tree(rootA));
  // Uzaktaki sürüm kaybolmadı: geçmişte duruyor.
  assert.match(git(rootA, 'log', '--all', '--full-history', '-p', '--format=', '--', 'Ana.md'), /\+UZAK/);
});

test('çakışma çözümü: Uzaktakini al', opts, async () => {
  const { rootA, rootB, a, b } = await conflicting();
  await a.sync();
  const res = await a.resolve({ 'Ana.md': 'theirs' });
  assert.equal(res.outcome, 'synced', res.detail);
  assert.deepEqual(res.files, ['Ana.md']);
  assert.equal(await read(rootA, 'Ana.md'), 'bir\nUZAK\nüç\n');
  assert.equal(await read(rootA, 'Yeni.md'), 'yalnız bende\n');
  await b.sync();
  assert.deepEqual(await tree(rootB), await tree(rootA));
  assert.match(git(rootA, 'log', '--all', '--full-history', '-p', '--format=', '--', 'Ana.md'), /\+BENİM/);
});

test('çakışma çözümü: İkisini de tut', opts, async () => {
  const { rootA, rootB, a, b } = await conflicting();
  await a.sync();
  // Aynı adda bir kopya zaten varsa üzerine yazılmaz, sıradaki ad kullanılır.
  await write(rootA, 'Ana (çakışma 2026-12-21).md', 'eski kopya\n');
  const res = await a.resolve({ 'Ana.md': 'both' });
  assert.equal(res.outcome, 'synced', res.detail);
  assert.equal(await read(rootA, 'Ana.md'), 'bir\nBENİM\nüç\n');
  assert.equal(await read(rootA, 'Ana (çakışma 2026-12-21).md'), 'eski kopya\n');
  assert.equal(await read(rootA, 'Ana (çakışma 2026-12-21 2).md'), 'bir\nUZAK\nüç\n');
  assert.equal(git(rootA, 'status', '--porcelain'), '');
  await b.sync();
  assert.deepEqual(await tree(rootB), await tree(rootA));
  assert.equal(await exists(rootB, 'Ana (çakışma 2026-12-21 2).md'), true);
});

test('çakışma çözümü: eksik ya da geçersiz seçimle hiçbir şey değişmez', opts, async () => {
  const s = await setup({ 'Ana.md': 'a\n', 'İki.md': 'b\n' });
  await write(s.rootB, 'Ana.md', 'uzak a\n');
  await write(s.rootB, 'İki.md', 'uzak b\n');
  await s.b.sync();
  await write(s.rootA, 'Ana.md', 'benim a\n');
  await write(s.rootA, 'İki.md', 'benim b\n');
  const first = await s.a.sync();
  assert.deepEqual(first.conflicts.map((c) => c.path).sort(), ['Ana.md', 'İki.md']);
  const before = await tree(s.rootA);
  const head = git(s.rootA, 'rev-parse', 'HEAD');
  for (const choices of [{ 'Ana.md': 'mine' }, { 'Ana.md': 'mine', 'İki.md': 'sil' }, null, {}]) {
    const res = await s.a.resolve(choices);
    assert.equal(res.outcome, 'conflict');
    assert.equal(res.conflicts.length, 2);
    assert.equal(git(s.rootA, 'rev-parse', 'HEAD'), head);
    assert.deepEqual(await tree(s.rootA), before);
    assert.equal(await exists(s.rootA, '.git/MERGE_HEAD'), false);
  }
  const res = await s.a.resolve({ 'Ana.md': 'mine', 'İki.md': 'both' });
  assert.equal(res.outcome, 'synced', res.detail);
  assert.deepEqual(await tree(s.rootA), { ...before, 'İki (çakışma 2026-12-21).md': 'uzak b\n' });
});

test('silme / değiştirme çakışmaları', opts, async () => {
  for (const [choice, expected] of [['mine', null], ['theirs', 'uzak\n'], ['both', 'uzak\n']]) {
    // Bende silindi, uzakta değişti.
    const s = await setup({ 'Ana.md': 'a\n', 'Not.md': 'ilk\n' });
    await write(s.rootB, 'Not.md', 'uzak\n');
    await s.b.sync();
    await fs.rm(path.join(s.rootA, 'Not.md'));
    const first = await s.a.sync();
    assert.deepEqual(first.conflicts, [{ path: 'Not.md', kind: 'deleted-by-us' }]);
    assert.equal(await exists(s.rootA, 'Not.md'), false);
    const res = await s.a.resolve({ 'Not.md': choice });
    assert.equal(res.outcome, 'synced', `${choice}: ${res.detail}`);
    assert.equal(await exists(s.rootA, 'Not.md') ? await read(s.rootA, 'Not.md') : null, expected, choice);
    assert.equal(git(s.rootA, 'status', '--porcelain'), '');
  }
  for (const [choice, expected] of [['mine', 'benim\n'], ['theirs', null], ['both', 'benim\n']]) {
    // Uzakta silindi, bende değişti.
    const s = await setup({ 'Ana.md': 'a\n', 'Not.md': 'ilk\n' });
    await fs.rm(path.join(s.rootB, 'Not.md'));
    await s.b.sync();
    await write(s.rootA, 'Not.md', 'benim\n');
    const first = await s.a.sync();
    assert.deepEqual(first.conflicts, [{ path: 'Not.md', kind: 'deleted-by-them' }]);
    const res = await s.a.resolve({ 'Not.md': choice });
    assert.equal(res.outcome, 'synced', `${choice}: ${res.detail}`);
    assert.equal(await exists(s.rootA, 'Not.md') ? await read(s.rootA, 'Not.md') : null, expected, choice);
    assert.equal(git(s.rootA, 'status', '--porcelain'), '');
    await s.b.sync();
    assert.deepEqual(await tree(s.rootB), await tree(s.rootA));
  }
});

test('ortak geçmişi olmayan dolu bir uzak depoyla ilk eşitleme', opts, async () => {
  const base = await fs.mkdtemp(path.join(tmp, 'ayri-'));
  const remote = path.join(base, 'uzak.git');
  git(base, 'init', '-q', '--bare', remote);
  git(remote, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  const seed = path.join(base, 'tohum');
  git(base, 'clone', '-q', remote, seed);
  await write(seed, 'README.md', 'uzaktan\n');
  await write(seed, 'Ana.md', 'uzak ana\n');
  git(seed, 'add', '-A');
  git(seed, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'ilk');
  git(seed, 'push', '-q', 'origin', 'HEAD:refs/heads/main');

  const root = path.join(base, 'kasa');
  await write(root, 'Ana.md', 'yerel ana\n');
  await write(root, 'Benim.md', 'b\n');
  const g = new GitSync(root, { allowLocal: true, now: () => NOW });
  await g.init();
  await g.setRemote(remote);
  const first = await g.sync();
  assert.deepEqual([first.outcome, first.conflicts], ['conflict', [{ path: 'Ana.md', kind: 'both-added' }]]);
  assert.equal(await exists(root, 'README.md'), false);
  const res = await g.resolve({ 'Ana.md': 'both' });
  assert.equal(res.outcome, 'synced', res.detail);
  assert.deepEqual(await tree(root), {
    '.gitignore': await read(root, '.gitignore'),
    'Ana.md': 'yerel ana\n',
    'Ana (çakışma 2026-12-21).md': 'uzak ana\n',
    'Benim.md': 'b\n',
    'README.md': 'uzaktan\n',
  });
  assert.equal(git(remote, 'rev-parse', 'refs/heads/main'), git(root, 'rev-parse', 'HEAD'));
});

test('ulaşılamayan uzak depo: yerelde kaydedilir, hata sınıflandırılır', opts, async () => {
  const { base, rootA, a } = await setup();
  await fs.rename(path.join(base, 'uzak.git'), path.join(base, 'tasindi.git'));
  await write(rootA, 'Ana.md', 'çevrimdışı düzenleme\n');
  const res = await a.sync();
  assert.deepEqual([res.outcome, res.ok, res.committed], ['not-found', false, 1]);
  assert.ok(res.detail.length > 0);
  assert.equal(git(rootA, 'status', '--porcelain'), '');
  await fs.rename(path.join(base, 'tasindi.git'), path.join(base, 'uzak.git'));
  const again = await a.sync();
  assert.deepEqual([again.outcome, again.pushed], ['synced', 1]);
});

test('aynı anda iki eşitleme çalışmaz; kaydetme kancası birleştirmeden önce çağrılır', opts, async () => {
  const { rootA, rootB, a, b } = await setup();
  const [one, two] = await Promise.all([a.sync(), a.sync()]);
  assert.deepEqual([one.outcome, two.outcome].sort(), ['busy', 'up-to-date']);
  assert.equal(a.busy, false);

  await write(rootB, 'işler/Proje.md', '# Proje\nuzaktan\n');
  await b.sync();
  const calls = [];
  let late = 0;
  const states = [];
  const hooked = new GitSync(rootA, {
    allowLocal: true,
    now: () => NOW,
    onState: (busy) => states.push(busy),
    // Birleştirmeden hemen önce gelen son kayıt (pencere kaydetti): o da kaydedilip birleştirilir.
    flush: async (block) => {
      calls.push(block);
      if (block && !late++) await write(rootA, 'Ana.md', 'son anda yazıldı\n');
    },
    merged: async (files) => void calls.push(files),
  });
  const res = await hooked.sync();
  assert.deepEqual(calls, [false, true, ['işler/Proje.md']]);
  assert.deepEqual(states, [true, false]);
  assert.deepEqual([res.outcome, res.committed, res.pulled], ['synced', 1, 1], res.detail);
  assert.equal(await read(rootA, 'Ana.md'), 'son anda yazıldı\n');
  assert.equal(await read(rootA, 'işler/Proje.md'), '# Proje\nuzaktan\n');
  assert.equal(git(rootA, 'status', '--porcelain'), '');
  // Çakışmada da düzenleme yeniden açılır (değişen dosya yok).
  await b.sync();
  await write(rootB, 'Ana.md', 'uzak\n');
  assert.equal((await b.sync()).outcome, 'synced');
  await write(rootA, 'Ana.md', 'yerel\n');
  calls.length = 0;
  const conflict = await hooked.sync();
  assert.equal(conflict.outcome, 'conflict');
  assert.deepEqual(calls, [false, true, []]);
  assert.equal((await hooked.resolve({ 'Ana.md': 'theirs' })).outcome, 'synced');
  assert.deepEqual(calls.slice(3), [false, true, ['Ana.md']]);
  // Çekilecek bir şey yokken düzenleme durdurulmaz.
  calls.length = 0;
  await hooked.sync();
  assert.deepEqual(calls, [false]);
});

test('kaynakta yıkıcı git komutu yok', async () => {
  const src = await fs.readFile(new URL('../electron/gitsync.js', import.meta.url), 'utf8');
  const code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const bad of ["'reset'", "'clean'", "'--force'", "'--hard'", "'-f', '--', '.'", "'stash'", 'shell: true', 'exec(']) {
    assert.ok(!code.includes(bad), bad);
  }
});

test('kart tekrarı kayıtları iki tarafta değişince sorulmadan birleşir', opts, async () => {
  const T0 = NOW.getTime();
  const entry = (at) => ({ ...schedule(null, 3, at), b: '', q: '' });
  const text = (cards, n) => JSON.stringify({ version: 1, settings: { newPerDay: 20, retention: 0.9 }, days: { '2026-12-21': { n, again: 0 } }, cards }, null, 2) + '\n';
  const file = '.defter/cards.json';
  const old = { qaaaa: entry(T0 - 5000), qbbbb: entry(T0 - 5000) };
  const s = await setup({ 'Ana.md': 'bir\niki\nüç\n', [file]: text(old, 2) });
  // Aynı kart iki tarafta, yeni kartlar aynı yerde, gün sayacı aynı satırda değişir.
  await write(s.rootB, file, text({ ...old, qaaaa: entry(T0 + 9000), qtttt: entry(T0) }, 4));
  assert.equal((await s.b.sync()).outcome, 'synced');
  await write(s.rootA, file, text({ ...old, qaaaa: entry(T0 + 1000), qmmmm: entry(T0) }, 5));
  const res = await s.a.sync();
  assert.equal(res.outcome, 'synced', res.detail);
  assert.ok(res.files.includes(file));
  const merged = JSON.parse(await read(s.rootA, file));
  assert.deepEqual(Object.keys(merged.cards), ['qaaaa', 'qbbbb', 'qmmmm', 'qtttt']);
  assert.equal(merged.cards.qaaaa.last, new Date(T0 + 9000).toISOString());
  assert.equal(merged.days['2026-12-21'].n, 7);
  assert.equal((await s.a.status()).merging, false);
  assert.equal((await s.b.sync()).outcome, 'synced');
  assert.equal(await read(s.rootB, file), await read(s.rootA, file));

  // Bir not da çakışıyorsa yalnız o sorulur; seçimden sonra kartlar yine birleşir.
  await write(s.rootB, file, text({ ...merged.cards, qbbbb: entry(T0 + 20000) }, 8));
  await write(s.rootB, 'Ana.md', 'bir\nUZAK\nüç\n');
  await s.b.sync();
  await write(s.rootA, file, text({ ...merged.cards, qbbbb: entry(T0 + 10000) }, 8));
  await write(s.rootA, 'Ana.md', 'bir\nBENİM\nüç\n');
  const c = await s.a.sync();
  assert.deepEqual([c.outcome, c.conflicts.map((x) => x.path)], ['conflict', ['Ana.md']]);
  assert.equal(JSON.parse(await read(s.rootA, file)).cards.qbbbb.last, new Date(T0 + 10000).toISOString(), 'geri alınınca kendi hâli kalır');
  assert.equal((await s.a.resolve({ 'Ana.md': 'mine' })).outcome, 'synced');
  const last = JSON.parse(await read(s.rootA, file));
  assert.deepEqual([last.cards.qbbbb.last, last.days['2026-12-21'].n], [new Date(T0 + 20000).toISOString(), 9]);
  assert.equal(await read(s.rootA, 'Ana.md'), 'bir\nBENİM\nüç\n');
});
