// Kasa içi yollar için küçük POSIX yol yardımcıları (Node'un `path` modülü olmadan da çalışır).
// Çekirdek (shared/core) yalnız `/` ayraçlı, kasa köküne göre yollarla çalışır.

/** `.` ve `..` parçalarını çözer; kökün üstüne çıkan yol `..` ile başlar. */
export function normalize(p) {
  const out = [];
  for (const part of String(p).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && out.length && out.at(-1) !== '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

export const join = (...parts) => normalize(parts.filter(Boolean).join('/'));

export function dirname(p) {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

export function basename(p) {
  return p.slice(p.lastIndexOf('/') + 1);
}

/** Uzantı, noktasıyla (".md"); yoksa boş. Baştaki nokta uzantı sayılmaz. */
export function extname(p) {
  const name = basename(p);
  const i = name.lastIndexOf('.');
  return i <= 0 ? '' : name.slice(i);
}
