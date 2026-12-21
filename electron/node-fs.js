// Kasa dosya sistemi arayüzünün (shared/core/fs.js) Node uyarlaması: bir kök klasöre bağlı node:fs.
import fs from 'node:fs/promises';
import path from 'node:path';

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
    writeBytes: (p, bytes, opts) => fs.writeFile(abs(p), bytes, { flag: flag(opts) }),
    readdir: async (p) =>
      (await fs.readdir(abs(p), { withFileTypes: true })).map((e) => ({ name: e.name, isDir: e.isDirectory(), isFile: e.isFile() })),
    stat: async (p) => {
      const st = await fs.stat(abs(p));
      return { isDir: st.isDirectory(), isFile: st.isFile(), size: st.size, mtime: st.mtimeMs, ctime: st.birthtimeMs || st.ctimeMs };
    },
    mkdir: (p) => fs.mkdir(abs(p), { recursive: true }).then(() => {}),
    rename: (from, to) => fs.rename(abs(from), abs(to)),
    remove: (p) => fs.rm(abs(p), { recursive: true, force: true }),
    exists: (p) =>
      fs.access(abs(p)).then(
        () => true,
        () => false,
      ),
  };
}
