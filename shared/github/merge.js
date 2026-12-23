// Satır tabanlı üç yönlü birleştirme: iki tarafın değişiklikleri birbirine değmiyorsa birleşir, değiyorsa null döner.

/** Küçük parçalarda en uzun ortak alt dizi (dinamik programlama) için hücre sınırı. */
const MAX_CELLS = 1_000_000;

/**
 * a'nın satırlarını b'nin aynı satırlarına eşler (artan sırada). Büyük metinlerde yalnız iki tarafta da tek
 * geçen satırlar dayanak alınır; bulunamayan eşleşme satırı "değişmiş" sayar (sonuç daha çekingen olur, yanlış olmaz).
 * @param {string[]} a @param {string[]} b
 * @returns {Int32Array} a'daki sıra → b'deki sıra (eşi yoksa -1)
 */
export function matchLines(a, b) {
  const map = new Int32Array(a.length).fill(-1);
  const work = [[0, a.length, 0, b.length]];
  while (work.length) {
    let [a0, a1, b0, b1] = work.pop();
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) map[a0++] = b0++;
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) map[--a1] = --b1;
    const [n, m] = [a1 - a0, b1 - b0];
    if (!n || !m) continue;
    if ((n + 1) * (m + 1) <= MAX_CELLS) {
      const w = m + 1;
      const t = new Int32Array((n + 1) * w);
      for (let i = n - 1; i >= 0; i--)
        for (let j = m - 1; j >= 0; j--) t[i * w + j] = a[a0 + i] === b[b0 + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
      for (let i = 0, j = 0; i < n && j < m; ) {
        if (a[a0 + i] === b[b0 + j]) map[a0 + i++] = b0 + j++;
        else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
        else j++;
      }
      continue;
    }
    // Tek geçen ortak satırlar; b sırasına göre en uzun artan alt dizi alınır, araları ayrıca eşlenir.
    const count = (list, from, to) => {
      const seen = new Map();
      for (let i = from; i < to; i++) seen.set(list[i], seen.has(list[i]) ? -1 : i);
      return seen;
    };
    const inB = count(b, b0, b1);
    const pairs = [...count(a, a0, a1)].filter(([line, i]) => i >= 0 && (inB.get(line) ?? -1) >= 0).map(([line, i]) => ({ i, j: inB.get(line), prev: null }));
    const tops = [];
    for (const p of pairs) {
      let [lo, hi] = [0, tops.length];
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (tops[mid].j < p.j) lo = mid + 1;
        else hi = mid;
      }
      p.prev = lo ? tops[lo - 1] : null;
      tops[lo] = p;
    }
    const chain = [];
    for (let p = tops.at(-1) ?? null; p; p = p.prev) chain.unshift(p);
    let [pa, pb] = [a0, b0];
    for (const { i, j } of chain) {
      map[i] = j;
      work.push([pa, i, pb, j]);
      [pa, pb] = [i + 1, j + 1];
    }
    if (chain.length) work.push([pa, a1, pb, b1]);
  }
  return map;
}

/** Satırlar, satır sonlarıyla birlikte (birleşince metnin aynısı çıkar). */
const lines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const same = (x, y) => x.length === y.length && x.every((l, i) => l === y[i]);

/**
 * @param {string} base ortak ata @param {string} mine @param {string} theirs
 * @returns {string | null} birleşik metin; değişiklikler çakışıyorsa null
 */
export function merge3(base, mine, theirs) {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const [o, a, b] = [lines(base), lines(mine), lines(theirs)];
  const [ma, mb] = [matchLines(o, a), matchLines(o, b)];
  const out = [];
  let [po, pa, pb] = [0, 0, 0];
  for (let i = 0; i <= o.length; i++) {
    const end = i === o.length;
    if (!end && (ma[i] < 0 || mb[i] < 0)) continue;
    const [x, y, z] = [o.slice(po, i), a.slice(pa, end ? a.length : ma[i]), b.slice(pb, end ? b.length : mb[i])];
    if (same(y, z) || same(x, z)) out.push(...y);
    else if (same(x, y)) out.push(...z);
    else return null;
    if (end) break;
    out.push(o[i]);
    [po, pa, pb] = [i + 1, ma[i] + 1, mb[i] + 1];
  }
  // Son satırında satır sonu olmayan bir parçanın ardına başka satır geldiyse satırlar yapışırdı.
  return out.some((l, i) => i < out.length - 1 && !l.endsWith('\n')) ? null : out.join('');
}
