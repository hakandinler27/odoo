// "İçe aktar…": kaynağı kullanıcı sistem penceresinden seçer (arayüz yol veremez), dönüştürme işçide yapılır.
// Dosyalar önce kasadaki gizli .trash/ altında geçici bir klasöre yazılır (izleyici ve indeks görmez), iş bitince
// tek adımda hedef klasöre taşınır: iptal ya da hata kasada yarım içerik bırakmaz, var olan dosyaya dokunulmaz.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { commitStage, existingNames, FORMATS, freeTarget } from '../shared/import/index.js';
import { L } from '../shared/i18n.js';
import { startWorker } from './worker.js';

/** İçe aktarılan klasörü izleyiciyi beklemeden indekse alır (rapor hemen açılabilsin). */
async function indexTree(vault, dir) {
  for (const e of await vault.fs.readdir(dir)) {
    const rel = `${dir}/${e.name}`;
    if (e.isDir) await indexTree(vault, rel);
    else await vault.indexFile(rel).catch(() => {});
  }
}

const STAGE_ROOT = '.trash';

export function registerImportIpc({ ipcMain, dialog, BrowserWindow, requireVault }) {
  /** Pencere başına: seçilen kaynak ve süren iş. */
  const state = new Map();
  const of = (e) => {
    const id = e.sender.id;
    if (!state.has(id)) {
      state.set(id, { paths: null, job: null });
      e.sender.once('destroyed', () => {
        void state.get(id)?.job?.cancel();
        state.delete(id);
      });
    }
    return state.get(id);
  };
  const progressTo = (e) => (p) => !e.sender.isDestroyed() && e.sender.send('import:progress', p);
  const settings = (o) => ({ format: Object.hasOwn(FORMATS, o?.format) ? o.format : 'auto', options: { trashed: o?.trashed === true } });
  const names = (vault) => existingNames([...vault.index.allPaths()]);

  ipcMain.handle('import:choose', async (e, kind) => {
    requireVault();
    const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      title: L('İçe aktarılacak kaynağı seç'),
      properties: kind === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections'],
      filters: kind === 'folder' ? undefined : [{ name: L('Dışa aktarma dosyaları'), extensions: ['zip', 'enex', 'jex', 'bear2bk', 'bearbk', 'textpack', 'md', 'markdown', 'html', 'htm', 'txt'] }, { name: L('Bütün dosyalar'), extensions: ['*'] }],
    });
    if (res.canceled || !res.filePaths.length) return null;
    const s = of(e);
    s.paths = res.filePaths.slice(0, 500);
    const first = path.basename(s.paths[0]);
    return { name: s.paths.length > 1 ? L`${first} ve ${s.paths.length - 1} dosya daha` : first };
  });

  const start = (e, data) => {
    const s = of(e);
    if (!s.paths) throw new Error(L('Önce bir kaynak seç.'));
    if (s.job) throw new Error(L('Süren bir içe aktarma var.'));
    s.job = startWorker({ paths: s.paths, ...data }, { progress: progressTo(e) });
    const { job } = s;
    return job.promise.finally(() => {
      if (s.job === job) s.job = null;
    });
  };

  ipcMain.handle('import:preview', async (e, opts) => {
    const vault = requireVault();
    const result = await start(e, { cmd: 'preview', ...settings(opts) });
    const label = FORMATS[result.format].label.replace(/ ?\/ ?/g, ' ');
    return { ...result, target: await freeTarget(`${L('İçe aktarılanlar')}/${label}`, (p) => vault.fs.exists(p)) };
  });

  ipcMain.handle('import:run', async (e, opts) => {
    const vault = requireVault();
    const { fs } = vault;
    const target = await freeTarget(opts?.target, (p) => fs.exists(p));
    vault.check(target);
    const stage = `${STAGE_ROOT}/ice-aktarma-${randomUUID()}`;
    const source = of(e).paths?.map((p) => path.basename(p)).slice(0, 20).join(', ');
    try {
      const result = await start(e, { cmd: 'run', ...settings(opts), root: vault.root, target, stage, source, existing: names(vault) });
      await commitStage(fs, stage, target);
      await indexTree(vault, target);
      vault.notify(target);
      return { ...result, target, report: `${target}/${result.report}` };
    } finally {
      await fs.remove(stage).catch(() => {});
      // Bizim açtığımız boş .trash klasörü geride kalmasın.
      if (!(await fs.readdir(STAGE_ROOT).catch(() => [null])).length) await fs.remove(STAGE_ROOT).catch(() => {});
    }
  });

  ipcMain.handle('import:cancel', async (e) => {
    await of(e).job?.cancel();
  });
}
