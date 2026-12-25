import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkTag, describe, errorMessage, IDLE, isSafeAssetName, reduce } from '../shared/update.js';

const root = new URL('..', import.meta.url);
const pkg = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));

test('checkTag: etiket v + sürüm olmalı', () => {
  assert.deepEqual(checkTag('v1.2.3', '1.2.3'), { ok: true, version: '1.2.3' });
  assert.deepEqual(checkTag('refs/tags/v1.2.3', '1.2.3'), { ok: true, version: '1.2.3' });
  assert.deepEqual(checkTag('v1.0.0-beta.1', '1.0.0-beta.1'), { ok: true, version: '1.0.0-beta.1' });
  for (const [tag, version] of [['v1.2.4', '1.2.3'], ['1.2.3', '1.2.3'], ['V1.2.3', '1.2.3'], ['v1.2', '1.2'], ['', '1.2.3'], ['v1.2.3', '']]) {
    const res = checkTag(tag, version);
    assert.equal(res.ok, false, `${tag} / ${version}`);
    assert.ok(res.error.length > 0);
  }
  assert.match(checkTag('v0.2.0', '0.1.0').error, /"v0\.1\.0"/);
});

test('isSafeAssetName: boşluk ve özel karakter GitHub\'da değişir', () => {
  assert.ok(isSafeAssetName('Onedaisy-Note-Setup-0.1.0.exe'));
  assert.ok(!isSafeAssetName('Onedaisy Note Kurulum 0.1.0.exe'));
  assert.ok(!isSafeAssetName('Onedaisy-Note-Setup-ç.exe'));
  assert.ok(!isSafeAssetName('Onedaisy Note(1).exe'));
});

test('paket ayarı: güncelleme için gerekenler yerinde', () => {
  const asset = pkg.build.nsis.artifactName.replace('${version}', pkg.version).replace('${ext}', 'exe');
  assert.ok(isSafeAssetName(asset), asset);
  assert.deepEqual(pkg.build.publish.map((p) => [p.provider, p.owner, p.repo]), [['github', 'hakandinler27', 'odoo']]);
  // electron-updater paketlenen uygulamada bulunmalı: çalışma zamanı bağımlılığı.
  assert.ok(pkg.dependencies['electron-updater']);
  assert.ok(!pkg.devDependencies['electron-updater']);
});

test('check-tag betiği: uyuşmayan etikette hata verir', () => {
  const script = fileURLToPath(new URL('scripts/check-tag.js', root));
  assert.match(execFileSync(process.execPath, [script, 'v' + pkg.version], { encoding: 'utf8' }), /Onedaisy-Note-Setup-/);
  const bad = spawnSync(process.execPath, [script, 'v999.0.0'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /::error::.*uyuşmuyor/);
  const env = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, GITHUB_REF_NAME: 'v' + pkg.version } });
  assert.equal(env.status, 0);
});

test('reduce: denetim -> yok', () => {
  let s = reduce(IDLE, { type: 'checking' });
  assert.deepEqual(s, { state: 'checking' });
  s = reduce(s, { type: 'not-available', info: { version: '0.1.0' } });
  assert.deepEqual(s, { state: 'none', version: '0.1.0' });
});

test('reduce: bulundu -> iniyor -> hazır', () => {
  let s = reduce({ state: 'checking' }, { type: 'available', info: { version: '0.2.0' } });
  assert.deepEqual(s, { state: 'available', version: '0.2.0' });
  s = reduce(s, { type: 'download-start' });
  assert.deepEqual(s, { state: 'downloading', percent: 0, version: '0.2.0' });
  s = reduce(s, { type: 'progress', info: { percent: 41.6 } });
  assert.deepEqual(s, { state: 'downloading', percent: 42, version: '0.2.0' });
  assert.equal(reduce(s, { type: 'progress', info: { percent: 250 } }).percent, 100);
  assert.equal(reduce(s, { type: 'progress', info: {} }).percent, 0);
  // İndirme sürerken yeni bir denetim ilerlemeyi silmez.
  assert.equal(reduce(s, { type: 'checking' }), s);
  assert.equal(reduce(s, { type: 'available', info: { version: '0.2.0' } }), s);
  s = reduce(s, { type: 'downloaded', info: { version: '0.2.0' } });
  assert.deepEqual(s, { state: 'ready', version: '0.2.0' });
});

test('reduce: hazır sürüm sonraki olaylarla unutulmaz', () => {
  const ready = { state: 'ready', version: '0.2.0' };
  for (const type of ['checking', 'available', 'not-available', 'progress', 'error', 'download-start', 'bilinmeyen']) {
    assert.equal(reduce(ready, { type, error: new Error('x'), info: {} }), ready, type);
  }
  assert.deepEqual(reduce(ready, { type: 'downloaded', info: { version: '0.3.0' } }), { state: 'ready', version: '0.3.0' });
});

test('reduce: hata duruma çevrilir, bilinmeyen olay durumu değiştirmez', () => {
  const s = reduce({ state: 'checking' }, { type: 'error', error: new Error('net::ERR_INTERNET_DISCONNECTED') });
  assert.equal(s.state, 'error');
  assert.match(s.message, /ulaşılamadı/);
  assert.equal(reduce(IDLE, { type: 'ne-bu' }), IDLE);
  assert.equal(reduce(IDLE, { type: 'error' }).message, 'Bilinmeyen hata');
});

test('errorMessage: bilinen hatalar kısa Türkçe iletiye çevrilir', () => {
  assert.match(errorMessage(new Error('getaddrinfo ENOTFOUND github.com')), /ulaşılamadı/);
  assert.match(errorMessage(Object.assign(new Error('boom'), { code: 'ETIMEDOUT' })), /ulaşılamadı/);
  assert.match(errorMessage(new Error('HttpError: 404 \n"method: GET url: https://github.com/x/y/releases.atom')), /sürüm bulunamadı/);
  assert.match(errorMessage(Object.assign(new Error('No published versions on GitHub'), { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' })), /sürüm bulunamadı/);
  assert.match(errorMessage(Object.assign(new Error('Cannot find latest.yml in the latest release artifacts'), { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' })), /sürüm bulunamadı/);
  assert.match(errorMessage(Object.assign(new Error('New version 2 is not signed by the application owner'), { code: 'ERR_UPDATER_INVALID_SIGNATURE' })), /imza/);
  assert.match(errorMessage(new Error('sha512 checksum mismatch, expected a, got b')), /bozuk/);
  assert.match(errorMessage(new Error("ENOENT: no such file or directory, open 'C:\\\\x\\\\resources\\\\app-update.yml'")), /güncelleme bilgisi yok/);
  assert.equal(errorMessage(new Error('Garip bir şey\nat x (y.js:1)')), 'Garip bir şey');
  assert.equal(errorMessage('düz metin'), 'düz metin');
  assert.equal(errorMessage(null), 'Bilinmeyen hata');
  assert.ok(errorMessage(new Error('x'.repeat(500))).length <= 160);
});

test('describe: her durumun metni', () => {
  assert.equal(describe(IDLE), '');
  assert.equal(describe({ state: 'checking' }), 'Denetleniyor…');
  assert.equal(describe({ state: 'none' }), 'Onedaisy Note güncel.');
  assert.equal(describe({ state: 'available', version: '0.2.0' }), 'Yeni sürüm 0.2.0 var.');
  assert.equal(describe({ state: 'downloading', version: '0.2.0', percent: 37 }), 'Sürüm 0.2.0 indiriliyor… %37');
  assert.match(describe({ state: 'ready', version: '0.2.0' }), /0\.2\.0 indirildi/);
  assert.equal(describe({ state: 'error', message: 'Olmadı.' }), 'Denetlenemedi: Olmadı.');
});
