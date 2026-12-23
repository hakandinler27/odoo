// "İçe aktar…"ın mobil karşılığı: ana süreç ve işçi olmadığından dönüştürme uygulamanın içinde, araya soluklar
// konarak yapılır (shared/import/output.js: tick). Yalnız seçilen dosyalar; Android'de klasör seçimi yoktur.
import { L } from '../../shared/i18n.js';
import { commitStage, existingNames, FORMATS, freeTarget, runImport } from '../../shared/import/index.js';
import type { VaultCore } from '../../shared/core/vault.js';
import type { Api, ImportOptions } from '../types';
import { h } from '../ui';

const STAGE_ROOT = '.trash';
/** Telefonda arşivin tamamı belleğe alınır. */
const LIMITS = { archive: 300 * 1024 * 1024, total: 1024 * 1024 * 1024, file: 100 * 1024 * 1024 };

type ImportApi = Required<Pick<Api, 'importChoose' | 'importPreview' | 'importRun' | 'importCancel' | 'onImportProgress'>>;

export function mobileImporter(need: () => InstanceType<typeof VaultCore>, rescan: () => Promise<void>): ImportApi {
  let files: File[] = [];
  let cancelled = false;
  let busy = false;
  const listeners = new Set<(p: { done: number; total: number; label: string }) => void>();
  const progress = (p: { done: number; total: number; label: string }) => {
    if (cancelled) throw new Error(L('İptal edildi'));
    for (const cb of listeners) cb(p);
  };
  const inputs = () => files.map((f) => ({ path: f.name, size: f.size, mtime: f.lastModified, picked: true, read: async () => new Uint8Array(await f.arrayBuffer()) }));
  const once = async <T>(job: () => Promise<T>): Promise<T> => {
    if (busy) throw new Error(L('Süren bir içe aktarma var.'));
    if (!files.length) throw new Error(L('Önce bir kaynak seç.'));
    busy = true;
    cancelled = false;
    try {
      return await job();
    } finally {
      busy = false;
    }
  };
  const base = (o: ImportOptions) => ({ inputs: inputs(), format: o.format, options: { trashed: o.trashed === true }, limits: LIMITS, progress });

  return {
    importChoose: () =>
      new Promise((resolve) => {
        const input = h('input', { type: 'file', multiple: true, hidden: true });
        input.addEventListener('change', () => {
          input.remove();
          files = [...(input.files ?? [])];
          resolve(files.length ? { name: files.length > 1 ? L`${files[0].name} ve ${files.length - 1} dosya daha` : files[0].name } : null);
        });
        input.addEventListener('cancel', () => (input.remove(), resolve(null)));
        document.body.append(input);
        input.click();
      }),
    importPreview: (opts) =>
      once(async () => {
        const result = await runImport(base(opts) as never);
        const label = (FORMATS as Record<string, { label: string }>)[result.format].label.replace(/ ?\/ ?/g, ' ');
        return { ...result, target: await freeTarget(`${L('İçe aktarılanlar')}/${label}`, (p: string) => need().fs.exists(p)) } as never;
      }),
    importRun: (opts) =>
      once(async () => {
        const vault = need();
        const { fs } = vault;
        const target = vault.check(await freeTarget(opts.target, (p: string) => fs.exists(p)));
        const stage = `${STAGE_ROOT}/ice-aktarma-${Date.now()}`;
        try {
          const result = await runImport({ ...base(opts), fs, stage, target, source: files.map((f) => f.name).slice(0, 20).join(', '), existing: existingNames(vault.index.allPaths()) } as never);
          await commitStage(fs, stage, target);
          await rescan();
          return { ...result, target, report: `${target}/${result.report}` } as never;
        } finally {
          await fs.remove(stage).catch(() => {});
          if (!(await fs.readdir(STAGE_ROOT).catch(() => [null])).length) await fs.remove(STAGE_ROOT).catch(() => {});
        }
      }),
    async importCancel() {
      cancelled = true;
    },
    onImportProgress(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
