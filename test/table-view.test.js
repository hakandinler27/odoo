import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cellValue,
  columnType,
  compareValues,
  displayText,
  evalFilter,
  formatDate,
  groupRows,
  parseDate,
  parseFilter,
  parseSpec,
  propKey,
  quickFilter,
  readProps,
  resolveColumn,
  runTable,
  setProperty,
  sortRows,
  STARTER,
  valueType,
} from '../shared/table-view.js';

const fm = (...lines) => ['---', ...lines, '---', 'gövde', ''].join('\n');
const props = (...lines) => readProps(fm(...lines)).props;
const day = (y, m, d, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi).getTime();

// ---------- YAML okuma ----------

test('readProps skalerleri türleriyle okur', () => {
  assert.deepEqual(
    props('durum: devam', 'öncelik: 3', 'oran: -2.5', 'bitti: true', 'açık: False', 'bitiş: 2026-01-31', 'boş:', 'yok: null', 'tilde: ~', 'kod: 007', 'saat: 12:30'),
    { durum: 'devam', öncelik: 3, oran: -2.5, bitti: true, açık: false, bitiş: '2026-01-31', boş: null, yok: null, tilde: null, kod: '007', saat: '12:30' },
  );
});

test('readProps tırnaklı metinleri ve yorumları işler', () => {
  assert.deepEqual(
    props('a: "iki: nokta # değil"', "b: 'Ali''nin'", 'c: "satır\\nsonu \\"x\\" \\u00e7"', 'd: düz metin # yorum', 'e: "5"', 'f: "true" # yorum', 'g: #etiket-gibi', 'h: a#b'),
    { a: 'iki: nokta # değil', b: "Ali'nin", c: 'satır\nsonu "x" ç', d: 'düz metin', e: '5', f: 'true', g: null, h: 'a#b' },
  );
});

test('readProps satır içi ve blok listeleri okur', () => {
  assert.deepEqual(
    props('tags: [proje, "a, b", 3, true]', 'boş: []', 'kişiler:', '  - Ali', '  - "Veli: usta"', "  - 'x'", 'düz:', '- bir', '- 2', 'bağ: "[[Not]]"', 'çıplak: [[Not|ad]]', 'liste:', '  - [[A]]', '  - b'),
    {
      tags: ['proje', 'a, b', 3, true],
      boş: [],
      kişiler: ['Ali', 'Veli: usta', 'x'],
      düz: ['bir', 2],
      bağ: '[[Not]]',
      çıplak: '[[Not|ad]]',
      liste: ['[[A]]', 'b'],
    },
  );
});

test('readProps karmaşık YAML yapılarını ham metin olarak verir ve salt okunur işaretler', () => {
  const res = readProps(fm('basit: 1', 'eşlem:', '  a: 1', '  b: 2', 'metin: |', '  çok', '  satır', 'akış: {a: 1}', 'iç: [a, [b]]', 'öğeler:', '  - ad: x', '    yaş: 2', 'son: tamam'));
  assert.deepEqual(res.readonly.sort(), ['akış', 'eşlem', 'iç', 'metin', 'öğeler'].sort());
  assert.equal(res.props.basit, 1);
  assert.equal(res.props.son, 'tamam');
  assert.equal(res.props.eşlem, '  a: 1\n  b: 2');
  assert.equal(res.props.akış, '{a: 1}');
});

test('readProps frontmatter yoksa ya da kapanmamışsa boş döner; CRLF ve tırnaklı anahtarları okur', () => {
  assert.deepEqual(readProps('# Başlık\ndurum: x'), { props: {}, readonly: [] });
  assert.deepEqual(readProps('---\ndurum: x\nmetin'), { props: {}, readonly: [] });
  assert.deepEqual(readProps('---\n---\n'), { props: {}, readonly: [] });
  assert.deepEqual(readProps('---\r\na: 1\r\nb:\r\n  - x\r\n---\r\ngövde').props, { a: 1, b: ['x'] });
  assert.deepEqual(readProps('---\n"iki nokta: var": 1\n\'tek\': 2\n---').props, { 'iki nokta: var': 1, tek: 2 });
  // Yinelenen anahtarda sonuncusu geçerlidir.
  assert.deepEqual(readProps('---\na: 1\na: 2\n---').props, { a: 2 });
});

// ---------- Frontmatter güncelleyici ----------

test('setProperty tek satırı değiştirir, gerisine dokunmaz', () => {
  const src = '---\n# üst yorum\ntitle:   "Eski"   # not\ndurum: devam\n\ntags: [a, b]\n---\n\n# Gövde\ndurum: bu satır gövdede\n';
  assert.equal(setProperty(src, 'durum', 'bitti'), src.replace('durum: devam', 'durum: bitti'));
  // Tırnak türü ve satır sonu yorumu korunur.
  assert.equal(setProperty(src, 'title', 'Yeni'), src.replace('title:   "Eski"   # not', 'title: "Yeni"   # not'));
  // Değer aynıysa içerik bayt bayt aynıdır.
  assert.equal(setProperty(src, 'title', 'Eski'), src);
  assert.equal(setProperty(src, 'tags', ['a', 'b']), src);
});

test('setProperty türleri doğru yazar ve gerektiğinde tırnaklar', () => {
  const src = fm('a: x');
  const round = (value) => {
    const next = setProperty(src, 'a', value);
    assert.deepEqual(readProps(next).props.a, value, JSON.stringify(value) + ' → ' + next.split('\n')[1]);
    return next.split('\n')[1];
  };
  assert.equal(round(5), 'a: 5');
  assert.equal(round(-1.5), 'a: -1.5');
  assert.equal(round(true), 'a: true');
  assert.equal(round(false), 'a: false');
  assert.equal(round('2026-01-31'), 'a: 2026-01-31');
  assert.equal(round('düz metin'), 'a: düz metin');
  assert.equal(round('5'), 'a: "5"');
  assert.equal(round('true'), 'a: "true"');
  assert.equal(round('null'), 'a: "null"');
  assert.equal(round('iki: nokta'), 'a: "iki: nokta"');
  assert.equal(round('x # y'), 'a: "x # y"');
  assert.equal(round('[[Not]]'), 'a: "[[Not]]"');
  assert.equal(round('- tire'), 'a: "- tire"');
  assert.equal(round(' boşluklu '), 'a: " boşluklu "');
  assert.equal(round('tır"nak\\ters'), 'a: tır"nak\\ters');
  assert.equal(round('"baştan tırnak\\'), 'a: "\\"baştan tırnak\\\\"');
  assert.equal(round('satır\nsonu'), 'a: "satır\\nsonu"');
  assert.equal(round(''), 'a: ""');
  assert.equal(round('12:30'), 'a: 12:30');
  for (const s of ['#etiket', '*yıldız', '@ad', '{a}', '|', '> x', "'tek", '%x', '~', 'a:', 'ç', '0x1F', '1e3', '007', '+5']) round(s);
  assert.equal(setProperty(fm("a: 'tek'"), 'a', "Ali'nin").split('\n')[1], "a: 'Ali''nin'");
});

test('setProperty listelerde var olan biçimi korur', () => {
  const inline = fm('tags: [a, b] # etiketler', 'son: 1');
  assert.equal(setProperty(inline, 'tags', ['a', 'b, c', 'd']), inline.replace('[a, b]', '[a, "b, c", d]'));
  assert.equal(setProperty(inline, 'tags', []), inline.replace('tags: [a, b] # etiketler', 'tags: []'));

  const block = fm('kişiler:', '    - Ali', '    - Veli', 'son: 1');
  assert.equal(setProperty(block, 'kişiler', ['Ali', 'Can: usta', 3]), fm('kişiler:', '    - Ali', '    - "Can: usta"', '    - 3', 'son: 1'));
  assert.equal(setProperty(block, 'kişiler', 'tek'), fm('kişiler: tek', 'son: 1'));
  // Skaler → liste ve yeni liste anahtarı blok biçiminde yazılır.
  assert.equal(setProperty(fm('a: x', 'son: 1'), 'a', ['p', 'q']), fm('a:', '  - p', '  - q', 'son: 1'));
  assert.equal(setProperty(fm('son: 1'), 'yeni', ['p']), fm('son: 1', 'yeni:', '  - p'));
  // Boş/boşluk öğeler atılır.
  assert.deepEqual(readProps(setProperty(block, 'kişiler', ['a', ' ', null, 'b '])).props.kişiler, ['a', 'b']);
  // Satır başındaki (girintisiz) liste
  assert.equal(setProperty(fm('l:', '- a', '- b', 'son: 1'), 'l', ['c']), fm('l:', '- c', 'son: 1'));
});

test('setProperty anahtar ekler, siler ve blok yoksa oluşturur', () => {
  assert.equal(setProperty(fm('a: 1'), 'b', 2), fm('a: 1', 'b: 2'));
  assert.equal(setProperty('---\n---\nmetin', 'b', 'x'), '---\nb: x\n---\nmetin');
  assert.equal(setProperty('# Başlık\n\nmetin\n', 'durum', 'yeni'), '---\ndurum: yeni\n---\n# Başlık\n\nmetin\n');
  assert.equal(setProperty('', 'durum', true), '---\ndurum: true\n---\n');
  assert.equal(setProperty('satır\r\niki\r\n', 'a', 1), '---\r\na: 1\r\n---\r\nsatır\r\niki\r\n');
  // Kapanmamış `---` frontmatter değildir (yatay çizgi); başa yeni blok eklenir.
  assert.equal(setProperty('---\nmetin', 'a', 1), '---\na: 1\n---\n---\nmetin');
  // Silme
  assert.equal(setProperty(fm('a: 1', 'b: 2', 'c: 3'), 'b', null), fm('a: 1', 'c: 3'));
  assert.equal(setProperty(fm('a: 1', 'l:', '  - x', '  - y', 'c: 3'), 'l', undefined), fm('a: 1', 'c: 3'));
  assert.equal(setProperty(fm('a:'), 'a', null), fm());
  assert.equal(setProperty(fm('a: 1'), 'yok', null), fm('a: 1'));
  assert.equal(setProperty('düz not', 'yok', null), 'düz not');
  // Yeni anahtar gerekirse tırnaklanır.
  assert.equal(setProperty(fm('a: 1'), 'iki: nokta', 1), fm('a: 1', '"iki: nokta": 1'));
  assert.deepEqual(readProps(setProperty(fm('a: 1'), 'iki: nokta', 1)).props, { a: 1, 'iki: nokta': 1 });
});

test('setProperty CRLF satır sonlarını ve anahtar yazımını korur', () => {
  const src = '---\r\nDurum: devam\r\nl:\r\n  - a\r\n---\r\ngövde\r\n';
  assert.equal(setProperty(src, 'durum', 'bitti'), src.replace('Durum: devam', 'Durum: bitti'));
  assert.equal(setProperty(src, 'l', ['x', 'y']), src.replace('  - a\r\n', '  - x\r\n  - y\r\n'));
  assert.equal(setProperty(src, 'yeni', 1), src.replace('---\r\ngövde', 'yeni: 1\r\n---\r\ngövde'));
  // Tam eşleşen anahtar, yalnız harf büyüklüğü farklı olana tercih edilir.
  assert.equal(setProperty(fm('Durum: a', 'durum: b'), 'durum', 'c'), fm('Durum: a', 'durum: c'));
  assert.equal(setProperty(fm('İlk: a'), 'ilk', 'c'), fm('İlk: c'));
});

test('setProperty karmaşık YAML değerine dokunmaz, öteki anahtarları yine de düzenler', () => {
  const src = fm('eşlem:', '  a: 1', 'metin: >-', '  uzun', '  metin', 'basit: 1', 'öğeler:', '  - ad: x');
  for (const key of ['eşlem', 'metin', 'öğeler']) {
    assert.throws(() => setProperty(src, key, 'x'), /YAML/);
    assert.throws(() => setProperty(src, key, null), /YAML/);
  }
  assert.equal(setProperty(src, 'basit', 2), src.replace('basit: 1', 'basit: 2'));
  assert.equal(setProperty(src, 'yeni', 'x'), src.replace('---\ngövde', 'yeni: x\n---\ngövde'));
  assert.throws(() => setProperty(src, '', 'x'), /Geçersiz/);
  assert.throws(() => setProperty(src, 'a\nb', 'x'), /Geçersiz/);
});

test('setProperty gövdeyi ve BOM\'u korur', () => {
  const body = '\n# Başlık\n\n```yaml\n---\na: 1\n---\n```\n\tsekme  \nson satır (satır sonu yok)';
  const src = '\uFEFF---\na: 1\n---' + '\n' + body;
  const next = setProperty(src, 'a', 2);
  assert.equal(next, '\uFEFF---\na: 2\n---\n' + body);
  assert.ok(setProperty('\uFEFFmetin', 'a', 1).startsWith('\uFEFF---\na: 1\n---\nmetin'));
});

// ---------- Tanım ----------

test('parseSpec örnek bloğu ayrıştırır', () => {
  const { spec, errors } = parseSpec(
    [
      'kaynak: tag:proje path:Projeler      # same query language',
      'sütunlar: dosya, durum, öncelik, bitiş, etiketler',
      'sırala: bitiş artan, öncelik azalan',
      'grupla: durum',
      'filtre: durum != "bitti" ve öncelik >= 2',
      'görünüm: tablo            # or: liste, kart',
      'limit: 100',
    ].join('\n'),
  );
  assert.deepEqual(errors, []);
  assert.equal(spec.source, 'tag:proje path:Projeler');
  assert.deepEqual(spec.columns.map((c) => c.id), ['file', 'prop', 'prop', 'prop', 'tags']);
  assert.deepEqual(spec.columns.map((c) => c.label), ['dosya', 'durum', 'öncelik', 'bitiş', 'etiketler']);
  assert.deepEqual(spec.sort.map((s) => [s.col.key, s.desc]), [['bitiş', false], ['öncelik', true]]);
  assert.equal(spec.group.key, 'durum');
  assert.equal(spec.view, 'tablo');
  assert.equal(spec.limit, 100);
  assert.ok(spec.filter);
});

test('parseSpec varsayılanlar, takma adlar ve yorumlar', () => {
  const empty = parseSpec('');
  assert.deepEqual(empty.errors, []);
  assert.equal(empty.spec.source, '');
  assert.deepEqual(empty.spec.columns.map((c) => c.id), ['file', 'tags', 'mtime']);
  assert.equal(empty.spec.view, 'tablo');
  assert.equal(empty.spec.limit, 0);

  const { spec, errors } = parseSpec('# baştan yorum\nKAYNAK: #proje "a # b" # yorum\nSutunlar: Dosya, Klasör, geri bağlantılar, oluşturma, Bağlantılar, tags\nSIRALA: geri bağlantılar azalan, ad\nview: cards\n\ngorunum: Liste');
  assert.deepEqual(errors, []);
  assert.equal(spec.source, '#proje "a # b"');
  assert.deepEqual(spec.columns.map((c) => c.id), ['file', 'folder', 'backlinks', 'ctime', 'links', 'prop']);
  assert.deepEqual(spec.sort.map((s) => [s.col.id, s.col.key, s.desc]), [['backlinks', 'geri bağlantılar', true], ['prop', 'ad', false]]);
  assert.equal(spec.view, 'liste');
});

test('parseSpec hataları Türkçe iletilerle toplar, fırlatmaz', () => {
  const { spec, errors } = parseSpec('kaynk: x\nbu satır bozuk\ngörünüm: galeri\nlimit: -3\nfiltre: durum = \nfiltre: (a = 1\nsütunlar: dosya, durum');
  assert.equal(errors.length, 6);
  assert.match(errors[0], /1\. satır: bilinmeyen anahtar “kaynk”/);
  assert.match(errors[1], /2\. satır.*anlaşılamadı/);
  assert.match(errors[2], /görünüm “galeri”/);
  assert.match(errors[3], /limit pozitif/);
  assert.match(errors[4], /5\. satır \(filtre\): ifade yarım kalmış/);
  assert.match(errors[5], /“\)” eksik/);
  assert.deepEqual(spec.columns.map((c) => c.key), ['dosya', 'durum']);
});

test('resolveColumn yerleşik sütunları yazım farklarıyla tanır', () => {
  for (const [name, id] of [['dosya', 'file'], ['Dosya', 'file'], ['klasor', 'folder'], ['KLASÖR', 'folder'], ['etiketler', 'tags'], ['oluşturma', 'ctime'], ['değişiklik', 'mtime'], ['DEĞİŞİKLİK', 'mtime'], ['geri  bağlantılar', 'backlinks'], ['bağlantılar', 'links'], ['durum', 'prop'], ['tags', 'prop']]) {
    assert.equal(resolveColumn(name).id, id, name);
  }
});

// ---------- Filtre ----------

const NOW = day(2026, 6, 15, 10, 30);
const rows = [
  { path: 'Projeler/Alfa.md', name: 'Alfa', props: { durum: 'devam', öncelik: 3, bitiş: '2026-06-20', bitti: false, kişiler: ['Ali', 'Veli'] }, tags: ['proje', 'iş/acil'], mtime: day(2026, 6, 15, 9), ctime: day(2026, 1, 1), links: 2, backlinks: 5 },
  { path: 'Projeler/Beta.md', name: 'Beta', props: { Durum: 'Bitti', öncelik: 1, bitiş: '2026-06-10', bitti: true, kişiler: [] }, tags: ['proje'], mtime: day(2026, 6, 14, 23), ctime: day(2026, 2, 1), links: 0, backlinks: 0 },
  { path: 'Gama.md', name: 'Gama', props: { durum: 'bekliyor', öncelik: '2', bitiş: '2026-06-15T18:00' }, tags: [], mtime: day(2026, 5, 1), ctime: day(2026, 3, 1), links: 1, backlinks: 1 },
  { path: 'Arşiv/Delta.md', name: 'Delta', props: {}, tags: ['arşiv'], mtime: day(2025, 1, 1), ctime: day(2025, 1, 1), links: 0, backlinks: 0 },
];
const names = (expr) => rows.filter((r) => evalFilter(parseFilter(expr), r, { now: NOW })).map((r) => r.name).join(' ');

test('filtre: karşılaştırmalar', () => {
  assert.equal(names('durum = devam'), 'Alfa');
  assert.equal(names('durum = "BİTTİ"'), 'Beta'); // harf büyüklüğü ve özellik adı yazımı önemsenmez
  assert.equal(names('durum != "bitti"'), 'Alfa Gama Delta'); // boş değer de "bitti değil"dir
  assert.equal(names('öncelik >= 2'), 'Alfa Gama'); // "2" metni sayı gibi karşılaştırılır
  assert.equal(names('öncelik < 2'), 'Beta');
  assert.equal(names('öncelik = 3'), 'Alfa');
  assert.equal(names('öncelik == 2'), 'Gama');
  assert.equal(names('bitti = doğru'), 'Beta');
  assert.equal(names('bitti = false'), 'Alfa');
  assert.equal(names('durum != "bitti" ve öncelik >= 2'), 'Alfa Gama');
  assert.equal(names('dosya = alfa'), 'Alfa');
  assert.equal(names('klasör = Projeler'), 'Alfa Beta');
  assert.equal(names('klasör = ""'), 'Gama');
  assert.equal(names('[geri bağlantılar] > 0'), 'Alfa Gama');
  assert.equal(names('bağlantılar = 0'), 'Beta Delta');
});

test('filtre: mantıksal işleçler ve parantez', () => {
  assert.equal(names('durum = devam veya durum = bekliyor'), 'Alfa Gama');
  assert.equal(names('durum = devam || öncelik = 1'), 'Alfa Beta');
  assert.equal(names('değil durum = devam'), 'Beta Gama Delta');
  assert.equal(names('!(durum = devam veya durum = bitti)'), 'Gama Delta');
  assert.equal(names('durum = devam veya durum = bitti ve öncelik = 9'), 'Alfa'); // "ve" önceliklidir
  assert.equal(names('(durum = devam veya durum = bitti) ve öncelik = 1'), 'Beta');
  assert.equal(names('durum = devam AND NOT bitti'), 'Alfa');
  assert.equal(names('bitti'), 'Beta');
  assert.equal(names('kişiler'), 'Alfa');
  assert.equal(names('değil bitti'), 'Alfa Gama Delta');
});

test('filtre: var / yok, içerir, başlar, biter', () => {
  assert.equal(names('durum var'), 'Alfa Beta Gama');
  assert.equal(names('durum yok'), 'Delta');
  assert.equal(names('kişiler yok'), 'Beta Gama Delta');
  assert.equal(names('etiketler boş'), 'Gama');
  assert.equal(names('etiketler içerir proje'), 'Alfa Beta');
  assert.equal(names('etiketler içerir "#proje"'), 'Alfa Beta');
  assert.equal(names('etiketler = proje'), 'Alfa Beta');
  assert.equal(names('etiketler içerir iş'), ''); // listede öğe eşitliği aranır
  assert.equal(names('etiketler başlar iş'), 'Alfa');
  assert.equal(names('etiketler içermez proje'), 'Gama Delta');
  assert.equal(names('etiketler != proje'), 'Gama Delta');
  assert.equal(names('kişiler içerir veli'), 'Alfa');
  assert.equal(names('durum içerir ek'), 'Gama');
  assert.equal(names('durum içermez e'), 'Beta Delta');
  assert.equal(names('dosya başlar a'), 'Alfa');
  assert.equal(names('dosya biter ta'), 'Beta Delta');
  assert.equal(names('yol başlar "projeler/"'), 'Alfa Beta');
});

test('filtre: tarihler ve bugün', () => {
  assert.equal(names('bitiş < 2026-06-15'), 'Beta');
  assert.equal(names('bitiş >= 2026-06-15'), 'Alfa Gama');
  assert.equal(names('bitiş = bugün'), 'Gama'); // saatli değer gün olarak karşılaştırılır
  assert.equal(names('bitiş > bugün'), 'Alfa');
  assert.equal(names('bitiş < yarın'), 'Beta Gama');
  assert.equal(names('bitiş >= 2026-06-15T19:00'), 'Alfa');
  assert.equal(names('değişiklik = bugün'), 'Alfa');
  assert.equal(names('değişiklik = dün'), 'Beta');
  assert.equal(names('değişiklik >= 2026-06-14'), 'Alfa Beta');
  assert.equal(names('oluşturma < 2026-01-01'), 'Delta');
  assert.equal(names('bitiş < bugün ve değil bitti'), '');
});

test('filtre: sözdizimi hataları okunur iletiler verir', () => {
  assert.throws(() => parseFilter(''), /ifade boş/);
  assert.throws(() => parseFilter('durum ='), /yarım kalmış/);
  assert.throws(() => parseFilter('durum = devam ediyor'), /“ediyor” burada beklenmiyordu/);
  assert.throws(() => parseFilter('durum = "açık'), /kapanmamış tırnak/);
  assert.throws(() => parseFilter('(durum = a'), /“\)” eksik/);
  assert.throws(() => parseFilter('durum = a ve'), /yarım kalmış/);
  assert.throws(() => parseFilter('= 3'), /beklenmiyordu/);
  assert.throws(() => parseFilter('bitiş < 2026-13-40'), /geçersiz tarih/);
  assert.throws(() => parseFilter('a $ b'), /beklenmeyen karakter/);
  assert.equal(evalFilter(null, rows[0]), true);
});

// ---------- Değerler, sıralama, gruplama ----------

test('cellValue, propKey, valueType, columnType', () => {
  const col = resolveColumn;
  assert.equal(cellValue(rows[0], col('dosya')), 'Alfa');
  assert.equal(cellValue(rows[0], col('klasör')), 'Projeler');
  assert.equal(cellValue(rows[2], col('klasör')), '');
  assert.equal(cellValue(rows[1], col('durum')), 'Bitti');
  assert.equal(propKey(rows[1], 'durum'), 'Durum');
  assert.equal(propKey(rows[3], 'durum'), null);
  assert.equal(cellValue(rows[3], col('durum')), null);
  assert.deepEqual(cellValue(rows[0], col('etiketler')), ['proje', 'iş/acil']);
  assert.equal(cellValue(rows[0], col('geri bağlantılar')), 5);
  assert.equal(cellValue({ path: 'a.md', name: 'a' }, col('değişiklik')), null);
  assert.deepEqual(['x', 3, true, '2026-01-01', ['a'], [], null, ''].map(valueType), ['text', 'number', 'checkbox', 'date', 'list', 'list', 'empty', 'empty']);
  assert.equal(columnType(rows, col('dosya')), 'file');
  assert.equal(columnType(rows, col('durum')), 'text');
  assert.equal(columnType(rows, col('öncelik')), 'text'); // sayı ve metin karışık
  assert.equal(columnType(rows.slice(0, 2), col('öncelik')), 'number');
  assert.equal(columnType(rows, col('bitti')), 'checkbox');
  assert.equal(columnType(rows, col('bitiş')), 'date');
  assert.equal(columnType(rows, col('kişiler')), 'list');
  assert.equal(columnType(rows, col('etiketler')), 'list');
  assert.equal(columnType(rows, col('değişiklik')), 'datetime');
  assert.equal(columnType(rows, col('bağlantılar')), 'number');
  assert.equal(columnType(rows, col('olmayan')), 'text');
});

test('tarih ayrıştırma ve tr-TR biçimi', () => {
  assert.equal(parseDate('2026-01-31').hasTime, false);
  assert.equal(parseDate('2026-01-31T14:05').time, day(2026, 1, 31, 14, 5));
  assert.equal(parseDate('2026-01-31 14:05:09').hasTime, true);
  for (const bad of ['2026-1-31', '2026-13-01', '2026-02-31', 'metin', '', null, 20260131]) assert.equal(parseDate(bad), null, String(bad));
  assert.equal(formatDate('2026-01-31'), '31.01.2026');
  assert.equal(formatDate('2026-01-05T09:07'), '05.01.2026 09:07');
  assert.equal(formatDate(day(2026, 12, 21, 8, 3)), '21.12.2026 08:03');
  assert.equal(formatDate(day(2026, 12, 21, 8, 3), false), '21.12.2026');
  assert.equal(formatDate('tarih değil'), 'tarih değil');
  assert.equal(displayText('2026-01-31'), '31.01.2026');
  assert.equal(displayText(day(2026, 12, 21, 8, 3), 'datetime'), '21.12.2026 08:03');
  assert.equal(displayText(['a', 2, true]), 'a, 2, evet');
  assert.equal(displayText(null), '');
  assert.equal(displayText(1234.5), '1234.5');
});

test('compareValues türlere göre karşılaştırır', () => {
  assert.ok(compareValues(2, 10) < 0);
  assert.ok(compareValues('2', 10) < 0);
  assert.ok(compareValues('2026-01-31', '2026-02-01') < 0);
  assert.ok(compareValues('2026-01-31T10:00', '2026-01-31T09:00') > 0);
  assert.ok(compareValues('çilek', 'dut') < 0); // Türkçe sıralama
  assert.ok(compareValues('Not 2', 'Not 10') < 0);
  assert.ok(compareValues(false, true) < 0);
  assert.equal(compareValues('ALİ', 'ali'), 0);
  assert.ok(compareValues(null, 'a') > 0);
  assert.equal(compareValues(null, ''), 0);
});

const order = (sorts) => sortRows(rows, sorts.map(([name, desc]) => ({ col: resolveColumn(name), desc }))).map((r) => r.name).join(' ');

test('sortRows çok anahtarlı sıralar; boşlar hep sonda', () => {
  assert.equal(order([['dosya', false]]), 'Alfa Beta Delta Gama');
  assert.equal(order([['dosya', true]]), 'Gama Delta Beta Alfa');
  assert.equal(order([['öncelik', false]]), 'Beta Gama Alfa Delta');
  assert.equal(order([['öncelik', true]]), 'Alfa Gama Beta Delta');
  assert.equal(order([['bitiş', false]]), 'Beta Gama Alfa Delta');
  assert.equal(order([['bitiş', true]]), 'Alfa Gama Beta Delta');
  assert.equal(order([['değişiklik', true]]), 'Alfa Beta Gama Delta');
  assert.equal(order([['klasör', false], ['dosya', true]]), 'Delta Beta Alfa Gama'); // kökteki (klasörsüz) not sonda
  assert.equal(order([['bitti', true], ['dosya', false]]), 'Beta Alfa Delta Gama');
  assert.equal(order([]), 'Alfa Beta Delta Gama');
  assert.equal(rows[0].name, 'Alfa'); // özgün dizi değişmez
});

test('groupRows değerlere göre gruplar', () => {
  const by = (name, list = rows) => groupRows(list, resolveColumn(name)).map((g) => `${g.label || '∅'}:${g.rows.map((r) => r.name).join(',')}`);
  assert.deepEqual(by('durum'), ['bekliyor:Gama', 'Bitti:Beta', 'devam:Alfa', '∅:Delta']);
  assert.deepEqual(by('etiketler'), ['arşiv:Delta', 'iş/acil:Alfa', 'proje:Alfa,Beta', '∅:Gama']);
  assert.deepEqual(by('bitti'), ['hayır:Alfa', 'evet:Beta', '∅:Gama,Delta']);
  assert.deepEqual(by('öncelik'), ['1:Beta', '2:Gama', '3:Alfa', '∅:Delta']);
  assert.deepEqual(by('klasör'), ['Arşiv:Delta', 'Projeler:Alfa,Beta', '∅:Gama']);
  assert.deepEqual(by('değişiklik', rows.slice(0, 2)), ['14.06.2026:Beta', '15.06.2026:Alfa']);
  // Aynı değer farklı yazımla tek grupta toplanır.
  const mixed = [{ path: 'a.md', name: 'a', props: { d: 'Açık' } }, { path: 'b.md', name: 'b', props: { d: 'açık' } }];
  assert.deepEqual(by('d', mixed), ['Açık:a,b']);
});

test('quickFilter görünen sütunlarda arar', () => {
  const cols = ['dosya', 'durum', 'bitiş', 'etiketler'].map(resolveColumn);
  const q = (text) => quickFilter(rows, text, cols).map((r) => r.name).join(' ');
  assert.equal(q(''), 'Alfa Beta Gama Delta');
  assert.equal(q('  '), 'Alfa Beta Gama Delta');
  assert.equal(q('BİTTİ'), 'Beta');
  assert.equal(q('proje alf'), 'Alfa');
  assert.equal(q('20.06.2026'), 'Alfa'); // gösterilen (tr-TR) biçimde aranır
  assert.equal(q('arşiv'), 'Delta');
  assert.equal(q('3'), ''); // öncelik sütunu görünür değil
});

test('runTable boru hattı: filtre, hızlı filtre, sıralama, limit, grup', () => {
  const { spec, errors } = parseSpec('sütunlar: dosya, durum, öncelik\nfiltre: durum var\nsırala: öncelik azalan\nlimit: 2');
  assert.deepEqual(errors, []);
  let res = runTable(spec, rows, { now: NOW });
  assert.deepEqual([res.total, res.matched, res.shown], [3, 3, 2]);
  assert.deepEqual(res.groups.map((g) => g.rows.map((r) => r.name)), [['Alfa', 'Gama']]);
  // Başlığa tıklanarak seçilen sıralama tanımdakinin önüne geçer.
  res = runTable(spec, rows, { sort: [{ col: resolveColumn('dosya'), desc: true }] });
  assert.deepEqual(res.groups[0].rows.map((r) => r.name), ['Gama', 'Beta']);
  res = runTable(spec, rows, { quick: 'be' });
  assert.deepEqual([res.total, res.matched, res.shown], [3, 2, 2]);

  const grouped = parseSpec('grupla: durum\nsırala: dosya').spec;
  res = runTable(grouped, rows);
  assert.deepEqual(res.groups.map((g) => [g.label, g.rows.length]), [['bekliyor', 1], ['Bitti', 1], ['devam', 1], ['', 1]]);
  assert.equal(res.shown, 4);
  assert.deepEqual(runTable(parseSpec('').spec, []).groups, [{ key: null, label: '', rows: [] }]);
});

test('okuma → yazma → okuma tutarlıdır (uçtan uca)', () => {
  let note = '# Başlıksız not\n\nmetin #etiket\n';
  const values = { durum: 'devam', öncelik: 2, bitti: false, bitiş: '2026-06-20', kişiler: ['Ali', 'Veli: usta', '[[Can]]'], 'not': 'a: b # c' };
  for (const [k, v] of Object.entries(values)) note = setProperty(note, k, v);
  assert.deepEqual(readProps(note), { props: values, readonly: [] });
  assert.ok(note.endsWith('---\n# Başlıksız not\n\nmetin #etiket\n'));
  for (const k of Object.keys(values)) note = setProperty(note, k, null);
  assert.equal(note, '---\n---\n# Başlıksız not\n\nmetin #etiket\n');
});

test('başlangıç bloğu hatasız ayrışır', () => {
  const body = STARTER.split('\n').slice(1, -1).join('\n');
  assert.deepEqual(parseSpec(body).errors, []);
  assert.ok(STARTER.startsWith('```tablo\n') && STARTER.endsWith('\n```'));
});

// ---------- İndeks ve kasa (ana süreç tarafı) ----------

test('VaultIndex.tableRows sorguya uyan notların özelliklerini ve sayıları verir', async () => {
  const { VaultIndex } = await import('../electron/vault-index.js');
  const index = new VaultIndex();
  index.setNote('Projeler/Alfa.md', '---\ndurum: devam\nöncelik: 3\ntags: [proje]\neşlem:\n  a: 1\n---\n[[Beta]] [[Beta]] [[Gama]] #iş');
  index.setNote('Projeler/Beta.md', '---\ndurum: bitti\n---\n#proje [[Alfa]]');
  index.setNote('Gama.md', 'düz not [[Alfa]]');
  const all = index.tableRows('', { counts: true });
  assert.deepEqual(all.map((r) => r.path), ['Projeler/Alfa.md', 'Projeler/Beta.md', 'Gama.md']);
  assert.deepEqual(all[0], {
    path: 'Projeler/Alfa.md',
    name: 'Alfa',
    props: { durum: 'devam', öncelik: 3, tags: ['proje'], eşlem: '  a: 1' },
    readonly: ['eşlem'],
    tags: ['proje', 'iş'],
    links: 2,
    backlinks: 2,
  });
  assert.deepEqual(all.map((r) => [r.links, r.backlinks]), [[2, 2], [1, 1], [1, 1]]);
  assert.deepEqual(index.tableRows('tag:proje path:Projeler').map((r) => r.name), ['Alfa', 'Beta']);
  assert.equal('links' in index.tableRows('tag:proje')[0], false);
  assert.deepEqual(index.tableRows('olmayan-sözcük'), []);
  // Not değişince özellikler yeniden okunur.
  index.setNote('Gama.md', '---\ndurum: yeni\n---\n');
  assert.deepEqual(index.tableRows('file:Gama')[0].props, { durum: 'yeni' });
});

test('Vault.tableRows zaman damgalarını ekler; setProperty yalnız frontmatter anahtarını yazar', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { Vault } = await import('../electron/vault.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'defter-tablo-'));
  await fs.writeFile(path.join(root, 'A.md'), '---\r\ndurum: devam # yorum\r\n---\r\n# A\r\n');
  await fs.writeFile(path.join(root, 'B.md'), 'gövde\n');
  const v = await new Vault(root).open({ watch: false });
  try {
    const rows = await v.tableRows('');
    assert.equal(rows.length, 2);
    for (const r of rows) assert.ok(r.mtime > 0 && r.ctime > 0, r.path);

    await v.setProperty('A.md', 'durum', 'bitti');
    assert.equal(await fs.readFile(path.join(root, 'A.md'), 'utf8'), '---\r\ndurum: bitti # yorum\r\n---\r\n# A\r\n');
    await v.setProperty('B.md', 'öncelik', 2);
    await v.setProperty('B.md', 'kişiler', ['Ali', 'Veli']);
    assert.equal(await fs.readFile(path.join(root, 'B.md'), 'utf8'), '---\nöncelik: 2\nkişiler:\n  - Ali\n  - Veli\n---\ngövde\n');
    // İndeks hemen güncellenir.
    assert.deepEqual((await v.tableRows('file:B'))[0].props, { öncelik: 2, kişiler: ['Ali', 'Veli'] });
    await v.setProperty('B.md', 'öncelik', null);
    assert.deepEqual((await v.tableRows('file:B'))[0].props, { kişiler: ['Ali', 'Veli'] });
    await assert.rejects(v.setProperty('B.md', 'x', { a: 1 }), /Geçersiz özellik değeri/);
    await assert.rejects(v.setProperty('B.md', 'x', [['a']]), /Geçersiz özellik değeri/);
    await assert.rejects(v.setProperty('../dışarı.md', 'x', 1), /Geçersiz yol/);
    await assert.rejects(v.setProperty('resim.png', 'x', 1), /Yalnızca notların/);
  } finally {
    await v.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
