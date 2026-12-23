import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { nodeFs } from '../electron/node-fs.js';
import { MemoryFs } from '../shared/core/fs.js';
import { History } from '../shared/core/history.js';
import { fetchTransport, GitHubClient, parseRepo, SyncError, tokenProblem } from '../shared/github/client.js';
import { blobSha, emptyState, mergeContent, SyncEngine } from '../shared/github/engine.js';
import { matchLines, merge3 } from '../shared/github/merge.js';
import { describeSync, TRANSIENT } from '../shared/github/messages.js';
import { isExcluded, parseGitignore, pathProblem, skipReason } from '../shared/github/paths.js';
import { GitHubSync } from '../shared/github/service.js';
import { FakeGitHub } from './helpers/fake-github.js';

const REPO = 'ayse/notlar';
const TOKEN = 'github_pat_' + 'A'.repeat(30);
const DAY = new Date();
const two = (n) => String(n).padStart(2, '0');
const COPY = `(çakışma ${DAY.getFullYear()}-${two(DAY.getMonth() + 1)}-${two(DAY.getDate())})`;

/** Kasadaki dosyalar (eşitlemenin kendi klasörü ve çöp hariç). */
const vaultFiles = (vfs, { all = false } = {}) =>
  Object.fromEntries([...vfs.files].filter(([p]) => all || (!p.startsWith('.defter/sync/') && !p.startsWith('.trash/') && !p.startsWith('.defter/history/'))).map(([p, f]) => [p, Buffer.from(f.bytes).toString('utf8')]).sort(([a], [b]) => (a < b ? -1 : 1)));
const remoteFiles = (gh, name = REPO) => Object.fromEntries(Object.entries(gh.files(name)).map(([p, b]) => [p, b?.toString('utf8') ?? null]).sort(([a], [b]) => (a < b ? -1 : 1)));
const dump = (vfs) => vaultFiles(vfs, { all: true });

/** Bir cihaz: kendi kasası, kendi durumu. */
class Device {
  constructor(gh, files = {}, opts = {}) {
    this.gh = gh;
    this.fs = opts.fs ?? new MemoryFs(files);
    this.saved = null;
    this.calls = [];
    this.opts = opts;
    this.transport = fetchTransport({ fetch: (...a) => (opts.fetch ?? gh.fetch)(...a), getToken: async () => TOKEN });
  }
  engine(over = {}) {
    const [owner, repo] = REPO.split('/');
    return new SyncEngine({
      fs: this.fs,
      client: new GitHubClient({ transport: this.transport, owner, repo }),
      branch: 'main',
      load: async () => this.saved && JSON.parse(this.saved),
      save: async (s) => void (this.saved = JSON.stringify(s)),
      flush: async (block) => void this.calls.push(['flush', block]),
      merged: async (files) => void this.calls.push(['merged', files]),
      sleep: async () => {},
      ...this.opts.engine,
      ...over,
    });
  }
  sync(opts) {
    return this.engine().sync(opts);
  }
  async write(p, text) {
    await this.fs.mkdir(p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
    await this.fs.writeText(p, text);
  }
}
const setup = (remote = null) => {
  const gh = new FakeGitHub();
  gh.addRepo(REPO, { files: remote });
  gh.addToken(TOKEN, [REPO]);
  return gh;
};
/** İki cihaz aynı içerikte başlar. */
async function pair(files) {
  const gh = setup(files);
  const [a, b] = [new Device(gh), new Device(gh)];
  await a.sync();
  await b.sync();
  assert.deepEqual(vaultFiles(a.fs), files);
  return { gh, a, b };
}
const kindOf = (kind) => (err) => err instanceof SyncError && err.kind === kind;

// ---------- Saf parçalar ----------

test('blob özeti git ile aynı', async () => {
  assert.equal(await blobSha(new Uint8Array()), 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
  assert.equal(await blobSha(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
});

test('satır birleştirme: ayrı yerler birleşir, aynı yer çakışır', () => {
  const base = 'a\nb\nc\nd\ne\n';
  assert.equal(merge3(base, 'A\nb\nc\nd\ne\n', 'a\nb\nc\nd\nE\n'), 'A\nb\nc\nd\nE\n');
  assert.equal(merge3(base, 'a\nb\nc\nd\ne\nf\n', '0\na\nb\nc\nd\ne\n'), '0\na\nb\nc\nd\ne\nf\n');
  assert.equal(merge3(base, 'a\nc\nd\ne\n', 'a\nb\nc\nd\nE\n'), 'a\nc\nd\nE\n');
  assert.equal(merge3(base, 'a\nX\nc\nd\ne\n', 'a\nY\nc\nd\ne\n'), null);
  assert.equal(merge3(base, base + 'x\n', base + 'y\n'), null);
  assert.equal(merge3(base, 'a\nX\nc\nd\nE\n', 'a\nX\nc\nd\ne\n'), 'a\nX\nc\nd\nE\n', 'iki tarafta aynı değişiklik');
  assert.equal(merge3(base, 'a\nc\nd\ne\n', 'a\nB\nc\nd\ne\n'), null, 'silinen satır düzenlenmiş');
  assert.equal(merge3('a\r\nb\r\nc\r\n', 'A\r\nb\r\nc\r\n', 'a\r\nb\r\nC\r\n'), 'A\r\nb\r\nC\r\n');
  assert.equal(merge3('a\nb\nc', 'A\nb\nc', 'a\nb\nc\nd'), 'A\nb\nc\nd');
});

test('satır eşleme her büyüklükte geçerli ve artan', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (const size of [5, 60, 3000]) {
    const a = Array.from({ length: size }, () => 'satır ' + rnd(size));
    const b = a.flatMap((l) => (rnd(10) === 0 ? [] : rnd(10) === 0 ? [l, 'yeni ' + rnd(size)] : [l]));
    const map = matchLines(a, b);
    let last = -1;
    let hits = 0;
    map.forEach((j, i) => {
      if (j < 0) return;
      assert.ok(j > last);
      assert.equal(a[i], b[j]);
      last = j;
      hits++;
    });
    assert.ok(hits > size * 0.5, `${size}: ${hits}`);
  }
});

test('şifreli, ikili ve bozulacak JSON dosyaları satır satır birleştirilmez', () => {
  const e = (s) => new TextEncoder().encode(s);
  const sealed = (x) => e(`---\ndefter-sifreli: 1\n---\n\nüst\n\n\`\`\`\ndefter-enc:v1:pbkdf2-sha256:600000:${x}:b:c\n\`\`\`\nalt\n`);
  assert.equal(mergeContent('n.md', sealed('a'), sealed('a'), sealed('b')), null);
  const plain = 'bir\niki\nüç\ndört\n';
  assert.equal(mergeContent('n.md', e(plain), sealed('a'), e(plain + 'x\n')), null);
  assert.equal(mergeContent('n.bin', e('a\nb\nc\n'), e('A\nb\nc\n'), new Uint8Array([97, 10, 98, 0, 255])), null);
  assert.equal(mergeContent('a.canvas', e('{\n"a": 1\n\n,"b": 2\n}\n'), e('{\n"a": 1,\n\n,"b": 2\n}\n'), e('{\n"a": 1\n\n,"b": 3\n}\n')), null);
  const card = (last) => ({ version: 1, settings: {}, days: {}, cards: {} , last });
  assert.ok(mergeContent('.defter/cards.json', null, e(JSON.stringify(card(1))), e(JSON.stringify(card(2)))));
  assert.equal(mergeContent('.defter/cards.json', null, e('{bozuk'), e('{}')), null);
});

test('yol denetimi: kasadan çıkan, .git ve Windows/Android’de geçersiz adlar', () => {
  for (const p of ['', '/etc/passwd', '../x.md', 'a/../../x', 'a//b', './a', 'a\\b.md', '.git/config', 'a/.GIT/hooks/x', '.git./config', '.git /x', '.gi\u200ct/config', 'git~1/x']) assert.equal(pathProblem(p), 'unsafe', JSON.stringify(p));
  for (const p of ['a:b.md', 'soru?.md', 'CON', 'con.md', 'a/NUL.txt', 'com1.md', 'nokta.', 'boşluk ', 'a\nb.md', 'x'.repeat(300) + '.md', 'ş'.repeat(130) + '.md']) assert.equal(pathProblem(p), 'name', JSON.stringify(p));
  for (const p of ['Not.md', 'Klasör/Alt not (2).md', '.defter/cards.json', '.gitignore', 'console.md', 'a..b.md', '...md', '.github/x.md']) assert.equal(pathProblem(p), null, p);
  for (const r of ['unsafe', 'name', 'case', 'link', 'size', 'refused']) assert.notEqual(skipReason(r), r);
});

test('eşitlenmeyenler git eşitlemesiyle aynı; .gitignore desenleri', () => {
  for (const p of ['.defter/history/a/b.md', '.trash/x.md', 'a/.DS_Store', 'Thumbs.db', 'k/desktop.ini', '.git/config', 'node_modules/a.js', '.defter/sync/id', '.defter/cards.json.123.tmp', 'a/.Not.md.defter-yeni']) assert.ok(isExcluded(p), p);
  for (const p of ['.defter/cards.json', '.defter/bookmarks.json', '.defter/plugins/x/main.js', '.defter/snippets/a.css', '.gitignore', 'a/.trash/x.md', 'geçmiş/history/a.md', '.obsidian/app.json']) assert.ok(!isExcluded(p), p);
  const ig = parseGitignore('# yorum\n*.log\n/özel/\ntaslak/**\n!önemli.log\ngizli?.md\na/b\n[xy].txt\n');
  for (const p of ['a.log', 'k/a.log', 'özel/a.md', 'taslak/x/y.md', 'k/gizli1.md', 'a/b', 'a/b/c.md', 'k/x.txt']) assert.ok(ig(p), p);
  for (const p of ['önemli.log', 'k/özel/a.md', 'gizli.md', 'k/a/b', 'z.txt', 'a.logx']) assert.ok(!ig(p), p);
});

test('anahtar ve depo biçimi', () => {
  assert.equal(tokenProblem(TOKEN), null);
  for (const t of ['', 'ghp_' + 'a'.repeat(36), 'github_pat_x y', 'abc', TOKEN + '\nX: y']) assert.ok(tokenProblem(t));
  assert.match(tokenProblem('ghp_' + 'a'.repeat(36)), /klasik/);
  const want = { owner: 'ayse', repo: 'notlar' };
  for (const r of ['ayse/notlar', ' https://github.com/ayse/notlar.git ', 'github.com/ayse/notlar/', 'https://www.github.com/ayse/notlar']) assert.deepEqual(parseRepo(r), want, r);
  for (const r of ['', 'ayse', 'ayse/not lar', 'a/b/c', '../x', 'https://evil.com/ayse/notlar', 'ayse/..', '-x/y']) assert.equal(parseRepo(r), null, r);
});

// ---------- İlk bağlantı ----------

test('boş depoya ilk eşitleme: her şey tek kayıtta gider, iki istekten çok blob yüklenmez', async () => {
  const gh = setup();
  const png = new Uint8Array([137, 80, 78, 71, 0, 1, 2, 255]);
  const a = new Device(gh, { 'Not.md': 'merhaba\n', 'Klasör/Alt.md': 'ğüşiöç 😀\r\nsatır', 'bom.md': '\ufeffbaş\n', 'boş.md': '', 'Ekler/r.png': png, '.trash/eski.md': 'x', '.defter/history/n/1.md': 'x', '.defter/cards.json': '{}' });
  const r = await a.sync();
  assert.equal(r.outcome, 'synced');
  const remote = remoteFiles(gh);
  assert.deepEqual(Object.keys(remote).sort(), ['.defter/cards.json', '.gitignore', 'Ekler/r.png', 'Klasör/Alt.md', 'Not.md', 'bom.md', 'boş.md'].sort());
  assert.equal(remote['Klasör/Alt.md'], 'ğüşiöç 😀\r\nsatır');
  assert.deepEqual(new Uint8Array(gh.files(REPO)['Ekler/r.png']), png);
  assert.equal(gh.history(REPO).length, 2, 'depoyu başlatan kayıt + tek eşitleme kaydı');
  assert.equal(gh.log.filter((l) => l.path.endsWith('/git/blobs')).length, 2, 'yalnız ikili ve boş dosya ayrı yüklenir');
  const count = gh.log.length;
  assert.equal((await a.sync()).outcome, 'up-to-date');
  assert.ok(gh.log.length - count <= 4 && gh.history(REPO).length === 2, 'değişiklik yokken yalnız durum okunur');
});

test('iki tarafta da dosya varken bağlanmak: birleşir, hiçbir şey silinmez', async () => {
  const gh = setup({ 'Ortak.md': 'aynı\n', 'Farklı.md': 'uzak\n', 'Uzak.md': 'u\n' });
  const a = new Device(gh, { 'Ortak.md': 'aynı\n', 'Farklı.md': 'yerel\n', 'Yerel.md': 'y\n' });
  const r = await a.sync();
  const want = { 'Farklı.md': 'yerel\n', [`Farklı ${COPY}.md`]: 'uzak\n', 'Ortak.md': 'aynı\n', 'Uzak.md': 'u\n', 'Yerel.md': 'y\n' };
  const sorted = Object.fromEntries(Object.entries(want).sort(([x], [y]) => (x < y ? -1 : 1)));
  assert.deepEqual(vaultFiles(a.fs), sorted);
  assert.deepEqual(remoteFiles(gh), sorted);
  assert.deepEqual(r.conflicts, [{ path: 'Farklı.md', copy: `Farklı ${COPY}.md` }]);
  assert.ok(!(await a.fs.exists('.trash')));
});

test('herkese açık ve arşivlenmiş depoya hiçbir şey gönderilmez', async () => {
  const gh = setup({ 'a.md': 'a' });
  const a = new Device(gh, { 'gizli.md': 'x' });
  gh.repo(REPO).private = false;
  await assert.rejects(a.sync(), kindOf('public'));
  gh.repo(REPO).private = true;
  gh.repo(REPO).archived = true;
  await assert.rejects(a.sync(), kindOf('archived'));
  assert.ok(gh.log.every((l) => l.method === 'GET'));
});

// ---------- Olağan eşitleme ----------

test('ekleme, düzenleme, taşıma ve silme iki yöne de geçer; silinen .trash klasörüne taşınır', async () => {
  const { gh, a, b } = await pair({ 'a.md': 'a\n', 'k/b.md': 'b\n', 'k/c.md': 'c\n', 'd.md': 'd\n' });
  await a.write('a.md', 'a2\n');
  await a.write('yeni/e.md', 'e\n');
  await a.fs.remove('d.md');
  await a.fs.mkdir('t');
  await a.fs.rename('k/b.md', 't/b.md');
  await a.fs.rename('k/c.md', 't/c.md');
  const before = gh.history(REPO).length;
  assert.equal((await a.sync()).pushed, 7);
  assert.equal(gh.history(REPO).length, before + 1);
  const r = await b.sync();
  assert.deepEqual(vaultFiles(b.fs), { 'a.md': 'a2\n', 't/b.md': 'b\n', 't/c.md': 'c\n', 'yeni/e.md': 'e\n' });
  assert.deepEqual(vaultFiles(b.fs), remoteFiles(gh));
  assert.equal(dump(b.fs)['.trash/d.md'], 'd\n');
  assert.ok(!b.fs.dirs.has('k'), 'boşalan klasör kaldırılır');
  assert.deepEqual([...r.pulled].sort(), ['a.md', 'd.md', 'k/b.md', 'k/c.md', 't/b.md', 't/c.md', 'yeni/e.md']);
  assert.equal(gh.log.filter((l) => l.path.includes('/git/blobs/')).length, 8 + 2, 'taşınan dosyalar yeniden indirilmez');
});

test('ayrı satırlar birleşir; aynı satır çakışırsa iki sürüm de kalır ve öteki cihaza geçer', async () => {
  const { gh, a, b } = await pair({ 'n.md': 'bir\niki\nüç\ndört\n', 'm.md': 'x\n' });
  await a.write('n.md', 'BİR\niki\nüç\ndört\n');
  await a.write('m.md', 'benim\n');
  await b.write('n.md', 'bir\niki\nüç\nDÖRT\n');
  await b.write('m.md', 'öteki\n');
  await a.sync();
  const r = await b.sync();
  assert.deepEqual(r.conflicts, [{ path: 'm.md', copy: `m ${COPY}.md` }]);
  await a.sync();
  const want = { [`m ${COPY}.md`]: 'benim\n', 'm.md': 'öteki\n', 'n.md': 'BİR\niki\nüç\nDÖRT\n' };
  assert.deepEqual(vaultFiles(a.fs), want);
  assert.deepEqual(vaultFiles(b.fs), want);
  assert.deepEqual(remoteFiles(gh), want);
});

test('düzenleme silmeyi yener (iki yönde)', async () => {
  const { a, b } = await pair({ 'x.md': 'x\n', 'y.md': 'y\n', 'z.md': 'z\n' });
  await a.fs.remove('x.md');
  await a.write('y.md', 'y düzenlendi\n');
  await b.write('x.md', 'x düzenlendi\n');
  await b.fs.remove('y.md');
  await a.sync();
  await b.sync();
  await a.sync();
  const want = { 'x.md': 'x düzenlendi\n', 'y.md': 'y düzenlendi\n', 'z.md': 'z\n' };
  assert.deepEqual(vaultFiles(a.fs), want);
  assert.deepEqual(vaultFiles(b.fs), want);
});

test('dosya ↔ klasör değişimi ve yalnız harf büyüklüğü değişen ad', async () => {
  const { gh, a, b } = await pair({ 'k': 'dosya\n', 's/x.md': 'x\n', 'not.md': 'n\n', 'z.md': 'z' });
  await a.fs.remove('k');
  await a.write('k/iç.md', 'iç\n');
  await a.fs.remove('s');
  await a.write('s', 'artık dosya\n');
  await a.fs.rename('not.md', 'Not.md');
  await a.sync();
  const r = await b.sync();
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(vaultFiles(b.fs), vaultFiles(a.fs));
  assert.deepEqual(remoteFiles(gh), vaultFiles(a.fs));
});

test('uzaktan gelen tehlikeli yollar yazılmaz, bildirilir ve depodan silinmez', async () => {
  const gh = setup({ 'iyi.md': 'i\n', 'Not.md': '1\n' });
  const r0 = gh.repo(REPO);
  const evil = { 'soru?.md': 'q', 'con.md': 'c', 'x\\..\\y.md': 'b', 'not.md': '2\n', 'bağ.md': { mode: '120000', content: '/etc/passwd' }, 'alt': { mode: '160000', type: 'commit', sha: 'a'.repeat(40) }, 'git~1/config': 'g' };
  gh.commit(REPO, evil);
  const a = new Device(gh);
  const r = await a.sync();
  assert.deepEqual(vaultFiles(a.fs), { 'Not.md': '1\n', 'iyi.md': 'i\n' });
  assert.deepEqual(Object.fromEntries(r.skipped.map((s) => [s.path, s.reason])), { 'soru?.md': 'name', 'con.md': 'name', 'x\\..\\y.md': 'unsafe', 'not.md': 'case', 'bağ.md': 'link', alt: 'link', 'git~1/config': 'unsafe' });
  await a.write('iyi.md', 'i2\n');
  await a.fs.mkdir('alt');
  await a.write('alt/üstüne.md', 'x'); // Alt modülün yerine klasör gönderilmemeli.
  const r2 = await a.sync();
  assert.equal(gh.text(REPO, 'iyi.md'), 'i2\n');
  for (const p of Object.keys(evil)) assert.ok(p in gh.files(REPO), p);
  assert.ok(r2.skipped.some((s) => s.path === 'alt/üstüne.md'));
  // Uzak taraftaki ".." içeren bir ağaç (git bunu oluşturmaz, sunucu bozuk olabilir).
  const head = r0.objects.get(gh.head(REPO)).value;
  r0.objects.get(head.tree).value.push({ name: '..', mode: '100644', type: 'blob', sha: gh.blob(r0, 'x') });
  assert.ok((await a.sync()).skipped.some((s) => s.path === '..'));
});

test('harf büyüklüğü farklı klasör: yazılmaz, cihazlar birbirinin adını değiştirip durmaz', async () => {
  const gh = setup({ 'Klasör/a.md': 'a' });
  const a = new Device(gh, { 'klasör/b.md': 'b' });
  const r = await a.sync();
  assert.deepEqual(r.skipped.map((s) => s.path), ['Klasör/a.md', 'klasör/b.md']);
  assert.deepEqual(vaultFiles(a.fs), { 'klasör/b.md': 'b' });
  assert.deepEqual(remoteFiles(gh), { 'Klasör/a.md': 'a' });
});

test('boyut sınırı: büyük dosya atlanır, öteki tarafta silinmiş sayılmaz', async () => {
  const gh = setup({ 'büyük.bin': 'x'.repeat(200), 'a.md': 'a' });
  const a = new Device(gh, { 'yerel.bin': 'y'.repeat(200) }, { engine: { maxSize: 100 } });
  for (let i = 0; i < 2; i++) {
    const r = await a.sync();
    assert.deepEqual(r.skipped, [{ path: 'büyük.bin', reason: 'size' }, { path: 'yerel.bin', reason: 'size' }]);
    assert.deepEqual(Object.keys(remoteFiles(gh)), ['a.md', 'büyük.bin']);
  }
  await a.write('a.md', 'z'.repeat(200)); // Eşitlenen dosya sonradan sınırı aştı.
  await a.sync();
  assert.equal(gh.text(REPO, 'a.md'), 'a');
});

test('.gitignore: yalnız henüz eşitlenmemiş dosyaları dışarıda bırakır', async () => {
  const { gh, a } = await pair({ 'takip.log': '1\n', 'a.md': 'a' });
  await a.write('.gitignore', '*.log\n');
  await a.write('yeni.log', 'x');
  await a.write('takip.log', '2\n');
  await a.sync();
  assert.deepEqual(remoteFiles(gh), { '.gitignore': '*.log\n', 'a.md': 'a', 'takip.log': '2\n' });
  assert.ok(await a.fs.exists('yeni.log'));
});

test('kart kayıtları kart kart birleşir', async () => {
  const store = (cards) => JSON.stringify({ version: 1, settings: {}, days: {}, cards }, null, 2) + '\n';
  const card = (day) => ({ last: `2026-12-${day}T10:00:00.000Z`, due: `2027-01-${day}`, s: 1, d: 5, state: 'review', reps: 1, lapses: 0 });
  const { gh, a, b } = await pair({ '.defter/cards.json': store({}), 'a.md': 'a' });
  await a.write('.defter/cards.json', store({ bir: card('10') }));
  await b.write('.defter/cards.json', store({ iki: card('11') }));
  await a.sync();
  const r = await b.sync();
  assert.deepEqual(r.conflicts, []);
  assert.equal(gh.text(REPO, '.defter/cards.json'), dump(b.fs)['.defter/cards.json']);
  assert.ok(!Object.keys(remoteFiles(gh)).some((p) => p.includes('çakışma')));
});

test('açık notlar: karşılaştırmadan önce kaydedilir, yazmadan önce düzenleme durur, sonra yeniden okunur', async () => {
  const { a, b } = await pair({ 'n.md': 'a\nb\nc\nd\n' });
  await b.write('n.md', 'a\nb\nc\nD\n');
  await b.sync();
  a.calls.length = 0;
  // Editörde kaydedilmemiş metin var: ilk "kaydet" yalnız otomatik kaydı, durdurma isteği son tuşları yazar.
  const r = await a.engine({
    flush: async (block) => {
      a.calls.push(['flush', block]);
      if (block && a.calls.filter((c) => c[1] === true).length === 1) await a.write('n.md', 'A\nb\nc\nd\n');
    },
  }).sync();
  assert.deepEqual(a.calls.map((c) => c[0] + ':' + JSON.stringify(c[1])), ['flush:false', 'flush:true', 'merged:[]', 'flush:false', 'flush:true', 'merged:["n.md"]']);
  assert.equal(dump(a.fs)['n.md'], 'A\nb\nc\nD\n', 'son anda yazılan metin ezilmedi, birleşti');
  assert.equal(r.outcome, 'synced');
});

test('dal eşitleme sırasında ilerlerse zorlamadan yeniden denenir', async () => {
  const { gh, a } = await pair({ 'a.md': 'a\n' });
  await a.write('b.md', 'b\n');
  let n = 0;
  gh.before = ({ method }) => void (method === 'PATCH' && n++ < 2 && gh.commit(REPO, { [`öteki${n}.md`]: 'ö\n' }));
  const r = await a.sync();
  assert.equal(r.outcome, 'synced');
  assert.deepEqual(vaultFiles(a.fs), { 'a.md': 'a\n', 'b.md': 'b\n', 'öteki1.md': 'ö\n', 'öteki2.md': 'ö\n' });
  assert.deepEqual(remoteFiles(gh), vaultFiles(a.fs));
  assert.equal(gh.history(REPO).length, 4);
});

test('kesilmiş (truncated) ağaç silme sayılmaz', async () => {
  const { gh, a } = await pair({ 'a.md': 'a', 'k/b.md': 'b', 'k/m/c.md': 'c' });
  gh.truncateAt = 1;
  await a.write('d.md', 'd');
  await a.sync();
  assert.deepEqual(Object.keys(remoteFiles(gh)), ['a.md', 'd.md', 'k/b.md', 'k/m/c.md']);
  assert.equal(Object.keys(vaultFiles(a.fs)).length, 4);
});

test('GitHub metni değiştirirse ağaç denetimi yakalar ve blob olarak yeniden gönderir', async () => {
  const { gh, a } = await pair({ 'a.md': 'a' });
  await a.write('satır.md', 'x\r\ny');
  gh.before = ({ method, path: p, body }) => {
    if (method !== 'POST' || !p.endsWith('/git/trees')) return null;
    const data = JSON.parse(body);
    if (!data.tree.some((e) => e.content)) return null;
    gh.before = null;
    for (const e of data.tree) if (e.content) e.content = e.content.replace(/\r/g, '');
    return gh.handle({ method, path: p, headers: { authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(data) });
  };
  await a.sync();
  assert.equal(gh.text(REPO, 'satır.md'), 'x\r\ny');
});

// ---------- Toplu silme ----------

test('toplu silme sorulur; geri getirme iki yönde de çalışır', async () => {
  const files = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`n${i}.md`, `${i}\n`]));
  const { gh, a, b } = await pair(files);
  for (let i = 0; i < 6; i++) await a.fs.remove(`n${i}.md`);
  const ask = await a.sync();
  assert.equal(ask.outcome, 'confirm');
  assert.equal(ask.confirm.there.length, 6);
  assert.deepEqual(remoteFiles(gh), files, 'yanıt gelene kadar hiçbir şey silinmez');
  assert.equal((await a.sync({ confirm: { key: 'başka', choice: 'delete' } })).outcome, 'confirm', 'eski soruya verilen yanıt geçmez');
  assert.equal((await a.sync({ confirm: { key: ask.confirm.key, choice: 'restore' } })).outcome, 'synced');
  assert.deepEqual(vaultFiles(a.fs), files);
  for (let i = 0; i < 6; i++) await a.fs.remove(`n${i}.md`);
  const again = await a.sync();
  await a.sync({ confirm: { key: again.confirm.key, choice: 'delete' } });
  assert.deepEqual(Object.keys(remoteFiles(gh)), ['n6.md', 'n7.md']);
  const here = await b.sync();
  assert.equal(here.confirm.here.length, 6);
  assert.deepEqual(vaultFiles(b.fs), files);
  await b.sync({ confirm: { key: here.confirm.key, choice: 'restore' } });
  assert.deepEqual(remoteFiles(gh), files);
});

test('klasör taşımak toplu silme sayılmaz; kasanın tamamı silinip onaylanırsa depo boş ağaca düşmez', async () => {
  const files = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k/n${i}.md`, `${i}\n`]));
  const { gh, a, b } = await pair(files);
  await a.fs.rename('k', 'arşiv');
  assert.equal((await a.sync()).outcome, 'synced');
  assert.equal((await b.sync()).outcome, 'synced');
  assert.deepEqual(vaultFiles(b.fs), remoteFiles(gh));
  await a.fs.remove('arşiv');
  const ask = await a.sync();
  assert.equal((await a.sync({ confirm: { key: ask.confirm.key, choice: 'delete' } })).outcome, 'synced');
  assert.deepEqual(Object.keys(remoteFiles(gh)), ['.gitignore']);
});

test('kasa klasörü boşalmış, değişmiş ya da yoksa hiçbir şey silinmez', async () => {
  const { gh, a } = await pair({ 'a.md': 'a', 'b.md': 'b' });
  a.fs = new MemoryFs(); // Aynı durum dosyası, bomboş klasör.
  assert.equal((await a.sync()).outcome, 'synced');
  assert.deepEqual(vaultFiles(a.fs), { 'a.md': 'a', 'b.md': 'b' });
  const gone = new Device(gh);
  gone.saved = a.saved;
  gone.fs = Object.assign(new MemoryFs(), { exists: async () => false, readdir: async () => Promise.reject(Object.assign(new Error('yok'), { code: 'ENOENT' })), readText: async () => Promise.reject(Object.assign(new Error('yok'), { code: 'ENOENT' })) });
  await assert.rejects(gone.sync(), kindOf('no-vault'));
  // Okunamayan klasör silinmiş sayılmaz.
  const readdir = a.fs.readdir.bind(a.fs);
  a.fs.readdir = async (p) => (p === '' ? (await readdir(p)).concat({ name: 'k', isDir: true, isFile: false }) : p === 'k' ? Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' })) : readdir(p));
  await assert.rejects(a.sync(), /EACCES/);
  assert.deepEqual(Object.keys(remoteFiles(gh)), ['a.md', 'b.md']);
});

test('depo silinip aynı adla yeniden açılırsa yerel notlar silinmez, yeniden gönderilir', async () => {
  const { gh, a } = await pair({ 'a.md': 'a', 'b.md': 'b' });
  gh.addRepo(REPO);
  await a.sync();
  assert.equal(gh.text(REPO, 'a.md'), 'a');
  gh.addRepo(REPO, { files: { 'c.md': 'c' } });
  await a.sync();
  assert.deepEqual(Object.keys(remoteFiles(gh)).filter((p) => p !== '.gitignore'), ['a.md', 'b.md', 'c.md']);
});

test('sunucu az önceki dalı gösterirse (gecikmeli kopya) yeni metin eskisiyle ezilmez', async () => {
  const { gh, a } = await pair({ 'a.md': 'eski\n' });
  const old = gh.head(REPO);
  await a.write('a.md', 'yeni\n');
  await a.sync();
  gh.repo(REPO).refs.set('main', old);
  await assert.rejects(a.sync(), kindOf('server'));
  assert.equal(dump(a.fs)['a.md'], 'yeni\n');
});

// ---------- Hatalar ----------

test('hata türleri: anahtar, izin, sınır, sunucu, çevrimdışı, yönlendirme', async () => {
  const { gh, a } = await pair({ 'a.md': 'a' });
  const reply = (status, message = '', headers = {}) => () => ({ status, headers, body: Buffer.from(JSON.stringify({ message })) });
  const cases = [
    ['auth', reply(401, 'Bad credentials')],
    ['forbidden', reply(403, 'Resource not accessible by personal access token')],
    ['not-found', reply(404, 'Not Found')],
    ['rate', reply(403, 'API rate limit exceeded', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800) })],
    ['rate', reply(429, 'secondary', { 'retry-after': '600' })],
    ['server', reply(502, '<html>')],
    ['renamed', reply(301, 'Moved Permanently', { location: 'https://evil.example/' })],
    ['offline', () => Promise.reject(new TypeError('fetch failed'))],
  ];
  for (const [kind, before] of cases) {
    gh.before = before;
    await assert.rejects(a.sync(), (err) => kindOf(kind)(err) && (kind !== 'rate' || err.retryAt > Date.now() + 500_000), kind);
    assert.notEqual(describeSync({ outcome: kind }), describeSync({ outcome: 'error' }));
  }
  assert.ok(TRANSIENT.has('offline') && !TRANSIENT.has('auth'));
  // Kısa süreli sınırda beklenir ve sürer.
  let n = 0;
  gh.before = () => (n++ === 1 ? reply(403, 'You have exceeded a secondary rate limit', { 'retry-after': '20' })() : null);
  assert.equal((await a.sync()).outcome, 'up-to-date');
  assert.ok(gh.log.every((l) => l.auth === `Bearer ${TOKEN}`));
});

test('kopan indirmenin indirdikleri, kopan yüklemenin yükledikleri boşa gitmez', async () => {
  const gh = setup(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`n${i}.md`, `not ${i}\n`])));
  const a = new Device(gh);
  let blobs = 0;
  gh.before = ({ path: p }) => (p.includes('/git/blobs/') && ++blobs > 60 ? Promise.reject(new Error('ağ')) : null);
  await assert.rejects(a.sync(), kindOf('offline'));
  assert.equal(Object.keys(vaultFiles(a.fs)).length, 40);
  gh.before = ({ path: p }) => void (p.includes('/git/blobs/') && blobs++);
  blobs = 0;
  await a.sync();
  assert.equal(blobs, 60);
  assert.equal(Object.keys(vaultFiles(a.fs)).length, 100);
  for (let i = 0; i < 50; i++) await a.fs.writeBytes(`r${i}.png`, new Uint8Array([0, i]));
  blobs = 0;
  gh.before = ({ method, path: p }) => (method === 'POST' && p.endsWith('/git/blobs') && ++blobs > 20 ? Promise.reject(new Error('ağ')) : null);
  await assert.rejects(a.sync(), kindOf('offline'));
  blobs = -1000;
  await a.sync();
  assert.equal(blobs + 1000, 30);
});

// ---------- Yarıda kesilme ----------

/** Her dosya sistemi ve ağ işini sayar; `limit`inci işte süreç ölür: iş hiç yapılmaz (before) ya da yapılır ama yanıtı görülmez (after). */
function crashing(device, limit, when) {
  let n = 0;
  let dead = false;
  const step = (run) => async (...args) => {
    if (dead) throw new Error('ÖLDÜ');
    const last = ++n === limit;
    if (last && when === 'before') dead = true;
    if (dead) throw new Error('ÖLDÜ');
    const out = await run(...args).finally(() => last && (dead = true));
    if (dead) throw new Error('ÖLDÜ');
    return out;
  };
  const vfs = device.fs;
  const wrapped = {};
  for (const k of ['readText', 'readBytes', 'writeText', 'writeBytes', 'readdir', 'stat', 'mkdir', 'rename', 'remove', 'exists']) wrapped[k] = step(vfs[k].bind(vfs));
  const over = {
    fs: wrapped,
    client: new GitHubClient({ transport: fetchTransport({ fetch: step(device.gh.fetch), getToken: async () => TOKEN }), owner: 'ayse', repo: 'notlar' }),
    save: step(async (s) => void (device.saved = JSON.stringify(s))),
  };
  return { engine: device.engine({ ...over, ...(device.opts.wrap?.(wrapped) ?? {}) }), count: () => n, dead: () => dead };
}

const BASE = {
  'güncel-uzak.md': 'u\n', 'güncel-yerel.md': 'y\n', 'sil-uzak.md': 'su\n', 'sil-yerel.md': 'sy\n', 'eski/taşı.md': 'taşınan\n',
  'birleş.md': 'bir\niki\nüç\ndört\n', 'çakış.md': 'c\n', 'düz-sil.md': 'ds\n', 'sil-düz.md': 'sd\n', 'sabit.md': 's\n', 'ad.md': 'ad\n',
};
async function scenario() {
  const { gh, a, b } = await pair(BASE);
  // Öteki cihaz (b) gönderir; a çevrimdışıyken kendi değişikliklerini yapmıştır.
  await b.write('güncel-uzak.md', 'u2\n');
  await b.fs.remove('sil-uzak.md');
  await b.fs.mkdir('yeni');
  await b.fs.rename('eski/taşı.md', 'yeni/taşı.md');
  await b.write('birleş.md', 'bir\niki\nüç\nDÖRT\n');
  await b.write('çakış.md', 'c uzak\n');
  await b.fs.remove('düz-sil.md');
  await b.write('sil-düz.md', 'sd uzak\n');
  await b.write('uzak-yeni.md', 'uy\n');
  await b.fs.rename('ad.md', 'Ad.md');
  await b.sync();
  await a.write('güncel-yerel.md', 'y2\n');
  await a.fs.remove('sil-yerel.md');
  await a.write('birleş.md', 'BİR\niki\nüç\ndört\n');
  await a.write('çakış.md', 'c yerel\n');
  await a.write('düz-sil.md', 'ds yerel\n');
  await a.fs.remove('sil-düz.md');
  await a.write('yerel-yeni.md', 'yy\n');
  return { gh, a, b };
}
const WANT = {
  'Ad.md': 'ad\n', 'birleş.md': 'BİR\niki\nüç\nDÖRT\n', 'düz-sil.md': 'ds yerel\n', 'güncel-uzak.md': 'u2\n', 'güncel-yerel.md': 'y2\n', 'sabit.md': 's\n',
  'sil-düz.md': 'sd uzak\n', 'uzak-yeni.md': 'uy\n', 'yeni/taşı.md': 'taşınan\n', 'yerel-yeni.md': 'yy\n', [`çakış ${COPY}.md`]: 'c uzak\n', 'çakış.md': 'c yerel\n',
};
const sortKeys = (o) => Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)));

for (const [name, noOverwrite] of [['', false], [' (üstüne adlandırmayan dosya sistemi)', true]]) {
  test(`her adımda kesilme: yeniden başlayınca aynı sonuca varır, metin kaybolmaz${name}`, async () => {
    const strict = (s) => {
      if (!noOverwrite) return s;
      const rename = s.a.fs.rename.bind(s.a.fs);
      s.a.fs.rename = async (from, to) => ((await s.a.fs.exists(to)) ? Promise.reject(Object.assign(new Error('var'), { code: 'EEXIST' })) : rename(from, to));
      return s;
    };
    const clean = strict(await scenario());
    const probe = crashing(clean.a, Infinity, 'before');
    await probe.engine.sync();
    assert.deepEqual(vaultFiles(clean.a.fs), sortKeys(WANT));
    assert.deepEqual(remoteFiles(clean.gh), sortKeys(WANT));
    assert.equal(dump(clean.a.fs)['.trash/sil-uzak.md'], 'su\n');
    const steps = probe.count();
    assert.ok(steps > 100, String(steps));
    for (let i = 1; i <= steps; i++) {
      for (const when of ['before', 'after']) {
        const s = strict(await scenario());
        const run = crashing(s.a, i, when);
        await run.engine.sync().catch(() => {});
        assert.ok(run.dead(), `${i}/${steps} ${when}: ${run.count()}`);
        // Açılışta ağ olmadan: hiçbir yol geçici olarak bile eksik kalmamalı (taşınanlar ve uzaktan silinenler dışında).
        await s.a.engine().recover();
        for (const p of ['güncel-uzak.md', 'güncel-yerel.md', 'birleş.md', 'çakış.md', 'düz-sil.md', 'sabit.md', 'yerel-yeni.md']) assert.ok(await s.a.fs.exists(p), `${i} ${when}: ${p}`);
        const r = await s.a.sync();
        assert.notEqual(r.outcome, 'confirm');
        assert.deepEqual(vaultFiles(s.a.fs), sortKeys(WANT), `yerel, adım ${i} ${when}`);
        assert.deepEqual(remoteFiles(s.gh), sortKeys(WANT), `uzak, adım ${i} ${when}`);
        await s.b.sync();
        assert.deepEqual(vaultFiles(s.b.fs), sortKeys(WANT), `öteki cihaz, adım ${i} ${when}`);
      }
    }
  });
}

test('kesilmeden sonra kullanıcı düzenlemeyi sürdürür: yeni metin de korunur', async () => {
  const clean = await scenario();
  const probe = crashing(clean.a, Infinity, 'before');
  await probe.engine.sync();
  for (let i = 1; i <= probe.count(); i += 1) {
    const { gh, a, b } = await scenario();
    await crashing(a, i, 'after').engine.sync().catch(() => {});
    await a.engine().recover();
    await a.write('güncel-yerel.md', 'y3\n');
    await a.write('birleş.md', (await a.fs.readText('birleş.md')) + 'EK\n');
    await a.write('sil-uzak.md', 'su\n'); // Uzaktan silinmiş notu aynı metinle yeniden oluşturdu.
    await b.write('sabit.md', 's2\n');
    await b.sync();
    await a.sync();
    await b.sync();
    const all = Object.values(vaultFiles(a.fs)).join('');
    for (const token of ['y3', 'EK', 'BİR', 'DÖRT', 'c yerel', 'c uzak', 'ds yerel', 'sd uzak', 'uy', 'yy', 's2', 'u2']) assert.ok(all.includes(token), `${i}: ${token}`);
    assert.deepEqual(vaultFiles(b.fs), vaultFiles(a.fs), String(i));
    assert.deepEqual(remoteFiles(gh), vaultFiles(a.fs), String(i));
  }
});

test('yanıtı kaybolan gönderim: dala girmişse taban ona çekilir', async () => {
  for (const later of [false, true]) {
    const { gh, a } = await pair({ 'n.md': 'bir\n', 'geri.md': 'aynı\n', 'z.md': 'z\n' });
    await a.write('n.md', 'iki\n');
    await a.fs.remove('geri.md');
    gh.after = ({ method }) => (method === 'PATCH' ? Promise.reject(new Error('bağlantı koptu')) : null);
    await assert.rejects(a.sync(), kindOf('offline'));
    gh.after = null;
    if (later) gh.commit(REPO, { 'başka.md': 'b\n' });
    await a.write('n.md', 'üç\n'); // Aynı satır yeniden değişti: kendi eski gönderimiyle çakışmamalı.
    await a.write('geri.md', 'aynı\n'); // Silinen not aynı metinle geri geldi: "uzakta silinmiş" sayılmamalı.
    const r = await a.sync();
    assert.deepEqual(r.conflicts, []);
    assert.deepEqual(remoteFiles(gh), { ...(later && { 'başka.md': 'b\n' }), 'geri.md': 'aynı\n', 'n.md': 'üç\n', 'z.md': 'z\n' });
    assert.deepEqual(vaultFiles(a.fs), remoteFiles(gh));
  }
});

test('yarıda kalan çekme: işlenmiş silme ve düzenleme sonradan yerel değişiklik sanılmaz', async () => {
  const { gh, a } = await pair({ 'n.md': 'bir\n', 'geri.md': 'aynı\n', 'z.md': 'z\n' });
  gh.commit(REPO, { 'n.md': 'iki\n', 'geri.md': null });
  const save = async (s) => {
    if (Object.keys(s.incoming).length < 2 && a.fs.files.has('.trash/geri.md')) throw new Error('ÖLDÜ');
    a.saved = JSON.stringify(s);
  };
  await assert.rejects(a.engine({ save }).sync(), /ÖLDÜ/);
  assert.ok(!(await a.fs.exists('geri.md')));
  gh.commit(REPO, { 'n.md': 'üç\n', 'geri.md': 'aynı\n' });
  const r = await a.sync();
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(remoteFiles(gh), { 'geri.md': 'aynı\n', 'n.md': 'üç\n', 'z.md': 'z\n' });
  assert.deepEqual(vaultFiles(a.fs), remoteFiles(gh));
});

test('rastgele işler, rastgele kesilmeler, iki cihaz: yazılan hiçbir satır kaybolmaz ve cihazlar eşitlenir', async () => {
  let seed = 42;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let round = 0; round < 40; round++) {
    const { gh, a, b } = await pair(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`n${i}.md`, `başlık ${i}\n\ngövde\n\nson\n`])));
    const tokens = [];
    for (let step = 0; step < 14; step++) {
      const d = rnd(2) ? a : b;
      const list = Object.keys(vaultFiles(d.fs));
      const p = list[rnd(list.length)];
      const what = rnd(5);
      if (what <= 1) {
        const token = `<${round}.${step}>`;
        const lines = (await d.fs.readText(p)).split('\n');
        lines.splice(rnd(lines.length), 0, token);
        await d.write(p, lines.join('\n'));
        tokens.push(token);
      } else if (what === 2) await d.fs.rename(p, `taşı${step}-${p.split('-').pop()}`);
      else if (what === 3) await crashing(d, 1 + rnd(120), rnd(2) ? 'before' : 'after').engine.sync().catch(() => {});
      else await d.sync();
    }
    // Taşınıp düzenlenen dosyalar silme gibi görünür: soru çıkarsa onaylanır (satırlar yeni yollarında durur).
    for (let i = 0; i < 2; i++)
      for (const d of [a, b]) {
        const r = await d.sync();
        if (r.confirm) await d.sync({ confirm: { key: r.confirm.key, choice: 'delete' } });
      }
    assert.deepEqual(vaultFiles(a.fs), vaultFiles(b.fs), `tur ${round}`);
    assert.deepEqual(vaultFiles(a.fs), remoteFiles(gh), `tur ${round}`);
    const all = Object.values(vaultFiles(a.fs)).join('\n');
    for (const t of tokens) assert.ok(all.includes(t), `tur ${round}: ${t}`);
  }
});

// ---------- Gerçek disk ----------

test('diskte: sembolik bağlantılar izlenmez, değişmemiş dosya yeniden okunmaz, geçmişe kaydedilir', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-gh-'));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-dis-'));
  t.after(() => Promise.all([root, outside].map((d) => fs.rm(d, { recursive: true, force: true }))));
  const gh = setup({ 'bağ/içeri.md': 'x', 'a.md': 'a\n', 'dosya-bağı.md': 'uzak', 'sil.md': 'silinecek\n' });
  await fs.writeFile(path.join(outside, 'sır.txt'), 'sır');
  let links = true;
  try {
    await fs.symlink(outside, path.join(root, 'bağ'), 'dir');
    await fs.symlink(path.join(outside, 'sır.txt'), path.join(root, 'dosya-bağı.md'));
  } catch {
    links = false; // Windows'ta yetki ister.
  }
  const disk = nodeFs(root);
  let reads = 0;
  const readBytes = disk.readBytes;
  disk.readBytes = (p) => (reads++, readBytes(p));
  const d = new Device(gh, {}, { fs: disk, engine: { history: new History(disk), now: () => Date.now() + 10_000 } });
  const r = await d.sync();
  assert.equal(await fs.readFile(path.join(root, 'a.md'), 'utf8'), 'a\n');
  if (links) {
    assert.deepEqual(r.skipped.map((s) => s.reason), ['link', 'link', 'link']);
    assert.deepEqual(await fs.readdir(outside), ['sır.txt']);
    assert.equal(await fs.readFile(path.join(outside, 'sır.txt'), 'utf8'), 'sır');
  }
  await d.sync();
  reads = 0;
  await d.sync();
  assert.equal(reads, 0);
  gh.commit(REPO, { 'sil.md': null, 'a.md': 'a2\n' });
  await d.sync();
  assert.equal(await fs.readFile(path.join(root, 'a.md'), 'utf8'), 'a2\n');
  assert.equal(await fs.readFile(path.join(root, '.trash/sil.md'), 'utf8'), 'silinecek\n');
  assert.deepEqual((await new History(disk).deleted()).map((x) => x.path), ['sil.md']);
  assert.deepEqual((await fs.readdir(path.join(root, '.defter/sync'))).sort(), ['id']);
  assert.ok(Object.keys(remoteFiles(gh)).every((p) => !p.startsWith('.defter')));
});

// ---------- Hizmet: kurulum ve durum ----------

function service(gh, over = {}) {
  const box = { data: null, token: null };
  const vfs = over.fs ?? new MemoryFs({ 'a.md': 'a' });
  const s = new GitHubSync({
    fs: vfs,
    transport: fetchTransport({ fetch: gh.fetch, getToken: async () => box.token }),
    store: { load: async () => (box.data ? JSON.parse(box.data) : null), save: async (d) => void (box.data = JSON.stringify(d)), clear: async () => void (box.data = null) },
    tokens: { available: async () => over.storage ?? true, has: async () => !!box.token, set: async (t) => void (box.token = t), clear: async () => void (box.token = null) },
    sleep: async () => {},
    ...over,
  });
  return { s, box, vfs };
}

test('bağlanma: doğrular, anahtarı durumda ve kayıtta göstermez', async () => {
  const gh = setup({ 'u.md': 'u' });
  gh.addRepo('ayse/acik', { private: false, files: { 'x.md': 'x' } });
  gh.addRepo('ayse/baska', { files: { 'x.md': 'x' } });
  gh.addToken(TOKEN, [REPO, 'ayse/acik'], { expires: '2027-03-01 10:00:00 UTC' });
  const readOnly = 'github_pat_' + 'B'.repeat(30);
  gh.addToken(readOnly, [REPO], { write: false });
  const { s, box, vfs } = service(gh);
  assert.deepEqual((await s.repos(TOKEN)).repos, [REPO]);
  assert.equal((await s.connect({ token: 'ghp_' + 'a'.repeat(36), repo: REPO })).outcome, 'invalid');
  assert.equal((await s.connect({ token: TOKEN, repo: 'notlar' })).outcome, 'invalid');
  assert.equal((await s.connect({ token: 'github_pat_' + 'C'.repeat(30), repo: REPO })).outcome, 'auth');
  assert.equal((await s.connect({ token: TOKEN, repo: 'ayse/acik' })).outcome, 'public');
  assert.equal((await s.connect({ token: TOKEN, repo: 'ayse/baska' })).outcome, 'not-found');
  assert.equal((await s.connect({ token: readOnly, repo: REPO })).outcome, 'forbidden');
  assert.equal(box.token, null);
  assert.equal((await s.status()).connected, false);
  assert.equal((await s.sync()).outcome, 'not-connected');
  assert.equal((await s.connect({ token: ` ${TOKEN}\n`, repo: `https://github.com/${REPO}` })).outcome, 'connected');
  assert.equal(box.token, TOKEN);
  const r = await s.sync();
  assert.equal(r.message, 'Eşitlendi: 1 dosya alındı, 1 dosya gönderildi.');
  const st = await s.status();
  assert.deepEqual([st.connected, st.repo, st.hasToken, st.tokenExpires, st.last.outcome], [true, REPO, true, '2027-03-01T10:00:00.000Z', 'synced']);
  assert.ok(!JSON.stringify([st, r, box.data]).includes('github_pat_'));
  assert.ok(Object.values(vaultFiles(vfs, { all: true })).every((t) => !t.includes('github_pat_')));
  // Yeni anahtar: taban korunur; anahtar silinince açık ileti.
  assert.equal((await s.connect({ token: '', repo: REPO })).outcome, 'connected');
  assert.equal((await s.sync()).outcome, 'up-to-date');
  gh.tokens.delete(TOKEN);
  assert.match((await s.sync()).message, /süresi dolmuş/);
  box.token = null;
  assert.equal((await s.sync()).outcome, 'no-token');
  assert.equal((await s.disconnect()).ok, true);
  assert.deepEqual([box.data, box.token, (await s.status()).connected], [null, null, false]);
  assert.ok(await vfs.exists('u.md'));
});

test('bağlanma: git yöntemi açıksa ya da şifreli saklama yoksa reddedilir; aynı anda tek eşitleme', async () => {
  const gh = setup({ 'u.md': 'u' });
  let git = true;
  const one = service(gh, { otherMethod: async () => git });
  assert.equal((await one.s.connect({ token: TOKEN, repo: REPO })).outcome, 'other-method');
  const two = service(gh, { storage: false });
  assert.equal((await two.s.connect({ token: TOKEN, repo: REPO })).outcome, 'no-storage');
  assert.equal(two.box.token, null);
  git = false;
  await one.s.connect({ token: TOKEN, repo: REPO });
  const both = await Promise.all([one.s.sync(), one.s.sync()]);
  assert.deepEqual(both.map((r) => r.outcome), ['synced', 'busy']);
  git = true;
  assert.equal((await one.s.sync()).outcome, 'other-method');
});

test('çakışma listesi kopya silinene kadar durur; toplu silme sorusu durumda kalır', async () => {
  const gh = setup({ 'a.md': 'uzak' });
  const { s, vfs } = service(gh);
  await s.connect({ token: TOKEN, repo: REPO });
  assert.equal((await s.sync()).conflicts.length, 1);
  await s.sync();
  const { recent } = await s.status();
  assert.equal(recent.length, 1);
  await vfs.remove(recent[0].copy);
  assert.deepEqual((await s.status()).recent, []);
});

test('taşıyıcı: yalnız api.github.com, yönlendirme izlenmez, önbellek kullanılmaz', async () => {
  const seen = [];
  const t = fetchTransport({ fetch: async (url, init) => (seen.push([url, init]), new Response('{}')), getToken: async () => TOKEN });
  await t({ method: 'GET', path: '/repos/a/b', headers: {} });
  assert.equal(seen[0][0], 'https://api.github.com/repos/a/b');
  assert.deepEqual([seen[0][1].redirect, seen[0][1].cache, seen[0][1].credentials], ['error', 'no-store', 'omit']);
  for (const p of ['//evil.example/repos/x', '@evil.example/', '.evil.example/repos/', 'https://evil.example/repos/']) await assert.rejects(t({ method: 'GET', path: p, headers: {} }));
  assert.equal(seen.length, 1);
  await assert.rejects(fetchTransport({ fetch: async () => new Response(''), getToken: async () => null })({ method: 'GET', path: '/repos/a/b', headers: {} }), kindOf('no-token'));
  assert.deepEqual(Object.keys(emptyState().files), []);
});
