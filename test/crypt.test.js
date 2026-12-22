import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { decryptNote, encryptNote, freshKey, isEncrypted, ITERATIONS, parsePayload, passwordKey } from '../shared/crypt.js';
import { MemoryFs } from '../shared/core/fs.js';
import { VaultCore } from '../shared/core/vault.js';
import { nodeFs } from '../electron/node-fs.js';

const SECRET = '---\ntags: [gizli]\n---\n# Çok gizli ığüşöç\n\n[[Hedef]] #etiket 🔒\n';

test('şifrele → çöz: metin aynen döner, dosyada düz metin yoktur', async () => {
  const key = await passwordKey('doğru parola');
  const file = await encryptNote(SECRET, key);
  assert.ok(isEncrypted(file));
  for (const w of ['gizli', 'Hedef', 'etiket']) assert.ok(!file.includes(w));
  assert.equal(await decryptNote(file, key), SECRET);
  assert.equal(await decryptNote(file.replace(/\n/g, '\r\n'), key), SECRET, 'CRLF çevrilse de açılır');
  for (const text of ['', '\uFEFFbom', 'x'.repeat(300_000)]) assert.equal(await decryptNote(await encryptNote(text, key), key), text);
});

test('en az 600 bin tur; tuz ve nonce her kayıtta değişir', async () => {
  assert.ok(ITERATIONS >= 600_000);
  const key = await passwordKey('p');
  const [a, b] = [parsePayload(await encryptNote('x', key)), parsePayload(await encryptNote('x', key))];
  assert.equal(a.iterations, ITERATIONS);
  assert.notDeepEqual(a.salt, b.salt);
  assert.notDeepEqual(a.nonce, b.nonce);
  const ready = await freshKey(key);
  assert.equal(await decryptNote(await encryptNote('y', key, ready), key), 'y');
});

test('parola Unicode biçiminden bağımsızdır (NFC), yanlış parola açık hata verir', async () => {
  const file = await encryptNote('x', await passwordKey('şifre'.normalize('NFD')));
  assert.equal(await decryptNote(file, await passwordKey('şifre'.normalize('NFC'))), 'x');
  await assert.rejects(decryptNote(file, await passwordKey('sifre')), (e) => e.code === 'password' && /Parola yanlış/.test(e.message));
});

test('başlık (AAD) ya da veri değişirse açılmaz; eksik, çakışmalı ve yeni sürüm dosyalar ayırt edilir', async () => {
  const key = await passwordKey('p');
  const file = await encryptNote('gizli', key);
  const code = (content) => decryptNote(content, key).then(() => 'açıldı', (e) => e.code);
  assert.equal(await code(file.replace(':600000:', ':600001:')), 'password');
  assert.equal(await code(file.replace(':600000:', ':1000:')), 'damaged');
  assert.equal(await code(file.replace(':600000:', ':99999999999:')), 'damaged');
  assert.equal(await code(file.replace('defter-enc:v1', 'defter-enc:v2')), 'version');
  const line = /defter-enc:\S+/.exec(file)[0];
  const last = line.lastIndexOf(':') + 1;
  assert.equal(await code(file.replace(line, line.slice(0, last) + (line[last] === 'A' ? 'B' : 'A') + line.slice(last + 1))), 'password');
  assert.equal(await code(file.replace(line, line.slice(0, -5))), 'damaged');
  assert.equal(await code(`<<<<<<< HEAD\n${line}\n=======\n${line}\n>>>>>>> b\n`), 'damaged');
});

test('isEncrypted sıradan notları şifreli saymaz', () => {
  for (const s of ['', '# Not', '---\ntags: a\n---\ndefter-enc:v1:x', 'defter-sifreli: 1\ndefter-enc:v1:x', '---\ndefter-sifreli: 1\n---\nmetin', '---\na: 1\n---\ndefter-sifreli: 1\ndefter-enc:v1:x']) assert.equal(isEncrypted(s), false, s);
});

const kinds = {
  bellek: async () => new MemoryFs(),
  disk: async () => nodeFs(await fs.mkdtemp(path.join(os.tmpdir(), 'defter-crypt-'))),
};
for (const [name, make] of Object.entries(kinds)) {
  test(`kasa (${name}): şifrelenen notun düz metni geçmişe, indekse ve diske girmez`, async () => {
    const files = await make();
    await files.writeText('Gizli.md', SECRET);
    await files.writeText('Hedef.md', 'hedef [[Gizli]]');
    const v = await new VaultCore({ fs: files, root: 'x', name: 'x' }).open();
    assert.equal(v.index.backlinks('Hedef.md').length, 1);
    const key = await passwordKey('p');
    const enc = await encryptNote(SECRET, key);
    await v.write('Gizli.md', enc);
    assert.equal(await v.read('Gizli.md'), enc);
    assert.deepEqual(await v.history.list('Gizli.md'), [], 'şifreleme anında düz metin geçmişe alınmaz');
    assert.deepEqual(v.index.backlinks('Hedef.md'), []);
    assert.deepEqual(v.index.search('çok'), []);
    assert.deepEqual(v.index.search('şifrelenmiştir'), []);
    const note = (await v.snapshot()).notes.find((n) => n.path === 'Gizli.md');
    assert.deepEqual([note.encrypted, note.tags], [true, []]);
    // Düz metinle üzerine yazma, özellik yazma reddedilir; şifreli dosya bozulmaz.
    await assert.rejects(v.write('Gizli.md', SECRET), /şifreli/);
    await assert.rejects(v.setProperty('Gizli.md', 'a', 1), /şifreli/);
    assert.equal(await v.read('Gizli.md'), enc);
    // Şifreli sürümler geçmişe şifreli olarak girer.
    const enc2 = await encryptNote('ikinci', key);
    await v.write('Gizli.md', enc2);
    const [old] = await v.history.list('Gizli.md');
    assert.equal(await v.history.read('Gizli.md', old.id), enc);
    await v.rename('Hedef.md', 'Yeni.md');
    assert.equal(await v.read('Gizli.md'), enc2, 'bağlantı güncelleme şifreli dosyaya dokunmaz');
    await v.rescan();
    assert.ok(v.index.notes.get('Gizli.md').encrypted);
    // Bilerek şifre kaldırma
    await v.write('Gizli.md', 'düz', { decrypt: true });
    assert.equal(await v.read('Gizli.md'), 'düz');
    assert.equal((await files.readdir('')).filter((e) => e.name.includes('defter-yeni')).length, 0);
    await v.close();
  });
}

test('yarıda kalan kayıt şifreli dosyayı yok etmez; artık geçici dosya açılışta toparlanır', async () => {
  const files = new MemoryFs();
  const v = await new VaultCore({ fs: files, root: 'x', name: 'x' }).open();
  const key = await passwordKey('p');
  const [a, b] = [await encryptNote('bir', key), await encryptNote('iki', key)];
  await v.write('G.md', a);
  // Disk doldu: geçici dosyaya yazılamıyor.
  const write = files.writeText.bind(files);
  files.writeText = async (p, t, o) => {
    if (p.includes('defter-yeni')) (await write(p, t.slice(0, 40), o), assert.fail('ENOSPC'));
    return write(p, t, o);
  };
  await assert.rejects(v.write('G.md', b), /ENOSPC/);
  assert.equal(await v.read('G.md'), a);
  // Sessizce eksik yazan dosya sistemi de yakalanır.
  files.writeText = (p, t, o) => write(p, p.includes('defter-yeni') ? t.slice(0, 40) : t, o);
  await assert.rejects(v.write('G.md', b), /doğrulanamadı/);
  assert.equal(await v.read('G.md'), a);
  files.writeText = write;
  // Var olan dosyanın üstüne adlandıramayan dosya sistemi (Android)
  const rename = files.rename.bind(files);
  files.rename = async (from, to) => ((await files.exists(to)) ? Promise.reject(new Error('hedef var')) : rename(from, to));
  await v.write('G.md', b);
  assert.equal(await v.read('G.md'), b);
  assert.deepEqual((await files.readdir('')).filter((e) => e.name.startsWith('.G')), []);
  files.rename = rename;
  // Hedef silinip yeniden adlandırma yapılamadan süreç ölmüş.
  await files.writeText('.G.md.defter-yeni', b);
  await files.remove('G.md');
  const again = await new VaultCore({ fs: files, root: 'x', name: 'x' }).open();
  assert.equal(await again.read('G.md'), b);
  // Yarım kalmış geçici dosya, asıl dosya dururken silinir.
  await files.writeText('.G.md.defter-yeni', 'yarım');
  await new VaultCore({ fs: files, root: 'x', name: 'x' }).open();
  assert.equal(await files.readText('G.md'), b);
  assert.equal(await files.exists('.G.md.defter-yeni'), false);
});
