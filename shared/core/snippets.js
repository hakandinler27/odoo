// CSS parçacıkları kasanın içinde, `.defter/snippets/` altındaki `.css` dosyalarıdır.
// Node'a bağımlı değildir: diske kasa dosya sistemi arayüzüyle (shared/core/fs.js) dokunur.

/** Kasa köküne göre parçacık klasörü. */
export const SNIPPET_DIR = '.defter/snippets';

const MAX_SIZE = 1024 * 1024;

/** Kasadaki parçacıkları ada göre sıralı döndürür: { name, css }. Çok büyük ya da okunamayan dosyalar atlanır. */
export async function listSnippets(fs) {
  const entries = await fs.readdir(SNIPPET_DIR).catch(() => []);
  const out = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isFile || e.name.startsWith('.') || !/\.css$/i.test(e.name)) continue;
    try {
      const file = `${SNIPPET_DIR}/${e.name}`;
      if ((await fs.stat(file)).size > MAX_SIZE) continue;
      out.push({ name: e.name.replace(/\.css$/i, ''), css: await fs.readText(file) });
    } catch {}
  }
  return out;
}
