// Çalışma alanları: adlandırılmış düzenler (açık sekmeler, yan bölme, görünüm, paneller). Saf işlemler.
// Bir çalışma alanı: { name, tabs: (string|null)[], active, side, mode, hideLeft, hideRight, sideTab }
import { remapPath } from './bookmarks.js';

const str = (v) => (typeof v === 'string' ? v : '');
const sameName = (a, b) => a.toLocaleLowerCase('tr') === b.toLocaleLowerCase('tr');

function normalizeOne(raw) {
  const name = str(raw?.name).trim();
  if (!name) return null;
  const tabs = (Array.isArray(raw.tabs) ? raw.tabs : []).map((p) => (typeof p === 'string' && p ? p : null));
  const active = Number.isInteger(raw.active) && raw.active >= 0 && raw.active < tabs.length ? raw.active : 0;
  return {
    name,
    tabs,
    active,
    side: str(raw.side) || null,
    mode: str(raw.mode),
    hideLeft: !!raw.hideLeft,
    hideRight: !!raw.hideRight,
    sideTab: str(raw.sideTab),
  };
}

/** Dosyadan okunan veriyi temiz bir listeye çevirir; aynı adlı kayıtlardan sonuncusu kalır. */
export function normalizeWorkspaces(data) {
  const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
  let out = [];
  for (const raw of items) {
    const w = normalizeOne(raw);
    if (w) out = putWorkspace(out, w);
  }
  return out;
}

export const findWorkspace = (list, name) => list.find((w) => sameName(w.name, name.trim())) ?? null;

/** Ekler; aynı adlı (harf duyarsız) kayıt varsa yerinde değiştirir. */
export function putWorkspace(list, raw) {
  const w = normalizeOne(raw);
  if (!w) return list;
  return list.some((x) => sameName(x.name, w.name)) ? list.map((x) => (sameName(x.name, w.name) ? w : x)) : [...list, w];
}

export const removeWorkspace = (list, name) => list.filter((w) => !sameName(w.name, name));

/** Yeniden adlandırır; yeni ad başka bir kayıtta kullanılıyorsa liste değişmez. */
export function renameWorkspace(list, name, next) {
  next = next.trim();
  const clash = findWorkspace(list, next);
  if (!next || (clash && !sameName(clash.name, name))) return list;
  return list.map((w) => (sameName(w.name, name) ? { ...w, name: next } : w));
}

/** Taşıma/yeniden adlandırma sonrası sekme ve yan bölme yollarını günceller. Değişiklik yoksa aynı dizi döner. */
export function remapWorkspaces(list, from, to) {
  let changed = false;
  const map = (p) => {
    const next = p == null ? p : remapPath(p, from, to);
    if (next !== p) changed = true;
    return next;
  };
  const next = list.map((w) => ({ ...w, tabs: w.tabs.map(map), side: map(w.side) }));
  return changed ? next : list;
}
