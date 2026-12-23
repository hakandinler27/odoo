// Canvas (sonsuz pano) için yan etkisiz model: JSON Canvas 1.0 ayrıştırma/yazma ve geometri.
// Dosya biçimi: https://jsoncanvas.org — { nodes: [...], edges: [...] }.
// Tanımadığımız alanlara dokunulmaz; dosya başka bir programla (ör. Obsidian) açılıp kaydedilebilir.

import { L } from './i18n.js';

/** @typedef {'top' | 'right' | 'bottom' | 'left'} Side */
/** @typedef {{x: number, y: number}} Point */
/** @typedef {{x: number, y: number, width: number, height: number}} Rect */
/**
 * @typedef {Rect & {id: string, type: string, color?: string, text?: string, file?: string, subpath?: string,
 *   url?: string, label?: string, [key: string]: unknown}} CanvasNode
 */
/**
 * @typedef {{id: string, fromNode: string, toNode: string, fromSide?: Side, toSide?: Side, fromEnd?: string,
 *   toEnd?: string, color?: string, label?: string, [key: string]: unknown}} CanvasEdge
 */
/** @typedef {{nodes: CanvasNode[], edges: CanvasEdge[], [key: string]: unknown}} CanvasDoc */
/** @typedef {{x: number, y: number, zoom: number}} View ekran = dünya * zoom + (x, y) */
/** @typedef {{p1: Point, c1: Point, c2: Point, p2: Point, fromSide: Side, toSide: Side}} EdgeGeometry */

export const SIDES = /** @type {Side[]} */ (['top', 'right', 'bottom', 'left']);
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const DEFAULT_SIZE = { text: [260, 120], file: [400, 400], link: [320, 110], group: [480, 320] };

export const isCanvasPath = (p) => p.toLowerCase().endsWith('.canvas');

/** "klasör/Pano.canvas" -> "Pano" */
export function canvasName(p) {
  const b = p.slice(p.lastIndexOf('/') + 1);
  return isCanvasPath(b) ? b.slice(0, -7) : b;
}

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

export const emptyCanvas = () => /** @type {CanvasDoc} */ ({ nodes: [], edges: [] });

/**
 * Canvas dosyasını ayrıştırır. Boş dosya boş pano sayılır. Bilinmeyen alanlar (üst düzeyde,
 * düğümlerde ve kenarlarda) olduğu gibi korunur; bozuk kayıtlar (kimliksiz düğüm, ucu olmayan kenar) atılır.
 * @param {string} text
 * @returns {CanvasDoc}
 */
export function parseCanvas(text) {
  if (!text.trim()) return emptyCanvas();
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(L('Geçersiz canvas dosyası (JSON okunamadı)'));
  }
  if (!isObject(raw)) throw new Error(L('Geçersiz canvas dosyası'));
  const ids = new Set();
  const nodes = [];
  for (const n of Array.isArray(raw.nodes) ? raw.nodes : []) {
    if (!isObject(n) || typeof n.id !== 'string' || !n.id || ids.has(n.id)) continue;
    ids.add(n.id);
    const type = typeof n.type === 'string' ? n.type : 'text';
    const [w, h] = DEFAULT_SIZE[type] ?? DEFAULT_SIZE.text;
    nodes.push({ ...n, type, x: num(n.x, 0), y: num(n.y, 0), width: Math.max(num(n.width, w), 1), height: Math.max(num(n.height, h), 1) });
  }
  const edgeIds = new Set();
  const edges = [];
  for (const e of Array.isArray(raw.edges) ? raw.edges : []) {
    if (!isObject(e) || typeof e.id !== 'string' || edgeIds.has(e.id)) continue;
    if (!ids.has(e.fromNode) || !ids.has(e.toNode)) continue;
    edgeIds.add(e.id);
    edges.push({ ...e });
  }
  return { ...raw, nodes, edges };
}

/** Panoyu Obsidian'ın yazdığı gibi sekmeyle girintili JSON olarak yazar. */
export function serializeCanvas(doc) {
  return JSON.stringify({ ...doc, nodes: doc.nodes ?? [], edges: doc.edges ?? [] }, null, '\t');
}

/** 16 haneli onaltılık kimlik (Obsidian ile aynı biçim). */
export function newId(random = Math.random) {
  let out = '';
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 16).toString(16);
  return out;
}

/**
 * Renk alanını çözer: "1".."6" hazır renk, "#rrggbb" özel renk.
 * @returns {{preset: string} | {hex: string} | null}
 */
export function parseColor(color) {
  if (typeof color !== 'string') return null;
  if (/^[1-6]$/.test(color)) return { preset: color };
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) return { hex: color };
  return null;
}

// ---------- Geometri ----------

export const centerOf = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
export const pointInRect = (p, r) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
export const rectsIntersect = (a, b) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
export const rectContains = (outer, inner) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/** İki köşe noktasından (herhangi bir sırada) dikdörtgen. */
export function rectFromPoints(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/** Dikdörtgenlerin hepsini içine alan en küçük dikdörtgen; liste boşsa null. */
export function boundsOf(rects) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const r of rects) {
    x1 = Math.min(x1, r.x);
    y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.width);
    y2 = Math.max(y2, r.y + r.height);
  }
  return x1 === Infinity ? null : { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** Bir kenarın orta noktası. */
export function sidePoint(r, side) {
  if (side === 'top') return { x: r.x + r.width / 2, y: r.y };
  if (side === 'bottom') return { x: r.x + r.width / 2, y: r.y + r.height };
  if (side === 'left') return { x: r.x, y: r.y + r.height / 2 };
  return { x: r.x + r.width, y: r.y + r.height / 2 };
}

const NORMAL = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
export const sideNormal = (side) => NORMAL[side] ?? NORMAL.right;

/** Noktaya en yakın kenar (kartın içindeki noktalar için de çalışır). */
export function nearestSide(r, p) {
  const c = centerOf(r);
  // Kartın en-boy oranına göre ölçekle: geniş bir kartın üstüne bırakılan uç "top" olsun.
  const dx = (p.x - c.x) / (r.width || 1);
  const dy = (p.y - c.y) / (r.height || 1);
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'bottom' : 'top';
}

/** Kenar belirtilmemişse kartların birbirine göre konumundan en doğal kenar çifti. */
export function autoSides(from, to) {
  const a = centerOf(from);
  const b = centerOf(to);
  const gapX = Math.max(to.x - (from.x + from.width), from.x - (to.x + to.width));
  const gapY = Math.max(to.y - (from.y + from.height), from.y - (to.y + to.height));
  if (gapX >= gapY) return b.x >= a.x ? { fromSide: 'right', toSide: 'left' } : { fromSide: 'left', toSide: 'right' };
  return b.y >= a.y ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' };
}

const isSide = (s) => SIDES.includes(s);

/**
 * Kenarın kübik Bézier eğrisi. Kontrol noktaları kartın kenarından dışarı doğru uzanır.
 * @param {Rect} from
 * @param {Rect} to
 * @param {Side} [fromSide]
 * @param {Side} [toSide]
 * @returns {EdgeGeometry}
 */
export function edgeGeometry(from, to, fromSide, toSide) {
  const auto = autoSides(from, to);
  const s1 = isSide(fromSide) ? fromSide : auto.fromSide;
  const s2 = isSide(toSide) ? toSide : auto.toSide;
  return curveBetween(sidePoint(from, s1), s1, sidePoint(to, s2), s2);
}

/** Bir kenar noktasından serbest bir noktaya (ya da başka bir kenara) eğri; kenar çizerken de kullanılır. */
export function curveBetween(p1, fromSide, p2, toSide) {
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const reach = Math.min(Math.max(dist / 2, 30), 160);
  const n1 = sideNormal(fromSide);
  const n2 = sideNormal(toSide);
  return {
    p1,
    c1: { x: p1.x + n1.x * reach, y: p1.y + n1.y * reach },
    c2: { x: p2.x + n2.x * reach, y: p2.y + n2.y * reach },
    p2,
    fromSide,
    toSide,
  };
}

const r1 = (v) => Math.round(v * 10) / 10;

/** SVG `d` özniteliği. */
export function edgePath(g) {
  return `M${r1(g.p1.x)},${r1(g.p1.y)} C${r1(g.c1.x)},${r1(g.c1.y)} ${r1(g.c2.x)},${r1(g.c2.y)} ${r1(g.p2.x)},${r1(g.p2.y)}`;
}

/** Eğri üzerinde t (0..1) noktasını verir. */
export function bezierPoint(g, t) {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return {
    x: a * g.p1.x + b * g.c1.x + c * g.c2.x + d * g.p2.x,
    y: a * g.p1.y + b * g.c1.y + c * g.c2.y + d * g.p2.y,
  };
}

/** Noktanın eğriye (örnekleyerek hesaplanan) en kısa uzaklığı; isabet sınaması için. */
export function distanceToEdge(g, p, samples = 32) {
  let best = Infinity;
  let prev = g.p1;
  for (let i = 1; i <= samples; i++) {
    const next = bezierPoint(g, i / samples);
    best = Math.min(best, distanceToSegment(p, prev, next));
    prev = next;
  }
  return best;
}

function distanceToSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.min(Math.max(((p.x - a.x) * dx + (p.y - a.y) * dy) / len, 0), 1) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Ok ucu üçgeni: ucu `tip` noktasında, `side` kenarına dik gelir.
 * @returns {Point[]} üç köşe
 */
export function arrowHead(tip, side, size = 10) {
  const n = sideNormal(side);
  const back = { x: tip.x + n.x * size, y: tip.y + n.y * size };
  const half = size * 0.55;
  return [tip, { x: back.x - n.y * half, y: back.y + n.x * half }, { x: back.x + n.y * half, y: back.y - n.x * half }];
}

/** Kenarın uçlarında ok var mı? (JSON Canvas: fromEnd varsayılanı "none", toEnd varsayılanı "arrow") */
export const edgeEnds = (e) => ({ from: e.fromEnd === 'arrow', to: e.toEnd !== 'none' });

/** Grubun tamamen içinde kalan (kendisi dışındaki) düğümler; grup taşınınca bunlar da taşınır. */
export function nodesInGroup(nodes, group) {
  return nodes.filter((n) => n.id !== group.id && rectContains(group, n));
}

/** Çizim sırası: gruplar arkada (büyük olan en arkada), kartlar dosyadaki sırayla. */
export function renderOrder(nodes) {
  const groups = nodes.filter((n) => n.type === 'group').sort((a, b) => b.width * b.height - a.width * a.height);
  return [...groups, ...nodes.filter((n) => n.type !== 'group')];
}

/**
 * Tutamaçla yeniden boyutlandırma. handle: "n", "s", "e", "w" harflerinin birleşimi (ör. "se").
 * Karşı kenar sabit kalır; en küçük boyutun altına inilmez.
 */
export function resizeRect(r, handle, dx, dy, minW = 60, minH = 40) {
  let { x, y, width, height } = r;
  if (handle.includes('e')) width = Math.max(minW, r.width + dx);
  if (handle.includes('s')) height = Math.max(minH, r.height + dy);
  if (handle.includes('w')) {
    width = Math.max(minW, r.width - dx);
    x = r.x + r.width - width;
  }
  if (handle.includes('n')) {
    height = Math.max(minH, r.height - dy);
    y = r.y + r.height - height;
  }
  return { x, y, width, height };
}

export const snap = (v, grid = 10) => Math.round(v / grid) * grid;

// ---------- Görünüm (kaydırma / yakınlaştırma) ----------

export const clampZoom = (z) => Math.min(Math.max(z, MIN_ZOOM), MAX_ZOOM);
export const toWorld = (view, p) => ({ x: (p.x - view.x) / view.zoom, y: (p.y - view.y) / view.zoom });
export const toScreen = (view, p) => ({ x: p.x * view.zoom + view.x, y: p.y * view.zoom + view.y });

/** (sx, sy) ekran noktası sabit kalacak biçimde yakınlaştırır. */
export function zoomAt(view, factor, sx, sy) {
  const zoom = clampZoom(view.zoom * factor);
  const k = zoom / view.zoom;
  return { zoom, x: sx - (sx - view.x) * k, y: sy - (sy - view.y) * k };
}

/** Verilen alanı görünüm penceresine sığdırır (en çok maxZoom kadar büyütür). */
export function fitView(bounds, width, height, padding = 60, maxZoom = 1) {
  if (!bounds || width <= 0 || height <= 0) return { x: width / 2, y: height / 2, zoom: 1 };
  const zoom = clampZoom(
    Math.min((width - padding * 2) / (bounds.width || 1), (height - padding * 2) / (bounds.height || 1), maxZoom),
  );
  return {
    zoom,
    x: width / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: height / 2 - (bounds.y + bounds.height / 2) * zoom,
  };
}

// ---------- Düzenleme yardımcıları ----------

/** Düğümleri ve onlara bağlı kenarları (ayrıca tek tek seçilmiş kenarları) siler; yeni bir belge döndürür. */
export function removeFromCanvas(doc, nodeIds, edgeIds = []) {
  const gone = new Set(nodeIds);
  const goneEdges = new Set(edgeIds);
  return {
    ...doc,
    nodes: doc.nodes.filter((n) => !gone.has(n.id)),
    edges: doc.edges.filter((e) => !goneEdges.has(e.id) && !gone.has(e.fromNode) && !gone.has(e.toNode)),
  };
}

/** Görev satırındaki kutuyu işaretler / kaldırır (metin kartlarındaki `- [ ]`). */
export function toggleTaskLine(text, line) {
  const lines = text.split('\n');
  const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/.exec(lines[line] ?? '');
  if (!m) return text;
  lines[line] = m[1] + (m[2] === ' ' ? 'x' : ' ') + m[3] + lines[line].slice(m[0].length);
  return lines.join('\n');
}

/**
 * Dosyalar taşındığında / yeniden adlandırıldığında canvas içindeki `file` yollarını günceller.
 * @param {string} text canvas dosyasının içeriği
 * @param {Map<string, string>} mapping eski yol -> yeni yol
 * @returns {string | null} değişiklik varsa yeni içerik, yoksa (ya da dosya okunamıyorsa) null
 */
export function remapCanvasFiles(text, mapping) {
  let doc;
  try {
    doc = parseCanvas(text);
  } catch {
    return null;
  }
  let changed = false;
  for (const n of doc.nodes) {
    if (n.type === 'file' && typeof n.file === 'string' && mapping.has(n.file)) {
      n.file = mapping.get(n.file);
      changed = true;
    }
  }
  return changed ? serializeCanvas(doc) : null;
}
