const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../lib/dates.js');
const H = require('../lib/holidays.js');

const hol = H.createTable().isHoliday;

test('月末・存在しない日は末日に丸める', () => {
  assert.equal(D.dateInMonth('2026-02', 31), '2026-02-28');
  assert.equal(D.dateInMonth('2028-02', 30), '2028-02-29'); // うるう年
  assert.equal(D.dateInMonth('2026-04', 31), '2026-04-30');
  assert.equal(D.dateInMonth('2026-01', 0), '2026-01-31'); // 0 = 末日
  assert.equal(D.dateInMonth('2026-06', 15), '2026-06-15');
});

test('月の足し算は年をまたぐ', () => {
  assert.equal(D.addMonths('2026-12', 1), '2027-01');
  assert.equal(D.addMonths('2026-01', -1), '2025-12');
  assert.equal(D.addMonths('2026-05', 14), '2027-07');
  assert.deepEqual(D.monthsBetween('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01', '2027-02']);
});

test('土日祝のずらし：翌営業日・前営業日・ずらさない', () => {
  // 2026-01-10 は土曜、01-12 は成人の日（月）
  assert.equal(D.adjust('2026-01-10', 'next', hol), '2026-01-13');
  assert.equal(D.adjust('2026-01-10', 'prev', hol), '2026-01-09');
  assert.equal(D.adjust('2026-01-10', 'none', hol), '2026-01-10');
  // 平日はそのまま
  assert.equal(D.adjust('2026-01-14', 'next', hol), '2026-01-14');
  // ゴールデンウィーク：2026-05-02(土)〜05-06(振替休日) → 05-07
  assert.equal(D.adjust('2026-05-02', 'next', hol), '2026-05-07');
  assert.equal(D.adjust('2026-05-06', 'prev', hol), '2026-05-01');
});

test('祝日を渡さなければ土日だけで判定する', () => {
  assert.equal(D.adjust('2026-01-10', 'next'), '2026-01-12'); // 成人の日も営業日扱い
  assert.equal(D.isBusinessDay('2026-01-12'), true);
  assert.equal(D.isBusinessDay('2026-01-12', hol), false);
});

test('前倒しで月をまたぐ（1日が土曜）', () => {
  // 2026-08-01 は土曜 → 前営業日は 07-31(金)
  assert.equal(D.adjust('2026-08-01', 'prev', hol), '2026-07-31');
});

test('カード：月末締め翌月27日払い', () => {
  const card = { closingDay: 0, payDay: 27, payMonthOffset: 1, shift: 'next' };
  // 2026-12-27 は日曜 → 28日(月)
  assert.equal(D.cardPayDate(card, '2026-12', hol), '2026-12-28');
  assert.deepEqual(D.cardUsagePeriod(card, '2026-12'), { from: '2026-11-01', to: '2026-11-30', closeMonth: '2026-11' });
  assert.equal(D.cardPayMonthOf(card, '2026-11-30'), '2026-12');
  assert.equal(D.cardPayMonthOf(card, '2026-12-01'), '2027-01');
});

test('カード：15日締め翌月10日払い（2月をまたぐ利用期間）', () => {
  const card = { closingDay: 15, payDay: 10, payMonthOffset: 1, shift: 'next' };
  assert.deepEqual(D.cardUsagePeriod(card, '2026-04'), { from: '2026-02-16', to: '2026-03-15', closeMonth: '2026-03' });
  assert.equal(D.cardPayMonthOf(card, '2026-03-15'), '2026-04');
  assert.equal(D.cardPayMonthOf(card, '2026-03-16'), '2026-05');
  // 2026-10-10 は土曜、10-12 はスポーツの日 → 10-13
  assert.equal(D.cardPayDate(card, '2026-10', hol), '2026-10-13');
});

test('カード：30日締めは2月なら末日締め、月末払いは末日', () => {
  const card = { closingDay: 30, payDay: 31, payMonthOffset: 1, shift: 'none' };
  assert.deepEqual(D.cardUsagePeriod(card, '2026-03'), { from: '2026-01-31', to: '2026-02-28', closeMonth: '2026-02' });
  assert.equal(D.cardPayDate(card, '2026-02', hol), '2026-02-28');
  assert.equal(D.cardPayDate(card, '2026-04', hol), '2026-04-30');
});

test('カード：翌々月払い', () => {
  const card = { closingDay: 5, payDay: 2, payMonthOffset: 2, shift: 'next' };
  assert.equal(D.cardPayMonthOf(card, '2026-11-05'), '2027-01');
  assert.equal(D.cardPayMonthOf(card, '2026-11-06'), '2027-02');
});

test('定期の入出金：毎月・2か月ごと・月を指定・期間', () => {
  assert.equal(D.occursIn({}, '2026-07'), true);
  const bi = { everyMonths: 2, startMonth: '2026-01' };
  assert.equal(D.occursIn(bi, '2026-03'), true);
  assert.equal(D.occursIn(bi, '2026-04'), false);
  assert.equal(D.occursIn(bi, '2025-12'), false); // 開始前
  const yearly = { everyMonths: 12, startMonth: '2026-04' };
  assert.equal(D.occursIn(yearly, '2027-04'), true);
  assert.equal(D.occursIn(yearly, '2027-05'), false);
  const picked = { activeMonths: [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2] }; // 3月だけ入金なし
  assert.equal(D.occursIn(picked, '2027-03'), false);
  assert.equal(D.occursIn(picked, '2027-02'), true);
  assert.equal(D.occursIn({ endMonth: '2027-03' }, '2027-04'), false);
});

test('祝日の計算（2025年・2026年は内閣府の発表と一致）', () => {
  const y2025 = ['2025-01-01', '2025-01-13', '2025-02-11', '2025-02-23', '2025-02-24', '2025-03-20', '2025-04-29', '2025-05-03', '2025-05-04', '2025-05-05', '2025-05-06', '2025-07-21', '2025-08-11', '2025-09-15', '2025-09-23', '2025-10-13', '2025-11-03', '2025-11-23', '2025-11-24'];
  const y2026 = ['2026-01-01', '2026-01-12', '2026-02-11', '2026-02-23', '2026-03-20', '2026-04-29', '2026-05-03', '2026-05-04', '2026-05-05', '2026-05-06', '2026-07-20', '2026-08-11', '2026-09-21', '2026-09-22', '2026-09-23', '2026-10-12', '2026-11-03', '2026-11-23'];
  assert.deepEqual(Object.keys(H.compute(2025)).sort(), y2025);
  assert.deepEqual(Object.keys(H.compute(2026)).sort(), y2026);
  assert.equal(H.compute(2026)['2026-09-22'], '国民の休日');
  assert.equal(H.compute(2027)['2027-03-22'], '振替休日'); // 春分の日(3/21)が日曜
});

test('APIから取れた年はAPIのデータを使う', () => {
  const t = H.createTable({ '2026-01-01': '元日', '2026-06-15': 'テスト用の休日' });
  assert.equal(t.isHoliday('2026-06-15'), true);
  assert.equal(t.isHoliday('2026-01-12'), false); // API の年は API だけ
  assert.equal(t.isHoliday('2027-01-11'), true); // ほかの年は計算
});
