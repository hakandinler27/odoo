import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assign,
  buildTable,
  comboOf,
  conflictsFor,
  editorUse,
  findCommand,
  formatKeys,
  isAltGr,
  normalizeKeys,
  validateCombo,
} from '../shared/hotkeys.js';

const key = (k, mods = {}) => ({ key: k, ...mods });

test('normalizeKeys: sıra, büyük/küçük harf, takma adlar', () => {
  assert.equal(normalizeKeys('shift + ctrl + p'), 'Ctrl+Shift+P');
  assert.equal(normalizeKeys('Cmd+Alt+t'), 'Ctrl+Alt+T');
  assert.equal(normalizeKeys('Mod+Enter'), 'Ctrl+Enter');
  assert.equal(normalizeKeys('Alt+←'), 'Alt+ArrowLeft');
  assert.equal(normalizeKeys('alt+right'), 'Alt+ArrowRight');
  assert.equal(normalizeKeys('Ctrl+tab'), 'Ctrl+Tab');
  assert.equal(normalizeKeys('ctrl+,'), 'Ctrl+,');
  assert.equal(normalizeKeys('f5'), 'F5');
  assert.equal(normalizeKeys('Ctrl++'), 'Ctrl+Plus');
  assert.equal(normalizeKeys('Ctrl+Plus'), 'Ctrl+Plus');
  assert.equal(normalizeKeys('Ctrl+ı'), 'Ctrl+I');
  assert.equal(normalizeKeys(''), '');
  assert.equal(normalizeKeys('Ctrl+Shift'), '');
  assert.equal(normalizeKeys(undefined), '');
});

test('comboOf: olaydan bileşim', () => {
  assert.equal(comboOf(key('p', { ctrlKey: true })), 'Ctrl+P');
  assert.equal(comboOf(key('P', { ctrlKey: true, shiftKey: true })), 'Ctrl+Shift+P');
  assert.equal(comboOf(key('o', { metaKey: true })), 'Ctrl+O');
  assert.equal(comboOf(key('Tab', { ctrlKey: true, shiftKey: true })), 'Ctrl+Shift+Tab');
  assert.equal(comboOf(key('ArrowLeft', { altKey: true })), 'Alt+ArrowLeft');
  assert.equal(comboOf(key(',', { ctrlKey: true })), 'Ctrl+,');
  assert.equal(comboOf(key(' ', { ctrlKey: true })), 'Ctrl+Space');
  assert.equal(comboOf(key('+', { ctrlKey: true })), 'Ctrl+Plus');
  assert.equal(comboOf(key('F5')), 'F5');
  assert.equal(comboOf(key('a')), 'A');
  // Rakamlar Shift ile başka karakter üretse de yerlerine göre adlandırılır.
  assert.equal(comboOf({ key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+1');
  assert.equal(comboOf({ key: '1', code: 'Digit1' }), '1');
});

test('comboOf: yalnız değiştirici tuşlar bileşim değildir', () => {
  for (const k of ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Dead']) assert.equal(comboOf(key(k, { ctrlKey: true })), '');
});

test('isAltGr: AltGr ile yazılan karakterler', () => {
  assert.equal(isAltGr(key('@', { ctrlKey: true, altKey: true })), true);
  assert.equal(isAltGr(key('₺', { ctrlKey: true, altKey: true })), true);
  assert.equal(isAltGr(key('æ', { ctrlKey: true, altKey: true })), true);
  assert.equal(isAltGr(key('t', { ctrlKey: true, altKey: true })), false);
  assert.equal(isAltGr(key('t', { ctrlKey: true, altKey: true, getModifierState: (n) => n === 'AltGraph' })), true);
  assert.equal(isAltGr(key('ArrowLeft', { ctrlKey: true, altKey: true })), false);
  assert.equal(isAltGr(key('@', { altKey: true })), false);
  assert.equal(isAltGr(key('p', { ctrlKey: true })), false);
});

test('formatKeys: gösterim', () => {
  assert.equal(formatKeys('Alt+ArrowLeft'), 'Alt+←');
  assert.equal(formatKeys('Ctrl+Plus'), 'Ctrl++');
  assert.equal(formatKeys('Ctrl+Shift+P'), 'Ctrl+Shift+P');
  assert.equal(formatKeys(''), '');
});

test('validateCombo: ayrılmış ve değiştiricisiz bileşimler', () => {
  assert.equal(validateCombo('Ctrl+K'), null);
  assert.equal(validateCombo('Alt+1'), null);
  assert.equal(validateCombo('F5'), null);
  assert.equal(validateCombo('Shift+F5'), null);
  assert.equal(validateCombo('Ctrl+Tab'), null);
  assert.equal(validateCombo('K'), 'modifier');
  assert.equal(validateCombo('Shift+K'), 'modifier');
  assert.equal(validateCombo('Tab'), 'modifier');
  assert.equal(validateCombo(''), 'empty');
  for (const k of ['Ctrl+C', 'ctrl+v', 'Cmd+X', 'Ctrl+Z', 'Ctrl+A', 'Ctrl+Y', 'Ctrl+Shift+Z']) assert.equal(validateCombo(k), 'reserved', k);
});

test('editorUse: editör kısayolları', () => {
  assert.equal(editorUse('ctrl+f'), 'Notta bul');
  assert.equal(editorUse('Ctrl+K'), null);
});

const commands = [
  { id: 'new', keys: 'Ctrl+N' },
  { id: 'palette', keys: ['Ctrl+P', 'Ctrl+Shift+P'] },
  { id: 'back', keys: 'Alt+←' },
  { id: 'rename' },
  { id: 'plugin:x:stamp', keys: 'Ctrl+Alt+T' },
];

test('buildTable: varsayılanlar', () => {
  const table = buildTable(commands);
  assert.deepEqual(table[0], { id: 'new', keys: ['Ctrl+N'], defaults: ['Ctrl+N'], custom: false });
  assert.deepEqual(table[1].keys, ['Ctrl+P', 'Ctrl+Shift+P']);
  assert.deepEqual(table[2].keys, ['Alt+ArrowLeft']);
  assert.deepEqual(table[3], { id: 'rename', keys: [], defaults: [], custom: false });
});

test('buildTable: atama, kaldırma ve geçersiz atamalar', () => {
  const table = buildTable(commands, { new: 'ctrl+shift+n', palette: '', rename: 'F2', back: 'Ctrl+C', 'yok:komut': 'Ctrl+J' });
  const of = (id) => table.find((b) => b.id === id);
  assert.deepEqual(of('new'), { id: 'new', keys: ['Ctrl+Shift+N'], defaults: ['Ctrl+N'], custom: true });
  assert.deepEqual(of('palette'), { id: 'palette', keys: [], defaults: ['Ctrl+P', 'Ctrl+Shift+P'], custom: true });
  assert.deepEqual(of('rename'), { id: 'rename', keys: ['F2'], defaults: [], custom: true });
  // Ayrılmış bir bileşim elle yazılmış olsa bile uygulanmaz.
  assert.deepEqual(of('back'), { id: 'back', keys: ['Alt+ArrowLeft'], defaults: ['Alt+ArrowLeft'], custom: false });
  assert.equal(table.length, commands.length);
  // Varsayılanla aynı atama özel sayılmaz.
  assert.equal(buildTable(commands, { new: 'Ctrl+N', rename: '' }).some((b) => b.custom), false);
});

test('findCommand: varsayılanlar ve kullanıcı ataması önceliği', () => {
  const table = buildTable(commands);
  assert.equal(findCommand(table, 'Ctrl+N'), 'new');
  assert.equal(findCommand(table, 'Ctrl+Shift+P'), 'palette');
  assert.equal(findCommand(table, 'Alt+ArrowLeft'), 'back');
  assert.equal(findCommand(table, 'Ctrl+J'), null);
  assert.equal(findCommand(table, ''), null);
  // Eski kısayol bırakılır, yenisi çalışır.
  const moved = buildTable(commands, { new: 'Ctrl+J' });
  assert.equal(findCommand(moved, 'Ctrl+N'), null);
  assert.equal(findCommand(moved, 'Ctrl+J'), 'new');
  // Kullanıcının atadığı kısayol, aynı bileşimi kullanan varsayılanı ezer.
  const stolen = buildTable(commands, { rename: 'Ctrl+N' });
  assert.equal(findCommand(stolen, 'Ctrl+N'), 'rename');
  // Kaldırılan kısayol hiçbir şeyi tetiklemez.
  assert.equal(findCommand(buildTable(commands, { new: '' }), 'Ctrl+N'), null);
});

test('findCommand: AltGr basışları yalnız kullanıcı atamalarıyla eşleşir', () => {
  assert.equal(findCommand(buildTable(commands), 'Ctrl+Alt+T'), 'plugin:x:stamp');
  assert.equal(findCommand(buildTable(commands), 'Ctrl+Alt+T', true), null);
  const table = buildTable(commands, { rename: 'Ctrl+Alt+Q' });
  assert.equal(findCommand(table, 'Ctrl+Alt+Q', true), 'rename');
  assert.equal(findCommand(table, 'Ctrl+Alt+T', true), null);
});

test('conflictsFor: aynı bileşimi kullanan diğer komutlar', () => {
  const table = buildTable(commands, { rename: 'Ctrl+N' });
  assert.deepEqual(conflictsFor(table, 'rename', 'Ctrl+N'), ['new']);
  assert.deepEqual(conflictsFor(table, 'new', 'ctrl+n'), ['rename']);
  assert.deepEqual(conflictsFor(table, 'rename', 'Ctrl+P'), ['palette']);
  assert.deepEqual(conflictsFor(table, 'rename', 'Ctrl+J'), []);
  assert.deepEqual(conflictsFor(table, 'rename', ''), []);
});

test('assign: atama tablosunu günceller', () => {
  assert.deepEqual(assign(commands, {}, 'new', 'ctrl+j'), { new: 'Ctrl+J' });
  assert.deepEqual(assign(commands, { new: 'Ctrl+J' }, 'new', 'Ctrl+N'), {});
  assert.deepEqual(assign(commands, { new: 'Ctrl+J' }, 'new', null), {});
  assert.deepEqual(assign(commands, {}, 'new', ''), { new: '' });
  assert.deepEqual(assign(commands, { rename: 'F2' }, 'rename', ''), {});
  assert.deepEqual(assign(commands, { rename: 'F2' }, 'palette', 'Ctrl+P'), { rename: 'F2', palette: 'Ctrl+P' });
});
