/*
 * 口座ごとの残高の動きと、残高不足の判定（ブラウザでは window.OkaneBalance、Node では require）
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OkaneBalance = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * accounts: [{ id, balance, balanceAsOf }]
   * events: schedule.build の結果（日付順）。balanceAsOf の翌日以降のものだけを残高に足し引きする
   * minBalance: これを下回る引き落としを警告する（初期値 0）
   * 戻り値 { [accountId]: { start, asOf, rows: [{ event, balance }], warnings: [{ event, balance, shortfall }] } }
   */
  function project(accounts, events, minBalance) {
    const min = Number(minBalance) || 0;
    const res = {};
    accounts.forEach((a) => {
      let bal = Number(a.balance) || 0;
      const rows = [];
      const warnings = [];
      events.forEach((e) => {
        if (e.accountId !== a.id || (a.balanceAsOf && e.date <= a.balanceAsOf)) return;
        bal += e.type === 'in' ? e.amount : -e.amount;
        rows.push({ event: e, balance: bal });
        if (e.type === 'out' && e.amount > 0 && bal < min) warnings.push({ event: e, balance: bal, shortfall: min - bal });
      });
      res[a.id] = { start: Number(a.balance) || 0, asOf: a.balanceAsOf, rows, warnings };
    });
    return res;
  }

  /** date の終わりの時点の残高 */
  function balanceAt(p, date) {
    let bal = p.start;
    for (const r of p.rows) {
      if (r.event.date > date) break;
      bal = r.balance;
    }
    return bal;
  }

  return { project, balanceAt };
});
