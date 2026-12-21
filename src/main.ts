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
import { isCanvasPath } from '../shared/canvas.js';
import { isMediaPath, pdfPage } from '../shared/media.js';
import { highlightTerms as queryTerms } from '../shared/search.js';
import { createCanvasView } from './canvas';
import { createEditor, NOTE_DRAG_TYPE } from './editor';
import { createFileView, fillMedia, mediaSpec } from './fileview';
import { exportNote, type ExportKind } from './export';
import { showGraph } from './graph';
import { setupHover } from './hover';
import { deletedNotesDialog, noteHistoryDialog, type HistoryHost } from './history';
import { icon, logo } from './icons';
import 'katex/dist/katex.min.css';
import { createPlugins } from './plugins';
import { createRenderer, IMAGE_EXT, vaultUrl } from './preview';
import { initReplace } from './replace';
import { fillDiagrams } from './rich';
import { fillTables, initTableView, TABLE_STARTER, tableBlock } from './tableview';
import { createMentionsSection, createTagPane, renderMentions } from './tags';
import { createBookmarks } from './bookmarks';
import { createTreeTools } from './tree-tools';
import { createWorkspaces } from './workspaces';
import type { LineHit, MentionHit, PluginInfo, Snapshot, TreeNode, VaultInfo } from './types';
import { autosave, commandForKey, dailyName, initSettings, keyHint, keysOf, loadSnippets, openSettings, prefs } from './settings';
import { confirmDialog, contextMenu, debounce, h, isModalOpen, openModal, promptText, quickPick, toast } from './ui';

type Mode = 'live' | 'edit' | 'split' | 'preview';
const MODES: Mode[] = ['live', 'edit', 'split', 'preview'];

/** Her sekme kendi notunu, editör durumunu (geri alma geçmişi, imleç) ve gezinme geçmişini taşır. */
interface Tab {
  path: string | null;
  state: EditorState | null;
  scroll: number;
  back: string[];
  fwd: string[];
}
// Klasör adları ayarlardan gelir; applyPrefs() değişince günceller.
let TEMPLATE_DIR = prefs().templateDir;
let DAILY_DIR = prefs().dailyDir;

const newTab = (path: string | null = null): Tab => ({ path, state: null, scroll: 0, back: [], fwd: [] });

const api = window.api;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const store = {
  get: <T>(key: string, fallback: T): T => {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  },
  set: (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value)),
};

let vault: VaultInfo | null = null;
let snap: Snapshot = { tree: [], notes: [], files: [] };
let resolve: (target: string, from?: string) => string | null = () => null;
let completions: { label: string; detail: string; insert?: string }[] = [];
let snapVersion = 0;
/** Gömülen notların içeriği; kasa her değiştiğinde boşaltılır. */
const noteCache = new Map<string, Promise<string | null>>();
let current: string | null = null;
let dirty = false;
let saving: Promise<void> = Promise.resolve();
/** Yan bölme: ana bölmenin yanında ikinci bir editör; kendi notu, kaydı ve geri geçmişi vardır. */
let side: { path: string; back: string[] } | null = null;
let sideDirty = false;
let sideSaving: Promise<void> = Promise.resolve();
/** Komutların (şablon ekle, blok bağlantısı) hangi bölmeye uygulanacağı: en son odaklanılan. */
let lastPane: 'main' | 'side' = 'main';
let mode: Mode = store.get<Mode>('mode', 'live');
if (!MODES.includes(mode)) mode = 'live';
if (prefs().defaultMode !== 'last') mode = prefs().defaultMode as Mode; // Ayarlardaki başlangıç görünümü
let closeGraph: (() => void) | null = null;
let recent: string[] = [];
let tabs: Tab[] = [newTab()];
let active = 0;
const tab = () => tabs[active];
const expanded = new Set<string>(store.get<string[]>('expanded', []));

for (const el of document.querySelectorAll<HTMLElement>('[data-icon]')) el.prepend(icon(el.dataset.icon!));
$('welcome-logo').innerHTML = logo('logo-welcome');
$('empty-logo').innerHTML = logo('logo-empty');

type Editor = ReturnType<typeof createEditor>;

/** Bir bölmenin editörü için uygulama bağlantıları. path: o bölmede açık olan not. */
function hostFor(isSide: boolean, onChange: () => void): Parameters<typeof createEditor>[1] {
  const path = () => (isSide ? side?.path : current) ?? '';
  return {
    completions: () => completions,
    anchors: (target) => anchorsOf(target ? resolve(target, path()) : path()),
    resolve: (target) => resolve(target, path()),
    // Yan bölmedeki bağlantı yan bölmede açılır; Ctrl ile ana bölmede yeni sekmeye, Alt ile yan bölmeye.
    openLink: (target, inNewTab, inSide) =>
      void (inSide || (isSide && !inNewTab) ? openSideLink(target, path()) : openLink(target, path(), inNewTab)),
    openUrl: (href, inNewTab) => openHref(href, inNewTab, path(), isSide && !inNewTab),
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
    codeBlock: (lang) => (lang === 'tablo' ? tableBlock(path()) : plugins.codeBlock(lang, path())),
    onRenderedClick: (e) => onRenderedClick(e),
    linkFor: (p) => `[[${linkName(p)}]]`,
    async attach(files, pasted) {
      const out: string[] = [];
      for (const file of files) {
        try {
          const ext = (/\.[a-z0-9]+$/i.exec(file.name)?.[0] ?? '.png').toLowerCase();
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

const editor: Editor = createEditor(
  $('editor'),
  hostFor(false, () => {
    dirty = true;
    setSaveState('•', 'Kaydedilmemiş değişiklik var');
    $('tabs').querySelector('.tab.active')?.classList.add('dirty');
    scheduleSave();
    schedulePreview();
    notifyChange();
    // Aynı not yan bölmede de açıksa orası da anında güncellenir.
    if (side && side.path === current) sideEditor.sync(editor.text());
  }),
);
const sideEditor: Editor = createEditor(
  $('side-editor'),
  hostFor(true, () => {
    sideDirty = true;
    setSideState('•');
    scheduleSideSave();
    if (side && side.path === current) {
      editor.sync(sideEditor.text());
      schedulePreview();
    }
  }),
);
$('editor').addEventListener('focusin', () => setPane('main'));
$('side-pane').addEventListener('focusin', () => setPane('side'));
function setPane(pane: 'main' | 'side') {
  lastPane = pane;
  $('side-pane').classList.toggle('focused', pane === 'side');
}
/** Ayarlardaki editör seçeneklerini ve klasör adlarını uygular (açılışta ve her değişiklikte). */
function applyPrefs() {
  const p = prefs();
  TEMPLATE_DIR = p.templateDir;
  DAILY_DIR = p.dailyDir;
  for (const ed of [editor, sideEditor]) ed.configure({ lineNumbers: p.lineNumbers, spellcheck: p.spellcheck });
}
applyPrefs();
/** Komutların uygulanacağı bölme: yan bölme açıksa ve en son oraya odaklanıldıysa orası. */
const activePane = () =>
  side && lastPane === 'side' ? { editor: sideEditor, path: side.path as string | null } : { editor, path: current };
const plugins = createPlugins({
  notes: () => snap.notes,
  read: (path) => (path === current ? Promise.resolve(editor.text()) : api.readNote(path)),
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
  editorInsert: (text) => void (activePane().path ? activePane().editor.insert(text) : toast('Önce bir not aç.')),
  notice: (text, kind) => toast(text, kind),
  statusBar: () => $('statusbar'),
  sidebar: () => document.querySelector<HTMLElement>('.right-scroll')!,
  changed: () => rerender(),
});
const notifyChange = debounce(() => plugins.emit('note-change', current), 250);
/** İşlenmiş içeriği (canlı önizleme bileşenleri ve okuma görünümü) baştan çizdirir. */
const rerender = debounce(() => {
  snapVersion++;
  editor.refreshLinks();
  sideEditor.refreshLinks();
  renderPreview();
  canvasView.refresh();
}, 0);
const render = createRenderer(
  (target, from) => resolve(target, from),
  (lang) => plugins.hasCodeBlock(lang),
);
/** Canvas (.canvas) sekmeleri editörün üstünde bu görünümle açılır; o sırada `current` boştur. */
const canvasView = createCanvasView($('stage'), {
  read: (path) => api.readNote(path),
  write: (path, text) => api.writeNote(path, text),
  readNote: (path) => readCached(path),
  render: (source, path) => render(source, path),
  fillEmbeds: (el, path, seen) => fillEmbeds(el, path, seen),
  onRenderedClick: (e) => onRenderedClick(e),
  kind: (path) => (snap.notes.some((n) => n.path === path) ? 'note' : snap.files.includes(path) ? 'file' : null),
  notes: () => snap.notes,
  open: (path, inNewTab) =>
    void (isNotePath(path) || isCanvasPath(path) || isMediaPath(path) ? openNote(path, { newTab: inNewTab }) : api.openFile(path)),
  openExternal: (url) => void api.openExternal(url),
  saveAttachment: (name, bytes) => api.saveAttachment(name, bytes),
  onState(unsaved, error) {
    $('tabs').querySelector('.tab.active')?.classList.toggle('dirty', unsaved);
    setSaveState(error ? 'Kaydedilemedi' : unsaved ? '•' : '', error ?? (unsaved ? 'Kaydedilmemiş değişiklik var' : ''), !!error);
  },
  enabled: () => !closeGraph,
});
/** Ek dosya sekmeleri (görsel, ses, video, PDF) de aynı düzenle, `current` boşken bu görünümle açılır. */
const fileView = createFileView($('stage'));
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
  app.style.setProperty('--pane-w', store.get('paneW', 440) + 'px');
  $('toggle-left').classList.toggle('on', !store.get('hideLeft', false));
  $('toggle-right').classList.toggle('on', !store.get('hideRight', false));
}
$('toggle-left').onclick = () => (store.set('hideLeft', !store.get('hideLeft', false)), applyLayout());
$('toggle-right').onclick = () => (store.set('hideRight', !store.get('hideRight', false)), applyLayout());

for (const handle of document.querySelectorAll<HTMLElement>('.resizer')) {
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const where = handle.dataset.side;
    const left = where === 'left';
    handle.classList.add('active');
    $('app').classList.add('resizing');
    const move = (ev: MouseEvent) => {
      if (where === 'pane') {
        const row = $('stage-row').getBoundingClientRect();
        store.set('paneW', Math.round(Math.min(Math.max(row.right - ev.clientX, 240), row.width - 280)));
        return applyLayout();
      }
      const w = Math.round(Math.min(Math.max(left ? ev.clientX : window.innerWidth - ev.clientX, 180), 520));
      store.set(left ? 'leftW' : 'rightW', w);
      applyLayout();
    };
    const up = () => {
      handle.classList.remove('active');
      $('app').classList.remove('resizing');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}
applyLayout();

// ---------- Kaydetme ----------

function setSaveState(text: string, title = '', error = false) {
  const el = $('save-state');
  el.textContent = text;
  el.title = title;
  el.classList.toggle('error', error);
}

/** İki bölmeyi de kaydeder. */
const save = (): Promise<void> => Promise.all([saveMain(), saveSide(), canvasView.save()]).then(() => {});

function setSideState(text: string, title = '') {
  $('side-state').textContent = text;
  $('side-state').title = title;
}

function saveSide(): Promise<void> {
  if (!sideDirty || !side) return sideSaving;
  const path = side.path;
  const text = sideEditor.text();
  sideDirty = false;
  sideSaving = sideSaving
    .then(() => api.writeNote(path, text))
    .then(
      () => {
        noteCache.delete(path);
        if (!sideDirty) setSideState('');
      },
      (err) => {
        sideDirty = true;
        setSideState('!', message(err));
        toast(`Kaydedilemedi: ${message(err)}`, 'error');
      },
    );
  return sideSaving;
}
const scheduleSideSave = autosave(() => void saveSide());

function saveMain(): Promise<void> {
  if (!dirty || !current) return saving;
  const path = current;
  const text = editor.text();
  dirty = false;
  saving = saving
    .then(() => api.writeNote(path, text))
    .then(
      () => {
        noteCache.delete(path);
        plugins.emit('note-save', path);
        if (!dirty) {
          setSaveState('');
          $('tabs').querySelector('.tab.dirty')?.classList.remove('dirty');
        }
      },
      (err) => {
        dirty = true;
        setSaveState('Kaydedilemedi', message(err), true);
      },
    );
  return saving;
}
const scheduleSave = autosave(() => void save());
const message = (err: unknown) =>
  String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// ---------- Not açma / kapama ----------

function updateNav() {
  $<HTMLButtonElement>('nav-back').disabled = !tab().back.length;
  $<HTMLButtonElement>('nav-fwd').disabled = !tab().fwd.length;
}

function updateStatus() {
  if (!current) return void ($('status-words').textContent = '');
  const text = editor.text();
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  $('status-words').textContent = `${words} kelime · ${text.length} karakter`;
}

/** Satıra gider; okuma görünümünde önizlemeyi de o satırdaki öğeye kaydırır. */
function revealLine(line: number) {
  editor.gotoLine(line);
  if (mode !== 'preview') editor.focus();
  if (mode === 'preview' || mode === 'split') {
    $('preview').querySelector(`[data-line="${line}"]`)?.scrollIntoView({ block: 'start' });
  }
}

function renderOutline() {
  const headings = current ? parseHeadings(editor.text()) : [];
  $('outline').replaceChildren(
    ...(headings.length
      ? headings.map((hd) =>
          h('div', { className: `item l${hd.level}`, title: hd.text, onclick: () => revealLine(hd.line) }, hd.text),
        )
      : [h('div', { className: 'none' }, current ? 'Bu notta başlık yok.' : '')]),
  );
}

// ---------- Sekmeler ----------

function renderTabs() {
  $('tabs').replaceChildren(
    ...tabs.map((t, i) => {
      const close = h('button', { className: 'tab-close', title: `Sekmeyi kapat${keyHint('close-tab') && ` (${keyHint('close-tab')})`}` });
      close.append(icon('x', 12));
      close.onclick = (e) => {
        e.stopPropagation();
        void closeTab(i);
      };
      const el = h(
        'div',
        {
          className: 'tab' + (i === active ? ' active' : '') + (i === active && (dirty || canvasView.dirty()) ? ' dirty' : ''),
          title: t.path ?? 'Boş sekme',
          onclick: () => void activateTab(i),
          onauxclick: (e: MouseEvent) => e.button === 1 && void closeTab(i),
          oncontextmenu: (e: MouseEvent) =>
            contextMenu(e, [
              t.path ? { label: 'Yan bölmede aç', run: () => void openSide(t.path!) } : null,
              { label: 'Sekmeyi kapat', run: () => void closeTab(i) },
              { label: 'Diğer sekmeleri kapat', run: () => void closeOtherTabs(i) },
            ]),
        },
        h('span', { className: 'tab-title' }, t.path ? noteName(t.path) : 'Yeni sekme'),
        close,
      );
      return el;
    }),
  );
  $('tabs').querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (vault) store.set('tabs:' + vault.root, { paths: tabs.map((t) => t.path), active });
}

/** Etkin sekmenin editör durumunu, başka sekmeye geçmeden önce saklar. */
function stash() {
  const t = tab();
  if (!t.path) return;
  t.state = editor.state();
  t.scroll = editor.scrollTop();
}

/** Etkin sekmenin notunu ekrana getirir. Saklı durum diskle aynıysa geri alma geçmişi korunur. */
async function showActive(text?: string) {
  const t = tab();
  const media = !!t.path && isMediaPath(t.path); // Ek dosyalar metin olarak okunmaz.
  if (t.path && text == null && !media) {
    text = (await api.readNote(t.path).catch(() => null)) ?? undefined;
    if (text == null) t.path = t.state = null;
  }
  const canvas = !!t.path && isCanvasPath(t.path);
  current = canvas || media ? null : t.path;
  dirty = false;
  hideGraph();
  let restored = false;
  if (t.path && text != null && !canvas && !media) {
    restored = !!t.state && t.state.doc.toString() === text;
    if (restored) editor.restore(t.state!, t.scroll);
    else editor.load(text);
    recent = [t.path, ...recent.filter((p) => p !== t.path)].slice(0, 30);
    if (vault) store.set('recent:' + vault.root, recent);
    for (let d = dirname(t.path); d; d = dirname(d)) expanded.add(d);
  } else {
    editor.load('');
    $('preview').replaceChildren();
    $('status-links').textContent = '';
  }
  await canvasView.show(canvas ? t.path : null, text);
  fileView.show(media ? t.path : null);
  $('empty').hidden = !!t.path;
  $('note-dir').textContent = t.path && dirname(t.path) ? dirname(t.path) + ' / ' : '';
  $('note-title').textContent = t.path ? noteName(t.path) : '';
  setSaveState('');
  updateNav();
  renderTabs();
  renderTree();
  renderPreview();
  void renderSide();
  // Canlı önizlemede yeni açılan not odaksız gelir ki ilk satır ham görünmesin;
  // daha önce üzerinde çalışılan sekmeye dönülünce imleç yerinde kalır.
  if (current && (mode === 'edit' || mode === 'split' || (mode === 'live' && restored))) editor.focus();
  $('tree').querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  plugins.emit('note-open', current);
}

async function activateTab(i: number) {
  if (i === active || !tabs[i]) return;
  await save();
  stash();
  active = i;
  await showActive();
}

async function addTab() {
  await save();
  stash();
  tabs.splice(active + 1, 0, newTab());
  active++;
  await showActive();
}

async function closeTab(i: number) {
  if (!tabs[i]) return;
  if (i === active) await save();
  tabs.splice(i, 1);
  if (!tabs.length) tabs.push(newTab());
  if (i < active) active--;
  else if (i === active) {
    active = Math.min(i, tabs.length - 1);
    return showActive();
  }
  renderTabs();
}

async function closeOtherTabs(i: number) {
  await save();
  stash();
  tabs = [tabs[i]];
  active = 0;
  await showActive();
}

async function cycleTab(step: number) {
  if (tabs.length > 1) await activateTab((active + step + tabs.length) % tabs.length);
}
$('tab-new').onclick = () => void addTab();

// ---------- Not açma / kapama ----------

async function openNote(
  path: string,
  opts: { line?: number; history?: boolean; newTab?: boolean; focus?: boolean } = {},
) {
  await save();
  let text: string;
  try {
    text = isMediaPath(path) ? '' : await api.readNote(path);
  } catch {
    return toast(`Açılamadı: ${path}`, 'error');
  }
  const existing = tabs.findIndex((t) => t.path === path);
  if (existing === active) {
    // Zaten ekranda: yeniden yükleme, geri alma geçmişi korunsun.
    hideGraph();
    if (isCanvasPath(path) || isMediaPath(path)) return;
    if (opts.line != null) editor.gotoLine(opts.line);
    if (mode !== 'preview') editor.focus();
    return;
  }
  stash();
  if (existing >= 0) {
    active = existing; // Her not en çok bir sekmede açık olur.
  } else if (opts.newTab && tab().path) {
    tabs.splice(active + 1, 0, newTab(path));
    active++;
  } else {
    const t = tab();
    if (opts.history !== false && t.path) {
      t.back.push(t.path);
      t.fwd.length = 0;
    }
    t.path = path;
    t.state = null;
  }
  await showActive(text);
  if (isCanvasPath(path) || isMediaPath(path)) return;
  $('preview').scrollTop = 0;
  if (opts.line != null) editor.gotoLine(opts.line);
  if (opts.focus && mode !== 'preview') editor.focusEnd();
}

/** Etkin sekmeyi boşaltır (not silindiğinde). */
function closeNote() {
  tab().path = tab().state = null;
  void showActive();
}

async function navigate(from: string[], to: string[]) {
  const exists = (p: string) => snap.notes.some((n) => n.path === p) || isCanvasFile(p);
  let target = from.pop();
  while (target && !exists(target)) target = from.pop();
  if (target) {
    if (tabs.some((t, i) => i !== active && t.path === target)) return openNote(target);
    const here = tab().path;
    if (here) to.push(here);
    await openNote(target, { history: false });
  }
  updateNav();
}
$('nav-back').onclick = () => void navigate(tab().back, tab().fwd);
$('nav-fwd').onclick = () => void navigate(tab().fwd, tab().back);

/** Bağlantıyı açar ("Not", "Not#Başlık" ya da "#Başlık"); hedef yoksa notu oluşturur. */
async function openLink(raw: string, from = current ?? '', inNewTab = false) {
  const { target, heading } = splitLink(raw);
  const resolved = target ? resolve(target, from) : from;
  if (resolved && isCanvasPath(resolved)) return openNote(resolved, { newTab: inNewTab });
  if (resolved && isMediaPath(resolved)) {
    // Ek dosya görüntüleyici sekmesinde açılır; `[[belge.pdf#page=3]]` o sayfaya gider.
    await openNote(resolved, { newTab: inNewTab });
    return fileView.gotoPage(pdfPage(heading));
  }
  if (resolved && !isNotePath(resolved)) return void api.openFile(resolved);
  if (resolved) {
    await openNote(resolved, { newTab: inNewTab });
  } else {
    if (!target) return;
    try {
      const path = await api.createNote(target.replace(/^\/+/, '') + '.md');
      await refresh();
      await openNote(path, { newTab: inNewTab, focus: true });
      toast(`“${noteName(path)}” oluşturuldu`);
    } catch (err) {
      return toast(message(err), 'error');
    }
  }
  if (heading && current) {
    const line = locate(editor.text(), heading);
    if (line != null) revealLine(line);
  }
}

/** "Başlık" ya da "^blok-kimliği" hedefinin satırı. */
function locate(text: string, heading: string): number | null {
  if (heading.startsWith('^')) return findBlock(text, heading.slice(1))?.from ?? null;
  return parseHeadings(text).find((hd) => fold(hd.text) === fold(heading))?.line ?? null;
}

async function copyBlockLink() {
  const pane = activePane();
  if (!pane.path) return toast('Önce bir not aç.');
  const id = pane.editor.blockId();
  if (!id) return toast('İmleci bir paragrafa ya da liste öğesine koy.');
  const link = `[[${linkName(pane.path)}#^${id}]]`;
  await navigator.clipboard.writeText(link);
  toast(`Kopyalandı: ${link}`);
}

// ---------- Yan bölme ----------

function renderSideHeader() {
  $('side-pane').hidden = !side;
  $('side-btn').classList.toggle('on', !!side);
  if (vault) store.set('side:' + vault.root, side?.path ?? null);
  if (!side) return setPane('main');
  $('side-title').textContent = noteName(side.path);
  $('side-title').title = `${side.path}\nAna bölmede açmak için tıkla`;
  $<HTMLButtonElement>('side-back').disabled = !side.back.length;
}

/** Notu yan bölmede açar. line verilirse imleç o satıra gider. */
async function openSide(path: string, line = -1, history = true) {
  if (isCanvasPath(path)) return toast('Canvas yan bölmede açılamaz.');
  if (isMediaPath(path)) return toast('Bu dosya yan bölmede açılamaz.');
  await saveSide();
  if (side?.path !== path) {
    // Not ana bölmede de açıksa oradaki (belki henüz kaydedilmemiş) metin esas alınır.
    const text = path === current ? editor.text() : await api.readNote(path).catch(() => null);
    if (text == null) return toast(`Açılamadı: ${path}`, 'error');
    if (side && history) side.back.push(side.path);
    side = { path, back: side?.back ?? [] };
    sideDirty = false;
    setSideState('');
    renderSideHeader();
    sideEditor.load(text);
  }
  renderSideHeader();
  if (line >= 0) sideEditor.gotoLine(line);
}

function closeSide() {
  void saveSide();
  side = null;
  sideDirty = false;
  renderSideHeader();
}

/** Yan bölmedeki not diskte değiştiyse (ve burada kaydedilmemiş değişiklik yoksa) yeniden yükler. */
async function reloadSideIfChanged() {
  if (!side || sideDirty || side.path === current) return;
  const path = side.path;
  const text = await api.readNote(path).catch(() => null);
  if (text == null || side?.path !== path || sideDirty || text === sideEditor.text()) return;
  sideEditor.replace(text);
}

async function openSideLink(raw: string, from: string) {
  const { target, heading } = splitLink(raw);
  const resolved = target ? resolve(target, from) : from;
  if (!resolved || isMediaPath(resolved)) return openLink(raw, from);
  if (!isNotePath(resolved)) return void api.openFile(resolved);
  await openSide(resolved);
  const line = heading ? locate(sideEditor.text(), heading) : null;
  if (line != null) sideEditor.gotoLine(line);
}

async function swapSide() {
  if (!side) return;
  const [inSide, inMain] = [side.path, current];
  await openNote(inSide);
  if (inMain) await openSide(inMain, -1, false);
}

$('side-btn').onclick = () => (side ? closeSide() : current ? void openSide(current) : toast('Önce bir not aç.'));
$('side-close').onclick = closeSide;
$('side-swap').onclick = () => void swapSide();
$('side-title').onclick = () => side && void openNote(side.path);
$('side-back').onclick = () => {
  const prev = side?.back.pop();
  if (prev) void openSide(prev, -1, false);
};


// ---------- Not gömme ----------

function readCached(path: string) {
  if (path === current) return Promise.resolve<string | null>(editor.text());
  if (path === side?.path) return Promise.resolve<string | null>(sideEditor.text());
  let hit = noteCache.get(path);
  if (!hit) noteCache.set(path, (hit = api.readNote(path).catch(() => null)));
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
  if (!path || !isNotePath(path)) return fail(`Bulunamadı: ${raw}`);
  if ((target && seen.includes(path)) || seen.length > 3) return fail(`İç içe gömme atlandı: ${noteName(path)}`);
  const text = await readCached(path);
  const section = text == null ? null : extractSection(text, heading);
  if (section == null) return fail(`Bulunamadı: ${raw}`);
  const title = h(
    'span',
    { className: 'embed-title', title: 'Notu aç', onclick: () => void openLink(raw, from) },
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
  const diagrams = Promise.all([fillDiagrams(root), fillTables(root, from)]); // Dışa aktarma, çizimlerin bitmesini de bekler.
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

/** Markdown bağlantısı: web adresi tarayıcıda, diğerleri not olarak açılır. */
function openHref(href: string, inNewTab = false, from = current ?? '', toSide = false) {
  if (/^(https?|mailto):/i.test(href)) return void api.openExternal(href);
  if (!href || href.startsWith('#')) return;
  let decoded = href;
  try {
    decoded = decodeURI(href);
  } catch {}
  const raw = decoded.replace(/\.md$/i, '');
  if (toSide) void openSideLink(raw, from);
  else void openLink(raw, from, inNewTab);
}

// ---------- Önizleme ----------

function renderPreview() {
  updateStatus();
  renderOutline();
  if (!current || mode === 'edit' || mode === 'live') return;
  const el = $('preview');
  const top = el.scrollTop;
  el.innerHTML = render(editor.text(), current);
  el.scrollTop = top;
  void fillEmbeds(el, current, [current]);
}
const schedulePreview = debounce(renderPreview, 120);

/** İşlenmiş Markdown içindeki tıklamalar (önizleme ve gömülü notlar). */
function onRenderedClick(e: MouseEvent) {
  const el = e.target as HTMLElement;
  const inSide = !!el.closest('#side-pane');
  const from = el.closest<HTMLElement>('[data-path]')?.dataset.path ?? (inSide ? side?.path : current) ?? '';
  if (el instanceof HTMLInputElement && el.type === 'checkbox') {
    e.preventDefault();
    if (inSide || el.closest('.embed')) return; // Gömülü notlar salt okunurdur.
    return editor.toggleTask(Number(el.dataset.line));
  }
  const link = el.closest('a');
  const tag = el.closest<HTMLElement>('.tag');
  if (tag) return searchFor('#' + tag.dataset.tag);
  if (!link) return;
  e.preventDefault();
  e.stopPropagation();
  const inNewTab = e.ctrlKey || e.metaKey;
  const toSide = e.altKey || (inSide && !inNewTab);
  if (link.classList.contains('wikilink')) {
    if (link.dataset.target == null) return;
    if (toSide) void openSideLink(link.dataset.target, from);
    else void openLink(link.dataset.target, from, inNewTab);
    return;
  }
  openHref(link.getAttribute('href') ?? '', inNewTab, from, toSide);
}
$('preview').addEventListener('click', onRenderedClick);
// Tablo görünümü (```tablo blokları, src/tableview.ts): not açma ve hücre yazmadan önce kaydetme.
initTableView({
  open: (path, inNewTab) => void openNote(path, { newTab: inNewTab }),
  openLink: (target, from, inNewTab) => void openLink(target, from, inNewTab),
  save: () => save(),
  notice: (text, kind) => toast(text, kind),
});

// Bağlantı üzerinde beklenince hedef notun önizleme kartı (src/hover.ts).
setupHover({
  from: (el) => el.closest<HTMLElement>('[data-path]')?.dataset.path ?? (el.closest('#side-pane') ? side?.path : current) ?? '',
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

// Yan yana görünümde önizleme editörü izler.
editor.onScroll((ratio) => {
  if (mode !== 'split') return;
  const el = $('preview');
  el.scrollTop = ratio * (el.scrollHeight - el.clientHeight);
});

function setMode(next: Mode) {
  mode = next;
  store.set('mode', mode);
  $('workspace').className = 'mode-' + mode;
  editor.setLive(mode === 'live');
  sideEditor.setLive(mode !== 'edit'); // Yan bölme canlı önizlemededir; yalnız "Kaynak" görünümünde ham kalır.
  for (const b of $('mode-btns').querySelectorAll('button')) b.classList.toggle('active', b.dataset.mode === mode);
  renderPreview();
  if (mode !== 'preview' && current) editor.focus();
}
$('mode-btns').addEventListener('click', (e) => {
  const m = (e.target as HTMLElement).dataset.mode as Mode | undefined;
  if (m) setMode(m);
});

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
              (n.path === current || n.path === canvasView.path() || n.path === fileView.path() ? ' active' : ''),
            title: n.path,
            onclick: (e: MouseEvent) => void openNote(n.path, { newTab: e.ctrlKey || e.metaKey }),
            onauxclick: (e: MouseEvent) => e.button === 1 && void openNote(n.path, { newTab: true }),
            oncontextmenu: (e: MouseEvent) => entryMenu(e, n),
          },
          h('span', { className: 'label' }, n.name),
        );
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
    ...(rows.length ? rows : [h('div', { className: 'tree-empty' }, 'Bu kasada henüz not yok. Ctrl+N ile ilk notunu oluştur.')]),
  );
  bookmarks.update(); // Yıldız ve yer imi listesi etkin nota / kasaya göre güncellenir.
}
dropTarget($('files-pane'), '');

function entryMenu(e: MouseEvent, n: TreeNode) {
  const dir = n.type === 'dir' ? n.path : dirname(n.path);
  contextMenu(e, [
    n.type === 'file' ? { label: 'Yeni sekmede aç', run: () => void openNote(n.path, { newTab: true }) } : null,
    n.type === 'file' ? { label: 'Yan bölmede aç', run: () => void openSide(n.path) } : null,
    { label: 'Burada yeni not', run: () => void newNote(dir) },
    { label: 'Burada yeni canvas', run: () => void newCanvas(dir) },
    { label: 'Burada yeni klasör', run: () => void newFolder(dir) },
    { label: bookmarks.hasEntry(n) ? 'Yer imini kaldır' : 'Yer imlerine ekle', run: () => void bookmarks.toggleEntry(n) },
    null,
    { label: 'Yeniden adlandır / taşı', run: () => void renameEntry(n.path, n.type === 'file') },
    { label: 'Çöp kutusuna taşı', danger: true, run: () => void deleteEntry(n) },
  ]);
}
$('files-pane').addEventListener('contextmenu', (e) => {
  if (e.target !== e.currentTarget && e.target !== $('tree')) return;
  contextMenu(e, [
    { label: 'Yeni not', run: () => void newNote('') },
    { label: 'Yeni canvas', run: () => void newCanvas('') },
    { label: 'Yeni klasör', run: () => void newFolder('') },
  ]);
});

const invalidName = (v: string) => (/[\\:*?"<>|#^[\]]/.test(v) ? 'Geçersiz karakter: \\ : * ? " < > | # ^ [ ]' : null);
const join = (dir: string, name: string) => (dir ? dir + '/' + name : name).replace(/\/+/g, '/').replace(/^\/|\/$/g, '');

async function newNote(dir = '') {
  const name = await promptText(dir ? `Yeni not — ${dir}/` : 'Yeni not', 'Adsız', invalidName);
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
  const name = await promptText(dir ? `Yeni canvas — ${dir}/` : 'Yeni canvas', 'Adsız', invalidName);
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
  const name = await promptText(dir ? `Yeni klasör — ${dir}/` : 'Yeni klasör', '', invalidName);
  if (!name) return;
  const path = join(dir, name);
  await api.createFolder(path).catch((err) => toast(message(err), 'error'));
  expanded.add(path);
  await refresh();
}

/** Dosya ya da klasörü taşır; açık not ve gezinme geçmişi yeni yola uyarlanır. */
async function movePath(from: string, to: string) {
  if (from === to) return;
  await save();
  try {
    await api.rename(from, to);
  } catch (err) {
    return toast(message(err), 'error');
  }
  bookmarks.moved(from, to);
  workspaces.moved(from, to);
  const remap = (p: string) => (p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p);
  for (const list of [recent, ...tabs.flatMap((t) => [t.back, t.fwd])]) list.splice(0, list.length, ...list.map(remap));
  for (const [i, t] of tabs.entries()) {
    if (i !== active && t.path) t.path = remap(t.path);
  }
  // Etkin sekme canvas ise (current boşken) yolu burada uyarlanır.
  const canvasMoved = !current && !!tab().path && remap(tab().path!) !== tab().path;
  if (canvasMoved) tab().path = remap(tab().path!);
  if (side) side = { path: remap(side.path), back: side.back.map(remap) };
  for (const d of [...expanded]) if (remap(d) !== d) (expanded.delete(d), expanded.add(remap(d)));
  for (let d = dirname(to); d; d = dirname(d)) expanded.add(d);
  store.set('expanded', [...expanded]);
  const moved = current && remap(current) !== current ? remap(current) : null;
  await refresh();
  // Açık not taşındıysa ya da içindeki bağlantılar güncellendiyse yeniden yükle.
  if (moved) await openNote(moved, { history: false });
  else if (canvasMoved) await showActive();
  else await reloadIfChanged();
  await canvasView.reloadIfChanged();
  await reloadSideIfChanged();
}

async function renameEntry(path: string, isFile: boolean) {
  const ext = isFile ? path.slice(path.lastIndexOf('.')) : ''; // ".md" ya da ".canvas"
  const shown = path.slice(0, path.length - ext.length);
  const value = await promptText('Yeni ad — taşımak için klasör/ad yaz', shown, invalidName);
  if (!value || value === shown) return;
  await movePath(path, join('', value) + ext);
}
$('note-title').onclick = () => current && void renameEntry(current, true);

async function deleteEntry(n: TreeNode) {
  const what = n.type === 'dir' ? `“${n.name}” klasörü ve içindekiler` : `“${n.name}”`;
  if (!(await confirmDialog(`${what} çöp kutusuna taşınsın mı?`, 'Çöp kutusuna taşı'))) return;
  const gone = (p: string | null) => !!p && (p === n.path || p.startsWith(n.path + '/'));
  if (gone(current)) dirty = false;
  if (gone(side?.path ?? null)) sideDirty = false;
  if (gone(canvasView.path())) canvasView.discard();
  try {
    await api.remove(n.path);
    toast(`${what} çöp kutusuna taşındı`);
  } catch (err) {
    toast(message(err), 'error');
  }
  await refresh();
  await dropMissingTabs();
}

/** Dosya kurtarma penceresinin (history.ts) komutun verildiği bölmeye erişimi. */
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
  const path = current;
  const none = (text: string) => h('div', { className: 'none' }, text);
  if (!path) {
    for (const id of ['backlinks', 'outgoing', 'tags', 'backlinks-count', 'outgoing-count']) $(id).replaceChildren();
    return;
  }
  const [backl, out] = await Promise.all([api.backlinks(path), api.outgoing(path)]).catch(() => [[], []] as const);
  if (path !== current) return;
  $('backlinks-count').textContent = backl.length ? String(backl.length) : '';
  $('outgoing-count').textContent = out.length ? String(out.length) : '';
  $('status-links').textContent = `${backl.length} geri bağlantı`;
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
      : [none('Bu nota bağlanan not yok.')]),
  );
  $('outgoing').replaceChildren(
    ...(out.length
      ? out.map((o) =>
          h(
            'div',
            {
              className: 'item' + (o.path ? '' : ' missing'),
              title: o.path ?? 'Henüz yok — tıklayınca oluşturulur',
              onclick: () => void openLink(o.target, path),
            },
            h('div', { className: 'title' }, o.path ? noteName(o.path) : o.target),
          ),
        )
      : [none('Bu notta bağlantı yok.')]),
  );
  const tags = snap.notes.find((n) => n.path === path)?.tags ?? [];
  $('tags').replaceChildren(
    ...(tags.length
      ? tags.map((t) => h('span', { className: 'tag', onclick: () => searchFor('#' + t) }, '#' + t))
      : [none('Etiket yok.')]),
  );
}

// ---------- Bağlantısız anmalar ve etiket bölmesi (ayrıntılar: tags.ts) ----------

const mentionsSection = createMentionsSection($('mentions-section'), $('mentions-head'), () => void renderUnlinked());

/** Bu notun adını/takma adını bağlantısız anan notlar. Bölüm daraltılmışsa hiç hesaplanmaz. */
async function renderUnlinked() {
  const path = current;
  const items = path && !mentionsSection.collapsed() ? await api.unlinked(path).catch(() => []) : null;
  if (path !== current) return;
  renderMentions($('mentions'), $('mentions-count'), items, {
    open: (p, line) => void openNote(p, { line }),
    link: (from, hit) => linkMention(path!, from, hit),
  });
}

/** `from` notundaki tek bir anmayı `target` notuna giden bağlantıya çevirir. */
async function linkMention(target: string, from: string, hit: MentionHit) {
  const stale = dirty || sideDirty;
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
  if (side?.path === from) await reloadSideIfChanged();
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

const workspaces = createWorkspaces({
  capture: () => ({
    tabs: tabs.map((t) => t.path),
    active,
    side: side?.path ?? null,
    mode,
    hideLeft: store.get('hideLeft', false),
    hideRight: store.get('hideRight', false),
    sideTab: SIDE_TABS.find((t) => !$(t + '-pane').hidden) ?? 'files',
  }),
  async apply(w) {
    await save();
    if (MODES.includes(w.mode as Mode)) setMode(w.mode as Mode);
    store.set('hideLeft', w.hideLeft);
    store.set('hideRight', w.hideRight);
    applyLayout();
    // Arama sekmesi odağı arama kutusuna taşıdığı için sol panel sekmesi düzenden önce seçilir.
    if (SIDE_TABS.includes(w.sideTab as SideTab) && !w.hideLeft) showSide(w.sideTab as SideTab);
    await restoreLayout({ paths: w.tabs, active: w.active }, w.side);
  },
});

const bookmarks = createBookmarks($('bookmarks-pane'), {
  snapshot: () => snap,
  currentPath: () => tab().path,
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
    if (!b.sub || current !== b.path) return;
    const line = locate(editor.text(), b.sub);
    if (line != null) revealLine(line);
    else toast(`Bulunamadı: ${b.sub}`);
  },
});

// ---------- Arama ----------

type SideTab = 'files' | 'search' | 'tags' | 'bookmarks';
const SIDE_TABS: SideTab[] = ['files', 'search', 'tags', 'bookmarks'];

function showSide(tab: SideTab) {
  if (store.get('hideLeft', false)) (store.set('hideLeft', false), applyLayout());
  for (const t of SIDE_TABS) $(t + '-pane').hidden = t !== tab;
  for (const b of document.querySelectorAll<HTMLElement>('.tabs button')) b.classList.toggle('active', b.dataset.tab === tab);
  if (tab === 'tags') tagPane.focus();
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
      ['kelime başka', 'ikisini de içeren notlar'],
      ['"tam ifade"', 'kelimeler yan yana'],
      ['-kelime', 'içermeyenler'],
      ['tag:proje', 'etiket (#proje de olur)'],
      ['path:klasör', 'yolunda geçen'],
      ['file:ad', 'dosya adında geçen'],
      ['/regex/', 'düzenli ifade'],
      ['a OR b', 'herhangi biri'],
    ];
    return box.replaceChildren(
      h('div', { className: 'tree-empty' }, 'Tüm notların içinde arar.'),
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
      : [h('div', { className: 'tree-empty' }, `“${q}” için sonuç yok.`)]),
  );
}
$('search-input').addEventListener('input', debounce(() => void runSearch(), 150));
$('search-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('search-results').querySelector<HTMLElement>('.result')?.click();
  if (e.key === 'Escape') (showSide('files'), editor.focus());
});

const replaceUi = initReplace({
  save: () => save(),
  // Dosya izleyicinin bildirimini beklemeden açık notları yeni içerikle eşitle.
  async done(changed) {
    await refresh();
    if (current && changed.includes(current)) await reloadIfChanged();
    if (side && changed.includes(side.path)) await reloadSideIfChanged();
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
    current,
    local,
    settings: key ? { load: () => store.get<unknown>(key, null), save: (value) => store.set(key, value) } : undefined,
    onOpen: (node) => {
      if (node.kind === 'tag') return void (hideGraph(), searchFor('tag:' + node.label.slice(1)));
      if (node.kind === 'attachment') return void (isMediaPath(node.id) ? openNote(node.id) : api.openFile(node.id));
      void (node.exists ? openNote(node.id) : openLink(node.label, ''));
    },
  });
}
const localGraph = () => (current ? openGraph(true) : toast('Yerel graf için önce bir not aç.'));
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
    .filter((n) => n.path !== current)
    .flatMap((n) => [
      { label: noteName(n.path), detail: dirname(n.path), value: n.path },
      ...n.aliases.map((a) => ({ label: a, detail: `→ ${noteName(n.path)}`, value: n.path })),
    ])
    .concat(snap.files.filter((p) => (isCanvasPath(p) || isMediaPath(p)) && p !== tab().path).map((p) => ({ label: basename(p), detail: dirname(p), value: p })))
    .sort((a, b) => (rank.get(a.value) ?? 1e9) - (rank.get(b.value) ?? 1e9) || a.label.localeCompare(b.label, 'tr'));
  const res = await quickPick('Not ara ya da oluştur…', items);
  if (!res) return;
  if ('value' in res) return openNote(res.value);
  const problem = invalidName(res.create);
  if (problem) return toast(problem, 'error');
  const path = await api.createNote(join('', res.create) + '.md');
  await refresh();
  await openNote(path, { focus: true });
}

// ---------- Şablonlar ----------

/** Şablondaki {{title}}, {{date}}, {{time}} (ya da {{başlık}}, {{tarih}}, {{saat}}) yer tutucularını doldurur. */
function expandTemplate(text: string, title: string) {
  const values: Record<string, string> = { title, başlık: title, date: today(), tarih: today(), time: clock(), saat: clock() };
  return text.replace(/\{\{\s*([\p{L}]+)\s*\}\}/gu, (m, key: string) => values[key.toLowerCase()] ?? m);
}

async function pickTemplate(): Promise<string | null> {
  const templates = snap.notes.filter((n) => n.path.startsWith(TEMPLATE_DIR + '/'));
  if (!templates.length) {
    toast(`Şablon yok. “${TEMPLATE_DIR}” klasörüne not ekleyince burada listelenir.`);
    return null;
  }
  const res = await quickPick(
    'Şablon seç…',
    templates.map((n) => ({ label: noteName(n.path), detail: dirname(n.path), value: n.path })),
    { create: false },
  );
  return res && 'value' in res ? api.readNote(res.value) : null;
}

async function insertTemplate() {
  const pane = activePane();
  if (!pane.path) return toast('Önce bir not aç.');
  const text = await pickTemplate();
  if (text != null) pane.editor.insert(expandTemplate(text, noteName(pane.path)));
}

async function newFromTemplate() {
  const text = await pickTemplate();
  if (text == null) return;
  const dir = current ? dirname(current) : '';
  const name = await promptText(dir ? `Şablondan yeni not — ${dir}/` : 'Şablondan yeni not', 'Adsız', invalidName);
  if (!name) return;
  const path = join(dir, name) + '.md';
  if (snap.notes.some((n) => n.path === path)) return toast(`Zaten var: ${path}`, 'error');
  await api.createNote(path, expandTemplate(text, basename(name)));
  await refresh();
  await openNote(path, { focus: true });
}

async function dailyNote() {
  const name = dailyName();
  const template = await api.readNote(`${TEMPLATE_DIR}/${basename(DAILY_DIR)}.md`).catch(() => null);
  const path = await api.createNote(`${DAILY_DIR}/${name}.md`, template != null ? expandTemplate(template, basename(name)) : `# ${basename(name)}\n\n`);
  await refresh();
  await openNote(path, { focus: true });
}

// ---------- Komut paleti ----------

const nextMode = () => setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length]);
const toggleLeft = () => $('toggle-left').click();
const toggleRight = () => $('toggle-right').click();

/** Etkin bölmedeki notu PDF'e aktarır ya da yazdırır. */
function exportActive(kind: ExportKind) {
  const pane = activePane();
  if (!pane.path) return toast('Önce bir not aç.');
  return exportNote(kind, pane.path, pane.editor.text(), { render, fill: (el, path) => fillEmbeds(el, path, [path]) });
}

/** keys: varsayılan kısayol(lar); kullanıcı Ayarlar > Kısayollar'dan değiştirebilir. hidden: palette listelenmez. */
const palette: { id: string; label: string; keys?: string | string[]; hidden?: boolean; run: () => unknown }[] = [
  { id: 'palette', label: 'Komut paleti', keys: ['Ctrl+P', 'Ctrl+Shift+P'], hidden: true, run: () => commandPalette() },
  { id: 'save', label: 'Kaydet', keys: 'Ctrl+S', run: () => save() },
  { id: 'new', label: 'Yeni not', keys: 'Ctrl+N', run: () => newNote(current ? dirname(current) : '') },
  { id: 'new-template', label: 'Şablondan yeni not', run: newFromTemplate },
  { id: 'insert-template', label: 'Şablon ekle', run: insertTemplate },
  { id: 'add-property', label: 'Özellik ekle', run: () => (activePane().path ? activePane().editor.addProperty() : toast('Önce bir not aç.')) },
  { id: 'insert-table-view', label: 'Tablo görünümü ekle', run: () => (activePane().path ? activePane().editor.insert(TABLE_STARTER + '\n') : toast('Önce bir not aç.')) },
  { id: 'new-canvas', label: 'Yeni canvas', run: () => newCanvas(tab().path ? dirname(tab().path!) : '') },
  { id: 'new-folder', label: 'Yeni klasör', run: () => newFolder('') },
  { id: 'daily', label: 'Bugünün notunu aç', keys: 'Ctrl+Shift+D', run: dailyNote },
  { id: 'switch', label: 'Nota git (hızlı geçiş)', keys: 'Ctrl+O', run: quickSwitch },
  { id: 'search', label: 'Notlarda ara', keys: 'Ctrl+Shift+F', run: () => showSide('search') },
  { id: 'graph', label: 'Graf görünümünü aç / kapat', keys: 'Ctrl+Shift+G', run: toggleGraph },
  { id: 'graph-local', label: 'Yerel grafı aç', run: localGraph },
  { id: 'tab', label: 'Yeni sekme', keys: 'Ctrl+T', run: addTab },
  { id: 'close-tab', label: 'Sekmeyi kapat', keys: 'Ctrl+W', run: () => closeTab(active) },
  { id: 'close-others', label: 'Diğer sekmeleri kapat', run: () => closeOtherTabs(active) },
  { id: 'tab-next', label: 'Sonraki sekme', keys: 'Ctrl+Tab', run: () => cycleTab(1) },
  { id: 'tab-prev', label: 'Önceki sekme', keys: 'Ctrl+Shift+Tab', run: () => cycleTab(-1) },
  { id: 'side', label: 'Bu notu yan bölmede aç', run: () => (current ? openSide(current) : toast('Önce bir not aç.')) },
  { id: 'side-swap', label: 'Yan bölmedeki notla yer değiştir', run: swapSide },
  { id: 'side-close', label: 'Yan bölmeyi kapat', run: closeSide },
  { id: 'block-link', label: 'Blok bağlantısını kopyala (imlecin olduğu paragraf)', run: copyBlockLink },
  { id: 'rename', label: 'Bu notu yeniden adlandır / taşı', run: () => current && renameEntry(current, true) },
  { id: 'export-pdf', label: 'PDF olarak dışa aktar', run: () => exportActive('pdf') },
  { id: 'print', label: 'Yazdır', run: () => exportActive('print') },
  { id: 'delete', label: 'Bu notu çöp kutusuna taşı', run: () => current && deleteEntry({ type: 'file', name: noteName(current), path: current }) },
  { id: 'history', label: 'Dosya kurtarma: bu notun eski sürümleri', run: () => noteHistoryDialog(historyHost()) },
  { id: 'history-deleted', label: 'Dosya kurtarma: silinen notlar', run: () => deletedNotesDialog(historyHost()) },
  { id: 'fold-all', label: 'Tümünü katla', run: () => activePane().editor.foldAll() },
  { id: 'unfold-all', label: 'Tümünü aç', run: () => activePane().editor.unfoldAll() },
  { id: 'mode-live', label: 'Görünüm: Canlı önizleme', run: () => setMode('live') },
  { id: 'mode-edit', label: 'Görünüm: Kaynak', run: () => setMode('edit') },
  { id: 'mode-split', label: 'Görünüm: Bölünmüş', run: () => setMode('split') },
  { id: 'mode-preview', label: 'Görünüm: Oku', run: () => setMode('preview') },
  { id: 'mode-next', label: 'Görünümü değiştir', keys: 'Ctrl+E', run: nextMode },
  { id: 'left', label: 'Sol paneli gizle / göster', run: toggleLeft },
  { id: 'right', label: 'Sağ paneli gizle / göster', run: toggleRight },
  { id: 'theme', label: 'Açık / koyu tema', run: () => $('theme-btn').click() },
  { id: 'back', label: 'Geri', keys: 'Alt+←', run: () => navigate(tab().back, tab().fwd) },
  { id: 'forward', label: 'İleri', keys: 'Alt+→', run: () => navigate(tab().fwd, tab().back) },
  { id: 'settings', label: 'Ayarlar', keys: 'Ctrl+,', run: () => openSettings() },
  { id: 'hotkeys', label: 'Kısayolları düzenle', run: () => openSettings('hotkeys') },
  { id: 'snippets-reload', label: 'CSS parçacıklarını yeniden yükle', run: () => loadSnippets() },
  { id: 'plugins', label: 'Eklentiler', run: pluginDialog },
  { id: 'plugins-reload', label: 'Eklentileri yeniden yükle', run: loadPlugins },
  { id: 'vault', label: 'Kasayı değiştir', run: () => chooseVault() },
];

/** Kısayol atanabilen bütün komutlar. Eklenti komutları önde: aynı varsayılan kısayolda eskisi gibi onlar kazanır. */
const allCommands = () => [
  ...plugins.commands().map((c) => ({ id: 'plugin:' + c.id, label: c.name, keys: c.keys, hidden: false, plugin: true, run: () => plugins.run(c) })),
  ...palette,
];

async function commandPalette() {
  const all = allCommands().filter((c) => !c.hidden).sort((a, b) => Number('plugin' in a) - Number('plugin' in b));
  const res = await quickPick(
    'Komut ara…',
    all.map((c) => ({ label: c.label, detail: keysOf(c.id).join(' · '), value: c.id })),
    { create: false },
  );
  if (res && 'value' in res) await all.find((c) => c.id === res.value)?.run();
}

// Yer imi, çalışma alanı ve dosya ağacı komutları palete ve kısayol ayarlarına eklenir.
palette.push(...bookmarks.commands, ...workspaces.commands, ...treeTools.commands);

// ---------- Eklentiler ----------

const enabledPlugins = () => (vault ? store.get<string[]>('plugins:' + vault.root, []) : []);

/** Etkin eklentileri (yeniden) yükler; listede artık olmayanları kapatır. */
async function loadPlugins(): Promise<PluginInfo[]> {
  const list = vault ? await api.listPlugins().catch(() => []) : [];
  const enabled = enabledPlugins();
  plugins.unloadAll();
  for (const info of list) if (enabled.includes(info.id)) await plugins.load(info);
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
                    error ? h('div', { className: 'error' }, `Yüklenemedi: ${error}`) : null,
                  ),
                );
              })
            : [h('div', { className: 'tree-empty' }, 'Bu kasada eklenti yok. Örnek eklentiyi oluşturup inceleyebilirsin.')]),
        );
      draw();
      const button = (label: string, run: () => unknown) => h('button', { onclick: () => void run() }, label);
      return h(
        'div',
        { className: 'modal plugins' },
        h('h4', {}, 'Eklentiler'),
        h(
          'div',
          { className: 'plugin-warning' },
          'Eklentiler bu kasadaki .defter/plugins klasöründen yüklenen kodlardır; notlarını okuyabilir ve değiştirebilir. Yalnızca içeriğini bildiğin eklentileri etkinleştir.',
        ),
        rows,
        h(
          'div',
          { className: 'actions' },
          button('Klasörü aç', () => api.openPluginFolder()),
          button('Örnek eklenti oluştur', async () => {
            await api.createSamplePlugin();
            list = await loadPluginList();
            draw();
          }),
          button('Yeniden yükle', async () => {
            list = await loadPlugins();
            draw();
            toast('Eklentiler yeniden yüklendi');
          }),
          button('Kapat', close),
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
  changed: applyPrefs,
});
$('settings-btn').onclick = () => openSettings();

const commands: Record<string, () => unknown> = {
  new: () => newNote(current ? dirname(current) : ''),
  switch: quickSwitch,
  daily: dailyNote,
  graph: toggleGraph,
  tab: addTab,
  palette: commandPalette,
};
$('new-note').onclick = () => void commands.new();
$('new-folder').onclick = () => void newFolder('');
$('daily').onclick = () => void dailyNote();
$('switch-btn').onclick = () => void quickSwitch();
document.querySelector('.empty-actions')!.addEventListener('click', (e) => {
  const cmd = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]')?.dataset.cmd;
  if (cmd) void commands[cmd]();
});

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
  editor.refreshLinks();
  schedulePreview();
  void renderSide();
  plugins.emit('vault-change');
  if (side) {
    const exists = (p: string) => snap.notes.some((n) => n.path === p);
    side.back = side.back.filter(exists);
    if (!exists(side.path)) {
      sideDirty = false; // Not silindi: kaydedip geri getirme.
      closeSide();
    } else {
      renderSideHeader();
      sideEditor.refreshLinks();
    }
  }
}

async function reloadIfChanged() {
  if (!current || dirty) return;
  const path = current;
  const text = await api.readNote(path).catch(() => null);
  if (text == null || path !== current || dirty || text === editor.text()) return;
  editor.replace(text);
  if (side && side.path === path && !sideDirty) sideEditor.sync(text);
  renderPreview();
}

/** Notu artık var olmayan sekmeleri kapatır. Kaydedilmemiş değişikliği olan etkin sekme açık kalır. */
async function dropMissingTabs() {
  const exists = (p: string) => snap.notes.some((n) => n.path === p) || isCanvasFile(p);
  const keep = tabs.filter((t, i) => !t.path || exists(t.path) || (i === active && dirty));
  if (keep.length === tabs.length) return;
  const wasActive = tab();
  tabs = keep.length ? keep : [newTab()];
  const at = tabs.indexOf(wasActive);
  active = at >= 0 ? at : Math.min(active, tabs.length - 1);
  if (at >= 0) renderTabs();
  else await showActive();
}

api.onVaultChanged(async (paths) => {
  await refresh();
  await dropMissingTabs();
  if (current && paths.includes(current)) await reloadIfChanged();
  if (side && paths.includes(side.path)) await reloadSideIfChanged();
  canvasView.vaultChanged(paths);
});

async function chooseVault() {
  await save();
  const next = await api.chooseVault();
  if (next) await start(next);
}
$('vault-btn').onclick = () => void chooseVault();
$('welcome-choose').onclick = () => void chooseVault();

async function start(info: VaultInfo | null) {
  vault = info;
  $('welcome').hidden = !!vault;
  $('app').hidden = !vault;
  plugins.unloadAll();
  void loadSnippets(); // Etkin CSS parçacıkları kasaya göre yeniden uygulanır.
  if (!vault) return;
  $('vault-name').textContent = vault.name;
  $('vault-btn').title = `${vault.root}\nKasayı değiştirmek için tıkla`;
  document.title = `${vault.name} — Defter`;
  recent = store.get<string[]>('recent:' + vault.root, []);
  current = null;
  dirty = false;
  side = null;
  sideDirty = false;
  await canvasView.show(null); // Önceki kasanın panosu kapanır.
  fileView.show(null);
  setMode(mode);
  await refresh();
  await loadPlugins();
  void bookmarks.load(); // .defter/bookmarks.json ve workspaces.json
  void workspaces.load();
  const savedSide = store.get<string | null>('side:' + vault.root, null);
  renderSideHeader();
  void runSearch();
  // Önceki oturumun sekmelerini geri yükle.
  await restoreLayout(store.get<{ paths: (string | null)[]; active: number }>('tabs:' + vault.root, { paths: [], active: 0 }), savedSide);
}

/** Sekmeleri ve yan bölmeyi verilen düzene getirir (oturum geri yükleme ve çalışma alanları); artık olmayan yollar atlanır. */
async function restoreLayout(saved: { paths: (string | null)[]; active: number }, savedSide: string | null) {
  const paths = saved.paths.filter((p, i, all) => p && all.indexOf(p) === i && (snap.notes.some((n) => n.path === p) || isCanvasFile(p)));
  tabs = paths.length ? paths.map((p) => newTab(p)) : [newTab()];
  active = Math.max(0, paths.indexOf(saved.paths[saved.active] ?? null));
  await showActive();
  if (savedSide && snap.notes.some((n) => n.path === savedSide)) await openSide(savedSide, -1, false);
  else if (side) closeSide();
}

window.addEventListener('blur', () => void save());
window.addEventListener('beforeunload', () => void save());

void api.getVault().then(start);
