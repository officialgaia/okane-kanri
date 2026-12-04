/*
 * 保存データの形（ブラウザでは window.OkaneModel、Node では require）
 *
 * localStorage の 'okane-kanri:v1' に次の形で保存する。金額は円（整数）。
 * {
 *   version: 1,
 *   accounts:  [{ id, name, balance, balanceAsOf, image }]  // balanceAsOf の日までの入出金は残高に反映済みとみなす。image はキャッシュカードなどの画像（data URL）
 *   cards:     [{ id, name, closingDay, payDay, payMonthOffset, shift, accountId, image }]  // カード番号は持たない。image はカードの画像（data URL）
 *   cardBills: { [cardId]: { 'YYYY-MM'(引き落とし月): { amount, status: 'estimate'|'confirmed' } } }
 *   recurring: [{ id, type: 'in'|'out', category, name, amount, day, shift, accountId,
 *                 everyMonths, startMonth, endMonth, activeMonths, overrides: { 'YYYY-MM': { amount } | { skip: true } } }]
 *   oneoffs:   [{ id, date, type, name, amount, accountId }]
 *   salary:    { mode: 'link'|'file'|'off', accountId, shift: 'prev'|'next'|'none', overrides: { key: 実際の振込額 }, imported }
 *   settings:  { minBalance, autoApply }  // autoApply: 入出金の日が来たら残高に自動で反映する（初期値 true）
 * }
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OkaneModel = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 最初から用意しているカードの画像。締め日・引き落とし日は一般的な例なので、契約内容に合わせて直して使う
  const CARD_PRESETS = [
    { key: 'saison-platinum', name: 'セゾンプラチナ・アメックス', image: 'assets/cards/saison-platinum.jpg', closingDay: 10, payDay: 4, payMonthOffset: 1 },
    { key: 'saison-platinum-business', name: 'セゾンプラチナ・ビジネス', image: 'assets/cards/saison-platinum-business.jpg', closingDay: 10, payDay: 4, payMonthOffset: 1 },
    { key: 'rakuten', name: '楽天カード', image: 'assets/cards/rakuten.jpg', closingDay: 0, payDay: 27, payMonthOffset: 1 },
    { key: 'jal-navi', name: 'JALカード navi', image: 'assets/cards/jal-navi.jpg', closingDay: 15, payDay: 10, payMonthOffset: 1 },
    { key: 'smbc', name: '三井住友カード', image: 'assets/cards/smbc.jpg', closingDay: 15, payDay: 10, payMonthOffset: 1 },
  ];
  // 差し替えた画像の前のパス → 今のパス（前の画像がブラウザに残らないよう、ファイル名ごと変えた）
  const RENAMED_IMAGES = { 'assets/cards/saison-amex.jpg': 'assets/cards/saison-platinum.jpg' };
  const ACCOUNT_PRESETS = [
    { key: 'mufg', name: '三菱UFJ銀行', image: 'assets/cards/mufg-debit.jpg' },
  ];

  const CATEGORIES = { in: ['仕送り', '給料', 'その他の収入'], out: ['固定費', 'サブスク', '家賃', 'その他の出費'] };

  function defaultData() {
    return {
      version: 1,
      accounts: [],
      cards: [],
      cardBills: {},
      recurring: [],
      oneoffs: [],
      salary: { mode: 'link', accountId: '', shift: 'prev', overrides: {}, imported: null },
      settings: { minBalance: 0, autoApply: true },
    };
  }

  const int = (v) => { const n = Math.round(Number(v)); return isFinite(n) ? n : 0; };
  const str = (v, max) => String(v == null ? '' : v).slice(0, max || 40);
  const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const isMonth = (s) => /^\d{4}-\d{2}$/.test(String(s || ''));
  const shiftOf = (v, d) => (['next', 'prev', 'none'].includes(v) ? v : d);
  const day = (v) => Math.min(31, Math.max(0, int(v)));
  // 画像は縮小した data URL だけ（大きすぎるものは捨てる）
  // 用意した画像（assets/cards/）のパスか、縮小した data URL だけ（大きすぎるものは捨てる）
  const image = (v) => (typeof v === 'string' && (/^assets\/cards\/[a-z0-9-]+\.jpg$/.test(v) || (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 400000)) ? v : '');

  /** 読み込んだデータを今の形にそろえる（足りない項目は初期値、知らない項目は捨てる） */
  function normalize(src) {
    const d = defaultData();
    if (!src || typeof src !== 'object') return d;
    const arr = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
    d.accounts = arr(src.accounts).map((a) => ({
      id: str(a.id), name: str(a.name) || '口座', balance: int(a.balance), balanceAsOf: isDate(a.balanceAsOf) ? a.balanceAsOf : '', image: image(a.image),
    }));
    d.cards = arr(src.cards).map((c) => ({
      // 用意した画像のセゾンはプラチナに差し替えたので、前の名前のまま登録されていたら名前も合わせる
      // （画像の付け方や「・」の有無に関係なく、セゾンパールアメックスという名前なら直す）
      id: str(c.id), name: /^セゾンパール[・･\s]*アメ(ックス|リカン・?エキスプレス)$/.test(String(c.name || '').trim()) ? 'セゾンプラチナ・アメックス' : str(c.name) || 'カード',
      closingDay: day(c.closingDay), payDay: day(c.payDay), payMonthOffset: Math.min(3, Math.max(0, int(c.payMonthOffset))),
      shift: shiftOf(c.shift, 'next'), accountId: str(c.accountId), image: image(RENAMED_IMAGES[c.image] || c.image),
    }));
    if (src.cardBills && typeof src.cardBills === 'object') {
      Object.keys(src.cardBills).forEach((cid) => {
        const bills = src.cardBills[cid] || {};
        d.cardBills[cid] = {};
        Object.keys(bills).filter(isMonth).forEach((m) => {
          const b = bills[m] || {};
          d.cardBills[cid][m] = { amount: int(b.amount), status: b.status === 'confirmed' ? 'confirmed' : 'estimate' };
        });
      });
    }
    d.recurring = arr(src.recurring).map((r) => {
      const overrides = {};
      Object.keys(r.overrides || {}).filter(isMonth).forEach((m) => {
        const o = r.overrides[m] || {};
        // 入金は「見込み／確定」も持つ（固定費では使わない）
        overrides[m] = o.skip ? { skip: true } : { amount: int(o.amount), status: o.status === 'confirmed' ? 'confirmed' : 'estimate' };
      });
      return {
        id: str(r.id), type: r.type === 'in' ? 'in' : 'out', category: str(r.category, 20), name: str(r.name) || '定期',
        amount: int(r.amount), day: day(r.day), shift: shiftOf(r.shift, 'none'), accountId: str(r.accountId),
        everyMonths: Math.min(12, Math.max(1, int(r.everyMonths) || 1)),
        startMonth: isMonth(r.startMonth) ? r.startMonth : '', endMonth: isMonth(r.endMonth) ? r.endMonth : '',
        activeMonths: Array.isArray(r.activeMonths) ? r.activeMonths.map(int).filter((m) => m >= 1 && m <= 12) : [],
        overrides,
      };
    });
    d.oneoffs = arr(src.oneoffs).filter((o) => isDate(o.date)).map((o) => ({
      id: str(o.id), date: o.date, type: o.type === 'in' ? 'in' : 'out', name: str(o.name) || (o.type === 'in' ? '臨時収入' : '臨時の出費'),
      amount: int(o.amount), accountId: str(o.accountId),
    }));
    const s = src.salary || {};
    d.salary = {
      mode: ['link', 'file', 'off'].includes(s.mode) ? s.mode : 'link',
      accountId: str(s.accountId), shift: shiftOf(s.shift, 'prev'), overrides: {},
      imported: s.imported && Array.isArray(s.imported.shifts) ? s.imported : null,
    };
    Object.keys(s.overrides || {}).forEach((k) => {
      if (s.overrides[k] != null && s.overrides[k] !== '') d.salary.overrides[str(k)] = int(s.overrides[k]);
    });
    d.settings.minBalance = int((src.settings || {}).minBalance);
    d.settings.autoApply = (src.settings || {}).autoApply !== false;
    return d;
  }

  /** 明らかに架空のサンプル（動作確認用） */
  function sampleData(today) {
    const m = today.slice(0, 7);
    return normalize({
      accounts: [
        { id: 'a1', name: 'サンプル銀行', balance: 30000, balanceAsOf: today },
        { id: 'a2', name: 'テスト信金', balance: 5000, balanceAsOf: today },
      ],
      cards: [{ id: 'c1', name: 'サンプルカード', closingDay: 0, payDay: 27, payMonthOffset: 1, shift: 'next', accountId: 'a2' }],
      cardBills: { c1: { [m]: { amount: 12345, status: 'confirmed' } } },
      recurring: [
        { id: 'r1', type: 'in', category: '仕送り', name: '仕送り（サンプル）', day: 1, accountId: 'a1', overrides: { [m]: { amount: 10000, status: 'confirmed' } } },
        { id: 'r3', type: 'out', category: '家賃', name: '家賃（サンプル）', amount: 33333, day: 27, shift: 'next', accountId: 'a1' },
        { id: 'r4', type: 'out', category: 'サブスク', name: '動画サブスク（サンプル）', amount: 999, day: 15, accountId: 'a2' },
      ],
      salary: { mode: 'link', accountId: 'a2', shift: 'prev' },
    });
  }

  return { CATEGORIES, CARD_PRESETS, ACCOUNT_PRESETS, defaultData, normalize, sampleData };
});
