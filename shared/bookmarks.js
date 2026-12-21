// Yer imleri: saf liste işlemleri. Arayüz (src/bookmarks.ts) ve testler ortak kullanır.
// Bir yer imi: { id, kind, path?, sub?, query?, title? }
//   note / canvas / folder → path (kasa içi göreli yol)
//   heading                → path + sub ("Başlık" ya da "^blok-kimliği")
//   search                 → query

export const BOOKMARK_KINDS = ['note', 'heading', 'folder', 'search', 'canvas'];

const clean = (v) => (typeof v === 'string' ? v.trim() : '');
const cleanPath = (v) => clean(v).replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
const baseName = (p) => p.slice(p.lastIndexOf('/') + 1);

/** Aynı hedefi gösteren iki yer imi aynı anahtarı üretir (başlıklar harf duyarsız). */
export function bookmarkKey(b) {
  if (b.kind === 'search') return 'search:' + clean(b.query);
  const sub = b.kind === 'heading' ? '#' + clean(b.sub).toLocaleLowerCase('tr') : '';
  return `${b.kind}:${cleanPath(b.path)}${sub}`;
}

/** Özel ad verilmemişse gösterilecek ad. */
export function defaultTitle(b) {
  if (b.kind === 'search') return b.query;
  const name = baseName(b.path);
  if (b.kind === 'folder') return name;
  const bare = name.replace(/\.(md|canvas)$/i, '');
  return b.kind === 'heading' ? `${bare} › ${b.sub}` : bare;
}
export const bookmarkTitle = (b) => b.title || defaultTitle(b);

let seq = 0;
const newId = (taken) => {
  let id;
  do id = 'b' + Date.now().toString(36) + (seq++).toString(36);
  while (taken.has(id));
  return id;
};

/** Tek bir kaydı doğrular; geçersizse null. */
function normalizeOne(raw) {
  if (!raw || typeof raw !== 'object' || !BOOKMARK_KINDS.includes(raw.kind)) return null;
  const out = { id: clean(raw.id), kind: raw.kind };
  if (raw.kind === 'search') {
    if (!(out.query = clean(raw.query))) return null;
  } else {
    if (!(out.path = cleanPath(raw.path)) || out.path.split('/').includes('..')) return null;
    if (raw.kind === 'heading' && !(out.sub = clean(raw.sub))) return null;
  }
  const title = clean(raw.title);
  if (title && title !== defaultTitle(out)) out.title = title;
  return out;
}

/** Dosyadan okunan veriyi (dizi ya da { items }) temiz bir listeye çevirir; bozuk ve yinelenen kayıtlar atılır. */
export function normalizeBookmarks(data) {
  const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
  const out = [];
  const ids = new Set();
  const keys = new Set();
  for (const raw of items) {
    const b = normalizeOne(raw);
    if (!b || keys.has(bookmarkKey(b))) continue;
    if (!b.id || ids.has(b.id)) b.id = newId(ids);
    ids.add(b.id);
    keys.add(bookmarkKey(b));
    out.push(b);
  }
  return out;
}

export const findBookmark = (list, probe) => {
  const key = bookmarkKey(probe);
  return list.find((b) => bookmarkKey(b) === key) ?? null;
};

/** Sona ekler; aynı hedef zaten varsa liste değişmeden döner. Sonuç: { list, item, added }. */
export function addBookmark(list, probe) {
  const item = normalizeOne({ ...probe, id: '' });
  if (!item) return { list, item: null, added: false };
  const existing = findBookmark(list, item);
  if (existing) return { list, item: existing, added: false };
  item.id = newId(new Set(list.map((b) => b.id)));
  return { list: [...list, item], item, added: true };
}

export const removeBookmark = (list, id) => list.filter((b) => b.id !== id);

/** Özel ad verir; boş ya da varsayılanla aynı ad özel adı kaldırır. */
export function renameBookmark(list, id, title) {
  return list.map((b) => {
    if (b.id !== id) return b;
    const { title: _old, ...rest } = b;
    const next = clean(title);
    return next && next !== defaultTitle(rest) ? { ...rest, title: next } : rest;
  });
}

/**
 * Kaydı `before` kimlikli kaydın önüne taşır; before yoksa (ya da null ise) sona.
 * @param {any[]} list
 * @param {string} id
 * @param {string | null} [before]
 */
export function moveBookmark(list, id, before = null) {
  const item = list.find((b) => b.id === id);
  if (!item || id === before) return list;
  const rest = list.filter((b) => b.id !== id);
  const at = before == null ? -1 : rest.findIndex((b) => b.id === before);
  rest.splice(at < 0 ? rest.length : at, 0, item);
  return rest;
}

/** Taşınan/yeniden adlandırılan dosya ya da klasör için yol eşlemesi. */
export const remapPath = (p, from, to) => (p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p);

/** Yeniden adlandırma/taşıma sonrası yolları günceller. Hiçbiri değişmediyse aynı diziyi döndürür. */
export function remapBookmarks(list, from, to) {
  let changed = false;
  const next = list.map((b) => {
    if (b.path == null) return b;
    const path = remapPath(b.path, from, to);
    if (path === b.path) return b;
    changed = true;
    return { ...b, path };
  });
  if (!changed) return list;
  // Taşıma iki yer imini aynı hedefe getirdiyse ilki kalır.
  const keys = new Set();
  return next.filter((b) => !keys.has(bookmarkKey(b)) && keys.add(bookmarkKey(b)));
}

/** Hedefi kasada artık olmayan yer imi mi? exists(path, kind) kasaya bakar; aramalar hep geçerlidir. */
export const isMissing = (b, exists) => b.kind !== 'search' && !exists(b.path, b.kind);
