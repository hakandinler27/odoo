import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VaultIndex } from '../electron/vault-index.js';
import {
  addDays,
  dueReminders,
  editTaskLine,
  filterTasks,
  findTaskLine,
  groupTasks,
  isTaskable,
  nextDate,
  parseRecurrence,
  parseTaskLine,
  parseTasks,
  parseTaskSpec,
  plainTaskText,
  relativeDate,
  reminderTime,
  runTaskSpec,
  shortDate,
  taskChip,
  taskFields,
  toggleTaskLine,
  toTaskLine,
  updateTaskLine,
} from '../shared/tasks.js';

const TODAY = '2026-12-22'; // Salı

test('görev satırı: alanlar, etiketler ve düz metin', () => {
  const t = parseTaskLine('  - [ ] Raporu yaz #iş/rapor ⏰ 2026-12-23 9:05 ⏫ 🔁 every 2 weeks 🛫 2026-12-20 ⏳ 2026-12-23 📅 2026-12-24 ^rapor');
  assert.equal(t.done, false);
  assert.equal(t.text, 'Raporu yaz #iş/rapor');
  assert.deepEqual(t.tags, ['iş/rapor']);
  assert.deepEqual(
    [t.due, t.scheduled, t.start, t.reminder, t.priority, t.recurrence, t.blockId],
    ['2026-12-24', '2026-12-23', '2026-12-20', '2026-12-23 09:05', 4, 'every 2 weeks', '^rapor'],
  );
  // Emoji varyasyon seçicisi, araya giren metin ve alıntı içindeki görev.
  const q = parseTaskLine('> 1. [x] Ara 📅️2026-12-24 annemi ✅ 2026-12-22');
  assert.deepEqual([q.done, q.text, q.due, q.doneDate], [true, 'Ara annemi', '2026-12-24', '2026-12-22']);
  assert.equal(parseTaskLine('- madde'), null);
  assert.equal(parseTaskLine('- [-] iptal'), null);
  // Takvimde olmayan tarih, kod ve bağlantı içi alan sayılmaz.
  for (const s of ['iş 📅 2026-02-30', 'iş `📅 2026-12-24`', 'iş [[📅 2026-12-24]]', 'iş ⏰ 2026-12-24 25:00']) assert.deepEqual(taskFields(s), [], s);
});

test('tekrar alanı arkasındaki metni yutmaz', () => {
  const f = (s) => taskFields(s).map((x) => [x.kind, x.value, x.valid]);
  assert.deepEqual(f('su iç 🔁 her gün mutlaka 📅 2026-12-24'), [['recurrence', 'her gün', true], ['due', '2026-12-24', undefined]]);
  assert.deepEqual(f('iş 🔁 her ayın 15\'i #ev'), [['recurrence', 'her ayın 15\'i', true]]);
  assert.deepEqual(f('iş 🔁 arada sırada'), [['recurrence', 'arada sırada', false]]);
});

test('kod blokları, yorumlar ve frontmatter görev sayılmaz', () => {
  const text = [
    '---', 'x: "- [ ] yaml"', '---', '- [ ] bir', '    - [ ] iç içe', '```md', '- [ ] kodda', '```', '~~~', '```', '- [ ] tildede', '~~~',
    '%%', '- [ ] yorumda', '%%', '', 'Paragraf', '', '    - [ ] girintili kod', '- [x] iki', '- [ ] ', '> ```', '> - [ ] alıntı kodu', 'dışarıda', '- [ ] üç',
  ].join('\n');
  assert.deepEqual(parseTasks(text).map((t) => [t.line, t.text, t.done]), [[3, 'bir', false], [4, 'iç içe', false], [19, 'iki', true], [24, 'üç', false]]);
  assert.equal(isTaskable(text, 6), false);
  assert.equal(isTaskable(text, 1), false);
  assert.equal(isTaskable(text, 16), true);
  assert.deepEqual(parseTasks('- [ ] a\r\n- [x] b\r\n').map((t) => t.raw), ['- [ ] a', '- [x] b']);
});

test('tekrar kuralları: İngilizce', () => {
  const next = (rule, ref) => nextDate(parseRecurrence(rule), ref);
  assert.equal(next('every day', TODAY), '2026-12-23');
  assert.equal(next('every 10 days', TODAY), '2027-01-01');
  assert.equal(next('every week', TODAY), '2026-12-29');
  assert.equal(next('every weekday', '2026-12-25'), '2026-12-28'); // Cuma -> pazartesi
  assert.equal(next('every week on Monday, Friday', TODAY), '2026-12-25');
  assert.equal(next('every 2 weeks on Monday', TODAY), '2027-01-04');
  assert.equal(next('every Sunday', TODAY), '2026-12-27');
  assert.equal(next('every month', '2026-01-31'), '2026-02-28');
  assert.equal(next('every 3 months', '2026-11-30'), '2027-02-28');
  assert.equal(next('every month on the 15th', TODAY), '2027-01-15');
  assert.equal(next('every month on the 31st', '2027-01-31'), '2027-03-31'); // Şubatta 31 yok
  assert.equal(next('every month on the last', '2027-01-31'), '2027-02-28');
  assert.equal(next('every month on the 2nd Friday', TODAY), '2027-01-08');
  assert.equal(next('every month on the last Friday', TODAY), '2026-12-25');
  assert.equal(next('every year', '2028-02-29'), '2029-02-28');
  assert.equal(parseRecurrence('every day when done').whenDone, true);
});

test('tekrar kuralları: Türkçe', () => {
  const same = (tr, en) => assert.deepEqual(parseRecurrence(tr), parseRecurrence(en), tr);
  for (const s of ['her gün', 'HER GÜN', 'günlük']) same(s, 'every day');
  for (const s of ['her 3 günde bir', '3 günde bir', 'üç günde bir', 'her üç gün']) same(s, 'every 3 days');
  for (const s of ['her hafta', 'haftalık']) same(s, 'every week');
  same('iki haftada bir', 'every 2 weeks');
  same('2 haftada bir salı', 'every 2 weeks on Tuesday');
  for (const s of ['hafta içi', 'hafta içi her gün', 'her iş günü']) same(s, 'every weekday');
  same('hafta sonu', 'every weekend');
  same('her pazartesi ve perşembe', 'every Monday, Thursday');
  same('her pazar', 'every Sunday');
  same('her cumartesi günü', 'every Saturday');
  same('Pazartesileri', 'every Monday');
  same('her ay', 'every month');
  for (const s of ['her ayın 15\'i', 'her ayın 15’i', 'her ayın 15. günü', 'her ay 15']) same(s, 'every month on the 15th');
  same('her ayın son günü', 'every month on the last');
  same('her ayın ilk pazartesisi', 'every month on the 1st Monday');
  same('her ayın 2. salısı', 'every month on the 2nd Tuesday');
  same('her ayın son cuması', 'every month on the last Friday');
  same('6 ayda bir', 'every 6 months');
  same('her yıl', 'every year');
  same('her hafta bitince', 'every week when done');
  for (const s of ['', 'bazen', 'her', 'every', 'her 0 gün', 'every 2 weekdays', 'her ayın 32\'si', 'her gün salı', 'every blue moon']) assert.equal(parseRecurrence(s), null, s);
});

test('tamamlama: ✅ tarihi yalnız alanı olan görevlere yazılır', () => {
  assert.deepEqual(toggleTaskLine('- [ ] süt al', TODAY), { line: '- [x] süt al', next: null });
  assert.deepEqual(toggleTaskLine('- [X] süt al', TODAY), { line: '- [ ] süt al', next: null });
  const done = toggleTaskLine('* [ ] rapor 📅 2026-12-24 ^k1', TODAY);
  assert.deepEqual(done, { line: '* [x] rapor 📅 2026-12-24 ✅ 2026-12-22 ^k1', next: null });
  assert.equal(toggleTaskLine(done.line, TODAY).line, '* [ ] rapor 📅 2026-12-24 ^k1');
  assert.equal(toggleTaskLine('düz satır', TODAY), null);
});

test('tekrarlayan görev tamamlanınca sonraki satır üretilir', () => {
  const next = (line) => toggleTaskLine(line, TODAY).next;
  assert.equal(
    next('  - [ ] su iç #ev ⏰ 2026-12-20 08:30 🔽 🔁 every week ⏳ 2026-12-19 📅 2026-12-21 ^su'),
    '  - [ ] su iç #ev ⏰ 2026-12-27 08:30 🔽 🔁 every week ⏳ 2026-12-26 📅 2026-12-28',
  );
  // "when done / bitince": gecikmiş olsa da bugünden sayılır.
  assert.equal(next('- [ ] a 🔁 her gün bitince 📅 2026-12-01'), '- [ ] a 🔁 her gün bitince 📅 2026-12-23');
  assert.equal(next('- [ ] a 🔁 her gün 📅 2026-12-01'), '- [ ] a 🔁 her gün 📅 2026-12-02');
  assert.equal(next('- [ ] tarihsiz 🔁 her gün'), '- [ ] tarihsiz 🔁 her gün 📅 2026-12-23');
  assert.equal(next('- [ ] bozuk 🔁 arada bir'), null);
  // Yeniden açmak yeni satır üretmez.
  assert.equal(toggleTaskLine('- [x] a 🔁 her gün 📅 2026-12-01 ✅ 2026-12-02', TODAY).next, null);
});

test('satır düzenleme: alanlar Obsidian Tasks sırasıyla yazılır', () => {
  const line = '- [ ] rapor 📅 2026-12-24 #iş ⏫ ^r';
  assert.equal(updateTaskLine(line, {}), '- [ ] rapor #iş ⏫ 📅 2026-12-24 ^r');
  assert.equal(
    updateTaskLine(line, { due: null, priority: 1, recurrence: 'her ay', reminder: '2026-12-24 09:00', scheduled: '2026-12-23', text: 'yeni\nmetin' }),
    '- [ ] yeni metin ⏰ 2026-12-24 09:00 🔽 🔁 her ay ⏳ 2026-12-23 ^r',
  );
  assert.equal(updateTaskLine('- [ ] a ➕ 2026-01-01 🛫 2026-01-02', { due: TODAY }), '- [ ] a ➕ 2026-01-01 🛫 2026-01-02 📅 2026-12-22');
  assert.equal(updateTaskLine('- [ ] a ⏫', { priority: null }), '- [ ] a');
  assert.equal(updateTaskLine('- [ ] a ⏬', { due: TODAY }), '- [ ] a ⏬ 📅 2026-12-22');
  assert.equal(toTaskLine('  * madde'), '  * [ ] madde');
  assert.equal(toTaskLine('> düz'), '> - [ ] düz');
  assert.equal(toTaskLine(''), '- [ ] ');
  assert.equal(toTaskLine('## Başlık'), null);
  assert.equal(toTaskLine('- [x] a'), '- [x] a');
});

test('kaymış satır bulunur, değişmiş satıra dokunulmaz', () => {
  const lines = ['x', '- [ ] a', 'y', '- [ ] a', '- [ ] a'];
  assert.equal(findTaskLine(lines, 2, '- [ ] a'), 1);
  assert.equal(findTaskLine(lines, 4, '- [ ] a'), 4);
  assert.equal(findTaskLine(lines, 0, '- [ ] b'), -1);
  assert.equal(editTaskLine('yeni\r\n- [ ] a\r\nson', 0, '- [ ] a', () => ['1', '2']), 'yeni\r\n1\r\n2\r\nson');
  assert.equal(editTaskLine('- [ ] b', 0, '- [ ] a', () => ['1']), null);
});

const T = (raw, path = 'Not.md', line = 0) => ({ ...parseTasks(raw)[0], path, line });

test('gruplama ve sıralama', () => {
  const tasks = [
    T('- [ ] tarihsiz'), T('- [ ] geç 📅 2026-12-20'), T('- [ ] bugün 📅 2026-12-22'), T('- [ ] planlı ⏳ 2026-12-01 📅 2026-12-30'),
    T('- [ ] yakın 📅 2026-12-23'), T('- [ ] yakın önemli ⏫ 📅 2026-12-23'), T('- [ ] hatırlat ⏰ 2026-12-25 10:00'), T('- [ ] başlar 🛫 2027-01-01'),
    T('- [x] eski ✅ 2026-12-01'), T('- [x] yeni 📅 2026-12-20 ✅ 2026-12-21'), T('- [x] damgasız'),
  ];
  const got = Object.fromEntries(groupTasks(tasks, TODAY).map((g) => [g.id, g.tasks.map((t) => t.text)]));
  assert.deepEqual(got, {
    overdue: ['geç'],
    today: ['bugün', 'planlı'],
    upcoming: ['yakın önemli', 'yakın', 'hatırlat', 'başlar'],
    undated: ['tarihsiz'],
    done: ['yeni', 'eski', 'damgasız'],
  });
});

test('süzme: metin, etiket ve klasör', () => {
  const tasks = [T('- [ ] İlk iş #Proje/web', 'İşler/A.md'), T('- [ ] ikinci #ev', 'İşler/Alt/B.md'), T('- [ ] üçüncü', 'Ev.md')];
  const texts = (f) => filterTasks(tasks, f).map((t) => t.text.split(' ')[0]);
  assert.deepEqual(texts({ query: 'ILK' }), ['İlk']);
  assert.deepEqual(texts({ query: '#proje' }), ['İlk']);
  assert.deepEqual(texts({ query: '-#ev -üçüncü' }), ['İlk']);
  assert.deepEqual(texts({ query: 'path:alt OR file:ev' }), ['ikinci', 'üçüncü']);
  assert.deepEqual(texts({ tag: 'proje' }), ['İlk']);
  assert.deepEqual(texts({ folder: 'İşler' }), ['İlk', 'ikinci']);
  assert.deepEqual(texts({ folder: 'İşler/Alt' }), ['ikinci']);
});

test('görevler bloğu', () => {
  const tasks = [
    T('- [ ] geç #iş 📅 2026-12-20', 'P/A.md'), T('- [ ] cuma ⏫ 📅 2026-12-25', 'P/A.md', 1), T('- [ ] pazartesi 📅 2026-12-28', 'B.md'),
    T('- [ ] ocak 📅 2027-01-20', 'B.md', 1), T('- [ ] tarihsiz', 'B.md', 2), T('- [x] biten ✅ 2026-12-01', 'B.md', 3),
  ];
  const run = (source, from = '') => {
    const { spec, errors } = parseTaskSpec(source);
    assert.deepEqual(errors, [], source);
    return runTaskSpec(spec, tasks, { from, today: TODAY }).groups.flatMap((g) => g.tasks.map((t) => t.text.split(' ')[0]));
  };
  assert.deepEqual(run(''), ['geç', 'cuma', 'pazartesi', 'ocak', 'tarihsiz']);
  assert.deepEqual(run('Tarih: gecikmiş, 7 gün'), ['geç', 'cuma', 'pazartesi']);
  assert.deepEqual(run('tarih: bu hafta'), ['geç', 'cuma'].slice(1));
  assert.deepEqual(run('durum: bitti'), ['biten']);
  assert.deepEqual(run('klasör: P\netiket: #iş, ev'), ['geç']);
  assert.deepEqual(run('klasör: bu not', 'P/A.md'), ['geç', 'cuma']);
  assert.deepEqual(run('öncelik: orta'), ['cuma']);
  assert.deepEqual(run('sırala: öncelik\ngrupla: yok\nlimit: 2'), ['cuma', 'geç']);
  assert.deepEqual(run('durum: hepsi\ngrupla: not').length, 6);
  const { errors } = parseTaskSpec('renk: mavi\ntarih: dün\nlimit: 0\nöylesine');
  assert.equal(errors.length, 4);
});

test('rozetler ve tarih yazımı', () => {
  assert.equal(relativeDate(TODAY, TODAY), 'Bugün');
  assert.equal(relativeDate(addDays(TODAY, 1), TODAY), 'Yarın');
  assert.equal(relativeDate(addDays(TODAY, 3), TODAY), 'Cum, 25 Ara');
  assert.equal(shortDate('2027-01-05', TODAY), '5 Oca 2027');
  const [due] = taskFields('📅 2026-12-20');
  assert.match(taskChip(due, { today: TODAY }).cls, /tc-overdue/);
  assert.doesNotMatch(taskChip(due, { today: TODAY, done: true }).cls, /tc-overdue/);
  assert.equal(taskChip(due, { today: TODAY, fixed: true }).text, '20 Ara 2026');
  assert.match(taskChip(taskFields('🔁 bazen')[0]).cls, /tc-bad/);
  assert.equal(plainTaskText('**Ara** [[Kişi/Ali|Ali]] ve [site](http://x) `kod` snake_case_ad'), 'Ara Ali ve site kod snake_case_ad');
});

test('hatırlatmalar bir kez ve yalnız zamanı gelince', () => {
  const at = reminderTime('2026-12-22 09:00');
  const tasks = [T('- [ ] a ⏰ 2026-12-22 09:00'), T('- [x] b ⏰ 2026-12-22 09:00'), T('- [ ] c ⏰ 2026-12-22 09:01'), T('- [ ] d ⏰ 2026-12-01 09:00')];
  const due = (last, now) => dueReminders(tasks, last, now).map((t) => t.text);
  assert.deepEqual(due(at - 1000, at - 1), []);
  assert.deepEqual(due(at - 1000, at), ['a']);
  assert.deepEqual(due(at, at + 30000), []);
  assert.deepEqual(due(at - 86400000, at + 60000), ['a', 'c']); // Uygulama kapalıyken kaçanlar
  assert.deepEqual(due(0, at + 60000), ['a', 'c']); // Bir haftadan eskiler bildirilmez
  assert.deepEqual(due(at + 1e9, at + 60000), []); // Saat geri alınmış
});

test('indeks: görevler not başına bir kez ayrıştırılır, yalnız istenen yollar döner', () => {
  const index = new VaultIndex();
  index.setNote('A.md', '- [ ] bir');
  index.setNote('k/B.md', '- [ ] iki');
  index.setNote('C.md', 'görev yok');
  assert.deepEqual(index.tasks().map((n) => n.path), ['A.md', 'k/B.md']);
  assert.deepEqual(index.tasks(['A.md', 'C.md', 'Yok.md']).map((n) => n.path), ['A.md']);
  assert.deepEqual(index.tasks(['k']).map((n) => n.path), ['k/B.md']);
  const before = index.tasks(['A.md'])[0].tasks;
  assert.equal(index.tasks(['A.md'])[0].tasks, before);
  index.setNote('A.md', '- [x] bir');
  assert.equal(index.tasks(['A.md'])[0].tasks[0].done, true);
});
