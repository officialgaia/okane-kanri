const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const M = require('../lib/model.js');
const S = require('../lib/schedule.js');
const B = require('../lib/balance.js');
const Sal = require('../lib/salary.js');
const H = require('../lib/holidays.js');

const hol = H.createTable().isHoliday;

// すべて架空の値
function data(over) {
  return M.normalize(Object.assign({
    accounts: [{ id: 'a1', name: '架空銀行', balance: 10000, balanceAsOf: '2026-11-30' }],
    cards: [{ id: 'c1', name: '架空カード', closingDay: 0, payDay: 27, payMonthOffset: 1, shift: 'next', accountId: 'a1' }],
    cardBills: { c1: { '2026-12': { amount: 8000, status: 'confirmed' }, '2027-01': { amount: 3000, status: 'estimate' } } },
    recurring: [
      { id: 'r1', type: 'in', name: '仕送り', day: 1, accountId: 'a1', overrides: { '2026-12': { amount: 5000, status: 'confirmed' }, '2027-01': { amount: 5000 } } },
      { id: 'r2', type: 'out', name: '家賃', amount: 4000, day: 31, shift: 'next', accountId: 'a1', overrides: { '2027-01': { amount: 4500 } } },
      { id: 'r3', type: 'in', name: '奨学金', day: 11, shift: 'prev', accountId: 'a1', overrides: { '2026-12': { skip: true }, '2027-01': { amount: 2000 } } },
    ],
    oneoffs: [{ id: 'o1', date: '2026-12-24', type: 'out', name: 'プレゼント', amount: 1500, accountId: 'a1' }],
  }, over || {}));
}

test('定期・カード・臨時の予定を作る', () => {
  const ev = S.build(data(), '2026-12-01', '2027-01-31', { isHoliday: hol });
  assert.deepEqual(ev.map((e) => `${e.date} ${e.name} ${e.type === 'in' ? '+' : '-'}${e.amount} ${e.status}`), [
    '2026-12-01 仕送り +5000 confirmed',
    '2026-12-24 プレゼント -1500 planned',
    '2026-12-28 架空カード -8000 confirmed', // 12/27 は日曜 → 翌営業日
    '2026-12-31 家賃 -4000 planned', // 31日指定。12/31(木)はそのまま
    '2027-01-01 仕送り +5000 estimate', // ずらさない設定なので元日でもそのまま
    '2027-01-08 奨学金 +2000 estimate', // 1/11 は成人の日、1/9・1/10 は土日 → 前営業日 1/8
    '2027-01-27 架空カード -3000 estimate',
  ]);
});

test('月末の家賃・ずらし・その月だけの変更', () => {
  const ev = S.build(data(), '2026-12-01', '2027-02-28', { isHoliday: hol }).filter((e) => e.name === '家賃');
  assert.deepEqual(ev.map((e) => [e.date, e.amount, e.status]), [
    ['2026-12-31', 4000, 'planned'],
    ['2027-02-01', 4500, 'changed'], // 1/31 は日曜 → 2/1、1月分だけ 4500
    // 2月分は 2/28(日) → 3/1 になるので範囲外
  ]);
});

test('入金がない月はスキップ、ずらした結果で範囲を判定', () => {
  const ev = S.build(data(), '2026-12-01', '2027-01-31', { isHoliday: hol });
  const sch = ev.filter((e) => e.name === '奨学金');
  assert.deepEqual(sch.map((e) => e.date), ['2027-01-08']); // 12月はなし
  const ev2 = S.build(data(), '2026-12-01', '2027-01-31', { isHoliday: hol });
  assert.ok(ev2.every((e) => e.date >= '2026-12-01' && e.date <= '2027-01-31'));
});

test('カードの請求額が未入力なら「未入力」', () => {
  const ev = S.build(data(), '2027-02-01', '2027-03-05', { isHoliday: hol }).filter((e) => e.kind === 'card'); // 2/27 は土曜 → 3/1
  assert.equal(ev.length, 1);
  assert.equal(ev[0].status, 'missing');
  assert.equal(ev[0].amount, 0);
  assert.deepEqual(ev[0].ref.period, { from: '2027-01-01', to: '2027-01-31', closeMonth: '2027-01' });
});

test('給料：支給日のずらし（前倒し・後ろ倒し）と実額の上書き', () => {
  const pays = [
    { key: '2026-12#1', rawDate: '2026-12-25', amount: 30000, label: '12月1〜15日分' },
    { key: '2026-11#2', rawDate: '2026-12-10', amount: 0, label: '11月16〜30日分' }, // 働いていない
    { key: '2026-12#2', rawDate: '2027-01-10', amount: 20000, label: '12月16〜31日分' },
  ];
  let ev = S.build(data({ salary: { accountId: 'a1', shift: 'prev' } }), '2026-12-01', '2027-01-31', { isHoliday: hol, salaryPayments: pays }).filter((e) => e.kind === 'salary');
  // 2027-01-10 は日曜、1/11 は成人の日 → 前倒しで 1/8(金)
  assert.deepEqual(ev.map((e) => [e.date, e.amount, e.status]), [['2026-12-25', 30000, 'estimate'], ['2027-01-08', 20000, 'estimate']]);
  ev = S.build(data({ salary: { accountId: 'a1', shift: 'next', overrides: { '2026-12#1': 28123 } } }), '2026-12-01', '2027-01-31', { isHoliday: hol, salaryPayments: pays }).filter((e) => e.kind === 'salary');
  assert.deepEqual(ev.map((e) => [e.date, e.amount, e.status]), [['2026-12-25', 28123, 'confirmed'], ['2027-01-12', 20000, 'estimate']]);
});

test('同じ日は出金を先に並べる', () => {
  const d = data({ recurring: [
    { id: 'x', type: 'in', name: '入', amount: 1, day: 10, accountId: 'a1' },
    { id: 'y', type: 'out', name: '出', amount: 1, day: 10, accountId: 'a1' },
  ], cards: [], oneoffs: [] });
  assert.deepEqual(S.build(d, '2027-03-01', '2027-03-31').map((e) => e.name), ['出', '入']);
});

test('残高の動きと不足の警告', () => {
  const d = data();
  const ev = S.build(d, '2026-12-01', '2027-01-31', { isHoliday: hol });
  const p = B.project(d.accounts, ev, 0).a1;
  // 10000 +5000 -1500 -8000 -4000(12/31) = 1500 → 1/1 +5000 = 6500 → 1/8 +2000 = 8500 → 1/27 -3000 = 5500
  assert.equal(B.balanceAt(p, '2026-12-28'), 5500);
  assert.equal(B.balanceAt(p, '2026-12-31'), 1500);
  assert.equal(B.balanceAt(p, '2027-01-31'), 5500);
  assert.equal(p.warnings.length, 0);
  const p2 = B.project(d.accounts, ev, 3000).a1;
  assert.deepEqual(p2.warnings.map((w) => [w.event.date, w.balance, w.shortfall]), [['2026-12-31', 1500, 1500]]);
});

test('残高を入れた日までの入出金は反映済みとして数えない', () => {
  const d = data({ accounts: [{ id: 'a1', name: '架空銀行', balance: 100, balanceAsOf: '2026-12-24' }] });
  const ev = S.build(d, '2026-12-01', '2026-12-28', { isHoliday: hol });
  const p = B.project(d.accounts, ev, 0).a1;
  assert.deepEqual(p.rows.map((r) => r.event.date), ['2026-12-28']); // 12/1 と 12/24 は数えない
  assert.equal(p.warnings[0].balance, -7900);
});

test('カード番号や下4桁は保存しない', () => {
  const d = M.normalize({ cards: [{ id: 'c', name: 'x', number: '4111111111111111', last4: '1234' }] });
  assert.equal(d.cards[0].number, undefined);
  assert.equal(d.cards[0].last4, undefined);
});

// ---------- kyuryo-keisan との連携 ----------
test('kyuryo-keisan のデータは読むだけ（書き込まない）', () => {
  const calls = [];
  const storage = {
    getItem: (k) => { calls.push(['get', k]); return JSON.stringify({ settings: {}, shifts: [] }); },
    setItem: () => calls.push(['set']), removeItem: () => calls.push(['remove']),
  };
  const r = Sal.readLinked(storage);
  assert.equal(r.error, null);
  assert.deepEqual(calls, [['get', 'kyuryo-keisan:v1']]);
  assert.equal(Sal.readLinked({ getItem: () => null }).error, 'notfound');
  assert.equal(Sal.readLinked({ getItem: () => '{壊れた' }).error, 'format');
});

test('バックアップファイルの読み込み', () => {
  const r = Sal.parseBackup(JSON.stringify({ app: 'kyuryo-keisan', version: 2, settings: {}, shifts: [] }));
  assert.deepEqual(r.shifts, []);
  assert.throws(() => Sal.parseBackup('{"accounts":[]}'));
});

// 隣に kyuryo-keisan がある（または KYURYO_CALC で指定した）ときだけ、本物の calc.js で確かめる
const calcPath = process.env.KYURYO_CALC || path.join(__dirname, '..', '..', 'kyuryo-keisan', 'calc.js');
test('本物の calc.js で月2回払いの支給額を取り出す', { skip: !fs.existsSync(calcPath) && 'kyuryo-keisan/calc.js が見つからない' }, () => {
  const Calc = require(calcPath);
  const settings = Calc.defaultSettings();
  settings.wages = [{ id: 'w1', name: '通常', hourly: 1000 }];
  const shifts = [
    { id: '1', date: '2026-11-03', start: '10:00', end: '13:00', breakMin: 0, wageId: 'w1', hourly: 1000 }, // 3000
    { id: '2', date: '2026-11-20', start: '10:00', end: '12:00', breakMin: 0, wageId: 'w1', hourly: 1000 }, // 2000
  ];
  const before = JSON.stringify({ settings, shifts });
  const p = Sal.payments(Calc, { settings, shifts }, '2026-11', '2026-12');
  assert.deepEqual(p.filter((x) => x.amount).map((x) => [x.key, x.label, x.rawDate, x.amount]), [
    ['2026-11#1', '11月1〜15日分', '2026-11-25', 3000],
    ['2026-11#2', '11月16〜30日分', '2026-12-10', 2000],
  ]);
  assert.equal(JSON.stringify({ settings, shifts }), before); // 元のデータは変わらない
});

test('カードの画像は縮小した data URL だけ保存する', () => {
  const ok = 'data:image/jpeg;base64,' + 'A'.repeat(100);
  const d = M.normalize({
    cards: [{ id: 'c1', name: 'x', image: ok }, { id: 'c2', name: 'y', image: 'https://example.com/a.png' }, { id: 'c3', name: 'z', image: 'data:image/jpeg;base64,' + 'A'.repeat(500000) }],
    accounts: [{ id: 'a1', name: 'b', image: ok }],
  });
  assert.deepEqual(d.cards.map((c) => c.image), [ok, '', '']);
  assert.equal(d.accounts[0].image, ok);
});

test('用意したカードの画像（assets/cards/）はパスのまま保存する', () => {
  const d = M.normalize({ cards: [{ id: 'c', name: 'x', image: 'assets/cards/rakuten.jpg' }, { id: 'd', name: 'y', image: '../secret.jpg' }] });
  assert.deepEqual(d.cards.map((c) => c.image), ['assets/cards/rakuten.jpg', '']);
  M.CARD_PRESETS.concat(M.ACCOUNT_PRESETS).forEach((p) => {
    assert.ok(fs.existsSync(path.join(__dirname, '..', p.image)), p.image);
  });
});

test('前の名前（セゾンパール）で登録したカードはセゾンプラチナに直す', () => {
  const d = M.normalize({ cards: [
    { id: 'a', name: 'セゾンパール・アメックス', image: 'assets/cards/saison-amex.jpg' },
    { id: 'b', name: '自分でつけた名前', image: 'assets/cards/saison-amex.jpg' },
  ] });
  assert.deepEqual(d.cards.map((c) => c.name), ['セゾンプラチナ・アメックス', '自分でつけた名前']);
  // 画像も新しいファイルに付け替える
  assert.deepEqual(d.cards.map((c) => c.image), ['assets/cards/saison-platinum.jpg', 'assets/cards/saison-platinum.jpg']);
});

test('セゾンパールの名前は、画像の付け方や「・」の有無に関係なく直す', () => {
  const d = M.normalize({ cards: [
    { id: 'a', name: 'セゾンパールアメックス' },
    { id: 'b', name: 'セゾンパール・アメックス', image: 'data:image/jpeg;base64,AAAA' },
    { id: 'c', name: 'セゾンパール・アメリカン・エキスプレス' },
    { id: 'd', name: 'セゾンゴールド' },
  ] });
  assert.deepEqual(d.cards.map((c) => c.name), ['セゾンプラチナ・アメックス', 'セゾンプラチナ・アメックス', 'セゾンプラチナ・アメックス', 'セゾンゴールド']);
});

test('毎月の入金は、金額を入れていない月は「未入力」（固定費はいつもの金額）', () => {
  const d = M.normalize({ recurring: [
    { id: 'i', type: 'in', name: '仕送り', amount: 9999, day: 5, accountId: 'a1', overrides: { '2027-03': { amount: 7000, status: 'confirmed' } } },
    { id: 'o', type: 'out', name: '家賃', amount: 4000, day: 5, accountId: 'a1' },
  ] });
  const ev = S.build(d, '2027-03-01', '2027-04-30');
  assert.deepEqual(ev.map((e) => [e.date, e.name, e.amount, e.status]), [
    ['2027-03-05', '家賃', 4000, 'planned'],
    ['2027-03-05', '仕送り', 7000, 'confirmed'],
    ['2027-04-05', '家賃', 4000, 'planned'],
    ['2027-04-05', '仕送り', 0, 'missing'],
  ]);
});
