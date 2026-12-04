/*
 * kyuryo-keisan（給料計算）との連携（ブラウザでは window.OkaneSalary、Node では require）
 *
 * - kyuryo-keisan のデータ（localStorage 'kyuryo-keisan:v1'）は読み取るだけで、書き込まない
 * - 支給額の計算は kyuryo-keisan の calc.js（window.Calc）をそのまま使う（計算方法が常に一致するように）
 * - 予備として kyuryo-keisan の「バックアップ（JSON）」ファイルも読み込める
 */
(function (root, factory) {
  const api = factory(root.OkaneDates || (typeof require === 'function' ? require('./dates.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OkaneSalary = api;
})(typeof self !== 'undefined' ? self : this, function (D) {
  'use strict';

  const KYURYO_KEY = 'kyuryo-keisan:v1';

  /** 同じオリジンの localStorage から kyuryo-keisan のデータを読む（getItem だけ使う） */
  function readLinked(storage) {
    let raw = null;
    try { raw = storage.getItem(KYURYO_KEY); } catch (e) { return { data: null, error: 'storage' }; }
    if (!raw) return { data: null, error: 'notfound' };
    try {
      const d = JSON.parse(raw);
      if (!d || !Array.isArray(d.shifts)) return { data: null, error: 'format' };
      return { data: { settings: d.settings, shifts: d.shifts }, error: null };
    } catch (e) {
      return { data: null, error: 'format' };
    }
  }

  /** kyuryo-keisan のバックアップ JSON を読む。形が違えば例外 */
  function parseBackup(text) {
    const d = JSON.parse(text);
    if (!d || !Array.isArray(d.shifts) || typeof d.settings !== 'object') throw new Error('kyuryo-keisan のバックアップではありません');
    return { settings: d.settings, shifts: d.shifts, importedAt: new Date().toISOString() };
  }

  /**
   * 支給の一覧。Calc = kyuryo-keisan の calc.js、data = { settings, shifts }
   * 支給日（土日祝のずらし前）が fromMonth〜toMonth に入るものを返す
   * 戻り値 [{ key: 'YYYY-MM#n', closeMonth, label, rawDate, amount, salary, transport, days }]
   */
  function payments(Calc, data, fromMonth, toMonth) {
    if (!Calc || typeof Calc.summarizePeriod !== 'function' || typeof Calc.migrate !== 'function') throw new Error('calc.js を読み込めませんでした');
    // migrate は新しいオブジェクトを返す。念のためコピーを渡して元のデータには触れない
    const st = Calc.migrate(JSON.parse(JSON.stringify(data)));
    const out = [];
    // 支給は締め月の翌月・翌々月になることがあるので 3 か月前から見る
    D.monthsBetween(D.addMonths(fromMonth, -3), toMonth).forEach((m) => {
      Calc.summarizePeriod(st.settings, st.shifts, m).payments.forEach((p, i) => {
        const pm = p.payDate.slice(0, 7);
        if (pm < fromMonth || pm > toMonth) return;
        const [, mm] = m.split('-').map(Number);
        out.push({
          key: `${m}#${i + 1}`, closeMonth: m, label: `${mm}月${p.label || '分'}`, rawDate: p.payDate,
          amount: p.sum.total, salary: p.sum.salary, transport: p.sum.transport, days: p.sum.days,
        });
      });
    });
    return out;
  }

  return { KYURYO_KEY, readLinked, parseBackup, payments };
});
