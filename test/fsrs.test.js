import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, AGAIN, dayDiff, dayOf, describeDue, EASY, GOOD, HARD, intervalFor, isDue, nextMemory, retrievability, schedule } from '../shared/fsrs.js';
import { setLang } from '../shared/i18n.js';

const DAY = 86_400_000;
const T0 = new Date(2026, 11, 22, 12, 0).getTime();

// Beklenen değerler ts-fsrs 5.4.2 (FSRS-6.0, varsayılan ağırlıklar, oynamasız) ile üretildi: [kararlılık, zorluk].
const REFERENCE = [
  [
    [[3, 0], [3, 0], [3, 3], [3, 8], [1, 20], [3, 0], [3, 2], [4, 10]],
    [[2.3065, 2.11810397], [2.3065, 2.11121424], [13.8358397, 2.1043314], [42.0943916, 2.09745544], [2.63215411, 7.38771571], [2.63215411, 7.37555636], [6.20505468, 7.36340917], [29.38055014, 6.46761175]],
  ],
  [
    [[1, 0], [1, 0], [2, 0], [3, 0], [2, 1], [2, 4], [1, 9], [1, 0], [4, 1]],
    [[0.212, 6.4133], [0.08335672, 8.80630447], [0.08335672, 9.19279765], [0.10314065, 9.17883322], [0.39694781, 9.44009959], [1.18143423, 9.61354039], [0.46667124, 9.85820172], [0.17420786, 9.93862023], [0.84623221, 9.90333834]],
  ],
  [
    [[4, 0], [3, 16], [2, 40], [3, 120]],
    [[8.2956, 1], [56.72280595, 1], [129.07594229, 4.01060897], [334.28461847, 4.00182673]],
  ],
];

test('FSRS-6 bellek durumu başvuru uygulamasıyla aynı', () => {
  for (const [answers, expected] of REFERENCE) {
    let m = null;
    answers.forEach(([grade, days], i) => {
      m = nextMemory(m, grade, days);
      for (const [got, want] of [[m.s, expected[i][0]], [m.d, expected[i][1]]]) {
        assert.ok(Math.abs(got - want) <= Math.max(1e-6, want * 1e-6), `${i}: ${got} != ${want}`);
      }
    });
  }
});

test('aralık ve hatırlama olasılığı', () => {
  assert.deepEqual([intervalFor(10), intervalFor(57.3), intervalFor(10, 0.8), intervalFor(0.01)], [10, 57, 33, 1]);
  assert.ok(Math.abs(retrievability(12.5, 7) - 0.93474754) < 1e-7);
  assert.equal(retrievability(5, 0), 1);
  assert.ok(Math.abs(retrievability(5, 5) - 0.9) < 1e-12);
});

test('gün: gece 4’te döner, ay ve yıl sınırları', () => {
  assert.equal(dayOf(new Date(2026, 11, 23, 3, 59).getTime()), '2026-12-22');
  assert.equal(dayOf(new Date(2026, 11, 23, 4, 0).getTime()), '2026-12-23');
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(dayDiff('2026-02-27', '2026-03-01'), 2);
});

test('yeni kart: öğrenme adımları ve mezuniyet', () => {
  const minutes = (c) => (Date.parse(c.due) - T0) / 60000;
  const a = schedule(null, AGAIN, T0);
  assert.deepEqual([a.st, a.step, minutes(a), a.n, a.lapses, a.first], ['learn', 0, 1, 1, 0, '2026-12-22']);
  assert.equal(minutes(schedule(null, HARD, T0)), 6);
  const g = schedule(null, GOOD, T0);
  assert.deepEqual([g.st, g.step, minutes(g)], ['learn', 1, 10]);
  assert.equal(isDue(g, T0), false);
  assert.equal(isDue(g, T0 + 10 * 60000), true);
  const done = schedule(g, GOOD, T0 + 10 * 60000);
  assert.deepEqual([done.st, done.due, done.n, done.first], ['review', '2026-12-24', 2, '2026-12-22']);
  assert.deepEqual([schedule(null, EASY, T0).st, schedule(null, EASY, T0).due], ['review', '2026-12-30']);
  assert.deepEqual([schedule(g, AGAIN, T0).step, schedule(g, HARD, T0).step], [0, 1]);
});

test('tekrar: aralıklar notla artar, unutulan kart yeniden öğrenilir', () => {
  let c = schedule(null, EASY, T0);
  for (let i = 0; i < 6; i++) {
    const now = T0 + dayDiff('2026-12-22', c.due) * DAY;
    assert.equal(isDue(c, now), true);
    assert.equal(isDue(c, now - DAY), false);
    for (const seed of ['a', 'b', 'c', 'd']) {
      const [h, g, e] = [HARD, GOOD, EASY].map((x) => dayDiff(c.due, schedule(c, x, now, { seed }).due));
      assert.ok(1 <= h && h <= g && g < e, `${h} ${g} ${e}`);
    }
    c = schedule(c, GOOD, now);
  }
  const now = T0 + dayDiff('2026-12-22', c.due) * DAY;
  const lapse = schedule(c, AGAIN, now);
  assert.deepEqual([lapse.st, lapse.lapses, Date.parse(lapse.due) - now], ['relearn', 1, 600000]);
  assert.ok(lapse.s < c.s);
  const back = schedule(lapse, GOOD, now + 600000);
  assert.equal(back.st, 'review');
  assert.ok(dayDiff(dayOf(now), back.due) < dayDiff('2026-12-22', c.due));
  assert.equal(back.lapses, 1, 'öğrenme aşamasındaki tekrar unutma sayılmaz');
});

test('hedef hatırlama oranı yükselince aralık kısalır; girdi değişmez; saat geri giderse çökmez', () => {
  const c = schedule(null, EASY, T0);
  const copy = JSON.stringify(c);
  const at = T0 + 8 * DAY;
  assert.ok(schedule(c, GOOD, at, { retention: 0.95 }).due < schedule(c, GOOD, at, { retention: 0.85 }).due);
  assert.equal(JSON.stringify(c), copy);
  assert.ok(schedule(c, GOOD, T0 - 5 * DAY).s > 0);
  assert.throws(() => schedule(c, 5, at), /Geçersiz not/);
});

test('süre metni', () => {
  assert.equal(describeDue(schedule(null, AGAIN, T0), T0), '1 dk');
  assert.equal(describeDue({ st: 'review', due: '2026-12-26' }, T0), '4 gün');
  assert.equal(describeDue({ st: 'review', due: addDays('2026-12-22', 76) }, T0), '2,5 ay');
  assert.equal(describeDue({ st: 'review', due: addDays('2026-12-22', 730) }, T0), '2 yıl');
});

test('sonraki zaman İngilizce arayüzde İngilizce yazılır', () => {
  setLang('en');
  try {
    const due = (days) => describeDue({ st: 'review', due: addDays('2026-12-22', days) }, T0);
    assert.equal(describeDue(schedule(null, AGAIN, T0), T0), '1 min');
    assert.deepEqual([1, 4, 76, 365, 730].map(due), ['1 day', '4 days', '2.5 months', '1 year', '2 years']);
  } finally {
    setLang('tr');
  }
});
