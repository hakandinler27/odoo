import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Vault } from '../electron/vault.js';
import { DEFAULT_TREE_SORT, isTreeSort, sortTree, TREE_SORTS } from '../shared/tree-sort.js';

const file = (name, mtime = 0, ctime = 0, dir = '') => ({ type: 'file', name, path: `${dir}${name}.md`, mtime, ctime });
const dir = (name, children = []) => ({ type: 'dir', name, path: name, children });
const names = (nodes) => nodes.map((n) => n.name);

test('sıralama seçenekleri', () => {
  assert.deepEqual(TREE_SORTS.map(([id]) => id), ['name-asc', 'name-desc', 'mtime-desc', 'mtime-asc', 'ctime-desc', 'ctime-asc']);
  assert.equal(DEFAULT_TREE_SORT, 'name-asc');
  assert.equal(isTreeSort('mtime-desc'), true);
  assert.equal(isTreeSort('boyut'), false);
  assert.equal(isTreeSort(null), false);
});

test('ada göre: Türkçe harf sırası ve sayısal karşılaştırma', () => {
  const tree = ['Zeytin', 'şeker', 'Not 10', 'ıhlamur', 'Çay', 'Not 2', 'cam', 'İğne', 'sabun', 'ödev', 'oda', 'Not 1'].map((n) => file(n));
  assert.deepEqual(names(sortTree(tree, 'name-asc')), ['cam', 'Çay', 'ıhlamur', 'İğne', 'Not 1', 'Not 2', 'Not 10', 'oda', 'ödev', 'sabun', 'şeker', 'Zeytin']);
  assert.deepEqual(names(sortTree(tree, 'name-desc')), ['Zeytin', 'şeker', 'sabun', 'ödev', 'oda', 'Not 10', 'Not 2', 'Not 1', 'İğne', 'ıhlamur', 'Çay', 'cam']);
  assert.deepEqual(names(sortTree(tree)), names(sortTree(tree, 'name-asc')));
  assert.deepEqual(names(sortTree(tree, 'geçersiz')), names(sortTree(tree, 'name-asc')));
});

test('klasörler her ölçütte önce gelir; tarihe göre sıralamada ada göre dizilir', () => {
  const tree = [file('b', 30, 1), dir('y'), file('a', 10, 3), dir('ç'), file('c', 20, 2), dir('z')];
  assert.deepEqual(names(sortTree(tree, 'name-asc')), ['ç', 'y', 'z', 'a', 'b', 'c']);
  assert.deepEqual(names(sortTree(tree, 'name-desc')), ['z', 'y', 'ç', 'c', 'b', 'a']);
  assert.deepEqual(names(sortTree(tree, 'mtime-desc')), ['ç', 'y', 'z', 'b', 'c', 'a']);
  assert.deepEqual(names(sortTree(tree, 'mtime-asc')), ['ç', 'y', 'z', 'a', 'c', 'b']);
  assert.deepEqual(names(sortTree(tree, 'ctime-desc')), ['ç', 'y', 'z', 'a', 'c', 'b']);
  assert.deepEqual(names(sortTree(tree, 'ctime-asc')), ['ç', 'y', 'z', 'b', 'c', 'a']);
});

test('eşit ve bilinmeyen zamanlar: eşitler ada göre, zamansızlar sonda', () => {
  const tree = [file('d'), file('b', 5), file('a', 5), { type: 'file', name: 'e', path: 'e.md' }, file('c', 9)];
  assert.deepEqual(names(sortTree(tree, 'mtime-desc')), ['c', 'a', 'b', 'd', 'e']);
  assert.deepEqual(names(sortTree(tree, 'mtime-asc')), ['a', 'b', 'c', 'd', 'e']);
});

test('iç içe klasörler de sıralanır; girdi değişmez', () => {
  const tree = [dir('k', [file('b', 1, 0, 'k/'), dir('alt'), file('a', 2, 0, 'k/')]), file('x')];
  const out = sortTree(tree, 'mtime-desc');
  assert.deepEqual(names(out[0].children), ['alt', 'a', 'b']);
  assert.deepEqual(names(tree[0].children), ['b', 'alt', 'a']);
  assert.notEqual(out[0], tree[0]);
});

test('kasa ağacı dosyalara mtime ve ctime ekler', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-sort-'));
  await fs.mkdir(path.join(root, 'klasör'));
  await fs.writeFile(path.join(root, 'Eski.md'), 'a');
  await fs.writeFile(path.join(root, 'klasör', 'Yeni.md'), 'b');
  await fs.writeFile(path.join(root, 'Pano.canvas'), '{}');
  await fs.utimes(path.join(root, 'Eski.md'), new Date(1e12), new Date(1e12));
  const tree = await new Vault(root).tree();
  assert.deepEqual(tree.map((n) => n.path), ['klasör', 'Eski.md', 'Pano.canvas']);
  const [folder, old, canvas] = tree;
  assert.equal(old.mtime, 1e12);
  assert.ok(old.ctime > 0 && canvas.mtime > 1e12 && canvas.ctime > 0);
  assert.equal('mtime' in folder, false);
  assert.ok(folder.children[0].mtime > 1e12);
  assert.deepEqual(names(sortTree(tree, 'mtime-asc')), ['klasör', 'Eski', 'Pano']);
  assert.deepEqual(names(sortTree(tree, 'mtime-desc')), ['klasör', 'Pano', 'Eski']);
});
