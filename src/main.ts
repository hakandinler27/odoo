import { followLanguage, L, sourceOf } from './i18n';
import type { EditorState } from '@codemirror/state';
import {
  basename,
  createResolver,
  dirname,
  extractSection,
  findBlock,
  fold,
  isNotePath,
  listBlocks,
  noteName,
  parseHeadings,
  splitLink,
} from '../shared/links.js';
import { isEncrypted } from '../shared/crypt.js';
import { isCanvasPath } from '../shared/canvas.js';
import { isMediaPath, mediaKind } from '../shared/media.js';
import {
  buildLayout,
  cornerLeaf,
  cycleLeaf,
  leaves,
  legacyLayout,
  moveTab,
  neighbor,
  normalizeLayout,
  removeLeaf,
  resizePair,
  serializeLayout,
  splitLeaf,
} from '../shared/panes.js';
import { highlightTerms as queryTerms } from '../shared/search.js';
import { createCanvasView } from './canvas';
import { compareNotes, type CompareHost } from './compare';
import { createEditor, NOTE_DRAG_TYPE } from './editor';
import { createFileView, fillMedia, mediaSpec } from './fileview';
import { exportNote, type ExportKind } from './export';
import { createLocked, type LockedView } from './locked';
import { createPdfNotes } from './pdfnotes';
import { showGraph } from './graph';
import { setupHover } from './hover';
import { initSite } from './site';
import { initImporter } from './importer';
import { initClipper } from './clipper';
import { deletedNotesDialog, noteHistoryDialog, type HistoryHost } from './history';
import { icon, logo } from './icons';
import 'katex/dist/katex.min.css';
import { createObsidian } from './obsidian';
import { buildPaneDom, FIRST_IDS, SECOND_IDS, type PaneDom } from './pane-dom';
import { createPlugins } from './plugins';
import { createRenderer, IMAGE_EXT, vaultUrl } from './preview';
import { initReplace } from './replace';
import { fillDiagrams } from './rich';
import { fillTables, initTableView, TABLE_STARTERS, tableBlock } from './tableview';
import { replaceTableBlock } from '../shared/table-layouts.js';
import { isTableLang, setProperty } from '../shared/table-view.js';
import { createCalendar } from './calendar';
import { taskDialog, toggleTaskAt } from './task-edit';
import { fillTasks, initTasks, tasksBlock, tasksOn } from './tasks';
import { isTaskable, isTaskLang, taskStarter, toTaskLine } from '../shared/tasks.js';
import { createMentionsSection, createTagPane, renderMentions } from './tags';
import { createBookmarks } from './bookmarks';
import { createCards } from './cards';
import { createSlides } from './slides';
import { createTreeTools } from './tree-tools';
import { createWorkspaces, type SavedLayout, type SavedNode } from './workspaces';
import type { LineHit, MentionHit, PluginInfo, Snapshot, TreeNode, VaultInfo } from './types';
import { initBackground, remindersReady } from './reminders';
import { initUpdate, updateCommands } from './update';
import { githubVaultOpened, initGithubSync, syncCommand } from './ghsync';
import { initGitSync, syncVaultOpened } from './gitsync';
import { autosave, commandForKey, dailyName, initSettings, keyHint, keysOf, loadSnippets, openSettings, prefs, setPrefs } from './settings';
import { confirmDialog, contextMenu, debounce, h, isModalOpen, openModal, promptText, quickPick, toast } from './ui';

type Mode = 'live' | 'edit' | 'split' | 'preview';
const MODES: Mode[] = ['live', 'edit', 'split', 'preview'];
const MODE_LABELS: Record<Mode, string> = { live: L('Canlı önizleme'), edit: L('Kaynak'), split: L('Bölünmüş'), preview: L('Oku') };

/** Her sekme kendi dosyasını (not, canvas, ek dosya ya da boş), editör durumunu (geri alma geçmişi, imleç) ve gezinme geçmişini taşır. */
interface Tab {
  path: string | null;
  state: EditorState | null;
  /** `state`in ait olduğu editör: sekme başka bölmeye taşındıysa durum oraya devralınır (editor.adopt). */
  home: Editor | null;
  scroll: number;
  back: string[];
  fwd: string[];
}
type Editor = ReturnType<typeof createEditor>;
type CanvasView = ReturnType<typeof createCanvasView>;
/**
 * Bölme: bölme ağacının yaprağı (shared/panes.js). Kendi sekmeleri, editörü, görünüm kipi, canvas ve ek dosya
 * görüntüleyicisi vardır. Aynı not birden çok bölmede açık olabilir; metinler `editor.sync` ile eşit tutulur.
 */
interface Pane extends PaneDom {
  type: 'leaf';
  id: string;
  tabs: Tab[];
  active: number;
  mode: Mode;
  editor: Editor;
  fileView: ReturnType<typeof createFileView>;
  /** İlk canvas sekmesi açılınca kurulur. */
  canvas: CanvasView | null;
  /** Parola korumalı not görünümü (src/locked.ts); ilk şifreli not açılınca kurulur. Açıkken `path` null'dur. */
  locked: LockedView | null;
  /** Editörde açık olan not; etkin sekme canvas, ek dosya ya da boşsa null. */
  path: string | null;
  dirty: boolean;
  /** Son kayıt denemesinin hatası (başlıkta gösterilir). */
  error: string | null;
  saving: Promise<void>;
  scheduleSave: () => void;
  schedulePreview: () => void;
}
interface Split {
  type: 'split';
  dir: 'row' | 'col';
  children: PNode[];
  sizes: number[];
  el?: HTMLElement;
}
type PNode = Pane | Split;

// Klasör adları ayarlardan gelir; applyPrefs() değişince günceller.
let TEMPLATE_DIR = prefs().templateDir;
let DAILY_DIR = prefs().dailyDir;

const newTab = (path: string | null = null): Tab => ({ path, state: null, home: null, scroll: 0, back: [], fwd: [] });

const api = window.api;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
/**
 * Ek pencere ("Yeni pencerede aç"): aynı kasada, yalnız `note` sorgusundaki dosyayla açılan tam bir
 * uygulama örneği. Ana pencerenin oturumunu (bölme ağacı, sekmeler, panel düzeni) okumaz ve yazmaz.
 */
const query = new URLSearchParams(location.search);
const POPOUT = query.get('popout') === '1' ? { note: query.get('note') } : null;
/** Ek pencerede yalnız bellekte tutulan anahtarlar; `:` ile bitenler kasa köküyle devam eder. */
const WINDOW_KEYS = ['layout:', 'tabs:', 'side:', 'sides:', 'recent:', 'hideLeft', 'hideRight', 'leftW', 'rightW', 'mode', 'expanded'];
const windowOnly = (key: string) => !!POPOUT && WINDOW_KEYS.some((k) => (k.endsWith(':') ? key.startsWith(k) : key === k));
// Ek pencere kenar panelleri kapalı başlar; oturum anahtarları (layout:, tabs:, side:, sides:) hiç okunmaz.
const local = new Map<string, unknown>(POPOUT ? [['hideLeft', true], ['hideRight', true]] : []);
const store = {
  get: <T>(key: string, fallback: T): T => {
    if (local.has(key)) return local.get(key) as T;
    if (POPOUT && /^(layout|tabs|sides?):/.test(key)) return fallback;
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  },
  set: (key: string, value: unknown) => (windowOnly(key) ? void local.set(key, value) : localStorage.setItem(key, JSON.stringify(value))),
};

let vault: VaultInfo | null = null;
let snap: Snapshot = { tree: [], notes: [], files: [] };
let resolve: (target: string, from?: string) => string | null = () => null;
let completions: { label: string; detail: string; insert?: string }[] = [];
let snapVersion = 0;
/** Gömülen notların içeriği; kasa her değiştiğinde boşaltılır. */
const noteCache = new Map<string, Promise<string | null>>();
/** Yeni bölmelerin görünüm kipi: en son seçilen kip (ya da Ayarlar'daki başlangıç görünümü). */
function defaultMode(): Mode {
  const set = prefs().defaultMode;
  const last = store.get<Mode>('mode', 'live');
  const mode = (set !== 'last' ? set : last) as Mode;
  return MODES.includes(mode) ? mode : 'live';
}
let closeGraph: (() => void) | null = null;
let recent: string[] = [];
const expanded = new Set<string>(store.get<string[]>('expanded', []));

for (const el of document.querySelectorAll<HTMLElement>('[data-icon]')) el.prepend(icon(el.dataset.icon!));
$('welcome-logo').innerHTML = logo('logo-welcome');

// ---------- Bölmeler ----------

let paneSeq = 0;
/** Bölme ağacının kökü ve etkin (en son odaklanılan) bölme: komutlar, sağ panel ve durum çubuğu onu izler. */
let root: PNode;
let focused: Pane;
/** Düzen geri yüklenirken oturum kaydı yazılmaz (yarım ağaç kaydedilmesin). */
let restoring = false;
const panes = () => leaves(root) as Pane[];
const alive = (p: Pane) => panes().includes(p);
const tabOf = (p: Pane) => p.tabs[p.active];
/** Komutların uygulanacağı bölme. `path`: editöründeki not (yoksa null), `editor`: o bölmenin editörü. */
const activePane = () => focused;
/** Bölmede gösterilen notun yolu; şifreli notlar dahil (onların metni editörden okunamaz). */
const notePath = (p: Pane = focused) => p.path ?? p.locked?.path() ?? null;
/** Öğeyi içeren bölme; öğe bir bölmede değilse (ya da bölme kapandıysa) null. Önizleme kartları kaynak bölmeyi `data-pane` ile taşır. */
function paneOf(el: Element | null): Pane | null {
  const id = el?.closest<HTMLElement>('[data-pane]')?.dataset.pane;
  return id ? (panes().find((p) => p.id === id) ?? null) : null;
}

/** Bir bölmenin editörü için uygulama bağlantıları. */
function hostFor(pane: Pane, onChange: () => void): Parameters<typeof createEditor>[1] {
  const path = () => notePath(pane) ?? '';
  return {
    completions: () => completions,
    anchors: (target) => anchorsOf(target ? resolve(target, path()) : path()),
    resolve: (target) => resolve(target, path()),
    // Bağlantı kendi bölmesinde açılır; Ctrl ile o bölmede yeni sekmeye, Alt ile sağdaki bölmeye,
    // Ctrl+Alt ile yeni pencereye.
    openLink(target, inNewTab, inSide) {
      if (inNewTab && inSide) void popOutLink(target, path());
      else if (inSide) void openSideLink(target, path(), pane);
      else void openLink(target, path(), inNewTab, pane);
    },
    openUrl: (href, inNewTab) => openHref(href, inNewTab, path(), false, pane),
    imageUrl(target) {
      if (/^https?:/i.test(target)) return target;
      let decoded = target;
      try {
        decoded = decodeURI(target);
      } catch {}
      const resolved = resolve(decoded, path());
      return resolved && IMAGE_EXT.test(resolved) ? vaultUrl(resolved) : null;
    },
    mediaEmbed(target, size) {
      let decoded = target;
      try {
        decoded = decodeURI(target);
      } catch {}
      const link = splitLink(decoded);
      return mediaSpec(link.target ? resolve(link.target, path()) : null, link.heading, size);
    },
    canEmbed(target) {
      const resolved = target ? resolve(target, path()) : path();
      return !!resolved && isNotePath(resolved);
    },
    fillEmbed: (el, raw) => fillEmbed(el, raw, path(), path() ? [path()] : []),
    embedVersion: () => snapVersion,
    renderInline: (source) => render.inline(source, path()),
    codeBlock: (lang) => (isTableLang(lang) ? tableBlock(path()) : isTaskLang(lang) ? tasksBlock(path()) : plugins.codeBlock(lang, path())),
    onRenderedClick: (e) => onRenderedClick(e),
    linkFor: (p) => `[[${linkName(p)}]]`,
    now: () => ({ date: today(), time: clock() }),
    insertTemplate: () => void (setFocused(pane), insertTemplate()),
    copyBlockLink: (line) => void copyBlockLink(pane, line),
    async attach(files, pasted) {
      const out: string[] = [];
      for (const file of files) {
        try {
          const ext = (/\.[a-z0-9]+$/i.exec(file.name)?.[0] ?? '.png').toLowerCase();
          // i18n-ignore: dosya adı, dile bağlı değildir.
          const name = pasted && /^image\.[a-z]+$/i.test(file.name) ? `Yapıştırılan görsel ${stamp()}${ext}` : file.name;
          const rel = await api.saveAttachment(name, await file.arrayBuffer(), prefs().attachmentDir);
          out.push(`![[${basename(rel)}]]`);
        } catch (err) {
          toast(message(err), 'error');
        }
      }
      if (out.length) await refresh();
      return out.join('\n');
    },
    onChange,
  };
}
/** `[[Not#` / `[[Not#^` önerileri için notun başlıkları ve kimlikli blokları. */
async function anchorsOf(path: string | null) {
  const text = path && isNotePath(path) ? await readCached(path) : null;
  return text == null ? null : { headings: parseHeadings(text), blocks: listBlocks(text) };
}

/** Yeni bir bölme (sekme çubuğu + başlık + editör) kurar; ağaca eklemek ve göstermek çağıranın işidir. */
function createPane(tabs: Tab[] = [newTab()], active = 0, mode: Mode = defaultMode()): Pane {
  const id = 'p' + ++paneSeq;
  const pane = {
    ...buildPaneDom(id),
    type: 'leaf',
    id,
    tabs,
    active,
    mode,
    canvas: null,
    locked: null,
    path: null,
    dirty: false,
    error: null,
    saving: Promise.resolve(),
  } as unknown as Pane;
  pane.scheduleSave = autosave(() => void save());
  pane.schedulePreview = debounce(() => renderPreview(pane), 120);
  pane.editor = createEditor(
    pane.editorEl,
    hostFor(pane, () => {
      if (!pane.path) return;
      pane.dirty = true;
      pane.error = null;
      markStates();
      pane.scheduleSave();
      pane.schedulePreview();
      if (pane === focused) notifyChange();
      // Aynı not başka bölmelerde de açıksa oralar da anında güncellenir.
      const text = pane.editor.text();
      for (const o of panes()) {
        if (o === pane || o.path !== pane.path) continue;
        o.editor.sync(text);
        o.schedulePreview();
      }
    }),
  );
  pane.fileView = createFileView(pane.stage, () => pdfNotes.viewHost);
  pane.editor.configure(editorOptions());
  applyMode(pane);

  // Bölmeye dokunmak (ya da içine odaklanmak) onu etkin bölme yapar.
  pane.el.addEventListener('mousedown', () => setFocused(pane), true);
  pane.el.addEventListener('focusin', () => setFocused(pane));
  pane.tabNew.onclick = () => void addTab(pane);
  pane.navBack.onclick = () => void navigate(pane, 'back');
  pane.navFwd.onclick = () => void navigate(pane, 'fwd');
  pane.titleEl.onclick = () => notePath(pane) && void renameEntry(notePath(pane)!, true);
  pane.modeBtns.addEventListener('click', (e) => {
    const m = (e.target as HTMLElement).dataset.mode as Mode | undefined;
    if (!m) return;
    // Dar bölmede yalnız etkin kipin düğmesi görünür: tıklamak sıradaki kipe geçirir.
    const collapsed = [...pane.modeBtns.children].some((b) => getComputedStyle(b).display === 'none');
    setMode(collapsed && m === pane.mode ? MODES[(MODES.indexOf(m) + 1) % MODES.length] : m, pane);
  });
  pane.splitBtn.onclick = () => void splitPane(pane, 'row');
  pane.closeBtn.onclick = () => void closePane(pane);
  pane.menuBtn.onclick = (e) => paneMenu(e, pane);
  pane.emptyActions.addEventListener('click', (e) => {
    const cmd = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]')?.dataset.cmd;
    if (cmd) void (setFocused(pane), commands[cmd]());
  });
  pane.previewEl.addEventListener('click', onRenderedClick);
  // Yan yana görünümde önizleme editörü izler.
  pane.editor.onScroll((ratio) => {
    if (pane.mode !== 'split') return;
    const el = pane.previewEl;
    el.scrollTop = ratio * (el.scrollHeight - el.clientHeight);
  });
  tabDropTarget(pane);
  return pane;
}

/** Bölmenin canvas görünümü (ilk kullanımda kurulur). Bir canvas aynı anda tek bölmede açık olur. */
function canvasOf(pane: Pane): CanvasView {
  return (pane.canvas ??= createCanvasView(pane.stage, {
    read: (path) => api.readNote(path),
    write: (path, text) => api.writeNote(path, text),
    readNote: (path) => readCached(path),
    render: (source, path) => render(source, path),
    fillEmbeds: (el, path, seen) => fillEmbeds(el, path, seen),
    onRenderedClick: (e) => onRenderedClick(e),
    kind: (path) => (snap.notes.some((n) => n.path === path) ? 'note' : snap.files.includes(path) ? 'file' : null),
    notes: () => snap.notes,
    open: (path, inNewTab) =>
      void (isNotePath(path) || isCanvasPath(path) || isMediaPath(path) ? openNote(path, { newTab: inNewTab, pane }) : api.openFile(path)),
    openExternal: (url) => void api.openExternal(url),
    saveAttachment: (name, bytes) => api.saveAttachment(name, bytes),
    onState(unsaved, error) {
      pane.error = error ?? null;
      markStates();
    },
    // Klavye yalnız etkin bölmenin panosuna gider.
    enabled: () => !closeGraph && pane === focused,
  }));
}

/** Bölmeyi söker (kaydetmez): görünümleri kapatır, öğesini kaldırır. Ağaçtan çıkarmak çağıranın işidir. */
function disposePane(pane: Pane) {
  pane.dirty = false;
  pane.path = null;
  // Sekme çubuğunda duran ortak düğmeler bölmeyle birlikte gitmesin.
  for (const el of pane.el.querySelectorAll('#toggle-left, #toggle-right')) $('pane-parking').append(el);
  if (pane.el.contains(bookmarks.star)) bookmarks.star.remove();
  pane.canvas?.destroy();
  pane.locked?.destroy();
  pane.fileView.show(null);
  pane.el.remove();
  pane.editor.destroy();
}

root = focused = createPane();

/** Etkin bölmeyi değiştirir; sağ panel, durum çubuğu, dosya ağacı ve yıldız yeni bölmeyi izler. */
function setFocused(pane: Pane) {
  if (pane === focused || !alive(pane)) return;
  focused = pane;
  markFocus();
  renderContext();
  persist();
  plugins.emit('note-open', pane.path);
}
function markFocus() {
  for (const p of panes()) p.el.classList.toggle('focused', p === focused);
  // Yer imi yıldızı etkin bölmenin başlığında durur.
  if (bookmarks.star.parentElement !== focused.head) focused.splitBtn.before(bookmarks.star);
  if (POPOUT && vault) {
    const path = tabOf(focused).path;
    document.title = `${path ? noteName(path) + ' — ' : ''}${vault.name} — Onedaisy Note`;
  }
}
/** Etkin bölmeye bağlı her şeyi yeniden çizer. */
function renderContext() {
  updateStatus();
  renderOutline();
  renderTree();
  void renderSide();
}
/** Bölmeyi etkinleştirir ve klavye odağını içine taşır (bölmeler arası geçiş komutları). */
function focusPane(pane: Pane) {
  setFocused(pane);
  if (pane.path && pane.mode !== 'preview') pane.editor.focus();
  else if (pane.canvas?.path()) pane.canvas.focus();
  else if (pane.locked?.path()) pane.locked.focus();
  else if (pane.fileView.path()) pane.fileView.focus();
  else (document.activeElement as HTMLElement | null)?.blur?.();
}

/** Dokunmatikte blok tutamacı ve seçim çubuğu yoktur: üstüne gelme yoktur, seçimin üstünde sistemin menüsü açılır. */
function editorOptions() {
  const { lineNumbers, spellcheck, slashMenu, focusMode, typewriter, ...p } = prefs();
  const touch = document.documentElement.classList.contains('mobile');
  return { lineNumbers, spellcheck, slashMenu, focusMode, typewriter, blockHandle: p.blockHandle && !touch, selectionToolbar: p.selectionToolbar && !touch };
}
/** Ayarlardaki editör seçeneklerini ve klasör adlarını uygular (açılışta ve her değişiklikte). */
function applyPrefs() {
  const p = prefs();
  TEMPLATE_DIR = p.templateDir;
  DAILY_DIR = p.dailyDir;
  document.documentElement.classList.toggle('focus-mode', p.focusMode);
  void api.setSpellcheck?.(p.spellcheck);
  for (const pane of panes()) (pane.editor.configure(editorOptions()), pane.locked?.configure());
}
applyPrefs();
const plugins = createPlugins({
  notes: () => snap.notes,
  read: (path) => Promise.resolve(liveText(path) ?? api.readNote(path)),
  async write(path, text) {
    await api.writeNote(path, text);
    noteCache.delete(path);
  },
  async create(path, text) {
    const made = await api.createNote(path, text);
    await refresh();
    return made;
  },
  activePath: () => activePane().path,
  open: (path) => openNote(path),
  editorText: () => (activePane().path ? activePane().editor.text() : ''),
  editorSelection: () => (activePane().path ? activePane().editor.selection() : ''),
  editorInsert: (text) => void (activePane().path ? activePane().editor.insert(text) : toast(L('Önce bir not aç.'))),
  notice: (text, kind) => toast(text, kind),
  statusBar: () => $('statusbar'),
  sidebar: () => document.querySelector<HTMLElement>('.right-scroll')!,
  changed: () => rerender(),
});
/**
 * Obsidian eklentileri için uyumluluk katmanı (src/obsidian). Uygulamaya yalnız bu dar arayüzden dokunur;
 * komut, kod bloğu ve olay kayıtlarını Onedaisy Note'un kendi eklenti yöneticisi (`plugins`) üzerinden yapar.
 */
const obsidian = createObsidian(plugins, {
  vaultRoot: () => vault?.root ?? null,
  vaultName: () => vault?.name ?? '',
  snapshot: () => snap,
  resolve: (target, from) => resolve(target, from),
  linkName: (path) => linkName(path),
  read: (path) => {
    const pane = panes().find((p) => p.path === path);
    return pane ? Promise.resolve(pane.editor.text()) : api.readNote(path);
  },
  async write(path, text) {
    // Açık not editörden (geri alınabilir, olağan kayıt yoluyla) değiştirilir; öbürleri diske yazılır.
    const pane = (activePane().path === path ? activePane() : panes().find((p) => p.path === path))?.editor ?? null;
    if (pane) return pane.setText(text);
    await api.writeNote(path, text);
    noteCache.delete(path);
  },
  refresh: () => refresh(),
  activePath: () => activePane().path,
  activeView: () => (activePane().path ? activePane().editor.cm : null),
  open: (path, inNewTab) => openNote(path, { newTab: !!inNewTab }),
  openLink: (link, from, inNewTab) => openLink(link, from || (activePane().path ?? ''), !!inNewTab),
  async renderMarkdown(el, source, path) {
    el.innerHTML = render(source, path);
    await fillEmbeds(el, path, path ? [path] : []);
  },
  renderedClick: (e) => onRenderedClick(e),
  mode: () => focused.mode,
  ribbon: () => document.querySelector<HTMLElement>('#left .toolbar')!,
  attachmentDir: () => prefs().attachmentDir,
  notice: (text, kind) => toast(text, kind),
  confirm: (text, okLabel) => confirmDialog(text, okLabel),
  store,
});
const notifyChange = debounce(() => plugins.emit('note-change', focused.path), 250);
/** İşlenmiş içeriği (canlı önizleme bileşenleri ve okuma görünümü) baştan çizdirir. */
const rerender = debounce(() => {
  snapVersion++;
  for (const p of panes()) {
    p.editor.refreshLinks();
    renderPreview(p);
    p.canvas?.refresh();
  }
}, 0);
const render = createRenderer(
  (target, from) => resolve(target, from),
  (lang) => plugins.hasCodeBlock(lang),
);
// Not olmayıp sekmede açılabilen dosya: canvas ya da ek dosya.
const isCanvasFile = (p: string) => (isCanvasPath(p) || isMediaPath(p)) && snap.files.includes(p);
const pad = (n: number) => String(n).padStart(2, '0');
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const clock = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const stamp = (d = new Date()) => `${today(d).replace(/-/g, '')}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

/** Bağlantıda kullanılacak ad: ad kasada tekse yalnız ad, değilse tam yol. */
function linkName(path: string) {
  const name = noteName(path);
  const same = snap.notes.filter((n) => fold(noteName(n.path)) === fold(name)).length;
  return same > 1 ? path.slice(0, -3) : name;
}

// ---------- Tema ----------

const systemLight = window.matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const theme = store.get<string | null>('theme', null) ?? (systemLight.matches ? 'light' : 'dark');
  document.documentElement.dataset.theme = theme;
  $('theme-btn').replaceChildren(icon(theme === 'dark' ? 'sun' : 'moon'));
}
systemLight.addEventListener('change', applyTheme);
$('theme-btn').onclick = () => {
  store.set('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  applyTheme();
  rerender(); // Diyagramlar temaya göre çizilir.
};
applyTheme();

// ---------- Paneller ----------

function applyLayout() {
  const app = $('app');
  app.classList.toggle('no-left', store.get('hideLeft', false));
  app.classList.toggle('no-right', store.get('hideRight', false));
  app.style.setProperty('--left-w', store.get('leftW', 264) + 'px');
  app.style.setProperty('--right-w', store.get('rightW', 264) + 'px');
  $('toggle-left').classList.toggle('on', !store.get('hideLeft', false));
  $('toggle-right').classList.toggle('on', !store.get('hideRight', false));
}
/** Odak modunda paneller zaten gizlidir: panel düğmesi (ya da panel açan bir komut) önce ondan çıkıp paneli gösterir. */
function togglePanel(key: 'hideLeft' | 'hideRight') {
  const hide = !prefs().focusMode && !store.get(key, false);
  if (prefs().focusMode) setPrefs({ focusMode: false });
  store.set(key, hide);
  applyLayout();
}
$('toggle-left').onclick = () => togglePanel('hideLeft');
$('toggle-right').onclick = () => togglePanel('hideRight');

/** Sürükleme tutamacı: begin sürükleme başlarken çağrılır ve fare hareketlerini işleyecek işlevi döndürür. */
function dragResize(handle: HTMLElement, begin: () => (ev: MouseEvent) => void) {
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const move = begin();
    handle.classList.add('active');
    $('app').classList.add('resizing');
    const up = () => {
      handle.classList.remove('active');
      $('app').classList.remove('resizing', 'rows');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}
for (const handle of document.querySelectorAll<HTMLElement>('#left > .resizer, #right > .resizer')) {
  const left = handle.dataset.side === 'left';
  dragResize(handle, () => (ev) => {
    const w = Math.round(Math.min(Math.max(left ? ev.clientX : window.innerWidth - ev.clientX, 180), 520));
    store.set(left ? 'leftW' : 'rightW', w);
    applyLayout();
  });
}
applyLayout();

// ---------- Kaydetme ----------

/** Yolu gösteren bölmelerden birinde kaydedilmemiş değişiklik var mı? (Aynı not birkaç bölmede açık olabilir.) */
const unsaved = (path: string | null) => !!path && panes().some((p) => p.path === path && p.dirty);

/** Her bölmenin başlığındaki kayıt işaretini ve etkin sekmesindeki noktayı günceller. */
function markStates() {
  for (const p of panes()) {
    const error = p.error ?? panes().find((o) => o !== p && o.path && o.path === p.path && o.error)?.error ?? null;
    const dot = unsaved(p.path) || !!p.canvas?.dirty() || !!p.locked?.dirty();
    p.stateEl.textContent = error ? L('Kaydedilemedi') : dot ? '•' : '';
    p.stateEl.title = error ?? (dot ? L('Kaydedilmemiş değişiklik var') : '');
    p.stateEl.classList.toggle('error', !!error);
    p.tabsEl.children[p.active]?.classList.toggle('dirty', dot);
  }
}

/** Bütün bölmeleri (notlar ve canvas'lar) kaydeder. */
const save = (): Promise<void> => Promise.all(panes().flatMap((p) => [savePane(p), p.canvas?.save()]).concat(locked.saveAll())).then(() => {});

function savePane(pane: Pane): Promise<void> {
  if (!pane.dirty || !pane.path) return pane.saving;
  const path = pane.path;
  const text = pane.editor.text();
  pane.dirty = false;
  pane.saving = pane.saving
    .then(() => api.writeNote(path, text))
    .then(
      () => {
        noteCache.delete(path);
        plugins.emit('note-save', path);
        pane.error = null;
        markStates();
      },
      (err) => {
        // Bölme bu arada kapandıysa ya da başka nota geçtiyse işaretlenecek bir şey kalmamıştır.
        if (pane.path === path && alive(pane)) {
          pane.dirty = true;
          pane.error = message(err);
          markStates();
        } else toast(L`Kaydedilemedi: ${message(err)}`, 'error');
      },
    );
  return pane.saving;
}
const message = (err: unknown) =>
  String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// ---------- Durum çubuğu, ana hat ----------

function updateNav(pane: Pane) {
  pane.navBack.disabled = !tabOf(pane).back.length;
  pane.navFwd.disabled = !tabOf(pane).fwd.length;
}

function updateStatus() {
  if (!focused.path) return void ($('status-words').textContent = '');
  const text = focused.editor.text();
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  $('status-words').textContent = L`${words} kelime · ${text.length} karakter`;
}

/** Satıra gider; okuma görünümünde önizlemeyi de o satırdaki öğeye kaydırır. */
function revealLine(line: number, pane: Pane = focused) {
  pane.editor.gotoLine(line);
  if (pane.mode !== 'preview') pane.editor.focus();
  if (pane.mode === 'preview' || pane.mode === 'split') {
    pane.previewEl.querySelector(`[data-line="${line}"]`)?.scrollIntoView({ block: 'start' });
  }
}

function renderOutline() {
  const pane = focused;
  const headings = pane.path ? parseHeadings(pane.editor.text()) : [];
  $('outline').replaceChildren(
    ...(headings.length
      ? headings.map((hd) =>
          h('div', { className: `item l${hd.level}`, title: hd.text, onclick: () => alive(pane) && revealLine(hd.line, pane) }, hd.text),
        )
      : [h('div', { className: 'none' }, pane.path ? L('Bu notta başlık yok.') : '')]),
  );
}

// ---------- Bölme ağacının çizimi ----------

/** Öğeyi yeni yerine durumunu (kaydırma, oynayan video, PDF çerçevesi) bozmadan taşır; desteklenmiyorsa ekler. */
function place(parent: HTMLElement, child: HTMLElement) {
  const move = (parent as HTMLElement & { moveBefore?: (node: Node, ref: Node | null) => void }).moveBefore;
  if (move && child.isConnected && parent.isConnected) {
    try {
      return move.call(parent, child, null);
    } catch {}
  }
  parent.append(child);
}

/**
 * Ağacı ekrana yerleştirir: bölünme kapları baştan kurulur, bölmelerin kendi öğeleri yeni yerlerine taşınır.
 * Eski tek bölmeli düzenin kimlikleri (#editor, #tabs, #side-pane…) ilk iki bölmeye verilir.
 */
function renderLayout() {
  const host = $('pane-root');
  const scrolls = panes().map((p) => [p, p.editor.scrollTop(), p.previewEl.scrollTop] as const);
  const hadFocus = focused.el.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
  const build = (node: PNode, parent: HTMLElement, grow: number) => {
    let el: HTMLElement;
    if (node.type === 'leaf') place(parent, (el = node.el));
    else {
      el = node.el = h('div', { className: 'split ' + node.dir });
      parent.append(el);
      for (const [i, child] of node.children.entries()) {
        if (i) el.append(splitter(node, i - 1));
        build(child, el, node.sizes[i]);
      }
    }
    el.style.flex = `${grow} 1 0px`;
  };
  build(root, host, 1);
  for (const old of [...host.children]) if (old !== root.el) old.remove();
  // Taşıma desteklenmediyse (öğe söküp takıldıysa) kaydırma konumları geri konur.
  for (const [p, top, previewTop] of scrolls) {
    if (Math.abs(p.editor.scrollTop() - top) > 1) p.editor.restore(p.editor.state(), top);
    p.previewEl.scrollTop = previewTop;
  }
  if (hadFocus && document.activeElement !== hadFocus) hadFocus.focus({ preventScroll: true });

  const keys = [...new Set([...Object.keys(FIRST_IDS), ...Object.keys(SECOND_IDS)])] as (keyof PaneDom)[];
  for (const [i, p] of panes().entries()) {
    for (const key of keys) {
      const id = i === 0 ? FIRST_IDS[key] : i === 1 ? SECOND_IDS[key] : undefined;
      if (id) p[key].id = id;
      else p[key].removeAttribute('id');
    }
    p.fileView.el.id = i === 0 ? 'file-view' : '';
    if (p.canvas) p.canvas.el.id = i === 0 ? 'canvas' : '';
  }
  // Panel düğmeleri sol üst ve sağ üst köşedeki bölmelerin sekme çubuğunda durur.
  // Telefonda sekme çubuğu gizlidir (src/mobile): düğmeler ilk bölmenin başlığına konur.
  if (document.documentElement.classList.contains('mobile')) {
    const head = panes()[0].head;
    if ($('toggle-left').parentElement !== head) head.prepend($('toggle-left'));
    if ($('toggle-right').parentElement !== head) head.append($('toggle-right'));
  } else {
    (cornerLeaf(root, 'left') as Pane).tabbar.prepend($('toggle-left'));
    (cornerLeaf(root, 'right') as Pane).tabbar.append($('toggle-right'));
  }
  markFocus();
  persist();
}

const MIN_PANE = 120;
/** Bölünmenin index ve index+1 sıradaki çocukları arasındaki tutamaç. */
function splitter(node: Split, index: number) {
  const el = h('div', { className: 'splitter' });
  const childEl = (i: number) => (node.children[i] as Pane | Split).el!;
  dragResize(el, () => {
    const row = node.dir === 'row';
    $('app').classList.toggle('rows', !row);
    const a = childEl(index).getBoundingClientRect();
    const b = childEl(index + 1).getBoundingClientRect();
    const start = row ? a.left : a.top;
    const total = row ? a.width + b.width : a.height + b.height;
    return (ev) => {
      node.sizes = resizePair(node.sizes, index, (row ? ev.clientX : ev.clientY) - start, total, MIN_PANE);
      for (const i of [index, index + 1]) childEl(i).style.flex = `${node.sizes[i]} 1 0px`;
      persist();
    };
  });
  return el;
}

/** Oturum kaydı: bölme ağacı (layout:<kasa>). İlk bölmenin sekmeleri eski biçimde de yazılır (tabs:<kasa>). */
function persist() {
  if (!vault || restoring) return;
  store.set('layout:' + vault.root, captureLayout());
  const first = panes()[0];
  locked.retain(new Set(panes().flatMap((p) => p.tabs.flatMap((t) => (t.path ? [t.path] : [])))));
  store.set('tabs:' + vault.root, { paths: first.tabs.map((t) => t.path), active: first.active });
}
const captureLayout = () =>
  serializeLayout(root, focused.id, (t: Tab) => t.path, (p: Pane) => ({ mode: p.mode })) as SavedLayout;

// ---------- Sekmeler ----------

/** Sürüklenen sekme (bölmeler arasında taşıma ve kenara bırakarak bölme). */
let dragTab: { pane: Pane; index: number } | null = null;

function renderTabs(pane: Pane) {
  pane.tabsEl.replaceChildren(
    ...pane.tabs.map((t, i) => {
      const close = h('button', { className: 'tab-close', title: `${L('Sekmeyi kapat')}${keyHint('close-tab') && ` (${keyHint('close-tab')})`}` });
      close.append(icon('x', 12));
      close.onclick = (e) => {
        e.stopPropagation();
        void closeTab(pane, i);
      };
      const el = h(
        'div',
        {
          className: 'tab' + (i === pane.active ? ' active' : ''),
          title: t.path ?? L('Boş sekme'),
          draggable: true,
          onclick: () => void activateTab(pane, i),
          onauxclick: (e: MouseEvent) => e.button === 1 && void closeTab(pane, i),
          oncontextmenu: (e: MouseEvent) =>
            contextMenu(e, [
              { label: L('Sağa böl'), run: () => void splitPane(pane, 'row', { path: t.path }) },
              { label: L('Aşağı böl'), run: () => void splitPane(pane, 'col', { path: t.path }) },
              t.path ? { label: L('Yan bölmede aç'), run: () => void openSide(t.path!, pane) } : null,
              t.path ? { label: L('Yeni pencerede aç'), run: () => void popOut(t.path!) } : null,
              null,
              { label: L('Sekmeyi kapat'), run: () => void closeTab(pane, i) },
              { label: L('Diğer sekmeleri kapat'), run: () => void closeOtherTabs(pane, i) },
              panes().length > 1 ? { label: L('Bölmeyi kapat'), run: () => void closePane(pane) } : null,
            ]),
        },
        h('span', { className: 'tab-title' }, t.path ? noteName(t.path) : L('Yeni sekme')),
        close,
      );
      el.addEventListener('dragstart', (e) => {
        dragTab = { pane, index: i };
        e.dataTransfer!.effectAllowed = 'move';
        e.dataTransfer!.setData('application/x-defter-tab', pane.id);
        el.classList.add('dragging');
        // Katmanlar sürükleme başladıktan sonra açılır (başlarken DOM değişirse sürükleme iptal olabilir).
        setTimeout(() => dragTab && $('pane-root').classList.add('tab-dragging'));
      });
      el.addEventListener('dragend', () => endTabDrag());
      return el;
    }),
  );
  pane.tabsEl.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  markStates();
  persist();
}

function endTabDrag() {
  dragTab = null;
  $('pane-root').classList.remove('tab-dragging');
  for (const el of document.querySelectorAll('.tab.dragging, .tab.drop-before, .tabs-strip.drop-end')) el.classList.remove('dragging', 'drop-before', 'drop-end');
  for (const el of document.querySelectorAll<HTMLElement>('.drop-zone[data-zone]')) delete el.dataset.zone;
}

/** Sekme bırakma hedefleri: sekme çubuğu (araya yerleştirir) ve sahne (kenarlar böler, orta taşır). */
function tabDropTarget(pane: Pane) {
  const clear = () => {
    for (const el of pane.tabbar.querySelectorAll('.drop-before, .drop-end')) el.classList.remove('drop-before', 'drop-end');
  };
  /** Bırakılacak sıra: imlecin solunda kalan sekme sayısı. */
  const indexAt = (x: number) =>
    [...pane.tabsEl.children].filter((el) => {
      const r = el.getBoundingClientRect();
      return x > r.left + r.width / 2;
    }).length;
  pane.tabbar.addEventListener('dragover', (e) => {
    if (!dragTab) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'move';
    clear();
    const at = indexAt(e.clientX);
    if (pane.tabsEl.children[at]) pane.tabsEl.children[at].classList.add('drop-before');
    else pane.tabsEl.classList.add('drop-end');
  });
  pane.tabbar.addEventListener('dragleave', clear);
  pane.tabbar.addEventListener('drop', (e) => {
    const drag = dragTab;
    if (!drag) return;
    e.preventDefault();
    const at = indexAt(e.clientX);
    endTabDrag();
    void moveTabTo(drag.pane, drag.index, pane, at);
  });

  type Zone = 'left' | 'right' | 'top' | 'bottom' | 'center';
  const zoneAt = (e: DragEvent): Zone => {
    const r = pane.dropEl.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const edge = Math.min(x, 1 - x, y, 1 - y);
    if (edge > 0.28) return 'center';
    return edge === x ? 'left' : edge === 1 - x ? 'right' : edge === y ? 'top' : 'bottom';
  };
  pane.dropEl.addEventListener('dragover', (e) => {
    if (!dragTab) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'move';
    pane.dropEl.dataset.zone = zoneAt(e);
  });
  pane.dropEl.addEventListener('dragleave', () => delete pane.dropEl.dataset.zone);
  pane.dropEl.addEventListener('drop', (e) => {
    const drag = dragTab;
    if (!drag) return;
    e.preventDefault();
    const zone = zoneAt(e);
    endTabDrag();
    if (zone === 'center') void moveTabTo(drag.pane, drag.index, pane);
    else void moveTabToSplit(drag.pane, drag.index, pane, zone === 'left' || zone === 'right' ? 'row' : 'col', zone === 'left' || zone === 'top');
  });
}

/** Etkin sekmenin editör durumunu, başka sekmeye geçmeden önce saklar. */
function stash(pane: Pane) {
  const t = tabOf(pane);
  if (!t?.path || !pane.path) return;
  t.state = pane.editor.state();
  t.home = pane.editor;
  t.scroll = pane.editor.scrollTop();
}

/** Not açıksa (herhangi bir bölmede) oradaki, belki henüz kaydedilmemiş metni verir. */
function liveText(path: string): string | null {
  return panes().find((p) => p.path === path)?.editor.text() ?? null;
}

/** Bölmenin etkin sekmesini ekrana getirir. Saklı durum güncel metinle aynıysa geri alma geçmişi korunur. */
async function showActive(pane: Pane, text?: string) {
  const t = tabOf(pane);
  const media = !!t.path && isMediaPath(t.path); // Ek dosyalar metin olarak okunmaz.
  const canvas = !!t.path && isCanvasPath(t.path);
  if (t.path && text == null && !media) {
    // Not başka bir bölmede de açıksa oradaki (belki henüz kaydedilmemiş) metin esas alınır.
    text = (canvas ? null : liveText(t.path)) ?? (await api.readNote(t.path).catch(() => null)) ?? undefined;
    if (!alive(pane) || tabOf(pane) !== t) return;
    if (text == null) t.path = t.state = null;
  }
  const sealed = !!t.path && text != null && !canvas && isEncrypted(text);
  const isNote = !!t.path && !canvas && !media && !sealed;
  pane.path = isNote ? t.path : null;
  pane.dirty = false;
  pane.error = null;
  hideGraph();
  let restored = false;
  if (t.path && text != null && isNote) {
    restored = !!t.state && t.state.doc.toString() === text;
    if (!restored) pane.editor.load(text);
    else if (t.home === pane.editor) pane.editor.restore(t.state!, t.scroll);
    else pane.editor.adopt(t.state!, t.scroll);
    recent = [t.path, ...recent.filter((p) => p !== t.path)].slice(0, 30);
    if (vault) store.set('recent:' + vault.root, recent);
    for (let d = dirname(t.path); d; d = dirname(d)) expanded.add(d);
  } else {
    pane.editor.load('');
    pane.previewEl.replaceChildren();
  }
  if (canvas && t.path) {
    const view = canvasOf(pane);
    if (!view.el.id && panes()[0] === pane) view.el.id = 'canvas';
    await view.show(t.path, text, pane === focused);
  } else await pane.canvas?.show(null);
  if (sealed) t.state = null;
  await (sealed ? lockedOf(pane) : pane.locked)?.show(sealed ? t.path : null, text);
  pane.fileView.show(media ? t.path : null);
  pane.emptyEl.hidden = !!t.path;
  pane.dirEl.textContent = t.path && dirname(t.path) ? dirname(t.path) + ' / ' : '';
  pane.titleEl.textContent = t.path ? noteName(t.path) : '';
  updateNav(pane);
  renderTabs(pane);
  renderPreview(pane);
  if (pane !== focused) return;
  markFocus();
  renderTree();
  void renderSide();
  // Canlı önizlemede yeni açılan not odaksız gelir ki ilk satır ham görünmesin;
  // daha önce üzerinde çalışılan sekmeye dönülünce imleç yerinde kalır.
  if (pane.path && (pane.mode === 'edit' || pane.mode === 'split' || (pane.mode === 'live' && restored))) pane.editor.focus();
  $('tree').querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  plugins.emit('note-open', pane.path);
}

async function activateTab(pane: Pane, i: number) {
  if (i === pane.active || !pane.tabs[i]) return;
  await save();
  if (!alive(pane) || !pane.tabs[i]) return;
  stash(pane);
  pane.active = i;
  await showActive(pane);
}

async function addTab(pane: Pane = focused) {
  await save();
  stash(pane);
  pane.tabs.splice(pane.active + 1, 0, newTab());
  pane.active++;
  await showActive(pane);
}

/** Sekmeyi kapatır. Bölmenin son sekmesi kapanınca bölme de kapanır (son bölme hariç: o boş kalır). */
async function closeTab(pane: Pane, i: number) {
  if (!pane.tabs[i]) return;
  if (i === pane.active) await save();
  if (!alive(pane) || !pane.tabs[i]) return;
  if (pane.tabs.length === 1 && panes().length > 1) return closePane(pane);
  pane.tabs.splice(i, 1);
  if (!pane.tabs.length) pane.tabs.push(newTab());
  if (i < pane.active) pane.active--;
  else if (i === pane.active) {
    pane.active = Math.min(i, pane.tabs.length - 1);
    return showActive(pane);
  }
  renderTabs(pane);
}

async function closeOtherTabs(pane: Pane, i: number) {
  await save();
  if (!alive(pane) || !pane.tabs[i]) return;
  stash(pane);
  pane.tabs = [pane.tabs[i]];
  pane.active = 0;
  await showActive(pane);
}

async function cycleTab(step: number, pane: Pane = focused) {
  if (pane.tabs.length > 1) await activateTab(pane, (pane.active + step + pane.tabs.length) % pane.tabs.length);
}

// ---------- Bölme işlemleri ----------

/** Canvas bir anda tek bölmede açık olur: yolu (etkin olsun olmasın) sekmesinde tutan bölme. */
const canvasHolder = (path: string) => (isCanvasPath(path) ? (panes().find((p) => p.tabs.some((t) => t.path === path)) ?? null) : null);

/**
 * Bölmeyi böler: yeni bölme sağa ('row') ya da aşağı ('col') açılır ve verilen dosyayı (verilmezse bölmedeki
 * etkin dosyayı) gösterir. Aynı not iki bölmede birden açık olabilir; canvas olamaz (yeni bölme boş açılır).
 */
async function splitPane(pane: Pane = focused, dir: 'row' | 'col' = 'row', opts: { path?: string | null; before?: boolean } = {}): Promise<Pane> {
  await save();
  if (!alive(pane)) pane = focused;
  let path = opts.path !== undefined ? opts.path : tabOf(pane).path;
  if (path && canvasHolder(path)) path = null;
  const tab = newTab(path);
  if (path && path === pane.path) {
    // Aynı not: imleç, kaydırma ve geri alma geçmişi yeni bölmeye de taşınır.
    tab.state = pane.editor.state();
    tab.home = pane.editor;
    tab.scroll = pane.editor.scrollTop();
  }
  const fresh = createPane([tab], 0, pane.mode);
  root = splitLeaf(root, pane.id, dir, fresh, opts.before) as PNode;
  focused = fresh;
  renderLayout();
  await showActive(fresh);
  return fresh;
}

/** Bölmeyi ağaçtan çıkarır (kaydetmeden); odak komşusuna geçer. Son bölme kapanmaz. */
function removePane(pane: Pane) {
  const all = panes();
  if (all.length < 2 || !all.includes(pane)) return;
  const at = all.indexOf(pane);
  root = removeLeaf(root, pane.id) as PNode;
  disposePane(pane);
  const refocus = focused === pane;
  if (refocus) focused = all[at - 1] ?? all[at + 1];
  renderLayout();
  if (refocus) {
    renderContext();
    plugins.emit('note-open', focused.path);
    // Klavye odağı kapanan bölmeyle birlikte kaybolmasın.
    if (focused.path && focused.mode !== 'preview') focused.editor.focus();
    else if (focused.canvas?.path()) focused.canvas.focus();
  }
}

/** Bölmeyi sekmeleriyle birlikte kapatır (önce kaydeder). */
async function closePane(pane: Pane = focused) {
  if (panes().length < 2) return toast(L('Tek bölme kapatılamaz.'));
  await save();
  removePane(pane);
}

async function closeOtherPanes(pane: Pane = focused) {
  await save();
  for (const p of panes()) if (p !== pane) removePane(p);
}

/**
 * Sekmeyi başka bir bölmeye (ya da aynı bölmede başka bir sıraya) taşır. Hedefte aynı dosya zaten açıksa
 * o sekme etkinleşir. Boşalan kaynak bölme kapanır.
 */
async function moveTabTo(from: Pane, index: number, to: Pane, at?: number) {
  await save();
  if (!alive(from) || !alive(to) || !from.tabs[index]) return;
  const tab = from.tabs[index];
  const wasActive = from.active === index;
  stash(from);
  if (to !== from) stash(to);
  const dup = to !== from && tab.path ? to.tabs.findIndex((t) => t.path === tab.path) : -1;
  if (dup >= 0) {
    moveTab(from, index, { tabs: [], active: 0 }, 0); // Kaynaktan çıkar; hedefteki sekme kullanılır.
    to.active = dup;
  } else moveTab(from, index, to, at ?? to.tabs.length);
  await settleMove(from, to, wasActive);
}

/** Sekmeyi hedef bölmenin kenarında açılan yeni bir bölmeye taşır (sekmeyi kenara sürükleyip bırakma). */
async function moveTabToSplit(from: Pane, index: number, target: Pane, dir: 'row' | 'col', before: boolean) {
  await save();
  if (!alive(from) || !alive(target) || !from.tabs[index]) return;
  if (from === target && from.tabs.length === 1) return; // Tek sekmesini kendi kenarına: değişecek bir şey yok.
  const wasActive = from.active === index;
  stash(from);
  const fresh = createPane([], 0, from.mode);
  root = splitLeaf(root, target.id, dir, fresh, before) as PNode;
  moveTab(from, index, fresh, 0);
  await settleMove(from, fresh, wasActive);
}

async function settleMove(from: Pane, to: Pane, fromChanged: boolean) {
  focused = to;
  if (!from.tabs.length) {
    if (panes().length > 1) {
      root = removeLeaf(root, from.id) as PNode;
      disposePane(from);
    } else from.tabs.push(newTab());
  }
  renderLayout();
  // Önce kaynak: taşınan canvas eski bölmede kapanmadan yenisinde açılmasın.
  if (alive(from) && from !== to) await (fromChanged ? showActive(from) : renderTabs(from));
  await showActive(to);
}

/** Etkin sekmeleri iki bölme arasında değiştirir (varsayılan: önceki bölmeyle). */
async function swapPanes(a: Pane = focused, b: Pane | null = cycleLeaf(root, a.id, -1) as Pane | null) {
  if (!b || a === b) return toast(L('Yer değiştirecek başka bölme yok.'));
  await save();
  if (!alive(a) || !alive(b)) return;
  const [ta, tb] = [tabOf(a), tabOf(b)];
  if (ta.path === tb.path) return;
  const clash = (p: Pane, own: Tab, t: Tab) => !!t.path && p.tabs.some((x) => x !== own && x.path === t.path);
  if (clash(a, ta, tb) || clash(b, tb, ta)) return toast(L('Bu not öteki bölmede zaten bir sekmede açık.'));
  stash(a);
  stash(b);
  a.tabs[a.active] = tb;
  b.tabs[b.active] = ta;
  // Önce ikisi de boşaltılır ki bir canvas iki bölmede birden açılmaya çalışmasın.
  await Promise.all([a.canvas?.show(null), b.canvas?.show(null)]);
  await showActive(a);
  await showActive(b);
}

function paneMenu(e: MouseEvent, pane: Pane) {
  const path = tabOf(pane).path;
  contextMenu(e, [
    { label: L('Sağa böl'), run: () => void splitPane(pane, 'row') },
    { label: L('Aşağı böl'), run: () => void splitPane(pane, 'col') },
    panes().length > 1 ? { label: L('Önceki bölmeyle yer değiştir'), run: () => void swapPanes(pane) } : null,
    path ? { label: L('Yeni pencerede aç'), run: () => void popOut(path) } : null,
    ...(pane.path ? [null, ...MODES.map((m) => ({ label: L`Görünüm: ${MODE_LABELS[m]}${m === pane.mode ? ' ✓' : ''}`, run: () => setMode(m, pane) }))] : []),
    panes().length > 1 ? null : null,
    panes().length > 1 ? { label: L('Diğer bölmeleri kapat'), run: () => void closeOtherPanes(pane) } : null,
    panes().length > 1 ? { label: L('Bölmeyi kapat'), run: () => void closePane(pane) } : null,
  ]);
}

// ---------- Not açma / kapama ----------

/**
 * Dosyayı (not, canvas, ek dosya) bir bölmede açar: verilmezse etkin bölmede. Bölmede zaten bir sekmede
 * açıksa o sekmeye geçilir; newTab yeni sekme açar, yoksa etkin sekmenin yerine gelir (geçmişe eklenerek).
 */
async function openNote(
  path: string,
  opts: { line?: number; history?: boolean; newTab?: boolean; focus?: boolean; pane?: Pane | null } = {},
) {
  await save();
  let text: string;
  try {
    text = isMediaPath(path) ? '' : ((isCanvasPath(path) ? null : liveText(path)) ?? (await api.readNote(path)));
  } catch {
    return toast(L`Açılamadı: ${path}`, 'error');
  }
  // Canvas zaten bir bölmede açıksa orası öne gelir.
  const pane = canvasHolder(path) ?? (opts.pane && alive(opts.pane) ? opts.pane : focused);
  const existing = pane.tabs.findIndex((t) => t.path === path);
  if (existing === pane.active) {
    // Zaten ekranda: yeniden yükleme, geri alma geçmişi korunsun.
    hideGraph();
    setFocused(pane);
    if (!pane.path) return pane.locked?.focus(); // Canvas, ek dosya, şifreli not
    if (opts.line != null) pane.editor.gotoLine(opts.line);
    if (pane.mode !== 'preview') pane.editor.focus();
    return;
  }
  stash(pane);
  if (existing >= 0) {
    pane.active = existing; // Her dosya bir bölmede en çok bir sekmede açık olur.
  } else if (opts.newTab && tabOf(pane).path) {
    pane.tabs.splice(pane.active + 1, 0, newTab(path));
    pane.active++;
  } else {
    const t = tabOf(pane);
    if (opts.history !== false && t.path) {
      t.back.push(t.path);
      t.fwd.length = 0;
    }
    t.path = path;
    t.state = null;
  }
  setFocused(pane);
  await showActive(pane, text);
  if (!pane.path) return pane.locked?.focus();
  pane.previewEl.scrollTop = 0;
  if (opts.line != null) pane.editor.gotoLine(opts.line);
  if (opts.focus && pane.mode !== 'preview') pane.editor.focusEnd();
}

async function navigate(pane: Pane, dir: 'back' | 'fwd') {
  const tab = tabOf(pane);
  const [from, to] = dir === 'back' ? [tab.back, tab.fwd] : [tab.fwd, tab.back];
  const exists = (p: string) => snap.notes.some((n) => n.path === p) || isCanvasFile(p);
  let target = from.pop();
  while (target && !exists(target)) target = from.pop();
  if (target) {
    // Hedef bu bölmede başka sekmede (ya da canvas ise başka bölmede) açıksa oraya geçilir.
    if (pane.tabs.some((t) => t !== tab && t.path === target) || (canvasHolder(target) ?? pane) !== pane) return openNote(target, { pane });
    if (tab.path) to.push(tab.path);
    await openNote(target, { history: false, pane });
  }
  if (alive(pane)) updateNav(pane);
}

/** Bağlantıyı açar ("Not", "Not#Başlık" ya da "#Başlık"); hedef yoksa notu oluşturur. pane: açılacağı bölme. */
async function openLink(raw: string, from = focused.path ?? '', inNewTab = false, pane: Pane | null = null) {
  const { target, heading } = splitLink(raw);
  const resolved = target ? resolve(target, from) : from;
  const opts = { newTab: inNewTab, pane };
  if (resolved && isCanvasPath(resolved)) return openNote(resolved, opts);
  if (resolved && isMediaPath(resolved)) {
    // Ek dosya görüntüleyici sekmesinde açılır; `[[belge.pdf#page=3]]` o sayfaya, vurgu bağlantısı o yere gider.
    // PDF başka bir bölmede zaten görünüyorsa (not yanında açıkken) orası kullanılır.
    const showing = !inNewTab && mediaKind(resolved) === 'pdf' ? panes().find((p) => p.fileView.path() === resolved) : null;
    await openNote(resolved, showing ? { pane: showing } : opts);
    return focused.fileView.goto(heading);
  }
  if (resolved && !isNotePath(resolved)) return void api.openFile(resolved);
  if (resolved) {
    await openNote(resolved, opts);
  } else {
    if (!target) return;
    const sealed = (pane ?? focused).locked?.path();
    if (sealed && !(await confirmDialog(L`“${target}” adlı bir not yok. Şifresiz bir dosya olarak oluşturulsun mu? (Adı şifreli notunun dışında görünür.)`, L('Oluştur')))) return;
    try {
      const path = await api.createNote(target.replace(/^\/+/, '') + '.md');
      await refresh();
      await openNote(path, { ...opts, focus: true });
      toast(L`“${noteName(path)}” oluşturuldu`);
    } catch (err) {
      return toast(message(err), 'error');
    }
  }
  // openNote hedef bölmeyi etkin bölme yapar.
  if (heading && focused.path && (!resolved || focused.path === resolved)) {
    const line = locate(focused.editor.text(), heading);
    if (line != null) revealLine(line);
  }
}
/** "Başlık" ya da "^blok-kimliği" hedefinin satırı. */
function locate(text: string, heading: string): number | null {
  if (heading.startsWith('^')) return findBlock(text, heading.slice(1))?.from ?? null;
  return parseHeadings(text).find((hd) => fold(hd.text) === fold(heading))?.line ?? null;
}

/** line: blok tutamacından gelen satır (0 tabanlı); yoksa imlecin olduğu blok. Başlıkta `[[Not#Başlık]]` kopyalanır. */
async function copyBlockLink(pane: Pane = activePane(), line?: number) {
  if (!pane.path) return toast(L('Önce bir not aç.'));
  const heading = line == null ? null : parseHeadings(pane.editor.text()).find((hd) => hd.line === line)?.text;
  const id = heading ? null : pane.editor.blockId(line);
  if (!heading && !id) return toast(L('İmleci bir paragrafa ya da liste öğesine koy.'));
  const link = `[[${linkName(pane.path)}#${heading ?? '^' + id}]]`;
  await navigator.clipboard.writeText(link);
  toast(L`Kopyalandı: ${link}`);
}

// ---------- Yan bölmede açma ----------

/**
 * "Yan bölmede aç" / Alt+tık: dosyayı `from` bölmesinin sağındaki bölmede (yeni sekmede) açar; sağda bölme
 * yoksa `from` sağa bölünür.
 */
async function openSide(path: string, from: Pane = focused): Promise<void> {
  if (!alive(from)) from = focused;
  if (canvasHolder(path)) return openNote(path);
  const right = neighbor(root, from.id, 'right') as Pane | null;
  if (right) return openNote(path, { pane: right, newTab: true });
  await splitPane(from, 'row', { path });
}

async function openSideLink(raw: string, from: string, pane: Pane = focused) {
  const { target, heading } = splitLink(raw);
  const resolved = target ? resolve(target, from) : from;
  if (!resolved) return openLink(raw, from, false, pane); // Olmayan not: bu bölmede oluşturulur.
  if (!isNotePath(resolved) && !isCanvasPath(resolved) && !isMediaPath(resolved)) return void api.openFile(resolved);
  await openSide(resolved, pane);
  if (isMediaPath(resolved)) return focused.fileView.goto(heading);
  const line = heading && focused.path === resolved ? locate(focused.editor.text(), heading) : null;
  if (line != null) revealLine(line);
}

// ---------- PDF vurguları (src/pdfview.ts, src/pdfnotes.ts) ----------

/** Notu editörünün dışından değiştirir: açıksa editör üzerinden (geri alınabilir, odak kaymaz), değilse dosyaya yazarak. */
async function editNote(path: string, change: (text: string) => string) {
  const pane = panes().find((p) => p.path === path);
  if (!pane) {
    const old = await api.readNote(path);
    const next = change(old);
    if (next !== old) await api.writeNote(path, next);
    noteCache.delete(path);
    return;
  }
  const { from, to, insert } = textChange(pane.editor.text(), change(pane.editor.text()));
  if (from !== to || insert) pane.editor.cm.dispatch({ changes: { from, to, insert }, userEvent: 'input' });
}
/** İki metin arasındaki tek değişen aralık (imleç ve kaydırma yerinde kalsın). */
function textChange(old: string, next: string) {
  let from = 0;
  const max = Math.min(old.length, next.length);
  while (from < max && old.charCodeAt(from) === next.charCodeAt(from)) from++;
  let end = 0;
  while (end < max - from && old.charCodeAt(old.length - 1 - end) === next.charCodeAt(next.length - 1 - end)) end++;
  return { from, to: old.length - end, insert: next.slice(from, next.length - end) };
}
const pdfNotes = createPdfNotes({
  read: (path) => Promise.resolve(liveText(path) ?? api.readNote(path).catch(() => null)),
  edit: editNote,
  async create(path, text) {
    await api.createNote(path, text);
    await refresh();
  },
  rename: (from, to) => movePath(from, to),
  exists: (path) => snap.notes.some((n) => n.path === path),
  resolve: (target, from) => resolve(target, from),
  // Not zaten bir bölmede açıksa orada, değilse PDF'in yanındaki bölmede gösterilir (telefonda aynı bölmede).
  async open(note, id, pdf) {
    const showing = panes().find((p) => p.path === note);
    if (showing) await openNote(note, { pane: showing });
    else if (document.documentElement.classList.contains('mobile')) await openNote(note);
    else await openSide(note, panes().find((p) => p.fileView.path() === pdf) ?? focused);
    const line = focused.path === note ? locate(focused.editor.text(), '^' + id) : null;
    if (line != null) revealLine(line);
  },
});

// ---------- Parola korumalı notlar (src/locked.ts) ----------

let sealedNotes = new Set<string>();
const lockedHost: Parameters<typeof createLocked>[0] = {
  liveText,
  save: () => save(),
  async converted(path) {
    for (const p of panes()) {
      // Eski düz metin ne bölmede ne de sekmenin saklı geri alma geçmişinde kalsın.
      if (p.path === path) p.dirty = false;
      for (const t of p.tabs) if (t.path === path) t.state = null;
    }
    await refresh();
    // Metin diskten verilir: bölmelerin editöründeki hâl dönüşümden öncekidir.
    const text = await api.readNote(path).catch(() => undefined);
    for (const p of panes()) if (tabOf(p).path === path) await showActive(p, text);
  },
  onState() {
    for (const p of panes()) if (p.locked?.path()) p.error = p.locked.error();
    markStates();
  },
  exists: (path) => snap.notes.some((n) => fold(n.path) === fold(path)),
  refresh,
  open: (path) => openNote(path),
  async askName() {
    const dir = notePath() ? dirname(notePath()!) : '';
    const name = await promptText(dir ? L`Yeni şifreli not — ${dir}/` : L('Yeni şifreli not'), L('Adsız'), invalidName);
    return name ? join(dir, name) + '.md' : null;
  },
  history: (path) => void sealedHistory(path),
};
const locked = createLocked(lockedHost);

/** Bölmenin şifreli not görünümü. Eklenti kod blokları çalışmaz, ek dosya kaydedilmez (ekler şifrelenemez). */
function lockedOf(pane: Pane): LockedView {
  const sealedPath = () => pane.locked?.path() ?? '';
  const base = hostFor(pane, () => {});
  return (pane.locked ??= locked.view(pane.stage, {
    ...base,
    openLink(target, inNewTab, inSide) {
      const { target: name, heading } = splitLink(target);
      if (!name) return pane.locked?.goto(heading);
      base.openLink(target, inNewTab, inSide);
    },
    codeBlock: (lang) => (isTableLang(lang) ? tableBlock(sealedPath()) : null),
    async attach() {
      toast(L('Şifreli nota dosya eklenmez: ekler şifrelenmeden kaydedilirdi.'), 'error');
      return '';
    },
  }));
}

function lockedCommands() {
  return [
    {
      id: 'encrypt-toggle',
      label: L('Notu şifrele / şifresini kaldır'),
      run: () => (focused.locked?.path() ? locked.removePassword(focused.locked.path()!) : focused.path ? locked.encrypt(focused.path) : toast(L('Önce bir not aç.'))),
    },
    { id: 'encrypt-new', label: L('Yeni şifreli not'), run: () => locked.newNote() },
    { id: 'encrypt-password', label: L('Şifreli notun parolasını değiştir'), run: () => (focused.locked?.path() ? locked.changePassword(focused.locked.path()!) : toast(L('Önce şifreli bir not aç.'))) },
    { id: 'encrypt-lock', label: L('Şifreli notları kilitle'), run: async () => (await locked.lockAll()) && toast(L('Şifreli notlar kilitlendi')) },
  ];
}

/** Şifreli dosyanın eski sürümleri: sürümler de şifrelidir ve kaydedildikleri andaki parolayla açılır. */
async function sealedHistory(path: string) {
  await save();
  const text = await api.readNote(path).catch(() => '');
  noteHistoryDialog({
    currentPath: () => path,
    currentText: () => text,
    replaceText(old) {
      if (!isEncrypted(old)) return toast(L('Bu sürüm şifresiz; şifreli notun üzerine yazılmadı. Metnini “Kopyala” ile alabilirsin.'), 'error');
      void api.writeNote(path, old).then(
        () => locked.changed([path]),
        (err) => toast(message(err), 'error'),
      );
    },
    refresh,
    open: (p) => openNote(p),
  });
}

/** Kapanırken kaydedilmemiş şifreli not varsa pencere, şifreleme ve yazma bitene kadar bekletilir. */
let leaving = false;
let reloadKey = 0;
window.addEventListener('keydown', (e) => (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) && (reloadKey = Date.now()), true);
function holdForSealed(e: BeforeUnloadEvent) {
  e.preventDefault();
  const again = Date.now() - reloadKey < 2000 ? () => location.reload() : () => window.close();
  void save().then(async () => {
    if (locked.pending() && !(await confirmDialog(L('Şifreli nottaki son değişiklikler kaydedilemedi. Yine de kapatılsın mı?'), L('Kaydetmeden kapat')))) return void api.windowSettled?.(0, false);
    leaving = true;
    again();
  });
}

// ---------- Ek pencere ----------

/** Dosyayı (not, canvas, ek dosya) aynı kasada ayrı bir pencerede açar. */
async function popOut(path: string) {
  await save(); // Yeni pencere diskteki hâli okur.
  await api.popout(path).catch((err) => toast(message(err), 'error'));
}
async function popOutLink(raw: string, from: string) {
  const { target } = splitLink(raw);
  const resolved = target ? resolve(target, from) : from;
  if (resolved && (isNotePath(resolved) || isCanvasPath(resolved) || isMediaPath(resolved))) return popOut(resolved);
  return openLink(raw, from, true);
}

// ---------- Not gömme ----------

function readCached(path: string) {
  const live = liveText(path);
  if (live != null) return Promise.resolve<string | null>(live);
  let hit = noteCache.get(path);
  if (!hit) noteCache.set(path, (hit = api.readNote(path).then((text) => (isEncrypted(text) ? L('*Bu not şifreli; içeriği burada gösterilmez.*') : text), () => null)));
  return hit;
}

/** `![[Not]]` / `![[Not#Başlık]]` için hedef notun (ya da bölümün) içeriğini öğeye yerleştirir. */
async function fillEmbed(el: HTMLElement, raw: string, from: string, seen: string[]) {
  const { target, heading } = splitLink(raw);
  const path = target ? resolve(target, from) : from;
  const fail = (text: string) => {
    el.classList.add('embed-error');
    el.textContent = text;
  };
  if (!path || !isNotePath(path)) return fail(L`Bulunamadı: ${raw}`);
  if ((target && seen.includes(path)) || seen.length > 3) return fail(L`İç içe gömme atlandı: ${noteName(path)}`);
  const text = await readCached(path);
  const section = text == null ? null : extractSection(text, heading);
  if (section == null) return fail(L`Bulunamadı: ${raw}`);
  const title = h(
    'span',
    { className: 'embed-title', title: L('Notu aç'), onclick: (e: MouseEvent) => void openLink(raw, from, false, paneOf(e.target as Element)) },
    noteName(path) + (heading ? ` › ${heading}` : ''),
  );
  const body = h('span', { className: 'embed-body markdown' });
  body.style.display = 'block';
  title.style.display = 'block';
  body.innerHTML = render(section, path);
  body.dataset.path = path;
  for (const box of body.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) box.disabled = true;
  body.addEventListener('click', onRenderedClick);
  el.replaceChildren(title, body);
  await fillEmbeds(body, path, [...seen, path]);
}

async function fillEmbeds(root: HTMLElement, from: string, seen: string[]) {
  const diagrams = Promise.all([fillDiagrams(root), fillTables(root, from), fillTasks(root, from)]); // Dışa aktarma, çizimlerin bitmesini de bekler.
  plugins.process(root, from);
  fillMedia(root);
  await Promise.all(
    [...root.querySelectorAll<HTMLElement>('.embed[data-embed]:not([data-done])')].map((el) => {
      el.dataset.done = '1';
      return fillEmbed(el, el.dataset.embed!, from, seen);
    }),
  );
  await diagrams;
}

/** Markdown bağlantısı: web adresi tarayıcıda, diğerleri not olarak açılır (toSide: sağdaki bölmede). */
function openHref(href: string, inNewTab = false, from = focused.path ?? '', toSide = false, pane: Pane | null = null) {
  if (/^(https?|mailto):/i.test(href)) return void api.openExternal(href);
  if (!href || href.startsWith('#')) return;
  let decoded = href;
  try {
    decoded = decodeURI(href);
  } catch {}
  const raw = decoded.replace(/\.md$/i, '');
  if (toSide) void openSideLink(raw, from, pane ?? focused);
  else void openLink(raw, from, inNewTab, pane);
}

// ---------- Önizleme ----------

function renderPreview(pane: Pane) {
  if (pane === focused) {
    updateStatus();
    renderOutline();
  }
  if (!pane.path || pane.mode === 'edit' || pane.mode === 'live') return;
  const el = pane.previewEl;
  const top = el.scrollTop;
  el.innerHTML = render(pane.editor.text(), pane.path);
  el.scrollTop = top;
  void fillEmbeds(el, pane.path, [pane.path]);
}

/** İşlenmiş Markdown içindeki tıklamalar (önizleme, canlı önizleme bileşenleri, gömülü notlar, canvas kartları). */
function onRenderedClick(e: MouseEvent) {
  const el = e.target as HTMLElement;
  const pane = paneOf(el);
  const from = el.closest<HTMLElement>('[data-path]')?.dataset.path ?? (pane ?? focused).path ?? '';
  if (el instanceof HTMLInputElement && el.type === 'checkbox') {
    e.preventDefault();
    // Gömülü notlar, önizleme kartları ve canvas kartları salt okunurdur.
    if (!pane || el.closest('.embed, .hover-card, .canvas-node') || el.dataset.line == null) return;
    return pane.editor.toggleTask(Number(el.dataset.line));
  }
  const link = el.closest('a');
  const tag = el.closest<HTMLElement>('.tag');
  if (tag) return searchFor('#' + tag.dataset.tag);
  if (!link) return;
  e.preventDefault();
  e.stopPropagation();
  const inNewTab = e.ctrlKey || e.metaKey;
  // Bağlantı kendi bölmesinde, Ctrl ile yeni sekmede, Alt ile sağdaki bölmede, Ctrl+Alt ile yeni pencerede açılır.
  if (link.classList.contains('wikilink')) {
    if (link.dataset.target == null) return;
    if (inNewTab && e.altKey) void popOutLink(link.dataset.target, from);
    else if (e.altKey) void openSideLink(link.dataset.target, from, pane ?? focused);
    else void openLink(link.dataset.target, from, inNewTab, pane);
    return;
  }
  openHref(link.getAttribute('href') ?? '', inNewTab, from, e.altKey, pane);
}
// Tablo görünümü (```tablo blokları, src/tableview.ts): not açma, özellik ve blok kaynağı yazma, yeni not.
initTableView({
  open: (path, inNewTab) => void openNote(path, { newTab: inNewTab }),
  openLink: (target, from, inNewTab) => void openLink(target, from, inNewTab),
  async setProps(path, changes) {
    const pane = panes().find((p) => p.path === path);
    // Açık not editöründen geçer (kaydedilmemiş metin korunur, geri alınabilir). Editör satır sonlarını LF yaptığı için
    // kaydedilmiş CRLF'li bir not bu yüzden baştan yazılmasın diye dosyasında değiştirilir; editör sonra yenilenir.
    if (pane && (unsaved(path) || !(await api.readNote(path)).includes('\r\n')) && alive(pane) && pane.path === path) {
      pane.editor.setText(changes.reduce((text, c) => setProperty(text, c.key, c.value), pane.editor.text()), false);
      await savePane(pane);
    } else {
      for (const c of changes) await api.setProperty(path, c.key, c.value);
      const apply = (text: string) => changes.reduce((t, c) => setProperty(t, c.key, c.value), text);
      for (const p of panes()) if (p.path === path) p.editor.sync(apply(p.editor.text()));
    }
    noteCache.delete(path);
  },
  canSetSource: (el, from) => paneOf(el)?.path === from && !el.closest('.embed, .hover-card, .canvas-node'),
  setSource(el, from, source, next) {
    const pane = paneOf(el);
    if (!pane || pane.path !== from || el.closest('.embed, .hover-card, .canvas-node')) return false;
    const live = el.closest<HTMLElement>('.cm-live-block');
    // Okuma görünümünde blok, aynı kaynaklı bloklar arasındaki sırasıyla bulunur.
    const twins = [...pane.previewEl.querySelectorAll<HTMLElement>('.tableview[data-tablo]')].filter((b) => b.dataset.tablo === source && !b.closest('.embed'));
    const text = replaceTableBlock(pane.editor.text(), live ? { pos: pane.editor.cm.posAtDOM(live) } : { source, nth: twins.indexOf(el) }, next);
    if (text == null) return false;
    pane.editor.setText(text, false);
    return true;
  },
  async createNote(dir, content, title) {
    const name = await promptText(L`Yeni not — ${title}${dir ? ` (${dir}/)` : ''}`, L('Adsız'), (v) =>
      invalidName(v) ?? (snap.notes.some((n) => n.path.toLowerCase() === `${join(dir, v)}.md`.toLowerCase()) ? L('Bu adda bir not var') : null),
    );
    if (!name) return null;
    const path = await api.createNote(join(dir, name) + '.md', content);
    void refresh();
    return path;
  },
  imageUrl(target, from) {
    if (/^https?:/i.test(target)) return target;
    const path = resolve(target, from);
    return path && IMAGE_EXT.test(path) ? vaultUrl(path) : null;
  },
  notice: (text, kind) => toast(text, kind),
});
/** Komut paleti: eklenecek görünümü sorar, başlangıç bloğunu imlece ekler. */
async function insertTableView() {
  const pane = activePane();
  if (!pane.path) return toast(L('Önce bir not aç.'));
  const res = await quickPick(L('Hangi görünüm eklensin?'), TABLE_STARTERS.map((s) => ({ label: s.label, detail: s.detail, value: s.view })), { create: false });
  const starter = res && 'value' in res && TABLE_STARTERS.find((s) => s.view === res.value);
  if (starter) pane.editor.insert(starter.text + '\n');
}

// Bağlantı üzerinde beklenince hedef notun önizleme kartı (src/hover.ts).
setupHover({
  from: (el) => el.closest<HTMLElement>('[data-path]')?.dataset.path ?? (paneOf(el) ?? focused).path ?? '',
  async load(raw, from) {
    const { target, heading } = splitLink(raw);
    const path = target ? resolve(target, from) : from;
    if (!path || !isNotePath(path) || (path === from && !heading)) return null;
    const text = await readCached(path);
    const section = text == null ? null : extractSection(text, heading);
    if (section == null) return null;
    return { title: noteName(path) + (heading ? ` › ${heading}` : ''), path, html: render(section, path) };
  },
  fill: (body, path) => fillEmbeds(body, path, [path]),
  onClick: onRenderedClick,
});

/** Bölmenin görünüm kipini öğelerine uygular. */
function applyMode(pane: Pane) {
  pane.workspace.className = 'workspace mode-' + pane.mode;
  pane.editor.setLive(pane.mode === 'live');
  for (const b of pane.modeBtns.querySelectorAll('button')) b.classList.toggle('active', b.dataset.mode === pane.mode);
}
/** Görünüm kipi bölmeye özgüdür; en son seçilen kip yeni bölmelerin (ve sonraki açılışın) varsayılanıdır. */
function setMode(next: Mode, pane: Pane = focused) {
  pane.mode = next;
  store.set('mode', next);
  applyMode(pane);
  renderPreview(pane);
  persist();
  if (next !== 'preview' && pane.path && pane === focused) pane.editor.focus();
}
// ---------- Dosya ağacı ----------

let dragged: string | null = null;

function dropTarget(el: HTMLElement, dir: string) {
  const ok = () =>
    dragged != null && dirname(dragged) !== dir && dragged !== dir && !(dir + '/').startsWith(dragged + '/');
  el.addEventListener('dragover', (e) => {
    if (!ok()) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.add('drop');
  });
  el.addEventListener('dragleave', () => el.classList.remove('drop'));
  el.addEventListener('drop', (e) => {
    el.classList.remove('drop');
    if (!ok()) return;
    e.preventDefault();
    e.stopPropagation();
    void movePath(dragged!, join(dir, basename(dragged!)));
  });
}

function draggable(el: HTMLElement, path: string) {
  el.draggable = true;
  el.addEventListener('dragstart', (e) => {
    dragged = path;
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('text/plain', path);
    if (isNotePath(path)) e.dataTransfer!.setData(NOTE_DRAG_TYPE, path);
    el.classList.add('dragging');
  });
  el.addEventListener('dragend', () => {
    dragged = null;
    el.classList.remove('dragging');
  });
}

function renderTree() {
  const build = (nodes: TreeNode[]): HTMLElement[] =>
    nodes.flatMap((n) => {
      if (n.type === 'file') {
        const row = h(
          'div',
          {
            className:
              'tree-row file' +
              (isCanvasPath(n.path) ? ' is-canvas' : '') +
              (isMediaPath(n.path) ? ' is-media' : '') +
              (sealedNotes.has(n.path) ? ' is-locked' : '') +
              (n.path === tabOf(focused).path ? ' active' : ''),
            title: n.path,
            onclick: (e: MouseEvent) => void openNote(n.path, { newTab: e.ctrlKey || e.metaKey }),
            onauxclick: (e: MouseEvent) => e.button === 1 && void openNote(n.path, { newTab: true }),
            oncontextmenu: (e: MouseEvent) => entryMenu(e, n),
          },
          h('span', { className: 'label' }, n.name),
        );
        if (sealedNotes.has(n.path)) row.append(h('span', { className: 'icon-lock', title: L('Şifreli not') }, icon('lock', 12)));
        draggable(row, n.path);
        return row;
      }
      const open = expanded.has(n.path);
      const caret = h('span', { className: 'caret' });
      caret.append(icon('chevron', 14));
      const row = h(
        'div',
        {
          className: 'tree-row dir' + (open ? ' open' : ''),
          title: n.path,
          onclick: () => {
            if (!expanded.delete(n.path)) expanded.add(n.path);
            store.set('expanded', [...expanded]);
            renderTree();
          },
          oncontextmenu: (e: MouseEvent) => entryMenu(e, n),
        },
        caret,
        h('span', { className: 'label' }, n.name),
      );
      draggable(row, n.path);
      dropTarget(row, n.path);
      return open ? [row, h('div', { className: 'tree-children' }, ...build(n.children ?? []))] : [row];
    });
  const rows = build(treeTools.sorted(snap.tree));
  $('tree').replaceChildren(
    ...(rows.length ? rows : [h('div', { className: 'tree-empty' }, L('Bu kasada henüz not yok. Ctrl+N ile ilk notunu oluştur.'))]),
  );
  bookmarks.update(); // Yıldız ve yer imi listesi etkin nota / kasaya göre güncellenir.
}
dropTarget($('files-pane'), '');

function entryMenu(e: MouseEvent, n: TreeNode) {
  const dir = n.type === 'dir' ? n.path : dirname(n.path);
  contextMenu(e, [
    n.type === 'file' ? { label: L('Yeni sekmede aç'), run: () => void openNote(n.path, { newTab: true }) } : null,
    n.type === 'file' ? { label: L('Yan bölmede aç'), run: () => void openSide(n.path) } : null,
    n.type === 'file' ? { label: L('Yeni pencerede aç'), run: () => void popOut(n.path) } : null,
    n.type === 'file' && isNotePath(n.path) && !sealedNotes.has(n.path) ? { label: L('Şununla karşılaştır…'), run: () => void compareNotes(compareHost, n.path) } : null,
    { label: L('Burada yeni not'), run: () => void newNote(dir) },
    { label: L('Burada yeni canvas'), run: () => void newCanvas(dir) },
    { label: L('Burada yeni klasör'), run: () => void newFolder(dir) },
    { label: bookmarks.hasEntry(n) ? L('Yer imini kaldır') : L('Yer imlerine ekle'), run: () => void bookmarks.toggleEntry(n) },
    null,
    { label: L('Yeniden adlandır / taşı'), run: () => void renameEntry(n.path, n.type === 'file') },
    { label: L('Çöp kutusuna taşı'), danger: true, run: () => void deleteEntry(n) },
  ]);
}
$('files-pane').addEventListener('contextmenu', (e) => {
  if (e.target !== e.currentTarget && e.target !== $('tree')) return;
  contextMenu(e, [
    { label: L('Yeni not'), run: () => void newNote('') },
    { label: L('Yeni canvas'), run: () => void newCanvas('') },
    { label: L('Yeni klasör'), run: () => void newFolder('') },
  ]);
});

const invalidName = (v: string) => (/[\\:*?"<>|#^[\]]/.test(v) ? L('Geçersiz karakter: \\ : * ? " < > | # ^ [ ]') : null);
const join = (dir: string, name: string) => (dir ? dir + '/' + name : name).replace(/\/+/g, '/').replace(/^\/|\/$/g, '');

async function newNote(dir = '') {
  const name = await promptText(dir ? L`Yeni not — ${dir}/` : L('Yeni not'), L('Adsız'), invalidName);
  if (!name) return;
  try {
    const path = await api.createNote(join(dir, name) + '.md');
    await refresh();
    await openNote(path, { focus: true });
  } catch (err) {
    toast(message(err), 'error');
  }
}

/** Boş bir canvas (JSON Canvas biçiminde pano) oluşturur ve açar. */
async function newCanvas(dir = '') {
  const name = await promptText(dir ? L`Yeni canvas — ${dir}/` : L('Yeni canvas'), L('Adsız'), invalidName);
  if (!name) return;
  try {
    const path = await api.createNote(join(dir, name) + '.canvas', '{\n\t"nodes": [],\n\t"edges": []\n}');
    await refresh();
    await openNote(path);
  } catch (err) {
    toast(message(err), 'error');
  }
}

async function newFolder(dir = '') {
  const name = await promptText(dir ? L`Yeni klasör — ${dir}/` : L('Yeni klasör'), '', invalidName);
  if (!name) return;
  const path = join(dir, name);
  await api.createFolder(path).catch((err) => toast(message(err), 'error'));
  expanded.add(path);
  await refresh();
}

/** Dosya ya da klasörü taşır; bütün bölmelerdeki sekmeler ve gezinme geçmişleri yeni yola uyarlanır. */
async function movePath(from: string, to: string) {
  if (from === to) return;
  await save();
  const pdfMoved = await pdfNotes.moving(from, to); // PDF'in vurgu notu da birlikte taşınır.
  try {
    await api.rename(from, to);
  } catch (err) {
    return toast(message(err), 'error');
  }
  locked.renamed((p) => (p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p));
  bookmarks.moved(from, to);
  workspaces.moved(from, to);
  const remap = (p: string) => (p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p);
  const all = panes();
  for (const p of all) stash(p);
  for (const list of [recent, ...all.flatMap((p) => p.tabs.flatMap((t) => [t.back, t.fwd]))]) list.splice(0, list.length, ...list.map(remap));
  // Açık sekmeler yeni yolu izler; etkin sekmesi taşınan bölmeler aşağıda yeniden gösterilir.
  const shown: Pane[] = [];
  for (const p of all) {
    for (const [i, t] of p.tabs.entries()) {
      if (!t.path || remap(t.path) === t.path) continue;
      t.path = remap(t.path);
      if (i !== p.active) continue;
      if (p.path) p.path = t.path;
      shown.push(p);
    }
  }
  for (const d of [...expanded]) if (remap(d) !== d) (expanded.delete(d), expanded.add(remap(d)));
  for (let d = dirname(to); d; d = dirname(d)) expanded.add(d);
  store.set('expanded', [...expanded]);
  await refresh();
  for (const p of shown) if (alive(p)) await showActive(p);
  // Açık notların içindeki bağlantılar güncellendiyse yeniden yüklenir.
  await reloadChanged();
  for (const p of panes()) await p.canvas?.reloadIfChanged();
  await pdfMoved();
}

async function renameEntry(path: string, isFile: boolean) {
  const ext = isFile ? path.slice(path.lastIndexOf('.')) : ''; // ".md" ya da ".canvas"
  const shown = path.slice(0, path.length - ext.length);
  const value = await promptText(L('Yeni ad — taşımak için klasör/ad yaz'), shown, invalidName);
  if (!value || value === shown) return;
  await movePath(path, join('', value) + ext);
}

async function deleteEntry(n: TreeNode) {
  const dir = n.type === 'dir';
  const question = dir ? L`“${n.name}” klasörü ve içindekiler çöp kutusuna taşınsın mı?` : L`“${n.name}” çöp kutusuna taşınsın mı?`;
  if (!(await confirmDialog(question, L('Çöp kutusuna taşı')))) return;
  const gone = (p: string | null) => !!p && (p === n.path || p.startsWith(n.path + '/'));
  for (const p of panes()) {
    if (gone(p.path)) p.dirty = false;
    if (p.canvas && gone(p.canvas.path())) p.canvas.discard();
  }
  try {
    await api.remove(n.path);
    locked.discard(gone);
    toast(dir ? L`“${n.name}” klasörü ve içindekiler çöp kutusuna taşındı` : L`“${n.name}” çöp kutusuna taşındı`);
  } catch (err) {
    toast(message(err), 'error');
  }
  await refresh();
  await dropMissingTabs();
}

/** Dosya kurtarma penceresinin (history.ts) komutun verildiği bölmeye erişimi. */
/** Karşılaştırma penceresi: okumadan önce açık notlardaki kaydedilmemiş değişiklikler yazılır. */
const compareHost: CompareHost = {
  notes: () => snap.notes.flatMap((n) => (n.encrypted ? [] : [n.path])),
  read: async (path) => (await save(), api.readNote(path)),
  open: (path, newTab) => void openNote(path, { newTab, focus: true }),
};

function historyHost(): HistoryHost {
  const pane = activePane();
  return {
    currentPath: () => pane.path,
    currentText: () => pane.editor.text(),
    replaceText: (text) => pane.editor.setText(text),
    refresh,
    open: (path) => openNote(path, { focus: true }),
  };
}

// ---------- Sağ panel ----------

async function renderSide() {
  void renderUnlinked();
  calendar.follow();
  const path = focused.path;
  const none = (text: string) => h('div', { className: 'none' }, text);
  if (!path) {
    for (const id of ['backlinks', 'outgoing', 'tags', 'backlinks-count', 'outgoing-count']) $(id).replaceChildren();
    return;
  }
  const [backl, out] = await Promise.all([api.backlinks(path), api.outgoing(path)]).catch(() => [[], []] as const);
  if (path !== focused.path) return;
  $('backlinks-count').textContent = backl.length ? String(backl.length) : '';
  $('outgoing-count').textContent = out.length ? String(out.length) : '';
  $('status-links').textContent = L`${backl.length} geri bağlantı`;
  $('backlinks').replaceChildren(
    ...(backl.length
      ? backl.map((b) =>
          h(
            'div',
            { className: 'item', title: b.path, onclick: () => void openNote(b.path, { line: b.lines[0]?.line }) },
            h('div', { className: 'title' }, noteName(b.path)),
            ...b.lines.slice(0, 3).map((l: LineHit) => h('div', { className: 'line' }, l.text)),
          ),
        )
      : [none(L('Bu nota bağlanan not yok.'))]),
  );
  $('outgoing').replaceChildren(
    ...(out.length
      ? out.map((o) =>
          h(
            'div',
            {
              className: 'item' + (o.path ? '' : ' missing'),
              title: o.path ?? L('Henüz yok — tıklayınca oluşturulur'),
              onclick: () => void openLink(o.target, path),
            },
            h('div', { className: 'title' }, o.path ? noteName(o.path) : o.target),
          ),
        )
      : [none(L('Bu notta bağlantı yok.'))]),
  );
  const tags = snap.notes.find((n) => n.path === path)?.tags ?? [];
  $('tags').replaceChildren(
    ...(tags.length
      ? tags.map((t) => h('span', { className: 'tag', onclick: () => searchFor('#' + t) }, '#' + t))
      : [none(L('Etiket yok.'))]),
  );
}

// ---------- Bağlantısız anmalar ve etiket bölmesi (ayrıntılar: tags.ts) ----------

const mentionsSection = createMentionsSection($('mentions-section'), $('mentions-head'), () => void renderUnlinked());

/** Bu notun adını/takma adını bağlantısız anan notlar. Bölüm daraltılmışsa hiç hesaplanmaz. */
async function renderUnlinked() {
  const path = focused.path;
  const items = path && !mentionsSection.collapsed() ? await api.unlinked(path).catch(() => []) : null;
  if (path !== focused.path) return;
  renderMentions($('mentions'), $('mentions-count'), items, {
    open: (p, line) => void openNote(p, { line }),
    link: (from, hit) => linkMention(path!, from, hit),
  });
}

/** `from` notundaki tek bir anmayı `target` notuna giden bağlantıya çevirir. */
async function linkMention(target: string, from: string, hit: MentionHit) {
  const stale = panes().some((p) => p.dirty);
  await save(); // Not açık ve kaydedilmemişse diskteki hâli eskidir; önce yaz.
  if (stale) {
    // Kayıt satırları kaydırmış olabilir: aynı anmayı güncel indekste yeniden bul.
    const fresh = (await api.unlinked(target).catch(() => [])).find((m) => m.path === from)?.lines ?? [];
    hit =
      fresh.find((l) => l.match === hit.match && l.line === hit.line && l.start === hit.start) ??
      fresh.find((l) => l.match === hit.match && l.text === hit.text) ??
      hit;
  }
  try {
    await api.linkMention(from, hit.line, hit.start, hit.end, hit.match, linkName(target));
  } catch (err) {
    toast(message(err), 'error');
  }
  await refresh();
  await reloadChanged([from]);
}

const tagPane = createTagPane($('tags-pane'), (tag) => searchFor('#' + tag));

// ---------- Yer imleri, çalışma alanları, ağaç sıralaması (ayrıntılar: bookmarks.ts, workspaces.ts, tree-tools.ts) ----------

const treeTools = createTreeTools($('tree'), {
  vaultRoot: () => vault?.root ?? null,
  changed: () => renderTree(),
  collapseAll: () => setExpanded([]),
  expandAll() {
    const dirs = (nodes: TreeNode[]): string[] => nodes.flatMap((n) => (n.type === 'dir' ? [n.path, ...dirs(n.children ?? [])] : []));
    setExpanded(dirs(snap.tree));
  },
});
function setExpanded(dirs: string[]) {
  expanded.clear();
  for (const d of dirs) expanded.add(d);
  store.set('expanded', dirs);
  renderTree();
}

/** İlk bölme dışındaki bölmelerde görünen notlar (eski `sides` alanı). */
const otherNotes = () => panes().slice(1).flatMap((p) => (p.path ? [p.path] : []));

const workspaces = createWorkspaces({
  capture: () => ({
    layout: captureLayout(),
    // Eski sürümler için: ilk bölmenin sekmeleri ve öteki bölmelerde görünen notlar.
    tabs: panes()[0].tabs.map((t) => t.path),
    active: panes()[0].active,
    side: otherNotes()[0] ?? null,
    sides: otherNotes(),
    mode: focused.mode,
    hideLeft: store.get('hideLeft', false),
    hideRight: store.get('hideRight', false),
    sideTab: SIDE_TABS.find((t) => !$(t + '-pane').hidden) ?? 'files',
  }),
  async apply(w) {
    await save();
    store.set('hideLeft', w.hideLeft);
    store.set('hideRight', w.hideRight);
    applyLayout();
    // Arama sekmesi odağı arama kutusuna taşıdığı için sol panel sekmesi düzenden önce seçilir.
    if (SIDE_TABS.includes(w.sideTab as SideTab) && !w.hideLeft) showSide(w.sideTab as SideTab);
    // Ağaç kaydı yoksa (eski sürümün kaydı) ana sekmeler + sağa dizilmiş yan bölmeler olarak kurulur.
    await restoreLayout(w.layout ?? (legacyLayout({ paths: w.tabs, active: w.active }, w.sides, MODES.includes(w.mode as Mode) ? w.mode : '') as SavedLayout));
  },
});

const bookmarks = createBookmarks($('bookmarks-pane'), {
  snapshot: () => snap,
  currentPath: () => tabOf(focused).path,
  activeNote() {
    const pane = activePane();
    return pane.path ? { path: pane.path, text: pane.editor.text(), blockId: () => pane.editor.blockId() } : null;
  },
  searchQuery: () => $<HTMLInputElement>('search-input').value.trim(),
  show: () => showSide('bookmarks'),
  footer: workspaces.el,
  async open(b, inNewTab) {
    if (b.kind === 'search') return searchFor(b.query!);
    if (b.kind === 'folder') {
      showSide('files');
      for (let d = b.path!; d; d = dirname(d)) expanded.add(d);
      store.set('expanded', [...expanded]);
      renderTree();
      const row = [...$('tree').querySelectorAll<HTMLElement>('.tree-row.dir')].find((r) => r.title === b.path);
      row?.scrollIntoView({ block: 'center' });
      row?.classList.add('bm-flash');
      return;
    }
    await openNote(b.path!, { newTab: inNewTab });
    if (!b.sub || focused.path !== b.path) return;
    const line = locate(focused.editor.text(), b.sub);
    if (line != null) revealLine(line);
    else toast(L`Bulunamadı: ${b.sub}`);
  },
});

// ---------- Görevler ve takvim (ayrıntılar: tasks.ts, task-edit.ts, calendar.ts) ----------

const calendar = createCalendar($('calendar-section'), {
  notes: () => snap.notes,
  currentPath: () => focused.path,
  tasksOn,
  openDay: (date, inNewTab) => dailyNote(date, inNewTab),
});
const tasks = initTasks($('tasks-pane'), {
  popout: !!POPOUT,
  vaultRoot: () => vault?.root ?? null,
  async open(path, line, inNewTab) {
    await openNote(path, { newTab: inNewTab });
    if (focused.path === path) revealLine(line);
  },
  editor: (path) => (focused.path === path ? focused : panes().find((p) => p.path === path))?.editor ?? null,
  async write(path, text) {
    await api.writeNote(path, text);
    noteCache.delete(path);
  },
  changed: () => calendar.render(),
  dayChanged: () => rerender(),
  show: () => showTasks(),
});
/** Mobilde yan paneller çekmecedir; kabuk (mobile/shell.ts) bu olayla ilgili çekmeceyi açar. */
const revealPanel = (side: 'left' | 'right') => document.dispatchEvent(new CustomEvent('defter:panel', { detail: side }));
const showTasks = () => (showSide('tasks'), revealPanel('left'));
$('tasks-btn').onclick = () => showSide($('tasks-pane').hidden || store.get('hideLeft', false) ? 'tasks' : 'files');

/** İmlecin olduğu satırı görev olarak düzenler; görev değilse önce göreve çevirir. */
async function editTaskAtCursor() {
  const pane = activePane();
  if (!pane.path) return toast(L('Önce bir not aç.'));
  if (pane.mode === 'preview') return toast(L('Görevi düzenlemek için editör görünümüne geç (Ctrl+E).'));
  const { cm } = pane.editor;
  const at = cm.state.doc.lineAt(cm.state.selection.main.head);
  const line = isTaskable(pane.editor.text(), at.number - 1) ? toTaskLine(at.text) : null;
  if (line == null) return toast(L('Başlık, kod bloğu ya da özellik satırı görev olamaz.'));
  const path = pane.path;
  const next = await taskDialog(line, line === at.text ? L('Görevi düzenle') : L('Yeni görev'));
  if (next == null || next === at.text) return;
  // Pencere açıkken not değişmiş olabilir (öteki pencere, eşitleme): satır yerinde değilse yazılmaz.
  const now = at.number <= cm.state.doc.lines ? cm.state.doc.line(at.number) : null;
  if (pane.path !== path || now?.text !== at.text) return toast(L('Not bu arada değişmiş; görev yazılmadı.'), 'error');
  cm.dispatch({ changes: { from: now.from, to: now.to, insert: next }, selection: { anchor: now.from + next.length }, userEvent: 'input' });
  cm.focus();
}

function toggleTaskAtCursor() {
  const pane = activePane();
  if (!pane.path) return toast(L('Önce bir not aç.'));
  const { cm } = pane.editor;
  if (!toggleTaskAt(cm, cm.state.doc.lineAt(cm.state.selection.main.head).number)) toast(L('İmleç bir görev satırında değil.'));
}

/** Etkin günlük nottan (yoksa bugünden) önceki / sonraki var olan günlük nota gider. */
function stepDaily(step: -1 | 1) {
  const path = calendar.neighbor(step);
  return path ? openNote(path) : toast(step < 0 ? L('Daha eski günlük not yok.') : L('Daha yeni günlük not yok.'));
}

const taskCommands = [
  { id: 'tasks', label: L('Görevler panelini aç'), run: () => showTasks() },
  { id: 'task-edit', label: L('Görevi düzenle: tarih, öncelik, tekrar… (imleçteki satır)'), run: editTaskAtCursor },
  { id: 'task-toggle', label: L('Görevi tamamla / yeniden aç (imleçteki satır)'), run: toggleTaskAtCursor },
  { id: 'insert-tasks', label: L('Görev listesi ekle'), run: () => (activePane().path ? activePane().editor.insert(taskStarter() + '\n') : toast(L('Önce bir not aç.'))) },
  { id: 'daily-prev', label: L('Önceki günlük not'), run: () => stepDaily(-1) },
  { id: 'daily-next', label: L('Sonraki günlük not'), run: () => stepDaily(1) },
  { id: 'calendar', label: L('Takvime git'), run: () => (store.get('hideRight', false) && toggleRight(), revealPanel('right'), calendar.focus()) },
];

// ---------- Arama ----------

type SideTab = 'files' | 'search' | 'tags' | 'bookmarks' | 'tasks';
const SIDE_TABS: SideTab[] = ['files', 'search', 'tags', 'bookmarks', 'tasks'];

function showSide(tab: SideTab) {
  if (store.get('hideLeft', false) || prefs().focusMode) togglePanel('hideLeft');
  for (const t of SIDE_TABS) $(t + '-pane').hidden = t !== tab;
  for (const b of document.querySelectorAll<HTMLElement>('.tabs button')) b.classList.toggle('active', b.dataset.tab === tab);
  $('tasks-btn').classList.toggle('on', tab === 'tasks');
  if (tab === 'tags') tagPane.focus();
  if (tab === 'tasks') tasks.shown();
  if (tab === 'search') {
    $<HTMLInputElement>('search-input').focus();
    $<HTMLInputElement>('search-input').select();
  }
}
document.querySelector('.tabs')!.addEventListener('click', (e) => {
  const tab = (e.target as HTMLElement).dataset.tab as SideTab | undefined;
  if (tab) showSide(tab);
});

function highlightTerms(text: string, terms: string[]): Node[] {
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
  if (!escaped.length) return [document.createTextNode(text)];
  return text
    .split(new RegExp(`(${escaped.join('|')})`, 'gi'))
    .map((part, i) => (i % 2 ? h('mark', {}, part) : document.createTextNode(part)));
}

async function runSearch() {
  replaceUi.sync();
  const q = $<HTMLInputElement>('search-input').value.trim();
  const box = $('search-results');
  if (!q) {
    const ops: [string, string][] = [
      [L('kelime başka'), L('ikisini de içeren notlar')],
      [L('"tam ifade"'), L('kelimeler yan yana')],
      [L('-kelime'), L('içermeyenler')],
      [L('tag:proje'), L('etiket (#proje de olur)')],
      [L('path:klasör'), L('yolunda geçen')],
      [L('file:ad'), L('dosya adında geçen')],
      ['/regex/', L('düzenli ifade')],
      ['a OR b', L('herhangi biri')],
    ];
    return box.replaceChildren(
      h('div', { className: 'tree-empty' }, L('Tüm notların içinde arar.')),
      h('div', { className: 'search-help' }, ...ops.map(([op, what]) => h('div', {}, h('code', {}, op), h('span', {}, what)))),
    );
  }
  const results = await api.search(q);
  if (q !== $<HTMLInputElement>('search-input').value.trim()) return;
  const terms = queryTerms(q);
  box.replaceChildren(
    ...(results.length
      ? results.map((r) =>
          h(
            'div',
            { className: 'result', onclick: () => void openNote(r.path, { line: r.hits[0]?.line }) },
            h('div', { className: 'name' }, ...highlightTerms(noteName(r.path), terms)),
            dirname(r.path) ? h('div', { className: 'path' }, dirname(r.path)) : null,
            ...r.hits.map((hit) =>
              h(
                'div',
                {
                  className: 'line',
                  onclick: (e: MouseEvent) => {
                    e.stopPropagation();
                    void openNote(r.path, { line: hit.line });
                  },
                },
                ...highlightTerms(hit.text, terms),
              ),
            ),
          ),
        )
      : [h('div', { className: 'tree-empty' }, L`“${q}” için sonuç yok.`)]),
  );
}
$('search-input').addEventListener('input', debounce(() => void runSearch(), 150));
$('search-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('search-results').querySelector<HTMLElement>('.result')?.click();
  if (e.key === 'Escape') (showSide('files'), focused.editor.focus());
});

const replaceUi = initReplace({
  save: () => save(),
  // Dosya izleyicinin bildirimini beklemeden açık notları yeni içerikle eşitle.
  async done(changed) {
    await refresh();
    await reloadChanged(changed);
    await runSearch();
  },
});

function searchFor(query: string) {
  showSide('search');
  $<HTMLInputElement>('search-input').value = query;
  void runSearch();
}

// ---------- Graf ----------

async function toggleGraph() {
  if (closeGraph) return hideGraph();
  await openGraph(false);
}
async function openGraph(local: boolean) {
  await save();
  const data = await api.graph();
  hideGraph();
  $('graph').hidden = false;
  $('graph-btn').classList.add('on');
  const key = vault ? 'graph:' + vault.root : null;
  closeGraph = showGraph($('graph').querySelector('canvas')!, data, {
    current: focused.path,
    local,
    settings: key ? { load: () => store.get<unknown>(key, null), save: (value) => store.set(key, value) } : undefined,
    onOpen: (node) => {
      if (node.kind === 'tag') return void (hideGraph(), searchFor('tag:' + node.label.slice(1)));
      if (node.kind === 'attachment') return void (isMediaPath(node.id) ? openNote(node.id) : api.openFile(node.id));
      void (node.exists ? openNote(node.id) : openLink(node.label, ''));
    },
  });
}
const localGraph = () => (focused.path ? openGraph(true) : toast(L('Yerel graf için önce bir not aç.')));
function hideGraph() {
  closeGraph?.();
  closeGraph = null;
  $('graph').hidden = true;
  $('graph-btn').classList.remove('on');
}
$('graph-btn').onclick = () => void toggleGraph();
$('graph-close').onclick = hideGraph;

// ---------- Komutlar ----------

async function quickSwitch() {
  const rank = new Map(recent.map((p, i) => [p, i]));
  const items = snap.notes
    .filter((n) => n.path !== focused.path)
    .flatMap((n) => [
      { label: noteName(n.path), detail: dirname(n.path), value: n.path },
      ...n.aliases.map((a) => ({ label: a, detail: `→ ${noteName(n.path)}`, value: n.path })),
    ])
    .concat(snap.files.filter((p) => (isCanvasPath(p) || isMediaPath(p)) && p !== tabOf(focused).path).map((p) => ({ label: basename(p), detail: dirname(p), value: p })))
    .sort((a, b) => (rank.get(a.value) ?? 1e9) - (rank.get(b.value) ?? 1e9) || a.label.localeCompare(b.label, 'tr'));
  const res = await quickPick(L('Not ara ya da oluştur…'), items);
  if (!res) return;
  if ('value' in res) return openNote(res.value);
  const problem = invalidName(res.create);
  if (problem) return toast(problem, 'error');
  const path = await api.createNote(join('', res.create) + '.md');
  await refresh();
  await openNote(path, { focus: true });
}

// ---------- Şablonlar ----------

/** Şablondaki {{title}}, {{date}}, {{time}} (ya da {{başlık}}, {{tarih}}, {{saat}}) yer tutucularını doldurur. day: {{date}} günü. */
function expandTemplate(text: string, title: string, day = new Date()) {
  const values: Record<string, string> = { title, başlık: title, date: today(day), tarih: today(day), time: clock(), saat: clock() };
  return text.replace(/\{\{\s*([\p{L}]+)\s*\}\}/gu, (m, key: string) => values[key.toLowerCase()] ?? m);
}

async function pickTemplate(): Promise<string | null> {
  const templates = snap.notes.filter((n) => n.path.startsWith(TEMPLATE_DIR + '/'));
  if (!templates.length) {
    toast(L`Şablon yok. “${TEMPLATE_DIR}” klasörüne not ekleyince burada listelenir.`);
    return null;
  }
  const res = await quickPick(
    L('Şablon seç…'),
    templates.map((n) => ({ label: noteName(n.path), detail: dirname(n.path), value: n.path })),
    { create: false },
  );
  return res && 'value' in res ? api.readNote(res.value) : null;
}

async function insertTemplate() {
  const pane = activePane();
  if (!pane.path) return toast(L('Önce bir not aç.'));
  const text = await pickTemplate();
  if (text != null) pane.editor.insert(expandTemplate(text, noteName(pane.path)));
}

async function newFromTemplate() {
  const text = await pickTemplate();
  if (text == null) return;
  const dir = focused.path ? dirname(focused.path) : '';
  const name = await promptText(dir ? L`Şablondan yeni not — ${dir}/` : L('Şablondan yeni not'), L('Adsız'), invalidName);
  if (!name) return;
  const path = join(dir, name) + '.md';
  if (snap.notes.some((n) => n.path === path)) return toast(L`Zaten var: ${path}`, 'error');
  await api.createNote(path, expandTemplate(text, basename(name)));
  await refresh();
  await openNote(path, { focus: true });
}

/** Günün (varsayılan: bugün) günlük notunu açar; yoksa şablondan oluşturur. */
async function dailyNote(day = new Date(), inNewTab = false) {
  const name = dailyName(day);
  const template = await api.readNote(`${TEMPLATE_DIR}/${basename(DAILY_DIR)}.md`).catch(() => null);
  const path = await api.createNote(`${DAILY_DIR}/${name}.md`, template != null ? expandTemplate(template, basename(name), day) : `# ${basename(name)}\n\n`);
  await refresh();
  await openNote(path, { focus: true, newTab: inNewTab });
}

// ---------- Komut paleti ----------

const nextMode = () => setMode(MODES[(MODES.indexOf(focused.mode) + 1) % MODES.length]);
const toggleLeft = () => $('toggle-left').click();
const toggleRight = () => $('toggle-right').click();

/** Etkin bölmedeki notu PDF'e aktarır ya da yazdırır. */
function exportActive(kind: ExportKind) {
  const pane = activePane();
  if (pane.locked?.path()) return toast(L('Şifreli notlar PDF\'e aktarılamaz ve yazdırılamaz; önce şifresini kaldır.'));
  if (!pane.path) return toast(L('Önce bir not aç.'));
  return exportNote(kind, pane.path, pane.editor.text(), { render, fill: (el, path) => fillEmbeds(el, path, [path]) });
}

/** keys: varsayılan kısayol(lar); kullanıcı Ayarlar > Kısayollar'dan değiştirebilir. hidden: palette listelenmez. */
const palette: { id: string; label: string; keys?: string | string[]; hidden?: boolean; available?: () => boolean; run: () => unknown }[] = [
  { id: 'palette', label: L('Komut paleti'), keys: ['Ctrl+P', 'Ctrl+Shift+P'], hidden: true, run: () => commandPalette() },
  { id: 'save', label: L('Kaydet'), keys: 'Ctrl+S', run: () => save() },
  { id: 'new', label: L('Yeni not'), keys: 'Ctrl+N', run: () => newNote(focused.path ? dirname(focused.path) : '') },
  { id: 'new-template', label: L('Şablondan yeni not'), run: newFromTemplate },
  { id: 'insert-template', label: L('Şablon ekle'), run: insertTemplate },
  { id: 'add-property', label: L('Özellik ekle'), run: () => (activePane().path ? activePane().editor.addProperty() : toast(L('Önce bir not aç.'))) },
  { id: 'insert-table-view', label: L('Tablo görünümü ekle'), run: insertTableView },
  { id: 'new-canvas', label: L('Yeni canvas'), run: () => newCanvas(tabOf(focused).path ? dirname(tabOf(focused).path!) : '') },
  { id: 'new-folder', label: L('Yeni klasör'), run: () => newFolder('') },
  { id: 'daily', label: L('Bugünün notunu aç'), keys: 'Ctrl+Shift+D', run: () => dailyNote() },
  { id: 'switch', label: L('Nota git (hızlı geçiş)'), keys: 'Ctrl+O', run: quickSwitch },
  { id: 'search', label: L('Notlarda ara'), keys: 'Ctrl+Shift+F', run: () => showSide('search') },
  { id: 'graph', label: L('Graf görünümünü aç / kapat'), keys: 'Ctrl+Shift+G', run: toggleGraph },
  { id: 'graph-local', label: L('Yerel grafı aç'), run: localGraph },
  { id: 'tab', label: L('Yeni sekme'), keys: 'Ctrl+T', run: () => addTab() },
  { id: 'close-tab', label: L('Sekmeyi kapat'), keys: 'Ctrl+W', run: () => closeTab(focused, focused.active) },
  { id: 'close-others', label: L('Diğer sekmeleri kapat'), run: () => closeOtherTabs(focused, focused.active) },
  { id: 'tab-next', label: L('Sonraki sekme'), keys: 'Ctrl+Tab', run: () => cycleTab(1) },
  { id: 'tab-prev', label: L('Önceki sekme'), keys: 'Ctrl+Shift+Tab', run: () => cycleTab(-1) },
  { id: 'split-right', label: L('Sağa böl'), run: () => splitPane(focused, 'row') },
  { id: 'split-down', label: L('Aşağı böl'), run: () => splitPane(focused, 'col') },
  { id: 'side', label: L('Bu notu yan bölmede aç'), run: () => (tabOf(focused).path ? openSide(tabOf(focused).path!) : toast(L('Önce bir not aç.'))) },
  { id: 'pane-next', label: L('Sonraki bölmeye geç'), keys: 'F6', run: () => focusPane(cycleLeaf(root, focused.id, 1) as Pane) },
  { id: 'pane-prev', label: L('Önceki bölmeye geç'), keys: 'Shift+F6', run: () => focusPane(cycleLeaf(root, focused.id, -1) as Pane) },
  { id: 'side-swap', label: L('Önceki bölmeyle yer değiştir'), run: () => swapPanes() },
  { id: 'side-close', label: L('Bölmeyi kapat'), run: () => closePane() },
  { id: 'side-close-all', label: L('Diğer bölmeleri kapat'), run: () => closeOtherPanes() },
  { id: 'popout', label: L('Bu notu yeni pencerede aç'), run: () => (tabOf(focused).path ? popOut(tabOf(focused).path!) : toast(L('Önce bir not aç.'))) },
  { id: 'block-link', label: L('Blok bağlantısını kopyala (imlecin olduğu paragraf)'), run: () => copyBlockLink() },
  { id: 'rename', label: L('Bu notu yeniden adlandır / taşı'), run: () => notePath() && renameEntry(notePath()!, true) },
  { id: 'export-pdf', label: L('PDF olarak dışa aktar'), run: () => exportActive('pdf') },
  { id: 'print', label: L('Yazdır'), run: () => exportActive('print') },
  { id: 'delete', label: L('Bu notu çöp kutusuna taşı'), run: () => notePath() && deleteEntry({ type: 'file', name: noteName(notePath()!), path: notePath()! }) },
  ...lockedCommands(),
  { id: 'compare', label: L('İki notu karşılaştır…'), run: () => compareNotes(compareHost, activePane().path) },
  { id: 'history', label: L('Dosya kurtarma: bu notun eski sürümleri'), run: () => (focused.locked?.path() ? sealedHistory(focused.locked.path()!) : noteHistoryDialog(historyHost())) },
  { id: 'history-deleted', label: L('Dosya kurtarma: silinen notlar'), run: () => deletedNotesDialog(historyHost()) },
  { id: 'fold-all', label: L('Tümünü katla'), run: () => activePane().editor.foldAll() },
  { id: 'unfold-all', label: L('Tümünü aç@@katlama'), run: () => activePane().editor.unfoldAll() },
  { id: 'mode-live', label: L('Görünüm: Canlı önizleme'), run: () => setMode('live') },
  { id: 'mode-edit', label: L('Görünüm: Kaynak'), run: () => setMode('edit') },
  { id: 'mode-split', label: L('Görünüm: Bölünmüş'), run: () => setMode('split') },
  { id: 'mode-preview', label: L('Görünüm: Oku'), run: () => setMode('preview') },
  { id: 'mode-next', label: L('Görünümü değiştir'), keys: 'Ctrl+E', run: nextMode },
  { id: 'left', label: L('Sol paneli gizle / göster'), run: toggleLeft },
  { id: 'right', label: L('Sağ paneli gizle / göster'), run: toggleRight },
  { id: 'theme', label: L('Açık / koyu tema'), run: () => $('theme-btn').click() },
  { id: 'back', label: L('Geri'), keys: 'Alt+←', run: () => navigate(focused, 'back') },
  { id: 'forward', label: L('İleri'), keys: 'Alt+→', run: () => navigate(focused, 'fwd') },
  { id: 'settings', label: L('Ayarlar'), keys: 'Ctrl+,', run: () => openSettings() },
  { id: 'hotkeys', label: L('Kısayolları düzenle'), run: () => openSettings('hotkeys') },
  { id: 'sync', label: L('Şimdi eşitle'), run: () => syncCommand() },
  { id: 'sync-settings', label: L('Eşitleme ayarları'), run: () => openSettings('sync') },
  { id: 'snippets-reload', label: L('CSS parçacıklarını yeniden yükle'), run: () => loadSnippets() },
  { id: 'plugins', label: L('Eklentiler'), run: pluginDialog },
  { id: 'plugins-reload', label: L('Eklentileri yeniden yükle'), run: loadPlugins },
  { id: 'vault', label: L('Kasayı değiştir'), run: () => chooseVault() },
];

/** Kısayol atanabilen bütün komutlar. Eklenti komutları önde: aynı varsayılan kısayolda eskisi gibi onlar kazanır. */
const allCommands = () => [
  ...plugins.commands().map((c) => ({ id: 'plugin:' + c.id, label: c.name, keys: c.keys, hidden: false, plugin: true, available: c.available, run: () => plugins.run(c) })),
  ...palette,
];

async function commandPalette() {
  const all = allCommands().filter((c) => !c.hidden && c.available?.() !== false).sort((a, b) => Number('plugin' in a) - Number('plugin' in b));
  const res = await quickPick(
    L('Komut ara…'),
    all.map((c) => ({ label: c.label, alt: sourceOf(c.label), detail: keysOf(c.id).join(' · '), value: c.id })),
    { create: false },
  );
  if (res && 'value' in res) await all.find((c) => c.id === res.value)?.run();
}

// Web sitesi olarak dışa aktarma (src/site.ts): palet komutu ve sol alttaki düğme.
const site = initSite({ vault: () => vault, snapshot: () => snap, resolve: (target, from) => resolve(target, from), save: () => save() });
// Yer imi, çalışma alanı ve dosya ağacı komutları palete ve kısayol ayarlarına eklenir.
palette.push(...bookmarks.commands, ...workspaces.commands, ...treeTools.commands, ...site.commands, ...taskCommands);
palette.push(...updateCommands);
// "İçe aktar…" (src/importer.ts) ve "Web sayfasını kaydet…" (src/clipper.ts).
const importer = initImporter({ vault: () => vault, refresh, open: (path) => openNote(path) });
const clipper = initClipper({ vault: () => vault, snapshot: () => snap, refresh, open: (path) => openNote(path), render: (source) => render(source, ''), primary: !POPOUT });
palette.push(...importer.commands, ...clipper.commands);

// Kart tekrarı (src/cards.ts) ve sunum kipi (src/slides.ts).
const rendering = { render: (text: string, path: string) => render(text, path), fill: (el: HTMLElement, path: string) => fillEmbeds(el, path, [path]), onClick: onRenderedClick };
const cards = createCards({
  ...rendering,
  accepts: (path) => !path.startsWith(TEMPLATE_DIR + '/'),
  save: () => save(),
  async open(path, line) {
    await openNote(path);
    if (focused.path === path) revealLine(line);
  },
});
const slides = createSlides({
  ...rendering,
  note() {
    const { path, editor } = activePane();
    const { doc, selection } = editor.cm.state;
    return path ? { path, text: editor.text(), line: doc.lineAt(selection.main.head).number - 1 } : null;
  },
});
palette.push(...cards.commands, ...slides.commands);

// Blok araçları (src/blocks.ts, zoom.ts, focus.ts, seltoolbar.ts) ve rastgele not.
const withEditor = (run: (editor: Editor) => unknown) => () => {
  const pane = activePane();
  if (!pane.path || pane.mode === 'preview') return toast(pane.path ? L('Okuma görünümünde düzenlenemez.') : L('Önce bir not aç.'));
  return run(pane.editor);
};
function randomNote() {
  const pool = snap.notes.filter((n) => n.path !== focused.path && !n.path.startsWith(TEMPLATE_DIR + '/'));
  if (!pool.length) return toast(L('Açılacak başka not yok.'));
  return openNote(pool[Math.floor(Math.random() * pool.length)].path);
}
function toggleFocusMode() {
  setPrefs({ focusMode: !prefs().focusMode });
  const keys = keyHint('focus-mode');
  if (!prefs().focusMode) return;
  toast(keys ? L`Odak modu açık. Çıkmak için komut paletinden “Odak modu” ya da ${keys}.` : L('Odak modu açık. Çıkmak için komut paletinden “Odak modu”.'));
}
palette.push(
  { id: 'random-note', label: L('Rastgele not aç'), run: randomNote },
  { id: 'focus-mode', label: L('Odak modu'), run: toggleFocusMode },
  { id: 'typewriter', label: L('Daktilo kaydırması'), run: () => (setPrefs({ typewriter: !prefs().typewriter }), toast(prefs().typewriter ? L('Daktilo kaydırması açık.') : L('Daktilo kaydırması kapalı.'))) },
  { id: 'zoom', label: L('Başlığa / liste öğesine yakınlaş (ya da çık)'), keys: 'Ctrl+.', run: withEditor((e) => e.toggleZoom() || toast(L('İmleci bir başlık bölümüne ya da liste öğesine koy.'))) },
  { id: 'zoom-out', label: L('Yakınlaşmadan çık: notun tamamı'), run: withEditor((e) => e.zoomOut()) },
  { id: 'block-menu', label: L('Blok menüsü (imlecin olduğu blok)'), run: withEditor((e) => e.blockMenu() || toast(L('İmleci bir bloğa koy.'))) },
  { id: 'format-bold', label: L('Biçim: Kalın'), keys: 'Ctrl+B', run: withEditor((e) => e.format('bold')) },
  { id: 'format-italic', label: L('Biçim: İtalik'), run: withEditor((e) => e.format('italic')) },
  { id: 'format-strike', label: L('Biçim: Üstü çizili'), run: withEditor((e) => e.format('strike')) },
  { id: 'format-highlight', label: L('Biçim: Vurgu'), run: withEditor((e) => e.format('highlight')) },
  { id: 'format-code', label: L('Biçim: Kod'), run: withEditor((e) => e.format('code')) },
  { id: 'format-link', label: L('Biçim: Bağlantı'), run: withEditor((e) => e.format('link')) },
  { id: 'format-wikilink', label: L('Biçim: Not bağlantısı'), run: withEditor((e) => e.format('wikilink')) },
);

// ---------- Eklentiler ----------

const enabledPlugins = () => (vault ? store.get<string[]>('plugins:' + vault.root, []) : []);

/** Etkin eklentileri (yeniden) yükler; listede artık olmayanları kapatır. */
async function loadPlugins(): Promise<PluginInfo[]> {
  const list = vault ? await api.listPlugins().catch(() => []) : [];
  const enabled = enabledPlugins();
  plugins.unloadAll();
  for (const info of list) if (enabled.includes(info.id)) await plugins.load(info);
  await obsidian.reload(); // .obsidian/plugins altındaki etkin Obsidian eklentileri
  return list;
}

async function pluginDialog() {
  let list = await loadPluginList();
  async function loadPluginList() {
    return vault ? api.listPlugins().catch(() => [] as PluginInfo[]) : [];
  }
  openModal(
    (close) => {
      const rows = h('div', { className: 'plugin-list' });
      const draw = () =>
        rows.replaceChildren(
          ...(list.length
            ? list.map((info) => {
                const box = h('input', { type: 'checkbox', checked: enabledPlugins().includes(info.id) });
                box.onchange = async () => {
                  const next = enabledPlugins().filter((id) => id !== info.id);
                  if (box.checked) next.push(info.id);
                  store.set('plugins:' + vault!.root, next);
                  if (box.checked) await plugins.load(info);
                  else plugins.unload(info.id);
                  draw();
                };
                const error = plugins.error(info.id);
                return h(
                  'label',
                  { className: 'plugin-row', dataset: { plugin: info.id } },
                  box,
                  h(
                    'div',
                    {},
                    h('div', { className: 'name' }, info.name, info.version ? h('span', { className: 'version' }, info.version) : null),
                    info.description ? h('div', { className: 'desc' }, info.description) : null,
                    error ? h('div', { className: 'error' }, L`Yüklenemedi: ${error}`) : null,
                  ),
                );
              })
            : [h('div', { className: 'tree-empty' }, L('Bu kasada eklenti yok. Örnek eklentiyi oluşturup inceleyebilirsin.'))]),
        );
      draw();
      const button = (label: string, run: () => unknown) => h('button', { onclick: () => void run() }, label);
      return h(
        'div',
        { className: 'modal plugins' },
        h('h4', {}, L('Eklentiler')),
        h(
          'div',
          { className: 'plugin-warning' },
          L('Eklentiler bu kasadaki .defter/plugins klasöründen yüklenen kodlardır; notlarını okuyabilir ve değiştirebilir. Yalnızca içeriğini bildiğin eklentileri etkinleştir.'),
        ),
        rows,
        obsidian.section(),
        h(
          'div',
          { className: 'actions' },
          button(L('Klasörü aç'), () => api.openPluginFolder()),
          button(L('Örnek eklenti oluştur'), async () => {
            await api.createSamplePlugin();
            list = await loadPluginList();
            draw();
          }),
          button(L('Yeniden yükle'), async () => {
            list = await loadPlugins();
            draw();
            toast(L('Eklentiler yeniden yüklendi'));
          }),
          button(L('Kapat'), close),
        ),
      );
    },
    () => {},
  );
}
$('plugins-btn').onclick = () => void pluginDialog();

// ---------- Ayarlar ----------

initSettings({
  commands: allCommands,
  vaultRoot: () => vault?.root ?? null,
  themeChanged: () => (applyTheme(), rerender()), // Diyagramlar temaya göre çizilir.
  save,
  changed: () => (applyPrefs(), tasks.prefsChanged()), // Takvim de yenilenir (günlük not klasörü, hafta numaraları).
});
$('settings-btn').onclick = () => openSettings();
// Güncelleme durumu; "hazır" bildirimi yalnız ana pencerede gösterilir.
initUpdate({ notify: !POPOUT, beforeInstall: () => save() });

const commands: Record<string, () => unknown> = {
  new: () => newNote(focused.path ? dirname(focused.path) : ''),
  switch: quickSwitch,
  daily: () => dailyNote(),
  graph: toggleGraph,
  tab: () => addTab(),
  palette: commandPalette,
};
$('new-note').onclick = () => void commands.new();
$('new-folder').onclick = () => void newFolder('');
$('daily').onclick = () => void dailyNote();
$('switch-btn').onclick = () => void quickSwitch();

window.addEventListener(
  'keydown',
  (e) => {
    if (isModalOpen() || !vault) return;
    if (e.key === 'Escape' && closeGraph) return hideGraph();
    // Kısayollar tek tablodan çözülür: komutların varsayılanları + Ayarlar > Kısayollar'daki atamalar.
    const id = commandForKey(e);
    const cmd = id ? allCommands().find((c) => c.id === id) : null;
    if (!cmd) return;
    e.preventDefault();
    e.stopPropagation();
    void cmd.run();
  },
  true,
);

// ---------- Kasa durumu ----------

/** İndeks anlık görüntüsünü yeniler ve ona bağlı her şeyi yeniden çizer. */
async function refresh() {
  snap = await api.snapshot();
  snapVersion++;
  noteCache.clear();
  sealedNotes = new Set(snap.notes.flatMap((n) => (n.encrypted ? [n.path] : [])));
  resolve = createResolver(
    [...snap.notes.map((n) => n.path), ...snap.files],
    snap.notes.map((n) => [n.path, n.aliases] as [string, string[]]),
  );
  const counts = new Map<string, number>();
  for (const n of snap.notes) {
    const key = noteName(n.path).toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  completions = snap.notes.flatMap((n) => {
    const unique = counts.get(noteName(n.path).toLowerCase()) === 1;
    const label = unique ? noteName(n.path) : n.path.slice(0, -3);
    return [
      { label, detail: dirname(n.path) },
      // Takma ad seçilirse bağlantı gerçek ada gider, görünen metin takma ad olur.
      ...n.aliases.map((a) => ({ label: a, detail: `→ ${label}`, insert: `${label}|${a}` })),
    ];
  });
  renderTree();
  tagPane.render(snap.notes);
  cards.vaultChanged(snap.notes);
  for (const p of panes()) {
    p.editor.refreshLinks();
    p.locked?.refreshLinks();
    p.schedulePreview();
  }
  void renderSide();
  plugins.emit('vault-change');
}

/**
 * Açık notlar diskte değiştiyse yeniden yükler (only verilirse yalnız o yollar). Notu gösteren bölmelerden
 * birinde kaydedilmemiş değişiklik varsa hiçbirine dokunulmaz (o metin esastır; bölmeler birbirinden ayrışmasın).
 */
async function reloadChanged(only?: string[]) {
  const paths = [...new Set(panes().flatMap((p) => (p.path ? [p.path] : [])))].filter((p) => !only || only.includes(p));
  await Promise.all(
    paths.map(async (path) => {
      const showing = () => panes().filter((p) => p.path === path);
      if (unsaved(path)) return;
      const text = await api.readNote(path).catch(() => null);
      if (text == null || unsaved(path)) return;
      // Not başka bir yerde şifrelendi: eski düz metin ekranda ve bellekte kalmasın.
      if (isEncrypted(text)) return void (await lockedHost.converted(path));
      for (const p of showing()) {
        if (p.editor.text() === text) continue;
        p.editor.replace(text);
        renderPreview(p);
      }
    }),
  );
}

/**
 * Dosyası artık var olmayan sekmeleri kapatır; bütün sekmeleri kaybolan bölme de kapanır (son bölme boş kalır).
 * Kaydedilmemiş değişikliği olan etkin sekme açık kalır.
 */
async function dropMissingTabs() {
  const exists = (p: string) => snap.notes.some((n) => n.path === p) || isCanvasFile(p);
  for (const pane of panes()) {
    for (const t of pane.tabs) (t.back = t.back.filter(exists)), (t.fwd = t.fwd.filter(exists));
    const keep = pane.tabs.filter((t, i) => !t.path || exists(t.path) || (i === pane.active && (pane.dirty || pane.locked?.dirty())));
    if (keep.length === pane.tabs.length) {
      updateNav(pane);
      continue;
    }
    if (!keep.length && panes().length > 1) {
      removePane(pane);
      continue;
    }
    const wasActive = tabOf(pane);
    pane.tabs = keep.length ? keep : [newTab()];
    const at = pane.tabs.indexOf(wasActive);
    pane.active = at >= 0 ? at : Math.min(pane.active, pane.tabs.length - 1);
    if (at >= 0) renderTabs(pane);
    else await showActive(pane);
  }
}

async function vaultChanged(paths: string[]) {
  await refresh();
  await dropMissingTabs();
  await reloadChanged(paths);
  await locked.changed(paths);
  for (const p of panes()) (p.canvas?.vaultChanged(paths), p.fileView.vaultChanged(paths));
}
api.onVaultChanged(vaultChanged);
// Git ile eşitleme (src/gitsync.ts): yalnız ana pencere eşitler; ek pencereler kaydetme isteklerine uyar.
initGitSync({ popout: !!POPOUT, vaultRoot: () => vault?.root ?? null, save, reload: vaultChanged, openSettings: () => openSettings('sync') });
initGithubSync({ popout: !!POPOUT, vaultRoot: () => vault?.root ?? null, openSettings: () => openSettings('sync') }); // src/ghsync.ts
// Başka bir pencere yer imlerini ya da çalışma alanlarını yazdı: eski listeyle üzerine yazmamak için yeniden oku.
api.onDataChanged((name) => void (name === 'cards.json' ? cards.reload() : name === 'bookmarks.json' ? bookmarks.load() : workspaces.load()));
// Ana süreç bu (ek) pencereyi kapatmak istiyor: önce kaydet.
api.onFlush(() => void save().finally(() => api.closeWindow()));
// Tepsi menüsü ve bildirimler; pencere arka plana çekilirken kaydetme ve kilitleme (src/reminders.ts).
if (!POPOUT) {
  initBackground({
    commands: { daily: () => dailyNote(), new: () => newNote(''), tasks: () => showTasks() },
    async settle() {
      const locks = await locked.lockAll();
      await save();
      await tasks.settled();
      return locks;
    },
  });
}
// Tema öteki pencerede değişti.
window.addEventListener('storage', (e) => e.key === 'theme' && (applyTheme(), rerender()));

async function chooseVault() {
  if (POPOUT) return toast(L('Kasa ana pencereden değiştirilir.'));
  if (!(await locked.lockAll())) return; // Kaydedilemeyen şifreli metin başka kasaya yazılmasın.
  await save();
  await tasks.settled();
  const next = await api.chooseVault();
  if (next) await start(next);
}
$('vault-btn').onclick = () => void chooseVault();
$('welcome-choose').onclick = () => void chooseVault();

/**
 * Kasanın oturum kaydı: bölme ağacı (layout:<kasa>). Yoksa eski sürümlerin kaydı okunur: ana bölmenin
 * sekmeleri (tabs:<kasa>) ve yan bölmeler (sides:<kasa> dizisi ya da en eski tek `side:<kasa>` yolu) —
 * yan notlar ana bölmenin sağına birer bölme olarak açılır.
 */
function savedSession(vaultRoot: string): SavedLayout {
  const layout = normalizeLayout(store.get<unknown>('layout:' + vaultRoot, null));
  if (layout) return layout as SavedLayout;
  const oldSide = store.get<string | null>('side:' + vaultRoot, null);
  const sides = store.get<unknown>('sides:' + vaultRoot, null) ?? (oldSide ? [oldSide] : []);
  const tabs = store.get<unknown>('tabs:' + vaultRoot, { paths: [], active: 0 });
  return legacyLayout(tabs, sides, store.get<string>('mode', '')) as SavedLayout;
}
/** Ayarlarda sabit bir başlangıç görünümü seçiliyse kayıtlı kipler yok sayılır (bölmeler o kiple açılır). */
function withStartMode(saved: SavedLayout): SavedLayout {
  if (prefs().defaultMode === 'last') return saved;
  const strip = (n: SavedNode): SavedNode => (n.type === 'leaf' ? { type: 'leaf', tabs: n.tabs, active: n.active } : { ...n, children: n.children.map(strip) });
  return { ...saved, root: strip(saved.root) };
}

async function start(info: VaultInfo | null) {
  restoring = true; // Önceki kasanın düzeni yeni kasanın kaydına yazılmasın.
  vault = info;
  $('welcome').hidden = !!vault;
  $('app').hidden = !vault;
  plugins.unloadAll();
  obsidian.unloadAll();
  void loadSnippets(); // Etkin CSS parçacıkları kasaya göre yeniden uygulanır.
  if (!vault) return;
  $('vault-name').textContent = vault.name;
  $('vault-btn').title = L`${vault.root}\nKasayı değiştirmek için tıkla`;
  document.title = `${vault.name} — Onedaisy Note`;
  recent = store.get<string[]>('recent:' + vault.root, []);
  // Ek pencere yalnız kendisine verilen dosyayla açılır.
  const saved = withStartMode(POPOUT ? (legacyLayout({ paths: [POPOUT.note], active: 0 }) as SavedLayout) : savedSession(vault.root));
  // Önceki kasanın bölmeleri kaydedilmeden kapanır (chooseVault zaten kaydetti).
  resetPanes(createPane());
  await refresh();
  void tasks.vaultOpened();
  await loadPlugins();
  void bookmarks.load(); // .defter/bookmarks.json ve workspaces.json
  void workspaces.load();
  void syncVaultOpened();
  void githubVaultOpened();
  void runSearch();
  // Önceki oturumun bölmelerini ve sekmelerini geri yükle.
  await restoreLayout(saved);
  void clipper.check(); // Bekleyen defter://clip isteği
  if (!POPOUT) remindersReady(); // Bekleyen hatırlatma kartları, bildirim ve tepsi komutları
}

/** Bütün bölmeleri söküp ağacı verilen kökle değiştirir. */
function resetPanes(next: PNode, focus = 0) {
  for (const p of panes()) disposePane(p);
  root = next;
  focused = panes()[focus] ?? panes()[0];
  renderLayout();
}

/**
 * Bölme ağacını verilen kayıttaki düzene getirir (oturum geri yükleme ve çalışma alanları): artık olmayan
 * yollar atlanır, bölmeler baştan kurulur.
 */
async function restoreLayout(saved: SavedLayout) {
  restoring = true;
  const exists = (p: string) => snap.notes.some((n) => n.path === p) || isCanvasFile(p);
  const built = buildLayout(saved, { exists, single: isCanvasPath });
  type Built = { type: 'leaf'; tabs: (string | null)[]; active: number; mode?: string } | { type: 'split'; dir: 'row' | 'col'; sizes: number[]; children: Built[] };
  const make = (n: Built): PNode =>
    n.type === 'leaf'
      ? createPane(n.tabs.map((p) => newTab(p)), n.active, MODES.includes(n.mode as Mode) ? (n.mode as Mode) : defaultMode())
      : { type: 'split', dir: n.dir, sizes: n.sizes, children: n.children.map(make) };
  resetPanes(make(built.root as Built), built.focus);
  for (const p of panes()) await showActive(p);
  restoring = false;
  persist();
  renderContext();
}

window.addEventListener('blur', () => void save());
window.addEventListener('beforeunload', (e) => {
  void save();
  if (!leaving && locked.pending() && !document.documentElement.classList.contains('mobile')) holdForSealed(e);
});

followLanguage(save);
renderLayout();
void api.getVault().then(start);
