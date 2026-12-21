// Çalışma alanları: adlandırılmış düzenler (açık sekmeler, yan bölmeler, görünüm, paneller). Saf işlemler.
// Bir çalışma alanı: { name, tabs: (string|null)[], active, sides: string[], side, mode, hideLeft, hideRight, sideTab }
// sides: yan bölmelerdeki notlar (soldan sağa). side: ilk yan bölme; tek yan bölmeli eski sürümle uyum için
// yazılmaya devam eder ve `sides` içermeyen eski kayıtlar ondan okunur.
import { remapPath } from './bookmarks.js';

const str = (v) => (typeof v === 'string' ? v : '');
const sameName = (a, b) => a.toLocaleLowerCase('tr') === b.toLocaleLowerCase('tr');

function normalizeOne(raw) {
  const name = str(raw?.name).trim();
  if (!name) return null;
  const tabs = (Array.isArray(raw.tabs) ? raw.tabs : []).map((p) => (typeof p === 'string' && p ? p : null));
  const active = Number.isInteger(raw.active) && raw.active >= 0 && raw.active < tabs.length ? raw.active : 0;
  const sides = Array.isArray(raw.sides) ? raw.sides.filter((p) => typeof p === 'string' && p) : str(raw.side) ? [raw.side] : [];
  return {
    name,
    tabs,
    active,
    sides,
    side: sides[0] ?? null,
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
  const next = list.map((w) => {
    const sides = w.sides.map(map);
    return { ...w, tabs: w.tabs.map(map), sides, side: sides[0] ?? null };
  });
  return changed ? next : list;
}
