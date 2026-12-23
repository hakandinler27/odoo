// Kasa dosya sistemi arayüzünün (shared/core/fs.js) Node uyarlaması: bir kök klasöre bağlı node:fs.
import fs from 'node:fs/promises';
import path from 'node:path';

/** Windows'ta virüs tarayıcı ya da eşitleme istemcisi dosyayı kısa süre tutabilir: adlandırma birkaç kez denenir. */
async function retryBusy(run, tries = 5) {
  for (let i = 0; ; i++) {
    try {
      return await run();
    } catch (err) {
      if (process.platform !== 'win32' || i >= tries || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      await new Promise((r) => setTimeout(r, 50 * (i + 1)));
    }
  }
}

/** @returns {import('../shared/core/fs.js').VaultFs & { root: string }} */
export function nodeFs(root) {
  const base = path.resolve(root);
  const abs = (rel) => path.join(base, rel);
  const flag = (opts) => (opts?.exclusive ? 'wx' : 'w');
  return {
    root: base,
    readText: (p) => fs.readFile(abs(p), 'utf8'),
    readBytes: (p) => fs.readFile(abs(p)),
    writeText: (p, text, opts) => fs.writeFile(abs(p), text, { encoding: 'utf8', flag: flag(opts) }),
    // Aynı klasördeki geçici dosyaya yazıp diske indirir, sonra asıl adı verir: yarıda kalan kayıt eski dosyayı bozmaz.
    replaceText: async (p, text) => {
      const target = await fs.realpath(abs(p)).catch(() => abs(p)); // Sembolik bağlantının kendisi değişmesin.
      const temp = path.join(path.dirname(target), `.${path.basename(target)}.defter-yeni`);
      const mode = await fs.stat(target).then((st) => st.mode & 0o777, () => undefined);
      try {
        const file = await fs.open(temp, 'w', mode);
        try {
          await file.writeFile(text, 'utf8');
          await file.sync();
        } finally {
          await file.close();
        }
        await retryBusy(() => fs.rename(temp, target), 10);
      } catch (err) {
        await fs.rm(temp, { force: true }).catch(() => {});
        throw err;
      }
    },
    writeBytes: (p, bytes, opts) => fs.writeFile(abs(p), bytes, { flag: flag(opts) }),
    readdir: async (p) =>
      (await fs.readdir(abs(p), { withFileTypes: true })).map((e) => ({ name: e.name, isDir: e.isDirectory(), isFile: e.isFile() })),
    stat: async (p) => {
      const st = await fs.stat(abs(p));
      return { isDir: st.isDirectory(), isFile: st.isFile(), size: st.size, mtime: st.mtimeMs, ctime: st.birthtimeMs || st.ctimeMs };
    },
    mkdir: (p) => fs.mkdir(abs(p), { recursive: true }).then(() => {}),
    rename: (from, to) => retryBusy(() => fs.rename(abs(from), abs(to))),
    removeEmptyDir: (p) => fs.rmdir(abs(p)),
    /** Dosyanın içeriğini diske indirir (elektrik kesilirse yerine taşınan dosya boş kalmasın). */
    syncFile: async (p) => {
      const file = await fs.open(abs(p), 'r+');
      await file.sync().finally(() => file.close());
    },
    remove: (p) => fs.rm(abs(p), { recursive: true, force: true }),
    utimes: (p, ms) => fs.utimes(abs(p), new Date(ms), new Date(ms)),
    exists: (p) =>
      fs.access(abs(p)).then(
        () => true,
        () => false,
      ),
  };
}
