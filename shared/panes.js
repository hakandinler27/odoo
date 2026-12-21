// Bölme ağacı: çalışma alanı yatay/dikey bölünmelerden oluşan bir ağaçtır, yaprakları bölmelerdir. Saf işlemler.
// Düğüm: { type: 'split', dir: 'row' | 'col', children: Düğüm[], sizes: number[] }
//      | { type: 'leaf', id, tabs: T[], active }
// 'row' çocukları yan yana, 'col' alt alta dizer. sizes: çocukların göreli payı (flex-grow).
// Yapraklar çağıranın nesneleridir (uygulamada bölmenin kendisi): işlemler onları kopyalamaz, yalnız
// bölünme düğümlerini kurar/söker; sekme öğeleri (T) bu dosya için opaktır.
// Kayıt biçimi (oturum ve çalışma alanları): { v: 1, focus, root } — yapraklar { type: 'leaf', tabs: yollar, active, mode }.

/** Yapraklar, ekrandaki sırayla (soldan sağa, yukarıdan aşağıya). */
export function leaves(node) {
  return node.type === 'leaf' ? [node] : node.children.flatMap(leaves);
}

export const findLeaf = (root, id) => leaves(root).find((l) => l.id === id) ?? null;

/** Kökten yaprağa inen yol: [{ node: bölünme, index: çocuk sırası }, …]; yaprak yoksa null. */
function trail(root, id, acc = []) {
  if (root.type === 'leaf') return root.id === id ? acc : null;
  for (const [index, child] of root.children.entries()) {
    const hit = trail(child, id, [...acc, { node: root, index }]);
    if (hit) return hit;
  }
  return null;
}

/**
 * `id` yaprağını böler: yeni yaprak sağına/altına (before ise soluna/üstüne) gelir, eski payı ikiye bölünür.
 * Üst düğüm aynı yöndeyse yeni yaprak onun çocuğu olur, değilse yaprağın yerine iki çocuklu bir bölünme
 * geçer. Yeni kökü döndürür.
 */
export function splitLeaf(root, id, dir, fresh, before = false) {
  const path = trail(root, id);
  if (!path) return root;
  const parent = path.at(-1);
  if (parent && parent.node.dir === dir) {
    const { node, index } = parent;
    const half = node.sizes[index] / 2;
    node.children.splice(before ? index : index + 1, 0, fresh);
    node.sizes.splice(index, 1, half, half);
    return root;
  }
  const leaf = parent ? parent.node.children[parent.index] : root;
  const split = { type: 'split', dir, children: before ? [fresh, leaf] : [leaf, fresh], sizes: [1, 1] };
  if (!parent) return split;
  parent.node.children[parent.index] = split;
  return root;
}

/** Tek çocuklu bölünmeleri kaldırır, aynı yöndeki iç içe bölünmeleri düzleştirir. */
function tidy(node) {
  if (node.type === 'leaf') return node;
  const children = [];
  const sizes = [];
  for (const [i, raw] of node.children.entries()) {
    const child = tidy(raw);
    if (!child) continue;
    if (child.type === 'split' && child.dir === node.dir) {
      const total = child.sizes.reduce((a, b) => a + b, 0) || 1;
      children.push(...child.children);
      sizes.push(...child.sizes.map((s) => (s / total) * node.sizes[i]));
    } else {
      children.push(child);
      sizes.push(node.sizes[i]);
    }
  }
  if (!children.length) return null;
  if (children.length === 1) return children[0];
  node.children = children;
  node.sizes = sizes;
  return node;
}

/** Yaprağı ağaçtan çıkarır; payı komşusuna geçer. Son yaprak çıkarılamaz (kök aynen döner). */
export function removeLeaf(root, id) {
  const path = trail(root, id);
  if (!path?.length) return root;
  const { node, index } = path.at(-1);
  const [size] = node.sizes.splice(index, 1);
  node.children.splice(index, 1);
  if (node.sizes.length) node.sizes[Math.max(0, index - 1)] += size;
  return tidy(root) ?? root;
}

const AXIS = { left: ['row', -1], right: ['row', 1], up: ['col', -1], down: ['col', 1] };

/** Yaprağın verilen yöndeki ('left' | 'right' | 'up' | 'down') komşu yaprağı; yoksa null. */
export function neighbor(root, id, side) {
  const path = trail(root, id);
  if (!path) return null;
  const [dir, step] = AXIS[side];
  for (let i = path.length - 1; i >= 0; i--) {
    const { node, index } = path[i];
    const next = node.children[index + step];
    if (node.dir !== dir || !next) continue;
    // Komşu alt ağacın bize bakan kenarındaki yaprak.
    let hit = next;
    while (hit.type === 'split') hit = hit.dir === dir ? hit.children.at(step > 0 ? 0 : -1) : hit.children[0];
    return hit;
  }
  return null;
}

/** Sıradaki (step: 1) ya da önceki (step: -1) yaprak; uçlarda başa/sona sarar. */
export function cycleLeaf(root, id, step) {
  const all = leaves(root);
  const at = all.findIndex((l) => l.id === id);
  return at < 0 ? null : all[(at + step + all.length) % all.length];
}

/** Sol üst ('left') ya da sağ üst ('right') köşedeki yaprak (panel düğmelerinin duracağı sekme çubuğu). */
export function cornerLeaf(root, side) {
  let node = root;
  while (node.type === 'split') node = node.dir === 'row' && side === 'right' ? node.children.at(-1) : node.children[0];
  return node;
}

/**
 * Sekmeyi `from` yaprağının `index` sırasından `to` yaprağının `at` sırasına taşır (aynı yaprakta: sıralama).
 * Hedefte taşınan sekme etkin olur; kaynakta etkin sekme korunur (taşınan oysa yanındaki etkinleşir).
 * Kaynak boş kalabilir: bölmeyi kapatmak çağıranın işidir.
 */
export function moveTab(from, index, to, at = to.tabs.length) {
  if (index < 0 || index >= from.tabs.length) return false;
  const [tab] = from.tabs.splice(index, 1);
  if (from === to) {
    if (at > index) at--;
    at = Math.max(0, Math.min(at, from.tabs.length));
    from.tabs.splice(at, 0, tab);
    if (from.active === index) from.active = at;
    else {
      if (from.active > index) from.active--;
      if (from.active >= at) from.active++;
    }
    return true;
  }
  if (from.active > index) from.active--;
  from.active = Math.max(0, Math.min(from.active, from.tabs.length - 1));
  at = Math.max(0, Math.min(at, to.tabs.length));
  to.tabs.splice(at, 0, tab);
  to.active = at;
  return true;
}

/** Tutamaç sürüklenince komşu iki çocuğun payını yeniden dağıtır: a, ilk çocuğun yeni boyutu (piksel). */
export function resizePair(sizes, index, a, total, min = 0) {
  const pair = sizes[index] + sizes[index + 1];
  if (!(total > 0)) return sizes;
  const lo = Math.min(min, total / 2);
  const px = Math.max(lo, Math.min(a, total - lo));
  const next = [...sizes];
  next[index] = (pair * px) / total;
  next[index + 1] = pair - next[index];
  return next;
}

// ---------- Kayıt biçimi ----------

/**
 * Ağacı kayıt biçimine çevirir. pathOf: sekme -> yol (boş sekme için null); extra: yaprağa eklenecek alanlar (mode).
 * @param {any} root
 * @param {string} focusId
 * @param {(tab: any) => string | null} [pathOf]
 * @param {(leaf: any) => object} [extra]
 */
export function serializeLayout(root, focusId, pathOf = (t) => t, extra = () => ({})) {
  const walk = (n) =>
    n.type === 'leaf'
      ? { type: 'leaf', tabs: n.tabs.map(pathOf), active: n.active, ...extra(n) }
      : { type: 'split', dir: n.dir, sizes: [...n.sizes], children: n.children.map(walk) };
  return { v: 1, focus: Math.max(0, leaves(root).findIndex((l) => l.id === focusId)), root: walk(root) };
}

function cleanNode(raw, depth = 0) {
  if (!raw || typeof raw !== 'object' || depth > 12) return null;
  if (raw.type === 'leaf') {
    const tabs = (Array.isArray(raw.tabs) ? raw.tabs : []).map((p) => (typeof p === 'string' && p ? p : null));
    if (!tabs.length) tabs.push(null);
    const active = Number.isInteger(raw.active) && raw.active >= 0 && raw.active < tabs.length ? raw.active : 0;
    return { type: 'leaf', tabs, active, ...(typeof raw.mode === 'string' && raw.mode ? { mode: raw.mode } : {}) };
  }
  if (raw.type !== 'split' || !Array.isArray(raw.children)) return null;
  const children = [];
  const sizes = [];
  for (const [i, c] of raw.children.entries()) {
    const child = cleanNode(c, depth + 1);
    if (!child) continue;
    const size = Number(raw.sizes?.[i]);
    children.push(child);
    sizes.push(Number.isFinite(size) && size > 0 ? size : 1);
  }
  if (!children.length) return null;
  return tidy({ type: 'split', dir: raw.dir === 'col' ? 'col' : 'row', children, sizes });
}

/** Dosyadan / localStorage'dan okunan düzeni doğrular; bozuksa null. Yolların varlığına bakmaz. */
export function normalizeLayout(raw) {
  const root = cleanNode(raw?.root);
  if (!root) return null;
  const count = leaves(root).length;
  return { v: 1, focus: Number.isInteger(raw.focus) && raw.focus >= 0 && raw.focus < count ? raw.focus : 0, root };
}

/**
 * Eski kayıtlardan düzen üretir: ana bölmenin sekmeleri (tabs:<kasa> = { paths, active }) + yan bölmelerdeki
 * notlar (sides:<kasa> dizisi ya da tek `side`). Yan notlar ana bölmenin sağına, birer bölme olarak dizilir.
 * mode: eski tek görünüm kipi; yan bölmeler eskiden hep canlı önizlemedeydi ("Kaynak" dışında).
 * @param {any} tabs
 * @param {any} [sides]
 * @param {string} [mode]
 */
export function legacyLayout(tabs, sides = [], mode = '') {
  const paths = (Array.isArray(tabs?.paths) ? tabs.paths : []).map((p) => (typeof p === 'string' && p ? p : null));
  const main = { type: 'leaf', tabs: paths.length ? paths : [null], active: Number.isInteger(tabs?.active) ? tabs.active : 0 };
  if (mode) main.mode = mode;
  const extra = (Array.isArray(sides) ? sides : typeof sides === 'string' && sides ? [sides] : [])
    .filter((p) => typeof p === 'string' && p)
    .map((p) => ({ type: 'leaf', tabs: [p], active: 0, ...(mode ? { mode: mode === 'edit' ? 'edit' : 'live' } : {}) }));
  if (!extra.length) return normalizeLayout({ root: main });
  // Ana bölme eskisi gibi geniş kalır.
  return normalizeLayout({ root: { type: 'split', dir: 'row', children: [main, ...extra], sizes: [1.5, ...extra.map(() => 1)] } });
}

/**
 * Kayıtlı düzeni açılabilir hâle getirir: artık olmayan yollar ve (başka sekmesi olan bölmelerde) boş sekmeler
 * atılır, bölme içinde yinelenen yollar teklenir, `single` yollar (canvas) bütün ağaçta tek bölmede kalır,
 * bütün notları kaybolan bölme kapanır. Yapraklara `newId()` ile kimlik verilir.
 * Döndürür: { root, focus } — focus: odaklı yaprağın sırası.
 * @param {any} saved
 * @param {{ exists?: (path: string) => boolean, single?: (path: string) => boolean, newId?: () => string }} [options]
 * @returns {{ root: any, focus: number }}
 */
export function buildLayout(saved, { exists = () => true, single = () => false, newId } = {}) {
  let seq = 0;
  const id = newId ?? (() => 'p' + ++seq);
  const layout = normalizeLayout(saved);
  const blank = () => ({ type: 'leaf', id: id(), tabs: [null], active: 0 });
  if (!layout) return { root: blank(), focus: 0 };
  const before = leaves(layout.root);
  const focusLeaf = before[layout.focus];
  const taken = new Set();
  const walk = (n) => {
    if (n.type === 'split') return { ...n, children: n.children.map(walk), sizes: [...n.sizes] };
    const wanted = n.tabs[n.active];
    const hadPaths = n.tabs.some(Boolean);
    const tabs = [];
    for (const p of n.tabs) {
      if (!p || tabs.includes(p) || !exists(p) || (single(p) && taken.has(p))) continue;
      if (single(p)) taken.add(p);
      tabs.push(p);
    }
    if (!tabs.length && hadPaths) return { type: 'leaf', gone: true, source: n };
    if (!tabs.length) tabs.push(null);
    return { ...n, id: id(), tabs, active: Math.max(0, tabs.indexOf(wanted)), source: n };
  };
  const drop = (n) => {
    if (n.type === 'leaf') return n.gone ? null : n;
    const kids = n.children.map(drop);
    const children = kids.filter(Boolean);
    const sizes = n.sizes.filter((_, i) => kids[i]);
    return children.length ? { ...n, children, sizes } : null;
  };
  const kept = drop(walk(layout.root));
  const root = (kept && tidy(kept)) ?? blank();
  const after = leaves(root);
  const focus = Math.max(0, after.findIndex((l) => l.source === focusLeaf));
  for (const l of after) delete l.source;
  return { root, focus };
}

/** Kayıtlı düzendeki yolları dönüştürür (taşıma/yeniden adlandırma). */
export function mapLayoutPaths(layout, fn) {
  const walk = (n) => (n.type === 'leaf' ? { ...n, tabs: n.tabs.map((p) => (p == null ? p : fn(p))) } : { ...n, children: n.children.map(walk) });
  return { ...layout, root: walk(layout.root) };
}
