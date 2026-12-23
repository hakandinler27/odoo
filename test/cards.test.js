import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyMoves, assignKeys, clozeMarkdown, countCards, deckList, deckOf, findClozes, hash, MARK_CLOSE, MARK_OPEN, mergeStores, nextCard, normalizeStore,
  parseCards, putEntry, similarity, stats, groupId, nextLearning,
} from '../shared/cards.js';
import { AGAIN, addDays, EASY, GOOD, schedule } from '../shared/fsrs.js';

const T0 = new Date(2026, 11, 22, 12, 0).getTime();
const DAY = 86_400_000;
const brief = (md) => parseCards(md).map((c) => `${c.kind[0]}${c.cloze ?? ''} ${c.deck}| ${c.front} => ${c.kind === 'cloze' ? '' : c.back}`.trim());
const at = (path, md) => parseCards(md).map((c) => ({ ...c, path }));
const store = (extra = {}) => normalizeStore({ ...extra });
/** Kartlara anahtar verip hepsine aynı notu uygular. */
const graded = (cards, grade, now = T0, s = store()) => {
  for (const c of assignKeys(cards, s.cards).cards) s = putEntry(s, c.key, { ...schedule(s.cards[c.key], grade, now), b: c.backHash, q: c.excerpt }, '2026-12-22');
  return s;
};

test('deste adı etiketten gelir', () => {
  assert.deepEqual(['kart', 'Kart', 'KART/Dil/İspanyolca', 'kartvizit', 'proje/kart'].map(deckOf), ['Genel', 'Genel', 'Dil/İspanyolca', null, null]);
});

test('tek satırlık kartlar: tek ve iki yönlü, liste ve alıntı içinde', () => {
  assert.deepEqual(brief('#kart/coğrafya\n\nFransa :: Paris\n- dog ::: köpek\n> [ ] x\n> Su :: H~2~O ^abc\n'), [
    'b coğrafya| Fransa => Paris',
    'b coğrafya| dog => köpek',
    'r coğrafya| köpek => dog',
    'b coğrafya| Su => H~2~O',
  ]);
});

test('kart olmayanlar: etiketsiz not, kod, bağlantı, C++ ve boş taraf', () => {
  assert.deepEqual(brief('Soru :: cevap\n'), []);
  const md = '#kart\n\n```\na :: b\n```\n\n~~~js\n{{c1::x}}\n?\n~~~\n\n`a :: b` düz\n\nstd::vector ve key:: değer\n\n[[Not :: ad]]\n\nsoru ::\n\n| a :: b |\n\n    girintili :: kod\n    {{c1::kod}}\n\n%%gizli :: yorum%%\n\n$a :: b$\n';
  assert.deepEqual(brief(md), []);
});

test('kapsam: frontmatter, başlık, paragraf, kartın kendi etiketi', () => {
  assert.deepEqual(brief('---\ntags: [ders, kart/tarih]\n---\n1923 :: Cumhuriyet\n'), ['b tarih| 1923 => Cumhuriyet']);
  // Başlığın etiketi yalnız o bölümde (alt başlıklar dahil) geçerlidir.
  assert.deepEqual(brief('# Not\na :: 1\n## Sözlük #kart/dil\nb :: 2\n### Alt\nc :: 3\n## Öteki\nd :: 4\n'), ['b dil| b => 2', 'b dil| c => 3']);
  // Paragraf etiketi bölümün geri kalanını etkiler; yenisi eskisinin yerine geçer.
  assert.deepEqual(brief('# N\nBu bölüm #kart/x için.\n\na :: 1\n\n#kart/y\nb :: 2\n## Alt\nc :: 3\n'), ['b x| a => 1', 'b y| b => 2', 'b y| c => 3']);
  // Notun sonundaki etiket satırı bölümün tamamına uygulanır; cümle içindeki etiket yalnız ardına.
  assert.deepEqual(brief('a :: 1\n\n#kart #ders\n'), ['b Genel| a => 1']);
  assert.deepEqual(brief('a :: 1\n\nsonra #kart yazdım\n'), []);
  // Kart satırındaki etiket yalnız o kart içindir ve metinden atılır.
  assert.deepEqual(brief('a :: 1 #kart/z\nb :: 2\n'), ['b z| a => 1']);
  assert.deepEqual(brief('a #kart/z b :: 1 #önemli\n'), ['b z| a b => 1 #önemli']);
});

test('çok satırlı kartlar: kod bloğu ve boş satır, başlık soru, iki yön', () => {
  const md = '#kart\n\nBu ne yazar?\n```js\n\nlet a = 1;\n```\n?\n```\nbir\n\niki\n```\nson\n\nkart değil\n\n## Başlık soru\n?\nCevap 1\nCevap 2\n\nx\n??\ny\n';
  const cards = parseCards(md);
  assert.deepEqual(cards.map((c) => [c.kind, c.front, c.back, c.line]), [
    ['basic', 'Bu ne yazar?\n```js\n\nlet a = 1;\n```', '```\nbir\n\niki\n```\nson', 2],
    ['basic', 'Başlık soru', 'Cevap 1\nCevap 2', 17],
    ['basic', 'x', 'y', 22],
    ['reverse', 'y', 'x', 22],
  ]);
  assert.deepEqual(brief('#kart\r\n\r\na :: 1\r\n\r\nq\r\n?\r\nb\r\n'), ['b Genel| a => 1', 'b Genel| q => b']);
});

test('boşluk doldurma: numaralar, ipucu, iç içe ayraç, formül', () => {
  assert.deepEqual(findClozes('{{c1::a}} {{c2::\\frac{1}{2}}} {{c1::b::ipucu}} {{c3::').map((c) => [c.n, c.text, c.hint]), [[1, 'a', ''], [2, '\\frac{1}{2}', ''], [1, 'b', 'ipucu']]);
  const cards = parseCards('#kart\n\n{{c1::Ankara}} başkenttir,\n{{c2::1923::yıl}}.\n\n- {{c1::ilk}} öğe\n- öteki {{c1::ikinci}}\n');
  assert.deepEqual(cards.map((c) => [c.cloze, c.line]), [[1, 2], [2, 2], [1, 5], [1, 6]]);
  const text = cards[0].front;
  assert.equal(clozeMarkdown(text, 2, false), `Ankara başkenttir,\n${MARK_OPEN}yıl${MARK_CLOSE}.`);
  assert.equal(clozeMarkdown(text, 1, true), `${MARK_OPEN}Ankara${MARK_CLOSE} başkenttir,\n1923.`);
  assert.equal(clozeMarkdown('$E={{c1::mc^{2}}}$', 1, false), '$E=\\boxed{\\text{…}}$');
  assert.equal(clozeMarkdown('$E={{c1::mc^{2}}}$', 1, true), '$E=\\boxed{mc^{2}}$');
  assert.deepEqual(brief('#kart\n\n`{{c1::kod}}` metin\n'), []);
});

test('kimlik: notun yeri, adı, çevresi ve cevap değişince korunur', () => {
  const s = graded(at('A.md', '#kart\n\nBaşkent :: Ankara\n\n{{c1::su}} içilir\n'), EASY);
  assert.equal(Object.keys(s.cards).length, 2);
  const moved = at('yeni/B.md', '# Başlık #kart/başka\nek metin\n\nBaşkent  ::  **Ankara** (düzeltildi)\n\naraya giren\n\n{{c1::su}} içilir\n');
  const res = assignKeys(moved, s.cards);
  assert.ok(res.cards.every((c) => s.cards[c.key]));
  assert.deepEqual(res.moves, []);
});

test('kimlik: soru düzeltilince ilerleme devredilir, ilgisiz kart devralmaz', () => {
  const s = graded(at('A.md', '#kart\n\nTürkiyenin başkenti neresidir :: Ankara\n\nGökyüzü mavi mi :: evet\n'), GOOD);
  const next = at('A.md', '#kart\n\nTürkiye’nin başkenti neresidir? :: Ankara\n\nBalık yüzer mi, uçar mı :: evet\n');
  const res = assignKeys(next, s.cards);
  assert.equal(res.moves.length, 1);
  assert.equal(res.moves[0].to, res.cards[0].key);
  const after = applyMoves(s, res.moves, res.cards);
  assert.equal(after.cards[res.cards[0].key].n, 1);
  assert.equal(after.cards[res.cards[1].key], undefined);
  assert.equal(Object.keys(after.cards).length, 2);
  assert.deepEqual(assignKeys(next, s.cards, { complete: false }).moves, [], 'eksik okumada devir yok');
  assert.ok(similarity('kedi', 'köpek') < 0.3);
});

test('kimlik: aynı soru farklı cevap ayrı kart, aynı kart iki notta tek kart', () => {
  const one = at('A.md', '#kart\n\nBaşkent :: Ankara\n');
  let s = graded(one, EASY);
  const key = Object.keys(s.cards)[0];
  const both = [...at('0.md', '#kart\n\nBaşkent :: Paris\n'), ...one, ...at('Z.md', '#kart\n\nBaşkent :: Ankara\n')];
  const res = assignKeys(both, s.cards);
  assert.equal(res.cards.length, 2);
  assert.equal(res.cards.find((c) => c.back === 'Ankara').key, key, 'eski kart kaydını korur');
  assert.notEqual(res.cards.find((c) => c.back === 'Paris').key, key);
  s = graded(both, GOOD, T0, s);
  assert.equal(Object.keys(normalizeStore(JSON.parse(JSON.stringify(s))).cards).length, 2);
  assert.deepEqual(assignKeys(both, s.cards).cards.map((c) => c.key), res.cards.map((c) => c.key));
});

test('sıra: öğrenme, tekrar, sınırlı yeni; kardeş kart araya girmez', () => {
  const parsed = at('A.md', '#kart\n\na ::: 1\nb :: 2\nc :: 3\nd :: 4\n');
  let s = store({ settings: { newPerDay: 3, retention: 0.9 } });
  const { cards } = assignKeys(parsed, s.cards);
  assert.deepEqual(countCards(cards, s, T0), { total: 5, new: 3, fresh: 5, learning: 0, due: 0 });
  const grade = (c, g, now) => (s = putEntry(s, c.key, { ...schedule(s.cards[c.key], g, now), b: c.backHash, q: c.excerpt }, '2026-12-22', { again: g === AGAIN }));
  const first = nextCard(cards, s, T0);
  assert.equal(first.front, 'a');
  grade(first, EASY, T0);
  const second = nextCard(cards, s, T0, [groupId(first)]);
  assert.equal(second.front, 'b', 'ters yönü hemen sorulmaz');
  grade(second, AGAIN, T0);
  assert.equal(nextCard(cards, s, T0, [groupId(second)]).kind, 'reverse');
  assert.equal(nextCard(cards, s, T0 + 60_000, []).front, 'b', 'öğrenme kartı zamanı gelince önde');
  grade(nextCard(cards, s, T0, [groupId(second)]), EASY, T0);
  assert.equal(countCards(cards, s, T0).new, 0, 'günlük sınır doldu');
  assert.equal(nextCard(cards, s, T0).front, 'b', 'başka kart kalmadıysa beklenmez');
  grade(cards.find((c) => c.front === 'b'), EASY, T0);
  assert.equal(nextCard(cards, s, T0), null);
  assert.equal(nextLearning(cards, s), null);
  assert.equal(nextCard(cards, s, T0 + DAY).front, 'c', 'ertesi gün yeni kart hakkı yenilenir');
  assert.equal(countCards(cards, s, T0 + 30 * DAY).due, 3);
});

test('desteler: ağaç, toplam ve sayılar', () => {
  const { cards } = assignKeys(at('A.md', '#kart/dil/en\n\na :: 1\n\n#kart/Dil/de\n\nb :: 2\n\n#kart\n\nc :: 3\n'), {});
  assert.deepEqual(deckList(cards, store(), T0).map((d) => [d.name, d.depth, d.total]), [['dil', 0, 2], ['Dil/de', 1, 1], ['dil/en', 1, 1], ['Genel', 0, 1]].sort((a, b) => a[0].localeCompare(b[0], 'tr')));
});

test('geri alma: kayıt ve gün sayacı önceki hâline döner', () => {
  const [c] = assignKeys(at('A.md', '#kart\n\na :: 1\n'), {}).cards;
  const s0 = store();
  const s1 = putEntry(s0, c.key, { ...schedule(null, AGAIN, T0), b: '', q: '' }, '2026-12-22', { again: true });
  assert.deepEqual(s1.days['2026-12-22'], { n: 1, again: 1 });
  assert.deepEqual(putEntry(s1, c.key, null, '2026-12-22', { again: true, undo: true }), s0);
});

test('bozuk dosya: geçersiz kayıtlar atlanır, ayarlar sınırlanır', () => {
  for (const raw of [null, 5, [], { cards: [] }, { cards: { x: 1 }, days: { bugün: { n: 1 } } }]) assert.deepEqual(normalizeStore(raw), store());
  const good = { ...schedule(null, EASY, T0), b: 'b', q: 'q' };
  const s = normalizeStore({ settings: { newPerDay: -4, retention: 2 }, cards: { qaaaa: good, qbbbb: { ...good, s: 'x' }, qcccc: { ...good, due: 'yarın' }, __proto__x: good } });
  assert.deepEqual([Object.keys(s.cards), s.settings], [['qaaaa'], { newPerDay: 0, retention: 0.97 }]);
  assert.deepEqual(s.cards.qaaaa, good);
});

test('birleştirme: son çalışılan kazanır, sayaçlar toplanır, silme korunur', () => {
  const e = (now, grade = GOOD) => ({ ...schedule(null, grade, now), b: '', q: '' });
  const base = store({ cards: { qaaaa: e(T0), qbbbb: e(T0), qdddd: e(T0) }, days: { '2026-12-22': { n: 3, again: 0 } } });
  const mine = store({ settings: { newPerDay: 5 }, cards: { qaaaa: e(T0 + 1000), qbbbb: e(T0 + 5000), qmmmm: e(T0) }, days: { '2026-12-22': { n: 6, again: 1 } } });
  const theirs = store({ cards: { ...base.cards, qaaaa: e(T0 + 9000), qtttt: e(T0) }, days: { '2026-12-22': { n: 5, again: 2 }, '2026-12-23': { n: 1, again: 0 } } });
  const m = mergeStores(base, mine, theirs);
  assert.deepEqual(Object.keys(m.cards), ['qaaaa', 'qbbbb', 'qmmmm', 'qtttt']);
  assert.deepEqual([m.cards.qaaaa, m.cards.qbbbb], [theirs.cards.qaaaa, mine.cards.qbbbb]);
  assert.deepEqual(m.days, { '2026-12-22': { n: 8, again: 3 }, '2026-12-23': { n: 1, again: 0 } });
  assert.equal(m.settings.newPerDay, 5);
  assert.deepEqual(mergeStores(base, theirs, mine).cards, m.cards, 'yön fark etmez');
  assert.deepEqual(Object.keys(mergeStores(null, mine, theirs).cards).length, 5, 'ortak ata yoksa hiçbir kart silinmez');
});

test('istatistik: aşamalar, öngörü, seri, başarı', () => {
  const { cards } = assignKeys(at('A.md', '#kart\n\na :: 1\nb :: 2\nc :: 3\nd :: 4\n'), {});
  const s = store({
    cards: {
      [cards[0].key]: { ...schedule(null, EASY, T0), b: '', q: '' },
      [cards[1].key]: { ...schedule(null, AGAIN, T0), b: '', q: '' },
      [cards[2].key]: { ...schedule(null, EASY, T0), due: addDays('2026-12-22', 40), b: '', q: '' },
    },
    days: { '2026-12-19': { n: 1, again: 0 }, '2026-12-21': { n: 6, again: 1 }, '2026-12-20': { n: 1, again: 1 }, '2026-11-01': { n: 9, again: 9 } },
  });
  const r = stats(cards, s, T0);
  assert.deepEqual(r.stages, { new: 1, learning: 1, young: 1, mature: 1 });
  assert.deepEqual([r.forecast[0].n, r.forecast[8].n, r.streak, r.today, r.success], [1, 1, 3, 0, 0.75]);
  assert.equal(r.history.length, 30);
  assert.equal(r.history.at(-1).day, '2026-12-22');
});

test('#card ve #flashcard, #kart ile aynı işi görür; dilden bağımsızdır', () => {
  assert.deepEqual(['card', 'Card/Dil', 'flashcard', 'FLASHCARD/a/b', 'cards', 'flashcards', 'x/card'].map(deckOf), ['Genel', 'Dil', 'Genel', 'a/b', null, null, null]);
  const keys = (tag) => assignKeys(at('A.md', `#${tag}/x\n\na ::: 1\n\n{{c1::su}} içilir\n\nsoru #${tag}/y\n?\ncevap\n`), {}).cards.map((c) => `${c.deck}|${c.key}|${c.front}|${c.backHash}`);
  assert.deepEqual(keys('card'), keys('kart'));
  assert.deepEqual(keys('flashcard'), keys('kart'));
});

test('metninde #card geçen eski kart kaydını aynı anahtarla sürdürür', () => {
  // Kayıtlar, #card tanınmadan önceki kimliklerle: etiket metnin parçasıydı.
  const entry = (b, q) => ({ st: 'review', step: 0, s: 5, d: 5, due: '2027-01-01', last: '2026-12-20T10:00:00.000Z', first: '2026-12-20', n: 1, lapses: 0, b, q });
  const oldKey = 'q' + hash('nedir #card');
  const parsed = at('A.md', '#kart\n\nnedir #card :: şu\n\nbaşka :: bu #card/z\n');
  const entries = { [oldKey]: entry(hash('şu'), 'nedir #card'), ['q' + hash('başka')]: entry(hash('bu #card/z'), 'başka') };
  const res = assignKeys(parsed, entries);
  assert.deepEqual(res.moves, []);
  assert.deepEqual(res.cards.map((c) => [c.front, c.back, c.key]), [['nedir', 'şu', oldKey], ['başka', 'bu', 'q' + hash('başka')]]);
  // Yanıt verilince (b yenilenir) ya da cevap düzeltilince de aynı anahtar sürer.
  const edited = assignKeys(at('A.md', '#kart\n\nnedir #card :: yepyeni\n'), entries);
  assert.equal(edited.cards[0].key, oldKey);
  const after = assignKeys(parsed, { [oldKey]: entry(parsed[0].backHash, 'nedir') });
  assert.equal(after.cards[0].key, oldKey);
  // Etiket metinden silinirse kayıt devredilir.
  assert.deepEqual(assignKeys(at('A.md', '#kart\n\nnedir :: şu\n'), { [oldKey]: entry(hash('şu'), 'nedir') }).moves, [{ from: oldKey, to: 'q' + hash('nedir') }]);
});
