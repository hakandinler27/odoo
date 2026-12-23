// Canvas görünümü: JSON Canvas (.canvas) dosyaları için sonsuz pano.
// Model ve geometri shared/canvas.js içindedir; burası DOM, etkileşim, geçmiş ve kaydetmedir.
import {
  arrowHead,
  bezierPoint,
  boundsOf,
  canvasName,
  curveBetween,
  DEFAULT_SIZE,
  edgeEnds,
  edgeGeometry,
  edgePath,
  fitView,
  isCanvasPath,
  nearestSide,
  newId,
  nodesInGroup,
  parseCanvas,
  parseColor,
  pointInRect,
  rectFromPoints,
  rectsIntersect,
  removeFromCanvas,
  renderOrder,
  resizeRect,
  serializeCanvas,
  sidePoint,
  SIDES,
  snap,
  toggleTaskLine,
  toWorld,
  zoomAt,
} from '../shared/canvas.js';
import { basename, extractSection, noteName } from '../shared/links.js';
import { NOTE_DRAG_TYPE } from './editor';
import { L } from './i18n';
import { icon } from './icons';
import { IMAGE_EXT, vaultUrl } from './preview';
import './styles/canvas.css';
import { contextMenu, debounce, h, isModalOpen, promptText, quickPick, toast } from './ui';

type Side = 'top' | 'right' | 'bottom' | 'left';
interface Point {
  x: number;
  y: number;
}
interface Rect extends Point {
  width: number;
  height: number;
}
interface CNode extends Rect {
  id: string;
  type: string;
  color?: string;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
  [key: string]: unknown;
}
interface CEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: Side;
  toSide?: Side;
  fromEnd?: string;
  toEnd?: string;
  color?: string;
  label?: string;
  [key: string]: unknown;
}
interface CDoc {
  nodes: CNode[];
  edges: CEdge[];
  [key: string]: unknown;
}
interface View extends Point {
  zoom: number;
}
type Geometry = ReturnType<typeof curveBetween>;

/** Canvas görünümünün uygulamadan istedikleri (main.ts sağlar). */
export interface CanvasHost {
  /** Canvas dosyasının kendisini okur / yazar. */
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
  /** Kartta gösterilecek notun (belki henüz kaydedilmemiş) içeriği. */
  readNote(path: string): Promise<string | null>;
  render(source: string, path: string): string;
  fillEmbeds(el: HTMLElement, path: string, seen: string[]): Promise<void>;
  onRenderedClick(e: MouseEvent): void;
  /** Kasada bu yolda ne var? */
  kind(path: string): 'note' | 'file' | null;
  notes(): { path: string }[];
  /** Notu ya da canvas'ı uygulamada, diğer dosyaları sistemde açar. */
  open(path: string, newTab: boolean): void;
  openExternal(url: string): void;
  saveAttachment(name: string, bytes: ArrayBuffer): Promise<string>;
  /** Kaydedilmemiş değişiklik / kayıt hatası durumu değişti. */
  onState(dirty: boolean, error?: string): void;
  /** Klavye kısayolları şu an canvas'a mı ait? (üstte başka bir görünüm yokken) */
  enabled(): boolean;
}

const HANDLES = ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'];
const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
const COLOR_NAMES = [L('Kırmızı'), L('Turuncu'), L('Sarı'), L('Yeşil'), L('Camgöbeği'), L('Mor')];
const HISTORY_LIMIT = 100;

const ICONS: Record<string, string> = {
  card: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 10h8M8 14h5"/>',
  note: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  group: '<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 3"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  fit: '<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  front: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>',
  arrows: '<path d="M4 12h16M15 7l5 5-5 5"/>',
  label: '<path d="M4 7V5h16v2M12 5v14M9 19h6"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
};
function ico(name: string, size = 16) {
  const svg = icon('', size);
  svg.innerHTML = ICONS[name] ?? '';
  return svg;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** "#rgb" / "#rrggbb" -> "r, g, b" (CSS `--c` değişkeni için). */
function hexTriplet(hex: string) {
  let v = hex.slice(1);
  if (v.length === 3) v = [...v].map((c) => c + c).join('');
  const n = parseInt(v, 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

function isEditable(el: Element | null) {
  return !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable);
}

const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

export function createCanvasView(stage: HTMLElement, host: CanvasHost) {
  // ---------- Durum ----------
  let path: string | null = null;
  let doc: CDoc = { nodes: [], edges: [] };
  /** Dosya okunamadıysa hiçbir şey düzenlenmez ve üzerine yazılmaz. */
  let broken = false;
  let view: View = { x: 0, y: 0, zoom: 1 };
  /** Sekmeler arasında gezerken her panonun görünümü hatırlanır. */
  const views = new Map<string, View>();
  const selNodes = new Set<string>();
  const selEdges = new Set<string>();
  let undoStack: string[] = [];
  let redoStack: string[] = [];
  let dirty = false;
  let lastSaved = '';
  let saving: Promise<void> = Promise.resolve();
  /** Düzenlenen metin kartı; snapshot ilk değişiklikte geçmişe eklenir. */
  let editing: { id: string; area: HTMLTextAreaElement; snapshot: string | null } | null = null;
  let editingEdge: string | null = null;
  let spaceDown = false;
  let suppressClick = false;
  let version = 0;
  let lastPointer: Point | null = null;
  /** Bu oturumda oluşturulan ve elle boyutlandırılmamış kartlar: yazı bitince içeriğe göre uzar. */
  const autoSize = new Set<string>();
  const els = new Map<string, { el: HTMLElement; body: HTMLElement; title: HTMLElement | null; type: string; key: string }>();
  const geoms = new Map<string, Geometry>();

  // ---------- İskelet ----------
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('canvas-edges');
  const groupLayer = h('div', { className: 'canvas-layer canvas-groups' });
  const cardLayer = h('div', { className: 'canvas-layer canvas-cards' });
  const labelLayer = h('div', { className: 'canvas-layer canvas-labels' });
  const world = h('div', { className: 'canvas-world' }, groupLayer, svg as unknown as Node, cardLayer, labelLayer);
  const band = h('div', { className: 'canvas-band', hidden: true });
  const emptyHint = h(
    'div',
    { className: 'canvas-empty', hidden: true },
    h('strong', {}, L('Boş pano')),
    h('span', {}, L('Kart eklemek için boş alana çift tıkla ya da dosya ağacından bir not sürükle.')),
  );
  const errorBox = h('div', { className: 'canvas-error', hidden: true });
  const viewport = h('div', { className: 'canvas-viewport' }, world, band, emptyHint);
  const toolbar = h('div', { className: 'canvas-toolbar', hidden: true });
  const zoomLabel = h('button', { className: 'canvas-zoom', title: L('Yakınlaştırmayı sıfırla (%100)') }, '100%');
  const btn = (name: string, title: string, run: () => unknown, extra = '') => {
    const b = h('button', { className: 'icon-btn ' + extra, title });
    b.append(ico(name));
    b.onclick = () => void run();
    return b;
  };
  const undoBtn = btn('undo', L('Geri al (Ctrl+Z)'), undo);
  const redoBtn = btn('redo', L('Yinele (Ctrl+Shift+Z)'), redo);
  const controls = h(
    'div',
    { className: 'canvas-controls' },
    btn('card', L('Metin kartı ekle (boş alana çift tıkla)'), () => addTextAt(freeSpot('text'), true)),
    btn('note', L('Kasadan not ekle'), addNotePick),
    btn('link', L('Web bağlantısı ekle'), addLinkPrompt),
    btn('group', L('Grup ekle (seçim varsa çevresine)'), groupSelection),
    h('span', { className: 'sep' }),
    undoBtn,
    redoBtn,
    h('span', { className: 'sep' }),
    btn('minus', L('Uzaklaştır'), () => zoomBy(1 / 1.25)),
    zoomLabel,
    btn('plus', L('Yakınlaştır'), () => zoomBy(1.25)),
    btn('fit', L('Tümünü sığdır'), fitAll, 'canvas-fit'),
  );
  const hint = h(
    'div',
    { className: 'canvas-hint' },
    L('Sürükle: kaydır · Shift+sürükle: seç · Çift tık: kart · Ctrl+tekerlek: yakınlaştır'),
  );
  // Her bölmenin kendi panosu olabilir; `#canvas` kimliğini ilk bölmedekine main.ts verir.
  const root = h('div', { className: 'canvas-view', hidden: true, tabIndex: -1 }, viewport, errorBox, toolbar, controls, hint);
  stage.append(root);
  zoomLabel.onclick = () => zoomBy(1 / view.zoom);

  // ---------- Yardımcılar ----------
  const node = (id: string) => doc.nodes.find((n) => n.id === id);
  const edge = (id: string) => doc.edges.find((e) => e.id === id);
  const snapshot = () => serializeCanvas(doc);
  const viewSize = () => ({ w: viewport.clientWidth, h: viewport.clientHeight });
  /** Olayın pano (dünya) koordinatlarındaki yeri. */
  function worldAt(e: { clientX: number; clientY: number }): Point {
    const r = viewport.getBoundingClientRect();
    return toWorld(view, { x: e.clientX - r.left, y: e.clientY - r.top });
  }
  const viewCenter = (): Point => toWorld(view, { x: viewSize().w / 2, y: viewSize().h / 2 });

  /** Görünümün ortasında, başka bir kartın tam üstüne binmeyen bir yer. */
  function freeSpot(type: keyof typeof DEFAULT_SIZE): Point {
    const [w, ht] = DEFAULT_SIZE[type];
    const c = viewCenter();
    let x = snap(c.x - w / 2);
    let y = snap(c.y - ht / 2);
    while (doc.nodes.some((n) => n.x === x && n.y === y)) (x += 20), (y += 20);
    return { x: x + w / 2, y: y + ht / 2 };
  }

  // ---------- Geçmiş ve kaydetme ----------
  function pushHistory(snap_ = snapshot()) {
    undoStack.push(snap_);
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack = [];
  }

  function markDirty() {
    dirty = true;
    host.onState(true);
    scheduleSave();
    updateButtons();
  }

  /** Geri alınabilir tek bir değişiklik. */
  function change(fn: () => void) {
    pushHistory();
    fn();
    markDirty();
    render();
  }

  function restore(text: string) {
    doc = parseCanvas(text) as CDoc;
    for (const id of [...selNodes]) if (!node(id)) selNodes.delete(id);
    for (const id of [...selEdges]) if (!edge(id)) selEdges.delete(id);
    markDirty();
    render();
  }
  function undo() {
    if (broken || editing) return;
    const prev = undoStack.pop();
    if (prev == null) return;
    redoStack.push(snapshot());
    restore(prev);
  }
  function redo() {
    if (broken || editing) return;
    const next = redoStack.pop();
    if (next == null) return;
    undoStack.push(snapshot());
    restore(next);
  }
  function updateButtons() {
    undoBtn.disabled = !undoStack.length;
    redoBtn.disabled = !redoStack.length;
  }

  /** Düzenlenmekte olan kartın metnini modele aktarır (kart açık kalır). */
  function syncEditing() {
    if (!editing) return;
    const n = node(editing.id);
    if (!n || n.text === editing.area.value) return;
    if (editing.snapshot != null) {
      pushHistory(editing.snapshot);
      editing.snapshot = null;
    }
    n.text = editing.area.value;
  }

  function save(): Promise<void> {
    if (!dirty || !path || broken) return saving;
    syncEditing();
    const target = path;
    const text = snapshot();
    dirty = false;
    if (text === lastSaved) {
      host.onState(false);
      return saving;
    }
    saving = saving
      .then(() => host.write(target, text))
      .then(
        () => {
          if (path !== target) return;
          lastSaved = text;
          if (!dirty) host.onState(false);
        },
        (err) => {
          const msg = String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
          if (path !== target) return toast(L`Canvas kaydedilemedi: ${msg}`, 'error');
          dirty = true;
          host.onState(true, msg);
        },
      );
    return saving;
  }
  const scheduleSave = debounce(() => void save(), 500);

  // ---------- Çizim ----------
  function applyView() {
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
    const step = 20 * view.zoom;
    viewport.style.backgroundSize = `${step}px ${step}px`;
    viewport.style.backgroundPosition = `${view.x}px ${view.y}px`;
    viewport.classList.toggle('no-grid', view.zoom < 0.45);
    root.style.setProperty('--zoom', String(view.zoom));
    zoomLabel.textContent = Math.round(view.zoom * 100) + '%';
    positionToolbar();
  }

  function createNodeEl(n: CNode) {
    const type = ['text', 'file', 'link', 'group'].includes(n.type) ? n.type : 'other';
    const el = h('div', { className: `canvas-node is-${type}`, dataset: { id: n.id } });
    let title: HTMLElement | null = null;
    let body: HTMLElement;
    if (type === 'group') {
      body = h('div', { className: 'canvas-group-label', title: L('Sürükle: grubu taşı · Çift tık: adını değiştir') });
      el.append(body, ...SIDES.map((s) => h('div', { className: `canvas-group-edge ge-${s}` })));
    } else {
      if (type === 'file' || type === 'link') el.append((title = h('div', { className: 'canvas-node-title' })));
      body = h('div', { className: 'canvas-node-body' });
      el.append(body);
    }
    el.append(
      ...HANDLES.map((k) => h('div', { className: `canvas-handle h-${k}`, dataset: { handle: k } })),
      ...SIDES.map((s) => h('div', { className: `canvas-port p-${s}`, dataset: { side: s }, title: L('Başka bir karta sürükleyerek bağla') })),
    );
    const rec = { el, body, title, type: n.type, key: '\0' };
    els.set(n.id, rec);
    return rec;
  }

  function place(el: HTMLElement, n: Rect) {
    el.style.left = n.x + 'px';
    el.style.top = n.y + 'px';
    el.style.width = n.width + 'px';
    el.style.height = n.height + 'px';
  }

  function paint(el: HTMLElement | SVGElement, color: unknown) {
    const c = parseColor(color) as { preset?: string; hex?: string } | null;
    if (c?.preset) el.dataset.color = c.preset;
    else delete el.dataset.color;
    if (c?.hex) el.style.setProperty('--c', hexTriplet(c.hex));
    else el.style.removeProperty('--c');
    el.classList.toggle('colored', !!c);
  }

  function contentKey(n: CNode) {
    if (n.type === 'text') return 't' + (n.text ?? '');
    if (n.type === 'file') return `f${n.file}\n${n.subpath ?? ''}\n${version}`;
    if (n.type === 'link') return 'l' + n.url;
    if (n.type === 'group') return 'g' + (n.label ?? '');
    return 'x';
  }

  function fail(body: HTMLElement, text: string) {
    body.className = 'canvas-node-body canvas-missing';
    body.textContent = text;
  }

  async function fillNode(rec: NonNullable<ReturnType<typeof els.get>>, n: CNode) {
    const key = contentKey(n);
    if (rec.key === key || editing?.id === n.id) return;
    rec.key = key;
    const { body, title } = rec;
    if (n.type === 'group') return void (body.textContent = String(n.label ?? '') || L('Grup'));
    delete body.dataset.path;
    if (n.type === 'text') {
      const text = String(n.text ?? '');
      body.className = 'canvas-node-body markdown';
      body.dataset.path = path!;
      if (!text.trim()) return body.replaceChildren(h('div', { className: 'canvas-placeholder' }, L('Yazmak için çift tıkla')));
      body.innerHTML = host.render(text, path!);
      return void host.fillEmbeds(body, path!, []);
    }
    if (n.type === 'link') {
      const url = String(n.url ?? '');
      let site = url;
      try {
        site = new URL(url).hostname.replace(/^www\./, '');
      } catch {}
      title!.replaceChildren(ico('link', 14), h('span', {}, site || L('Bağlantı')));
      title!.title = L('Sürükle: taşı · Çift tık: adresi değiştir');
      const open = h('a', { className: 'canvas-link-open', href: url, title: L('Tarayıcıda aç'), draggable: false }, url);
      body.className = 'canvas-node-body canvas-link';
      const go = h('span', { className: 'canvas-link-go' }, L('Tarayıcıda aç'));
      go.append(ico('open', 13));
      return body.replaceChildren(open, go);
    }
    if (n.type !== 'file') return fail(body, L`Desteklenmeyen kart türü: ${n.type}`);
    const file = String(n.file ?? '');
    const sub = String(n.subpath ?? '').replace(/^#/, '');
    const kind = host.kind(file);
    const shown = kind === 'note' ? noteName(file) : isCanvasPath(file) ? canvasName(file) : basename(file);
    const name = h('span', { className: 'canvas-title-name', title: file + '\n' + L('Tıkla: aç · Ctrl+tık: yeni sekmede') }, shown);
    title!.replaceChildren(ico(kind === 'note' ? 'note' : 'card', 14), name, ...(sub ? [h('span', { className: 'sub' }, '› ' + sub)] : []));
    if (IMAGE_EXT.test(file)) {
      // Yeni eklenen görsel indekse henüz düşmemiş olabilir; var olup olmadığını yükleme sonucu söyler.
      const img = h('img', { src: vaultUrl(file), alt: basename(file), draggable: false });
      img.onerror = () => rec.key === key && fail(body, L`Bulunamadı: ${file}`);
      body.className = 'canvas-node-body canvas-image';
      return body.replaceChildren(img);
    }
    if (!kind) return fail(body, L`Bulunamadı: ${file}`);
    if (kind !== 'note') {
      body.className = 'canvas-node-body canvas-file';
      return body.replaceChildren(ico(isCanvasPath(file) ? 'card' : 'note', 28), h('span', {}, basename(file)), h('small', {}, L('Açmak için başlığa tıkla')));
    }
    const text = await host.readNote(file);
    if (rec.key !== key) return; // Bu arada kart değişti.
    const section = text == null ? null : extractSection(text, sub);
    if (section == null) return fail(body, L`Bulunamadı: ${file + (sub ? '#' + sub : '')}`);
    body.className = 'canvas-node-body markdown';
    body.dataset.path = file;
    body.innerHTML = host.render(section, file);
    for (const box of body.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) box.disabled = true;
    void host.fillEmbeds(body, file, [file]);
  }

  function renderNodes() {
    const seen = new Set<string>();
    let z = 1;
    for (const n of renderOrder(doc.nodes) as CNode[]) {
      seen.add(n.id);
      let rec = els.get(n.id);
      if (rec && rec.type !== n.type) {
        rec.el.remove();
        rec = undefined;
      }
      rec ??= createNodeEl(n);
      const layer = n.type === 'group' ? groupLayer : cardLayer;
      if (rec.el.parentElement !== layer) layer.append(rec.el);
      place(rec.el, n);
      rec.el.style.zIndex = String(z++);
      rec.el.classList.toggle('selected', selNodes.has(n.id));
      paint(rec.el, n.color);
      void fillNode(rec, n);
    }
    for (const [id, rec] of els) {
      if (seen.has(id)) continue;
      rec.el.remove();
      els.delete(id);
    }
    emptyHint.hidden = broken || doc.nodes.length > 0;
  }

  function renderEdges(preview?: Geometry) {
    const byId = new Map(doc.nodes.map((n) => [n.id, n]));
    const b = boundsOf(doc.nodes) ?? { x: 0, y: 0, width: 1, height: 1 };
    const pad = 600;
    const box = { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 };
    svg.style.left = box.x + 'px';
    svg.style.top = box.y + 'px';
    svg.style.width = box.width + 'px';
    svg.style.height = box.height + 'px';
    svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.width} ${box.height}`);
    geoms.clear();
    let html = '';
    const labels: HTMLElement[] = [];
    const points = (pts: Point[]) => pts.map((p) => `${Math.round(p.x * 10) / 10},${Math.round(p.y * 10) / 10}`).join(' ');
    for (const e of doc.edges) {
      const from = byId.get(e.fromNode);
      const to = byId.get(e.toNode);
      if (!from || !to) continue;
      const g = edgeGeometry(from, to, e.fromSide, e.toSide) as Geometry;
      geoms.set(e.id, g);
      const d = edgePath(g);
      const ends = edgeEnds(e);
      const c = parseColor(e.color) as { preset?: string; hex?: string } | null;
      const attrs =
        `class="canvas-edge${selEdges.has(e.id) ? ' selected' : ''}${c ? ' colored' : ''}" data-edge="${esc(e.id)}"` +
        (c?.preset ? ` data-color="${c.preset}"` : '') +
        (c?.hex ? ` style="--c: ${hexTriplet(c.hex)}"` : '');
      html +=
        `<g ${attrs}><path class="hit" d="${d}"/><path class="line" d="${d}"/>` +
        (ends.to ? `<polygon class="arrow" points="${points(arrowHead(g.p2, g.toSide))}"/>` : '') +
        (ends.from ? `<polygon class="arrow" points="${points(arrowHead(g.p1, g.fromSide))}"/>` : '') +
        '</g>';
      if (e.label && editingEdge !== e.id) {
        const mid = bezierPoint(g, 0.5);
        const el = h('div', { className: 'canvas-edge-label' + (selEdges.has(e.id) ? ' selected' : ''), dataset: { edge: e.id } }, String(e.label));
        el.style.left = mid.x + 'px';
        el.style.top = mid.y + 'px';
        paint(el, e.color);
        labels.push(el);
      }
    }
    if (preview) html += `<path class="canvas-edge-preview" d="${edgePath(preview)}"/>`;
    svg.innerHTML = html;
    // Etiket düzenlenirken giriş kutusu yerinde kalsın.
    const keep = [...labelLayer.children].filter((el) => el.classList.contains('editing'));
    labelLayer.replaceChildren(...labels, ...keep);
  }

  function render() {
    renderNodes();
    renderEdges();
    renderToolbar();
    updateButtons();
  }

  // ---------- Seçim ve araç çubuğu ----------
  function select(nodes: Iterable<string>, edges: Iterable<string> = []) {
    selNodes.clear();
    selEdges.clear();
    for (const id of nodes) selNodes.add(id);
    for (const id of edges) selEdges.add(id);
    syncSelection();
  }
  function syncSelection() {
    for (const [id, rec] of els) rec.el.classList.toggle('selected', selNodes.has(id));
    renderEdges();
    renderToolbar();
  }

  function setColor(color: string | null) {
    change(() => {
      for (const item of [...doc.nodes.filter((n) => selNodes.has(n.id)), ...doc.edges.filter((e) => selEdges.has(e.id))]) {
        if (color) item.color = color;
        else delete item.color;
      }
    });
  }

  function renderToolbar() {
    const nodes = doc.nodes.filter((n) => selNodes.has(n.id));
    const edges = doc.edges.filter((e) => selEdges.has(e.id));
    if (broken || (!nodes.length && !edges.length)) return void (toolbar.hidden = true);
    const colors = new Set([...nodes, ...edges].map((i) => (parseColor(i.color) as { preset?: string } | null)?.preset ?? (i.color ? 'x' : '')));
    const only = colors.size === 1 ? [...colors][0] : null;
    const swatch = (color: string | null, title: string) => {
      const b = h('button', { className: 'canvas-swatch' + (only === (color ?? '') ? ' active' : ''), title });
      if (color) b.dataset.color = color;
      b.onclick = () => setColor(color);
      return b;
    };
    const tool = (name: string, title: string, run: () => unknown, cls = '') => btn(name, title, run, cls);
    const single = nodes.length === 1 && !edges.length ? nodes[0] : null;
    const items: (HTMLElement | null)[] = [
      swatch(null, L('Renk yok')),
      ...COLOR_NAMES.map((name, i) => swatch(String(i + 1), name)),
      h('span', { className: 'sep' }),
      single && ['text', 'link', 'group'].includes(single.type)
        ? tool('edit', single.type === 'text' ? L('Düzenle (Enter)') : single.type === 'link' ? L('Adresi değiştir') : L('Grubun adını değiştir'), () => editNode(single.id))
        : null,
      single?.type === 'file' ? tool('open', L('Aç'), () => host.open(String(single.file), false)) : null,
      nodes.length && !(single?.type === 'group') ? tool('group', L('Grupla@@pano'), groupSelection) : null,
      nodes.some((n) => n.type !== 'group') ? tool('front', L('Öne getir'), bringToFront) : null,
      edges.length === 1 && !nodes.length ? tool('label', L('Etiket (çift tık)'), () => editEdgeLabel(edges[0].id)) : null,
      edges.length && !nodes.length ? tool('arrows', L('Ok yönünü değiştir'), cycleEnds) : null,
      tool('trash', L('Sil (Del)'), deleteSelection, 'danger'),
    ];
    toolbar.replaceChildren(...items.filter((el): el is HTMLElement => !!el));
    toolbar.hidden = false;
    positionToolbar();
  }

  function positionToolbar() {
    if (toolbar.hidden) return;
    const rects: Rect[] = doc.nodes.filter((n) => selNodes.has(n.id));
    for (const id of selEdges) {
      const g = geoms.get(id);
      if (g) rects.push({ ...bezierPoint(g, 0.5), width: 0, height: 0 });
    }
    const b = boundsOf(rects);
    if (!b) return void (toolbar.hidden = true);
    const { w, h: ht } = viewSize();
    const tw = toolbar.offsetWidth;
    const th = toolbar.offsetHeight;
    const left = (b.x + b.width / 2) * view.zoom + view.x - tw / 2;
    let top = b.y * view.zoom + view.y - th - 34;
    if (top < 8) top = (b.y + b.height) * view.zoom + view.y + 18;
    toolbar.style.left = Math.min(Math.max(left, 8), Math.max(w - tw - 8, 8)) + 'px';
    toolbar.style.top = Math.min(Math.max(top, 8), Math.max(ht - th - 60, 8)) + 'px';
  }

  // ---------- Düzenleme işlemleri ----------
  function addNode(n: CNode, opts: { front?: boolean } = {}) {
    change(() => {
      if (opts.front === false) doc.nodes.unshift(n);
      else doc.nodes.push(n);
    });
    select([n.id]);
    return n;
  }

  /** Merkezi verilen noktada olan yeni düğüm. */
  function make(type: keyof typeof DEFAULT_SIZE, center: Point, extra: Partial<CNode>): CNode {
    const [width, height] = DEFAULT_SIZE[type];
    return { id: newId(), type, x: Math.round(center.x - width / 2), y: Math.round(center.y - height / 2), width, height, ...extra };
  }

  function addTextAt(center: Point, edit: boolean, text = '') {
    const n = addNode(make('text', center, { text }));
    autoSize.add(n.id);
    if (edit) startEdit(n.id);
    else fitHeight(n.id);
    return n;
  }

  async function addNotePick() {
    const at = freeSpot('file');
    const res = await quickPick(
      L('Panoya eklenecek notu seç…'),
      host.notes().map((n) => ({ label: noteName(n.path), detail: n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : '', value: n.path })),
      { create: false },
    );
    if (res && 'value' in res && path) addNode(make('file', at, { file: res.value }));
  }

  const validUrl = (v: string) => (isUrl(v) ? null : L('http:// ya da https:// ile başlayan bir adres yaz'));
  async function addLinkPrompt() {
    const at = freeSpot('link');
    const url = await promptText(L('Web bağlantısı'), 'https://', validUrl);
    if (url && path) addNode(make('link', at, { url }));
  }

  function groupSelection() {
    const inside = doc.nodes.filter((n) => selNodes.has(n.id));
    const b = boundsOf(inside);
    const pad = 30;
    const group: CNode = b
      ? { id: newId(), type: 'group', x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2, label: L('Grup') }
      : make('group', freeSpot('group'), { label: L('Grup') });
    addNode(group, { front: false });
    editNode(group.id);
  }

  function bringToFront() {
    change(() => {
      const picked = doc.nodes.filter((n) => selNodes.has(n.id));
      doc.nodes = [...doc.nodes.filter((n) => !selNodes.has(n.id)), ...picked];
    });
  }

  function cycleEnds() {
    change(() => {
      for (const e of doc.edges.filter((x) => selEdges.has(x.id))) {
        // → , ↔ , — , ← sırasıyla döner.
        const { from, to } = edgeEnds(e);
        const next = !from && to ? [true, true] : from && to ? [false, false] : !from && !to ? [true, false] : [false, true];
        if (next[0]) e.fromEnd = 'arrow';
        else delete e.fromEnd;
        if (next[1]) delete e.toEnd;
        else e.toEnd = 'none';
      }
    });
  }

  function deleteSelection() {
    if (!selNodes.size && !selEdges.size) return;
    change(() => {
      doc = removeFromCanvas(doc, [...selNodes], [...selEdges]) as CDoc;
      selNodes.clear();
      selEdges.clear();
    });
  }

  function editNode(id: string) {
    const n = node(id);
    if (!n) return;
    if (n.type === 'text') return startEdit(id);
    if (n.type === 'group') return editGroupLabel(id);
    if (n.type === 'link') {
      return void promptText(L('Web bağlantısı'), String(n.url ?? ''), validUrl).then((url) => {
        const now = node(id);
        if (url && now && url !== now.url) change(() => (now.url = url));
      });
    }
    if (n.type === 'file' && n.file) host.open(n.file, false);
  }

  function startEdit(id: string) {
    finishEdit();
    const rec = els.get(id);
    const n = node(id);
    if (!rec || !n || n.type !== 'text') return;
    select([id]);
    const area = h('textarea', { className: 'canvas-editor', value: String(n.text ?? ''), spellcheck: false, placeholder: L('Markdown yaz…  (Esc: bitir)') });
    editing = { id, area, snapshot: snapshot() };
    rec.el.classList.add('editing');
    rec.body.className = 'canvas-node-body';
    rec.body.replaceChildren(area);
    rec.key = '\0';
    area.addEventListener('input', () => markDirty());
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        e.stopPropagation();
        finishEdit();
        root.focus({ preventScroll: true });
      }
    });
    area.addEventListener('blur', () => editing?.area === area && finishEdit());
    area.focus({ preventScroll: true });
    area.setSelectionRange(area.value.length, area.value.length);
  }

  function finishEdit() {
    if (!editing) return;
    syncEditing();
    const { id } = editing;
    editing = null;
    els.get(id)?.el.classList.remove('editing');
    render();
    fitHeight(id);
  }

  /** Yeni oluşturulan metin kartını içeriği sığacak kadar uzatır. */
  function fitHeight(id: string) {
    const rec = els.get(id);
    const n = node(id);
    if (!rec || !n || !autoSize.has(id)) return;
    const need = Math.min(snap(rec.body.scrollHeight + 4), 640);
    if (need <= n.height) return;
    n.height = need;
    place(rec.el, n);
    renderEdges();
    markDirty();
  }

  /** Küçük satır içi giriş kutusu (grup adı ve kenar etiketi için). */
  function inlineInput(value: string, commit: (value: string) => void, done: () => void) {
    const input = h('input', { className: 'canvas-inline', value, spellcheck: false });
    let closed = false;
    const close = (ok: boolean) => {
      if (closed) return;
      closed = true;
      const next = input.value.trim();
      done();
      if (ok && next !== value) commit(next);
      else render();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close(e.key === 'Enter');
      root.focus({ preventScroll: true });
    });
    input.addEventListener('blur', () => close(true));
    queueMicrotask(() => {
      input.focus({ preventScroll: true });
      input.select();
    });
    return input;
  }

  function editGroupLabel(id: string) {
    const rec = els.get(id);
    const n = node(id);
    if (!rec || !n) return;
    rec.key = '\0';
    rec.body.replaceChildren(
      inlineInput(
        String(n.label ?? ''),
        (label) =>
          change(() => {
            const now = node(id);
            if (!now) return;
            if (label) now.label = label;
            else delete now.label;
          }),
        () => {},
      ),
    );
  }

  function editEdgeLabel(id: string) {
    const e = edge(id);
    const g = geoms.get(id);
    if (!e || !g || editingEdge) return;
    editingEdge = id;
    select([], [id]);
    const mid = bezierPoint(g, 0.5);
    const box = h('div', { className: 'canvas-edge-label editing' });
    box.style.left = mid.x + 'px';
    box.style.top = mid.y + 'px';
    box.append(
      inlineInput(
        String(e.label ?? ''),
        (label) =>
          change(() => {
            const now = edge(id);
            if (!now) return;
            if (label) now.label = label;
            else delete now.label;
          }),
        () => {
          editingEdge = null;
          box.remove();
        },
      ),
    );
    labelLayer.append(box);
    renderEdges();
  }

  // ---------- Görünüm ----------
  function zoomBy(factor: number, at?: Point) {
    const { w, h: ht } = viewSize();
    view = zoomAt(view, factor, at?.x ?? w / 2, at?.y ?? ht / 2);
    applyView();
  }
  function fitAll() {
    const { w, h: ht } = viewSize();
    view = fitView(boundsOf(doc.nodes), w, ht);
    applyView();
  }

  // ---------- Fare ----------
  /** Sürükleme: 3 pikselden sonra başlar. Pencere dinlenir ki tıklama hedefleri bozulmasın. */
  function drag(e: PointerEvent, onMove: (ev: PointerEvent, dx: number, dy: number) => void, onEnd: (ev: PointerEvent, moved: boolean) => void, cls = 'dragging') {
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - e.clientX;
      const dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) root.classList.add(cls);
      moved = true;
      onMove(ev, dx, dy);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      root.classList.remove(cls);
      if (moved) {
        // Sürüklemenin sonundaki tıklama bağlantı açmasın.
        suppressClick = true;
        setTimeout(() => (suppressClick = false), 0);
      }
      onEnd(ev, moved);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function startPan(e: PointerEvent, deselect: boolean) {
    const start = { ...view };
    drag(
      e,
      (_ev, dx, dy) => {
        view = { ...view, x: start.x + dx, y: start.y + dy };
        applyView();
      },
      (_ev, moved) => {
        if (!moved && deselect && (selNodes.size || selEdges.size)) select([]);
      },
      'panning',
    );
  }

  function startBand(e: PointerEvent) {
    const origin = worldAt(e);
    const r0 = viewport.getBoundingClientRect();
    const base = new Set(selNodes);
    drag(
      e,
      (ev) => {
        const area = rectFromPoints(origin, worldAt(ev)) as Rect;
        const a = { x: e.clientX - r0.left, y: e.clientY - r0.top };
        const s = rectFromPoints(a, { x: ev.clientX - r0.left, y: ev.clientY - r0.top }) as Rect;
        band.hidden = false;
        place(band, s);
        select([...base, ...doc.nodes.filter((n) => rectsIntersect(area, n)).map((n) => n.id)]);
      },
      () => (band.hidden = true),
    );
  }

  function startMove(e: PointerEvent, id: string) {
    const wasSelected = selNodes.has(id);
    if (e.shiftKey) {
      if (wasSelected) selNodes.delete(id);
      else selNodes.add(id);
      selEdges.clear();
      syncSelection();
      if (wasSelected) return;
    } else if (!wasSelected) select([id]);
    const anchor = node(id)!;
    // Seçili grupların içindeki kartlar da birlikte taşınır.
    const moving = new Map<string, Point>();
    for (const n of doc.nodes.filter((x) => selNodes.has(x.id))) {
      moving.set(n.id, { x: n.x, y: n.y });
      if (n.type === 'group') for (const inner of nodesInGroup(doc.nodes, n) as CNode[]) moving.set(inner.id, { x: inner.x, y: inner.y });
    }
    const before = snapshot();
    const from = moving.get(id)!;
    drag(
      e,
      (ev, dx, dy) => {
        // Alt basılı değilken 10'luk ızgaraya oturur; göreli konumlar korunur.
        const nx = from.x + dx / view.zoom;
        const ny = from.y + dy / view.zoom;
        const mx = (ev.altKey ? Math.round(nx) : snap(nx)) - from.x;
        const my = (ev.altKey ? Math.round(ny) : snap(ny)) - from.y;
        for (const [nid, p] of moving) {
          const n = node(nid);
          if (!n) continue;
          n.x = p.x + mx;
          n.y = p.y + my;
          const rec = els.get(nid);
          if (rec) place(rec.el, n);
        }
        renderEdges();
        positionToolbar();
      },
      (_ev, moved) => {
        if (moved && (anchor.x !== from.x || anchor.y !== from.y)) {
          pushHistory(before);
          markDirty();
        } else if (!moved && !e.shiftKey && wasSelected && selNodes.size + selEdges.size > 1) select([id]);
      },
    );
  }

  function startResize(e: PointerEvent, id: string, handle: string) {
    const n = node(id)!;
    const orig = { x: n.x, y: n.y, width: n.width, height: n.height };
    const before = snapshot();
    const [minW, minH] = n.type === 'group' ? [120, 80] : [80, 50];
    drag(
      e,
      (ev, dx, dy) => {
        const s = (v: number) => (ev.altKey ? Math.round(v) : snap(v));
        const r = resizeRect(orig, handle, dx / view.zoom, dy / view.zoom, minW, minH) as Rect;
        // Sabit kenar yerinde kalsın diye yalnız hareket eden kenarlar ızgaraya oturur.
        const right = handle.includes('e') ? s(r.x + r.width) : orig.x + orig.width;
        const bottom = handle.includes('s') ? s(r.y + r.height) : orig.y + orig.height;
        n.x = handle.includes('w') ? Math.min(s(r.x), right - minW) : orig.x;
        n.y = handle.includes('n') ? Math.min(s(r.y), bottom - minH) : orig.y;
        n.width = Math.max(right - n.x, minW);
        n.height = Math.max(bottom - n.y, minH);
        place(els.get(id)!.el, n);
        renderEdges();
        positionToolbar();
      },
      (_ev, moved) => {
        if (!moved) return;
        autoSize.delete(id);
        pushHistory(before);
        markDirty();
      },
    );
  }

  /** Bağlantı ucunun bırakılabileceği kart: önce kartlar (üstteki önce), sonra kenarına yakınsa gruplar. */
  function targetAt(p: Point, except: string) {
    const ordered = (renderOrder(doc.nodes) as CNode[]).reverse();
    const card = ordered.find((n) => n.type !== 'group' && n.id !== except && pointInRect(p, n));
    if (card) return card;
    const m = 16 / view.zoom;
    return ordered.find(
      (n) =>
        n.type === 'group' &&
        n.id !== except &&
        pointInRect(p, { x: n.x - m, y: n.y - m, width: n.width + m * 2, height: n.height + m * 2 }) &&
        !pointInRect(p, { x: n.x + m, y: n.y + m, width: n.width - m * 2, height: n.height - m * 2 }),
    );
  }

  function startConnect(e: PointerEvent, id: string, side: Side) {
    const from = node(id)!;
    const start = sidePoint(from, side) as Point;
    let target: CNode | undefined;
    const mark = (next?: CNode) => {
      if (target?.id !== next?.id) {
        if (target) els.get(target.id)?.el.classList.remove('connect-target');
        if (next) els.get(next.id)?.el.classList.add('connect-target');
      }
      target = next;
    };
    drag(
      e,
      (ev) => {
        const p = worldAt(ev);
        mark(targetAt(p, id));
        const toSide = (target ? nearestSide(target, p) : OPPOSITE[side]) as Side;
        renderEdges(curveBetween(start, side, target ? sidePoint(target, toSide) : p, toSide) as Geometry);
      },
      (ev, moved) => {
        const p = worldAt(ev);
        const to = target;
        mark(undefined);
        if (!moved) return renderEdges();
        if (to) {
          change(() => doc.edges.push({ id: newId(), fromNode: id, fromSide: side, toNode: to.id, toSide: nearestSide(to, p) as Side }));
          return select([], [doc.edges[doc.edges.length - 1].id]);
        }
        // Boşluğa bırakıldı: orada yeni bir kart açılır ve ona bağlanır.
        const [w, ht] = DEFAULT_SIZE.text;
        const n = OPPOSITE[side];
        const center = {
          x: p.x + (n === 'left' ? w / 2 : n === 'right' ? -w / 2 : 0),
          y: p.y + (n === 'top' ? ht / 2 : n === 'bottom' ? -ht / 2 : 0),
        };
        const card = make('text', center, { text: '' });
        change(() => {
          doc.nodes.push(card);
          doc.edges.push({ id: newId(), fromNode: id, fromSide: side, toNode: card.id, toSide: n });
        });
        autoSize.add(card.id);
        startEdit(card.id);
      },
      'connecting',
    );
  }

  viewport.addEventListener('pointerdown', (e) => {
    if (broken || !path) return;
    const t = e.target as Element;
    lastPointer = worldAt(e);
    if (isEditable(t)) return;
    // Odak panoya gelsin: açık bir düzenleme varsa böylece biter.
    root.focus({ preventScroll: true });
    if (e.button === 1 || (e.button === 0 && spaceDown)) {
      e.preventDefault();
      return startPan(e, false);
    }
    if (e.button !== 0) return;
    const el = t.closest<HTMLElement>('.canvas-node');
    const id = el?.dataset.id;
    const port = t.closest<HTMLElement>('.canvas-port');
    if (port && id) return startConnect(e, id, port.dataset.side as Side);
    const handle = t.closest<HTMLElement>('.canvas-handle');
    if (handle && id) return startResize(e, id, handle.dataset.handle!);
    const edgeId = t.closest<HTMLElement | SVGElement>('[data-edge]')?.dataset.edge;
    if (edgeId) {
      if (e.shiftKey) {
        if (!selEdges.delete(edgeId)) selEdges.add(edgeId);
        return syncSelection();
      }
      return select([], [edgeId]);
    }
    if (id && node(id)) return startMove(e, id);
    if (e.shiftKey) return startBand(e);
    startPan(e, true);
  });

  viewport.addEventListener('click', (e) => {
    if (suppressClick) {
      suppressClick = false;
      e.preventDefault();
      return;
    }
    const t = e.target as HTMLElement;
    const id = t.closest<HTMLElement>('.canvas-node')?.dataset.id;
    const n = id ? node(id) : undefined;
    if (!n || isEditable(t)) return;
    if (t.closest('.canvas-title-name') && n.file) return host.open(n.file, e.ctrlKey || e.metaKey);
    if (t.closest('.canvas-link')) {
      e.preventDefault();
      if (t.closest('.canvas-link-go, .canvas-link-open') && n.url) host.openExternal(n.url);
      return;
    }
    if (!t.closest('.canvas-node-body')) return;
    if (t instanceof HTMLInputElement && t.type === 'checkbox') {
      e.preventDefault();
      // Metin kartındaki görev kutusu kartın kendi metnini değiştirir; gömülü içerik salt okunurdur.
      if (n.type !== 'text' || t.closest('.embed')) return;
      const next = toggleTaskLine(String(n.text ?? ''), Number(t.dataset.line));
      if (next !== n.text) change(() => (n.text = next));
      return;
    }
    host.onRenderedClick(e);
  });

  viewport.addEventListener('dblclick', (e) => {
    if (broken || !path) return;
    const t = e.target as Element;
    if (isEditable(t) || t.closest('a, .canvas-port, .canvas-handle')) return;
    const edgeId = t.closest<HTMLElement | SVGElement>('[data-edge]')?.dataset.edge;
    if (edgeId) return editEdgeLabel(edgeId);
    const id = t.closest<HTMLElement>('.canvas-node')?.dataset.id;
    if (id) {
      const n = node(id);
      // Dosya kartında çift tık içeriği seçmek için serbest; açmak için başlık kullanılır.
      if (n && n.type !== 'file') editNode(id);
      return;
    }
    addTextAt(worldAt(e), true);
  });

  viewport.addEventListener('contextmenu', (e) => {
    if (broken || !path) return;
    const t = e.target as Element;
    if (isEditable(t)) return;
    const at = worldAt(e);
    const id = t.closest<HTMLElement>('.canvas-node')?.dataset.id;
    const n = id ? node(id) : undefined;
    const edgeId = t.closest<HTMLElement | SVGElement>('[data-edge]')?.dataset.edge;
    if (n) {
      if (!selNodes.has(n.id)) select([n.id]);
      const editLabel = n.type === 'text' ? L('Düzenle') : n.type === 'link' ? L('Adresi değiştir') : L('Adını değiştir');
      return contextMenu(e, [
        ...(['text', 'link', 'group'].includes(n.type) ? [{ label: editLabel, run: () => editNode(n.id) }] : []),
        ...(n.type === 'file' && n.file
          ? [
              { label: L('Aç'), run: () => host.open(n.file!, false) },
              { label: L('Yeni sekmede aç'), run: () => host.open(n.file!, true) },
            ]
          : []),
        ...(n.type === 'link' && n.url ? [{ label: L('Tarayıcıda aç'), run: () => host.openExternal(n.url!) }] : []),
        ...(n.type !== 'group' ? [{ label: L('Öne getir'), run: bringToFront }] : []),
        { label: L('Grupla@@pano'), run: groupSelection },
        null,
        { label: L('Sil'), danger: true, run: deleteSelection },
      ]);
    }
    if (edgeId) {
      if (!selEdges.has(edgeId)) select([], [edgeId]);
      return contextMenu(e, [
        { label: L('Etiketi düzenle@@kenar'), run: () => editEdgeLabel(edgeId) },
        { label: L('Ok yönünü değiştir'), run: cycleEnds },
        null,
        { label: L('Sil'), danger: true, run: deleteSelection },
      ]);
    }
    contextMenu(e, [
      { label: L('Buraya metin kartı'), run: () => void addTextAt(at, true) },
      { label: L('Not ekle…'), run: () => void addNotePick() },
      { label: L('Web bağlantısı ekle…'), run: () => void addLinkPrompt() },
      { label: L('Grup ekle'), run: groupSelection },
      null,
      { label: L('Tümünü seç'), run: () => select(doc.nodes.map((x) => x.id), doc.edges.map((x) => x.id)) },
      { label: L('Tümünü sığdır'), run: fitAll },
    ]);
  });

  viewport.addEventListener(
    'wheel',
    (e) => {
      if (!path) return;
      const unit = e.deltaMode === 1 ? 16 : 1;
      const r = viewport.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        // Dokunmatik yüzeyde kıstırma küçük adımlarla, fare tekerleği büyük adımlarla gelir.
        const dy = e.deltaY * unit;
        return zoomBy(Math.exp(-dy * (Math.abs(dy) < 50 ? 0.01 : 0.0015)), { x: e.clientX - r.left, y: e.clientY - r.top });
      }
      // Seçili (ya da düzenlenen) kartın içeriği kendi içinde kayar.
      const t = e.target as Element;
      const scroller = t.closest<HTMLElement>('.canvas-editor, .canvas-node.selected > .canvas-node-body');
      if (scroller && scroller.scrollHeight > scroller.clientHeight + 1 && !e.shiftKey) return;
      e.preventDefault();
      view = {
        ...view,
        x: view.x - (e.shiftKey ? e.deltaY : e.deltaX) * unit,
        y: view.y - (e.shiftKey ? 0 : e.deltaY) * unit,
      };
      applyView();
    },
    { passive: false },
  );

  // ---------- Sürükle-bırak ----------
  const accepts = (dt: DataTransfer | null) =>
    !!dt && [NOTE_DRAG_TYPE, 'Files', 'text/uri-list', 'text/plain'].some((type) => dt.types.includes(type));
  viewport.addEventListener('dragover', (e) => {
    if (broken || !path || !accepts(e.dataTransfer)) return;
    e.preventDefault();
    root.classList.add('drop');
  });
  viewport.addEventListener('dragleave', () => root.classList.remove('drop'));
  viewport.addEventListener('drop', (e) => {
    root.classList.remove('drop');
    const dt = e.dataTransfer;
    if (broken || !path || !accepts(dt)) return;
    e.preventDefault();
    void dropData(dt!, worldAt(e));
  });

  function addFile(file: string, at: Point, size?: [number, number]) {
    const n = make('file', at, { file });
    if (size) Object.assign(n, { x: Math.round(at.x - size[0] / 2), y: Math.round(at.y - size[1] / 2), width: size[0], height: size[1] });
    else if (host.kind(file) !== 'note' && !IMAGE_EXT.test(file)) Object.assign(n, { width: 260, height: 140, x: Math.round(at.x - 130), y: Math.round(at.y - 70) });
    return addNode(n);
  }

  /** Bırakılan ya da yapıştırılan veriden kart üretir. */
  async function dropData(dt: DataTransfer, at: Point) {
    const opened = path;
    const dragged = dt.getData(NOTE_DRAG_TYPE);
    const plain = dt.getData('text/plain').trim();
    const uri = dt.getData('text/uri-list').split('\n').find((l) => l.trim() && !l.startsWith('#'))?.trim();
    const files = [...dt.files];
    if (dragged) return void addFile(dragged, at);
    if (files.length) {
      let offset = 0;
      for (const file of files) {
        if (!IMAGE_EXT.test(file.name) && !/\.pdf$/i.test(file.name)) {
          toast(L`Desteklenmeyen dosya türü: ${file.name}`, 'error');
          continue;
        }
        try {
          const rel = await host.saveAttachment(file.name, await file.arrayBuffer());
          if (path !== opened) return;
          const size = IMAGE_EXT.test(rel) ? await imageSize(rel) : undefined;
          if (path !== opened) return;
          addFile(rel, { x: at.x + offset, y: at.y + offset }, size);
          offset += 30;
        } catch (err) {
          toast(String((err as Error)?.message ?? err), 'error');
        }
      }
      return;
    }
    if (uri && isUrl(uri)) return void addNode(make('link', at, { url: uri }));
    if (!plain) return;
    if (isUrl(plain)) return void addNode(make('link', at, { url: plain }));
    if (host.kind(plain) && plain !== path) return void addFile(plain, at);
    addTextAt(at, false, plain);
  }

  /** Görselin kartı için boyut: en-boy oranı korunur, uzun kenar en çok 400. */
  function imageSize(rel: string): Promise<[number, number] | undefined> {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 400 / Math.max(img.naturalWidth, img.naturalHeight, 1));
        resolve([Math.max(Math.round(img.naturalWidth * k), 80), Math.max(Math.round(img.naturalHeight * k), 50)]);
      };
      img.onerror = () => resolve(undefined);
      img.src = vaultUrl(rel);
    });
  }

  // ---------- Klavye ----------
  /** Tuş / yapıştırma panoya mı ait? Başka bir alanda yazılıyorsa ya da üstte pencere varsa değil. */
  function owns(e: Event) {
    if (!path || broken || root.hidden || e.defaultPrevented || isModalOpen() || !host.enabled()) return false;
    const t = e.target as Element | null;
    if (isEditable(t)) return false;
    return t === document.body || t === document.documentElement || (!!t && root.contains(t));
  }

  function nudge(dx: number, dy: number) {
    const ids = new Set<string>();
    for (const n of doc.nodes.filter((x) => selNodes.has(x.id))) {
      ids.add(n.id);
      if (n.type === 'group') for (const inner of nodesInGroup(doc.nodes, n) as CNode[]) ids.add(inner.id);
    }
    if (!ids.size) return;
    change(() => {
      for (const n of doc.nodes) if (ids.has(n.id)) (n.x += dx), (n.y += dy);
    });
  }

  const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  function onKeyDown(e: KeyboardEvent) {
    if (!owns(e)) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.ctrlKey || e.metaKey) {
      if (e.altKey) return;
      if (key === 'z') return done(), e.shiftKey ? redo() : undo();
      if (key === 'y') return done(), redo();
      if (key === 'a') return done(), select(doc.nodes.map((n) => n.id), doc.edges.map((x) => x.id));
      return;
    }
    if (e.altKey) return;
    if (key === 'Delete' || key === 'Backspace') return done(), deleteSelection();
    if (key === 'Escape' && (selNodes.size || selEdges.size)) return done(), select([]);
    if ((key === 'Enter' || key === 'F2') && selNodes.size === 1 && !selEdges.size) return done(), editNode([...selNodes][0]);
    if (key === ' ') {
      done();
      spaceDown = true;
      return root.classList.add('space');
    }
    const arrow = ARROWS[key];
    if (arrow && selNodes.size) {
      done();
      const step = e.shiftKey ? 1 : 10;
      nudge(arrow[0] * step, arrow[1] * step);
    }
  }
  function releaseSpace() {
    spaceDown = false;
    root.classList.remove('space');
  }
  function onKeyUp(e: KeyboardEvent) {
    if (e.key === ' ') releaseSpace();
  }
  function onPaste(e: ClipboardEvent) {
    if (!owns(e) || !e.clipboardData) return;
    e.preventDefault();
    void dropData(e.clipboardData, lastPointer && pointInRect(lastPointer, visibleRect()) ? lastPointer : viewCenter());
  }
  function visibleRect(): Rect {
    const a = toWorld(view, { x: 0, y: 0 });
    const { w, h: ht } = viewSize();
    return { ...a, width: w / view.zoom, height: ht / view.zoom };
  }
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', releaseSpace);
  document.addEventListener('paste', onPaste);

  // ---------- Açma / kapama ----------
  function load(text: string) {
    finishEdit();
    selNodes.clear();
    selEdges.clear();
    undoStack = [];
    redoStack = [];
    editingEdge = null;
    dirty = false;
    try {
      doc = parseCanvas(text) as CDoc;
      broken = false;
    } catch (err) {
      doc = { nodes: [], edges: [] };
      broken = true;
      errorBox.replaceChildren(
        h('strong', {}, L('Bu canvas açılamadı')),
        h('span', {}, String((err as Error).message)),
        h('span', {}, L('Dosyaya dokunulmadı; başka bir programla düzeltip yeniden açabilirsin.')),
      );
    }
    errorBox.hidden = !broken;
    root.classList.toggle('broken', broken);
    // Karşılaştırma ölçütü bizim yazım biçimimizdir: içeriği değişmeyen dosya yeniden yazılmaz.
    lastSaved = broken ? text : snapshot();
    render();
  }

  function close() {
    if (!path) return;
    if (editing) {
      // Kaydetme çağrılmadan kapanıyorsa (ör. dosya silindi) yazılanlar bırakılır.
      editing = null;
    }
    views.set(path, view);
    path = null;
    dirty = false;
    root.hidden = true;
    for (const rec of els.values()) rec.el.remove();
    els.clear();
    autoSize.clear();
    labelLayer.replaceChildren();
    svg.innerHTML = '';
    toolbar.hidden = true;
    releaseSpace();
  }

  /** Canvas'ı gösterir; path null ise görünümü kapatır. Kaydetmek çağıranın işidir (save()). */
  async function show(next: string | null, text?: string, focus = true) {
    if (next === path) {
      if (next && focus) root.focus({ preventScroll: true });
      return;
    }
    close();
    if (!next) return;
    path = next;
    root.hidden = false;
    if (text == null) text = await host.read(next).catch(() => '\0');
    if (path !== next) return;
    load(text);
    const saved = views.get(next);
    if (saved) {
      view = saved;
      applyView();
    } else fitAll();
    host.onState(false);
    if (focus) root.focus({ preventScroll: true });
  }

  /** Dosya diskte değiştiyse (ve burada kaydedilmemiş değişiklik yoksa) yeniden yükler. */
  async function reloadIfChanged() {
    const target = path;
    if (!target || dirty || editing) return;
    await saving;
    const text = await host.read(target).catch(() => null);
    if (text == null || path !== target || dirty || editing) return;
    let same = false;
    try {
      // Kendi yazdığımız (ya da içeriği aynı olan) dosya için görünüm ve geçmiş korunur.
      same = !broken && serializeCanvas(parseCanvas(text)) === snapshot();
    } catch {}
    if (same) return;
    load(text);
    applyView();
  }

  /** Kasa değişti: canvas dosyası ya da kartlarda gösterilen notlar yenilenir. */
  function vaultChanged(paths: string[]) {
    if (!path) return;
    if (paths.includes(path)) void reloadIfChanged();
    for (const n of doc.nodes) {
      const rec = els.get(n.id);
      if (!rec) continue;
      if (n.type === 'file' ? paths.includes(String(n.file)) || !host.kind(String(n.file)) : n.type === 'text' && /\[\[/.test(String(n.text))) {
        rec.key = '\0';
        void fillNode(rec, n);
      }
    }
  }

  /** İşlenmiş içeriği (tema, eklenti değişince) baştan çizer. */
  function refresh() {
    if (!path || broken) return;
    version++;
    for (const rec of els.values()) rec.key = '\0';
    renderNodes();
  }

  return {
    el: root,
    show,
    /** Bölme kapanırken: görünümü söker, pencere dinleyicilerini bırakır. */
    destroy() {
      close();
      root.remove();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseSpace);
      document.removeEventListener('paste', onPaste);
    },
    focus: () => root.focus({ preventScroll: true }),
    path: () => path,
    dirty: () => dirty,
    save,
    /** Kaydedilmemiş değişiklikleri bırakır (dosya silinirken yeniden yazılmasın). */
    discard() {
      dirty = false;
      editing = null;
    },
    reloadIfChanged,
    vaultChanged,
    refresh,
  };
}
