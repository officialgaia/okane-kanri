/*
 * 日付の計算（画面から独立。ブラウザでは window.OkaneDates、Node では require で読み込める）
 *
 * 日付は "YYYY-MM-DD"、月は "YYYY-MM" の文字列。タイムゾーンの影響を受けないよう UTC で計算する。
 * 「日」の指定は 1〜31。0 または 31 以上は「末日」。その月にない日（2月30日など）は末日に丸める。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OkaneDates = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function parse(s) {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d || 1));
  }
  function fmt(dt) {
    return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
  }
  function ym(y, m) {
    return y + '-' + String(m).padStart(2, '0');
  }
  function addDays(date, n) {
    const d = parse(date);
    d.setUTCDate(d.getUTCDate() + n);
    return fmt(d);
  }
  function dayOfWeek(date) {
    return parse(date).getUTCDay(); // 0=日 … 6=土
  }
  function daysInMonth(y, m) {
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  }
  /** "YYYY-MM" に n か月足す */
  function addMonths(month, n) {
    const [y, m] = month.split('-').map(Number);
    const t = y * 12 + (m - 1) + n;
    return ym(Math.floor(t / 12), (t % 12) + 1);
  }
  function monthOf(date) {
    return date.slice(0, 7);
  }
  /** 月の差（b − a）。"YYYY-MM" どうし */
  function monthDiff(a, b) {
    const [ay, am] = a.split('-').map(Number);
    const [by, bm] = b.split('-').map(Number);
    return (by - ay) * 12 + (bm - am);
  }
  /** a から b までの月の一覧（両端を含む） */
  function monthsBetween(a, b) {
    const out = [];
    for (let m = a; m <= b; m = addMonths(m, 1)) out.push(m);
    return out;
  }
  /** その月の day 日。0・31 以上は末日、その月にない日は末日 */
  function dateInMonth(month, day) {
    const [y, m] = month.split('-').map(Number);
    const last = daysInMonth(y, m);
    let d = Number(day) || 0;
    if (d <= 0 || d > last) d = last;
    return ym(y, m) + '-' + String(d).padStart(2, '0');
  }
  function lastDayOf(month) {
    return dateInMonth(month, 0);
  }

  // ---------- 営業日 ----------
  /** isHoliday(date) は祝日かどうか。渡さなければ土日だけで判定 */
  function isBusinessDay(date, isHoliday) {
    const w = dayOfWeek(date);
    if (w === 0 || w === 6) return false;
    return !(isHoliday && isHoliday(date));
  }
  /**
   * 土日祝のときにずらす。rule: 'next'（翌営業日） | 'prev'（前営業日） | 'none'（ずらさない）
   */
  function adjust(date, rule, isHoliday) {
    if (rule !== 'next' && rule !== 'prev') return date;
    const step = rule === 'next' ? 1 : -1;
    let d = date;
    for (let i = 0; i < 31 && !isBusinessDay(d, isHoliday); i++) d = addDays(d, step);
    return d;
  }

  // ---------- クレジットカード ----------
  /**
   * card = { closingDay, payDay, payMonthOffset, shift }
   *   closingDay: 締め日（0 = 末日）
   *   payDay: 引き落とし日（0 = 末日）
   *   payMonthOffset: 締めた月から何か月後に引き落とすか（1 = 翌月）
   *   shift: 引き落とし日が土日祝のとき（初期値 'next' = 翌営業日）
   */
  /** payMonth（"YYYY-MM"）に引き落とされる日 */
  function cardPayDate(card, payMonth, isHoliday) {
    return adjust(dateInMonth(payMonth, card.payDay), card.shift || 'next', isHoliday);
  }
  /** payMonth に引き落とされる請求の、利用期間（締め日の翌日〜締め日） */
  function cardUsagePeriod(card, payMonth) {
    const closeMonth = addMonths(payMonth, -(Number(card.payMonthOffset) || 0));
    const to = dateInMonth(closeMonth, card.closingDay);
    const from = addDays(dateInMonth(addMonths(closeMonth, -1), card.closingDay), 1);
    return { from, to, closeMonth };
  }
  /** 利用日 date の分が何月に引き落とされるか */
  function cardPayMonthOf(card, date) {
    const m = monthOf(date);
    const close = date <= dateInMonth(m, card.closingDay) ? m : addMonths(m, 1);
    return addMonths(close, Number(card.payMonthOffset) || 0);
  }

  // ---------- 定期の入出金 ----------
  /**
   * rec = { everyMonths, startMonth, endMonth, activeMonths }
   *   everyMonths: 何か月ごとか（1 = 毎月、12 = 毎年）。startMonth から数える
   *   activeMonths: [1..12] を指定するとその月だけ（everyMonths より優先）
   *   startMonth / endMonth: "YYYY-MM"。省略すると期限なし
   */
  function occursIn(rec, month) {
    if (rec.startMonth && month < rec.startMonth) return false;
    if (rec.endMonth && month > rec.endMonth) return false;
    if (Array.isArray(rec.activeMonths) && rec.activeMonths.length) {
      return rec.activeMonths.map(Number).includes(Number(month.slice(5)));
    }
    const every = Math.max(1, Number(rec.everyMonths) || 1);
    if (every === 1) return true;
    const base = rec.startMonth || month;
    return ((monthDiff(base, month) % every) + every) % every === 0;
  }

  return {
    parse, fmt, addDays, dayOfWeek, daysInMonth, addMonths, monthOf, monthDiff, monthsBetween,
    dateInMonth, lastDayOf, isBusinessDay, adjust, cardPayDate, cardUsagePeriod, cardPayMonthOf, occursIn,
  };
});
