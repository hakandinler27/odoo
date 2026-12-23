// Yer imleri: sol paneldeki "Yer imleri" bölmesi, not başlığındaki yıldız ve arama bölmesindeki düğme.
// Liste kasanın içinde, `.defter/bookmarks.json` dosyasında durur; saf işlemler shared/bookmarks.js içindedir.
import { L } from './i18n';
import {
  addBookmark,
  bookmarkTitle,
  defaultTitle,
  findBookmark,
  isMissing,
  moveBookmark,
  normalizeBookmarks,
  remapBookmarks,
  removeBookmark,
  renameBookmark,
} from '../shared/bookmarks.js';
import { isCanvasPath } from '../shared/canvas.js';
import { dirname, parseHeadings } from '../shared/links.js';
import { icon } from './icons';
import './styles/bookmarks.css';
import type { DataFile, Snapshot, TreeNode } from './types';
import { contextMenu, h, promptText, quickPick, toast } from './ui';

export type BookmarkKind = 'note' | 'heading' | 'folder' | 'search' | 'canvas';
export interface Bookmark {
  id: string;
  kind: BookmarkKind;
  /** note / heading / folder / canvas: kasa içi yol */
  path?: string;
  /** heading: "Başlık" ya da "^blok-kimliği" */
  sub?: string;
  /** search: arama sorgusu */
  query?: string;
  /** Kullanıcının verdiği ad; yoksa hedeften türetilir. */
  title?: string;
}
type Probe = Omit<Bookmark, 'id'>;

export interface BookmarksHost {
  snapshot(): Snapshot;
  /** Etkin sekmedeki dosya (not ya da canvas). */
  currentPath(): string | null;
  /** Komutların uygulanacağı bölmedeki not: başlık ve blok yer imleri için. */
  activeNote(): { path: string; text: string; blockId(): string | null } | null;
  searchQuery(): string;
  open(b: Bookmark, inNewTab: boolean): void;
  /** Yer imleri bölmesini öne getirir. */
  show(): void;
  /** Bölmenin altına eklenecek öğe (çalışma alanları). */
  footer?: HTMLElement;
}

const message = (err: unknown) =>
  String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/**
 * `.defter/<name>` içindeki bir listeyi bellekte tutar: kasa açılınca okur, her değişiklikte sırayla yazar.
 * Okuma bitmeden yapılan değişiklik okumayı bekler; okuma başarısızsa dosyanın üzerine yazılmaz.
 */
export function vaultData<T>(name: DataFile, normalize: (raw: unknown) => T[], changed: () => void) {
  let items: T[] = [];
  let ready: Promise<void> = Promise.resolve();
  let writing: Promise<void> = Promise.resolve();
  let failed = false;
  let gen = 0; // Kasa değişince artar; eski kasaya ait gecikmiş okuma/yazma yok sayılır.
  return {
    get: () => items,
    load() {
      const mine = ++gen;
      items = [];
      failed = false;
      changed();
      ready = window.api.readData(name).then(
        (raw) => {
          if (mine !== gen) return;
          items = normalize(raw);
          changed();
        },
        (err) => {
          if (mine !== gen) return;
          failed = true;
          toast(L`${name} okunamadı: ${message(err)}`, 'error');
        },
      );
      return ready;
    },
    /** fn yeni listeyi döndürür; aynı diziyi döndürürse hiçbir şey yazılmaz. */
    async update(fn: (items: T[]) => T[]): Promise<boolean> {
      await ready;
      if (failed) return toast(L`${name} okunamadığı için değişiklik kaydedilmedi.`, 'error'), false;
      const next = fn(items);
      if (next === items) return false;
      items = next;
      changed();
      const mine = gen;
      writing = writing
        .then(() => (mine === gen ? window.api.writeData(name, { version: 1, items: next }) : undefined))
        .catch((err) => toast(L`${name} kaydedilemedi: ${message(err)}`, 'error'));
      return true;
    },
  };
}

const ICONS: Record<BookmarkKind | 'star' | 'missing', string> = {
  note: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  heading: '<path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  canvas: '<rect x="3" y="4" width="8" height="6" rx="1"/><rect x="13" y="14" width="8" height="6" rx="1"/><path d="M11 7h3a3 3 0 0 1 3 3v4"/>',
  star: '<path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>',
  missing: '<circle cx="12" cy="12" r="8"/><path d="M6.5 6.5l11 11"/>',
};
function glyph(name: keyof typeof ICONS, size = 15) {
  const svg = icon('', size);
  svg.innerHTML = ICONS[name];
  return svg;
}
const KIND_LABEL: Record<BookmarkKind, string> = { note: L('Not'), heading: L('Başlık@@bölüm'), folder: L('Klasör'), search: L('Arama'), canvas: L('Canvas') };
const DRAG_TYPE = 'application/x-defter-bookmark';

export function createBookmarks(pane: HTMLElement, host: BookmarksHost) {
  const data = vaultData<Bookmark>('bookmarks.json', (raw) => normalizeBookmarks(raw) as Bookmark[], () => render());
  const find = (probe: Probe) => findBookmark(data.get(), probe) as Bookmark | null;
  const title = (b: Bookmark) => bookmarkTitle(b) as string;
  const describe = (b: Bookmark) => (b.kind === 'search' ? b.query! : b.path! + (b.sub ? '#' + b.sub : ''));
  const fileProbe = (path: string): Probe => ({ kind: isCanvasPath(path) ? 'canvas' : 'note', path });

  async function add(probe: Probe) {
    const before = data.get().length;
    await data.update((list) => addBookmark(list, probe).list as Bookmark[]);
    toast(data.get().length > before ? L`Yer imlerine eklendi: ${defaultTitle(probe)}` : L('Zaten yer imlerinde.'));
  }
  const remove = (id: string) => data.update((list) => removeBookmark(list, id) as Bookmark[]);
  async function toggle(probe: Probe) {
    const existing = find(probe);
    if (existing) await remove(existing.id);
    else await add(probe);
  }
  async function rename(b: Bookmark) {
    const next = await promptText(L('Yer iminin adı'), title(b));
    if (next != null) await data.update((list) => renameBookmark(list, b.id, next) as Bookmark[]);
  }

  // ---------- Hedefler ----------

  function existsIn(snap: Snapshot) {
    const notes = new Set(snap.notes.map((n) => n.path));
    const files = new Set(snap.files);
    const dirs = new Set<string>();
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) if (n.type === 'dir') (dirs.add(n.path), walk(n.children ?? []));
    };
    walk(snap.tree);
    return (path: string, kind: BookmarkKind) =>
      kind === 'folder' ? dirs.has(path) : kind === 'canvas' ? files.has(path) : notes.has(path);
  }
  const missing = (b: Bookmark) => isMissing(b, existsIn(host.snapshot())) as boolean;

  function open(b: Bookmark, inNewTab = false) {
    if (missing(b)) return toast(L`Hedef artık yok: ${describe(b)}`, 'error');
    host.open(b, inNewTab);
  }

  // ---------- Etkin not / arama için ekleme ----------

  const toggleCurrent = () => {
    const path = host.currentPath();
    return path ? toggle(fileProbe(path)) : toast(L('Önce bir not aç.'));
  };
  async function addHeading() {
    const note = host.activeNote();
    if (!note) return toast(L('Önce bir not aç.'));
    const headings = parseHeadings(note.text) as { text: string; level: number }[];
    if (!headings.length) return toast(L('Bu notta başlık yok.'));
    const res = await quickPick(
      L('Yer imi eklenecek başlık…'),
      headings.map((hd) => ({ label: hd.text, detail: 'H' + hd.level, value: hd.text })),
      { create: false },
    );
    if (res && 'value' in res) await add({ kind: 'heading', path: note.path, sub: res.value });
  }
  async function addBlock() {
    const note = host.activeNote();
    if (!note) return toast(L('Önce bir not aç.'));
    const id = note.blockId();
    if (!id) return toast(L('İmleci bir paragrafa ya da liste öğesine koy.'));
    await add({ kind: 'heading', path: note.path, sub: '^' + id });
  }
  const addSearch = () => {
    const query = host.searchQuery();
    return query ? add({ kind: 'search', query }) : toast(L('Önce bir arama yaz.'));
  };

  // ---------- Not başlığındaki yıldız ve arama bölmesindeki düğme ----------

  const star = h('button', { id: 'bookmark-btn', className: 'icon-btn', onclick: () => void toggleCurrent() });
  star.append(glyph('star', 16)); // Etkin bölmenin başlığına main.ts yerleştirir (host.star).

  const searchBtn = h('button', { id: 'search-bookmark', onclick: () => void addSearch() }, L('Bu aramayı yer imlerine ekle'));
  searchBtn.prepend(glyph('star', 13));
  document.getElementById('search-results')?.before(searchBtn);

  // ---------- Bölme ----------

  const count = h('span', { className: 'count' });
  const addBtn = h('button', {
    id: 'bookmark-add',
    className: 'icon-btn',
    title: L('Yer imi ekle'),
    onclick: (e: MouseEvent) =>
      contextMenu(e, [
        { label: L('Etkin notu ekle / kaldır'), run: () => void toggleCurrent() },
        { label: L('Etkin nottan başlık ekle…'), run: () => void addHeading() },
        { label: L('İmleçteki bloğu ekle'), run: () => void addBlock() },
        { label: L('Geçerli aramayı ekle'), run: () => void addSearch() },
      ]),
  });
  addBtn.append(icon('plus', 15));
  const list = h('div', { id: 'bookmark-list' });
  pane.replaceChildren(h('div', { className: 'bm-head' }, h('span', {}, L('Yer imleri')), count, addBtn), list);
  if (host.footer) pane.append(host.footer);

  let dragId: string | null = null;
  const clearMarks = () => {
    for (const el of list.querySelectorAll('.drop-before, .drop-after')) el.classList.remove('drop-before', 'drop-after');
  };
  // Satırların altındaki boşluğa bırakılan yer imi sona gider.
  list.addEventListener('dragover', (e) => {
    if (!dragId) return;
    e.preventDefault();
    if (e.target === list) (clearMarks(), list.lastElementChild?.classList.add('drop-after'));
  });
  list.addEventListener('dragleave', (e) => e.target === list && clearMarks());
  list.addEventListener('drop', (e) => {
    if (!dragId) return;
    e.preventDefault();
    clearMarks();
    const id = dragId;
    void data.update((items) => moveBookmark(items, id, null) as Bookmark[]);
  });

  function row(b: Bookmark, gone: boolean, current: string | null) {
    const x = h('button', { className: 'bm-remove', title: L('Yer imini kaldır') });
    x.append(icon('x', 12));
    x.onclick = (e) => {
      e.stopPropagation();
      void remove(b.id);
    };
    const mark = h('span', { className: 'bm-icon' });
    mark.append(glyph(gone ? 'missing' : b.kind));
    const el = h(
      'div',
      {
        className:
          'tree-row bm-row' + (gone ? ' missing' : '') + (!b.sub && b.path != null && b.path === current ? ' active' : ''),
        title: `${KIND_LABEL[b.kind]}: ${describe(b)}${gone ? `\n${L('Hedef artık yok')}` : ''}`,
        dataset: { id: b.id, kind: b.kind },
        draggable: true,
        onclick: (e: MouseEvent) => open(b, e.ctrlKey || e.metaKey),
        onauxclick: (e: MouseEvent) => e.button === 1 && open(b, true),
        oncontextmenu: (e: MouseEvent) =>
          contextMenu(e, [
            { label: L('Aç'), run: () => open(b) },
            ...(b.kind === 'folder' || b.kind === 'search' ? [] : [{ label: L('Yeni sekmede aç'), run: () => open(b, true) }]),
            null,
            { label: L('Yeniden adlandır'), run: () => void rename(b) },
            { label: L('Yer imini kaldır'), danger: true, run: () => void remove(b.id) },
          ]),
      },
      mark,
      h('span', { className: 'label' }, title(b)),
      x,
    );
    el.addEventListener('dragstart', (e) => {
      dragId = b.id;
      e.dataTransfer!.effectAllowed = 'move';
      e.dataTransfer!.setData(DRAG_TYPE, b.id);
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', () => {
      dragId = null;
      el.classList.remove('dragging');
      clearMarks();
    });
    el.addEventListener('dragover', (e) => {
      if (!dragId || dragId === b.id) return;
      e.preventDefault();
      e.stopPropagation();
      const r = el.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      clearMarks();
      el.classList.add(after ? 'drop-after' : 'drop-before');
    });
    el.addEventListener('drop', (e) => {
      if (!dragId || dragId === b.id) return;
      e.preventDefault();
      e.stopPropagation();
      const after = el.classList.contains('drop-after');
      clearMarks();
      const id = dragId;
      const before = after ? ((el.nextElementSibling as HTMLElement | null)?.dataset.id ?? null) : b.id;
      if (before !== id) void data.update((items) => moveBookmark(items, id, before) as Bookmark[]);
    });
    return el;
  }

  /** Listeyi, yıldızı ve arama düğmesini güncel duruma getirir (kasa ya da etkin not değişince de çağrılır). */
  function render() {
    const items = data.get();
    const exists = existsIn(host.snapshot());
    const current = host.currentPath();
    count.textContent = items.length ? String(items.length) : '';
    list.replaceChildren(
      ...(items.length
        ? items.map((b) => row(b, isMissing(b, exists) as boolean, current))
        : [
            h(
              'div',
              { className: 'tree-empty bm-empty' },
              L('Henüz yer imi yok. Not başlığındaki yıldızla ya da dosya ağacındaki sağ tık menüsüyle ekleyebilirsin.'),
            ),
          ]),
    );
    const on = !!current && !!find(fileProbe(current));
    star.classList.toggle('on', on);
    star.disabled = !current;
    star.title = on ? L('Yer imini kaldır') : L('Bu notu yer imlerine ekle');
    star.setAttribute('aria-pressed', String(on));
  }
  render();

  async function pick() {
    const items = data.get();
    if (!items.length) return toast(L('Henüz yer imi yok.'));
    const res = await quickPick(
      L('Yer imine git…'),
      items.map((b) => ({ label: title(b), detail: KIND_LABEL[b.kind], value: b.id })),
      { create: false },
    );
    const hit = res && 'value' in res ? items.find((b) => b.id === res.value) : null;
    if (hit) open(hit);
  }

  return {
    /** Kasa açılınca listeyi dosyadan okur. */
    load: () => data.load(),
    update: render,
    /** Etkin notun yıldız düğmesi; etkin bölmenin başlığında durur. */
    star,
    /** Dosya ya da klasör taşındı/yeniden adlandırıldı: yer imleri yeni yolu izler. */
    moved: (from: string, to: string) => void data.update((items) => remapBookmarks(items, from, to) as Bookmark[]),
    /** Dosya ağacındaki bir girdinin (not, canvas ya da klasör) yer imi var mı? */
    hasEntry: (n: TreeNode) => !!find(n.type === 'dir' ? { kind: 'folder', path: n.path } : fileProbe(n.path)),
    toggleEntry: (n: TreeNode) => toggle(n.type === 'dir' ? { kind: 'folder', path: n.path } : fileProbe(n.path)),
    commands: [
      { id: 'bookmarks', label: L('Yer imlerini göster'), run: () => host.show() },
      { id: 'bookmark-open', label: L('Yer imine git…'), run: pick },
      { id: 'bookmark-toggle', label: L('Yer imi: bu notu ekle / kaldır'), run: toggleCurrent },
      { id: 'bookmark-heading', label: L('Yer imi: bu nottan başlık ekle…'), run: addHeading },
      { id: 'bookmark-block', label: L('Yer imi: imleçteki bloğu ekle'), run: addBlock },
      { id: 'bookmark-search', label: L('Yer imi: geçerli aramayı ekle'), run: addSearch },
    ],
  };
}
