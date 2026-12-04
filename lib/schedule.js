/*
 * 設定から入出金の予定を作る（ブラウザでは window.OkaneSchedule、Node では require）
 *
 * 予定（イベント）の形：
 * { id, date, type: 'in'|'out', amount, accountId, name, kind: 'recurring'|'card'|'oneoff',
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
   */
  function build(data, from, to, ctx) {
    ctx = ctx || {};
    const hol = ctx.isHoliday;
    const out = [];
    const inRange = (d) => d >= from && d <= to;
    // ずらしで月をまたぐことがあるので、前後 1 か月ずつ広く見る
    const months = D.monthsBetween(D.addMonths(D.monthOf(from), -1), D.addMonths(D.monthOf(to), 1));

    const cards = data.cards || [];
    const viaCard = (r) => r.type === 'out' && r.cardId && cards.some((c) => c.id === r.cardId);

    (data.recurring || []).forEach((r) => {
      if (viaCard(r)) return; // カード払いのサブスクは、カードの請求に入る（下）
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

    cards.forEach((c) => {
      const mySubs = (data.recurring || []).filter((r) => viaCard(r) && r.cardId === c.id);
      months.forEach((m) => {
        const date = D.cardPayDate(c, m, hol);
        if (!inRange(date)) return;
        const bill = ((data.cardBills || {})[c.id] || {})[m];
        const period = D.cardUsagePeriod(c, m);
        const subs = subsInPeriod(mySubs, period);
        const subsTotal = subs.reduce((a, x) => a + x.amount, 0);
        // 請求額を入れるまでは、サブスクの合計を見込みとして引く（状態は「未入力」のまま）
        out.push({
          id: `card:${c.id}:${m}`, date, type: 'out', amount: bill ? bill.amount : subsTotal, accountId: c.accountId,
          name: c.name, kind: 'card', category: 'クレジットカード',
          status: bill ? bill.status : 'missing', ref: { id: c.id, month: m, period, subs, subsTotal },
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

    return sortEvents(out);
  }

  /** 利用期間（period.from〜to）にカードに請求されるサブスク [{ id, name, date, amount }] */
  function subsInPeriod(subs, period) {
    const list = [];
    subs.forEach((r) => {
      D.monthsBetween(D.monthOf(period.from), D.monthOf(period.to)).forEach((m) => {
        if (!D.occursIn(r, m)) return;
        const o = (r.overrides || {})[m];
        if (o && o.skip) return;
        const date = D.dateInMonth(m, r.day);
        if (date < period.from || date > period.to) return;
        list.push({ id: r.id, name: r.name, date, amount: o ? o.amount : r.amount });
      });
    });
    return list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  /** 日付順。同じ日は出金を先に（残高不足を見落とさないよう、厳しめに見る） */
  function sortEvents(list) {
    return list.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.type === b.type ? 0 : a.type === 'out' ? -1 : 1));
  }

  return { build, sortEvents, subsInPeriod };
});
