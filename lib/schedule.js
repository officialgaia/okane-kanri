/*
 * 設定から入出金の予定を作る（ブラウザでは window.OkaneSchedule、Node では require）
 *
 * 予定（イベント）の形：
 * { id, date, type: 'in'|'out', amount, accountId, name, kind: 'salary'|'recurring'|'card'|'oneoff',
 *   category, status, ref }
 *   status: 'planned'（設定どおり） | 'changed'（その月だけ変更） | 'estimate'（見込み） | 'confirmed'（確定・実額） | 'missing'（未入力）
 */
(function (root, factory) {
  const api = factory(root.OkaneDates || (typeof require === 'function' ? require('./dates.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OkaneSchedule = api;
})(typeof self !== 'undefined' ? self : this, function (D) {
  'use strict';

  /**
   * from〜to（"YYYY-MM-DD"、両端を含む）の予定。
   * ctx.isHoliday: 祝日の判定（なければ土日だけ）
   * ctx.salaryPayments: 給料の支給 [{ key, rawDate, amount, label }]（salary.js が作る）
   */
  function build(data, from, to, ctx) {
    ctx = ctx || {};
    const hol = ctx.isHoliday;
    const out = [];
    const inRange = (d) => d >= from && d <= to;
    // ずらしで月をまたぐことがあるので、前後 1 か月ずつ広く見る
    const months = D.monthsBetween(D.addMonths(D.monthOf(from), -1), D.addMonths(D.monthOf(to), 1));

    (data.recurring || []).forEach((r) => {
      months.forEach((m) => {
        if (!D.occursIn(r, m)) return;
        const o = (r.overrides || {})[m];
        if (o && o.skip) return;
        const date = D.adjust(D.dateInMonth(m, r.day), r.shift || 'none', hol);
        if (!inRange(date)) return;
        // 毎月の入金は、カードと同じく月ごとに金額を入れる（見込み／確定）。入れていない月は「未入力」
        const isIn = r.type === 'in';
        out.push({
          id: `rec:${r.id}:${m}`, date, type: r.type, accountId: r.accountId,
          amount: isIn ? (o ? o.amount : 0) : (o ? o.amount : r.amount),
          name: r.name, kind: 'recurring', category: r.category,
          status: isIn ? (o ? o.status || 'estimate' : 'missing') : (o ? 'changed' : 'planned'),
          ref: { id: r.id, month: m },
        });
      });
    });

    (data.cards || []).forEach((c) => {
      months.forEach((m) => {
        const date = D.cardPayDate(c, m, hol);
        if (!inRange(date)) return;
        const bill = ((data.cardBills || {})[c.id] || {})[m];
        out.push({
          id: `card:${c.id}:${m}`, date, type: 'out', amount: bill ? bill.amount : 0, accountId: c.accountId,
          name: c.name, kind: 'card', category: 'クレジットカード',
          status: bill ? bill.status : 'missing', ref: { id: c.id, month: m, period: D.cardUsagePeriod(c, m) },
        });
      });
    });

    (data.oneoffs || []).forEach((o) => {
      if (!inRange(o.date)) return;
      out.push({
        id: `one:${o.id}`, date: o.date, type: o.type, amount: o.amount, accountId: o.accountId,
        name: o.name, kind: 'oneoff', category: o.type === 'in' ? '臨時収入' : '臨時の出費', status: 'planned', ref: { id: o.id },
      });
    });

    const sal = data.salary || {};
    (ctx.salaryPayments || []).forEach((p) => {
      const date = D.adjust(p.rawDate, sal.shift || 'prev', hol);
      if (!inRange(date)) return;
      const actual = (sal.overrides || {})[p.key];
      const has = actual != null;
      if (!has && !p.amount) return; // 働いていない期間は出さない
      out.push({
        id: `sal:${p.key}`, date, type: 'in', amount: has ? actual : p.amount, accountId: sal.accountId,
        name: '給料', kind: 'salary', category: '給料', status: has ? 'confirmed' : 'estimate',
        ref: { key: p.key, label: p.label, planned: p.amount, rawDate: p.rawDate },
      });
    });

    return sortEvents(out);
  }

  /** 日付順。同じ日は出金を先に（残高不足を見落とさないよう、厳しめに見る） */
  function sortEvents(list) {
    return list.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.type === b.type ? 0 : a.type === 'out' ? -1 : 1));
  }

  return { build, sortEvents };
});
