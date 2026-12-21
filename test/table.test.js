import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  deleteColumn,
  deleteRow,
  escapeCell,
  getCell,
  insertColumn,
  insertRow,
  parseTable,
  serializeTable,
  setAlign,
  setCell,
  splitRow,
} from '../shared/table.js';

const SRC = ['| Ad | Yaş | Not |', '|:---|---:|:-:|', '| Ali | 30 | a |', '| Ayşe | 4 | |'].join('\n');

test('splitRow kenar çizgilerini, kaçışları ve wiki bağlantılarını tanır', () => {
  assert.deepEqual(splitRow('| a | b |'), ['a', 'b']);
  assert.deepEqual(splitRow('a | b'), ['a', 'b']);
  assert.deepEqual(splitRow('| a \\| b | c |'), ['a | b', 'c']);
  assert.deepEqual(splitRow('| [[Not|ad]] | x |'), ['[[Not|ad]]', 'x']);
  assert.deepEqual(splitRow('| a | |'), ['a', '']);
  assert.deepEqual(splitRow('| a | b \\|'), ['a', 'b |']);
});

test('parseTable başlığı, hizalamayı ve satırları okur', () => {
  const t = parseTable(SRC);
  assert.deepEqual(t.head, ['Ad', 'Yaş', 'Not']);
  assert.deepEqual(t.align, ['left', 'right', 'center']);
  assert.deepEqual(t.rows, [['Ali', '30', 'a'], ['Ayşe', '4', '']]);
});

test('parseTable eksik hücreleri tamamlar, fazlaları atar', () => {
  const t = parseTable('| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |');
  assert.deepEqual(t.rows, [['1', ''], ['1', '2']]);
  assert.deepEqual(t.align, ['', '']);
});

test('parseTable tablo olmayan metinde null döner', () => {
  assert.equal(parseTable('| a | b |'), null);
  assert.equal(parseTable('| a | b |\n| c | d |'), null);
  assert.equal(parseTable(''), null);
});

test('serializeTable sütunları hizalar ve hizalama satırını korur', () => {
  assert.equal(
    serializeTable(parseTable(SRC)),
    ['| Ad   | Yaş | Not |', '| :--- | --: | :-: |', '| Ali  |  30 |  a  |', '| Ayşe |   4 |     |'].join('\n'),
  );
});

test('serializeTable çıktısı yeniden ayrıştırılınca aynı tabloyu verir', () => {
  const t = parseTable(SRC);
  const once = serializeTable(t);
  assert.deepEqual(parseTable(once), t);
  assert.equal(serializeTable(parseTable(once)), once);
});

test('hücredeki çizgiler kaçışlanır ve geri okunur', () => {
  assert.equal(escapeCell('a | b'), 'a \\| b');
  assert.equal(escapeCell('a \\| b'), 'a \\| b');
  assert.equal(escapeCell(' iki\nsatır '), 'iki satır');
  let t = parseTable('| a |\n|---|\n| x |');
  t = setCell(t, 1, 0, '[[Not|ad]] ve `a|b`');
  const out = serializeTable(t);
  assert.equal(out.split('\n')[2], '| [[Not\\|ad]] ve `a\\|b` |');
  assert.equal(getCell(parseTable(out), 1, 0), '[[Not|ad]] ve `a|b`');
});

test('setCell başlığı ve gövdeyi değiştirir, özgün tabloya dokunmaz', () => {
  const t = parseTable(SRC);
  const u = setCell(setCell(t, 0, 0, 'İsim'), 2, 2, 'yeni');
  assert.equal(getCell(u, 0, 0), 'İsim');
  assert.equal(getCell(u, 2, 2), 'yeni');
  assert.equal(getCell(t, 0, 0), 'Ad');
  assert.equal(getCell(t, 9, 9), '');
});

test('satır ekleme ve silme', () => {
  const t = parseTable(SRC);
  assert.deepEqual(insertRow(t, 1).rows, [['Ali', '30', 'a'], ['', '', ''], ['Ayşe', '4', '']]);
  assert.deepEqual(insertRow(t, 99).rows.at(-1), ['', '', '']);
  assert.deepEqual(deleteRow(t, 0).rows, [['Ayşe', '4', '']]);
  assert.deepEqual(deleteRow(t, 5).rows, t.rows);
});

test('sütun ekleme ve silme hizalamayı da taşır', () => {
  const t = parseTable(SRC);
  const added = insertColumn(t, 1);
  assert.deepEqual(added.head, ['Ad', '', 'Yaş', 'Not']);
  assert.deepEqual(added.align, ['left', '', 'right', 'center']);
  assert.deepEqual(added.rows[0], ['Ali', '', '30', 'a']);
  const removed = deleteColumn(t, 0);
  assert.deepEqual(removed.head, ['Yaş', 'Not']);
  assert.deepEqual(removed.align, ['right', 'center']);
  assert.deepEqual(removed.rows[1], ['4', '']);
  const one = parseTable('| a |\n|---|\n| 1 |');
  assert.deepEqual(deleteColumn(one, 0), one);
});

test('setAlign hizalama satırını günceller', () => {
  const t = setAlign(setAlign(parseTable(SRC), 0, 'center'), 1, '');
  assert.equal(serializeTable(t).split('\n')[1], '| :--: | --- | :-: |');
});

test('boş hücreli yeni tablo en az üç tire ile yazılır', () => {
  const t = insertRow(insertColumn(parseTable('| a |\n|-|'), 1), 0);
  assert.equal(serializeTable(t), ['| a   |     |', '| --- | --- |', '|     |     |'].join('\n'));
});
