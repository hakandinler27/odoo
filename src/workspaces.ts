// Çalışma alanları: adlandırılmış düzenler (bölme ağacı, sekmeler, görünüm, paneller).
// Kasanın içinde, `.defter/workspaces.json` dosyasında durur; saf işlemler shared/workspaces.js içindedir.
import { L } from './i18n';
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

/** Bölme ağacının kayıt biçimi (shared/panes.js): oturum kaydı (layout:<kasa>) ile aynıdır. */
export type SavedNode =
  | { type: 'leaf'; tabs: (string | null)[]; active: number; mode?: string }
  | { type: 'split'; dir: 'row' | 'col'; sizes: number[]; children: SavedNode[] };
export interface SavedLayout {
  v: 1;
  /** Etkin bölmenin sırası. */
  focus: number;
  root: SavedNode;
}

/** Kaydedilen düzen. */
export interface Layout {
  /** Bölme ağacı. Eski sürümlerin kayıtlarında yoktur: düzen tabs/active/sides'tan kurulur. */
  layout?: SavedLayout;
  /** İlk bölmenin sekmeleri; `layout` bilmeyen eski sürümler için yazılmaya devam eder (side/sides de öyle). */
  tabs: (string | null)[];
  active: number;
  /** Öteki bölmelerde görünen notlar, sırayla (eski sürümün yan bölmeleri). */
  sides: string[];
  /** İlk yan bölme. */
  side: string | null;
  mode: string;
  hideLeft: boolean;
  hideRight: boolean;
  sideTab: string;
}
export interface Workspace extends Layout {
  name: string;
}

const savedLeaves = (n: SavedNode): Extract<SavedNode, { type: 'leaf' }>[] => (n.type === 'leaf' ? [n] : n.children.flatMap(savedLeaves));
const paneCount = (w: Workspace) => (w.layout ? savedLeaves(w.layout.root).length : 1 + w.sides.length);
/** Bütün bölmelerdeki dolu sekmelerin sayısı. */
const tabCount = (w: Workspace) =>
  w.layout ? savedLeaves(w.layout.root).reduce((n, l) => n + l.tabs.filter(Boolean).length, 0) : w.tabs.filter(Boolean).length + w.sides.length;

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
    toast(L`Çalışma alanı yüklendi: ${w.name}`);
  }
  async function saveAs() {
    const name = await promptText(L('Çalışma alanını kaydet — ad'), '');
    if (!name) return;
    const existing = find(name);
    if (existing && !(await confirmDialog(L`“${existing.name}” çalışma alanının üzerine yazılsın mı?`, L('Üzerine yaz')))) return;
    await put(existing?.name ?? name);
    toast(L`Çalışma alanı kaydedildi: ${existing?.name ?? name}`);
  }
  async function overwrite(w: Workspace) {
    await put(w.name);
    toast(L`Çalışma alanı güncellendi: ${w.name}`);
  }
  async function rename(w: Workspace) {
    const next = await promptText(L('Çalışma alanının adı'), w.name, (v) => {
      const clash = find(v);
      return clash && clash.name !== w.name ? L('Bu adda bir çalışma alanı var') : null;
    });
    if (next) await data.update((list) => renameWorkspace(list, w.name, next) as Workspace[]);
  }
  async function remove(w: Workspace) {
    if (!(await confirmDialog(L`“${w.name}” çalışma alanı silinsin mi?`, L('Sil')))) return;
    await data.update((list) => removeWorkspace(list, w.name) as Workspace[]);
  }
  async function choose(placeholder: string): Promise<Workspace | null> {
    const items = data.get();
    if (!items.length) return toast(L('Kayıtlı çalışma alanı yok.')), null;
    const res = await quickPick(
      placeholder,
      items.map((w) => ({ label: w.name, detail: L`${tabCount(w)} sekme`, value: w.name })),
      { create: false },
    );
    return res && 'value' in res ? find(res.value) : null;
  }

  // ---------- Yer imleri bölmesinin altındaki bölüm ----------

  const count = h('span', { className: 'count' });
  const saveBtn = h('button', { id: 'workspace-save', className: 'icon-btn', title: L('Şu anki düzeni çalışma alanı olarak kaydet'), onclick: () => void saveAs() });
  saveBtn.append(icon('plus', 15));
  const list = h('div', { id: 'workspace-list' });
  const el = h('section', { id: 'workspaces' }, h('div', { className: 'bm-head' }, h('span', {}, L('Çalışma alanları')), count, saveBtn), list);

  function row(w: Workspace) {
    const mark = h('span', { className: 'bm-icon' });
    const svg = icon('', 15);
    svg.innerHTML = '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M10 10v10"/>';
    mark.append(svg);
    const tabs = tabCount(w);
    return h(
      'div',
      {
        className: 'tree-row ws-row',
        title: L`${w.name}\n${tabs} sekme${paneCount(w) > 1 ? L`, ${paneCount(w)} bölme` : ''}\nYüklemek için tıkla`,
        dataset: { name: w.name },
        onclick: () => void load(w),
        oncontextmenu: (e: MouseEvent) =>
          contextMenu(e, [
            { label: L('Yükle@@çalışma alanı'), run: () => void load(w) },
            { label: L('Şu anki düzenle güncelle'), run: () => void overwrite(w) },
            null,
            { label: L('Yeniden adlandır'), run: () => void rename(w) },
            { label: L('Sil'), danger: true, run: () => void remove(w) },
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
      ...(items.length ? items.map(row) : [h('div', { className: 'tree-empty bm-empty' }, L('Açık sekmeleri ve panel düzenini + ile adlandırıp kaydedebilirsin.'))]),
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
      { id: 'workspace-save', label: L('Çalışma alanını kaydet…'), run: saveAs },
      {
        id: 'workspace-load',
        label: L('Çalışma alanı yükle…'),
        async run() {
          const w = await choose(L('Yüklenecek çalışma alanı…'));
          if (w) await load(w);
        },
      },
      {
        id: 'workspace-delete',
        label: L('Çalışma alanını sil…'),
        async run() {
          const w = await choose(L('Silinecek çalışma alanı…'));
          if (w) await remove(w);
        },
      },
    ],
  };
}
