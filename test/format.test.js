import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isMarked, toggleMark } from '../shared/format.js';

/** Seçim `<…>` ile gösterilir. */
function run(marked, mark) {
  const from = marked.indexOf('<');
  const to = marked.lastIndexOf('>') - 1;
  const text = marked.slice(0, from) + marked.slice(from + 1, to + 1) + marked.slice(to + 2);
  const r = toggleMark(text, from, to, mark);
  let out = text;
  for (const c of [...r.changes].reverse()) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out.slice(0, r.from) + '<' + out.slice(r.from, r.to) + '>' + out.slice(r.to);
}

test('toggleMark: sarar ve geri alır', () => {
  assert.equal(run('a <bc> d', '**'), 'a **<bc>** d');
  assert.equal(run('a **<bc>** d', '**'), 'a <bc> d');
  assert.equal(run('a <**bc**> d', '**'), 'a <bc> d');
  assert.equal(run('<x>', '`'), '`<x>`');
  assert.equal(run('==<x>==', '=='), '<x>');
  assert.equal(run('~~<x>~~', '~~'), '<x>');
});

test('toggleMark: kalın ile italik karışmaz', () => {
  assert.equal(run('**<x>**', '*'), '***<x>***');
  assert.equal(run('***<x>***', '*'), '**<x>**');
  assert.equal(run('***<x>***', '**'), '*<x>*');
  assert.equal(run('*<x>*', '**'), '***<x>***');
});

test('toggleMark: kenar boşlukları ve blok işaretleri dışarıda kalır', () => {
  assert.equal(run('a< bc >d', '**'), 'a **<bc>** d');
  assert.equal(run('<# Başlık>', '**'), '# **<Başlık>**');
  assert.equal(run('<- [ ] bir\n\n  2. iki>', '**'), '- [ ] **<bir**\n\n  2. **iki>**');
  assert.equal(run('- [ ] **<bir**\n\n  2. **iki>**', '**'), '- [ ] <bir\n\n  2. iki>');
  assert.equal(run('< >', '**'), '< >');
});

test('isMarked', () => {
  assert.equal(isMarked('**a** b', 2, 3, '**'), true);
  assert.equal(isMarked('**a** b', 2, 7, '**'), false);
  assert.equal(isMarked('**a**', 2, 3, '*'), false);
});
