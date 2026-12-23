// İçe aktarma ve web sayfası ayıklama işçisi (worker_threads): büyük arşivler ve düşmanca girdiler ana süreci
// (dolayısıyla pencereleri) dondurmasın. İptal ya da zaman aşımında iş parçacığı sonlandırılır.
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { extractPage } from '../shared/clip/extract.js';
import { L, setLang } from '../shared/i18n.js';
import { ImportError, runImport } from '../shared/import/index.js';
import { LIMITS } from '../shared/import/sources.js';
import { decodeHtml } from './safe-fetch.js';
import { nodeFs } from './node-fs.js';

const reader = (abs) => async () => {
  // Sembolik bağ izlenmez: klasördeki bir bağ kaynağın dışındaki bir dosyayı kasaya taşımasın.
  const handle = await fs.open(abs, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    return await handle.readFile();
  } finally {
    await handle.close();
  }
};

/** Klasördeki dosyalar (sembolik bağlar, gizli klasörler ve node_modules hariç). */
async function walk(root) {
  const out = [];
  const visit = async (dir, depth) => {
    if (depth > 40) return;
    for (const e of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) await visit(rel, depth + 1);
      else if (e.isFile()) {
        const abs = path.join(root, rel);
        const st = await fs.stat(abs);
        out.push({ path: rel, size: st.size, mtime: st.mtimeMs, read: reader(abs) });
        if (out.length > LIMITS.entries) throw new ImportError(L`Klasörde çok fazla dosya var (en çok ${LIMITS.entries}).`);
      }
    }
  };
  await visit('', 0);
  return out;
}

async function collect(paths) {
  const out = [];
  for (const p of paths) {
    const st = await fs.stat(p);
    if (st.isDirectory()) out.push(...(paths.length > 1 ? (await walk(p)).map((e) => ({ ...e, path: `${path.basename(p)}/${e.path}` })) : await walk(p)));
    else out.push({ path: path.basename(p).replace(/^\.+/, ''), size: st.size, mtime: st.mtimeMs, picked: true, read: () => fs.readFile(p) });
  }
  return out;
}

async function main({ cmd, ...job }) {
  if (cmd === 'clip') return extractPage(decodeHtml(job.bytes, job.charset), job.url);
  const inputs = await collect(job.paths);
  return runImport({ ...job, inputs, fs: cmd === 'run' ? nodeFs(job.root) : null, progress: (progress) => parentPort.postMessage({ progress }) });
}

setLang(workerData.lang); // İş parçacığı ana sürecin dilini bilmez.
main(workerData).then(
  (result) => parentPort.postMessage({ result }),
  (err) => parentPort.postMessage({ error: String(err?.code === 'ENOSPC' ? L('Diskte yer kalmadı.') : (err?.message ?? err)).slice(0, 500) }),
);
