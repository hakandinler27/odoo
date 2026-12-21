// Graf görünümünün yan etkisiz mantığı: yerel komşuluk, düğüm süzme, renk grupları, ayarlar.
import { fold } from './links.js';
import { parseQuery } from './search.js';

/**
 * @typedef {{id: string, label: string, exists: boolean, tags?: string[]}} RawNode
 * @typedef {{source: string, target: string}} Edge
 * @typedef {{nodes: RawNode[], edges: Edge[], files?: {id: string, label: string}[], fileEdges?: Edge[]}} RawGraph
 * @typedef {'note' | 'missing' | 'tag' | 'attachment'} NodeKind
 * @typedef {{id: string, label: string, exists: boolean, tags: string[], kind: NodeKind}} GraphNode
 * @typedef {{query: string, color: string}} ColorGroup
 * @typedef {{
 *   open: boolean, scope: 'all' | 'local', depth: number, filter: string,
 *   showTags: boolean, showAttachments: boolean, showMissing: boolean, showOrphans: boolean,
 *   groups: ColorGroup[], nodeSize: number, linkDistance: number, repel: number,
 *   labels: boolean, labelZoom: number,
 * }} GraphSettings
 */

/** Renk grupları için hazır renkler; açık ve koyu temada okunur. */
export const GROUP_COLORS = ['#e5484d', '#f08c3a', '#e0b020', '#3fb27f', '#22a7b8', '#4a90e8', '#9b7bf5', '#dc5aa8'];

/** Varsayılanlar grafın ayar paneli eklenmeden önceki görünümünü verir. */
/** @type {GraphSettings} */
export const DEFAULT_SETTINGS = Object.freeze({
  open: false,
  scope: 'all',
  depth: 1,
  filter: '',
  showTags: false,
  showAttachments: false,
  showMissing: true,
  showOrphans: true,
  groups: [],
  nodeSize: 1,
  linkDistance: 70,
  repel: 160,
  labels: true,
  labelZoom: 0.6,
});

const num = (value, fallback, min, max) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);

/**
 * Saklanmış (belki eski ya da bozuk) ayarları geçerli bir ayar nesnesine çevirir.
 * @param {unknown} raw
 * @returns {GraphSettings}
 */
export function normalizeSettings(raw) {
  const d = DEFAULT_SETTINGS;
  const r = raw && typeof raw === 'object' ? /** @type {Record<string, any>} */ (raw) : {};
  return {
    open: bool(r.open, d.open),
    scope: r.scope === 'local' ? 'local' : 'all',
    depth: Math.round(num(r.depth, d.depth, 1, 3)),
    filter: typeof r.filter === 'string' ? r.filter : d.filter,
    showTags: bool(r.showTags, d.showTags),
    showAttachments: bool(r.showAttachments, d.showAttachments),
    showMissing: bool(r.showMissing, d.showMissing),
    showOrphans: bool(r.showOrphans, d.showOrphans),
    groups: (Array.isArray(r.groups) ? r.groups : [])
      .filter((g) => g && typeof g.query === 'string')
      .slice(0, 24)
      .map((g) => ({ query: g.query, color: typeof g.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(g.color) ? g.color : GROUP_COLORS[0] })),
    nodeSize: num(r.nodeSize, d.nodeSize, 0.5, 2.5),
    linkDistance: num(r.linkDistance, d.linkDistance, 20, 250),
    repel: num(r.repel, d.repel, 20, 600),
    labels: bool(r.labels, d.labels),
    labelZoom: num(r.labelZoom, d.labelZoom, 0.1, 3),
  };
}

/**
 * Yönsüz komşuluk tablosu.
 * @param {Edge[]} edges
 * @returns {Map<string, Set<string>>}
 */
export function adjacency(edges) {
  const out = new Map();
  const add = (a, b) => {
    let set = out.get(a);
    if (!set) out.set(a, (set = new Set()));
    set.add(b);
  };
  for (const e of edges) {
    if (e.source === e.target) continue;
    add(e.source, e.target);
    add(e.target, e.source);
  }
  return out;
}

/**
 * `start` düğümü ve ondan en çok `depth` bağlantı adımı uzaktaki düğümler (yön gözetilmez).
 * @param {Map<string, Set<string>>} adj
 * @param {string} start
 * @param {number} depth
 * @returns {Set<string>}
 */
export function neighborhood(adj, start, depth) {
  const seen = new Set([start]);
  let frontier = [start];
  for (let step = 0; step < depth && frontier.length; step++) {
    const next = [];
    for (const id of frontier) {
      for (const other of adj.get(id) ?? []) {
        if (seen.has(other)) continue;
        seen.add(other);
        next.push(other);
      }
    }
    frontier = next;
  }
  return seen;
}

const hasTag = (tags, value) => tags.some((t) => t === value || t.startsWith(value + '/'));

/** Eşleştirmede kullanılan alanları bir kez hesaplar. */
const fields = (node) => ({
  name: fold(node.label),
  label: node.label,
  // Yalnızca diskteki dosyaların yolu vardır; etiket ve henüz olmayan notlar `path:` ile eşleşmez.
  path: node.kind === 'note' || node.kind === 'attachment' || (node.kind == null && node.exists) ? fold(node.id) : '',
  tags: (node.tags ?? []).map(fold),
});

function test(clause, f) {
  switch (clause.kind) {
    case 'tag':
      return hasTag(f.tags, clause.value);
    case 'path':
      return f.path.includes(clause.value);
    case 'regex':
      return clause.re.test(f.label);
    default: // 'file' ve düz metin: içerik arayüzde yok, ada bakılır.
      return f.name.includes(clause.value);
  }
}

const matchFields = (groups, f) => groups.some((g) => g.every((c) => test(c, f) !== c.neg));

/**
 * Arama sözdizimini (shared/search.js `parseQuery`) bir graf düğümüne uygular. İçerik
 * arayüzde bulunmadığından düz kelimeler ve /regex/ not adına bakar.
 * Boş sorgu (hiç grup yok) hiçbir düğümle eşleşmez.
 * @param {ReturnType<typeof parseQuery>} groups
 * @param {{id: string, label: string, exists?: boolean, tags?: string[], kind?: NodeKind}} node
 */
export function matchNode(groups, node) {
  return groups.length > 0 && matchFields(groups, fields(node));
}

/**
 * Renk gruplarını bir kez ayrıştırır; boş sorgulu satırlar atılır.
 * @param {ColorGroup[]} list
 */
export function compileGroups(list) {
  return list.map((g) => ({ groups: parseQuery(g.query), color: g.color })).filter((g) => g.groups.length);
}

/**
 * Düğüme uyan İLK grubun rengi; hiçbiri uymuyorsa null.
 * @param {ReturnType<typeof compileGroups>} compiled
 * @param {Parameters<typeof matchNode>[1]} node
 * @returns {string | null}
 */
export function groupColor(compiled, node) {
  if (!compiled.length) return null;
  const f = fields(node);
  for (const g of compiled) if (matchFields(g.groups, f)) return g.color;
  return null;
}

/**
 * İndeksten gelen grafı ayarlara göre görünür düğüm/kenar kümesine indirger.
 *  1. Tür seçenekleri: olmayan notlar, ekler, etiket düğümleri.
 *  2. Yerel kapsam: `center` ve ondan `depth` adım uzaktakiler (1. adımdaki grafta).
 *  3. Yetimler (1. adımdaki grafta hiç bağlantısı olmayanlar) ve filtre sorgusu.
 * Yerel kapsamda merkez düğüm filtreye uymasa da kalır.
 * @param {RawGraph} data
 * @param {Partial<Pick<GraphSettings, 'filter' | 'showTags' | 'showAttachments' | 'showMissing' | 'showOrphans' | 'depth'>> & {center?: string | null}} [options]
 * @returns {{nodes: GraphNode[], edges: Edge[]}}
 */
export function buildGraph(data, options = {}) {
  const o = { filter: '', showTags: false, showAttachments: false, showMissing: true, showOrphans: true, depth: 1, center: null, ...options };
  /** @type {Map<string, GraphNode>} */
  const all = new Map();
  for (const n of data.nodes) {
    if (!n.exists && !o.showMissing) continue;
    all.set(n.id, { id: n.id, label: n.label, exists: n.exists, tags: n.tags ?? [], kind: n.exists ? 'note' : 'missing' });
  }
  let edges = data.edges;
  if (o.showAttachments && data.files?.length) {
    for (const f of data.files) if (!all.has(f.id)) all.set(f.id, { id: f.id, label: f.label, exists: true, tags: [], kind: 'attachment' });
    edges = edges.concat(data.fileEdges ?? []);
  }
  if (o.showTags) {
    const tagEdges = [];
    for (const n of data.nodes) {
      const seen = new Set();
      for (const tag of n.tags ?? []) {
        const id = '#' + fold(tag);
        if (seen.has(id)) continue;
        seen.add(id);
        if (!all.has(id)) all.set(id, { id, label: '#' + tag, exists: true, tags: [tag], kind: 'tag' });
        tagEdges.push({ source: n.id, target: id });
      }
    }
    edges = edges.concat(tagEdges);
  }
  edges = edges.filter((e) => all.has(e.source) && all.has(e.target));

  const adj = adjacency(edges);
  const center = o.center != null && all.has(o.center) ? o.center : null;
  const near = center != null ? neighborhood(adj, center, o.depth) : null;
  const groups = parseQuery(o.filter);

  const nodes = [];
  const kept = new Set();
  for (const n of all.values()) {
    if (near && !near.has(n.id)) continue;
    if (n.id !== center) {
      if (!o.showOrphans && !adj.get(n.id)?.size) continue;
      if (groups.length && !matchNode(groups, n)) continue;
    }
    nodes.push(n);
    kept.add(n.id);
  }
  return { nodes, edges: edges.filter((e) => kept.has(e.source) && kept.has(e.target)).map((e) => ({ source: e.source, target: e.target })) };
}
