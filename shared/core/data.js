// Kasayla birlikte taşınan küçük arayüz verileri: `.defter/` altında, adı sabit listede olan JSON dosyaları.
// Arayüz keyfi bir yol veremez; yalnız aşağıdaki adlar okunup yazılabilir.
// Node'a bağımlı değildir: diske kasa dosya sistemi arayüzüyle (shared/core/fs.js) dokunur.
import { L } from '../i18n.js';

export const DATA_FILES = ['bookmarks.json', 'workspaces.json', 'cards.json'];
const MAX_SIZE = 2 * 1024 * 1024;
/** Kart tekrarı kayıtları (kart başına ~250 bayt) büyük destelerde daha çok yer tutar. */
const maxSize = (name) => (name === 'cards.json' ? 32 * 1024 * 1024 : MAX_SIZE);

function dataFile(name) {
  if (!DATA_FILES.includes(name)) throw new Error(L`Geçersiz veri dosyası: ${name}`);
  return `.defter/${name}`;
}

/** Dosyanın içeriğini döndürür; dosya yoksa null. Bozuk dosya `.bak` olarak kenara alınır ve null döner. */
export async function readData(fs, name) {
  const file = dataFile(name);
  let raw;
  try {
    if ((await fs.stat(file)).size > maxSize(name)) throw new Error(L`Dosya çok büyük: ${name}`);
    raw = await fs.readText(file);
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

/** Değeri JSON olarak yazar (önce geçici dosyaya, sonra yerine taşıyarak). `tag`: geçici dosya adını ayırır (süreç kimliği). */
export async function writeData(fs, name, value, tag = 'w') {
  const file = dataFile(name);
  const text = JSON.stringify(value ?? null, null, 2) + '\n';
  if (new TextEncoder().encode(text).length > maxSize(name)) throw new Error(L`Veri çok büyük: ${name}`);
  await fs.mkdir('.defter');
  const tmp = `${file}.${tag}.tmp`;
  await fs.writeText(tmp, text);
  await fs.rename(tmp, file);
}
