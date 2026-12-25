// Mobil arka uç: masaüstünde Electron ana sürecinin IPC ile verdiği `window.api` yüzeyinin (src/types.d.ts)
// aynısını, WebView'in içinde, shared/core üzerine kurar. Dosya izleyici yoktur: kasa kendi yazdığı her
// yolu kendisi duyurur (selfNotify); dışarıdan gelen değişiklikler için "Yenile" ve uygulamaya dönüş taraması vardır.
import { readData, writeData } from '../../shared/core/data.js';
import { createSamplePlugin, listPlugins, PLUGIN_DIR, readPluginFile } from '../../shared/core/plugins.js';
import { listSnippets, SNIPPET_DIR } from '../../shared/core/snippets.js';
import { TRASH_DIR, VaultCore } from '../../shared/core/vault.js';
import { exportVault, importVault } from '../../shared/core/zip.js';
import { L, lang } from '../../shared/i18n.js';
import { createDeviceReminders } from '../../shared/reminders.js';
import type { Api, DataFile, ReplaceNote, TableRow, VaultInfo } from '../types';
import { confirmDialog, h, openModal, promptText, toast } from '../ui';
import { setUrlMappers } from '../vault-url';
import { mobileGitHub } from './github';
import { mobileImporter } from './importer';
import type { OpenedVault, Platform } from './platform';

const LAST_VAULT = 'mobile:vault';
/** İlk açılıştaki kasa ve not adları: yalnız hiç kasa yokken, o anki dilde oluşturulur. */
const firstNames = () => (lang() === 'tr' ? { vault: 'Notlarım', note: 'Hoş geldin.md' } : { vault: 'My notes', note: 'Welcome.md' }); // i18n-ignore
const MAX_ATTACHMENT = 100 * 1024 * 1024;

const welcome = () => L(`# Hoş geldin

Bu, Onedaisy Note'un mobil sürümü. Notların düz Markdown dosyalarıdır ve bu cihazda, uygulamanın kendi deposunda durur.

- Sol üstteki düğme **dosyaları**, aramayı ve etiketleri açar; sağ üstteki **ana hattı** ve geri bağlantıları.
- **⋮** menüsünde komut paleti, hızlı geçiş, görünüm ve kasa işlemleri var.
- Bağlantı yazmak için \`[[\` yaz ya da klavyenin üstündeki araç çubuğunu kullan: [[İlk notum]]
- [ ] Bu kutuya dokun

## Notlarımı telefona nasıl alırım?

Bilgisayardaki kasa klasörünü zip yap, telefona gönder ve **⋮ → Kasalar → Zip'ten içe aktar** de.
Telefondaki notları bilgisayara almak için aynı pencerede **Zip olarak dışa aktar**.
`);

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const invalidName = (v: string) =>
  !v.trim() ? L('Bir ad yaz') : /[\\/:*?"<>|\n]/.test(v) || v.startsWith('.') ? L('Geçersiz karakter: \\ / : * ? " < > | (ad nokta ile başlayamaz)') : null;

/** Kullanıcıdan bir dosya seçmesini ister (sistem dosya seçicisi); vazgeçerse null. */
function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, hidden: true });
    input.addEventListener('change', () => (input.remove(), resolve(input.files?.[0] ?? null)));
    input.addEventListener('cancel', () => (input.remove(), resolve(null)));
    document.body.append(input);
    input.click();
  });
}

export interface MobileBackend {
  api: Api;
  /** İndeksi diskten baştan kurar (Yenile; uygulamaya dönüş). */
  rescan(): Promise<void>;
  /** Kasalar penceresi: kasa değiştirme, yeni kasa, zip içe/dışa aktarma. Ana uygulamanın "Kasayı değiştir" akışını tetikler. */
  platform: Platform;
}

export function createMobileBackend(platform: Platform): MobileBackend {
  let vault: InstanceType<typeof VaultCore> | null = null;
  let opened: OpenedVault | null = null;
  const changeListeners = new Set<(paths: string[]) => void>();
  // Eklenti modülleri için üretilen blob adresleri (yeniden yüklemede eskisi bırakılır).
  const pluginUrls = new Map<string, string>();

  const info = (): VaultInfo | null => (vault ? { root: vault.root, name: vault.name } : null);
  const need = () => {
    if (!vault) throw new Error(L('Açık kasa yok'));
    return vault;
  };

  async function open(name: string): Promise<VaultInfo> {
    const next = await platform.openVault(name);
    const core = await new VaultCore({ fs: next.fs, root: next.root, name, selfNotify: true }).open();
    await vault?.close();
    opened?.dispose?.();
    vault = core;
    opened = next;
    core.on('changed', (paths: string[]) => {
      for (const cb of changeListeners) cb(paths);
    });
    localStorage.setItem(LAST_VAULT, name);
    return info()!;
  }

  setUrlMappers({
    file: (path) => opened?.fileUrl(path) ?? 'about:blank#yok',
    // Eklenti kodu dosyadan okunup blob adresinden ES modülü olarak yüklenir. Tek dosyalık eklentiler ve
    // `main.js` çalışır; eklentinin kendi klasöründen göreli `import` yapması mobilde desteklenmez.
    async plugin(entry) {
      const file = await readPluginFile(need().fs, entry);
      if (!file) throw new Error(L`Eklenti dosyası okunamadı: ${entry}`);
      const old = pluginUrls.get(entry);
      if (old) URL.revokeObjectURL(old);
      const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: 'text/javascript' }));
      pluginUrls.set(entry, url);
      return url;
    },
  });

  async function rescan() {
    await vault?.rescan();
  }

  // ---------- Kasalar penceresi ----------

  async function exportZip() {
    const v = need();
    toast(L('Kasa zip dosyasına yazılıyor…'));
    const bytes = await exportVault(v.fs);
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await platform.saveFile(`${v.name} ${stamp}.zip`, bytes, 'application/zip');
  }

  /** Zip'i seçilen ada sahip kasaya açar; kasanın adını döndürür (vazgeçilirse null). */
  async function importZip(existing: string[]): Promise<string | null> {
    const file = await pickFile('.zip,application/zip,application/x-zip-compressed');
    if (!file) return null;
    const suggested = file.name.replace(/\.zip$/i, '').replace(/\s+\d{4}-\d\d-\d\d$/, '').replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Kasa';
    const name = (await promptText(L('İçe aktarılacak kasanın adı (var olan bir kasa adı verirsen onunla birleştirilir)'), suggested, invalidName))?.trim();
    if (!name) return null;
    if (existing.includes(name)) {
      const ok = await confirmDialog(
        L`“${name}” kasası zaten var. Zip'teki dosyalar bu kasaya eklenecek; aynı adlı dosyaların üzerine yazılacak (üzerine yazılan notların eski hâli Dosya kurtarma'da durmaz). Devam edilsin mi?`,
        L('Birleştir'),
      );
      if (!ok) return null;
    }
    toast(L('Zip açılıyor…'));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const target = name === vault?.name ? opened! : await platform.openVault(name);
    try {
      const res = await importVault(target.fs, bytes);
      toast(res.skipped ? L`${res.files} dosya içe aktarıldı (${res.skipped} gizli/geçersiz yol atlandı).` : L`${res.files} dosya içe aktarıldı.`);
    } finally {
      if (target !== opened) target.dispose?.();
    }
    return name;
  }

  function vaultDialog(): Promise<VaultInfo | null> {
    return new Promise((resolve) => {
      let close = () => {};
      const finish = (value: VaultInfo | null) => (close(), resolve(value));
      const fail = (err: unknown) => toast(message(err), 'error');
      const list = h('div', { className: 'list vault-list' });
      const draw = async () => {
        const names = await platform.listVaults();
        list.replaceChildren(
          ...names.map((name) => {
            const current = name === vault?.name;
            const row = h(
              'div',
              { className: 'row' + (current ? ' sel' : ''), onclick: () => (current ? finish(null) : void open(name).then(finish, fail)) },
              h('span', {}, name),
              h('span', { className: 'dir' }, current ? L('açık@@kasa') : ''),
            );
            if (!current) {
              row.append(
                h(
                  'button',
                  {
                    className: 'vault-del',
                    title: L('Kasayı sil'),
                    onclick: async (e: MouseEvent) => {
                      e.stopPropagation();
                      if (!(await confirmDialog(L`“${name}” kasası ve içindeki bütün notlar bu cihazdan kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`, L('Kalıcı olarak sil')))) return;
                      await Promise.resolve().then(() => (github.forget(name), platform.deleteVault(name))).catch(fail);
                      void draw();
                    },
                  },
                  L('Sil'),
                ),
              );
            }
            return row;
          }),
        );
        return names;
      };
      const action = (label: string, run: () => unknown) =>
        h('button', { onclick: () => void Promise.resolve().then(run).catch(fail) }, label);
      close = openModal(
        () =>
          h(
            'div',
            { className: 'modal vaults' },
            h('h4', {}, L('Kasalar')),
            list,
            h(
              'div',
              { className: 'vault-actions' },
              action(L('Yeni kasa'), async () => {
                const name = (await promptText(L('Yeni kasanın adı'), '', (v) => invalidName(v)))?.trim();
                if (name) finish(await open(name));
              }),
              action(L("Zip'ten içe aktar"), async () => {
                const name = await importZip(await platform.listVaults());
                if (!name) return;
                if (name === vault?.name) {
                  await rescan();
                  finish(null);
                } else finish(await open(name));
              }),
              action(L('Zip olarak dışa aktar'), exportZip),
              action(L('Yenile'), async () => {
                await rescan();
                toast(L('Kasa yeniden tarandı.'));
                finish(null);
              }),
            ),
            h('p', { className: 'vault-note' }, platform.storageNote),
          ),
        () => resolve(null),
      );
      void draw().catch(fail);
    });
  }

  // ---------- window.api ----------

  const noop = () => () => {};
  const github = mobileGitHub(platform, need);

  const impl: { [K in keyof Api]?: Api[K] } = {
    async getVault() {
      if (vault) return info();
      const names = await platform.listVaults();
      const last = localStorage.getItem(LAST_VAULT);
      if (last && names.includes(last)) return open(last);
      if (names.length) return open(names[0]);
      // İlk açılış: karşılama notuyla hazır bir kasa.
      const starter = firstNames();
      const first = await open(starter.vault);
      await need().create(starter.note, welcome());
      // Karşılama notu açık gelsin (src/main.ts önceki oturumun sekmelerini bu anahtardan okur).
      localStorage.setItem('tabs:' + first.root, JSON.stringify({ paths: [starter.note], active: 0 }));
      return first;
    },
    chooseVault: vaultDialog,
    snapshot: () => need().snapshot(),
    readNote: (rel) => need().read(rel),
    // Kopya döner: PDF.js baytları çalışana devreder, kasanın bellekteki kopyası bozulmasın.
    readBytes: async (rel) => new Uint8Array(await need().fs.readBytes(need().check(String(rel)))),
    writeNote: (rel, content, opts) => need().write(rel, String(content), { decrypt: opts?.decrypt === true }),
    createNote: (rel, content) => need().create(rel, content ?? ''),
    createFolder: (rel) => need().mkdir(rel),
    async saveAttachment(name, bytes, dir) {
      const data = new Uint8Array(bytes);
      if (data.length > MAX_ATTACHMENT) throw new Error(L('Dosya çok büyük (mobilde en çok 100 MB)'));
      const folder = typeof dir === 'string' ? dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim() : '';
      return need().saveAttachment(name, data, folder || undefined);
    },
    rename: async (from, to) => (await need().rename(from, to)) ?? [],
    // Sistem çöp kutusu yok: kasadaki `.trash/` klasörüne taşınır (zip dışa aktarmaya girmez).
    async remove(rel) {
      await need().trash(rel);
    },
    backlinks: async (rel) => need().index.backlinks(rel),
    outgoing: async (rel) => need().index.outgoing(rel),
    search: async (q) => need().index.search(String(q)),
    tableRows: (q, counts) => need().tableRows(String(q ?? ''), { counts: !!counts }) as Promise<TableRow[]>,
    tasks: async (paths) => need().index.tasks((Array.isArray(paths) ? paths.map(String) : null) as never),
    setProperty: (rel, key, value) => need().setProperty(String(rel), String(key), value),
    async replacePreview(q, replacement, caseSensitive) {
      const plan = need().index.replacePlan(q, replacement, { caseSensitive: !!caseSensitive });
      return { reason: plan.reason ?? null, notes: plan.notes.map(({ content: _content, ...rest }: { content?: string }) => rest) as ReplaceNote[] };
    },
    replaceApply: (q, replacement, caseSensitive, paths) =>
      need().replaceAll(String(q), String(replacement), { caseSensitive: !!caseSensitive, paths: (Array.isArray(paths) ? paths.map(String) : []) as never }),
    // PDF'e doğrudan yazma yok. Tarayıcıda yazdırma penceresi "PDF olarak kaydet" sunar; cihazda desteklenmez.
    async exportPdf() {
      const res = await platform.print();
      if (!res.ok) throw new Error(res.reason);
      return null;
    },
    openExport: async () => L('Dışa aktarılan dosyayı açma mobil sürümde yok.'),
    print: () => platform.print(),
    graph: async () => need().index.graph(),
    listHistory: (rel) => need().history.list(String(rel)),
    readHistory: (rel, id) => need().history.read(String(rel), String(id)),
    deletedNotes: () => need().history.deleted(),
    snapshotNote: (rel, content) => need().history.snapshot(String(rel), String(content)),
    removeHistory: (rel) => need().history.remove(String(rel)),
    unlinked: async (rel) => need().index.unlinkedMentions(rel),
    linkMention: (rel, line, start, end, text, link) => need().linkMention(rel, line, start, end, text, link),
    listPlugins: () => listPlugins(need().fs),
    createSamplePlugin: () => createSamplePlugin(need().fs),
    // Klasörü sistemde açmak mümkün değil; nerede olduğu söylenir.
    async openPluginFolder() {
      const text = L`Eklentiler kasanın içindeki ${PLUGIN_DIR}/ klasöründedir; Klasörü açma mobil sürümde yok. Klasör, kasa zip'iyle birlikte taşınır.`;
      toast(text);
      return text;
    },
    // Yazımı ekran klavyesi denetler; WebView'in sözlüğü seçilemez.
    setSpellcheck: async () => [],
    setLanguage: async () => {}, // Tek süreç: dil shared/i18n.js'te zaten ayarlı.
    async openExternal(url) {
      if (/^(https?|mailto):/i.test(url)) await platform.openExternal(url);
    },
    async openFile(rel) {
      const problem = await platform.openVaultFile(opened!, need().check(rel)).catch(message);
      if (problem) toast(problem, 'error');
      return problem;
    },
    listSnippets: () => listSnippets(need().fs),
    async openSnippetFolder() {
      const text = L`CSS parçacıkları kasanın içindeki ${SNIPPET_DIR}/ klasöründedir; Klasörü açma mobil sürümde yok.`;
      toast(text);
      return text;
    },
    readData: (name) => readData(need().fs, String(name)),
    writeData: (name, value) => writeData(need().fs, String(name) as DataFile, value),
    // Ayrı pencere yok: not aynı pencerede zaten açık.
    async popout() {
      toast(L('Ayrı pencere mobil sürümde yok.'));
    },
    async closeWindow() {},
    ...mobileImporter(need, rescan),
    deviceReminders: platform.notifications && createDeviceReminders(platform.notifications, { storage: localStorage, language: lang }),
    ...github.api,
    onVaultChanged(cb) {
      changeListeners.add(cb);
      return () => changeListeners.delete(cb);
    },
    onFlush: noop,
  };

  // Masaüstüne sonradan eklenen (otomatik güncelleme, git eşitleme gibi) ve burada karşılığı olmayan
  // çağrılar çökmek yerine açık bir iletiyle reddedilir; `on…` abonelikleri sessizce boş kalır.
  const api = new Proxy(impl as Api, {
    get(target, key: string) {
      if (key in target) return target[key as keyof Api];
      if (typeof key !== 'string' || key === 'then') return undefined;
      if (/^on[A-Z]/.test(key)) return noop;
      return async () => {
        throw new Error(L`Bu özellik (${key}) mobil sürümde yok.`);
      };
    },
  });

  return { api, rescan, platform };
}

export { TRASH_DIR };
