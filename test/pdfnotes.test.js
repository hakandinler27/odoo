import assert from 'node:assert/strict';
import test from 'node:test';
import { MemoryFs } from '../shared/core/fs.js';
import { VaultCore } from '../shared/core/vault.js';
import { extractSection, findBlock, parseNote } from '../shared/links.js';
import {
  addHighlight, escapeQuote, formatTarget, mergeBoxes, newSidecar, parseHighlights, parseTarget,
  removeHighlight, retarget, sidecarPath, sidecarSource, unescapeQuote, updateHighlight,
} from '../shared/pdfnotes.js';

const hl = (id, page, y, extra = {}) => ({
  id, page, color: 'sarı', quote: `metin ${id}`, comment: '', rects: [{ page, rect: [72, y, 200, y + 12] }], ...extra,
});

test('konum: biçimleme ve çözme birbirinin tersidir', () => {
  const rects = [
    { page: 3, rect: [72, 700.14, 300.55, 712.3] },
    { page: 4, rect: [72, 80, 100, 92] },
    { page: 4, rect: [72, 60, 100, 72] },
  ];
  const f = formatTarget(3, rects);
  assert.equal(f, 'page=3&rect=72,700.1,300.6,712.3;4:72,80,100,92;72,60,100,72');
  const back = parseTarget('#' + f);
  assert.equal(back.page, 3);
  assert.deepEqual(back.rects.map((r) => r.page), [3, 4, 4]);
  assert.deepEqual(back.rects[0].rect, [72, 700.1, 300.6, 712.3]);
});

test('konum: eski #page bağlantıları ve bozuk girdiler', () => {
  assert.deepEqual(parseTarget('page=7'), { page: 7, rects: [] });
  assert.equal(parseTarget('rect=1,2,3,4'), null);
  assert.equal(parseTarget(''), null);
  assert.deepEqual(parseTarget('page=2&rect=a,b;1,2,3;9,9,1,1').rects, [{ page: 2, rect: [1, 1, 9, 9] }]);
});

test('kutular satır satır birleşir, sütunlar ayrı kalır', () => {
  const box = (left, top, right) => ({ left, top, right, bottom: top + 10 });
  assert.deepEqual(mergeBoxes([box(0, 0, 20), box(22, 1, 50), box(0, 14, 30), box(200, 14, 230), box(5, 30, 5)]), [
    { left: 0, top: 0, right: 50, bottom: 11 }, box(0, 14, 30), box(200, 14, 230),
  ]);
});

test('vurgu ekleme: sırayla, okunabilir ve geri okunabilir', () => {
  let text = newSidecar('K/belge.pdf', 'belge.pdf');
  assert.equal(sidecarSource(text), 'belge.pdf');
  assert.equal(sidecarPath('K/belge.pdf'), 'K/belge (vurgular).md');
  text = addHighlight(text, hl('v-b', 2, 500), 'belge.pdf');
  text = addHighlight(text, hl('v-c', 3, 700, { comment: 'ilk satır\n\nikinci' }), 'belge.pdf');
  text = addHighlight(text, hl('v-a', 2, 600, { color: 'mavi' }), 'belge.pdf');
  const list = parseHighlights(text);
  assert.deepEqual(list.map((h) => h.id), ['v-a', 'v-b', 'v-c']);
  assert.equal(list[0].color, 'mavi');
  assert.equal(list[2].comment, 'ilk satır\n\nikinci');
  assert.equal(list[2].quote, 'metin v-c');
  // Blok bağlantısı kutunun tamamını gösterir.
  const block = findBlock(text, 'v-c');
  assert.equal(text.split('\n')[block.from], '> [!vurgu-sarı] [[belge.pdf#page=3&rect=72,700,200,712|Sayfa 3]]');
  assert.match(extractSection(text, '^v-b'), /metin v-b/);
});

test('alıntıdaki işaretler bağlantı, etiket ya da biçim üretmez', () => {
  const raw = '[[Gizli]] #etiket *kalın* 5$ a_b ==x== %%y%% <b> | ^kimlik \\ `kod`';
  assert.equal(unescapeQuote(escapeQuote(raw)), raw);
  const text = addHighlight(newSidecar('a.pdf', 'a.pdf'), hl('v-1', 1, 10, { quote: raw }), 'a.pdf');
  const parsed = parseNote(text);
  assert.deepEqual([...new Set(parsed.links.map((l) => l.target))], ['a.pdf']);
  assert.deepEqual(parsed.tags, []);
  assert.equal(parseHighlights(text)[0].quote, raw);
  for (const s of ['- madde', '1. sıra', '> alıntı', '# başlık']) assert.equal(unescapeQuote(escapeQuote(s)), s);
});

test('renk ve yorum değiştirme, silme; elle yazılanlar korunur', () => {
  let text = addHighlight(newSidecar('a.pdf', 'a.pdf'), hl('v-1', 1, 100), 'a.pdf');
  text += '\nBenim kendi notum.\n\n> sıradan alıntı\n';
  text = addHighlight(text, hl('v-2', 2, 100), 'a.pdf');
  text = updateHighlight(text, 'v-1', { color: 'yeşil', comment: 'yorum' });
  assert.deepEqual(parseHighlights(text).map((h) => [h.color, h.comment]), [['yeşil', 'yorum'], ['sarı', '']]);
  text = updateHighlight(text, 'v-1', { comment: 'yeni\nyorum' });
  assert.equal(parseHighlights(text)[0].comment, 'yeni\nyorum');
  assert.equal(text.match(/Yorum:/g).length, 1);
  text = updateHighlight(text, 'v-1', { comment: '' });
  assert.equal(parseHighlights(text)[0].comment, '');
  assert.equal(updateHighlight(text, 'yok', { comment: 'x' }), text);
  text = removeHighlight(text, 'v-1');
  assert.deepEqual(parseHighlights(text).map((h) => h.id), ['v-2']);
  assert.match(text, /Benim kendi notum\.\n\n> sıradan alıntı/);
});

test('PDF yeniden adlandırılınca vurgu notu konumlarıyla birlikte izler', async () => {
  const note = addHighlight(newSidecar('K/a.pdf', 'a.pdf'), hl('v-1', 1, 100), 'a.pdf');
  const v = new VaultCore({ fs: new MemoryFs({ 'K/a.pdf': '%PDF', 'K/a (vurgular).md': note, 'Not.md': '![[a.pdf#page=3]]' }), root: '/', name: 'k' });
  await v.open();
  assert.deepEqual(v.index.backlinks('K/a.pdf').map((b) => b.path), ['K/a (vurgular).md', 'Not.md']);
  await v.rename('K/a.pdf', 'K/yeni ad.pdf');
  const text = await v.read('K/a (vurgular).md');
  assert.equal(sidecarSource(text), 'yeni ad.pdf');
  assert.deepEqual(parseHighlights(text)[0].rects, [{ page: 1, rect: [72, 100, 200, 112] }]);
  assert.equal(await v.read('Not.md'), '![[yeni ad.pdf#page=3]]');
  assert.equal(sidecarSource(retarget(text, 'K/yeni ad.pdf')), 'K/yeni ad.pdf');
  assert.match(retarget(text, 'K/yeni ad.pdf'), /\[\[K\/yeni ad\.pdf#page=1&rect=72,100,200,112\|Sayfa 1\]\]/);
});
