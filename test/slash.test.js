import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterSlash, SLASH_COMMANDS, slashContext, slashEdit } from '../shared/slash.js';
import { setLang } from '../shared/i18n.js';

/** `|` ile gösterilen imleçte komutu uygular; sonuçta imleç (ya da seçim) yine `|` ile gösterilir. */
function run(id, marked, neighbours = {}) {
  const to = marked.indexOf('|');
  const line = marked.replace('|', '');
  const e = slashEdit({ id, line, from: slashContext(line.slice(0, to)).from, to, ...neighbours });
  return e.anchor === e.head
    ? e.insert.slice(0, e.anchor) + '|' + e.insert.slice(e.anchor)
    : e.insert.slice(0, e.anchor) + '<' + e.insert.slice(e.anchor, e.head) + '>' + e.insert.slice(e.head);
}

test('slashContext: satır başında ve boşluktan sonra açılır', () => {
  assert.deepEqual(slashContext('/'), { from: 0, query: '' });
  assert.deepEqual(slashContext('metin /baş'), { from: 6, query: 'baş' });
  assert.deepEqual(slashContext('- /başlık 1'), { from: 2, query: 'başlık 1' });
});

test('slashContext: adres, yol, kod, matematik ve etikette açılmaz', () => {
  for (const t of ['https:/', 'https://a', 'a/b', 've/veya', '/usr/bin', 'cd ~/x', '// not', '`a /', '[[Not /', '[x](a /', '<br /', '$a /', '$$a /', '/ ', '/a  ']) {
    assert.equal(slashContext(t), null, t);
  }
  for (const t of ['5$ /', '$x$ /', '`a` /', '[[Not]] /', '$5 ve /', '<b>x</b> /']) assert.ok(slashContext(t), t);
});

test('filterSlash: Türkçe ad, eş ad ve aksansız yazım', () => {
  const ids = (q) => filterSlash(q).map((c) => c.id);
  assert.deepEqual(ids('başlık'), ['h1', 'h2', 'h3', 'h4']);
  assert.deepEqual(ids('baslik 2'), ['h2']);
  assert.equal(ids('table')[0], 'table');
  assert.deepEqual(ids('tablo'), ['table', 'table-view']);
  assert.equal(ids('todo')[0], 'task');
  assert.equal(ids('İPUCU')[0], 'callout-tip');
  assert.equal(ids('gorsel')[0], 'image');
  assert.equal(ids('hr')[0], 'divider');
  assert.deepEqual(ids('usr'), []);
  assert.equal(ids('').length, SLASH_COMMANDS.length);
});

test('slashEdit: satır türü değişir', () => {
  assert.equal(run('h2', '/h2|'), '## |');
  assert.equal(run('h1', 'metin /h1|'), '# metin|');
  assert.equal(run('h1', '## eski /h1|'), '# eski|');
  assert.equal(run('task', '  - foo /g|'), '  - [ ] foo|');
  assert.equal(run('bullet', '- [ ] /m|'), '- |');
  assert.equal(run('ordered', 'bir /o| iki'), '1. bir | iki');
  assert.equal(run('quote', '/q|'), '> |');
});

test('slashEdit: blok boş satırın yerine, dolu satırın altına gelir', () => {
  assert.equal(run('code', '/k|'), '```\n|\n```');
  assert.equal(run('code', '/k|', { prev: 'üst', next: 'alt' }), '\n```\n|\n```\n');
  assert.equal(run('math', 'metin /m|'), 'metin\n\n$$\n|\n$$');
  assert.equal(run('divider', '/a|', { prev: 'metin' }), '\n---\n\n|');
  assert.equal(run('divider', '/a|', { next: 'metin' }), '---\n\n|');
  assert.equal(run('table', '/t|'), '| <Başlık 1> | Başlık 2 |\n| --- | --- |\n|  |  |\n|  |  |');
  assert.equal(run('code', '- madde /k|'), '- madde\n\n  ```\n  |\n  ```');
  assert.equal(run('code', '- /k|'), '```\n|\n```');
  assert.equal(run('table-view', '/t|', { starter: '```tablo\nkaynak: x\n```\n' }), '```tablo\nkaynak: x\n```\n\n|');
  assert.equal(slashEdit({ id: 'date', line: '/t', from: 0, to: 2 }), null);
});

test('İngilizce arayüzde adlar ve başlangıç içeriği çevrilir, Türkçe arama da çalışır', (t) => {
  t.after(() => setLang('tr'));
  setLang('en');
  const ids = (q) => filterSlash(q).map((c) => c.id);
  const byId = (id) => SLASH_COMMANDS.find((c) => c.id === id);
  assert.equal(byId('h1').label, 'Heading 1');
  assert.equal(byId('image').hint, 'choose file');
  for (const [q, id] of [['heading 2', 'h2'], ['baslik 2', 'h2'], ['image', 'image'], ['gorsel', 'image'], ['insert', 'template'], ['sablon', 'template'], ['tip', 'callout-tip'], ['ipucu', 'callout-tip'], ['gorev', 'task'], ['tablo g', 'table-view']]) {
    assert.equal(ids(q)[0], id, q);
  }
  assert.match(slashEdit({ id: 'table', line: '/', from: 0, to: 1 }).insert, /^\| Header 1 \| Header 2 \|/);
  // Ayrıştırılan yazım dile göre değişmez.
  assert.match(slashEdit({ id: 'callout', line: '/', from: 0, to: 1 }).insert, /^> \[!note\] /);
  setLang('tr');
  assert.equal(byId('h1').label, 'Başlık 1');
  assert.equal(ids('heading 2')[0], 'h2');
  assert.equal(ids('insert')[0], 'template');
});
