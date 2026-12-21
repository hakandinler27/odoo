import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanKey,
  convertProp,
  formatProp,
  frontmatterBlock,
  frontmatterChange,
  parseProps,
  serializeProps,
} from '../shared/props.js';
import { splitFrontmatter } from '../shared/links.js';

const one = (yaml) => parseProps(yaml)[0];
const apply = (text, c) => text.slice(0, c.from) + c.insert + text.slice(c.to);

test('skaler türleri çıkarılır', () => {
  assert.deepEqual(one('title: Merhaba dünya'), { key: 'title', type: 'text', value: 'Merhaba dünya', raw: 'title: Merhaba dünya' });
  assert.equal(one('n: 42').type, 'number');
  assert.equal(one('n: -3.5').value, -3.5);
  assert.equal(one('n: 1e3').value, 1000);
  assert.deepEqual([one('ok: true').type, one('ok: true').value], ['checkbox', true]);
  assert.equal(one('ok: False').value, false);
  assert.deepEqual([one('d: 2026-12-21').type, one('d: 2026-12-21').value], ['date', '2026-12-21']);
  assert.deepEqual([one('d: 2026-12-21T09:30:00').type, one('d: 2026-12-21T09:30:00').value], ['datetime', '2026-12-21T09:30:00']);
  assert.equal(one('d: 2026-12-21 09:30').value, '2026-12-21T09:30');
  assert.deepEqual([one('x:').type, one('x:').value], ['text', '']);
  assert.equal(one('x: null').value, '');
  assert.equal(one('x: ~').type, 'text');
});

test('metin olarak kalması gerekenler', () => {
  assert.equal(one('zip: 01234').type, 'text');
  assert.equal(one('t: 10:30').value, '10:30');
  assert.equal(one('v: 1.2.3').type, 'text');
  assert.equal(one('d: 2026-12-21T09:30:00+03:00').type, 'text');
  assert.equal(one('u: https://example.com/a?b=1').value, 'https://example.com/a?b=1');
});

test('tırnaklı metinler', () => {
  assert.deepEqual([one('a: "42"').type, one('a: "42"').value], ['text', '42']);
  assert.equal(one("a: 'true'").type, 'text');
  assert.equal(one('a: "bir \\"iki\\" \\\\ üç"').value, 'bir "iki" \\ üç');
  assert.equal(one("a: 'it''s'").value, "it's");
  assert.equal(one('a: "satır\\nsonu"').value, 'satır\nsonu');
  assert.equal(one('a: "[[Not]]"').value, '[[Not]]');
  // Bitmemiş tırnak, bilinmeyen kaçış, tırnaktan sonra yorum: dokunulmaz.
  assert.equal(one('a: "yarım').type, 'raw');
  assert.equal(one('a: "\\x41"').type, 'raw');
  assert.equal(one('a: "x" # yorum').type, 'raw');
});

test('satır içi ve blok listeler', () => {
  assert.deepEqual(one('k: [a, b, "c, d", \'e\']').value, ['a', 'b', 'c, d', 'e']);
  assert.equal(one('k: [a, b]').flow, true);
  assert.deepEqual([one('k: []').value, one('k: []').flow], [[], false]);
  const block = one('k:\n  - a\n  - "b: c"\n  - 3');
  assert.deepEqual([block.type, block.value, block.indent], ['list', ['a', 'b: c', '3'], '  ']);
  assert.deepEqual(one('k:\n- a\n- b').value, ['a', 'b']);
  assert.equal(one('k:\n- a\n- b').indent, '');
  assert.deepEqual(one('k:\n  - "[[Not]]"\n  - [[Öteki]]').type, 'raw');
});

test('tags ve aliases her zaman listedir', () => {
  assert.deepEqual(one('tags: a, #b c').value, ['a', 'b', 'c']);
  assert.deepEqual(one('tags: tek').value, ['tek']);
  assert.deepEqual(one('tags:').value, []);
  assert.deepEqual(one('tags: [#a, b]').value, ['a', 'b']);
  assert.deepEqual(one('tags:\n  - "#a"\n  - b/c').value, ['a', 'b/c']);
  assert.deepEqual(one('aliases: Takma Ad, virgüllü').value, ['Takma Ad, virgüllü']);
  assert.deepEqual(one('tags: 2024').value, ['2024']);
  assert.equal(one('tags: 2024').type, 'list');
});

test('karmaşık YAML ham kalır', () => {
  const yaml = [
    '# yorum',
    'meta:',
    '  yazar: Ada',
    '  yıl: 1843',
    'özet: |',
    '  çok satırlı',
    '  metin',
    'obj: {a: 1}',
    'ic: [[1, 2], 3]',
    'liste:',
    '  - ad: x',
    '    yaş: 3',
    'ref: &a deger',
    '',
    'son: 1',
  ].join('\n');
  const entries = parseProps(yaml);
  assert.deepEqual(
    entries.map((e) => [e.key, e.type]),
    [[null, 'raw'], ['meta', 'raw'], ['özet', 'raw'], ['obj', 'raw'], ['ic', 'raw'], ['liste', 'raw'], ['ref', 'raw'], [null, 'raw'], ['son', 'number']],
  );
  assert.equal(entries[1].raw, 'meta:\n  yazar: Ada\n  yıl: 1843');
  assert.equal(entries[1].value, 'yazar: Ada\n  yıl: 1843');
  assert.equal(serializeProps(entries), yaml);
});

test('dokunulmayan YAML bire bir geri yazılır', () => {
  const samples = [
    '',
    'a: 1',
    'a:   1   ',
    'a: "x"   # yorum\nb:   [ a ,b ]\n\n# son\n',
    'tags: [a, b]\naliases:\n- x\n- y\ndate: 2026-01-02\nok: TRUE\nn: +5\ns: \'tek\'',
    'k:\n\n  - a\n\n  - b\nz: 1',
    'garip satır\n  devam\n- öğe\nkey:value\n"tırnaklı": 1\n? karmaşık\n: anahtar',
    'a: |\n  x\n\n  y\nb: >-\n  z',
    'a: 1\r\nb: 2'.replace(/\r\n/g, '\n'),
  ];
  for (const yaml of samples) assert.equal(serializeProps(parseProps(yaml)), yaml);
});

test('değişen girdi yeniden yazılır, ötekiler korunur', () => {
  const entries = parseProps('# üst\na:   1\nmeta:\n  x: 1\nb: [x, y]\nc:\n    - p');
  entries[1] = { ...entries[1], value: 2, raw: null };
  entries[3] = { ...entries[3], value: ['x', 'y, z', 'true'], raw: null };
  entries[4] = { ...entries[4], value: ['p', 'q'], raw: null };
  assert.equal(serializeProps(entries), '# üst\na: 2\nmeta:\n  x: 1\nb: [x, "y, z", "true"]\nc:\n    - p\n    - q');
});

test('yazarken gerekli yerde tırnak', () => {
  const text = (value) => formatProp({ key: 'k', type: 'text', value, raw: null });
  assert.equal(text('düz metin'), 'k: düz metin');
  assert.equal(text(''), 'k:');
  assert.equal(text('42'), 'k: "42"');
  assert.equal(text('true'), 'k: "true"');
  assert.equal(text('null'), 'k: "null"');
  assert.equal(text('2026-12-21'), 'k: "2026-12-21"');
  assert.equal(text('a: b'), 'k: "a: b"');
  assert.equal(text('a #b'), 'k: "a #b"');
  assert.equal(text('#etiket'), 'k: "#etiket"');
  assert.equal(text('[[Not]]'), 'k: "[[Not]]"');
  assert.equal(text('- madde'), 'k: "- madde"');
  assert.equal(text(' boşluklu '), 'k: " boşluklu "');
  assert.equal(text('de "tırnak" \\ var'), 'k: de "tırnak" \\ var');
  assert.equal(text('"baştan'), 'k: "\\"baştan"');
  assert.equal(text('10:30'), 'k: 10:30');
  assert.equal(text('a,b'), 'k: a,b');
  // Yazılan her metin aynı metin olarak geri okunur.
  for (const v of ['42', 'true', 'a: b', '[[Not]]', ' x ', '"q"', "it's", 'a\\b', 'x\ny', '~', 'yes', '1e5', '- a', '2026-01-01 10:00', '{a}', 'a,b', '']) {
    const back = one(text(v));
    assert.deepEqual([back.type, back.value], ['text', v], v);
  }
  for (const flow of [true, false]) {
    const items = ['a', 'b, c', '[[Not]]', '42', 'x: y', '', "it's", 'true'];
    const back = one(formatProp({ key: 'k', type: 'list', value: items, raw: null, flow }));
    assert.deepEqual([back.type, back.value], ['list', items]);
  }
});

test('öteki türlerin yazımı', () => {
  const f = (type, value, extra = {}) => formatProp({ key: 'k', type, value, raw: null, ...extra });
  assert.equal(f('number', 3.5), 'k: 3.5');
  assert.equal(f('number', null), 'k:');
  assert.equal(f('checkbox', true), 'k: true');
  assert.equal(f('checkbox', false), 'k: false');
  assert.equal(f('date', '2026-12-21'), 'k: 2026-12-21');
  assert.equal(f('date', ''), 'k:');
  assert.equal(f('datetime', '2026-12-21T09:30'), 'k: 2026-12-21T09:30:00');
  assert.equal(f('datetime', '2026-12-21T09:30:15'), 'k: 2026-12-21T09:30:15');
  assert.equal(f('list', []), 'k: []');
  assert.equal(f('list', ['a', 'b']), 'k:\n  - a\n  - b');
  assert.equal(f('list', ['a', 'b'], { flow: true }), 'k: [a, b]');
  assert.equal(f('list', ['a'], { indent: '' }), 'k:\n- a');
});

test('tür dönüştürme', () => {
  const now = new Date(2026, 11, 21, 9, 5);
  const conv = (yaml, type) => {
    const next = convertProp(one(yaml), type, now);
    assert.equal(next.raw, null);
    return [next.value, formatProp(next)];
  };
  assert.deepEqual(conv('k: a, b', 'list'), [['a', 'b'], 'k:\n  - a\n  - b']);
  assert.deepEqual(conv('k: [a, b]', 'text'), ['a, b', 'k: a, b']);
  assert.deepEqual(conv('k: 12', 'text'), ['12', 'k: "12"']);
  assert.deepEqual(conv('k: "12"', 'number'), [12, 'k: 12']);
  assert.deepEqual(conv('k: abc', 'number'), [null, 'k:']);
  assert.deepEqual(conv('k: yes', 'checkbox'), [true, 'k: true']);
  assert.deepEqual(conv('k: abc', 'checkbox'), [false, 'k: false']);
  assert.deepEqual(conv('k: abc', 'date'), ['2026-12-21', 'k: 2026-12-21']);
  assert.deepEqual(conv('k: 2020-01-02T03:04:05', 'date'), ['2020-01-02', 'k: 2020-01-02']);
  assert.deepEqual(conv('k: 2020-01-02', 'datetime'), ['2020-01-02T00:00', 'k: 2020-01-02T00:00:00']);
  assert.deepEqual(conv('k: abc', 'datetime'), ['2026-12-21T09:05', 'k: 2026-12-21T09:05:00']);
  assert.deepEqual(conv('k: 2020-01-02T03:04:05', 'text'), ['2020-01-02 03:04:05', 'k: "2020-01-02 03:04:05"']);
});

test('anahtar temizleme', () => {
  assert.equal(cleanKey('  başlık  '), 'başlık');
  assert.equal(cleanKey('a: b'), 'a b');
  assert.equal(cleanKey('#x'), 'x');
  assert.equal(cleanKey('- x'), '');
  assert.equal(cleanKey(''), '');
  assert.equal(cleanKey('"x"'), '');
  assert.equal(one(cleanKey('iki kelime') + ': 1').key, 'iki kelime');
});

test('frontmatter bloğunun yeri', () => {
  assert.equal(frontmatterBlock('metin'), null);
  assert.equal(frontmatterBlock('---\na: 1\n'), null);
  assert.equal(frontmatterBlock('----\na: 1\n---\n'), null);
  assert.deepEqual(frontmatterBlock('---\na: 1\n---\ngövde'), { yaml: 'a: 1', from: 4, to: 9, end: 13 });
  assert.deepEqual(frontmatterBlock('---\n---\n'), { yaml: '', from: 4, to: 4, end: 8 });
  assert.deepEqual(frontmatterBlock('---\na: 1\n---'), { yaml: 'a: 1', from: 4, to: 9, end: 12 });
  assert.deepEqual(frontmatterBlock('---\r\na: 1\r\nb: 2\r\n---\r\nx'), { yaml: 'a: 1\nb: 2', from: 5, to: 17, end: 22 });
  // splitFrontmatter ile aynı sınır.
  for (const text of ['---\na: 1\n---\ngövde', '---\n---\n', '---\n\n---\nx', '--- \nk: v\n---  \n\ny', '---\nk: v\n--- x\n', 'x\n---\na: 1\n---']) {
    const block = frontmatterBlock(text);
    const fm = splitFrontmatter(text);
    assert.equal(block ? text.slice(block.end) : text, fm.body, JSON.stringify(text));
  }
});

test('frontmatter değişikliği en küçük aralığı yazar', () => {
  const text = '---\na: 1\nb: 2\n---\ngövde';
  const c = frontmatterChange(text, 'a: 1\nb: 3');
  assert.deepEqual(c, { from: 12, to: 13, insert: '3' });
  assert.equal(apply(text, c), '---\na: 1\nb: 3\n---\ngövde');
  assert.equal(apply('gövde', frontmatterChange('gövde', 'a: 1')), '---\na: 1\n---\ngövde');
  assert.equal(apply('gövde', frontmatterChange('gövde', '')), '---\n---\ngövde');
  assert.equal(apply('---\n---\nx', frontmatterChange('---\n---\nx', 'a: 1')), '---\na: 1\n---\nx');
  assert.equal(apply(text, frontmatterChange(text, '')), '---\n---\ngövde');
  const same = frontmatterChange(text, 'a: 1\nb: 2');
  assert.equal(same.insert, '');
  assert.equal(same.from, same.to);
});
