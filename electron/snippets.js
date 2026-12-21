// CSS parçacıkları kasanın içinde, `.defter/snippets/` altındaki `.css` dosyalarıdır.
// Sayfanın güvenlik ilkesi özel şemalardan stil yüklemeye izin vermediği için metin IPC ile
// okunur ve arayüzde <style> öğesi olarak eklenir (hangileri etkin, arayüz karar verir).
import fs from 'node:fs/promises';
import path from 'node:path';

export const snippetDir = (root) => path.join(root, '.defter', 'snippets');

const MAX_SIZE = 1024 * 1024;

/** Kasadaki parçacıkları ada göre sıralı döndürür: { name, css }. Çok büyük ya da okunamayan dosyalar atlanır. */
export async function listSnippets(root) {
  const dir = snippetDir(root);
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isFile() || e.name.startsWith('.') || !/\.css$/i.test(e.name)) continue;
    try {
      const file = path.join(dir, e.name);
      if ((await fs.stat(file)).size > MAX_SIZE) continue;
      out.push({ name: e.name.replace(/\.css$/i, ''), css: await fs.readFile(file, 'utf8') });
    } catch {}
  }
  return out;
}
