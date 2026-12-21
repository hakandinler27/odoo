// CSS parçacıkları kasanın içinde, `.defter/snippets/` altındaki `.css` dosyalarıdır (mantık: shared/core/snippets.js).
// Sayfanın güvenlik ilkesi özel şemalardan stil yüklemeye izin vermediği için metin IPC ile
// okunur ve arayüzde <style> öğesi olarak eklenir (hangileri etkin, arayüz karar verir).
import path from 'node:path';
import * as core from '../shared/core/snippets.js';
import { nodeFs } from './node-fs.js';

export const snippetDir = (root) => path.join(root, '.defter', 'snippets');

/** Kasadaki parçacıkları ada göre sıralı döndürür: { name, css }. Çok büyük ya da okunamayan dosyalar atlanır. */
export const listSnippets = (root) => core.listSnippets(nodeFs(root));
