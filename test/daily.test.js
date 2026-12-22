import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyNotes, dailyParser, isoWeek, monthGrid, neighborDaily } from '../shared/daily.js';

test('günlük not adından tarih', () => {
  assert.equal(dailyParser('YYYY-MM-DD')('2026-12-22'), '2026-12-22');
  assert.equal(dailyParser('YYYY-MM-DD')('2026-02-30'), null);
  assert.equal(dailyParser('YYYY-MM-DD')('2026-12-22 ek'), null);
  assert.equal(dailyParser('YYYY/MM/DD')('2026/12/05'), '2026-12-05');
  assert.equal(dailyParser('YYYY/MM/YYYY-MM-DD')('2026/12/2026-12-05'), '2026-12-05');
  assert.equal(dailyParser('YYYY/MM/YYYY-MM-DD')('2026/11/2026-12-05'), null);
  assert.equal(dailyParser('D.M.YY')('5.1.27'), '2027-01-05');
  assert.equal(dailyParser('MM-DD')('12-22'), null); // Yılı olmayan biçim tek bir güne çevrilemez.
});

test('var olan günlük notlar ve komşuları', () => {
  const days = dailyNotes(['Günlük/2026-12-22.md', 'Günlük/2026-12-01.md', 'Günlük/plan.md', '2026-12-23.md', 'Günlük/alt/2026-12-24.md'], 'Günlük', 'YYYY-MM-DD');
  assert.deepEqual([...days], [['2026-12-22', 'Günlük/2026-12-22.md'], ['2026-12-01', 'Günlük/2026-12-01.md']]);
  assert.equal(neighborDaily(days.keys(), '2026-12-22', -1), '2026-12-01');
  assert.equal(neighborDaily(days.keys(), '2026-12-22', 1), null);
  assert.equal(neighborDaily(days.keys(), '2026-12-10', 1), '2026-12-22');
});

test('ay ızgarası pazartesi başlar, ISO hafta numaraları', () => {
  const dec = monthGrid(2026, 12);
  assert.equal(dec.length, 5);
  assert.deepEqual([dec[0].days[0].date, dec[0].days[0].inMonth, dec[0].days[1].date], ['2026-11-30', false, '2026-12-01']);
  assert.deepEqual(dec.map((w) => w.week), [49, 50, 51, 52, 53]);
  assert.equal(dec.at(-1).days[6].date, '2027-01-03');
  assert.equal(monthGrid(2027, 2).length, 4); // 1 Şubat 2027 pazartesi, 28 gün
  assert.equal(isoWeek('2027-01-04'), 1);
  assert.equal(isoWeek('2024-12-30'), 1);
});
