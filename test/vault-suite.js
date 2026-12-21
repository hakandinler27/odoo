// Kasa sınamaları dosya sisteminden bağımsızdır: aynı takım masaüstünün node:fs uyarlamasıyla
// (test/vault.test.js) ve mobil sürümün örnek aldığı bellek içi dosya sistemiyle (test/core.test.js) koşar.
import assert from 'node:assert/strict';
import { test } from 'node:test';

/**
 * @param {string} label sınama adlarının öneki
 * @param {(files: Record<string, string>) => Promise<object>} makeVault açılmış kasa
 * @param {(v: object, rel: string) => Promise<string>} read dosyayı kasanın dışından (ham) okur
 */
export function vaultSuite(label, makeVault, read) {
  test(label + 'tarama, geri bağlantılar, arama ve graf', async () => {
    const v = await makeVault({
      'Ana.md': 'Merhaba [[Proje]] ve [[Olmayan]] #etiket',
      'işler/Proje.md': '# Proje\nelma armut\n[[Ana]]',
      '.gizli/x.md': '[[Ana]]',
      'img/a.png': '',
    });
    assert.deepEqual([...v.index.notes.keys()].sort(), ['Ana.md', 'işler/Proje.md']);
    assert.deepEqual(v.index.backlinks('işler/Proje.md'), [
      { path: 'Ana.md', lines: [{ line: 0, text: 'Merhaba [[Proje]] ve [[Olmayan]] #etiket' }] },
    ]);
    assert.deepEqual(v.index.outgoing('Ana.md'), [
      { target: 'Proje', path: 'işler/Proje.md' },
      { target: 'Olmayan', path: null },
    ]);
    assert.deepEqual(v.index.search('ARMUT'), [{ path: 'işler/Proje.md', hits: [{ line: 1, text: 'elma armut' }] }]);
    const g = v.index.graph();
    assert.equal(g.nodes.length, 3);
    assert.equal(g.edges.length, 3);
    const tree = await v.tree();
    assert.deepEqual(tree.map((n) => n.name), ['img', 'işler', 'Ana']);
  });

  test(label + 'yeniden adlandırma bağlantıları günceller', async () => {
    const v = await makeVault({
      'Ana.md': '[[Proje]] [[işler/Proje|p]] [[Başka]]',
      'işler/Proje.md': '[[Ana]]',
      'Başka.md': '',
    });
    await v.rename('işler/Proje.md', 'arşiv/Plan.md');
    assert.equal(await read(v, 'Ana.md'), '[[Plan]] [[arşiv/Plan|p]] [[Başka]]');
    assert.deepEqual(v.index.backlinks('arşiv/Plan.md').map((b) => b.path), ['Ana.md']);

    // Klasör taşıma: içindeki notlara giden yol biçimli bağlantılar güncellenir.
    await v.rename('arşiv', 'eski');
    assert.equal(await read(v, 'Ana.md'), '[[Plan]] [[eski/Plan|p]] [[Başka]]');
    assert.equal(await read(v, 'eski/Plan.md'), '[[Ana]]');
    await assert.rejects(v.rename('Ana.md', 'Başka.md'), /Zaten var/);
  });

  test(label + 'kasa dışına çıkan yollar reddedilir', async () => {
    const v = await makeVault({ 'a.md': '' });
    assert.throws(() => v.check('../x.md'), /Geçersiz yol/);
    assert.throws(() => v.check('.git/config'), /Gizli yol/);
    await assert.rejects(v.read('/etc/passwd'), /Geçersiz yol/);
    await assert.rejects(v.write('a/../../b.md', 'x'), /Geçersiz yol/);
    await assert.rejects(v.write('a.txt', 'x'));
    assert.equal(await v.create('yeni/b'), 'yeni/b.md');
    await v.write('yeni/b.md', 'içerik');
    assert.equal(await v.create('yeni/b.md', 'ezme'), 'yeni/b.md');
    assert.equal(await read(v, 'yeni/b.md'), 'içerik');
  });

  test(label + 'takma adla bağlantı yeniden adlandırmada korunur; ek dosyalar benzersiz adla kaydedilir', async () => {
    const v = await makeVault({
      'Ana.md': '[[Kısa]] [[Proje Planı]]',
      'Proje Planı.md': '---\naliases: [Kısa]\n---\nmetin',
    });
    assert.deepEqual(v.index.backlinks('Proje Planı.md').map((b) => b.path), ['Ana.md']);
    await v.rename('Proje Planı.md', 'Plan.md');
    assert.equal(await read(v, 'Ana.md'), '[[Kısa]] [[Plan]]');
    assert.equal((await v.snapshot()).notes.find((n) => n.path === 'Plan.md').aliases[0], 'Kısa');

    assert.equal(await v.saveAttachment('../../görsel.png', new TextEncoder().encode('a')), 'Ekler/görsel.png');
    assert.equal(await v.saveAttachment('görsel.png', new TextEncoder().encode('b')), 'Ekler/görsel 1.png');
    assert.equal(v.index.resolve('görsel 1.png'), 'Ekler/görsel 1.png');
    await assert.rejects(v.saveAttachment('betik.exe', new TextEncoder().encode('x')), /Desteklenmeyen/);
  });
}
