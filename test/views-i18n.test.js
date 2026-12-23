// Tablo görünümü ve görev bloklarının İngilizce yazımı, İngilizce arayüz ve blokların dili.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { L, setLang } from '../shared/i18n.js';
import { boardColumns, dayTitle, newNoteContent, setSpecKeys, tableBlocks, viewColumns, VIEW_STARTERS } from '../shared/table-layouts.js';
import { formatDate, isTableLang, keyName, orderGroups, parseFilter, parseSpec, evalFilter, runTable, SPEC_KEYS, specLang, specWords, STARTER, tableStarter } from '../shared/table-view.js';
import { isTaskLang, isTasksQuery, longDate, parseRecurrence, parseTaskSpec, relativeDate, runTaskSpec, TASK_KEYS, TASK_STARTER, taskChip, taskFields, taskStarter } from '../shared/tasks.js';

afterEach(() => setLang('tr'));
const row = (name, props = {}, extra = {}) => ({ path: `Work/${name}.md`, name, props, readonly: [], tags: [], mtime: 0, ctime: 0, ...extra });

test('blok dilleri', () => {
  for (const l of ['tablo', 'table-view']) assert.ok(isTableLang(l));
  assert.ok(!isTableLang('table'));
  for (const l of ['görevler', 'gorevler', 'tasks']) assert.ok(isTaskLang(l));
  const text = '```tablo\na: 1\n```\n> ```Table-View x\n> view: board\n> ```\n```table\nx\n```\n```tables-view\n```';
  assert.deepEqual(tableBlocks(text).map((b) => b.source), ['a: 1', 'view: board']);
});

test('İngilizce tablo tanımı Türkçesiyle aynı sonucu verir; arayüz dilinden etkilenmez', () => {
  const en = 'source: tag:x\ncolumns: file, folder, status, hours, created, modified, links, backlinks\nsort: due ascending, hours descending\ngroup: status\ngroups: to do, done\nfilter: status != "done" and (hours >= 2 or due < today)\nview: board\ndate: start\nend: due\nzoom: month\ncover: image\nsummary: hours average, hours maximum, file count, hours sum\nlimit: 5';
  const tr = 'kaynak: tag:x\nsütunlar: file, folder, status, hours, created, modified, links, backlinks\nsırala: due artan, hours azalan\ngrupla: status\ngruplar: to do, done\nfiltre: status != "done" ve (hours >= 2 veya due < bugün)\ngörünüm: pano\ntarih: start\nbitiş: due\nölçek: ay\nkapak: image\nözet: hours ortalama, hours en çok, file sayı, hours toplam\nlimit: 5';
  const strip = ({ spec, errors }) => ({ spec: { ...spec, filterText: '' }, errors });
  const want = strip(parseSpec(tr));
  assert.deepEqual(want.errors, []);
  assert.deepEqual(strip(parseSpec(en)), want);
  setLang('en');
  assert.deepEqual(strip(parseSpec(en)), want);
  assert.deepEqual(strip(parseSpec(tr)), want);
  for (const [word, view] of [['table', 'tablo'], ['list', 'liste'], ['card', 'kart'], ['cards', 'kart'], ['board', 'pano'], ['calendar', 'takvim'], ['timeline', 'zaman']]) assert.equal(parseSpec('view: ' + word).spec.view, view);
});

test('`tags`: İngilizce blokta etiket sütunu, başka yerde özellik', () => {
  const id = (s) => parseSpec(s).spec.columns[0].id;
  assert.equal(id('columns: tags'), 'tags');
  assert.equal(id('sütunlar: tags'), 'prop');
  assert.equal(id('sütunlar: etiketler'), 'tags');
  const { spec } = parseSpec('columns: file\nfilter: tags contains work');
  assert.ok(evalFilter(spec.filter, row('A', {}, { tags: ['work'] })));
});

test('İngilizce filtre işleçleri yalnız işleç yerinde işleçtir', () => {
  const r = row('A', { starts: '2026-01-01', ends: 'x', name: 'Annual plan', missing: 3, list: ['a', 'b'] });
  const yes = (f) => evalFilter(parseFilter(f), r);
  assert.ok(yes('starts < today and ends = x and missing >= 3'));
  assert.ok(yes('name starts "Annual" and name starts with annual and name ends with "plan"'));
  assert.ok(yes('nothing missing and name exists and list lacks c'));
  assert.ok(!yes('list lacks a') && !yes('starts missing'));
  assert.ok(yes('name != starts and not archived'));
  assert.ok(!yes('name starts with')); // Ardında değer yoksa "with" aranan metindir.
});

test('bloğa yazılan sözcükler bloğun dilinde', () => {
  assert.equal(specLang('view: table\nlimit: 3', 'tr'), 'en');
  assert.equal(specLang('görünüm: table', 'en'), 'tr');
  assert.equal(specLang('limit: 3', 'en'), 'en');
  const put = (source, values) => setSpecKeys(source, specWords(source, values));
  assert.equal(put('view: table', { view: 'kart', group: 'status' }), 'view: cards\ngroup: status');
  assert.equal(put('view: timeline\nzoom: day', { zoom: 'ay' }), 'view: timeline\nzoom: month');
  setLang('en');
  assert.equal(put('görünüm: tablo\nkaynak: x', { view: 'pano', group: 'durum' }), 'görünüm: pano\nkaynak: x\ngrupla: durum');
  assert.equal(put('', { view: 'takvim' }), 'view: calendar\n');
});

test('pano sütunları hangi dilde yazılırsa yazılsın bulunur', () => {
  const rows = [row('A', { ok: true }), row('B', { ok: false }), row('C')];
  const cols = (names) => {
    const { spec } = parseSpec('group: ok');
    return boardColumns(runTable(spec, rows).groups, names, 'checkbox').map((c) => [c.key, c.label, c.rows.length]);
  };
  assert.deepEqual(cols(['Değer yok', 'evet', 'hayır']), [[null, 'Değer yok', 1], [true, 'evet', 1], [false, 'hayır', 1]]);
  setLang('en');
  const want = [[null, 'No value', 1], [true, 'yes', 1], [false, 'no', 1]];
  assert.deepEqual(cols(['Değer yok', 'evet', 'hayır']), want);
  assert.deepEqual(cols(['No value', 'yes', 'no']), want);
  const groups = runTable(parseSpec('group: day').spec, [row('A', { day: '2026-01-31' }), row('B', { day: '2026-01-01' })]).groups;
  assert.deepEqual(orderGroups(groups, ['31.01.2026']).map((g) => g.label), ['31 Jan 2026', '1 Jan 2026']);
});

test('başlangıç blokları arayüz dilinde ve hatasız', () => {
  const all = () => [tableStarter(), ...VIEW_STARTERS.map((s) => s.text)];
  const read = (text) => {
    const [block] = tableBlocks(text);
    const { spec, errors } = parseSpec(block.source);
    assert.deepEqual(errors, []);
    return [spec.view, spec.columns.map((c) => c.id), spec.limit, spec.zoom, spec.groups.length, !!spec.date, !!spec.end, !!spec.cover, spec.sort.length];
  };
  const tr = all();
  assert.equal(tr[0], STARTER);
  setLang('en');
  const en = all();
  assert.ok(en.every((t) => t.startsWith('```table-view\n') && !/[çğıöşüÇĞİÖŞÜ]/.test(t)));
  assert.deepEqual(en.map(read), tr.map(read));
  assert.deepEqual(VIEW_STARTERS.map((s) => s.label), ['List', 'Cards', 'Board (kanban)', 'Calendar', 'Timeline']);
  assert.ok(SPEC_KEYS.every((k) => !/[çğıöşü]/.test(k.key + k.hint)) && TASK_KEYS.every((k) => !/[çğıöşü]/.test(k.key + k.hint)));
  assert.equal(keyName('group', 'tr'), 'grupla');
  // İngilizce başlangıcın filtresinden yeni nota anlamlı özellik gider.
  assert.equal(newNoteContent(parseSpec('filter: status = open\nview: list').spec, []), '---\nstatus: open\n---\n');
  assert.equal(viewColumns(parseSpec('view: calendar').spec, 'takvim', [row('A', { start: '2026-01-01', end: '2026-01-02' })]).end.key, 'end');
});

test('```tasks bloğu İngilizce anahtar ve değerleri okur', () => {
  const same = (en, tr) => {
    const a = parseTaskSpec(en);
    assert.deepEqual(a.errors, [], en);
    assert.deepEqual(a, parseTaskSpec(tr));
  };
  same('title: This week\nsearch: x\ntag: #work, home\nstatus: open\ndate: overdue, today, upcoming, undated, this week, 7 days, 1 day', 'başlık: This week\nara: x\netiket: #work, home\ndurum: açık\ntarih: gecikmiş, bugün, yaklaşan, tarihsiz, bu hafta, 7 gün, 1 gün');
  same('folder: this note\nstatus: done\npriority: high\ngroup: note\nsort: priority\nlimit: 3', 'klasör: bu not\ndurum: bitti\nöncelik: yüksek\ngrupla: not\nsırala: öncelik\nlimit: 3');
  same('status: all\npriority: lowest\ngroup: none\nsort: note', 'durum: hepsi\nöncelik: en düşük\ngrupla: yok\nsırala: not');
  assert.deepEqual(parseTaskSpec(taskStarter().split('\n')[1]).errors, []);
  assert.equal(taskStarter(), TASK_STARTER);
  setLang('en');
  same(taskStarter().split('\n')[1], TASK_STARTER.split('\n')[1]);
  assert.match(parseTaskSpec('colour: x\ndate: soonish\nlimit: 0\nhm').errors.join('\n'), /no key called “colour”[\s\S]*date: soonish[\s\S]*positive[\s\S]*key: value/);
});

test('Obsidian Tasks sorguları görev bloğu sayılmaz', () => {
  for (const q of ['not done', 'not done\ndue before tomorrow\npath includes X', '# x\n(due today) OR (is recurring)', 'group by filename', 'filter by function task.due.moment?.isSame(moment(), "day")']) assert.ok(isTasksQuery(q), q);
  for (const q of ['', 'öylesine', 'status: open', 'limit: 5', 'not done\ndate: today', 'renk: mavi', 'klasör: due', 'due: today']) assert.ok(!isTasksQuery(q), q);
});

test('İngilizce arayüzde tarihler, rozetler ve gruplar', () => {
  setLang('en');
  assert.equal(formatDate('2026-01-31'), '31 Jan 2026');
  assert.equal(formatDate('2026-01-31T14:30'), '31 Jan 2026 14:30');
  assert.equal(dayTitle(20484), 'Sat, 31 January 2026');
  assert.equal(longDate('2026-12-24'), 'Thu, 24 Dec 2026');
  assert.equal(relativeDate('2026-12-23', '2026-12-23'), 'Today');
  assert.equal(relativeDate('2026-12-25', '2026-12-22'), 'Fri, 25 Dec');
  assert.equal(taskChip(taskFields('📅 2026-12-24')[0], { today: '2026-12-23' }).title, 'Due date: Thu, 24 Dec 2026 (tomorrow)');
  assert.equal(taskChip(taskFields('⏫')[0]).title, 'Priority: High');
  const task = { line: 0, raw: '', text: 'a', tags: [], path: 'A.md', due: '2026-12-20', done: false };
  assert.deepEqual(runTaskSpec(parseTaskSpec('').spec, [task], { today: '2026-12-23' }).groups.map((g) => g.label), ['Overdue']);
  setLang('tr');
  assert.equal(longDate('2026-12-24'), '24 Ara 2026 Per');
  assert.equal(dayTitle(20484), '31 Ocak 2026 Cmt');
});

test('önerilen tekrar kuralları iki dilde de aynı kuraldır', () => {
  for (const text of ['her gün', 'hafta içi', 'her hafta', '2 haftada bir', 'her pazartesi', 'her ay', "her ayın 1'i", 'her ayın son günü', 'her yıl', 'her hafta bitince']) {
    setLang('en');
    assert.notEqual(L(text), text);
    assert.deepEqual(parseRecurrence(L(text)), parseRecurrence(text), text);
  }
});
