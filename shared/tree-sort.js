// Dosya ağacı sıralaması: klasörler her zaman önce, dosyalar seçilen ölçüte göre. Saf işlev.
import { L } from './i18n.js';

/** [kimlik, menüde görünen ad] */
export const TREE_SORTS = [
  ['name-asc', L('Ad (A→Z)')],
  ['name-desc', L('Ad (Z→A)')],
  ['mtime-desc', L('Değiştirilme (yeni→eski)')],
  ['mtime-asc', L('Değiştirilme (eski→yeni)')],
  ['ctime-desc', L('Oluşturulma (yeni→eski)')],
  ['ctime-asc', L('Oluşturulma (eski→yeni)')],
];
export const DEFAULT_TREE_SORT = 'name-asc';
export const isTreeSort = (v) => TREE_SORTS.some(([id]) => id === v);

// Türkçe harf sırası (ç, ğ, ı, İ, ö, ş, ü) ve sayısal karşılaştırma: "Not 2" < "Not 10".
const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
const byName = (a, b) => collator.compare(a.name, b.name) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/**
 * Ağacı (iç içe) sıralanmış yeni bir kopya olarak döndürür; girdi değişmez.
 * Klasörler tarihe göre sıralanmaz: ada göre dizilir (yalnız "Z→A" seçiminde ters).
 * Zamanı bilinmeyen dosyalar sona, eşit zamanlar ada göre dizilir.
 */
export function sortTree(nodes, sort = DEFAULT_TREE_SORT) {
  const [field, dir] = (isTreeSort(sort) ? sort : DEFAULT_TREE_SORT).split('-');
  const sign = dir === 'desc' ? -1 : 1;
  const time = (n) => (Number.isFinite(n[field]) && n[field] > 0 ? n[field] : null);
  const files = (a, b) => {
    if (field === 'name') return sign * byName(a, b);
    const [ta, tb] = [time(a), time(b)];
    if (ta == null || tb == null) return ta == null ? (tb == null ? byName(a, b) : 1) : -1;
    return sign * (ta - tb) || byName(a, b);
  };
  const dirs = (a, b) => (field === 'name' ? sign : 1) * byName(a, b);
  const walk = (list) =>
    list
      .map((n) => (n.type === 'dir' ? { ...n, children: walk(n.children ?? []) } : n))
      .sort((a, b) => (a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : a.type === 'dir' ? dirs(a, b) : files(a, b)));
  return walk(nodes);
}
