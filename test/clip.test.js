// Web sayfası kaydetme: HTML -> Markdown, yazı ayıklama, defter:// doğrulaması, adres denetimi ve sınırlı indirme.
// Sayfalar elle yazılmış örneklerdir; indirme yalnız bu bilgisayardaki geçici sunucuya karşı sınanır.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import zlib from 'node:zlib';
import { decodeHtml, safeFetch } from '../electron/safe-fetch.js';
import { extractPage, pageDate } from '../shared/clip/extract.js';
import { clipNote, freeNotePath, linkFromArgv, localizeImages, parseClipLink, plainToMarkdown, sniffImage } from '../shared/clip/request.js';
import { hasFormatting, htmlToMarkdown, safeFences } from '../shared/html-md.js';
import { decodeEntities, parseHtml } from '../shared/html.js';
import { splitFrontmatter } from '../shared/links.js';
import { checkWebUrl, completeUrl, isPublicAddress } from '../shared/netaddr.js';

test('HTML -> Markdown: biçimler, listeler, tablolar, kod', () => {
  const f = (html, o) => htmlToMarkdown(html, o);
  assert.equal(f('<h2>Baş <em>lık</em></h2><p>a <b>kalın </b>ve <i>eğik</i>, <s>silik</s>, <mark>vurgu</mark><br>yeni satır</p>'), '## Baş *lık*\n\na **kalın** ve *eğik*, ~~silik~~, ==vurgu==\nyeni satır');
  assert.equal(f('<ul><li>a<ul><li>b</li></ul></li><li><input type="checkbox" checked> c</li></ul><ol start="3"><li>x</li><li>y</li></ol>'), '- a\n  - b\n- [x] c\n\n3. x\n4. y');
  assert.equal(f('<table><tr><th>A</th><th>B</th></tr><tr><td>1|2</td><td><a href="/k">k</a></td></tr></table>', { base: 'https://o.com/a' }), '| A | B |\n| --- | --- |\n| 1\\|2 | [k](https://o.com/k) |');
  assert.equal(f('<pre class="language-JS"><code>a\n  ```b</code></pre>'), '````js\na\n  ```b\n````');
  assert.equal(f('<p>&lt;b&gt; [[x]] a_b *c* #etiket</p>'), '\\<b> \\[\\[x]] a_b \\*c\\* \\#etiket');
  assert.equal(f('<a href="javascript:alert(1)">t</a> <a href="vbscript:x">u</a> <a href=" java\nscript:x">v</a><img src="javascript:x">'), 't u v');
  assert.equal(decodeEntities('&amp;&#305;&#x131;&nope;&ccedil;&#0;'), '&ıı&nope;ç\ufffd');
});

test('eklentilerin çalıştırdığı kod bloğu dilleri web içeriğinden geçmez', () => {
  for (const lang of ['dataviewjs', 'dataview', 'tablo', 'templater', 'js-engine']) assert.equal(htmlToMarkdown(`<pre><code class="language-${lang}">x()</code></pre>`), '```\nx()\n```');
  assert.equal(safeFences('```dataviewjs\nx\n```\n> - ~~~ tablo {a}\n```python x\n```'), '```\nx\n```\n> - ~~~\n```python\n```');
  assert.ok(!/`\$=/.test(htmlToMarkdown('<p>a <code>$= dv.x()</code></p>')));
});

test('biçimsiz HTML ayırt edilir (yapıştırma)', () => {
  assert.equal(hasFormatting(parseHtml('<meta charset="utf-8"><span style="color:red">düz</span>')), false);
  assert.equal(hasFormatting(parseHtml('<b style="font-weight:normal"><span>x</span></b>')), false);
  assert.equal(hasFormatting(parseHtml('<p>a <a href="https://x.y">b</a></p>')), true);
  assert.equal(htmlToMarkdown('<b style="font-weight:normal"><p><span style="font-weight:700">k</span> d</p></b>', { styles: true }), '**k** d');
});

const LOREM = 'Bu paragraf, ayıklayıcının asıl yazıyı bulabilmesi için yeterince uzun, virgüllü, düz bir metindir ve birkaç cümle sürer. ';
const ARTICLE = `<!doctype html><html><head><title>Uzun yazı başlığı | Örnek Site</title>
<meta property="og:site_name" content="Örnek Site"><meta property="og:title" content="Uzun yazı başlığı">
<script type="application/ld+json">{"@graph":[{"@type":"NewsArticle","headline":"x","datePublished":"2026-12-20T10:00:00+03:00","author":[{"name":"Ayşe Yılmaz"},{"name":"Can"}]}]}</script></head>
<body><header><nav><a href="/">Ana</a><a href="/b">B</a></nav></header>
<div class="sidebar"><p>${LOREM}</p><ul><li><a href="/1">Bir</a></li></ul></div>
<div class="content"><div class="post-body"><h1>Uzun yazı başlığı</h1><p>${LOREM}</p><p>${LOREM.repeat(2)}<a href="../oku">bağlantı</a></p>
<h2>Alt</h2><figure><img src="data:image/gif;base64,AA" data-src="/img/a (1).jpg" alt="Foto"><figcaption>Açıklama</figcaption></figure><img src="/p.gif" width="1" height="1">
<p>${LOREM}</p><div class="share-buttons"><a href="#">Paylaş</a></div><script>alert(1)</script><div style="display:none">gizli</div></div></div>
<div id="comments"><p>${LOREM.repeat(4)}yorum</p></div><footer>Alt bilgi</footer></body></html>`;

test('asıl yazı ayıklanır; menü, yan sütun, yorum ve betik atılır', () => {
  const p = extractPage(ARTICLE, 'https://www.ornek.com/a/b/c');
  assert.deepEqual([p.title, p.author, p.date, p.site, p.partial], ['Uzun yazı başlığı', 'Ayşe Yılmaz, Can', '2026-12-20', 'Örnek Site', false]);
  assert.ok(p.markdown.startsWith('Bu paragraf'), p.markdown.slice(0, 80));
  assert.ok(p.markdown.includes('[bağlantı](https://www.ornek.com/a/oku)') && p.markdown.includes('## Alt'));
  assert.ok(!/yorum|Paylaş|alert|gizli|Alt bilgi|Bir\]|Ana\]/.test(p.markdown), p.markdown);
  assert.deepEqual(p.images, ['https://www.ornek.com/img/a%20%281%29.jpg']);
  assert.ok(p.markdown.includes('![Foto](https://www.ornek.com/img/a%20%281%29.jpg)'));
});

test('kısa ve bozuk sayfalar çökmez', () => {
  assert.equal(extractPage('', 'https://o.com/').title, 'o.com');
  assert.ok(extractPage('<body><div>kısa <b>metin', 'https://o.com/').markdown.includes('kısa **metin**'));
  assert.equal(extractPage('<base href="javascript:x"><p><a href="k">yazı</a></p>', 'https://o.com/d/').markdown, '[yazı](https://o.com/d/k)');
  assert.equal(extractPage('<script type="application/ld+json">{bozuk</script><title>T</title>', 'https://o.com/').title, 'T');
  const t = Date.now();
  extractPage('<div class="content">'.repeat(30_000) + 'x', 'https://o.com/');
  extractPage(`<div>${`<p>${LOREM}</p>`.repeat(5000)}</div>`, 'https://o.com/');
  assert.ok(Date.now() - t < 15_000);
  assert.deepEqual(['2026-13-01', 'December 5, 2026', 'dün', '2026'].map(pageDate).slice(0, 3), ['', '2026-12-05', '']);
});

test('defter://clip: yalnız geçerli http/https adresleri; metin temizlenir ve kaçışlanır', () => {
  const link = (o) => 'defter://clip?' + new URLSearchParams(o);
  assert.deepEqual(parseClipLink(link({ url: 'https://o.com/a?b=1&c', title: ' Baş\u202e\nlık ', text: 'a\u0000b' })), { url: 'https://o.com/a?b=1&c', title: 'Baş lık', text: 'ab' });
  assert.equal(parseClipLink('defter://clip/?url=https%3A%2F%2Fo.com')?.url, 'https://o.com/');
  for (const bad of [
    null, 5, '', 'https://clip?url=https://o.com', 'defter://open?url=https://o.com', 'defter://clip', 'defter://clip/x?url=https://o.com', 'defter://clip?url=file:///etc/passwd', 'defter://clip?url=javascript:alert(1)',
    'defter://clip?url=https://u:p@o.com', 'defter://clip?url=o.com', link({ url: 'https://o.com', text: 'x'.repeat(70_000) }), link({ url: 'https://o.com/' + 'x'.repeat(5000) }),
  ]) assert.equal(parseClipLink(bad), null, String(bad).slice(0, 60));
  assert.equal(parseClipLink(link({ url: 'https://o.com', text: 'x'.repeat(30_000) })).text.length, 20_000);
  assert.equal(linkFromArgv(['app', '--flag', '--', 'defter://clip?url=x']), 'defter://clip?url=x');
  assert.equal(linkFromArgv(undefined), null);
  const md = plainToMarkdown('# b\n- x\n1. y\n```dataviewjs\n[[Gizli]] ![[x]] <b>\n---\n> a');
  assert.ok(!/^(?:#|-|1\.|```|>|---)/m.test(md) && !md.includes('[[') && !/(^|[^\\])</.test(md), md);
});

test('not kurulumu, yollar, görseller', () => {
  const note = clipNote({ title: 'A: "b"\n---', url: 'https://o.com', author: 'X\ny: z', date: '2026-12-20', site: 'o', tags: ['web', '#web', 'iş notu'], saved: '2026-12-22', markdown: 'm\n' });
  const { data, body } = splitFrontmatter(note);
  assert.deepEqual({ ...data }, { kaynak: 'https://o.com', site: 'o', yazar: 'X y: z', tarih: '2026-12-20', kaydedilme: '2026-12-22', tags: ['web', 'iş-notu'] });
  assert.ok(body.startsWith('# A: "b"') && body.endsWith('\n\nm\n'));
  assert.equal(freeNotePath('../Web/.gizli', 'a/b?', (p) => p === 'Web/x'), '-/Web/gizli/a-b.md'.replace('-/', freeNotePath('..', 'x', () => false).split('/')[0] + '/'));
  assert.equal(freeNotePath('', 'x', (p) => p === 'x.md'), 'x 2.md');
  assert.equal(localizeImages('![a](https://o.com/a.png) ![b](https://o.com/b.png)', new Map([['https://o.com/a.png', 'Ekler/a 1.png']])), '![[a 1.png]] ![b](https://o.com/b.png)');
  assert.equal(sniffImage(Buffer.from([0x89, 0x50, 0x4e, 0x47])), 'png');
  for (const s of ['<svg onload=x>', '<html>', 'MZ', '']) assert.equal(sniffImage(Buffer.from(s)), null);
});

test('yerel, özel ve ayrılmış adresler reddedilir', () => {
  for (const a of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a00:1450:4001::200e', '::ffff:8.8.8.8', '64:ff9b::808:808']) assert.ok(isPublicAddress(a), a);
  for (const a of [
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '127.9.9.9', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '192.0.2.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', 'fe80::1%eth0', 'fc00::1', 'fd12::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', '2001::1', '', 'localhost', '1.2.3', '1:2', ':::', '1::2::3',
  ]) assert.ok(!isPublicAddress(a), a);
  assert.ok(checkWebUrl('ftp://o.com').error && checkWebUrl('file:///x').error && checkWebUrl('https://a:b@o.com').error && checkWebUrl('x').error && checkWebUrl('https://o.com').url);
  assert.deepEqual(['ornek.com/a', 'https://o.com', 'ornek.com:8080/x', 'javascript:x', 'merhaba'].map(completeUrl), ['https://ornek.com/a', 'https://o.com', 'https://ornek.com:8080/x', 'javascript:x', 'merhaba']);
});

let server;
let port;
let hits = [];
before(async () => {
  server = http.createServer((req, res) => {
    hits.push({ url: req.url, headers: req.headers });
    const send = (code, headers, body) => (res.writeHead(code, headers), res.end(body));
    const html = { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'a=b' };
    if (req.url === '/ok') send(200, html, 'merhaba');
    else if (req.url === '/gzip') send(200, { ...html, 'content-encoding': 'gzip' }, zlib.gzipSync('sıkışık'));
    else if (req.url === '/bomb') send(200, { ...html, 'content-encoding': 'gzip' }, zlib.gzipSync(Buffer.alloc(8e6)));
    else if (req.url === '/big') send(200, html, Buffer.alloc(3e6));
    else if (req.url === '/redirect') send(302, { location: '/ok' }, '');
    else if (req.url === '/loop') send(302, { location: '/loop' }, '');
    else if (req.url === '/to-file') send(302, { location: 'file:///etc/passwd' }, '');
    else if (req.url === '/to-local') send(302, { location: `http://127.0.0.2:${port}/ok` }, '');
    else if (req.url === '/to-meta') send(302, { location: 'http://169.254.169.254/latest' }, '');
    else if (req.url === '/pdf') send(200, { 'content-type': 'application/pdf' }, 'x');
    else if (req.url === '/slow') res.writeHead(200, html), res.write('x');
    else send(404, html, '');
  });
  await new Promise((r) => server.listen(0, '0.0.0.0', r));
  port = server.address().port;
});
after(() => (server.closeAllConnections(), server.close()));

test('indirme: sınırlar, yönlendirmeler, çerezsizlik', async () => {
  const base = `http://127.0.0.1:${port}`;
  const get = (p, o = {}) => safeFetch(base + p, { allowHost: `127.0.0.1:${port}`, maxBytes: 1e6, ...o });
  assert.equal((await get('/ok')).bytes.toString(), 'merhaba');
  assert.equal((await get('/gzip')).bytes.toString(), 'sıkışık');
  const r = await get('/redirect');
  assert.deepEqual([r.url, r.type, r.charset], [base + '/ok', 'text/html', 'utf-8']);
  hits = [];
  await get('/ok');
  assert.deepEqual([hits[0].headers.cookie, hits[0].headers.referer, hits[0].headers.authorization], [undefined, undefined, undefined]);
  await assert.rejects(get('/bomb'), /çok büyük/);
  await assert.rejects(get('/big'), /çok büyük/);
  await assert.rejects(get('/loop'), /yönlendirme/);
  await assert.rejects(get('/to-file'), /Yalnız http/);
  await assert.rejects(get('/to-meta'), /yerel ağda/);
  await assert.rejects(get('/yok'), /404/);
  await assert.rejects(get('/pdf', { acceptType: (t) => t === 'text/html' }), /web sayfası değil/);
  await assert.rejects(get('/slow', { timeout: 300 }), /zamanında/);
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 100);
  await assert.rejects(get('/slow', { signal: ctrl.signal }), /İptal/);
});

test('indirme: bu bilgisayara ve yerel ağa istek gitmez (yazılı IP, DNS, yönlendirme, başka bağlantı noktası)', async () => {
  hits = [];
  for (const u of [`http://127.0.0.1:${port}/ok`, `http://localhost:${port}/ok`, `http://2130706433:${port}/ok`, `http://0x7f.1:${port}/ok`, `http://[::1]:${port}/ok`, `http://[::ffff:127.0.0.1]:${port}/ok`, `http://0.0.0.0:${port}/ok`]) {
    await assert.rejects(safeFetch(u), /yerel ağda/, u);
  }
  // Adı yerel IP'ye çözülen alan adı; yanıtlardan yalnız biri yerel olsa da reddedilir.
  const lookup = (...ips) => (_n, _o, cb) => cb(null, ips.map((address) => ({ address, family: 4 })));
  await assert.rejects(safeFetch(`http://ornek.test:${port}/ok`, { lookup: lookup('127.0.0.1') }), /yerel ağda/);
  await assert.rejects(safeFetch(`http://ornek.test:${port}/ok`, { lookup: lookup('8.8.8.8', '10.0.0.1') }), /yerel ağda/);
  assert.equal(hits.length, 0);
  // Sınama izni yalnız tam eşleşen ip:port içindir; yönlendirme başka yerel adrese gidemez.
  await assert.rejects(safeFetch(`http://127.0.0.1:${port}/to-local`, { allowHost: `127.0.0.1:${port}` }), /yerel ağda/);
  await assert.rejects(safeFetch(`http://127.0.0.1:${port}/ok`, { allowHost: '127.0.0.1:1' }), /yerel ağda/);
  assert.deepEqual(hits.map((h) => h.url), ['/to-local']);
});

test('karakter kümesi: üstbilgi, BOM, meta', () => {
  assert.equal(decodeHtml(Buffer.from([0xfe, 0xfd]), 'iso-8859-9'), 'şı');
  assert.equal(decodeHtml(Buffer.concat([Buffer.from('<meta charset="windows-1254">'), Buffer.from([0xfe])])).slice(-1), 'ş');
  assert.equal(decodeHtml(Buffer.from('ş'), 'uydurma'), 'ş');
});
