import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commentRanges, FOOTNOTE_DEF_RE, FOOTNOTE_REF_RE, HIGHLIGHT_RE, stripComments } from '../shared/extras.js';

const slices = (text) => commentRanges(text).map(([a, b]) => text.slice(a, b));

test('commentRanges satır içi yorumları bulur', () => {
  assert.deepEqual(slices('önce %%gizli%% sonra %%bir daha%% son'), ['%%gizli%%', '%%bir daha%%']);
  assert.deepEqual(slices('yorum yok, %50 indirim'), []);
});

test('commentRanges çok satırlı blokları bulur', () => {
  const text = ['üst', '%%', 'gizli [[Not]]', '```', 'kod gibi', '%%', 'alt %%x%%'].join('\n');
  assert.deepEqual(slices(text), ['%%\ngizli [[Not]]\n```\nkod gibi\n%%', '%%x%%']);
});

test('commentRanges kodu, frontmatter\'ı ve kapanmamış işareti atlar', () => {
  assert.deepEqual(slices('`%%kod%%` ve %%yorum%%'), ['%%yorum%%']);
  assert.deepEqual(slices(['```', '%%blok%%', '```', '~~~js', '%%', '~~~', '%%son%%'].join('\n')), ['%%son%%']);
  assert.deepEqual(slices(['---', 'a: "%%x%%"', '---', 'gövde %%y%%'].join('\n')), ['%%y%%']);
  assert.deepEqual(slices('yarım %% kalan\nsatır'), []);
  assert.deepEqual(slices('%%a%% yarım %% kalan'), ['%%a%%']);
});

test('commentRanges yorum aynı satırda kapanınca satırın kalanına bakar', () => {
  const text = 'a %%bir\niki%% b %%üç%% c';
  assert.deepEqual(slices(text), ['%%bir\niki%%', '%%üç%%']);
});

test('stripComments satır sayısını korur', () => {
  assert.equal(stripComments('a %%x%% b'), 'a  b');
  const text = ['üst', '%%', 'gizli', '%%', 'alt'].join('\n');
  assert.equal(stripComments(text), 'üst\n\n\n\nalt');
  assert.equal(stripComments(text).split('\n').length, text.split('\n').length);
  assert.equal(stripComments('yorumsuz'), 'yorumsuz');
});

test('HIGHLIGHT_RE vurguları eşler', () => {
  const hits = (s) => [...s.matchAll(HIGHLIGHT_RE)].map((m) => m[1]);
  assert.deepEqual(hits('bu ==önemli== ve ==**çok** önemli== şey'), ['önemli', '**çok** önemli']);
  assert.deepEqual(hits('a == b == c, ==== ve ====='), []);
  assert.deepEqual(hits('if (a == b && c == d)'), []);
  assert.deepEqual(hits('==x=='), ['x']);
});

test('dipnot kalıpları', () => {
  assert.deepEqual([...'bkz.[^1] ve [^not-2], ama [^ boş] değil'.matchAll(FOOTNOTE_REF_RE)].map((m) => m[1]), ['1', 'not-2']);
  assert.equal(FOOTNOTE_DEF_RE.exec('[^1]: Açıklama')?.[1], '1');
  assert.equal(FOOTNOTE_DEF_RE.exec('metin [^1]: değil'), null);
});
