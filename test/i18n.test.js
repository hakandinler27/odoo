import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { L, lang, setLang, validLang } from '../shared/i18n.js';
import { en, PARTS } from '../shared/i18n/en.js';

afterEach(() => setLang('tr'));

test('Türkçede kaynak metin aynen, değişkenler yerinde', () => {
  assert.equal(L('Yeni not'), 'Yeni not');
  assert.equal(L`${3} not: ${'{0}'}`, '3 not: {0}');
  assert.equal(L('Kapat@@bölme'), 'Kapat');
  assert.equal(L('constructor'), 'constructor');
});

test('dil doğrulanır, çevirisi olmayan metin Türkçe kalır', () => {
  assert.equal(validLang('xx'), 'en');
  assert.equal(validLang(undefined), 'en'); // Dil seçilmemişse İngilizce.
  assert.equal(validLang('tr'), 'tr');
  setLang('en');
  assert.equal(lang(), 'en');
  assert.equal(L('böyle bir metin yok@@x'), 'böyle bir metin yok');
  assert.equal(L('toString'), 'toString');
});

test('sözlük: parçalar çelişmez, yer tutucular kaynakla aynı', () => {
  const seen = new Map();
  for (const [name, part] of Object.entries(PARTS)) {
    for (const [key, value] of Object.entries(part)) {
      if (seen.has(key)) assert.equal(String(value), String(seen.get(key)), `"${key}" iki parçada farklı (${name})`);
      seen.set(key, value);
      if (typeof value !== 'string') continue;
      const holes = (s) => [...new Set(s.match(/\{\d+\}/g) ?? [])].sort().join();
      assert.equal(holes(value), holes(key), `yer tutucular: ${key}`);
    }
  }
  assert.ok(en);
});

test('arayüzdeki bütün metinler sarılı ve çevrili, sözlükte fazlalık yok', async () => {
  const { htmlKeys, report, uiFiles } = await import('../scripts/i18n-scan.js');
  assert.deepEqual(report(uiFiles()), { bare: [], missing: [], unused: [] });
  assert.deepEqual(htmlKeys().filter((k) => k !== 'Onedaisy Note' && !Object.hasOwn(en, k)), []);
});
