// Çalışma alanları: adlandırılmış düzenler (açık sekmeler, yan bölmeler, görünüm, paneller).
// Kasanın içinde, `.defter/workspaces.json` dosyasında durur; saf işlemler shared/workspaces.js içindedir.
import {
  findWorkspace,
  normalizeWorkspaces,
  putWorkspace,
  remapWorkspaces,
  removeWorkspace,
  renameWorkspace,
} from '../shared/workspaces.js';
import { vaultData } from './bookmarks';
import { icon } from './icons';
import './styles/bookmarks.css';
import { confirmDialog, contextMenu, h, promptText, quickPick, toast } from './ui';

/** Kaydedilen düzen. tabs/active oturum kaydıyla (tabs:<kasa>) aynı biçimdedir. */
export interface Layout {
  tabs: (string | null)[];
  active: number;
  /** Yan bölmelerdeki notlar, soldan sağa. */
  sides: string[];
  /** İlk yan bölme: eski sürümlerin okuyabilmesi için yazılmaya devam eder. */
  side: string | null;
  mode: string;
  hideLeft: boolean;
  hideRight: boolean;
  sideTab: string;
}
export interface Workspace extends Layout {
  name: string;
}

export interface WorkspacesHost {
  /** Şu anki düzen. */
  capture(): Layout;
  /** Düzeni uygular: önce kaydeder, artık olmayan yolları atlar. */
  apply(w: Workspace): Promise<void>;
}

export function createWorkspaces(host: WorkspacesHost) {
  const data = vaultData<Workspace>('workspaces.json', (raw) => normalizeWorkspaces(raw) as Workspace[], () => render());
  const find = (name: string) => findWorkspace(data.get(), name) as Workspace | null;
  const put = (name: string) => data.update((list) => putWorkspace(list, { ...host.capture(), name }) as Workspace[]);

  async function load(w: Workspace) {
    await host.apply(w);
    toast(`Çalışma alanı yüklendi: ${w.name}`);
  }
  async function saveAs() {
    const name = await promptText('Çalışma alanını kaydet — ad', '');
    if (!name) return;
    const existing = find(name);
    if (existing && !(await confirmDialog(`“${existing.name}” çalışma alanının üzerine yazılsın mı?`, 'Üzerine yaz'))) return;
    await put(existing?.name ?? name);
    toast(`Çalışma alanı kaydedildi: ${existing?.name ?? name}`);
  }
  async function overwrite(w: Workspace) {
    await put(w.name);
    toast(`Çalışma alanı güncellendi: ${w.name}`);
  }
  async function rename(w: Workspace) {
    const next = await promptText('Çalışma alanının adı', w.name, (v) => {
      const clash = find(v);
      return clash && clash.name !== w.name ? 'Bu adda bir çalışma alanı var' : null;
    });
    if (next) await data.update((list) => renameWorkspace(list, w.name, next) as Workspace[]);
  }
  async function remove(w: Workspace) {
    if (!(await confirmDialog(`“${w.name}” çalışma alanı silinsin mi?`, 'Sil'))) return;
    await data.update((list) => removeWorkspace(list, w.name) as Workspace[]);
  }
  async function choose(placeholder: string): Promise<Workspace | null> {
    const items = data.get();
    if (!items.length) return toast('Kayıtlı çalışma alanı yok.'), null;
    const res = await quickPick(
      placeholder,
      items.map((w) => ({ label: w.name, detail: `${w.tabs.filter(Boolean).length} sekme`, value: w.name })),
      { create: false },
    );
    return res && 'value' in res ? find(res.value) : null;
  }

  // ---------- Yer imleri bölmesinin altındaki bölüm ----------

  const count = h('span', { className: 'count' });
  const saveBtn = h('button', { id: 'workspace-save', className: 'icon-btn', title: 'Şu anki düzeni çalışma alanı olarak kaydet', onclick: () => void saveAs() });
  saveBtn.append(icon('plus', 15));
  const list = h('div', { id: 'workspace-list' });
  const el = h('section', { id: 'workspaces' }, h('div', { className: 'bm-head' }, h('span', {}, 'Çalışma alanları'), count, saveBtn), list);

  function row(w: Workspace) {
    const mark = h('span', { className: 'bm-icon' });
    const svg = icon('', 15);
    svg.innerHTML = '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M10 10v10"/>';
    mark.append(svg);
    const tabs = w.tabs.filter(Boolean).length;
    return h(
      'div',
      {
        className: 'tree-row ws-row',
        title: `${w.name}\n${tabs} sekme${w.sides.length > 1 ? ` + ${w.sides.length} yan bölme` : w.sides.length ? ' + yan bölme' : ''}\nYüklemek için tıkla`,
        dataset: { name: w.name },
        onclick: () => void load(w),
        oncontextmenu: (e: MouseEvent) =>
          contextMenu(e, [
            { label: 'Yükle', run: () => void load(w) },
            { label: 'Şu anki düzenle güncelle', run: () => void overwrite(w) },
            null,
            { label: 'Yeniden adlandır', run: () => void rename(w) },
            { label: 'Sil', danger: true, run: () => void remove(w) },
          ]),
      },
      mark,
      h('span', { className: 'label' }, w.name),
      h('span', { className: 'ws-tabs' }, String(tabs)),
    );
  }
  function render() {
    const items = data.get();
    count.textContent = items.length ? String(items.length) : '';
    list.replaceChildren(
      ...(items.length ? items.map(row) : [h('div', { className: 'tree-empty bm-empty' }, 'Açık sekmeleri ve panel düzenini + ile adlandırıp kaydedebilirsin.')]),
    );
  }
  render();

  return {
    el,
    /** Kasa açılınca listeyi dosyadan okur. */
    load: () => data.load(),
    /** Dosya ya da klasör taşındı: kayıtlı düzenlerdeki yollar güncellenir. */
    moved: (from: string, to: string) => void data.update((list) => remapWorkspaces(list, from, to) as Workspace[]),
    commands: [
      { id: 'workspace-save', label: 'Çalışma alanını kaydet…', run: saveAs },
      {
        id: 'workspace-load',
        label: 'Çalışma alanı yükle…',
        async run() {
          const w = await choose('Yüklenecek çalışma alanı…');
          if (w) await load(w);
        },
      },
      {
        id: 'workspace-delete',
        label: 'Çalışma alanını sil…',
        async run() {
          const w = await choose('Silinecek çalışma alanı…');
          if (w) await remove(w);
        },
      },
    ],
  };
}
