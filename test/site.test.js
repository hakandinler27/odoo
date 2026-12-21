import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { inspectFolder, SiteWriter } from '../electron/site.js';
import { fold } from '../shared/links.js';
import {
  buildNav,
  buildSearchIndex,
  createAssetPlanner,
  findAnchor,
  folderState,
  guessHome,
  isInside,
  katexCss,
  MARKER,
  markerHeader,
  markerLine,
  noteAnchors,
  parseHref,
  parseMarker,
  pickCss,
  planSite,
  planTags,
  publishFlag,
  relativeHref,
  rootPrefix,
  safeRelPath,
  searchSite,
  selectNotes,
  siteLink,
  slugify,
} from '../shared/site.js';

// ---------- Adresler ----------

test('slugify: Türkçe harfler sadeleşir, ayraçlar tire olur', () => {
  assert.equal(slugify('Defter Projesi'), 'defter-projesi');
  assert.equal(slugify('Çalışma Günlüğü (2026)'), 'calisma-gunlugu-2026');
  assert.equal(slugify('IŞIK ve İğne'), 'isik-ve-igne');
  assert.equal(slugify('Öğüt_şiir.v2'), 'ogut-siir-v2');
  assert.equal(slugify('  --a  b--  '), 'a-b');
  assert.equal(slugify('Café déjà vu'), 'cafe-deja-vu');
});

test('slugify: asla boş, noktalı ya da yol ayraçlı bir ad üretmez', () => {
  assert.equal(slugify(''), 'not');
  assert.equal(slugify('...'), 'not');
  assert.equal(slugify('..'), 'not');
  assert.equal(slugify('???', 'dosya'), 'dosya');
  assert.equal(slugify('../../etc/passwd'), 'etc-passwd');
  assert.equal(slugify('a\\b/c'), 'a-b-c');
  assert.equal(slugify('CON'), 'con-1');
  assert.equal(slugify('nul'), 'nul-1');
  assert.equal(slugify('Заметка 日本語'), 'заметка-日本語'); // Latin dışı yazılar korunur, bağlantıda yüzde kodlanır.
  assert.equal([...slugify('x'.repeat(300))].length, 80);
  for (const name of ['.', '..', '/', '\\', '%2e%2e', 'a/../b', '\u0000', '<script>']) {
    assert.match(slugify(name), /^[\p{L}\p{N}]+(-[\p{L}\p{N}]+)*$/u, name);
  }
});

test('planSite: klasör yapısı korunur, ana sayfa kökteki index.html olur', () => {
  const { pages, dirs } = planSite(['Ana.md', 'Projeler/Defter Projesi.md', 'Projeler/Alt/Şema.md', 'İşler/İş A.md'], { home: 'Ana.md' });
  assert.equal(pages.get('Ana.md'), 'index.html');
  assert.equal(pages.get('Projeler/Defter Projesi.md'), 'projeler/defter-projesi.html');
  assert.equal(pages.get('Projeler/Alt/Şema.md'), 'projeler/alt/sema.html');
  assert.equal(pages.get('İşler/İş A.md'), 'isler/is-a.html');
  assert.deepEqual([...dirs], [['', ''], ['Projeler', 'projeler'], ['Projeler/Alt', 'projeler/alt'], ['İşler', 'isler']]);
});

test('planSite: çakışan adlar numaralanır, ayrılmış adlar kullanılmaz', () => {
  const { pages, dirs } = planSite([
    'Not.md', 'not.md', 'NOT!.md', // aynı adrese düşen üç not
    'index.md', 'Graf.md', 'assets/a.md', 'Etiketler/b.md', // sitenin kendi adları
    'Klasör/index.md', 'Klasör/x.md', 'klasor/x.md', // aynı adrese düşen iki klasör
  ]);
  const outs = [...pages.values()];
  assert.equal(new Set(outs).size, outs.length, 'her notun adresi ayrı');
  assert.deepEqual([pages.get('NOT!.md'), pages.get('Not.md'), pages.get('not.md')].sort(), ['not-2.html', 'not-3.html', 'not.html']);
  assert.equal(pages.get('index.md'), 'index-2.html');
  assert.equal(pages.get('Graf.md'), 'graf-2.html');
  assert.equal(dirs.get('assets'), 'assets-2');
  assert.equal(dirs.get('Etiketler'), 'etiketler-2');
  assert.equal(pages.get('Klasör/index.md'), 'klasor/index-2.html'); // klasör dizini için ayrılmış
  assert.notEqual(dirs.get('Klasör'), dirs.get('klasor'));
  assert.ok(!outs.includes('index.html'), 'ana sayfa notu seçilmediyse index.html dizine kalır');
});

test('planSite: not yollarındaki `..` çıktı yoluna taşınmaz', () => {
  const { pages } = planSite(['../../dışarı.md', 'a/../../b.md', '/kök.md', 'x/./y.md', '..md'], { home: null });
  for (const out of pages.values()) {
    assert.ok(safeRelPath(out), out);
    assert.ok(!out.split('/').includes('..'), out);
    assert.ok(!out.startsWith('/'), out);
  }
});

test('planSite: bir not eklemek öteki adresleri değiştirmez', () => {
  const before = planSite(['a/Bir.md', 'b/İki.md'], { home: null }).pages;
  const after = planSite(['a/Bir.md', 'a/Yeni.md', 'b/İki.md', 'c/Üç.md'], { home: null }).pages;
  for (const [p, out] of before) assert.equal(after.get(p), out);
});

test('createAssetPlanner: ekler assets/media altına, çakışmadan', () => {
  const plan = createAssetPlanner();
  assert.equal(plan('img/Şema 1.PNG'), 'assets/media/img/sema-1.png');
  assert.equal(plan('img/Şema 1.PNG'), 'assets/media/img/sema-1.png');
  assert.equal(plan('img/sema-1.png'), 'assets/media/img/sema-1-2.png');
  assert.equal(plan('klip.webm'), 'assets/media/klip.webm');
  assert.equal(plan('../../etc/passwd.png'), 'assets/media/not/not/etc/passwd.png'.replace(/not/g, 'klasor'));
  assert.ok(safeRelPath(plan('a/b/..hidden.exe?.pdf')));
});

test('planTags: iç içe etiketler tek dosya adı olur', () => {
  const tags = planTags(['proje/defter', 'proje', 'giriş', 'index', 'proje-defter']);
  assert.equal(tags.get('proje'), 'etiketler/proje.html');
  assert.equal(tags.get('giriş'), 'etiketler/giris.html');
  assert.equal(tags.get('index'), 'etiketler/index-2.html');
  assert.equal(new Set(tags.values()).size, 5);
});

test('relativeHref: kökten başlamayan, yüzde kodlu göreli bağlantılar', () => {
  assert.equal(relativeHref('index.html', 'projeler/defter-projesi.html'), 'projeler/defter-projesi.html');
  assert.equal(relativeHref('projeler/defter-projesi.html', 'index.html'), '../index.html');
  assert.equal(relativeHref('a/b/c.html', 'a/d.html'), '../d.html');
  assert.equal(relativeHref('a/b/c.html', 'a/b/e.html'), 'e.html');
  assert.equal(relativeHref('a/b.html', 'x/y/z.html', 'bölüm a'), '../x/y/z.html#b%C3%B6l%C3%BCm%20a');
  assert.equal(relativeHref('a/b.html', 'a/b.html', 'bolum'), '#bolum');
  assert.equal(relativeHref('a/b.html', 'a/b.html'), 'b.html');
  assert.equal(relativeHref('index.html', 'заметка/日本語.html'), '%D0%B7%D0%B0%D0%BC%D0%B5%D1%82%D0%BA%D0%B0/%E6%97%A5%E6%9C%AC%E8%AA%9E.html');
  assert.equal(rootPrefix('index.html'), '');
  assert.equal(rootPrefix('a/b/c.html'), '../../');
});

// ---------- Yol güvenliği ----------

test('safeRelPath: yalnız aşağı inen temiz yollar geçer', () => {
  for (const ok of ['index.html', 'a/b/c.html', 'assets/fonts/KaTeX_Main-Regular.woff2', '.nojekyll', 'заметка/日本語.html', 'a b/c.html']) {
    assert.equal(safeRelPath(ok), ok);
  }
  const bad = [
    '', '.', '..', '../x', 'a/../b', 'a/./b', 'a//b', '/etc/passwd', 'a/', '/a', 'C:/x', 'C:\\x', 'a\\b', '..\\x',
    'a/b\u0000.html', 'a\n.html', 'x?.html', 'x*.html', 'a<b', 'a|b', 'a"b', 'a:b',
    'x./y', 'x /y', ' x/y', 'con', 'a/NUL.txt', 'com1.html',
    MARKER, 'a/' + MARKER, MARKER.toUpperCase(),
    'a'.repeat(1001), 'ş'.repeat(201),
    null, undefined, 42, {}, ['a'],
  ];
  for (const rel of bad) assert.equal(safeRelPath(rel), null, JSON.stringify(rel));
});

test('isInside: yalnız kökün kendisi ve altı', () => {
  assert.ok(isInside('/site', '/site'));
  assert.ok(isInside('/site', '/site/a/b.html'));
  assert.ok(!isInside('/site', '/site-2/a.html'));
  assert.ok(!isInside('/site', '/sit'));
  assert.ok(!isInside('/site', '/'));
  assert.ok(isInside('C:\\site', 'C:\\site\\a.html', '\\'));
  assert.ok(!isInside('C:\\site', 'C:\\site2\\a.html', '\\'));
  assert.ok(!isInside('', '/x'));
});

// ---------- Not seçimi ----------

test('publishFlag: publish / yayınla anahtarı, Türkçe değerler', () => {
  assert.equal(publishFlag({ publish: true }), true);
  assert.equal(publishFlag({ Publish: false }), false);
  assert.equal(publishFlag({ yayınla: 'evet' }), true);
  assert.equal(publishFlag({ YAYINLA: 'Hayır' }), false);
  assert.equal(publishFlag({ yayinla: 'true' }), true);
  assert.equal(publishFlag({ publish: 'belki' }), null);
  assert.equal(publishFlag({ durum: 'açık' }), null);
  assert.equal(publishFlag({}), null);
  assert.equal(publishFlag(null), null);
});

test('selectNotes: kapsamlar ve publish: false', () => {
  const notes = [
    { path: 'Ana.md', publish: null },
    { path: 'Blog/Yazı.md', publish: true },
    { path: 'Blog/Taslak.md', publish: false },
    { path: 'Blogcu/Öteki.md', publish: null },
    { path: 'Gizli.md', publish: false },
    { path: 'resim.png', publish: null },
  ];
  assert.deepEqual(selectNotes(notes, { kind: 'all' }), ['Ana.md', 'Blog/Yazı.md', 'Blogcu/Öteki.md']);
  assert.deepEqual(selectNotes(notes, { kind: 'folder', folder: 'Blog' }), ['Blog/Yazı.md']);
  assert.deepEqual(selectNotes(notes, { kind: 'folder', folder: '/Blog/' }), ['Blog/Yazı.md']);
  assert.deepEqual(selectNotes(notes, { kind: 'folder', folder: '' }), ['Ana.md', 'Blog/Yazı.md', 'Blogcu/Öteki.md']);
  assert.deepEqual(selectNotes(notes, { kind: 'flag' }), ['Blog/Yazı.md']);
  // Aramaya uysa bile publish: false olan not çıkmaz.
  assert.deepEqual(selectNotes(notes, { kind: 'query', matches: ['Gizli.md', 'Ana.md', 'yok.md'] }), ['Ana.md']);
  assert.deepEqual(selectNotes(notes, { kind: 'query' }), []);
});

test('guessHome: tanıdık adlar, kökteki önce', () => {
  assert.equal(guessHome(['Zeta.md', 'Alt/Ana.md', 'Ana.md']), 'Ana.md');
  assert.equal(guessHome(['b.md', 'a/README.md']), 'a/README.md');
  assert.equal(guessHome(['Giriş.md', 'x.md']), 'Giriş.md');
  assert.equal(guessHome(['k/b.md', 'c.md']), 'c.md');
  assert.equal(guessHome([]), null);
});

// ---------- Bağlantılar ----------

const NOTE = ['---', 'tags: [x]', '---', '# Başlık Bir', '', 'Paragraf ^p1', '', '## Bölüm A', '%%', '## Gizli Başlık', '%%', '- öğe ^oge', '', '## Bölüm A', '', 'son'].join('\n');

test('noteAnchors: başlık kimlikleri benzersiz, yorumdaki başlık yok', () => {
  const a = noteAnchors(NOTE);
  assert.deepEqual(a.headings.map((h) => [h.text, h.id, h.line]), [['Başlık Bir', 'baslik-bir', 3], ['Bölüm A', 'bolum-a', 7], ['Bölüm A', 'bolum-a-2', 13]]);
  assert.deepEqual(a.blocks, [{ id: 'p1', line: 5, anchor: 'b-p1' }, { id: 'oge', line: 11, anchor: 'b-oge' }]);
  assert.equal(findAnchor(a, 'bölüm a'), 'bolum-a');
  assert.equal(findAnchor(a, 'BAŞLIK BİR'), 'baslik-bir');
  assert.equal(findAnchor(a, '^OGE'), 'b-oge');
  assert.equal(findAnchor(a, 'Gizli Başlık'), null);
  assert.equal(findAnchor(a, ''), null);
  assert.equal(findAnchor(null, 'x'), null);
});

test('parseHref: dış bağlantılar ve not bağlantıları', () => {
  assert.deepEqual(parseHref('https://example.com/a.md'), { external: true });
  assert.deepEqual(parseHref('mailto:a@b.c'), { external: true });
  assert.deepEqual(parseHref('//example.com/x'), { external: true });
  assert.deepEqual(parseHref('Projeler/Defter%20Projesi.md#B%C3%B6l%C3%BCm'), { external: false, target: 'Projeler/Defter Projesi', fragment: 'Bölüm' });
  assert.deepEqual(parseHref('Not'), { external: false, target: 'Not', fragment: '' });
  assert.deepEqual(parseHref('#Başlık'), { external: false, target: '', fragment: 'Başlık' });
});

test('siteLink: sayfa, ek dosya ya da hiç', () => {
  const pages = new Map([['Ana.md', 'index.html'], ['a/Not.md', 'a/not.html']]);
  const site = {
    pages,
    anchorsOf: (p) => (p === 'a/Not.md' ? noteAnchors(NOTE) : noteAnchors('')),
    asset: (p) => (p === 'img/x.png' || p === 'd/belge.pdf' ? 'assets/media/' + p : null),
  };
  assert.deepEqual(siteLink(site, 'a/Not.md', '', 'index.html'), { kind: 'page', path: 'a/Not.md', href: 'a/not.html' });
  assert.equal(siteLink(site, 'a/Not.md', 'Bölüm A', 'index.html').href, 'a/not.html#bolum-a');
  assert.equal(siteLink(site, 'a/Not.md', '^p1', 'a/not.html').href, '#b-p1');
  assert.equal(siteLink(site, 'a/Not.md', 'olmayan başlık', 'index.html').href, 'a/not.html');
  assert.equal(siteLink(site, 'Ana.md', '', 'a/not.html').href, '../index.html');
  // Dışa aktarılmayan not ve çözülemeyen hedef: bağlantı yok.
  assert.deepEqual(siteLink(site, 'Gizli.md', '', 'index.html'), { kind: 'none' });
  assert.deepEqual(siteLink(site, null, '', 'index.html'), { kind: 'none' });
  assert.deepEqual(siteLink(site, 'tuval.canvas', '', 'index.html'), { kind: 'none' });
  assert.deepEqual(siteLink(site, 'img/x.png', '', 'a/not.html'), { kind: 'asset', path: 'img/x.png', href: '../assets/media/img/x.png' });
  assert.equal(siteLink(site, 'd/belge.pdf', 'page=3', 'index.html').href, 'assets/media/d/belge.pdf#page=3');
});

// ---------- İşaret dosyası ----------

test('işaret dosyası: yazılan liste geri okunur, güvensiz yollar atılır', () => {
  const text = markerHeader({ title: 'Site' }) + ['index.html', 'a/b.html', '../dışarı.txt', '/etc/passwd', 'a/b.html', 'C:\\x'].map(markerLine).join('') + '"yarım kal';
  const marker = parseMarker(text);
  assert.equal(marker.meta.title, 'Site');
  assert.deepEqual(marker.files, ['index.html', 'a/b.html']);
  assert.deepEqual(parseMarker(markerHeader()).files, []);
  for (const junk of ['', 'merhaba', '{}', '[]', '{"defter-site":2}', 'null', '"index.html"\n"a.html"']) assert.equal(parseMarker(junk), null, junk);
});

test('folderState: boş, site ya da kapalı', () => {
  assert.equal(folderState([], false), 'empty');
  assert.equal(folderState(['.DS_Store', '.git', 'Thumbs.db'], false), 'empty');
  assert.equal(folderState(['notlar.txt'], false), 'blocked');
  assert.equal(folderState(['.git', 'README.md'], false), 'blocked');
  assert.equal(folderState(['index.html', 'başka.txt'], true), 'site');
});

// ---------- Arama ----------

const INDEX = buildSearchIndex([
  { title: 'İstanbul Gezisi', url: 'gezi/istanbul.html', text: 'Kapalıçarşı   ve\nIŞIK festivali.  Çok güzeldi.' },
  { title: 'Okuma Listesi', url: 'okuma.html', text: 'Bir kitap: İnce Memed. Irmak kenarında okundu.' },
  { title: 'Işık', url: 'isik.html', text: 'Fizik notları' },
]);

test('buildSearchIndex: metin tek satıra iner ve sınırlanır', () => {
  assert.equal(INDEX[0].x, 'Kapalıçarşı ve IŞIK festivali. Çok güzeldi.');
  assert.equal(buildSearchIndex([{ title: 't', url: 'u', text: 'x'.repeat(100) }], 10)[0].x.length, 10);
});

test('searchSite: Türkçe büyük/küçük harfe duyarsız arama', () => {
  assert.deepEqual(searchSite(INDEX, 'ISTANBUL').map((r) => r.u), ['gezi/istanbul.html']);
  assert.deepEqual(searchSite(INDEX, 'istanbul').map((r) => r.u), ['gezi/istanbul.html']);
  assert.deepEqual(searchSite(INDEX, 'kapaliçarşi').map((r) => r.u), ['gezi/istanbul.html']);
  // Başlığı tam eşleşen önce, başlıkta geçen sonra, yalnız metinde geçen en sonda.
  assert.deepEqual(searchSite(INDEX, 'ışık').map((r) => r.u), ['isik.html', 'gezi/istanbul.html']);
  assert.deepEqual(searchSite(INDEX, 'İNCE memed').map((r) => r.u), ['okuma.html']);
  assert.deepEqual(searchSite(INDEX, 'ince istanbul'), []);
  assert.deepEqual(searchSite(INDEX, '   '), []);
  assert.match(searchSite(INDEX, 'ırmak')[0].snippet, /Irmak kenarında/);
});

test('sitedeki betik aynı arama sonuçlarını verir', async () => {
  const source = await fs.readFile(new URL('../src/site/client.js', import.meta.url), 'utf8');
  const context = vm.createContext({});
  vm.runInContext(source, context);
  const client = context.__defterSite;
  for (const s of ['İSTANBUL', 'ISPARTA', 'ıİiI', 'Çağrı ŞÖLEN', 'düz metin']) assert.equal(client.fold(s), fold(s), s);
  for (const q of ['ISTANBUL', 'ışık', 'İNCE memed', 'kitap', 'yok böyle bir şey', '']) {
    assert.deepEqual(JSON.parse(JSON.stringify(client.find(INDEX, q, 20).map(({ score: _s, ...r }) => r))), searchSite(INDEX, q), q);
  }
  // Betik ağdan hiçbir şey yüklemez.
  assert.doesNotMatch(source, /https?:\/\//);
});

// ---------- Gezinme ağacı ve stil ----------

test('buildNav: klasörler ve notlar Türkçe sıralı', () => {
  const { pages, dirs } = planSite(['Çay.md', 'Ana.md', 'Zar.md', 'İşler/İş 10.md', 'İşler/İş 2.md', 'Arşiv/Eski/x.md'], { home: 'Ana.md' });
  const tree = buildNav(pages, dirs);
  assert.deepEqual(tree.notes.map((n) => n.title), ['Ana', 'Çay', 'Zar']);
  assert.deepEqual(tree.dirs.map((d) => [d.name, d.out]), [['Arşiv', 'arsiv'], ['İşler', 'isler']]);
  assert.deepEqual(tree.dirs[1].notes.map((n) => n.title), ['İş 2', 'İş 10']);
  assert.equal(tree.dirs[0].dirs[0].notes[0].out, 'arsiv/eski/x.html');
});

test('pickCss: yalnız okuma görünümü kuralları, tema değişkenleriyle', () => {
  const css = pickCss(`
    /* yorum { } */
    :root { --bg: #111; }
    :root[data-theme='light'] { --bg: #fff; }
    body { overflow: hidden; }
    .markdown h1, .cm-editor h1, #preview h1 { font-size: 2em; }
    .markdown .tag, #tags .tag { color: red; }
    .cm-editor .cm-line.cm-callout { color: blue; }
    .callout-blue, .cm-callout-blue { --c: 1, 2, 3; }
    .embed-edit { opacity: 0; }
    .embed:hover > .embed-edit { opacity: 1; }
    .modal .list { max-height: 1px; }
    :root:not([data-theme='light']) .markdown ins { color: green; }
    .markdown .footnote-flash { animation: footnote-flash 1s; }
    @keyframes footnote-flash { from { opacity: 0; } to { opacity: 1; } }
    @keyframes pop { from { opacity: 0; } }
    @media print { .media-audio, .media-open, .toolbar { display: none; } #app { display: none; } }
    @font-face { font-family: X; src: url(x.woff2); }
    .tableview .tv-chip::after { content: "a, b { c }"; }
  `);
  assert.match(css, /^:root \{ --bg: #111; \}$/m);
  assert.match(css, /^:root\[data-theme='light'\] \{ --bg: #fff; \}$/m);
  assert.match(css, /@media \(prefers-color-scheme: light\) \{\n:root:not\(\[data-theme='dark'\]\) \{ --bg: #fff; \}\n\}/);
  assert.match(css, /^\.markdown h1 \{ font-size: 2em; \}$/m);
  assert.match(css, /^\.markdown \.tag \{ color: red; \}$/m);
  assert.match(css, /^\.callout-blue \{ --c: 1, 2, 3; \}$/m);
  assert.match(css, /@keyframes footnote-flash/);
  assert.match(css, /@media print \{\n\.media-audio, \.media-open \{ display: none; \}\n\}/);
  assert.match(css, /content: "a, b \{ c \}"/);
  for (const gone of ['body', '.cm-', '#tags', '#preview', '#app', 'embed-edit', '.modal', 'ins', 'pop', 'font-face', 'yorum', '.toolbar']) assert.ok(!css.includes(gone), gone);
});

test('katexCss: yalnız yerel woff2 yazı tipleri kalır', () => {
  const css = katexCss('@font-face{font-family:KaTeX_AMS;src:url(fonts/KaTeX_AMS-Regular.woff2) format("woff2"),url(fonts/KaTeX_AMS-Regular.woff) format("woff"),url(fonts/KaTeX_AMS-Regular.ttf) format("truetype");font-weight:400}.katex{font:normal 1.21em KaTeX_Main}');
  assert.equal(css, '@font-face{font-family:KaTeX_AMS;src:url(fonts/KaTeX_AMS-Regular.woff2) format("woff2");font-weight:400}.katex{font:normal 1.21em KaTeX_Main}');
});

// ---------- Dosya yazma (electron/site.js) ----------

const tmp = (t) => {
  const made = fs.mkdtemp(path.join(os.tmpdir(), 'defter-site-'));
  t.after(async () => fs.rm(await made, { recursive: true, force: true }));
  return made;
};
const list = async (dir, base = dir) => {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await list(p, base)));
    else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out.sort();
};

test('SiteWriter: boş klasöre yazar, işaret dosyası yazılanları listeler', async (t) => {
  const dir = await tmp(t);
  assert.equal((await inspectFolder(dir)).state, 'empty');
  const w = new SiteWriter(dir);
  assert.deepEqual(await w.begin({ title: 'Deneme' }), { removed: 0 });
  await w.write('index.html', '<p>ana</p>');
  await w.write('a/b/c.html', 'c');
  await w.write('assets/x.bin', new Uint8Array([1, 2, 3]));
  await w.write('index.html', '<p>ana 2</p>'); // aynı oturumda yeniden yazılabilir
  assert.deepEqual(await w.finish(), { dir, files: 3 });
  assert.deepEqual(await list(dir), [MARKER, 'a/b/c.html', 'assets/x.bin', 'index.html']);
  assert.equal(await fs.readFile(path.join(dir, 'index.html'), 'utf8'), '<p>ana 2</p>');
  const marker = parseMarker(await fs.readFile(path.join(dir, MARKER), 'utf8'));
  assert.deepEqual(marker.files, ['a/b/c.html', 'assets/x.bin', 'index.html']);
  assert.equal(marker.meta.title, 'Deneme');
  assert.equal(marker.meta.complete, true);
  assert.equal((await inspectFolder(dir)).state, 'site');
});

test('SiteWriter: klasörün dışına çıkan hiçbir yol yazılmaz', async (t) => {
  const parent = await tmp(t);
  const dir = path.join(parent, 'site');
  await fs.mkdir(dir);
  await fs.writeFile(path.join(parent, 'dışarıda.txt'), 'dokunma');
  const w = new SiteWriter(dir);
  await w.begin();
  for (const rel of ['../dışarıda.txt', '../yeni.txt', 'a/../../yeni.txt', '/tmp/defter-kaçak.txt', path.join(parent, 'yeni.txt'), 'a\\..\\..\\x', '..', '.', '', MARKER, 'a/' + MARKER, null, 42]) {
    await assert.rejects(w.write(rel, 'x'), /Geçersiz çıktı yolu/, JSON.stringify(rel));
    await assert.rejects(w.copy(path.join(parent, 'dışarıda.txt'), rel), /Geçersiz çıktı yolu/, JSON.stringify(rel));
  }
  await w.finish();
  assert.deepEqual(await list(parent), ['dışarıda.txt', 'site/' + MARKER]);
  assert.equal(await fs.readFile(path.join(parent, 'dışarıda.txt'), 'utf8'), 'dokunma');
});

test('SiteWriter: sembolik bağ üzerinden dışarı yazmaz', async (t) => {
  const parent = await tmp(t);
  const dir = path.join(parent, 'site');
  const outside = path.join(parent, 'dışarı');
  await fs.mkdir(dir);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(dir, MARKER), markerHeader() + markerLine('bağ/eski.html'));
  await fs.writeFile(path.join(outside, 'eski.html'), 'dokunma');
  await fs.symlink(outside, path.join(dir, 'bağ'), 'dir');
  const w = new SiteWriter(dir);
  await assert.rejects(w.begin(), /sembolik bağ/); // işaret dosyası bağın ardındaki dosyayı gösteriyor: silinmez
  assert.equal(await fs.readFile(path.join(outside, 'eski.html'), 'utf8'), 'dokunma');
  await fs.writeFile(path.join(dir, MARKER), markerHeader());
  const w2 = new SiteWriter(dir);
  await w2.begin();
  await assert.rejects(w2.write('bağ/yeni.html', 'x'), /sembolik bağ/);
  await w2.finish();
  assert.deepEqual(await fs.readdir(outside), ['eski.html']);
});

test('SiteWriter: boş olmayan, işaretsiz klasöre yazmaz', async (t) => {
  const dir = await tmp(t);
  await fs.writeFile(path.join(dir, 'belgem.txt'), 'önemli');
  assert.equal((await inspectFolder(dir)).state, 'blocked');
  await assert.rejects(new SiteWriter(dir).begin(), /boş değil/);
  // Geçersiz bir işaret dosyası da klasörü açmaz.
  await fs.writeFile(path.join(dir, MARKER), 'rastgele');
  assert.equal((await inspectFolder(dir)).state, 'blocked');
  await assert.rejects(new SiteWriter(dir).begin(), /boş değil/);
  assert.deepEqual(await list(dir), [MARKER, 'belgem.txt']);
  assert.equal(await fs.readFile(path.join(dir, 'belgem.txt'), 'utf8'), 'önemli');
});

test('SiteWriter: yeniden dışa aktarma yalnız önceki listeyi siler', async (t) => {
  const dir = await tmp(t);
  const first = new SiteWriter(dir);
  await first.begin();
  await first.write('index.html', '1');
  await first.write('silinen/not.html', '1');
  await first.write('kalan/not.html', '1');
  await first.finish();
  // Kullanıcının sonradan koyduğu dosyalar.
  await fs.writeFile(path.join(dir, 'CNAME'), 'ornek.org');
  await fs.writeFile(path.join(dir, 'kalan', 'benim.txt'), 'benim');

  const second = new SiteWriter(dir);
  assert.deepEqual(await second.begin(), { removed: 3 });
  assert.deepEqual(await list(dir), [MARKER, 'CNAME', 'kalan/benim.txt'], 'boşalan dizin gider, içinde yabancı dosya olan kalır');
  await second.write('index.html', '2');
  // Listede olmayan (kullanıcıya ait) dosyanın üzerine yazılmaz.
  await assert.rejects(second.write('CNAME', 'x'), /siteye ait olmayan/);
  await assert.rejects(second.write('kalan/benim.txt', 'x'), /siteye ait olmayan/);
  await second.finish();
  assert.deepEqual(await list(dir), [MARKER, 'CNAME', 'index.html', 'kalan/benim.txt']);
  assert.equal(await fs.readFile(path.join(dir, 'CNAME'), 'utf8'), 'ornek.org');
  assert.equal(await fs.readFile(path.join(dir, 'kalan', 'benim.txt'), 'utf8'), 'benim');
  assert.deepEqual(parseMarker(await fs.readFile(path.join(dir, MARKER), 'utf8')).files, ['index.html']);
});

test('SiteWriter: yarıda kalan dışa aktarmanın dosyaları da listededir', async (t) => {
  const dir = await tmp(t);
  const w = new SiteWriter(dir);
  await w.begin();
  await w.write('a.html', 'a');
  await w.write('b/c.html', 'c');
  // finish() çağrılmadan (çökme): işaret dosyası o ana dek yazılanları içerir.
  const marker = parseMarker(await fs.readFile(path.join(dir, MARKER), 'utf8'));
  assert.deepEqual(marker.files, ['a.html', 'b/c.html']);
  assert.equal(marker.meta.complete, false);
  await w.handle.close();
  const next = new SiteWriter(dir);
  assert.deepEqual(await next.begin(), { removed: 2 });
  await next.finish();
  assert.deepEqual(await list(dir), [MARKER]);
});

test('SiteWriter: copy kaynak dosyayı kopyalar, var olanın üzerine yazmaz', async (t) => {
  const parent = await tmp(t);
  const dir = path.join(parent, 'site');
  await fs.writeFile(path.join(parent, 'kaynak.png'), 'png');
  const w = new SiteWriter(dir); // klasör yoksa oluşturulur
  await w.begin();
  await w.copy(path.join(parent, 'kaynak.png'), 'assets/media/kaynak.png');
  await w.finish();
  assert.equal(await fs.readFile(path.join(dir, 'assets/media/kaynak.png'), 'utf8'), 'png');
  await assert.rejects(new SiteWriter(dir).write('x.html', 'x'), /başlatılmadı/);
});
