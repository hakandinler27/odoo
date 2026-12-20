import { createResolver, dirname, isNotePath, noteName } from '../shared/links.js';
import { createEditor } from './editor';
import { showGraph } from './graph';
import { createRenderer } from './preview';
import type { LineHit, Snapshot, TreeNode, VaultInfo } from './types';
import { confirmDialog, contextMenu, debounce, h, isModalOpen, promptText, quickPick } from './ui';

type Mode = 'edit' | 'split' | 'preview';

const api = window.api;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let vault: VaultInfo | null = null;
let snap: Snapshot = { tree: [], notes: [], files: [] };
let resolve: (target: string, from?: string) => string | null = () => null;
let completions: { label: string; detail: string }[] = [];
let current: string | null = null;
let dirty = false;
let saving: Promise<void> = Promise.resolve();
let mode: Mode = (localStorage.getItem('mode') as Mode) || 'split';
let closeGraph: (() => void) | null = null;
const expanded = new Set<string>(JSON.parse(localStorage.getItem('expanded') || '[]'));

const editor = createEditor($('editor'), {
  completions: () => completions,
  resolve: (target) => resolve(target, current ?? ''),
  openLink: (target) => void openLink(target),
  onChange() {
    dirty = true;
    $('save-state').textContent = '•';
    scheduleSave();
    schedulePreview();
  },
});
const render = createRenderer((target, from) => resolve(target, from));

// ---------- Kaydetme ----------

function save(): Promise<void> {
  if (!dirty || !current) return saving;
  const path = current;
  const text = editor.text();
  dirty = false;
  saving = saving
    .then(() => api.writeNote(path, text))
    .then(
      () => {
        if (!dirty) $('save-state').textContent = '';
      },
      (err) => {
        dirty = true;
        $('save-state').textContent = 'Kaydedilemedi: ' + message(err);
      },
    );
  return saving;
}
const scheduleSave = debounce(() => void save(), 400);
const message = (err: unknown) => String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// ---------- Not açma / kapama ----------

async function openNote(path: string, line?: number) {
  await save();
  let text: string;
  try {
    text = await api.readNote(path);
  } catch {
    return;
  }
  current = path;
  dirty = false;
  editor.load(text);
  if (vault) localStorage.setItem('last:' + vault.root, path);
  for (let d = dirname(path); d; d = dirname(d)) expanded.add(d);
  hideGraph();
  $('empty').hidden = true;
  $('note-title').textContent = noteName(path);
  $('note-title').title = path;
  $('save-state').textContent = '';
  renderTree();
  renderPreview();
  void renderSide();
  if (line != null) editor.gotoLine(line);
  if (mode !== 'preview') editor.focus();
}

function closeNote() {
  current = null;
  dirty = false;
  editor.load('');
  $('empty').hidden = false;
  $('note-title').textContent = '';
  $('save-state').textContent = '';
  $('preview').replaceChildren();
  renderTree();
  void renderSide();
}

/** Bağlantıyı açar; hedef yoksa notu oluşturur. */
async function openLink(target: string, from = current ?? '') {
  const resolved = resolve(target, from);
  if (resolved) return isNotePath(resolved) ? openNote(resolved) : void api.openFile(resolved);
  const path = await api.createNote(target.replace(/^\/+/, '') + '.md');
  await refresh();
  await openNote(path);
}

// ---------- Önizleme ----------

function renderPreview() {
  if (!current || mode === 'edit') return;
  $('preview').innerHTML = render(editor.text(), current);
}
const schedulePreview = debounce(renderPreview, 120);

$('preview').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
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

function setMode(next: Mode) {
  mode = next;
  localStorage.setItem('mode', mode);
  $('workspace').className = 'mode-' + mode;
  for (const b of $('mode-btns').querySelectorAll('button')) b.classList.toggle('active', b.dataset.mode === mode);
  renderPreview();
}
$('mode-btns').addEventListener('click', (e) => {
  const m = (e.target as HTMLElement).dataset.mode as Mode | undefined;
  if (m) setMode(m);
});

// ---------- Dosya ağacı ----------

function renderTree() {
  const build = (nodes: TreeNode[]): HTMLElement[] =>
    nodes.flatMap((n) => {
      if (n.type === 'file') {
        return h(
          'div',
          {
            className: 'tree-row file' + (n.path === current ? ' active' : ''),
            title: n.path,
            onclick: () => void openNote(n.path),
            oncontextmenu: (e: MouseEvent) => entryMenu(e, n),
          },
          n.name,
        );
      }
      const open = expanded.has(n.path);
      const row = h(
        'div',
        {
          className: 'tree-row dir' + (open ? ' open' : ''),
          onclick: () => {
            if (!expanded.delete(n.path)) expanded.add(n.path);
            localStorage.setItem('expanded', JSON.stringify([...expanded]));
            renderTree();
          },
          oncontextmenu: (e: MouseEvent) => entryMenu(e, n),
        },
        h('span', { className: 'caret' }, '▶'),
        n.name,
      );
      return open ? [row, h('div', { className: 'tree-children' }, ...build(n.children ?? []))] : [row];
    });
  const rows = build(snap.tree);
  $('tree').replaceChildren(...(rows.length ? rows : [h('div', { className: 'tree-empty' }, 'Bu kasada henüz not yok.')]));
}

function entryMenu(e: MouseEvent, n: TreeNode) {
  const dir = n.type === 'dir' ? n.path : dirname(n.path);
  contextMenu(e, [
    { label: 'Burada yeni not', run: () => void newNote(dir) },
    { label: 'Burada yeni klasör', run: () => void newFolder(dir) },
    { label: 'Yeniden adlandır / taşı', run: () => void renameEntry(n) },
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
    await confirmDialog(message(err));
  }
}

async function newFolder(dir = '') {
  const name = await promptText(dir ? `Yeni klasör — ${dir}/` : 'Yeni klasör', '', invalidName);
  if (!name) return;
  const path = join(dir, name);
  await api.createFolder(path).catch(() => {});
  expanded.add(path);
  await refresh();
}

async function renameEntry(n: TreeNode) {
  const isFile = n.type === 'file';
  const shown = isFile ? n.path.slice(0, -3) : n.path;
  const value = await promptText('Yeni ad (taşımak için klasör/ad yaz)', shown, invalidName);
  if (!value || value === shown) return;
  const to = join('', value) + (isFile ? '.md' : '');
  await save();
  try {
    await api.rename(n.path, to);
  } catch (err) {
    return void (await confirmDialog(message(err)));
  }
  const moved = current === n.path ? to : current?.startsWith(n.path + '/') ? to + current.slice(n.path.length) : null;
  await refresh();
  // Açık not taşındıysa ya da içindeki bağlantılar güncellendiyse yeniden yükle.
  if (moved) await openNote(moved);
  else if (current) await reloadIfChanged();
}

async function deleteEntry(n: TreeNode) {
  const what = n.type === 'dir' ? `“${n.name}” klasörü ve içindekiler` : `“${n.name}”`;
  if (!(await confirmDialog(`${what} çöp kutusuna taşınsın mı?`, 'Taşı'))) return;
  if (current && (current === n.path || current.startsWith(n.path + '/'))) closeNote();
  try {
    await api.remove(n.path);
  } catch (err) {
    await confirmDialog(message(err));
  }
  await refresh();
}

// ---------- Sağ panel ----------

async function renderSide() {
  const path = current;
  const none = (text: string) => h('div', { className: 'none' }, text);
  if (!path) {
    for (const id of ['backlinks', 'outgoing', 'tags']) $(id).replaceChildren();
    return;
  }
  const [back, out] = await Promise.all([api.backlinks(path), api.outgoing(path)]).catch(() => [[], []] as const);
  if (path !== current) return;
  $('backlinks').replaceChildren(
    ...(back.length
      ? back.map((b) =>
          h(
            'div',
            { className: 'item', title: b.path, onclick: () => void openNote(b.path, b.lines[0]?.line) },
            h('div', {}, noteName(b.path)),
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
            o.path ? noteName(o.path) : o.target,
          ),
        )
      : [none('Bağlantı yok.')]),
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
  $('files-pane').hidden = tab !== 'files';
  $('search-pane').hidden = tab !== 'search';
  for (const b of document.querySelectorAll<HTMLElement>('.tabs button')) b.classList.toggle('active', b.dataset.tab === tab);
  if (tab === 'search') $<HTMLInputElement>('search-input').focus();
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
  if (!q) return box.replaceChildren();
  const results = await api.search(q);
  if (q !== $<HTMLInputElement>('search-input').value.trim()) return;
  const terms = q.split(/\s+/);
  box.replaceChildren(
    ...(results.length
      ? results.map((r) =>
          h(
            'div',
            { className: 'result', onclick: () => void openNote(r.path, r.hits[0]?.line) },
            h('div', { className: 'name' }, ...highlightTerms(noteName(r.path), terms)),
            dirname(r.path) ? h('div', { className: 'path' }, dirname(r.path)) : null,
            ...r.hits.map((hit) =>
              h(
                'div',
                {
                  className: 'line',
                  onclick: (e: MouseEvent) => {
                    e.stopPropagation();
                    void openNote(r.path, hit.line);
                  },
                },
                ...highlightTerms(hit.text, terms),
              ),
            ),
          ),
        )
      : [h('div', { className: 'tree-empty' }, 'Sonuç yok.')]),
  );
}
$('search-input').addEventListener('input', debounce(() => void runSearch(), 150));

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
  closeGraph = showGraph($('graph').querySelector('canvas')!, data, {
    current,
    onOpen: (node) => void (node.exists ? openNote(node.id) : openLink(node.label, '')),
  });
}
function hideGraph() {
  closeGraph?.();
  closeGraph = null;
  $('graph').hidden = true;
}
$('graph-btn').onclick = () => void toggleGraph();
$('graph-close').onclick = hideGraph;

// ---------- Komutlar ----------

async function quickSwitch() {
  const res = await quickPick(
    'Not ara ya da oluştur…',
    snap.notes
      .map((n) => ({ label: noteName(n.path), detail: dirname(n.path), value: n.path }))
      .sort((a, b) => a.label.localeCompare(b.label, 'tr')),
  );
  if (!res) return;
  if ('value' in res) return openNote(res.value);
  if (invalidName(res.create)) return;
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

$('new-note').onclick = () => void newNote(current ? dirname(current) : '');
$('new-folder').onclick = () => void newFolder('');
$('daily').onclick = () => void dailyNote();

window.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && closeGraph && !isModalOpen()) return hideGraph();
    if (!(e.ctrlKey || e.metaKey) || e.altKey || isModalOpen() || !vault) return;
    const key = e.key.toLowerCase();
    const run = (fn: () => unknown) => {
      e.preventDefault();
      e.stopPropagation();
      void fn();
    };
    if (e.shiftKey) {
      if (key === 'f') run(() => showTab('search'));
      else if (key === 'g') run(toggleGraph);
      else if (key === 'd') run(dailyNote);
    } else if (key === 'o' || key === 'p') run(quickSwitch);
    else if (key === 'n') run(() => newNote(current ? dirname(current) : ''));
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
  for (const n of snap.notes) counts.set(noteName(n.path).toLowerCase(), (counts.get(noteName(n.path).toLowerCase()) ?? 0) + 1);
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
  $('vault-btn').textContent = vault.name;
  $('vault-btn').title = `${vault.root}\nKasayı değiştirmek için tıkla`;
  document.title = `${vault.name} — Defter`;
  hideGraph();
  closeNote();
  setMode(mode);
  await refresh();
  const last = localStorage.getItem('last:' + vault.root);
  if (last && snap.notes.some((n) => n.path === last)) await openNote(last);
}

window.addEventListener('blur', () => void save());
window.addEventListener('beforeunload', () => void save());

void api.getVault().then(start);
