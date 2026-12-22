import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  boardColumns,
  coverTarget,
  dayEvents,
  dayNumber,
  dayParts,
  dayText,
  eventMonths,
  hiddenPerDay,
  monthWeeks,
  moveEvent,
  moveValue,
  newDay,
  newNoteContent,
  newNoteDir,
  placeRow,
  readDay,
  replaceTableBlock,
  resizeEvent,
  setSpecKeys,
  tableBlocks,
  timelineRange,
  timelineTicks,
  VIEW_STARTERS,
  viewColumns,
  weekSegments,
  withDay,
} from '../shared/table-layouts.js';
import { joinList, parseSpec, readProps, resolveColumn, runTable, setProperty, splitList, summarize } from '../shared/table-view.js';

const D = (text) => readDay(text).day;
const row = (name, props = {}, dir = 'İşler') => ({ path: `${dir}/${name}.md`, name, props, readonly: [], tags: [], mtime: 0, ctime: 0 });
const col = resolveColumn;

// ---------- Tanım ----------

test('parseSpec yeni görünümleri ve anahtarları okur', () => {
  const { spec, errors } = parseSpec('görünüm: pano\ngrupla: durum\ngruplar: yapılacak, "a, b", bitti\ntarih: başlangıç\nbitiş: son\nölçek: ay\nkapak: resim\nsütunlar: dosya, süre, puan\nözet: süre toplam, puan en az, Süre ortalama, dosya sayı');
  assert.deepEqual(errors, []);
  assert.equal(spec.view, 'pano');
  assert.deepEqual(spec.groups, ['yapılacak', 'a, b', 'bitti']);
  assert.deepEqual([spec.date.key, spec.end.key, spec.zoom, spec.cover.key], ['başlangıç', 'son', 'ay', 'resim']);
  assert.deepEqual(spec.summary.map((s) => [s.col.key, s.fn]), [['süre', 'sum'], ['puan', 'min'], ['süre', 'avg'], ['dosya', 'count']]);
  for (const [text, view] of [['takvim', 'takvim'], ['Timeline', 'zaman'], ['kanban', 'pano']]) assert.equal(parseSpec('görünüm: ' + text).spec.view, view);
  const bad = parseSpec('ölçek: yıl\nözet: süre zıpla, yok toplam').errors;
  assert.equal(bad.length, 3);
  assert.match(bad[1], /“süre zıpla”/);
  assert.match(bad[2], /“yok” sütunlarda yok/);
});

test('splitList / joinList virgüllü adları korur', () => {
  const items = ['a', 'b, c', 'd "x"', 'e # f'];
  assert.deepEqual(splitList(joinList(items)), items);
  assert.deepEqual(parseSpec('gruplar: ' + joinList(items)).spec.groups, items);
  assert.deepEqual(splitList(' a ,, b '), ['a', 'b']);
});

test('summarize boşları saymaz, tarih ve sayıyı ayırır', () => {
  const rows = [row('A', { süre: 2, bitiş: '2026-03-05' }), row('B', { süre: '3,5', bitiş: '2026-01-31' }), row('C', { süre: 'belirsiz' }), row('D')];
  const s = (key, fn) => summarize(rows, col(key), fn);
  assert.deepEqual([s('süre', 'count'), s('süre', 'sum'), s('süre', 'avg'), s('süre', 'min'), s('süre', 'max')], [3, 5.5, 2.75, 2, 3.5]);
  assert.deepEqual([s('bitiş', 'min'), s('bitiş', 'max'), s('bitiş', 'sum')], ['2026-01-31', '2026-03-05', null]);
  assert.deepEqual([s('dosya', 'count'), s('yok', 'sum'), s('yok', 'count')], [4, null, 0]);
});

test('gruplar: sırası bütün gruplu görünümlerde uygulanır', () => {
  const rows = [row('A', { durum: 'bitti' }), row('B', { durum: 'açık' }), row('C'), row('D', { durum: 'Yeni' })];
  const { spec } = parseSpec('grupla: durum\ngruplar: yeni, bitti, hiç');
  assert.deepEqual(runTable(spec, rows).groups.map((g) => g.label), ['Yeni', 'bitti', 'açık', '']);
});

// ---------- Tarihler ----------

test('readDay biçimleri tanır, geçersizleri reddeder', () => {
  const n = dayNumber(2026, 1, 31);
  for (const t of ['2026-01-31', '2026-01-31T14:30', '2026-01-31 14:30:00', '2026-01-31T23:30:00Z', '31.01.2026', '31.1.2026 9:05', '[[2026-01-31]]', '[[Günlük/2026-01-31]]']) assert.equal(readDay(t)?.day, n, t);
  assert.equal(readDay('2026-01-31T14:30').time, '14:30');
  assert.equal(readDay('31.1.2026 9:05').time, '09:05');
  assert.equal(readDay('31.1.2026').time, '');
  for (const t of ['2026-02-31', '31.02.2026', 'yarın', '', null, 5, true, '[[Not]]', '2026-13-01']) assert.equal(readDay(t), null, String(t));
  assert.equal(readDay(new Date(2026, 0, 31, 8, 5).getTime()).day, n);
  assert.equal(dayParts(n).wd, 5);
  assert.equal(dayText(n), '31.01.2026');
});

test('withDay yalnız günü değiştirir', () => {
  const n = dayNumber(2026, 3, 1);
  const cases = { '2026-01-31': '2026-03-01', '2026-01-31T14:30:00+03:00': '2026-03-01T14:30:00+03:00', '2026-01-31 14:30': '2026-03-01 14:30', '31.01.2026 14:30': '01.03.2026 14:30', '31.1.2026': '1.3.2026', '[[Günlük/2026-01-31]]': '[[Günlük/2026-03-01]]', 'metin': '2026-03-01' };
  for (const [from, to] of Object.entries(cases)) assert.equal(withDay(from, n), to);
});

test('newDay sütunda yaygın olan biçimi kullanır', () => {
  const n = dayNumber(2026, 3, 1);
  const rows = (...v) => v.map((t, i) => row('N' + i, { t }));
  assert.equal(newDay([], col('t'), n), '2026-03-01');
  assert.equal(newDay(rows('01.02.2026', '5.2.2026', '2026-01-01'), col('t'), n), '01.03.2026');
  assert.equal(newDay(rows('[[Günlük/2026-01-31]]'), col('t'), n), '[[Günlük/2026-03-01]]');
  assert.equal(newDay(rows('2026-01-31T10:00'), col('t'), n), '2026-03-01');
});

test('dayEvents: aralık, yalnız bitiş, liste, ters aralık, tarihsiz', () => {
  const rows = [row('A', { b: '2026-03-01', s: '2026-03-04' }), row('B', { s: '2026-03-02' }), row('C', { b: ['2026-03-01', 'x', '2026-03-09'] }), row('D', { b: '2026-03-05', s: '2026-03-01' }), row('E', { b: 'yakında' }), row('F'), row('G', { b: [] })];
  const { events, undated } = dayEvents(rows, col('b'), col('s'));
  assert.deepEqual(events.map((e) => [e.row.name, e.index, e.end - e.start, e.hasStart, e.hasEnd, e.swapped]), [
    ['A', null, 3, true, true, false], ['B', null, 0, false, true, false], ['C', 0, 0, true, false, false], ['C', 2, 0, true, false, false], ['D', null, 0, true, true, true],
  ]);
  assert.deepEqual(undated.map((r) => r.name), ['E', 'F', 'G']);
});

test('moveEvent / resizeEvent / placeRow yalnız gereken değerleri yazar', () => {
  const [b, s] = [col('b'), col('s')];
  const rows = [row('A', { b: '2026-03-01T09:00', s: '05.03.2026' }), row('B', { b: '2026-03-02' }), row('C', { b: ['2026-03-01', 'not', '2026-03-09'] }), row('D', { s: '2026-03-02' })];
  const { events } = dayEvents(rows, b, s);
  const flat = (list) => list.map((c) => [c.col.key, c.value]);
  assert.deepEqual(flat(moveEvent(events[0], b, s, 30)), [['b', '2026-03-31T09:00'], ['s', '04.04.2026']]);
  assert.deepEqual(flat(moveEvent(events[0], b, s, 0)), []);
  assert.deepEqual(flat(moveEvent(events[3], b, s, 1)), [['b', ['2026-03-01', 'not', '2026-03-10']]]);
  assert.deepEqual(flat(moveEvent(events[4], b, s, -1)), [['s', '2026-03-01']]);
  assert.deepEqual(flat(resizeEvent(events[0], rows, b, s, 'end', D('2026-03-10'))), [['s', '10.03.2026']]);
  assert.deepEqual(flat(resizeEvent(events[0], rows, b, s, 'end', D('2026-01-01'))), [['s', '01.03.2026']], 'bitiş başlangıcı geçemez');
  // Bitişi olmayan kaydın sol ucu çekilince eski gün bitiş olur.
  assert.deepEqual(flat(resizeEvent(events[1], [], b, s, 'start', D('2026-02-27'))), [['b', '2026-02-27'], ['s', '2026-03-02']]);
  assert.deepEqual(resizeEvent(events[1], [], b, null, 'end', D('2026-03-09')), []);
  assert.deepEqual(resizeEvent(events[2], [], b, s, 'end', D('2026-03-09')), []);
  assert.deepEqual(flat(placeRow(row('X', { b: ['bir'] }), [], b, D('2026-03-09'))), [['b', ['bir', '2026-03-09']]]);
});

test('ay ızgarası ve hafta yerleşimi', () => {
  assert.equal(monthWeeks(2026, 2).length, 5); // 1 Şubat 2026 pazar
  assert.equal(monthWeeks(2027, 2).length, 4); // 1 Şubat 2027 pazartesi, 28 gün
  assert.equal(dayText(monthWeeks(2026, 3)[0]), '23.02.2026');
  assert.equal(dayText(monthWeeks(2026, 12).at(-1)), '28.12.2026');
  const w = dayNumber(2026, 3, 2);
  const ev = (name, a, b) => ({ row: { name }, start: w + a, end: w + b, time: '' });
  const segs = weekSegments([ev('kısa', 1, 1), ev('uzun', -3, 2), ev('sonra', 3, 9), ev('aynı', 1, 1), ev('dışarı', 8, 9)], w);
  assert.deepEqual(segs.map((s) => [s.ev.row.name, s.lane, s.from, s.to, s.before, s.after]), [
    ['uzun', 0, 0, 2, true, false], ['aynı', 1, 1, 1, false, false], ['kısa', 2, 1, 1, false, false], ['sonra', 0, 3, 6, false, true],
  ]);
  assert.deepEqual(hiddenPerDay(segs, 1), [0, 2, 0, 0, 0, 0, 0]);
});

test('eventMonths en yakın ayları sıralı verir, uçuk aralıkta patlamaz', () => {
  const e = (a, b) => ({ start: D(a), end: D(b) });
  assert.deepEqual(eventMonths([e('2025-12-30', '2026-01-02'), e('2026-05-01', '2026-05-01'), e('2020-01-01', '2020-01-01')], D('2026-02-01'), 3), [{ y: 2025, m: 12 }, { y: 2026, m: 1 }, { y: 2026, m: 5 }]);
  assert.ok(eventMonths([e('1970-01-01', '9000-01-01')], D('2026-02-01'), 500).length < 30);
});

test('zaman aralığı ve çizgileri', () => {
  const e = (a, b) => ({ start: D(a), end: D(b) });
  const r = timelineRange([e('2026-03-01', '2026-03-05')], { center: 0 });
  assert.deepEqual([dayText(r.from), r.to - r.from + 1, r.clipped], ['22.02.2026', 30, false]);
  const wide = timelineRange([e('1970-01-01', '2026-03-05')], { center: D('2026-01-01'), max: 400 });
  assert.deepEqual([wide.to - wide.from + 1, wide.clipped], [400, true]);
  assert.ok(Number.isFinite(timelineRange([], { center: 100 }).from));
  for (const zoom of ['gün', 'hafta', 'ay', 'yıl']) {
    const { top, bottom } = timelineTicks(D('2025-12-20'), D('2026-02-10'), zoom);
    for (const row of zoom === 'yıl' ? [bottom] : [top, bottom]) {
      assert.equal(row[0].from, D('2025-12-20'), zoom);
      assert.equal(row.at(-1).to, D('2026-02-10'), zoom);
      row.slice(1).forEach((t, i) => assert.equal(t.from, row[i].to + 1, zoom));
    }
  }
  assert.deepEqual(timelineTicks(D('2025-12-20'), D('2026-02-10'), 'hafta').top.map((t) => t.label), ['Aralık 2025', 'Ocak 2026', 'Şubat 2026']);
});

// ---------- Pano ----------

test('boardColumns: sıra, boş sütun, onay kutusu, değersizler sonda', () => {
  const rows = [row('A', { durum: 'Bitti' }), row('B', { durum: 'açık' }), row('C')];
  const cols = (r, src, type = 'text') => {
    const { spec } = parseSpec(src);
    return boardColumns(runTable(spec, r).groups, spec.groups, type).map((c) => [c.label, c.key, c.rows.map((x) => x.name).join()]);
  };
  assert.deepEqual(cols(rows, 'grupla: durum\ngruplar: yapılacak, bitti'), [['yapılacak', 'yapılacak', ''], ['Bitti', 'Bitti', 'A'], ['açık', 'açık', 'B'], ['Değer yok', null, 'C']]);
  assert.deepEqual(cols(rows, 'grupla: durum\ngruplar: Değer yok, bitti').map((c) => c[0]), ['Değer yok', 'Bitti', 'açık']);
  assert.deepEqual(cols([row('A', { b: true })], 'grupla: b', 'checkbox'), [['hayır', false, ''], ['evet', true, 'A']]);
  assert.deepEqual(cols([row('A', { n: 2 }), row('B', { n: '2' })], 'grupla: n\ngruplar: 1, 2', 'number'), [['1', 1, ''], ['2', 2, 'A,B']]);
});

test('moveValue: tek değer, liste, değersize taşıma', () => {
  assert.equal(moveValue('a', 'a', 'b', 'text'), 'b');
  assert.equal(moveValue('a', 'a', null, 'text'), null);
  assert.equal(moveValue(null, null, 'b', 'text'), 'b');
  assert.deepEqual(moveValue(null, null, 'b', 'list'), ['b']);
  assert.deepEqual(moveValue(['x', 'a', 'y'], 'a', 'b', 'list'), ['x', 'b', 'y']);
  assert.deepEqual(moveValue(['a', 'B'], 'a', 'b', 'list'), ['B'], 'yinelenmez');
  assert.deepEqual(moveValue(['a', 'b'], 'a', null, 'list'), ['b']);
  assert.deepEqual(moveValue([], null, 'b', 'list'), ['b']);
  assert.equal(moveValue(false, false, true, 'checkbox'), true);
});

test('taşıma frontmatter’ın geri kalanını bayt bayt korur', () => {
  const src = '---\r\n# not\r\ntitle:   "Bir: iki"\r\ndurum: "yapılacak"   # sıra\r\niç:\r\n  a: 1\r\nkişiler: [Ali, "Veli, x"] # y\r\nbas: 2026-01-31T10:00\r\n---\r\n\r\nGövde  \r\n';
  let out = setProperty(src, 'durum', moveValue('yapılacak', 'yapılacak', 'bitti', 'text'));
  assert.equal(out, src.replace('"yapılacak"', '"bitti"'));
  const r = { ...row('A'), props: readProps(src).props };
  const { events } = dayEvents([r], col('bas'), null);
  for (const c of moveEvent(events[0], col('bas'), null, 1)) out = setProperty(out, c.col.key, c.value);
  assert.equal(out, src.replace('"yapılacak"', '"bitti"').replace('2026-01-31T10:00', '2026-02-01T10:00'));
});

test('viewColumns yazılmayan özellikleri tahmin eder', () => {
  const rows = [row('A', { durum: 'a', tarih: '2026-01-01', bitiş: '2026-01-02', puan: 1 }), row('B', { durum: 'b', tarih: '2026-01-05', puan: 1 })];
  const get = (src, view, r = rows) => {
    const c = viewColumns(parseSpec(src).spec, view, r);
    return [c.group?.key, c.date?.key, c.end?.key];
  };
  assert.deepEqual(get('', 'pano'), ['durum', undefined, undefined]);
  assert.deepEqual(get('', 'takvim'), [undefined, 'tarih', 'bitiş']);
  assert.deepEqual(get('tarih: bitiş', 'zaman'), [undefined, 'bitiş', undefined]);
  assert.deepEqual(get('bitiş: tarih', 'takvim'), [undefined, 'bitiş', 'tarih']);
  assert.deepEqual(get('', 'pano', [row('A', { puan: 1 })]), [undefined, undefined, undefined]);
  assert.deepEqual(get('', 'tablo'), [undefined, undefined, undefined]);
});

// ---------- Kapak, yeni not ----------

test('coverTarget yazımları', () => {
  for (const [v, want] of [['[[a.png]]', 'a.png'], ['![[img/a b.png|300]]', 'img/a b.png'], ['![x](img/a%20b.png)', 'img/a b.png'], ['img/a.png', 'img/a.png'], [['', '[[a.png]]'], 'a.png'], ['https://x.y/a.png', 'https://x.y/a.png'], ['javascript:alert(1)', null], ['file:///etc/x.png', null], [3, null], [null, null]]) {
    assert.equal(coverTarget(v), want, String(v));
  }
});

test('newNoteContent sorgu ve filtreden özellikleri çıkarır', () => {
  const { spec } = parseSpec('kaynak: tag:proje/x path:İşler\nfiltre: tür = "görev" ve durum = açık ve öncelik >= 2');
  assert.equal(newNoteContent(spec, [{ col: col('Durum'), value: 'bitti' }]), '---\ntags:\n  - proje/x\ntür: görev\nDurum: bitti\n---\n');
  assert.equal(newNoteContent(parseSpec('kaynak: tag:a OR tag:b\nfiltre: a = 1 veya b = 2').spec, []), '');
  assert.equal(newNoteDir([row('A'), row('B'), row('C', {}, 'Öteki')], 'Pano.md'), 'İşler');
  assert.equal(newNoteDir([], 'Notlar/Pano.md'), 'Notlar');
});

// ---------- Blok kaynağı ----------

test('setSpecKeys yalnız ilgili satırı değiştirir', () => {
  const src = 'kaynak: tag:x # etiket\n  Görünüm :  tablo   # böyle\nsütunlar: dosya\n';
  assert.equal(setSpecKeys(src, { görünüm: 'pano' }), 'kaynak: tag:x # etiket\n  Görünüm : pano   # böyle\nsütunlar: dosya\n');
  assert.equal(setSpecKeys(src, { grupla: 'durum', gruplar: 'a, "b # c"' }), src.replace(/\n$/, '\ngrupla: durum\ngruplar: a, "b # c"\n'));
  assert.equal(setSpecKeys('view: table', { görünüm: 'kart' }), 'view: kart');
  assert.equal(setSpecKeys('gruplar: "a # b", c # d', { gruplar: 'c' }), 'gruplar: c # d');
  assert.equal(setSpecKeys('', { görünüm: 'kart' }), 'görünüm: kart\n');
});

test('tableBlocks / replaceTableBlock doğru bloğu bulur', () => {
  const text = '# A\n\n```tablo\nx: 1\n```\n\n````md\n```tablo\nx: 1\n```\n````\n\n> [!note]\n> ```tablo\n> x: 1\n> limit: 3\n> ```\n\n~~~ tablo\nx: 1\n~~~\n\n```tablo\nkapanmamış';
  const blocks = tableBlocks(text);
  assert.deepEqual(blocks.map((b) => b.source), ['x: 1', 'x: 1\nlimit: 3', 'x: 1']);
  assert.equal(replaceTableBlock(text, { source: 'x: 1', nth: 1 }, 'y: 2\nz: 3'), text.replace('~~~ tablo\nx: 1', '~~~ tablo\ny: 2\nz: 3'));
  assert.equal(replaceTableBlock(text, { source: 'x: 1\nlimit: 3', nth: 0 }, 'x: 1\nlimit: 4'), text.replace('limit: 3', 'limit: 4'));
  assert.equal(replaceTableBlock(text, { pos: 6 }, 'q: 1'), text.replace('x: 1', 'q: 1'));
  assert.equal(replaceTableBlock(text, { source: 'x: 1', nth: 2 }, 'q'), null);
  assert.equal(replaceTableBlock('```tablo\r\na: 1\r\n```\r\n', { pos: 0 }, 'a: 2\nb: 3'), '```tablo\r\na: 2\r\nb: 3\r\n```\r\n');
  assert.equal(replaceTableBlock('```tablo\n```', { pos: 0 }, 'a: 2'), '```tablo\na: 2\n```');
  assert.equal(replaceTableBlock('```tablo\n\n```', { pos: 0 }, 'a: 2'), '```tablo\na: 2\n```');
});

test('başlangıç blokları hatasız ayrışır', () => {
  for (const s of VIEW_STARTERS) {
    const { spec, errors } = parseSpec(tableBlocks(s.text)[0].source);
    assert.deepEqual(errors, []);
    assert.equal(spec.view, s.view);
  }
});
