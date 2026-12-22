// Kod çiti (``` / ~~~) ve `$$` blokları izleyicisi: satırları sırayla verince içeride olup olmadığını söyler.

/**
 * @returns {(line: string) => 'open' | 'in' | 'close' | null} satırın durumu; null: düz metin satırı
 */
export function fenceTracker() {
  let open = null;
  return (raw) => {
    const line = raw.replace(/^(?:\s*>)+\s?/, ''); // Alıntı içindeki kod blokları da sayılır.
    if (open === '$$') {
      if (!line.trimEnd().endsWith('$$')) return 'in';
      open = null;
      return 'close';
    }
    // Liste öğesinin ilk satırında başlayan çit: "- ```js"
    const m = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})(.*)$/.exec(line);
    if (open) {
      if (m && !m[2].trim() && m[1][0] === open[0] && m[1].length >= open.length && /^\s*[`~]/.test(line)) {
        open = null;
        return 'close';
      }
      return 'in';
    }
    if (m && !(m[1][0] === '`' && m[2].includes('`'))) {
      open = m[1];
      return 'open';
    }
    if (/^\s{0,3}\$\$(?!.*\$\$)/.test(line)) {
      open = '$$';
      return 'open';
    }
    return null;
  };
}
