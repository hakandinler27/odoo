/** RFC 4180 CSV: tırnaklı alanlar, içinde satır sonu ve "" kaçışı. Boş satırlar atlanır. @returns {string[][]} */
export function parseCsv(text) {
  const s = text.replace(/^\ufeff/, '');
  const rows = [];
  let row = [];
  let i = 0;
  const endRow = () => {
    if (row.length > 1 || row[0]) rows.push(row);
    row = [];
  };
  while (i < s.length) {
    let cell = '';
    if (s[i] === '"') {
      i++;
      for (;;) {
        const q = s.indexOf('"', i);
        if (q < 0) {
          cell += s.slice(i);
          i = s.length;
          break;
        }
        cell += s.slice(i, q);
        i = q + 1;
        if (s[i] !== '"') break;
        cell += '"';
        i++;
      }
    }
    const from = i;
    while (i < s.length && s[i] !== ',' && s[i] !== '\n' && s[i] !== '\r') i++;
    row.push(cell + s.slice(from, i));
    if (s[i] === ',') {
      i++;
      if (i >= s.length) row.push('');
      continue;
    }
    if (s[i] === '\r') i++;
    if (s[i] === '\n') i++;
    endRow();
  }
  if (row.length) endRow();
  return rows;
}
