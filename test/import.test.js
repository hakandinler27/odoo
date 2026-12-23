// İçe aktarıcılar. Bütün örnekler belgelenmiş biçimlere göre elle kurulmuştur (gerçek kullanıcı dışa aktarması değildir).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { MemoryFs } from '../shared/core/fs.js';
import { untar } from '../shared/core/tar.js';
import { unzip, zip } from '../shared/core/zip.js';
import { parseCsv } from '../shared/import/csv.js';
import { commitStage, detectFormat, freeTarget, runImport } from '../shared/import/index.js';
import { journalTitle } from '../shared/import/logseq.js';
import { md5 } from '../shared/import/md5.js';
import { columnReader, notionDate, propKeys } from '../shared/import/notion.js';
import { checkPath, openSources } from '../shared/import/sources.js';
import { cleanFileName, cleanName, cleanTag, frontmatter, rewriteMdLinks } from '../shared/import/util.js';
import { setLang } from '../shared/i18n.js';
import { splitFrontmatter } from '../shared/links.js';
import { parseSpec } from '../shared/table-view.js';

process.env.TZ = 'UTC';
const enc = (s) => new TextEncoder().encode(s);
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const id = (n) => String(n).repeat(32).slice(0, 32);

const entry = (path, data) => {
  const bytes = typeof data === 'string' ? enc(data) : data;
  return { path, size: bytes.length, mtime: 1e12, picked: true, read: async () => bytes };
};
const files = (tree) => Object.entries(tree).map(([p, d]) => entry(p, d));
const zipOf = (tree) => zip(Object.entries(tree).map(([path, d]) => ({ path, bytes: typeof d === 'string' ? enc(d) : d })));

function tar(tree, { pax = false } = {}) {
  const blocks = [];
  const add = (name, bytes, type) => {
    const h = new Uint8Array(512);
    const put = (at, s) => h.set(enc(s), at);
    put(0, name);
    put(100, '0000644\0');
    put(124, bytes.length.toString(8).padStart(11, '0') + ' ');
    put(136, '00000000000 ');
    put(148, '        ');
    put(156, type);
    put(257, 'ustar\0' + '00');
    put(148, h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ');
    blocks.push(h, bytes, new Uint8Array((512 - (bytes.length % 512)) % 512));
  };
  for (const [path, d] of Object.entries(tree)) {
    const bytes = typeof d === 'string' ? enc(d) : d;
    if (pax) {
      const body = ` path=${path}\n`;
      let n = enc(body).length + 1;
      while (String(n).length + enc(body).length !== n) n = String(n).length + enc(body).length;
      add('PaxHeader', enc(n + body), 'x');
    }
    add(pax ? 'kisa' : path, bytes, '0');
  }
  blocks.push(new Uint8Array(1024));
  return Uint8Array.from(Buffer.concat(blocks));
}

/** İçe aktarmayı gerçek yazmayla çalıştırır; ayrıca önizlemenin aynı sayıları verdiğini denetler. */
async function run(inputs, opts = {}) {
  const fs = new MemoryFs();
  const base = { inputs, target: 'Hedef', existing: [], ...opts };
  const preview = await runImport(base);
  const result = await runImport({ ...base, fs, stage: '.trash/gecici' });
  assert.deepEqual([preview.notes, preview.attachments, preview.format], [result.notes, result.attachments, result.format]);
  await commitStage(fs, '.trash/gecici', 'Hedef');
  const out = {};
  for (const p of fs.files.keys()) {
    assert.ok(p.startsWith('Hedef/'), p);
    out[p.slice(6)] = /\.md$/.test(p) ? await fs.readText(p) : await fs.readBytes(p);
  }
  return { out, result, report: out['İçe aktarma raporu.md'] };
}

test('adlar ve yollar güvenli hale gelir', () => {
  assert.equal(cleanName('../../etc/passwd'), '-..-etc-passwd');
  assert.equal(cleanName('a/b:c*?"<>|#^[x]'), 'a-b-c - x');
  assert.equal(cleanName('CON'), '_CON');
  assert.equal(cleanName('...'), 'Adsız');
  assert.equal(cleanName('.obsidian'), 'obsidian');
  assert.equal(cleanName('ad\u202egnp.exe'), 'adgnp.exe');
  assert.ok(Buffer.byteLength(cleanFileName('ş'.repeat(400) + '.PNG')) < 200);
  assert.ok(cleanFileName('ş'.repeat(400) + '.PNG').endsWith('.png'));
  assert.equal(cleanTag('#iş listesi / özel!'), 'iş-listesi-/-özel');
  assert.deepEqual(checkPath('a/../../b.md'), { problem: 'unsafe' });
  assert.deepEqual(checkPath('/etc/passwd'), { problem: 'unsafe' });
  assert.deepEqual(checkPath('C:\\x.md'), { problem: 'unsafe' });
  assert.deepEqual(checkPath('k/.obsidian/plugins/x/main.js'), { problem: 'hidden' });
  assert.deepEqual(checkPath('a\\b.md'), { path: 'a/b.md' });
});

test('md5, csv, tar, frontmatter', async () => {
  for (const n of [0, 55, 56, 64, 1000]) {
    const b = new Uint8Array(n).map((_, i) => i * 7);
    assert.equal(md5(b), createHash('md5').update(b).digest('hex'));
  }
  assert.deepEqual(parseCsv('\ufeffA,B\r\n"x, ""y""\nz",2\r\n\r\nson,'), [['A', 'B'], ['x, "y"\nz', '2'], ['son', '']]);
  const long = 'ç'.repeat(120) + '/not.md';
  const list = untar(tar({ [long]: 'içerik' }, { pax: true }));
  assert.equal(list[0].path, long);
  assert.equal(Buffer.from(await list[0].read()).toString(), 'içerik');
  assert.throws(() => untar(enc('x'.repeat(600))), /TAR/);
  assert.equal(frontmatter([['a: b', 'x\n---\ny'], ['boş', ''], ['l', []]]), '---\na b: x --- y\n---\n');
});

test('Markdown bağlantıları: iç içe ayraç, başlık, kod ve <img>', () => {
  const f = (s) => rewriteMdLinks(s, (l) => `{${l.embed ? '!' : ''}${l.text}|${l.href}}`);
  assert.equal(f('[x](A%20(b).md) ![i](<a b.png> "t") `[k](k.md)` <img src="z.png" alt="Z">'), '{x|A%20(b).md} {!i|a b.png} `[k](k.md)` {!Z|z.png}');
  assert.equal(f('```\n[x](y)\n```\n[x](y)'), '```\n[x](y)\n```\n{x|y}');
});

test('Notion: kimlikler atılır, bağlantılar ve veritabanı çevrilir, iç içe zip açılır', async () => {
  const [home, sub, dbId, r1, r2] = ['a', 'b', 'c', 'd', 'e'].map(id);
  const db = `Ana Sayfa ${home}/Görevler ${dbId}`;
  const inner = await zipOf({
    [`Ana Sayfa ${home}.md`]: `# Ana Sayfa\n\n[Alt (1)](Ana%20Sayfa%20${home}/Alt%20(1)%20${sub}.md) ve [web](https://www.notion.so/Alt-1-${sub})\n\n![resim.png](Ana%20Sayfa%20${home}/resim.png)\n\n[Görevler](Ana%20Sayfa%20${home}/G%C3%B6revler%20${dbId}.csv)\n\n<aside>\n💡 Dikkat et\n\n</aside>\n\n- [x] bitti\n`,
    [`Ana Sayfa ${home}/Alt (1) ${sub}.md`]: '# Alt (1)\n\nmetin\n',
    [`Ana Sayfa ${home}/resim.png`]: PNG,
    [`${db}.csv`]: 'Name,Status\nİlk iş,Açık\n',
    [`${db}_all.csv`]: `\ufeffName,Status,Bitiş,Puan,Bitti,Tags,Created,Üst\nİlk iş,Açık,"December 22, 2026",3,Yes,"ev, iş","December 1, 2026 3:05 PM",Alt (1) (https://www.notion.so/Alt-1-${sub})\nİkinci: iş,Kapalı,,2.5,No,iş,"December 2, 2026 9:00 AM",\nSayfasız,Açık,,,No,,"December 3, 2026 9:00 AM",\n`,
    [`${db}/İlk iş ${r1}.md`]: '# İlk iş\n\nStatus: Açık\nBitiş: December 22, 2026\nPuan: 3\nBitti: Yes\n\nGövde burada.\n',
    [`${db}/İkinci iş ${r2}.md`]: '# İkinci: iş\n\nStatus: Kapalı\n',
  });
  const outer = await zipOf({ 'ExportBlock-0a1b-Part-1.zip': inner });
  const { out, result } = await run([entry('Export.zip', outer)]);
  assert.equal(result.format, 'notion');
  assert.deepEqual(Object.keys(out).sort(), [
    'Ana Sayfa.md', 'Ana Sayfa/Alt (1).md', 'Ana Sayfa/Görevler.md', 'Ana Sayfa/Görevler/Sayfasız.md', 'Ana Sayfa/Görevler/İkinci iş.md', 'Ana Sayfa/Görevler/İlk iş.md', 'Ana Sayfa/resim.png', 'İçe aktarma raporu.md',
  ].sort());
  const page = out['Ana Sayfa.md'];
  assert.ok(page.includes('[[Alt (1)]] ve [[Alt (1)|web]]'), page);
  assert.ok(page.includes('![[resim.png]]') && page.includes('[[Görevler]]'));
  assert.ok(page.includes('> [!note]\n> 💡 Dikkat et\n'), page);
  const row = splitFrontmatter(out['Ana Sayfa/Görevler/İlk iş.md']);
  assert.deepEqual({ ...row.data }, { Status: 'Açık', Bitiş: '2026-12-22', Puan: '3', Bitti: 'true', tags: ['ev', 'iş'], 'Created (Notion)': '2026-12-01T15:05:00', Üst: '[[Alt (1)]]' });
  assert.equal(row.body, '# İlk iş\n\nGövde burada.\n');
  assert.ok(out['Ana Sayfa/Görevler/Sayfasız.md'].includes('Status: Açık'));
  const block = /```tablo\n([\s\S]*?)\n```/.exec(out['Ana Sayfa/Görevler.md'])[1];
  const { spec, errors } = parseSpec(block);
  assert.deepEqual(errors, []);
  assert.equal(spec.source, 'path:"Hedef/Ana Sayfa/Görevler/"');
  assert.deepEqual(spec.columns.map((c) => c.label), ['dosya', 'Status', 'Bitiş', 'Puan', 'Bitti', 'tags', 'Created (Notion)', 'Üst']);
  assert.ok(spec.columns.slice(1).every((c) => c.id === 'prop'));
});

test('Notion: tarih, sütun türü ve özellik adları', () => {
  assert.deepEqual(notionDate('December 22, 2026 12:30 AM'), { type: 'datetime', value: '2026-12-22T00:30:00' });
  assert.deepEqual(notionDate('2026/02/03'), { type: 'date', value: '2026-02-03' });
  assert.equal(notionDate('February 31, 2026'), null);
  assert.equal(notionDate('Maybe 3, 2026'), null);
  assert.deepEqual(columnReader(['a, b', 'b'])('a, b'), ['a', 'b']);
  assert.equal(columnReader(['Selam, dünya'])('Selam, dünya'), 'Selam, dünya');
  assert.deepEqual(propKeys(['Name', 'Tags', 'A,B', 'a b', 'Klasör', '#']), ['Name', 'tags', 'A B', 'a b 2', 'Klasör (Notion)', 'Sütun 6']);
});

const enml = (body) => `<![CDATA[<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd"><en-note>${body}</en-note>]]>`;
const enex = (notes) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd">\n<en-export export-date="20260102T030405Z" application="Evernote" version="10.1">\n${notes}</en-export>\n`;

test('Evernote: ENML, ekler, etiketler, tarihler, onay kutuları, tablolar', async () => {
  const hash = createHash('md5').update(PNG).digest('hex');
  const doc = enex(
    `<note><title>Toplantı &amp; plan</title><content>${enml(
      `<div>Birinci satır</div><div>İkinci <b>kalın</b></div><div><br/></div><div><en-todo checked="true"/>yapıldı</div><div><en-todo/>yapılacak</div>` +
        `<ul style="--en-todo:true;"><li style="--en-checked:true;"><div>yeni biçim</div></li><li style="--en-checked:false;"><div>açık</div></li></ul>` +
        `<table><tbody><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>x|y</td></tr></tbody></table>` +
        `<en-media type="image/png" hash="${hash}" width="120"/><div style="-en-codeblock:true;"><div>let a = 1;</div><div>  b();</div></div>` +
        `<div><a href="evernote:///view/1/s1/abc/abc/">Öteki not</a></div><en-crypt hint="ipucu">c2VjcmV0</en-crypt>` +
        `<div style="--en-task-group:true; --en-id:g-1;"><br/></div>`,
    )}</content><created>20260102T030405Z</created><updated>20260103T030405Z</updated><tag>iş planı</tag><tag>ev</tag><note-attributes><author>Ayşe</author><source-url>https://ornek.com/a?b=1&amp;c=2</source-url></note-attributes>` +
      `<task><title>Görev 1</title><taskStatus>completed</taskStatus><taskGroupNoteLevelID>g-1</taskGroupNoteLevelID></task>` +
      `<resource><data encoding="base64">\n${Buffer.from(PNG).toString('base64').replace(/(.{40})/g, '$1\n')}\n</data><mime>image/png</mime><resource-attributes><file-name>çizim.png</file-name></resource-attributes></resource>` +
      `<resource><data encoding="base64">TVo=</data><mime>application/octet-stream</mime><resource-attributes><file-name>kur.exe</file-name></resource-attributes></resource></note>\n` +
      `<note><title>Öteki not</title><content>${enml('metin')}</content><created>20260102T030405Z</created></note>\n` +
      `<note><title>Öteki not</title><content>${enml('aynı adlı')}</content></note>\n`,
  );
  const { out, result, report } = await run([entry('Defterim.enex', doc)]);
  assert.equal(result.format, 'evernote');
  const n = out['Defterim/Toplantı & plan.md'];
  const { data, body } = splitFrontmatter(n);
  assert.deepEqual({ ...data }, { tags: ['iş-planı', 'ev'], tarih: '2026-01-02T03:04:05', güncelleme: '2026-01-03T03:04:05', kaynak: 'https://ornek.com/a?b=1&c=2', yazar: 'Ayşe' });
  assert.ok(body.startsWith('# Toplantı & plan\n\nBirinci satır\nİkinci **kalın**\n\n- [x] yapıldı\n- [ ] yapılacak'), body);
  assert.ok(body.includes('- [x] yeni biçim\n- [ ] açık'));
  assert.ok(body.includes('| A | B |\n| --- | --- |\n| 1 | x\\|y |'));
  assert.ok(body.includes('![[çizim.png|120]]'));
  assert.ok(body.includes('```\nlet a = 1;\n  b();\n```'), body);
  assert.ok(body.includes('[[Öteki not]]'), body);
  assert.ok(body.includes('- [x] Görev 1'));
  assert.ok(body.includes('ipucu: ipucu') && !body.includes('c2VjcmV0'));
  assert.deepEqual(out['Ekler/çizim.png'], PNG);
  assert.ok(out['Ekler/kur.exe.engellendi'] && !out['Ekler/kur.exe']);
  assert.ok(out['Defterim/Öteki not 2.md'].includes('aynı adlı'));
  assert.ok(/Çalıştırılabilir ek/.test(report) && /Şifreli/.test(report));
});

test('Evernote: bozuk ve düşmanca XML', async () => {
  const evil = enex(
    `<note><title>Açık kalan</title><content>${enml('<div>a<b>b<div>c')}</content></note>` +
      `<note><title>&xxe; &lol9;</title><content><![CDATA[<!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><en-note>&xxe;<script>alert(1)</script><a href="javascript:alert(1)">t</a></en-note>]]></content></note>` +
      `<note><title>Yarım</title><content><![CDATA[<en-note>kesik`,
  );
  const { out, report } = await run([entry('x.enex', evil)]);
  assert.ok(out['x/Açık kalan.md'].includes('**b**') || out['x/Açık kalan.md'].includes('b'));
  const x = Object.entries(out).find(([k]) => k.includes('xxe'))[1];
  assert.ok(!/root:|alert|javascript/.test(x), x);
  assert.ok(out['x/Yarım.md'].includes('kesik') && report.includes('yarım kalmış'));
  await assert.rejects(run([entry('bos.enex', '<en-export></en-export>')]), /bulunamadı/);
});

const jitem = (title, body, meta) => `${title}\n\n${body ? body + '\n\n' : ''}${Object.entries(meta).map(([k, v]) => `${k}: ${v}`).join('\n')}`;
test('Joplin: JEX (tar) defterler, etiketler, ekler, bağlantılar, görevler', async () => {
  const [f1, f2, n1, n2, n3, res, tag] = ['1', '2', '3', '4', '5', '6', '7'].map(id);
  const t = { created_time: '2026-01-02T03:04:05.000Z', updated_time: '2026-01-02T03:04:05.000Z' };
  const tree = {
    [`${f1}.md`]: jitem('İşler', '', { id: f1, parent_id: '', type_: 2 }),
    [`${f2}.md`]: jitem('Alt/Defter', '', { id: f2, parent_id: f1, type_: 2 }),
    [`${n1}.md`]: jitem('Not bir', `Bak [iki](:/${n2}) ve ![foto](:/${res})\n\n\`[k](:/${n2})\`\n\nkey: gövdede kalır`, { id: n1, parent_id: f2, ...t, source_url: 'https://ornek.com', author: '', is_todo: 0, markup_language: 1, encryption_applied: 0, type_: 1 }),
    [`${n2}.md`]: jitem('İki', '', { id: n2, parent_id: f1, ...t, is_todo: 1, todo_completed: 1767323045000, todo_due: 0, type_: 1 }),
    [`${n3}.md`]: jitem('Kırpılmış', `<p>HTML <b>not</b> <img src=":/${res}"/></p>`, { id: n3, parent_id: '', ...t, markup_language: 2, type_: 1 }),
    [`${res}.md`]: jitem('foto.png', '', { id: res, mime: 'image/png', filename: '', file_extension: 'png', type_: 4 }),
    [`resources/${res}.png`]: PNG,
    [`${tag}.md`]: jitem('önemli iş', '', { id: tag, type_: 5 }),
    [`${id('8')}.md`]: jitem('', '', { id: id('8'), note_id: n1, tag_id: tag, type_: 6 }).trimStart(),
    [`${id('9')}.md`]: jitem('', '', { id: id('9'), encryption_applied: 1, type_: 1 }).trimStart(),
  };
  for (const inputs of [[entry('yedek.jex', tar(tree))], files(tree)]) {
    const { out, result, report } = await run(inputs);
    assert.equal(result.format, 'joplin');
    assert.deepEqual(Object.keys(out).sort(), ['Ekler/foto.png', 'Kırpılmış.md', 'İçe aktarma raporu.md', 'İşler/Alt-Defter/Not bir.md', 'İşler/İki.md'].sort());
    const n = out['İşler/Alt-Defter/Not bir.md'];
    assert.ok(n.includes('Bak [[İki|iki]] ve ![[foto.png]]') || n.includes('Bak [[İki]]'), n);
    assert.ok(n.includes('key: gövdede kalır') && n.includes(`\`[k](:/${n2})\``));
    assert.deepEqual(splitFrontmatter(n).data.tags, ['önemli-iş']);
    assert.ok(out['İşler/İki.md'].includes('tamamlandı: true'));
    assert.ok(out['Kırpılmış.md'].includes('HTML **not** ![[foto.png]]'));
    assert.ok(report.includes('Şifreli'));
  }
});

test('Logseq: günlükler, özellikler, blok başvuruları, görevler, ekler', async () => {
  const u1 = '64a1b2c3-1111-4222-8333-444455556666';
  const u2 = '64a1b2c3-9999-4222-8333-444455556666';
  const { out, result, report } = await run(
    files({
      'graf/logseq/config.edn': '{:meta/version 1\n ;; :journal/page-title-format "dd-MM-yyyy"\n :journal/page-title-format "EEE, MMM do, yyyy"}',
      'graf/logseq/bak/x.md': 'yedek',
      'graf/journals/2026_12_22.md': `- TODO [#A] Rapor yaz [[Proje/Alfa]]\n  SCHEDULED: <2026-12-24 Thu>\n  :LOGBOOK:\n  CLOCK: [2026-12-22]\n  :END:\n- DONE bitti #etiket #[[çok kelime]]\n- Bak ((${u1})) ve {{embed ((${u1}))}}\n- [ad](((${u1}))) {{query (todo now)}}\n- ((${u2}))\n`,
      'graf/pages/Proje___Alfa.md': `title:: Proje/Alfa\ntags:: [[iş]], önemli\nalias:: Alfa Projesi\ndurum:: açık\nilgili:: [[Notlar]], [[Yok]]\n\n- Ana blok\n  id:: ${u1}\n  collapsed:: true\n\t- alt [[Dec 22nd, 2026]] [[Tue, Dec 22nd, 2026]] ^^vurgu^^\n\t- ![foto](../assets/foto_1.png){:height 100, :width 200}\n\t- \`\`\`js\n\t  - TODO kod\n\t  \`\`\`\n`,
      'graf/pages/Notlar.md': '- düz [[alfa projesi]]\n- kaynak:: kitap\n',
      'graf/pages/eski.org': '* TODO org',
      'graf/assets/foto_1.png': PNG,
      'graf/whiteboards/x.edn': '{}',
    }),
  );
  assert.equal(result.format, 'logseq');
  assert.deepEqual(Object.keys(out).sort(), ['Ekler/foto_1.png', 'Günlük/2026-12-22.md', 'Notlar.md', 'Proje/Alfa.md', 'eski.md', 'İçe aktarma raporu.md'].sort());
  const day = out['Günlük/2026-12-22.md'];
  assert.ok(day.includes('- [ ] ⏫ Rapor yaz [[Alfa|Proje/Alfa]] ⏳ 2026-12-24\n- [x] bitti #etiket #çok-kelime\n'), day);
  assert.ok(day.includes(`- Bak [[Alfa#^${u1}]] ve ![[Alfa#^${u1}]]`), day);
  assert.ok(day.includes(`[[Alfa#^${u1}|ad]] \`{{query (todo now)}}\``), day);
  assert.ok(day.includes(`((${u2}))`) && !day.includes('CLOCK'));
  const alfa = splitFrontmatter(out['Proje/Alfa.md']);
  assert.deepEqual({ ...alfa.data }, { tags: ['iş', 'önemli'], aliases: ['Alfa Projesi'], durum: 'açık', ilgili: ['[[Notlar]]', '[[Yok]]'] });
  assert.ok(alfa.body.startsWith(`- Ana blok ^${u1}\n\t- alt [[2026-12-22|Dec 22nd, 2026]] [[2026-12-22|Tue, Dec 22nd, 2026]] ==vurgu==\n\t- ![[foto_1.png|200]]\n`), alfa.body);
  assert.ok(alfa.body.includes('- TODO kod'));
  assert.ok(out['Notlar.md'].includes('[[Alfa|alfa projesi]]') && out['Notlar.md'].includes('- kaynak:: kitap'));
  assert.ok(report.includes('whiteboards/x.edn') && report.includes(u2));
  assert.equal(journalTitle(new Date(2026, 0, 11), "EEEE, dd MMMM yy 'x'"), 'Sunday, 11 January 26 x');
});

test('Google Keep: listeler, etiketler, arşiv, çöp ve ekler', async () => {
  const note = (o) => JSON.stringify({ color: 'DEFAULT', isTrashed: false, isPinned: false, isArchived: false, userEditedTimestampUsec: 1767323045000000, createdTimestampUsec: 1767323045000000, ...o });
  const tree = {
    'Takeout/Keep/Alışveriş.json': note({ title: 'Alışveriş', listContent: [{ text: 'süt', isChecked: true }, { text: 'ekmek\nkepekli', isChecked: false }], labels: [{ name: 'Ev işi' }], isPinned: true }),
    'Takeout/Keep/Alışveriş.html': '<html></html>',
    'Takeout/Keep/2026-01-02.json': note({ title: '', textContent: 'Başlıksız not #fikir\nikinci', attachments: [{ filePath: 'a1.jpeg', mimetype: 'image/jpeg' }, { filePath: '../../gizli.jpg' }], annotations: [{ url: 'https://ornek.com/x (1)', title: 'Örnek [1]' }, { url: 'javascript:alert(1)', title: 'kötü' }] }),
    'Takeout/Keep/a1.jpg': PNG,
    'Takeout/Keep/Eski.json': note({ title: 'Eski', textContent: 'x', isArchived: true }),
    'Takeout/Keep/Silinmiş.json': note({ title: 'Silinmiş', textContent: 'x', isTrashed: true }),
    'Takeout/Keep/Bozuk.json': '{"title":',
    'Takeout/Keep/Etiketler.txt': 'Ev işi',
  };
  const { out, result, report } = await run([entry('takeout.zip', await zipOf(tree))]);
  assert.equal(result.format, 'keep');
  assert.deepEqual(Object.keys(out).sort(), ['Alışveriş.md', 'Arşiv/Eski.md', 'Başlıksız not fikir ikinci.md', 'Ekler/a1.jpg', 'İçe aktarma raporu.md'].map((n) => n.replace(' ikinci', '')).sort());
  assert.ok(out['Alışveriş.md'].includes('- [x] süt\n- [ ] ekmek kepekli') && out['Alışveriş.md'].includes('sabit: true') && out['Alışveriş.md'].includes('- Ev-işi'));
  const b = out['Başlıksız not fikir.md'];
  assert.ok(b.includes('![[a1.jpg]]') && b.includes('](https://ornek.com/x%20%281%29)') && !b.includes('javascript'), b);
  assert.ok(report.includes('Silinmiş') && report.includes('Bozuk.json'));
  const withTrash = await run([entry('takeout.zip', await zipOf(tree))], { options: { trashed: true } });
  assert.ok(withTrash.out['Çöp kutusu/Silinmiş.md']);
});

test('Bear: bear2bk ve textbundle', async () => {
  const bundle = (dir, text, bear) => ({ [`${dir}/text.md`]: text, [`${dir}/info.json`]: JSON.stringify({ version: 2, 'net.shinyfrog.bear': bear }), [`${dir}/assets/foto 1.png`]: PNG });
  const data = await zipOf({
    ...bundle('Yedek/Gezi.textbundle', '# Gezi\n\n#çok kelimeli etiket# #tek\n![](assets/foto%201.png)\n[öteki](bear://x-callback-url/open-note?id=ID-2) ::vurgu::', { uniqueIdentifier: 'ID-1', creationDate: '2026-01-02T03:04:05Z', trashed: 0 }),
    ...bundle('Yedek/Öteki.textbundle', '# Öteki\n[[Gezi]]', { uniqueIdentifier: 'ID-2', archived: 1 }),
    ...bundle('Yedek/Çöp.textbundle', 'x', { trashed: 1 }),
  });
  const { out, result } = await run([entry('Bear.bear2bk', data)]);
  assert.equal(result.format, 'bear');
  assert.deepEqual(Object.keys(out).sort(), ['Arşiv/Öteki.md', 'Ekler/foto 1 2.png', 'Ekler/foto 1.png', 'Gezi.md', 'İçe aktarma raporu.md'].sort());
  assert.ok(out['Gezi.md'].includes('#çok-kelimeli-etiket #tek\n![[foto 1.png]]\n[[Öteki|öteki]] ==vurgu=='), out['Gezi.md']);
  assert.ok(out['Gezi.md'].includes('tarih: 2026-01-02T03:04:05'));
});

test('Düz Markdown / HTML klasörü: bağlantılar, data: görselleri, çakışan adlar', async () => {
  const { out, result, report } = await run(
    files({
      'Notlarım/a.md': '---\ntags: [x]\n---\n[b](alt/b.md#Baş%20lık) [[b#Bölüm|B]] ![r|300](img/r.png) ![w](https://x.y/z.png) [yok](yok.md)\n\n| t |\n| --- |\n| [bee](alt/b.md) |\n',
      'Notlarım/alt/b.md': '[geri](../a.md)',
      'Notlarım/img/r.png': PNG,
      'Notlarım/sayfa.html': `<html><head><title>Sayfa</title><script>x()</script></head><body><h2>Alt</h2><p><a href="alt/b.md">B</a><img src="data:image/png;base64,${Buffer.from(PNG).toString('base64')}"></p></body></html>`,
      'Notlarım/A.txt': 'aynı ad, farklı harf',
      'Notlarım/.obsidian/plugins/x/main.js': 'kötü()',
      'Notlarım/betik.js': 'kötü()',
      'Notlarım/Pano.canvas': '{"nodes":[{"id":"1","type":"file","file":"alt/b.md","x":0,"y":0,"width":1,"height":1}],"edges":[]}',
    }),
    { existing: ['b'] },
  );
  assert.equal(result.format, 'generic');
  // Kasada da "b" adlı not olduğundan bağlantılar tam yolla yazılır.
  assert.ok(Object.values(out).some((t) => typeof t === 'string' && t.includes('[[Hedef/alt/b#Baş lık|b]] [[Hedef/alt/b#Bölüm|B]] ![[r.png|300]] ![w](https://x.y/z.png) [yok](yok.md)')), out['a.md'] ?? out['a 2.md']);
  assert.ok(Object.values(out).some((t) => typeof t === 'string' && t.includes('| [[Hedef/alt/b\\|bee]] |')));
  assert.equal(Object.keys(out).filter((k) => /^a( 2)?\.md$/i.test(k)).length, 2);
  assert.ok(out['sayfa.md'].startsWith('# Sayfa\n\n## Alt\n\n[[Hedef/alt/b|B]]![[sayfa.png]]'), out['sayfa.md']);
  assert.ok(out['betik.js.engellendi'] && !Object.keys(out).some((k) => k.includes('obsidian')));
  assert.ok(Buffer.from(out['Pano.canvas']).toString().includes('Hedef/alt/b.md'));
  assert.ok(report.includes('yok.md'));
});

test('düşmanca arşivler: yol kaçışı, bomba, girdi sayısı, iç içe derinlik, sahte boyut', async () => {
  const evil = await zipOf({ '../dışarı.md': 'x', '/kök.md': 'x', 'a/../../b.md': 'x', '.git/hooks/x': 'x', 'iyi.md': 'tamam' });
  const { out, report } = await run([entry('k.zip', evil)]);
  assert.deepEqual(Object.keys(out).sort(), ['iyi.md', 'kök.md', 'İçe aktarma raporu.md']); // baştaki "/" atılır, dosya yine hedefin içinde kalır
  assert.ok(report.includes('Güvenli olmayan yol'));

  const bomb = await zipOf({ 'b.md': new Uint8Array(4_000_000) });
  await assert.rejects(openSources([entry('b.zip', bomb)], { limits: { ratioFrom: 1e6 } }), /zip bombası/);
  await assert.rejects(openSources([entry('b.zip', bomb)], { limits: { total: 1e6 } }), /çok büyük/);
  await assert.rejects(openSources([entry('k.zip', evil)], { limits: { entries: 3 } }), /çok fazla/);

  // Dizinde küçük boyut bildiren kayıt: açma, bildirilen boyutta kesilir.
  const lying = bomb.slice();
  const v = new DataView(lying.buffer);
  const central = v.getUint32(lying.length - 22 + 16, true);
  v.setUint32(central + 24, 10, true);
  await assert.rejects(unzip(lying)[0].read(), /büyük/);

  let nested = await zipOf({ 'derin.md': 'x' });
  for (let i = 0; i < 6; i++) nested = await zipOf({ 'Part-1.zip': nested });
  const warned = [];
  assert.deepEqual(await openSources([entry('n.zip', nested)], { warn: (k) => warned.push(k) }), []);
  assert.deepEqual(warned, ['nested']);

  // Kullanıcının kendi zip eki açılmaz, ek olarak kalır.
  const list = await openSources([entry('d.zip', await zipOf({ 'a.md': 'x', 'ek.zip': evil }))]);
  assert.deepEqual(list.map((e) => e.path), ['a.md', 'ek.zip']);

  for (const bad of [new Uint8Array(0), enc('PK'), evil.slice(0, 80), evil.map((b, i) => (i > 100 ? b ^ 0x55 : b))]) await assert.rejects(openSources([entry('x.zip', bad)]), /açılamadı/);
});

test('hedef klasör: var olanın üzerine yazılmaz', async () => {
  const fs = new MemoryFs({ 'İçe/Notion/x.md': 'eski' });
  assert.equal(await freeTarget('İçe/Notion', (p) => fs.exists(p)), 'İçe/Notion 2');
  assert.equal(await freeTarget('../../.gizli/..', () => false), 'İçe aktarılanlar/İçe aktarılanlar/gizli/İçe aktarılanlar');
  assert.equal(await freeTarget('', () => false), 'İçe aktarılanlar');
  await fs.mkdir('.trash/s');
  await assert.rejects(commitStage(fs, '.trash/s', 'İçe/Notion'), /bu arada/);
  assert.equal(await fs.readText('İçe/Notion/x.md'), 'eski');
});

test('rastgele bozulmuş girdiler içe aktarmayı çökertmez', async () => {
  const good = Buffer.from(await zipOf({ 'a.md': '# a [[b]] ![x](y.png)', 'b.html': '<table><tr><td>x</table>', [`c ${id('a')}.md`]: 'x' }));
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 150; i++) {
    const b = Uint8Array.from(good);
    for (let k = 0; k < 4; k++) b[rnd(b.length)] = rnd(256);
    await runImport({ inputs: [entry('x.zip', b)] }).catch((err) => assert.match(String(err.message), /açılamadı|bulunamadı|büyük|güvenli değil/));
  }
  assert.equal(await detectFormat([]), 'generic');
});

test('İngilizce arayüzde rapor ve üretilen adlar İngilizcedir; varsayılan klasör adları ve özellikler değişmez', async () => {
  setLang('en');
  try {
    const { out, result } = await run([entry('d.zip', await zipOf({
      'logseq/config.edn': '{}', 'journals/2026_12_22.md': '- a ((11111111-1111-1111-1111-111111111111))', 'assets/a.png': PNG,
    }))]);
    assert.deepEqual(Object.keys(out).sort(), ['Ekler/a.png', 'Günlük/2026-12-22.md', 'Import report.md']);
    assert.equal(result.report, 'Import report.md');
    assert.match(out['Import report.md'], /^# Import report\n\n- Source: `\?`\n- Format: Logseq\n- Date: /);
    assert.match(out['Import report.md'], /### Link target not found; left as is \(1\)/);
    assert.equal(await freeTarget('', () => false), 'Imports');
    await assert.rejects(runImport({ inputs: [entry('x.zip', enc('PK'))] }), /^Error: Couldn't open “x\.zip”/);
  } finally {
    setLang('tr');
  }
});
