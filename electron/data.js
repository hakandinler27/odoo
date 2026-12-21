// Kasayla birlikte taşınan küçük arayüz verileri: `.defter/` altında, adı sabit listede olan JSON dosyaları.
// Arayüz keyfi bir yol veremez; yalnız aşağıdaki adlar okunup yazılabilir.
import fs from 'node:fs/promises';
import path from 'node:path';

export const DATA_FILES = ['bookmarks.json', 'workspaces.json'];
const MAX_SIZE = 2 * 1024 * 1024;

function dataFile(root, name) {
  if (!DATA_FILES.includes(name)) throw new Error(`Geçersiz veri dosyası: ${name}`);
  return path.join(root, '.defter', name);
}

/** Dosyanın içeriğini döndürür; dosya yoksa null. Bozuk dosya `.bak` olarak kenara alınır ve null döner. */
export async function readData(root, name) {
  const file = dataFile(root, name);
  let raw;
  try {
    if ((await fs.stat(file)).size > MAX_SIZE) throw new Error(`Dosya çok büyük: ${name}`);
    raw = await fs.readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  try {
    return JSON.parse(raw);
  } catch {
    await fs.rename(file, file + '.bak').catch(() => {});
    return null;
  }
}

/** Değeri JSON olarak yazar (önce geçici dosyaya, sonra yerine taşıyarak). */
export async function writeData(root, name, value) {
  const file = dataFile(root, name);
  const text = JSON.stringify(value ?? null, null, 2) + '\n';
  if (Buffer.byteLength(text) > MAX_SIZE) throw new Error(`Veri çok büyük: ${name}`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, text);
  await fs.rename(tmp, file);
}
