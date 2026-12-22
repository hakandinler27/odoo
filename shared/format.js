// Seçili metne satır içi biçim (kalın, italik, vurgu, kod…) uygulama / kaldırma; yan etkisiz.

/** Satır başındaki blok işaretleri biçimin dışında kalır. */
const LEAD_RE = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:#{1,6}[ \t]+|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

/** `*` işaretinde kalın ile italik ayrılır: `**x**` italik değildir. @param {number} run @param {string} mark */
const has = (run, mark) => (mark === '**' ? run >= 2 : mark === '*' ? run === 1 || run >= 3 : run >= mark.length);

/** @param {string} text @param {number} pos @param {string} ch @param {1 | -1} dir */
function runAt(text, pos, ch, dir) {
  let n = 0;
  for (let i = dir > 0 ? pos : pos - 1; text[i] === ch; i += dir) n++;
  return n;
}

/**
 * Seçimin satır satır parçaları: blok işaretleri ve kenardaki boşluklar atılır.
 * @param {string} text @param {number} from @param {number} to
 */
function parts(text, from, to) {
  /** @type {{ from: number, to: number }[]} */
  const out = [];
  let start = text.lastIndexOf('\n', from - 1) + 1;
  while (start <= to) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = text.length;
    let a = Math.max(from, start + (LEAD_RE.exec(text.slice(start, end))?.[0].length ?? 0));
    let z = Math.min(to, end);
    while (a < z && /\s/.test(text[a])) a++;
    while (z > a && /\s/.test(text[z - 1])) z--;
    if (a < z) out.push({ from: a, to: z });
    start = end + 1;
  }
  return out;
}

/**
 * Parça bu işaretle sarılı mı? Her uçta işaret seçimin dışında ya da içinde olabilir (çok satırlı seçimde uçlar
 * farklıdır). Döner: her uçta işaretin seçimin içinde kalan uzunluğu; sarılı değilse null.
 * @param {string} text @param {{from: number, to: number}} p @param {string} mark
 */
function wrapped(text, p, mark) {
  const ch = mark[0];
  const n = mark.length;
  const side = (/** @type {number} */ pos, /** @type {1 | -1} */ inward) =>
    has(runAt(text, pos, ch, /** @type {1 | -1} */ (-inward)), mark) ? 0 : has(runAt(text, pos, ch, inward), mark) ? n : -1;
  const left = side(p.from, 1);
  const right = side(p.to, -1);
  return left >= 0 && right >= 0 && p.to - p.from > left + right ? { left, right } : null;
}

/** Seçimin tamamı bu biçimde mi? @param {string} text @param {number} from @param {number} to @param {string} mark */
export function isMarked(text, from, to, mark) {
  const list = parts(text, from, to);
  return list.length > 0 && list.every((p) => wrapped(text, p, mark));
}

/**
 * Seçimi işaretle sarar; tamamı zaten sarılıysa işareti kaldırır. Birden çok satırda her satır ayrı sarılır.
 * @param {string} text @param {number} from @param {number} to @param {string} mark
 * @returns {{ changes: { from: number, to: number, insert: string }[], from: number, to: number }} from/to: yeni seçim
 */
export function toggleMark(text, from, to, mark) {
  const n = mark.length;
  const list = parts(text, from, to);
  /** @type {{ from: number, to: number, insert: string }[]} */
  const changes = [];
  if (!list.length) return { changes, from, to };
  const off = isMarked(text, from, to, mark);
  for (const p of list) {
    const state = wrapped(text, p, mark);
    if (off && state) {
      changes.push({ from: p.from - n + state.left, to: p.from + state.left, insert: '' }, { from: p.to - state.right, to: p.to + n - state.right, insert: '' });
    } else if (!state) changes.push({ from: p.from, to: p.from, insert: mark }, { from: p.to, to: p.to, insert: mark });
  }
  // Yeni seçim biçimli metnin kendisidir (işaretler dışarıda kalır).
  const shift = (/** @type {number} */ pos, /** @type {boolean} */ end) =>
    changes.reduce((v, c) => (c.to < pos || (c.to === pos && !(end && c.insert && c.from === pos)) ? v + c.insert.length - (c.to - c.from) : c.from < pos ? v - (pos - c.from) : v), pos);
  return { changes, from: shift(list[0].from, false), to: shift(list[list.length - 1].to, true) };
}
