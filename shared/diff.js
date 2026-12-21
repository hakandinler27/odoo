// İki metnin farkı: satır hizalama ve satır içi kelime farkı (ana süreçten bağımsız, saf işlevler).

/**
 * Myers O(ND) en kısa düzenleme betiği. İşlemler sıralı döner.
 * @template T
 * @param {T[]} a @param {T[]} b
 * @returns {{op: 'eq' | 'del' | 'add', a: number, b: number}[]} a/b: ilgili dizideki indeks (yoksa -1)
 */
export function diffSeq(a, b) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) (endA--, endB--);
  const n = endA - start;
  const m = endB - start;
  const out = [];
  for (let i = 0; i < start; i++) out.push({ op: 'eq', a: i, b: i });

  if (n && m) {
    const max = n + m;
    const off = max;
    let v = new Int32Array(2 * max + 2);
    const trace = [];
    let found = -1;
    for (let d = 0; d <= max && found < 0; d++) {
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && a[start + x] === b[start + y]) (x++, y++);
        v[off + k] = x;
        if (x >= n && y >= m) {
          found = d;
          break;
        }
      }
    }
    // Geriye doğru izleyerek işlemleri çıkar.
    const mid = [];
    let x = n;
    let y = m;
    for (let d = found; d > 0; d--) {
      const pv = trace[d];
      const k = x - y;
      const pk = k === -d || (k !== d && pv[off + k - 1] < pv[off + k + 1]) ? k + 1 : k - 1;
      const px = pv[off + pk];
      const py = px - pk;
      while (x > px && y > py) (x--, y--, mid.push({ op: 'eq', a: start + x, b: start + y }));
      if (x === px) (y--, mid.push({ op: 'add', a: -1, b: start + y }));
      else (x--, mid.push({ op: 'del', a: start + x, b: -1 }));
    }
    while (x > 0 && y > 0) (x--, y--, mid.push({ op: 'eq', a: start + x, b: start + y }));
    out.push(...mid.reverse());
  } else {
    for (let i = 0; i < n; i++) out.push({ op: 'del', a: start + i, b: -1 });
    for (let j = 0; j < m; j++) out.push({ op: 'add', a: -1, b: start + j });
  }
  for (let i = 0; endA + i < a.length; i++) out.push({ op: 'eq', a: endA + i, b: endB + i });
  return out;
}

const tokens = (line) => line.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];

/**
 * Değişen bir satır çiftinde hangi aralıkların farklı olduğu.
 * @returns {{a: [number, number][], b: [number, number][]}} [başlangıç, bitiş) aralıkları
 */
export function diffWords(a, b) {
  const ta = tokens(a);
  const tb = tokens(b);
  const marks = { a: [], b: [] };
  const push = (list, from, to) => {
    const last = list[list.length - 1];
    if (last && last[1] === from) last[1] = to;
    else list.push([from, to]);
  };
  let pa = 0;
  let pb = 0;
  for (const step of diffSeq(ta, tb)) {
    if (step.op === 'eq') (pa += ta[step.a].length, pb += tb[step.b].length);
    else if (step.op === 'del') (push(marks.a, pa, pa + ta[step.a].length), (pa += ta[step.a].length));
    else (push(marks.b, pb, pb + tb[step.b].length), (pb += tb[step.b].length));
  }
  return marks;
}

/** İki satır birbirinin değişmiş hali sayılacak kadar benziyor mu? */
function similar(a, b) {
  if (!a.trim() || !b.trim()) return false;
  const ta = tokens(a).filter((t) => t.trim());
  const tb = tokens(b).filter((t) => t.trim());
  if (!ta.length || !tb.length) return false;
  const same = diffSeq(ta, tb).filter((s) => s.op === 'eq').length;
  return same * 2 >= Math.max(ta.length, tb.length);
}

/**
 * Yan yana gösterim için hizalanmış satırlar.
 * type: eq (aynı), del (yalnız solda), add (yalnız sağda), change (iki yanda farklı).
 * @returns {{rows: {type: 'eq'|'del'|'add'|'change', left: string|null, right: string|null, ln: number|null, rn: number|null, marks?: {a: [number,number][], b: [number,number][]}}[], added: number, removed: number, changed: number, identical: boolean}}
 */
export function diffTexts(left, right) {
  const a = left.replace(/\r\n?/g, '\n').split('\n');
  const b = right.replace(/\r\n?/g, '\n').split('\n');
  const steps = diffSeq(a, b);
  const rows = [];
  let added = 0;
  let removed = 0;
  let changed = 0;
  for (let i = 0; i < steps.length; ) {
    if (steps[i].op === 'eq') {
      rows.push({ type: 'eq', left: a[steps[i].a], right: b[steps[i].b], ln: steps[i].a + 1, rn: steps[i].b + 1 });
      i++;
      continue;
    }
    const dels = [];
    const adds = [];
    for (; i < steps.length && steps[i].op !== 'eq'; i++) (steps[i].op === 'del' ? dels : adds).push(steps[i]);
    // Silinen ve eklenen satırları sırayla eşle; benzeyenler "değişti" olur.
    let d = 0;
    let p = 0;
    while (d < dels.length || p < adds.length) {
      const x = dels[d];
      const y = adds[p];
      if (x && y && similar(a[x.a], b[y.b])) {
        rows.push({ type: 'change', left: a[x.a], right: b[y.b], ln: x.a + 1, rn: y.b + 1, marks: diffWords(a[x.a], b[y.b]) });
        changed++;
        d++;
        p++;
      } else if (x && (!y || dels.length - d >= adds.length - p)) {
        rows.push({ type: 'del', left: a[x.a], right: null, ln: x.a + 1, rn: null });
        removed++;
        d++;
      } else {
        rows.push({ type: 'add', left: null, right: b[y.b], ln: null, rn: y.b + 1 });
        added++;
        p++;
      }
    }
  }
  return { rows, added, removed, changed, identical: !added && !removed && !changed };
}
