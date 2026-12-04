/*
 * 日本の祝日（ブラウザでは window.OkaneHolidays、Node では require）
 *
 * 1. 祝日法のルールから計算する（ネットにつながらなくても使える。2020年以降の法律にもとづく）
 * 2. 外部API（holidays-jp）から取れた年は、そちらを優先する（法律の改正や特例に追従するため）
 * 3. どちらも使えないときは土日だけで判定する（isHoliday を渡さない）
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OkaneHolidays = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const pad = (n) => String(n).padStart(2, '0');
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const dow = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  /** m 月の第 n 月曜日 */
  function nthMonday(y, m, n) {
    const first = dow(y, m, 1);
    return 1 + ((8 - first) % 7) + (n - 1) * 7;
  }
  // 春分・秋分の日（1980〜2099年に使える近似式）
  const vernal = (y) => Math.floor(20.8431 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
  const autumnal = (y) => Math.floor(23.2488 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));

  /** y 年の祝日 { 'YYYY-MM-DD': 名前 }（振替休日・国民の休日を含む） */
  function compute(y) {
    const h = {};
    const add = (m, d, name) => (h[iso(y, m, d)] = name);
    add(1, 1, '元日');
    add(1, nthMonday(y, 1, 2), '成人の日');
    add(2, 11, '建国記念の日');
    add(2, 23, '天皇誕生日');
    add(3, vernal(y), '春分の日');
    add(4, 29, '昭和の日');
    add(5, 3, '憲法記念日');
    add(5, 4, 'みどりの日');
    add(5, 5, 'こどもの日');
    add(7, nthMonday(y, 7, 3), '海の日');
    add(8, 11, '山の日');
    add(9, nthMonday(y, 9, 3), '敬老の日');
    add(9, autumnal(y), '秋分の日');
    add(10, nthMonday(y, 10, 2), 'スポーツの日');
    add(11, 3, '文化の日');
    add(11, 23, '勤労感謝の日');

    const next = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    // 国民の休日：前後を祝日にはさまれた平日（敬老の日と秋分の日の間など）
    Object.keys(h).forEach((d) => {
      const mid = next(d, 1);
      if (!h[mid] && h[next(d, 2)] && new Date(mid + 'T00:00:00Z').getUTCDay() !== 0) h[mid] = '国民の休日';
    });
    // 振替休日：日曜の祝日のあと、最初の祝日でない日
    Object.keys(h).sort().forEach((d) => {
      if (new Date(d + 'T00:00:00Z').getUTCDay() !== 0 || h[d] === '振替休日') return;
      let s = next(d, 1);
      while (h[s]) s = next(s, 1);
      h[s] = '振替休日';
    });
    return h;
  }

  /**
   * 祝日の表を作る。fetched = API から取った { 'YYYY-MM-DD': 名前 }（なくてもよい）。
   * fetched に含まれる年はそちらを使い、ほかの年は計算で補う。
   */
  function createTable(fetched) {
    const apiYears = new Set(Object.keys(fetched || {}).map((d) => d.slice(0, 4)));
    const cache = {};
    function yearTable(y) {
      if (!cache[y]) {
        if (apiYears.has(String(y))) {
          cache[y] = {};
          Object.keys(fetched).forEach((d) => { if (d.startsWith(y + '-')) cache[y][d] = fetched[d]; });
        } else {
          cache[y] = y >= 2020 && y <= 2099 ? compute(y) : {};
        }
      }
      return cache[y];
    }
    const nameOf = (date) => yearTable(Number(date.slice(0, 4)))[date] || null;
    return { nameOf, isHoliday: (date) => !!nameOf(date), source: apiYears.size ? 'api' : 'computed' };
  }

  return { compute, createTable, API_URL: 'https://holidays-jp.github.io/api/v1/date.json' };
});
