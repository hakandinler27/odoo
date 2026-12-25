// Obsidian uyumluluk katmanının yan etkisiz parçaları ve ana süreçteki yol doğrulaması.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Text } from '@codemirror/state';
import { createObsidianBackend, listObsidianPlugins, pluginPath, readPluginData, serveObsidian, wrapCommonJs, writePluginData } from '../electron/obsidian.js';
import { Vault } from '../electron/vault.js';
import { clampPos, comparePos, offsetToPos, posToOffset, rangeToOffsets, textDoc, wordAt } from '../shared/obsidian/editor-pos.js';
import { buildFileCache, getAllTags, parseFrontMatterAliases, parseFrontMatterEntry, parseFrontMatterTags } from '../shared/obsidian/metadata.js';
import { moment } from '../shared/obsidian/moment.js';
import { NODE_MODULES, RequireError, resolveModule } from '../shared/obsidian/require.js';
import { compareVersions, debounce, getLinkpath, hotkeyToKeys, normalizePath, parseLinktext, stripHeadingForLink, validPluginId, vaultPath } from '../shared/obsidian/util.js';
import { editFrontmatter, parseYaml, readFrontmatter, stringifyYaml } from '../shared/obsidian/yaml.js';

// ---------- Editor konum hesapları ----------

const SAMPLE = 'ilk satır\n\nüçüncü: çğış\nson';

test('editor konumları: posToOffset / offsetToPos (düz metin ve CodeMirror Text aynı sonucu verir)', () => {
  for (const doc of [textDoc(SAMPLE), Text.of(SAMPLE.split('\n'))]) {
    assert.equal(doc.lines, 4);
    assert.equal(posToOffset(doc, { line: 0, ch: 0 }), 0);
    assert.equal(posToOffset(doc, { line: 0, ch: 4 }), 4);
    assert.equal(posToOffset(doc, { line: 1, ch: 0 }), 10);
    assert.equal(posToOffset(doc, { line: 2, ch: 3 }), 14);
    assert.equal(posToOffset(doc, { line: 3, ch: 3 }), SAMPLE.length);
    assert.deepEqual(offsetToPos(doc, 0), { line: 0, ch: 0 });
    assert.deepEqual(offsetToPos(doc, 9), { line: 0, ch: 9 });
    assert.deepEqual(offsetToPos(doc, 10), { line: 1, ch: 0 });
    assert.deepEqual(offsetToPos(doc, 11), { line: 2, ch: 0 });
    assert.deepEqual(offsetToPos(doc, SAMPLE.length), { line: 3, ch: 3 });
    // Gidiş-dönüş: her konum kendisine döner.
    for (let i = 0; i <= SAMPLE.length; i++) assert.equal(posToOffset(doc, offsetToPos(doc, i)), i);
  }
});

test('editor konumları: sınır dışı değerler belgeye çekilir', () => {
  const doc = textDoc(SAMPLE);
  assert.deepEqual(clampPos(doc, { line: -3, ch: 7 }), { line: 0, ch: 0 });
  assert.deepEqual(clampPos(doc, { line: 99, ch: 0 }), { line: 3, ch: 3 });
  assert.deepEqual(clampPos(doc, { line: 0, ch: 999 }), { line: 0, ch: 9 });
  assert.deepEqual(clampPos(doc, { line: 0, ch: Infinity }), { line: 0, ch: 9 });
  assert.deepEqual(clampPos(doc, { line: 1, ch: -2 }), { line: 1, ch: 0 });
  assert.deepEqual(clampPos(doc, { line: NaN, ch: NaN }), { line: 0, ch: 0 });
  assert.equal(posToOffset(doc, { line: 99, ch: 99 }), SAMPLE.length);
  assert.deepEqual(offsetToPos(doc, -5), { line: 0, ch: 0 });
  assert.deepEqual(offsetToPos(doc, 1e9), { line: 3, ch: 3 });
  const empty = textDoc('');
  assert.deepEqual(offsetToPos(empty, 0), { line: 0, ch: 0 });
  assert.equal(posToOffset(empty, { line: 0, ch: 5 }), 0);
});

test('editor konumları: aralık, karşılaştırma ve kelime', () => {
  const doc = textDoc(SAMPLE);
  assert.deepEqual(rangeToOffsets(doc, { line: 2, ch: 0 }, { line: 0, ch: 4 }), { from: 4, to: 11 }); // ters verilen aralık sıralanır
  assert.deepEqual(rangeToOffsets(doc, { line: 1, ch: 0 }), { from: 10, to: 10 });
  assert.equal(comparePos({ line: 0, ch: 5 }, { line: 1, ch: 0 }), -1);
  assert.equal(comparePos({ line: 1, ch: 2 }, { line: 1, ch: 2 }), 0);
  assert.equal(comparePos({ line: 1, ch: 3 }, { line: 1, ch: 2 }), 1);
  assert.deepEqual(wordAt(doc, { line: 2, ch: 10 }), { from: { line: 2, ch: 8 }, to: { line: 2, ch: 12 } }); // Türkçe harfler kelimedir
  assert.deepEqual(wordAt(doc, { line: 0, ch: 0 }), { from: { line: 0, ch: 0 }, to: { line: 0, ch: 3 } });
  assert.equal(wordAt(doc, { line: 1, ch: 0 }), null);
});

// ---------- yol yardımcıları ----------

test('normalizePath, vaultPath, bağlantı metni', () => {
  assert.equal(normalizePath('a\\b//c/'), 'a/b/c');
  assert.equal(normalizePath('/klasör/not.md'), 'klasör/not.md');
  assert.equal(normalizePath(''), '/');
  assert.equal(normalizePath('///'), '/');
  assert.equal(normalizePath('a\u00A0b.md'), 'a b.md');
  assert.equal(normalizePath('I\u0307stanbul.md'), 'İstanbul.md'); // NFC
  assert.equal(vaultPath('/'), '');
  assert.equal(vaultPath('a/b.md'), 'a/b.md');
  assert.throws(() => vaultPath('a/../b.md'));
  assert.throws(() => vaultPath('../x'));
  assert.deepEqual(parseLinktext('Not#Başlık'), { path: 'Not', subpath: '#Başlık' });
  assert.deepEqual(parseLinktext('Not#^blok|görünen'), { path: 'Not', subpath: '#^blok' });
  assert.deepEqual(parseLinktext('#Yalnız başlık'), { path: '', subpath: '#Yalnız başlık' });
  assert.deepEqual(parseLinktext('klasör/Not'), { path: 'klasör/Not', subpath: '' });
  assert.equal(getLinkpath('Not#Başlık|x'), 'Not');
  assert.equal(stripHeadingForLink('Bir: başlık [x] #y'), 'Bir başlık x y');
});

test('eklenti kimliği, kısayol çevirisi, sürüm karşılaştırma, debounce', async () => {
  for (const good of ['dataview', 'obsidian-git', 'my_plugin.2', 'A b']) assert.ok(validPluginId(good), good);
  for (const bad of ['', '.', '..', '.gizli', 'a/b', 'a\\b', 'a..b', '-x', 'a\0b', 'x'.repeat(121), 5, null]) assert.ok(!validPluginId(bad), String(bad));
  assert.equal(hotkeyToKeys({ modifiers: ['Mod', 'Shift'], key: 'k' }), 'Ctrl+Shift+K');
  assert.equal(hotkeyToKeys({ modifiers: ['Alt'], key: 'ArrowUp' }), 'Alt+ArrowUp');
  assert.equal(hotkeyToKeys({ modifiers: ['Ctrl', 'Meta', 'Alt'], key: 'b' }), 'Ctrl+Alt+B');
  assert.equal(hotkeyToKeys({ modifiers: ['Shift'], key: 'a' }), ''); // yazmayı engelleyecek kısayol atanmaz
  assert.equal(hotkeyToKeys({ modifiers: [], key: 'F5' }), '');
  assert.equal(hotkeyToKeys(null), '');
  assert.equal(compareVersions('1.4.0', '1.10'), -1);
  assert.equal(compareVersions('1.7.2', '1.7.2'), 0);
  assert.equal(compareVersions('2', '1.99.99'), 1);
  const calls = [];
  const d = debounce((x) => calls.push(x), 20, true);
  d(1);
  d(2);
  d(3);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(calls, [3]);
  d(4);
  d.cancel();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(calls, [3]);
  d(5);
  d.run();
  assert.deepEqual(calls, [3, 5]);
});

// ---------- require çözümleme ----------

test('require: sağlanan modüller verilir, Node modülleri açık bir hatayla reddedilir', () => {
  const obsidian = { Plugin: class {} };
  const state = { EditorState: 1 };
  const registry = { obsidian, '@codemirror/state': state };
  assert.equal(resolveModule('obsidian', registry), obsidian);
  assert.equal(resolveModule('@codemirror/state', registry), state);
  for (const name of ['fs', 'path', 'child_process', 'electron', 'node:fs', 'fs/promises', 'node:path', 'os', 'crypto', '@electron/remote', 'node:whatever']) {
    assert.throws(() => resolveModule(name, registry), (err) => err instanceof RequireError && err.kind === 'node' && err.module === name && /Onedaisy Note'ta desteklenmiyor/.test(err.message), name);
  }
  assert.throws(() => resolveModule('@codemirror/lint', registry), (err) => err instanceof RequireError && err.kind === 'missing' && /içermiyor/.test(err.message));
  assert.throws(() => resolveModule('lodash', registry), (err) => err instanceof RequireError && err.kind === 'missing' && /desteklenmiyor/.test(err.message));
  // Kayıt defterinin prototipindeki adlar modül sayılmaz.
  assert.throws(() => resolveModule('constructor', registry), RequireError);
  assert.throws(() => resolveModule('toString', registry), RequireError);
  assert.ok(NODE_MODULES.has('fs') && NODE_MODULES.has('electron'));
});

// ---------- YAML ----------

test('parseYaml: değer türleri, listeler, iç içe yapılar', () => {
  assert.deepEqual(parseYaml('a: 1\nb: metin\nc: true\nd: null\ne:\nf: "x: y"\ng: \'tek\'\'li\'\nh: 2024-01-05\ni: -3.5'), {
    a: 1, b: 'metin', c: true, d: null, e: null, f: 'x: y', g: "tek'li", h: '2024-01-05', i: -3.5,
  });
  assert.deepEqual(parseYaml('tags: [a, "b, c", 3]\nliste:\n  - x\n  - 2\nhizali:\n- p\n- q'), { tags: ['a', 'b, c', 3], liste: ['x', 2], hizali: ['p', 'q'] });
  assert.deepEqual(parseYaml('dis:\n  ic:\n    derin: 1\n  liste:\n    - ad: A\n      yas: 3\n    - ad: B\n# yorum\nson: evet'), {
    dis: { ic: { derin: 1 }, liste: [{ ad: 'A', yas: 3 }, { ad: 'B' }] }, son: 'evet',
  });
  assert.deepEqual(parseYaml('metin: |\n  bir\n  iki\nkatli: >-\n  uzun\n  satır'), { metin: 'bir\niki\n', katli: 'uzun satır' });
  assert.deepEqual(parseYaml('akis: {a: 1, b: [x, y]}'), { akis: { a: 1, b: ['x', 'y'] } });
  assert.deepEqual(parseYaml('- a\n- b: 1'), ['a', { b: 1 }]);
  assert.equal(parseYaml('42'), 42);
  assert.equal(parseYaml(''), null);
  assert.equal(parseYaml('# yalnız yorum'), null);
  assert.deepEqual(parseYaml('---\na: 1\n---\n'), { a: 1 });
});

test('stringifyYaml: gidiş-dönüş ve tırnaklama', () => {
  const data = { ad: 'Not', sayi: 3, dogru: false, bos: null, metin: 'true', iki: 'a: b', liste: ['x', 'y z', 5], ic: { derin: { a: 1 }, bosListe: [], l: [{ k: 1, m: 'n' }] }, cok: 'bir\niki' };
  const text = stringifyYaml(data);
  assert.deepEqual(parseYaml(text), data);
  assert.match(text, /^metin: "true"$/m); // metin olan "true" doğru/yanlışa dönmesin
  assert.match(text, /^iki: "a: b"$/m);
  assert.equal(stringifyYaml({}), '{}\n');
  assert.equal(stringifyYaml(null), '');
  assert.equal(stringifyYaml({ a: undefined, b: 1 }), 'b: 1\n');
});

test('frontmatter: okuma ve processFrontMatter düzenlemesi (dokunulmayan satırlar korunur)', () => {
  const note = '---\nbaşlık: Deneme   # yorum kalsın\ntags: [a, b]\nsayi: 1\n# ara yorum\n---\n# Gövde\n';
  assert.deepEqual(readFrontmatter(note), { başlık: 'Deneme', tags: ['a', 'b'], sayi: 1 });
  assert.equal(readFrontmatter('# yok'), null);
  const next = editFrontmatter(note, (fm) => {
    fm.sayi += 1;
    fm.yeni = ['x'];
    delete fm.tags;
  });
  assert.equal(next, '---\nbaşlık: Deneme   # yorum kalsın\nsayi: 2\n# ara yorum\nyeni:\n  - x\n---\n# Gövde\n');
  assert.equal(editFrontmatter(note, () => {}), note); // değişiklik yoksa metin aynen kalır
  assert.equal(editFrontmatter('gövde', (fm) => void (fm.a = 1)), '---\na: 1\n---\ngövde');
  assert.equal(editFrontmatter('gövde', () => {}), 'gövde');
  assert.equal(editFrontmatter('---\na: 1\n---\nx', (fm) => void delete fm.a), '---\n---\nx');
});

// ---------- metadata önbelleği ----------

test('buildFileCache: frontmatter, başlıklar, bağlantılar, gömmeler, etiketler, bölümler', () => {
  const text = [
    '---', 'tags: [a, b]', 'aliases: Takma', '---', '# Başlık', '', 'Bir [[Not#h|ad]] ve ![[img.png]] #etiket `[[kod]]`', 'devam ^blk1', '',
    '- [ ] görev [md](Diğer%20Not.md) [dış](https://example.com)', '  - [x] alt #t2', '', '```js', '[[x]] #y', '```', '> [!note] c', '> d', '', '## İki ##', '',
  ].join('\n');
  const c = buildFileCache(text);
  assert.deepEqual(c.frontmatter, { tags: ['a', 'b'], aliases: 'Takma' });
  assert.deepEqual(c.frontmatterPosition.end, { line: 3, col: 3, offset: 35 });
  assert.deepEqual(c.headings.map((h) => [h.heading, h.level, h.position.start.line]), [['Başlık', 1, 4], ['İki', 2, 18]]);
  assert.deepEqual(c.links.map((l) => [l.link, l.displayText, l.original]), [['Not#h', 'ad', '[[Not#h|ad]]'], ['Diğer Not.md', 'md', '[md](Diğer%20Not.md)']]);
  assert.deepEqual(c.embeds.map((l) => l.link), ['img.png']);
  assert.deepEqual(c.tags.map((t) => [t.tag, t.position.start.line]), [['#etiket', 6], ['#t2', 10]]); // kod içindekiler sayılmaz
  assert.deepEqual(c.sections.map((s) => s.type), ['yaml', 'heading', 'paragraph', 'list', 'code', 'callout', 'heading']);
  assert.deepEqual(c.listItems.map((i) => [i.position.start.line, i.parent, i.task]), [[9, -10, ' '], [10, 9, 'x']]);
  assert.deepEqual(Object.keys(c.blocks), ['blk1']);
  assert.equal(c.blocks.blk1.position.start.line, 6);
  // Konumlar kaynak metinle tutarlı.
  for (const l of [...c.links, ...c.embeds]) assert.equal(text.slice(l.position.start.offset, l.position.end.offset), l.original);
  for (const t of c.tags) assert.equal(text.slice(t.position.start.offset, t.position.end.offset), t.tag);
  assert.deepEqual(getAllTags(c), ['#a', '#b', '#etiket', '#t2']);
  assert.deepEqual(parseFrontMatterAliases(c.frontmatter), ['Takma']);
  assert.deepEqual(buildFileCache(''), {});
  assert.deepEqual(Object.keys(buildFileCache('düz metin')), ['sections']);
});

test('frontmatter yardımcıları', () => {
  assert.deepEqual(parseFrontMatterTags({ tags: 'a, #b c' }), ['#a', '#b', '#c']);
  assert.deepEqual(parseFrontMatterTags({ tag: ['x'] }), ['#x']);
  assert.equal(parseFrontMatterTags({}), null);
  assert.equal(parseFrontMatterTags(null), null);
  assert.deepEqual(parseFrontMatterAliases({ alias: 'Bir, İki' }), ['Bir', 'İki']);
  assert.equal(parseFrontMatterEntry({ Anahtar: 5 }, /^anahtar$/i), 5);
  assert.equal(parseFrontMatterEntry({ a: 1 }, 'b'), null);
  assert.equal(getAllTags(null), null);
});

// ---------- moment alt kümesi ----------

test('moment: biçimlendirme', () => {
  const d = moment('2024-03-05T14:07:09');
  assert.equal(d.format('YYYY-MM-DD HH:mm:ss'), '2024-03-05 14:07:09');
  assert.equal(d.format('YY M D H m s'), '24 3 5 14 7 9');
  assert.equal(d.format('dddd, MMMM Do YYYY, h:mm A'), 'Tuesday, March 5th 2024, 2:07 PM');
  assert.equal(d.format('ddd MMM [W]WW Q [yıl] YYYY'), 'Tue Mar W10 1 yıl 2024');
  assert.equal(d.format('DDD DDDD E'), '65 065 2');
  assert.equal(d.format('L LL LT'), '03/05/2024 March 5, 2024 2:07 PM');
  assert.equal(d.format('x'), String(d.valueOf()));
  assert.equal(moment('2021-01-01').format('GGGG-[W]WW'), '2020-W53');
  assert.equal(moment('2024-12-30').format('GGGG-[W]WW'), '2025-W01');
  assert.equal(d.clone().locale('tr').format('D MMMM YYYY dddd'), '5 Mart 2024 Salı');
  assert.equal(moment('x').format(), 'Invalid date');
  assert.match(d.format(), /^2024-03-05T14:07:09[+-]\d\d:\d\d$/);
});

test('moment: ayrıştırma', () => {
  assert.equal(moment('2024-03-05').format('YYYY-MM-DD HH:mm'), '2024-03-05 00:00');
  assert.equal(moment('2024-03-05 08:30').format('HH:mm'), '08:30');
  assert.equal(moment('2024-03-05T00:00:00Z').toISOString(), '2024-03-05T00:00:00.000Z');
  assert.equal(moment('05/03/2024 9:5', 'DD/MM/YYYY H:m').format('YYYY-MM-DD HH:mm'), '2024-03-05 09:05');
  assert.equal(moment('March 5, 2024', 'MMMM D, YYYY').format('YYYY-MM-DD'), '2024-03-05');
  assert.equal(moment('5.3.24', 'D.M.YY').format('YYYY-MM-DD'), '2024-03-05');
  assert.equal(moment('2024-03-05 2:07 PM', 'YYYY-MM-DD h:mm A').format('HH:mm'), '14:07');
  assert.equal(moment('2024-W10').format('YYYY-MM-DD'), '2024-03-04');
  assert.equal(moment('20240305', ['YYYY-MM-DD', 'YYYYMMDD']).format('YYYY-MM-DD'), '2024-03-05');
  assert.equal(moment('2024-02-30', 'YYYY-MM-DD').isValid(), false);
  assert.equal(moment('2024-13-01').isValid(), false);
  assert.equal(moment('2024-03-05 fazlası', 'YYYY-MM-DD', true).isValid(), false);
  assert.equal(moment('2024-03-05 fazlası', 'YYYY-MM-DD').isValid(), true);
  assert.equal(moment('saçma').isValid(), false);
  assert.equal(moment(null).isValid(), false);
  assert.equal(moment([2024, 2, 5]).format('YYYY-MM-DD'), '2024-03-05');
  assert.equal(moment(new Date(2024, 2, 5)).format('YYYY-MM-DD'), '2024-03-05');
  assert.equal(moment.unix(1709636829).valueOf(), 1709636829000);
  assert.ok(moment.isMoment(moment()) && !moment.isMoment(new Date()));
});

test('moment: toplama, başlangıç/bitiş, karşılaştırma, fark', () => {
  const f = (m) => m.format('YYYY-MM-DD HH:mm:ss');
  assert.equal(f(moment('2024-01-31').add(1, 'month')), '2024-02-29 00:00:00'); // ay sonu taşmaz
  assert.equal(f(moment('2024-02-29').add(1, 'year')), '2025-02-28 00:00:00');
  assert.equal(f(moment('2024-03-05').add(1, 'week').subtract(2, 'days')), '2024-03-10 00:00:00');
  assert.equal(f(moment('2024-03-05').add({ days: 1, hours: 2 })), '2024-03-06 02:00:00');
  assert.equal(f(moment('2024-03-05T10:20:30').startOf('day')), '2024-03-05 00:00:00');
  assert.equal(f(moment('2024-03-05T10:20:30').endOf('month')), '2024-03-31 23:59:59');
  assert.equal(f(moment('2024-03-05').startOf('isoWeek')), '2024-03-04 00:00:00');
  assert.equal(f(moment('2024-03-05').startOf('week')), '2024-03-03 00:00:00'); // en: hafta pazar başlar
  assert.equal(f(moment('2024-03-05').locale('tr').startOf('week')), '2024-03-04 00:00:00');
  assert.equal(f(moment('2024-05-17').startOf('quarter')), '2024-04-01 00:00:00');
  assert.equal(f(moment('2024-05-17').startOf('year')), '2024-01-01 00:00:00');
  const a = moment('2024-03-05T10:00');
  assert.ok(a.isBefore('2024-03-06') && a.isAfter('2024-03-04') && !a.isBefore('2024-03-05', 'day'));
  assert.ok(a.isSame('2024-03-05', 'day') && !a.isSame('2024-03-05') && a.isSame('2024-03-20', 'month'));
  assert.ok(a.isSameOrBefore('2024-03-05', 'day') && a.isSameOrAfter('2024-03-05T10:00') && a.isBetween('2024-03-01', '2024-03-31'));
  assert.equal(moment('2024-03-05').diff('2024-01-01', 'days'), 64);
  assert.equal(moment('2024-01-01').diff('2024-03-05', 'days'), -64);
  assert.equal(moment('2024-03-05').diff('2023-01-05', 'months'), 14);
  assert.equal(moment('2024-03-05').diff('2023-03-05', 'years'), 1);
  assert.equal(moment('2024-03-05T12:00').diff('2024-03-05T10:30', 'minutes'), 90);
  assert.equal(moment('2024-03-05T12:00').diff('2024-03-05T10:30', 'hours', true), 1.5);
  // Değiştiren işlemler nesneyi değiştirir; clone bağımsızdır.
  const m = moment('2024-03-05');
  const c = m.clone().add(1, 'day');
  assert.equal(m.format('DD'), '05');
  assert.equal(c.format('DD'), '06');
});

test('moment: alıcılar, hafta, süre, göreli zaman', () => {
  const d = moment('2024-03-05T14:07:09');
  assert.deepEqual([d.year(), d.month(), d.date(), d.day(), d.hour(), d.minute(), d.second()], [2024, 2, 5, 2, 14, 7, 9]);
  assert.deepEqual([d.isoWeek(), d.isoWeekday(), d.quarter(), d.daysInMonth(), d.dayOfYear(), d.isoWeekYear()], [10, 2, 1, 31, 65, 2024]);
  assert.equal(moment('2024-03-05').month(0).date(31).format('YYYY-MM-DD'), '2024-01-31');
  assert.equal(moment('2024-03-05').isoWeekday(7).format('YYYY-MM-DD'), '2024-03-10');
  assert.equal(moment('2024-03-05').set('year', 2020).get('year'), 2020);
  assert.equal(moment.duration(90, 'minutes').asHours(), 1.5);
  assert.equal(moment.duration({ hours: 1, minutes: 30 }).asMinutes(), 90);
  assert.equal(moment.duration(2, 'days').humanize(), '2 days');
  assert.equal(moment().subtract(3, 'hours').fromNow(), '3 hours ago');
  assert.equal(moment().add(2, 'days').fromNow(), 'in 2 days');
  assert.equal(moment().locale('tr').subtract(5, 'minutes').fromNow(), '5 dakika önce');
  assert.equal(moment.max(moment('2024-01-01'), moment('2024-06-01')).format('MM'), '06');
  assert.equal(moment.utc('2024-03-05T00:00:00Z').format('HH:mm Z'), '00:00 +00:00');
});

// ---------- ana süreç: eklenti klasörü ve data.json yolu ----------

async function makeVault(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-ob-'));
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  }
  return new Vault(root).open({ watch: false });
}
const MANIFEST = JSON.stringify({ id: 'ornek', name: 'Örnek', version: '1.0.0', author: 'Biri', description: 'd', minAppVersion: '1.0.0', isDesktopOnly: true, authorUrl: 'javascript:alert(1)' });

test('pluginPath: sonuç her zaman eklentinin kendi klasöründe kalır', () => {
  const root = path.resolve('/kasa');
  const dir = path.join(root, '.obsidian', 'plugins', 'ornek');
  assert.equal(pluginPath(root, 'ornek', 'data.json'), path.join(dir, 'data.json'));
  assert.equal(pluginPath(root, 'ornek'), dir);
  assert.equal(pluginPath(root, 'ornek', 'alt/dosya.txt'), path.join(dir, 'alt', 'dosya.txt'));
  for (const rel of ['../data.json', '../../x', 'alt/../../../x', '/etc/passwd', '..\\x', 'a\0b']) assert.throws(() => pluginPath(root, 'ornek', rel), /dışına|Geçersiz/, rel);
  for (const id of ['..', '.', '', 'a/b', '../ornek', '.gizli', 'a\\b', null, undefined, 5]) assert.throws(() => pluginPath(root, id, 'data.json'), /Geçersiz eklenti kimliği/, String(id));
  // Komşu klasör: "ornek2", "ornek"in içinde sayılmaz.
  assert.throws(() => pluginPath(root, 'ornek', '../ornek2/data.json'), /dışına/);
});

test('listeleme, data.json okuma/yazma ve CommonJS sarmalayıcı', async () => {
  const v = await makeVault({
    'Ana.md': '# Ana',
    '.obsidian/plugins/ornek/manifest.json': MANIFEST,
    '.obsidian/plugins/ornek/main.js': 'module.exports = 1;',
    '.obsidian/plugins/ornek/styles.css': '.x{}',
    '.obsidian/plugins/bozuk/manifest.json': '{bozuk',
    '.obsidian/plugins/ana-yok/manifest.json': '{"id":"ana-yok","name":"Ana yok"}',
    '.obsidian/plugins/manifestsiz/main.js': '1',
    '.obsidian/plugins/.gizli/manifest.json': '{}',
  });
  const list = await listObsidianPlugins(v.root);
  assert.deepEqual(list.map((p) => [p.id, p.error]), [['ana-yok', 'main.js yok'], ['bozuk', 'manifest.json okunamadı'], ['ornek', '']]);
  const info = list[2];
  assert.deepEqual(
    { name: info.name, version: info.version, author: info.author, authorUrl: info.authorUrl, min: info.minAppVersion, desktop: info.isDesktopOnly, css: info.css, manifestId: info.manifestId },
    { name: 'Örnek', version: '1.0.0', author: 'Biri', authorUrl: '', min: '1.0.0', desktop: true, css: '.x{}', manifestId: 'ornek' },
  );
  assert.deepEqual(await listObsidianPlugins(path.join(v.root, 'yok')), []);

  assert.equal(await readPluginData(v.root, 'ornek'), null);
  await writePluginData(v.root, 'ornek', '{"a":1}');
  assert.equal(await readPluginData(v.root, 'ornek'), '{"a":1}');
  assert.equal(await fs.readFile(path.join(v.root, '.obsidian/plugins/ornek/data.json'), 'utf8'), '{"a":1}');
  assert.deepEqual((await fs.readdir(path.join(v.root, '.obsidian/plugins/ornek'))).sort(), ['data.json', 'main.js', 'manifest.json', 'styles.css']); // geçici dosya kalmaz
  await assert.rejects(writePluginData(v.root, '../ornek', '{}'), /Geçersiz eklenti kimliği/);
  await assert.rejects(writePluginData(v.root, 'olmayan', '{}')); // klasörü olmayan eklentiye veri yazılmaz
  await assert.rejects(readPluginData(v.root, '..'), /Geçersiz eklenti kimliği/);

  const wrapped = wrapCommonJs('ornek', 'module.exports = 1;');
  const defined = [];
  new Function('window', wrapped)({ __defterObsidianDefine: (id, factory) => defined.push([id, factory]) });
  assert.equal(defined[0][0], 'ornek');
  const module = { exports: {} };
  defined[0][1](module, module.exports, () => {});
  assert.equal(module.exports, 1);
  new Function('window', wrapped)({}); // kayıt işlevi yoksa sessizce geçer
  // Son satırdaki yorum sarmalayıcıyı bozmaz.
  new Function('window', wrapCommonJs('x', 'var a = 1; //# sourceMappingURL=main.js.map'))({ __defterObsidianDefine: () => {} });

  const res = await serveObsidian(v.root, 'defter-plugin://o/ornek/main.js?v=1');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /__defterObsidianDefine.*"ornek"/);
  for (const url of ['defter-plugin://o/ornek/manifest.json', 'defter-plugin://o/..%2F..%2FAna.md/main.js', 'defter-plugin://o/olmayan/main.js', 'defter-plugin://o/ornek/alt/main.js']) {
    assert.equal((await serveObsidian(v.root, url)).status, 404, url);
  }
});

test('backend: adapter yolları kasada ya da eklentinin kendi klasöründe kalır; ağ yalnız etkin eklentilere ve https', async () => {
  const v = await makeVault({
    'Ana.md': '# Ana',
    'veri/a.json': '{}',
    '.defter/bookmarks.json': '[]',
    '.obsidian/plugins/ornek/manifest.json': MANIFEST,
    '.obsidian/plugins/diger/data.json': '{"gizli":1}',
  });
  const trashed = [];
  const fetched = [];
  const backend = createObsidianBackend({
    fetch: async (url, init) => (fetched.push([url, init.method]), new Response('tamam', { status: 201, headers: { 'x-a': 'b' } })),
    openPath: () => '',
    trashItem: async (p) => void trashed.push(p),
  });
  const call = (method, ...args) => Promise.resolve().then(() => backend.call(v, method, args));

  assert.equal(await call('fs.exists', 'ornek', 'Ana.md'), true);
  assert.equal(await call('fs.exists', 'ornek', 'yok.md'), false);
  assert.equal(await call('fs.read', 'ornek', 'veri/a.json'), '{}');
  assert.deepEqual(await call('fs.list', 'ornek', '/'), { files: ['Ana.md'], folders: ['veri'] }); // gizli klasörler listelenmez
  assert.equal((await call('fs.stat', 'ornek', 'veri')).type, 'folder');
  assert.equal(await call('fs.stat', 'ornek', 'yok'), null);
  await call('fs.write', 'ornek', 'veri/yeni/b.txt', 'içerik');
  assert.equal(await fs.readFile(path.join(v.root, 'veri/yeni/b.txt'), 'utf8'), 'içerik');
  await assert.rejects(call('fs.write', 'ornek', 'veri/yeni/b.txt', 'x', true), /EEXIST/); // exclusive
  await call('fs.write', 'ornek', 'veri/ikili.bin', new Uint8Array([1, 2, 3]).buffer);
  assert.deepEqual([...new Uint8Array(await call('fs.readBinary', 'ornek', 'veri/ikili.bin'))], [1, 2, 3]);
  // Eklentinin kendi klasörü
  await call('fs.write', 'ornek', '.obsidian/plugins/ornek/onbellek/x.txt', 'kendi');
  assert.equal(await call('fs.read', 'ornek', '.obsidian/plugins/ornek/onbellek/x.txt'), 'kendi');
  assert.deepEqual(await call('fs.list', 'ornek', '.obsidian/plugins/ornek'), { files: ['.obsidian/plugins/ornek/manifest.json'], folders: ['.obsidian/plugins/ornek/onbellek'] });
  // Dışarısı
  for (const rel of ['../dis.txt', '/etc/passwd/../x', '.obsidian/plugins/diger/data.json', '.obsidian/app.json', '.defter/bookmarks.json', '.git/config', 'veri/../../x', '.obsidian/plugins/ornek/../diger/data.json']) {
    await assert.rejects(call('fs.read', 'ornek', rel), /Geçersiz yol|Gizli yol|dışına/, rel);
    await assert.rejects(call('fs.write', 'ornek', rel, 'x'), /Geçersiz yol|Gizli yol|dışına/, rel);
  }
  await assert.rejects(call('fs.read', '', '.obsidian/plugins/ornek/manifest.json'), /Gizli yol/); // kimliksiz çağrı eklenti klasörüne giremez
  await assert.rejects(call('fs.read', '../x', '.obsidian/plugins/../x/a'), /Geçersiz yol/);
  await assert.rejects(call('fs.remove', 'ornek', '/'), /Kasa kökü silinemez/);
  await call('fs.remove', 'ornek', 'veri/a.json');
  assert.deepEqual(trashed, [path.join(v.root, 'veri', 'a.json')]); // silme çöp kutusuna gider

  await assert.rejects(call('yok'), /Bilinmeyen yöntem/);
  await assert.rejects(call('constructor'), /Bilinmeyen yöntem/);
  await assert.rejects(call('request', 'ornek', { url: 'https://example.com/' }), /yalnız etkin eklentilere/);
  await call('setEnabled', ['ornek', '../kotu', 7]);
  assert.ok(backend.isEnabled(v.root, 'ornek') && !backend.isEnabled(v.root, '../kotu') && !backend.isEnabled(v.root, 'diger'));
  await assert.rejects(call('request', 'diger', { url: 'https://example.com/' }), /yalnız etkin eklentilere/);
  for (const url of ['http://example.com/', 'file:///etc/passwd', 'ftp://x', 'saçma', 'vault-file://v/Ana.md']) await assert.rejects(call('request', 'ornek', { url }), /https|Geçersiz adres/, url);
  const res = await call('request', 'ornek', { url: 'https://example.com/a', method: 'post', body: 'x', contentType: 'text/plain' });
  assert.equal(res.status, 201);
  assert.equal(res.headers['x-a'], 'b');
  assert.equal(new TextDecoder().decode(res.body), 'tamam');
  assert.deepEqual(fetched, [['https://example.com/a', 'POST']]);
});
