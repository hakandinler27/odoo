import { basename, createResolver, dirname, isNotePath, noteName } from '../shared/links.js';
import { createEditor } from './editor';
import { showGraph } from './graph';
import { icon, logo } from './icons';
import { createRenderer } from './preview';
import type { LineHit, Snapshot, TreeNode, VaultInfo } from './types';
import { confirmDialog, contextMenu, debounce, h, isModalOpen, promptText, quickPick, toast } from './ui';

type Mode = 'edit' | 'split' | 'preview';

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
let completions: { label: string; detail: string }[] = [];
let current: string | null = null;
let dirty = false;
let saving: Promise<void> = Promise.resolve();
let mode: Mode = store.get<Mode>('mode', 'split');
let closeGraph: (() => void) | null = null;
let recent: string[] = [];
const back: string[] = [];
const fwd: string[] = [];
const expanded = new Set<string>(store.get<string[]>('expanded', []));

for (const el of document.querySelectorAll<HTMLElement>('[data-icon]')) el.prepend(icon(el.dataset.icon!));
$('welcome-logo').innerHTML = logo('logo-welcome');
$('empty-logo').innerHTML = logo('logo-empty');

const editor = createEditor($('editor'), {
  completions: () => completions,
  resolve: (target) => resolve(target, current ?? ''),
  openLink: (target) => void openLink(target),
  onChange() {
    dirty = true;
    setSaveState('•', 'Kaydedilmemiş değişiklik var');
    scheduleSave();
    schedulePreview();
  },
});
const render = createRenderer((target, from) => resolve(target, from));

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
$('toggle-left').onclick = () => (store.set('hideLeft', !store.get('hideLeft', false)), applyLayout());
$('toggle-right').onclick = () => (store.set('hideRight', !store.get('hideRight', false)), applyLayout());

for (const handle of document.querySelectorAll<HTMLElement>('.resizer')) {
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const left = handle.dataset.side === 'left';
    handle.classList.add('active');
    $('app').classList.add('resizing');
    const move = (ev: MouseEvent) => {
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

function save(): Promise<void> {
  if (!dirty || !current) return saving;
  const path = current;
  const text = editor.text();
  dirty = false;
  saving = saving
    .then(() => api.writeNote(path, text))
    .then(
      () => {
        if (!dirty) setSaveState('');
      },
      (err) => {
        dirty = true;
        setSaveState('Kaydedilemedi', message(err), true);
      },
    );
  return saving;
}
const scheduleSave = debounce(() => void save(), 400);
const message = (err: unknown) =>
  String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// ---------- Not açma / kapama ----------

function updateNav() {
  $<HTMLButtonElement>('nav-back').disabled = !back.length;
  $<HTMLButtonElement>('nav-fwd').disabled = !fwd.length;
}

function updateStatus() {
  if (!current) return void ($('status-words').textContent = '');
  const text = editor.text();
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  $('status-words').textContent = `${words} kelime · ${text.length} karakter`;
}

async function openNote(path: string, opts: { line?: number; history?: boolean } = {}) {
  await save();
  let text: string;
  try {
    text = await api.readNote(path);
  } catch {
    return toast(`Açılamadı: ${path}`, 'error');
  }
  if (opts.history !== false && current && current !== path) {
    back.push(current);
    fwd.length = 0;
  }
  current = path;
  dirty = false;
  editor.load(text);
  if (vault) {
    recent = [path, ...recent.filter((p) => p !== path)].slice(0, 30);
    store.set('recent:' + vault.root, recent);
  }
  for (let d = dirname(path); d; d = dirname(d)) expanded.add(d);
  hideGraph();
  $('empty').hidden = true;
  $('note-dir').textContent = dirname(path) ? dirname(path) + ' / ' : '';
  $('note-title').textContent = noteName(path);
  setSaveState('');
  updateNav();
  updateStatus();
  renderTree();
  renderPreview();
  $('preview').scrollTop = 0;
  void renderSide();
  if (opts.line != null) editor.gotoLine(opts.line);
  if (mode !== 'preview') editor.focus();
  $('tree').querySelector('.active')?.scrollIntoView({ block: 'nearest' });
}

function closeNote() {
  current = null;
  dirty = false;
  editor.load('');
  $('empty').hidden = false;
  $('note-dir').textContent = '';
  $('note-title').textContent = '';
  $('status-links').textContent = '';
  setSaveState('');
  updateStatus();
  $('preview').replaceChildren();
  renderTree();
  void renderSide();
}

async function navigate(from: string[], to: string[]) {
  const exists = (p: string) => snap.notes.some((n) => n.path === p);
  let target = from.pop();
  while (target && !exists(target)) target = from.pop();
  if (target) {
    if (current) to.push(current);
    await openNote(target, { history: false });
  }
  updateNav();
}
$('nav-back').onclick = () => void navigate(back, fwd);
$('nav-fwd').onclick = () => void navigate(fwd, back);

/** Bağlantıyı açar; hedef yoksa notu oluşturur. */
async function openLink(target: string, from = current ?? '') {
  const resolved = resolve(target, from);
  if (resolved) return isNotePath(resolved) ? openNote(resolved) : void api.openFile(resolved);
  try {
    const path = await api.createNote(target.replace(/^\/+/, '') + '.md');
    await refresh();
    await openNote(path);
    toast(`“${noteName(path)}” oluşturuldu`);
  } catch (err) {
    toast(message(err), 'error');
  }
}

// ---------- Önizleme ----------

function renderPreview() {
  updateStatus();
  if (!current || mode === 'edit') return;
  const el = $('preview');
  const top = el.scrollTop;
  el.innerHTML = render(editor.text(), current);
  el.scrollTop = top;
}
const schedulePreview = debounce(renderPreview, 120);

$('preview').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  if (el instanceof HTMLInputElement && el.type === 'checkbox') {
    e.preventDefault();
    return editor.toggleTask(Number(el.dataset.line));
  }
  const link = el.closest('a');
  const tag = el.closest<HTMLElement>('.tag');
  if (tag) return searchFor('#' + tag.dataset.tag);
  if (!link) return;
  e.preventDefault();
  if (link.classList.contains('wikilink')) {
    if (link.dataset.target) void openLink(link.dataset.target);
    return;
  }
  const href = link.getAttribute('href') ?? '';
  if (/^(https?|mailto):/i.test(href)) void api.openExternal(href);
  else if (href && !href.startsWith('#')) void openLink(decodeURI(href).replace(/\.md$/i, ''));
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
            className: 'tree-row file' + (n.path === current ? ' active' : ''),
            title: n.path,
            onclick: () => void openNote(n.path),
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
  const rows = build(snap.tree);
  $('tree').replaceChildren(
    ...(rows.length ? rows : [h('div', { className: 'tree-empty' }, 'Bu kasada henüz not yok. Ctrl+N ile ilk notunu oluştur.')]),
  );
}
dropTarget($('files-pane'), '');

function entryMenu(e: MouseEvent, n: TreeNode) {
  const dir = n.type === 'dir' ? n.path : dirname(n.path);
  contextMenu(e, [
    { label: 'Burada yeni not', run: () => void newNote(dir) },
    { label: 'Burada yeni klasör', run: () => void newFolder(dir) },
    null,
    { label: 'Yeniden adlandır / taşı', run: () => void renameEntry(n.path, n.type === 'file') },
    { label: 'Çöp kutusuna taşı', danger: true, run: () => void deleteEntry(n) },
  ]);
}
$('files-pane').addEventListener('contextmenu', (e) => {
  if (e.target !== e.currentTarget && e.target !== $('tree')) return;
  contextMenu(e, [
    { label: 'Yeni not', run: () => void newNote('') },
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
  const remap = (p: string) => (p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p);
  for (const list of [back, fwd, recent]) list.splice(0, list.length, ...list.map(remap));
  for (const d of [...expanded]) if (remap(d) !== d) (expanded.delete(d), expanded.add(remap(d)));
  for (let d = dirname(to); d; d = dirname(d)) expanded.add(d);
  store.set('expanded', [...expanded]);
  const moved = current && remap(current) !== current ? remap(current) : null;
  await refresh();
  // Açık not taşındıysa ya da içindeki bağlantılar güncellendiyse yeniden yükle.
  if (moved) await openNote(moved, { history: false });
  else await reloadIfChanged();
}

async function renameEntry(path: string, isFile: boolean) {
  const shown = isFile ? path.slice(0, -3) : path;
  const value = await promptText('Yeni ad — taşımak için klasör/ad yaz', shown, invalidName);
  if (!value || value === shown) return;
  await movePath(path, join('', value) + (isFile ? '.md' : ''));
}
$('note-title').onclick = () => current && void renameEntry(current, true);

async function deleteEntry(n: TreeNode) {
  const what = n.type === 'dir' ? `“${n.name}” klasörü ve içindekiler` : `“${n.name}”`;
  if (!(await confirmDialog(`${what} çöp kutusuna taşınsın mı?`, 'Çöp kutusuna taşı'))) return;
  if (current && (current === n.path || current.startsWith(n.path + '/'))) closeNote();
  try {
    await api.remove(n.path);
    toast(`${what} çöp kutusuna taşındı`);
  } catch (err) {
    toast(message(err), 'error');
  }
  await refresh();
}

// ---------- Sağ panel ----------

async function renderSide() {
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

// ---------- Arama ----------

function showTab(tab: 'files' | 'search') {
  if (store.get('hideLeft', false)) (store.set('hideLeft', false), applyLayout());
  $('files-pane').hidden = tab !== 'files';
  $('search-pane').hidden = tab !== 'search';
  for (const b of document.querySelectorAll<HTMLElement>('.tabs button')) b.classList.toggle('active', b.dataset.tab === tab);
  if (tab === 'search') {
    $<HTMLInputElement>('search-input').focus();
    $<HTMLInputElement>('search-input').select();
  }
}
document.querySelector('.tabs')!.addEventListener('click', (e) => {
  const tab = (e.target as HTMLElement).dataset.tab as 'files' | 'search' | undefined;
  if (tab) showTab(tab);
});

function highlightTerms(text: string, terms: string[]): Node[] {
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
  if (!escaped.length) return [document.createTextNode(text)];
  return text
    .split(new RegExp(`(${escaped.join('|')})`, 'gi'))
    .map((part, i) => (i % 2 ? h('mark', {}, part) : document.createTextNode(part)));
}

async function runSearch() {
  const q = $<HTMLInputElement>('search-input').value.trim();
  const box = $('search-results');
  if (!q) return box.replaceChildren(h('div', { className: 'tree-empty' }, 'Tüm notların içinde arar. Birden çok kelime yazarsan hepsini içeren notlar gelir.'));
  const results = await api.search(q);
  if (q !== $<HTMLInputElement>('search-input').value.trim()) return;
  const terms = q.split(/\s+/);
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
  if (e.key === 'Escape') (showTab('files'), editor.focus());
});

function searchFor(query: string) {
  showTab('search');
  $<HTMLInputElement>('search-input').value = query;
  void runSearch();
}

// ---------- Graf ----------

async function toggleGraph() {
  if (closeGraph) return hideGraph();
  await save();
  const data = await api.graph();
  $('graph').hidden = false;
  $('graph-btn').classList.add('on');
  closeGraph = showGraph($('graph').querySelector('canvas')!, data, {
    current,
    onOpen: (node) => void (node.exists ? openNote(node.id) : openLink(node.label, '')),
  });
}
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
  const res = await quickPick(
    'Not ara ya da oluştur…',
    snap.notes
      .filter((n) => n.path !== current)
      .map((n) => ({ label: noteName(n.path), detail: dirname(n.path), value: n.path }))
      .sort((a, b) => (rank.get(a.value) ?? 1e9) - (rank.get(b.value) ?? 1e9) || a.label.localeCompare(b.label, 'tr')),
  );
  if (!res) return;
  if ('value' in res) return openNote(res.value);
  const problem = invalidName(res.create);
  if (problem) return toast(problem, 'error');
  const path = await api.createNote(join('', res.create) + '.md');
  await refresh();
  await openNote(path);
}

async function dailyNote() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const name = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const path = await api.createNote(`Günlük/${name}.md`, `# ${name}\n\n`);
  await refresh();
  await openNote(path);
}

const commands: Record<string, () => unknown> = {
  new: () => newNote(current ? dirname(current) : ''),
  switch: quickSwitch,
  daily: dailyNote,
  graph: toggleGraph,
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
    const run = (fn: () => unknown) => {
      e.preventDefault();
      e.stopPropagation();
      void fn();
    };
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === 'ArrowLeft') run(() => navigate(back, fwd));
      else if (e.key === 'ArrowRight') run(() => navigate(fwd, back));
      return;
    }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (e.shiftKey) {
      if (key === 'f') run(() => showTab('search'));
      else if (key === 'g') run(toggleGraph);
      else if (key === 'd') run(dailyNote);
    } else if (key === 'o' || key === 'p') run(quickSwitch);
    else if (key === 'n') run(commands.new);
    else if (key === 's') run(save);
    else if (key === 'e') run(() => setMode(mode === 'edit' ? 'split' : mode === 'split' ? 'preview' : 'edit'));
  },
  true,
);

// ---------- Kasa durumu ----------

/** İndeks anlık görüntüsünü yeniler ve ona bağlı her şeyi yeniden çizer. */
async function refresh() {
  snap = await api.snapshot();
  resolve = createResolver([...snap.notes.map((n) => n.path), ...snap.files]);
  const counts = new Map<string, number>();
  for (const n of snap.notes) {
    const key = noteName(n.path).toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  completions = snap.notes.map((n) => {
    const unique = counts.get(noteName(n.path).toLowerCase()) === 1;
    return { label: unique ? noteName(n.path) : n.path.slice(0, -3), detail: dirname(n.path) };
  });
  renderTree();
  editor.refreshLinks();
  schedulePreview();
  void renderSide();
}

async function reloadIfChanged() {
  if (!current || dirty) return;
  const path = current;
  const text = await api.readNote(path).catch(() => null);
  if (text == null || path !== current || dirty || text === editor.text()) return;
  editor.replace(text);
  renderPreview();
}

api.onVaultChanged(async (paths) => {
  await refresh();
  if (!current) return;
  if (!snap.notes.some((n) => n.path === current)) {
    if (!dirty) closeNote(); // Dışarıdan silindi; kaydedilmemiş değişiklik varsa not açık kalır.
    return;
  }
  if (paths.includes(current)) await reloadIfChanged();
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
  if (!vault) return;
  $('vault-name').textContent = vault.name;
  $('vault-btn').title = `${vault.root}\nKasayı değiştirmek için tıkla`;
  document.title = `${vault.name} — Defter`;
  back.length = fwd.length = 0;
  recent = store.get<string[]>('recent:' + vault.root, []);
  hideGraph();
  closeNote();
  updateNav();
  setMode(mode);
  await refresh();
  void runSearch();
  if (recent[0] && snap.notes.some((n) => n.path === recent[0])) await openNote(recent[0]);
}

window.addEventListener('blur', () => void save());
window.addEventListener('beforeunload', () => void save());

void api.getVault().then(start);
