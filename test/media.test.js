import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { serveFile } from '../electron/serve.js';
import { Vault } from '../electron/vault.js';
import { extensionOf, isMediaPath, isStreamedPath, mediaKind, mimeType, parseEmbedSize, parseRange, pdfPage } from '../shared/media.js';

test('uzantıdan tür', () => {
  for (const ext of ['mp3', 'wav', 'm4a', 'ogg', 'flac']) assert.equal(mediaKind(`ses/a.${ext}`), 'audio', ext);
  for (const ext of ['mp4', 'webm', 'ogv', 'mov', 'mkv']) assert.equal(mediaKind(`a.${ext}`), 'video', ext);
  for (const ext of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif']) assert.equal(mediaKind(`a.${ext}`), 'image', ext);
  assert.equal(mediaKind('Belge.PDF'), 'pdf');
  assert.equal(mediaKind('klasör.mp4/Not.md'), null);
  assert.equal(mediaKind('Not.md'), null);
  assert.equal(mediaKind('Pano.canvas'), null);
  assert.equal(mediaKind('uzantısız'), null);
  assert.equal(mediaKind('.mp4'), null); // gizli dosya, uzantı değil
  assert.equal(mediaKind('a.constructor'), null);
  assert.equal(mediaKind(''), null);
  assert.equal(extensionOf('a/b.c/Film.Son.MKV'), 'mkv');
  assert.equal(extensionOf('belge.pdf#page=2'), 'pdf');
  assert.equal(isMediaPath('a.png'), true);
  assert.equal(isMediaPath('a.txt'), false);
  assert.equal(isStreamedPath('a.png'), false);
  assert.equal(isStreamedPath('a.mp3'), true);
  assert.equal(isStreamedPath('a.pdf'), true);
});

test('MIME türü', () => {
  assert.equal(mimeType('/x/a.mp4'), 'video/mp4');
  assert.equal(mimeType('a.MP3'), 'audio/mpeg');
  assert.equal(mimeType('a.pdf'), 'application/pdf');
  assert.equal(mimeType('a.bilinmeyen'), 'application/octet-stream');
});

test('Range ayrıştırma', () => {
  assert.equal(parseRange(null, 1000), null);
  assert.equal(parseRange('', 1000), null);
  assert.deepEqual(parseRange('bytes=0-', 1000), { start: 0, end: 999 });
  assert.deepEqual(parseRange('bytes=0-0', 1000), { start: 0, end: 0 });
  assert.deepEqual(parseRange('bytes=200-299', 1000), { start: 200, end: 299 });
  assert.deepEqual(parseRange('bytes=900-5000', 1000), { start: 900, end: 999 }); // sona kırpılır
  assert.deepEqual(parseRange('bytes=999-', 1000), { start: 999, end: 999 });
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 }); // son 100 bayt
  assert.deepEqual(parseRange('bytes=-5000', 1000), { start: 0, end: 999 });
  assert.deepEqual(parseRange(' Bytes = 10 - 20 ', 1000), { start: 10, end: 20 });
  // Dosyanın dışı -> 416
  assert.equal(parseRange('bytes=1000-', 1000), 'unsatisfiable');
  assert.equal(parseRange('bytes=1000-2000', 1000), 'unsatisfiable');
  assert.equal(parseRange('bytes=-0', 1000), 'unsatisfiable');
  assert.equal(parseRange('bytes=0-', 0), 'unsatisfiable');
  assert.equal(parseRange('bytes=-10', 0), 'unsatisfiable');
  // Bozuk ya da desteklenmeyen biçim yok sayılır -> tüm dosya
  assert.equal(parseRange('bytes=-', 1000), null);
  assert.equal(parseRange('bytes=5-2', 1000), null);
  assert.equal(parseRange('bytes=a-b', 1000), null);
  assert.equal(parseRange('items=0-5', 1000), null);
  assert.equal(parseRange('bytes=0-1,5-6', 1000), null);
  assert.equal(parseRange('bytes=0-99999999999999999999', 1000), null);
  assert.equal(parseRange('bytes=0-', NaN), null);
});

test('gömme boyutu ve PDF sayfası', () => {
  assert.deepEqual(parseEmbedSize('400'), { width: 400, height: null });
  assert.deepEqual(parseEmbedSize(' 400x300 '), { width: 400, height: 300 });
  assert.equal(parseEmbedSize('Tanıtım videosu'), null);
  assert.equal(parseEmbedSize('0'), null);
  assert.equal(parseEmbedSize(''), null);
  assert.equal(parseEmbedSize(undefined), null);
  assert.equal(pdfPage('page=3'), 3);
  assert.equal(pdfPage('#page=12'), 12);
  assert.equal(pdfPage('zoom=50&page=4'), 4);
  assert.equal(pdfPage('page=0'), null);
  assert.equal(pdfPage('Başlık'), null);
  assert.equal(pdfPage('mypage=3'), null);
  assert.equal(pdfPage(''), null);
});

async function tmpFile(name, content) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-media-'));
  const abs = path.join(dir, name);
  await fs.writeFile(abs, content);
  return abs;
}
const req = (headers = {}, method = 'GET') => new Request('vault-file://v/klip.mp4', { headers, method });

test('dosya sunma: tam yanıt, 206 aralık, 416, HEAD, 404', async () => {
  const abs = await tmpFile('klip.mp4', '0123456789');

  const full = await serveFile(abs, req());
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-type'), 'video/mp4');
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  assert.equal(full.headers.get('content-length'), '10');
  assert.equal(full.headers.get('content-range'), null);
  assert.equal(await full.text(), '0123456789');

  const part = await serveFile(abs, req({ Range: 'bytes=2-5' }));
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(part.headers.get('content-length'), '4');
  assert.equal(await part.text(), '2345');

  const tail = await serveFile(abs, req({ Range: 'bytes=7-' }));
  assert.equal(tail.status, 206);
  assert.equal(tail.headers.get('content-range'), 'bytes 7-9/10');
  assert.equal(await tail.text(), '789');

  const suffix = await serveFile(abs, req({ Range: 'bytes=-3' }));
  assert.equal(suffix.headers.get('content-range'), 'bytes 7-9/10');
  assert.equal(await suffix.text(), '789');

  const first = await serveFile(abs, req({ Range: 'bytes=0-0' }));
  assert.equal(first.headers.get('content-length'), '1');
  assert.equal(await first.text(), '0');

  const out = await serveFile(abs, req({ Range: 'bytes=10-' }));
  assert.equal(out.status, 416);
  assert.equal(out.headers.get('content-range'), 'bytes */10');

  const head = await serveFile(abs, req({ Range: 'bytes=0-3' }, 'HEAD'));
  assert.equal(head.status, 206);
  assert.equal(head.headers.get('content-length'), '4');
  assert.equal(await head.text(), '');

  const bad = await serveFile(abs, req({ Range: 'bytes=x' }));
  assert.equal(bad.status, 200);
  assert.equal(await bad.text(), '0123456789');

  assert.equal((await serveFile(abs + '.yok', req())).status, 404);
  assert.equal((await serveFile(path.dirname(abs), req())).status, 404);

  const empty = await serveFile(await tmpFile('boş.mp3', ''), req());
  assert.equal(empty.status, 200);
  assert.equal(empty.headers.get('content-length'), '0');
  assert.equal(await empty.text(), '');
});

test('kasa: ek dosyalar ağaçta görünür ve ek olarak kaydedilir', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-'));
  await fs.mkdir(path.join(root, 'Ekler'));
  for (const f of ['Not.md', 'Ekler/klip.mp4', 'Ekler/ses.mp3', 'Ekler/belge.pdf', 'Ekler/resim.png', 'Ekler/veri.txt']) {
    await fs.writeFile(path.join(root, f), '');
  }
  const v = await new Vault(root).open({ watch: false });
  const tree = await v.tree();
  assert.deepEqual(
    tree[0].children.map((n) => [n.name, n.path]),
    [['belge.pdf', 'Ekler/belge.pdf'], ['klip.mp4', 'Ekler/klip.mp4'], ['resim.png', 'Ekler/resim.png'], ['ses.mp3', 'Ekler/ses.mp3']],
  );
  assert.equal(tree[1].name, 'Not');

  assert.equal(await v.saveAttachment('klip.mp4', Buffer.from('a')), 'Ekler/klip 1.mp4');
  assert.equal(await v.saveAttachment('Kayıt.M4A', Buffer.from('a')), 'Ekler/Kayıt.M4A');
  assert.equal(await v.saveAttachment('film.mkv', Buffer.from('a'), 'medya'), 'medya/film.mkv');
  assert.ok(v.index.files.has('medya/film.mkv'));
  await assert.rejects(v.saveAttachment('betik.exe', Buffer.from('a')), /Desteklenmeyen/);
  await assert.rejects(v.saveAttachment('not.md', Buffer.from('a')), /Desteklenmeyen/);
});
