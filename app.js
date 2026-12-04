/* お金管理 — 画面まわり。計算は lib/ の各ファイル */
(function () {
  'use strict';
  const D = window.OkaneDates;
  const H = window.OkaneHolidays;
  const M = window.OkaneModel;
  const S = window.OkaneSchedule;
  const B = window.OkaneBalance;
  const Sal = window.OkaneSalary;
  const APP_VERSION = '2026-12-05.11'; // 設定のいちばん下に表示（スマホが最新を開いているか確かめる用）
  const KEY = 'okane-kanri:v1';
  const HOL_KEY = 'okane-kanri:holidays'; // 祝日APIのキャッシュ（個人データではない）
  const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

  // ---------- 保存 ----------
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return M.normalize(JSON.parse(raw));
    } catch (e) { /* 壊れていたら初期値 */ }
    return M.defaultData();
  }
  let data = load();
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); }
    catch (e) { toast('保存できませんでした'); }
  }

  // ---------- 小物 ----------
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const yen = (n) => Math.round(n).toLocaleString('ja-JP') + '円';
  const signed = (e) => (e.type === 'in' ? '+' : '−') + Math.round(e.amount).toLocaleString('ja-JP');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const num = (v) => { const n = Math.round(Number(String(v).replace(/[,，円\s]/g, ''))); return isFinite(n) ? n : 0; };
  function today() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  const md = (date) => { const [, m, d] = date.split('-').map(Number); return `${m}/${d}`; };
  const mdw = (date) => `${md(date)}(${WEEK[D.dayOfWeek(date)]})`;
  const ymLabel = (m) => { const [y, mm] = m.split('-').map(Number); return (y === Number(today().slice(0, 4)) ? '' : y + '年') + mm + '月'; };
  const dayLabel = (d) => (Number(d) === 0 ? '末日' : d + '日');
  const shiftLabel = { next: '土日祝は翌営業日', prev: '土日祝は前営業日', none: 'ずらさない' };
  const accountName = (id) => { const a = data.accounts.find((x) => x.id === id); return a ? a.name : '口座未設定'; };
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 1800);
  }
  /** 1回目で「もう一度押して確定」に変わり、3秒以内にもう一度押すと実行 */
  function twoTap(btn, armedText, fn) {
    let timer = null;
    let label = btn.textContent;
    const disarm = () => { if (timer) { clearTimeout(timer); timer = null; btn.classList.remove('armed'); btn.textContent = label; } };
    btn.addEventListener('click', () => {
      if (timer) { disarm(); fn(); return; }
      label = btn.textContent;
      btn.classList.add('armed');
      btn.textContent = armedText;
      timer = setTimeout(disarm, 3000);
    });
    return disarm;
  }

  // ---------- 祝日 ----------
  function cachedHolidays() {
    try { const c = JSON.parse(localStorage.getItem(HOL_KEY) || 'null'); return c && c.data ? c : null; } catch (e) { return null; }
  }
  let holCache = cachedHolidays();
  let holidays = H.createTable(holCache && holCache.data);
  /** 祝日APIから取り直す（1週間に1回）。取れなければ計算した祝日のまま */
  async function refreshHolidays() {
    if (holCache && Date.now() - holCache.fetchedAt < 7 * 864e5) return;
    try {
      const ctl = new AbortController();
      setTimeout(() => ctl.abort(), 6000);
      const r = await fetch(H.API_URL, { signal: ctl.signal });
      if (!r.ok) return;
      const j = await r.json();
      const ok = {};
      Object.keys(j || {}).forEach((k) => { if (/^\d{4}-\d{2}-\d{2}$/.test(k) && typeof j[k] === 'string') ok[k] = j[k].slice(0, 30); });
      if (!Object.keys(ok).length) return;
      holCache = { fetchedAt: Date.now(), data: ok };
      localStorage.setItem(HOL_KEY, JSON.stringify(holCache));
      holidays = H.createTable(ok);
      renderAll();
    } catch (e) { /* オフラインなど。計算した祝日を使う */ }
  }

  // ---------- 給料（kyuryo-keisan） ----------
  let salaryStatus = { ok: false, msg: '' };
  function salarySource() {
    const s = data.salary;
    if (s.mode === 'off') return { src: null, msg: '給料は取り込まない設定です' };
    if (s.mode === 'file') {
      if (!s.imported) return { src: null, msg: 'まだバックアップファイルを読み込んでいません' };
      const at = s.imported.importedAt ? s.imported.importedAt.slice(0, 10) : '';
      return { src: s.imported, msg: `ファイルから読み込み済み（${at}）・シフト${s.imported.shifts.length}件` };
    }
    const r = Sal.readLinked(window.localStorage);
    if (r.error === 'notfound') {
      return { src: null, msg: 'このブラウザに kyuryo-keisan のデータが見つかりません。kyuryo-keisan と同じブラウザで開いているか確認してください（iPhone のホーム画面に追加したアプリどうしはデータが共有されません。そのときは「ファイル」を使ってください）' };
    }
    if (r.error) return { src: null, msg: 'kyuryo-keisan のデータを読めませんでした' };
    return { src: r.data, msg: `kyuryo-keisan と連携中・シフト${r.data.shifts.length}件` };
  }
  function salaryPayments(fromMonth, toMonth) {
    const { src, msg } = salarySource();
    salaryStatus = { ok: !!src, msg };
    if (!src) return [];
    if (!window.Calc) {
      salaryStatus = { ok: false, msg: 'kyuryo-keisan の計算プログラム（calc.js）を読み込めませんでした。kyuryo-keisan が同じサイトに公開されているか、ネットにつながっているか確認してください' };
      return [];
    }
    try { return Sal.payments(window.Calc, src, fromMonth, toMonth); }
    catch (e) { salaryStatus = { ok: false, msg: '給料の計算でエラーが出ました：' + e.message }; return []; }
  }

  // ---------- 予定と残高 ----------
  function eventsBetween(from, to) {
    return S.build(data, from, to, {
      isHoliday: holidays.isHoliday,
      salaryPayments: salaryPayments(D.addMonths(D.monthOf(from), -1), D.addMonths(D.monthOf(to), 1)),
    });
  }
  /** 残高を入れた日から今後3か月の終わりまでの予定と、口座ごとの残高の動き */
  function overview() {
    const t = today();
    // 自動で反映する（初期値）：残高を入れた日の翌日から今日までの入出金を、今の残高に反映する
    // 反映しない：今日までの入出金は、入れた残高にもう入っているものとして扱う
    const accounts = data.settings.autoApply ? data.accounts
      : data.accounts.map((a) => Object.assign({}, a, { balanceAsOf: a.balanceAsOf && a.balanceAsOf > t ? a.balanceAsOf : t }));
    const asOfs = accounts.map((a) => a.balanceAsOf).filter(Boolean).sort();
    const from = asOfs.length && asOfs[0] < t ? D.addDays(asOfs[0], 1) : t;
    const to = D.lastDayOf(D.addMonths(D.monthOf(t), 3));
    const events = eventsBetween(from, to);
    const proj = B.project(accounts, events, data.settings.minBalance);
    // 口座ごとに、今日までに自動で反映した入出金
    Object.keys(proj).forEach((id) => (proj[id].applied = proj[id].rows.filter((r) => r.event.date <= t && r.event.amount)));
    // 予定ごとの「その後の残高」
    const after = {};
    Object.keys(proj).forEach((id) => proj[id].rows.forEach((r) => (after[r.event.id] = r.balance)));
    return { t, from, to, events, proj, after };
  }

  // ---------- タブ ----------
  let curTab = 'home';
  $$('.tab').forEach((b) => b.addEventListener('click', () => {
    curTab = b.dataset.tab;
    $$('.tab').forEach((x) => x.classList.toggle('active', x === b));
    $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + curTab));
    $('#fab').hidden = curTab === 'set';
    renderAll();
    window.scrollTo(0, 0);
  }));

  function renderAll() {
    const ov = overview();
    if (curTab === 'home') renderHome(ov);
    if (curTab === 'cal') renderCal(ov);
    if (curTab === 'list') renderList(ov);
    if (curTab === 'set') renderSettings();
  }

  // ---------- 入出金の行 ----------
  function statusTag(e) {
    if (e.status === 'missing') return '<span class="tag missing">未入力</span>';
    if (e.kind === 'card' || (e.kind === 'recurring' && e.type === 'in')) return e.status === 'confirmed' ? '<span class="tag confirmed">確定</span>' : '<span class="tag estimate">見込み</span>';
    if (e.kind === 'salary') return e.status === 'confirmed' ? '<span class="tag confirmed">実額</span>' : '<span class="tag estimate">予定</span>';
    if (e.status === 'changed') return '<span class="tag changed">この月だけ変更</span>';
    return '';
  }
  const thumb = (img) => (img ? `<img class="thumb" src="${esc(img)}" alt="">` : '');
  function imageOfEvent(e) {
    if (e.kind !== 'card') return '';
    const c = data.cards.find((x) => x.id === e.ref.id);
    return c ? c.image : '';
  }
  function evRow(e, ov, opts) {
    opts = opts || {};
    const bal = ov && e.id in ov.after ? ov.after[e.id] : null;
    const short = bal != null && e.type === 'out' && e.amount > 0 && bal < data.settings.minBalance;
    const sub = [accountName(e.accountId)];
    if (e.kind === 'salary') sub.unshift(e.ref.label);
    if (e.kind === 'card' && e.ref.period) sub.unshift(`${md(e.ref.period.from)}〜${md(e.ref.period.to)}利用分`);
    const amount = e.status === 'missing' ? '<span class="out">未入力</span>' : `<span class="${e.type}">${signed(e)}</span>`;
    return `<li><button class="ev${opts.noDate ? ' no-date' : ''}" data-ev="${esc(e.id)}">
      ${opts.noDate ? '' : `<span class="d"><b>${md(e.date)}</b><small>${WEEK[D.dayOfWeek(e.date)]}${holidays.isHoliday(e.date) ? '・祝' : ''}</small></span>`}
      <span class="t"><div>${thumb(imageOfEvent(e))}${esc(e.name)}${statusTag(e)}</div><small>${esc(sub.join('・'))}</small></span>
      <span class="a">${amount}${bal != null && opts.showBalance !== false ? `<small class="${short ? 'short' : ''}">残高 ${yen(bal)}</small>` : ''}</span>
    </button></li>`;
  }
  let evIndex = {};
  function remember(list) { list.forEach((e) => (evIndex[e.id] = e)); }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ev]');
    if (b && evIndex[b.dataset.ev]) openOccurrence(evIndex[b.dataset.ev]);
  });

  // ---------- ホーム ----------
  function renderHome(ov) {
    const { t, proj, events } = ov;
    remember(events);
    const monthEnd = D.lastDayOf(D.monthOf(t));
    const nextMonthEnd = D.lastDayOf(D.addMonths(D.monthOf(t), 1));

    // 残高不足の警告（口座ごとに一番早いもの）
    const warns = [];
    data.accounts.forEach((a) => {
      const w = proj[a.id].warnings.find((x) => x.event.date >= t);
      if (w) warns.push({ a, w, count: proj[a.id].warnings.filter((x) => x.event.date >= t).length });
    });
    $('#warnings').innerHTML = warns.map(({ a, w, count }) => `<div class="alert danger">
      <b>${esc(a.name)} の残高が足りなくなりそうです</b>
      ${mdw(w.event.date)}の「${esc(w.event.name)}」${yen(w.event.amount)}の引き落としで残高が <b style="display:inline">${yen(w.balance)}</b> になります（${yen(w.shortfall)}不足${data.settings.minBalance ? `・基準 ${yen(data.settings.minBalance)}` : ''}）。${count > 1 ? `ほかに${count - 1}件あります。` : ''}
    </div>`).join('');

    if (!data.accounts.length) {
      $('#homeAccounts').innerHTML = `<div class="alert info"><b>はじめに</b>設定で口座・カード・毎月の入出金を登録すると、ここに残高の見込みが出ます。<br><button data-go="set">設定を開く</button>　<button id="homeSample">サンプルデータで試す</button></div>`;
      const s = $('#homeSample');
      if (s) s.addEventListener('click', loadSample);
    } else {
      $('#homeAccounts').innerHTML = '<div class="accounts">' + data.accounts.map((a) => {
        const p = proj[a.id];
        const now = B.balanceAt(p, t);
        const end = B.balanceAt(p, monthEnd);
        const end2 = B.balanceAt(p, nextMonthEnd);
        const stale = p.applied.length ? `${md(a.balanceAsOf)}の残高から${p.applied.length}件を自動で反映`
          : a.balanceAsOf && a.balanceAsOf < t ? `${md(a.balanceAsOf)}に入力` : a.balanceAsOf ? '今日入力' : '';
        const short = p.warnings.some((x) => x.event.date >= t);
        return `<button class="acct${short ? ' short' : ''}" data-acct="${esc(a.id)}">
          <div class="acct-name"><span>${thumb(a.image)}${esc(a.name)}</span><span>${stale}</span></div>
          <div class="acct-bal num${now < 0 ? ' out' : ''}">${yen(now)}</div>
          <div class="acct-sub"><span>月末の見込み <b class="num${end < data.settings.minBalance ? ' out' : ''}">${yen(end)}</b></span><span class="muted">来月末 ${yen(end2)}</span></div>
        </button>`;
      }).join('') + '</div>';
    }

    const upcoming = events.filter((e) => e.date >= t);
    // カードごとの次の引き落とし（何枚でも横にスクロール）
    $('#homeCardsLabel').hidden = $('#homeCards').hidden = !data.cards.length;
    $('#homeCards').innerHTML = data.cards.map((c) => {
      const e = upcoming.find((x) => x.kind === 'card' && x.ref.id === c.id);
      const img = c.image ? `<img class="card-img" src="${esc(c.image)}" alt="">` : `<div class="card-img placeholder">${esc(c.name)}</div>`;
      const pay = !e ? '<span class="muted">予定なし</span>'
        : e.status === 'missing' ? `${mdw(e.date)} <span class="out">未入力</span>`
          : `${mdw(e.date)} <b class="out num">−${e.amount.toLocaleString('ja-JP')}</b>${e.status === 'estimate' ? '<small class="muted">（見込み）</small>' : ''}`;
      return `<button class="cc"${e ? ` data-ev="${esc(e.id)}"` : ` data-open-card="${esc(c.id)}"`}>${img}
        <div class="cc-name">${esc(c.name)}</div>
        <div class="cc-pay">${pay}</div><div class="cc-acct">${esc(accountName(c.accountId))}</div></button>`;
    }).join('');
    const nextIn = upcoming.filter((e) => e.type === 'in').slice(0, 3);
    const nextOut = upcoming.filter((e) => e.type === 'out').slice(0, 4);
    $('#nextIn').innerHTML = nextIn.length ? nextIn.map((e) => evRow(e, ov)).join('') : '<li class="empty">予定はありません</li>';
    $('#nextOut').innerHTML = nextOut.length ? nextOut.map((e) => evRow(e, ov)).join('') : '<li class="empty">予定はありません</li>';

    // お知らせ：未入力のカード請求・口座未設定・給料の連携
    const notes = [];
    const soon = D.addDays(t, 45);
    const missing = upcoming.filter((e) => e.status === 'missing' && e.date <= soon);
    if (missing.length) notes.push(`金額が未入力です：${missing.map((e) => `${esc(e.name)}（${mdw(e.date)}）`).join('、')}。一覧やカレンダーでタップして金額を入れてください。`);
    const noAcct = upcoming.filter((e) => !data.accounts.some((a) => a.id === e.accountId));
    if (noAcct.length && data.accounts.length) notes.push(`口座が決まっていない入出金が${noAcct.length}件あります（残高の計算に入りません）。`);
    if (data.salary.mode !== 'off' && !salaryStatus.ok && data.accounts.length) notes.push('給料：' + esc(salaryStatus.msg));
    $('#notices').innerHTML = notes.map((n) => `<div class="alert info">${n}</div>`).join('');
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-acct]');
    if (a) openAccount(a.dataset.acct);
    const oc = e.target.closest('[data-open-card]');
    if (oc) openCard(oc.dataset.openCard);
    const g = e.target.closest('[data-go]');
    if (g) $(`.tab[data-tab="${g.dataset.go}"]`).click();
  });

  // ---------- カレンダー ----------
  let calMonth = D.monthOf(today());
  let calSel = today();
  $('#calPrev').addEventListener('click', () => { calMonth = D.addMonths(calMonth, -1); calSel = D.monthOf(calSel) === calMonth ? calSel : null; renderAll(); });
  $('#calNext').addEventListener('click', () => { calMonth = D.addMonths(calMonth, 1); calSel = D.monthOf(calSel) === calMonth ? calSel : null; renderAll(); });
  $('#calGrid').addEventListener('click', (e) => {
    const c = e.target.closest('[data-date]');
    if (!c) return;
    calSel = c.dataset.date;
    if (D.monthOf(calSel) !== calMonth) calMonth = D.monthOf(calSel);
    renderAll();
  });
  function renderCal(ov) {
    const t = today();
    const first = calMonth + '-01';
    const start = D.addDays(first, -D.dayOfWeek(first));
    const last = D.lastDayOf(calMonth);
    const end = D.addDays(last, 6 - D.dayOfWeek(last));
    const events = eventsBetween(start, end);
    remember(events);
    const byDate = {};
    events.forEach((e) => (byDate[e.date] = byDate[e.date] || []).push(e));
    const shortDays = new Set();
    Object.values(ov.proj).forEach((p) => p.warnings.forEach((w) => shortDays.add(w.event.date)));

    $('#calTitle').textContent = calMonth.replace(/^(\d+)-0?(\d+)$/, '$1年$2月');
    const monthEv = events.filter((e) => D.monthOf(e.date) === calMonth);
    const sumIn = monthEv.filter((e) => e.type === 'in').reduce((a, e) => a + e.amount, 0);
    const sumOut = monthEv.filter((e) => e.type === 'out').reduce((a, e) => a + e.amount, 0);
    $('#calSum').innerHTML = `<span class="in">入金 ${yen(sumIn)}</span><span class="out">出金 ${yen(sumOut)}</span>`;

    const short = (n) => (n >= 10000 ? (n / 10000).toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + '万' : n.toLocaleString('ja-JP'));
    let html = '';
    for (let d = start; d <= end; d = D.addDays(d, 1)) {
      const list = byDate[d] || [];
      const inn = list.filter((e) => e.type === 'in').reduce((a, e) => a + e.amount, 0);
      const out = list.filter((e) => e.type === 'out').reduce((a, e) => a + e.amount, 0);
      const miss = list.some((e) => e.status === 'missing');
      const cls = ['cell'];
      if (D.monthOf(d) !== calMonth) cls.push('other');
      if (d === t) cls.push('today');
      if (d === calSel) cls.push('sel');
      if (holidays.isHoliday(d)) cls.push('hol');
      if (D.dayOfWeek(d) === 0) cls.push('sun-c');
      else if (D.dayOfWeek(d) === 6 && !holidays.isHoliday(d)) cls.push('sat-c');
      if (shortDays.has(d)) cls.push('short-day');
      html += `<button class="${cls.join(' ')}" data-date="${d}" title="${esc(holidays.nameOf(d) || '')}">
        <span class="n">${Number(d.slice(8))}</span>
        ${inn ? `<span class="amt in">+${short(inn)}</span>` : ''}
        ${out ? `<span class="amt out">−${short(out)}</span>` : ''}
        ${miss ? '<span class="amt miss">未入力</span>' : ''}
      </button>`;
    }
    $('#calGrid').innerHTML = html;

    if (calSel) {
      const list = byDate[calSel] || [];
      const hn = holidays.nameOf(calSel);
      $('#calDayTitle').textContent = `${mdw(calSel)}${hn ? '・' + hn : ''} の入出金`;
      $('#calDay').innerHTML = list.length ? list.map((e) => evRow(e, ov, { noDate: true })).join('') : '<li class="empty">予定はありません</li>';
      $('#calDayTitle').hidden = $('#calDay').hidden = false;
    } else {
      $('#calDayTitle').hidden = $('#calDay').hidden = true;
    }
  }

  // ---------- 一覧 ----------
  let listAccount = '';
  $('#listChips').addEventListener('click', (e) => {
    const c = e.target.closest('[data-chip]');
    if (!c) return;
    listAccount = c.dataset.chip;
    renderAll();
  });
  function renderList(ov) {
    const { t, to, events, proj } = ov;
    remember(events);
    if (listAccount && !data.accounts.some((a) => a.id === listAccount)) listAccount = '';
    $('#listChips').innerHTML = [['', 'すべて']].concat(data.accounts.map((a) => [a.id, a.name]))
      .map(([id, name]) => `<button class="chip${id === listAccount ? ' on' : ''}" data-chip="${esc(id)}">${esc(name)}</button>`).join('');
    const list = events.filter((e) => e.date >= t && e.date <= to && (!listAccount || e.accountId === listAccount));
    if (!list.length) { $('#listBody').innerHTML = '<div class="group empty">今後3か月の予定はありません</div>'; return; }
    const months = D.monthsBetween(D.monthOf(t), D.monthOf(to));
    $('#listBody').innerHTML = months.map((m) => {
      const ev = list.filter((e) => D.monthOf(e.date) === m);
      if (!ev.length) return '';
      const inn = ev.filter((e) => e.type === 'in').reduce((a, e) => a + e.amount, 0);
      const out = ev.filter((e) => e.type === 'out').reduce((a, e) => a + e.amount, 0);
      let head = `<span><span class="in">+${inn.toLocaleString()}</span>　<span class="out">−${out.toLocaleString()}</span></span>`;
      if (listAccount) head = `<span>月末 ${yen(B.balanceAt(proj[listAccount], D.lastDayOf(m)))}</span>`;
      return `<div class="month-head">${ymLabel(m)}${head}</div><ul class="list group">${ev.map((e) => evRow(e, ov)).join('')}</ul>`;
    }).join('');
  }

  // ---------- シート（入力画面） ----------
  const sheet = $('#sheet');
  const sform = $('#sheetForm');
  let onSave = null;
  let onDelete = null;
  const disarmDel = twoTap($('#sheetDelete'), 'もう一度押すと削除', () => { if (onDelete) { onDelete(); closeSheet(); } });
  function openSheet(title, body, save, del, deleteLabel) {
    $('#sheetTitle').textContent = title;
    $('#sheetBody').innerHTML = body;
    onSave = save;
    onDelete = del || null;
    disarmDel();
    $('#sheetDelete').hidden = !del;
    $('#sheetDelete').textContent = deleteLabel || '削除';
    sheet.showModal();
    syncVisibility();
  }
  function closeSheet() { sheet.close(); }
  $('#sheetClose').addEventListener('click', closeSheet);
  sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
  sform.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!onSave) return;
    const f = sform.elements;
    if (onSave(f) === false) return;
    save(); closeSheet(); renderAll();
  });
  // data-show-if="name=value" の行を、選んだ値に合わせて出し入れする
  function syncVisibility() {
    $$('[data-show-if]', sform).forEach((el) => {
      const [n, v] = el.dataset.showIf.split('=');
      const inp = sform.elements[n];
      const cur = inp && inp.type === 'checkbox' ? String(inp.checked) : inp && (inp.value != null ? inp.value : '');
      const val = inp && inp.length && !inp.tagName ? Array.from(inp).find((x) => x.checked)?.value : cur;
      el.hidden = !v.split('|').includes(val);
    });
  }
  sform.addEventListener('change', syncVisibility);

  // フォームの部品
  const opt = (v, label, cur) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(label)}</option>`;
  const dayOptions = (cur, maxDay) => opt(0, '末日', cur) + Array.from({ length: maxDay || 31 }, (_, i) => opt(i + 1, `${i + 1}日`, cur)).join('');
  const accountOptions = (cur) => (data.accounts.length ? opt('', '未設定', cur) + data.accounts.map((a) => opt(a.id, a.name, cur)).join('') : opt('', '（先に口座を登録）', cur));
  const shiftOptions = (cur, allowNone) => opt('next', '翌営業日', cur) + opt('prev', '前営業日', cur) + (allowNone ? opt('none', 'ずらさない', cur) : '');
  // カード・キャッシュカードの画像。横幅480pxまでに縮小して data URL にする（この端末の中だけに保存）
  function readImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const w = Math.min(480, img.naturalWidth);
        const h = Math.round((img.naturalHeight * w) / img.naturalWidth);
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); // 角の透明な部分は白に（表示は角丸で切る）
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(cv.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('画像を読めません')); };
      img.src = url;
    });
  }
  const imageField = (cur, label, presets) => `<div class="field stack img-field"><span>${label}</span>
      ${presets && presets.length ? `<div class="presets">${presets.map((p) => `<button type="button" data-preset="${esc(p.key)}" class="${p.image === cur ? 'on' : ''}"><img src="${esc(p.image)}" alt="${esc(p.name)}"></button>`).join('')}</div>` : ''}
      <img class="card-img preview" src="${esc(cur || '')}" alt=""${cur ? '' : ' hidden'}>
      <input type="hidden" name="image" value="${esc(cur || '')}">
      <span class="img-btns"><label class="btn-file">画像を選ぶ<input type="file" name="imageFile" accept="image/*" hidden></label>
      <button type="button" class="link-btn" data-img-clear${cur ? '' : ' hidden'}>画像を外す</button></span></div>`;
  function setImage(url) {
    sform.elements.image.value = url;
    const p = $('.preview', sform);
    if (url) p.src = url; else p.removeAttribute('src');
    p.hidden = !url;
    $('[data-img-clear]', sform).hidden = !url;
    $$('[data-preset]', sform).forEach((b) => b.classList.toggle('on', !!url && $('img', b).getAttribute('src').split('?')[0] === url));
  }
  sform.addEventListener('change', async (e) => {
    if (e.target.name !== 'imageFile' || !e.target.files[0]) return;
    try { setImage(await readImage(e.target.files[0])); } catch (err) { toast('この画像は読み込めませんでした'); }
    e.target.value = '';
  });
  sform.addEventListener('click', (e) => {
    if (e.target.closest('[data-img-clear]')) setImage('');
    const b = e.target.closest('[data-preset]');
    if (!b) return;
    const all = M.CARD_PRESETS.concat(M.ACCOUNT_PRESETS);
    const p = all.find((x) => x.key === b.dataset.preset);
    setImage(p.image);
    // 名前が空（または用意した名前のまま）なら名前も入れる。新しく追加するカードは締め日・引き落とし日も埋める
    const f = sform.elements;
    if (!f.name.value.trim() || all.some((x) => x.name === f.name.value)) f.name.value = p.name;
    if (p.closingDay != null && f.closingDay && sform.dataset.isNew === '1') {
      f.closingDay.value = p.closingDay; f.payDay.value = p.payDay; f.payMonthOffset.value = p.payMonthOffset;
    }
  });
  const field = (label, html, attrs) => `<label class="field"${attrs || ''}><span>${label}</span>${html}</label>`;
  const text = (name, val, ph, extra) => `<input type="text" name="${name}" value="${esc(val)}" placeholder="${esc(ph || '')}" ${extra || ''}>`;
  const money = (name, val) => `<span class="unit"><input type="number" name="${name}" value="${val === '' || val == null ? '' : esc(val)}" inputmode="numeric" min="0" step="1">円</span>`;
  const seg = (name, items, cur) => `<span class="seg">${items.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}"${v === cur ? ' checked' : ''}>${l}</label>`).join('')}</span>`;
  const radioVal = (f, name) => { const r = f[name]; if (!r) return ''; if (r.value != null && !r.length) return r.value; return Array.from(r).find((x) => x.checked)?.value || ''; };

  // ---------- 口座 ----------
  function openAccount(id) {
    const a = data.accounts.find((x) => x.id === id) || { id: '', name: '', balance: '', balanceAsOf: today() };
    const used = id && (data.cards.some((c) => c.accountId === id) || data.recurring.some((r) => r.accountId === id) || data.salary.accountId === id);
    // 今の残高（入れた残高＋その後に自動で反映した入出金）を入力欄に出す
    const p = id ? overview().proj[id] : null;
    const now = p ? B.balanceAt(p, today()) : a.balance;
    const applied = p ? p.applied : [];
    openSheet(id ? '口座を編集' : '口座を追加', `<div class="group form">
        ${imageField(a.image, 'キャッシュカードなどの画像（任意）', M.ACCOUNT_PRESETS)}
        ${field('名前', text('name', a.name, '例：〇〇銀行', 'maxlength="20" required'))}
        ${field('今の残高', money('balance', now))}
        ${applied.length ? `<div class="note">${md(a.balanceAsOf)}に入れた ${yen(a.balance)} から、次の入出金を自動で反映しています：<br>${applied.map((r) => `${md(r.event.date)} ${esc(r.event.name)} ${signed(r.event)}`).join('<br>')}</div>` : ''}
        <div class="note">引き落とし日・入金日が来ると、自動で残高に反映します。通帳やアプリの残高とずれていたら、ここに実際の残高を入れて保存してください（今日の残高として記録します）。</div>
      </div>`,
    (f) => {
      // 残高を書き換えたときだけ、今日の残高として記録し直す（名前や画像だけ変えたときは元のまま）
      const changed = !id || num(f.balance.value) !== now;
      const v = { id: a.id || uid(), name: f.name.value.trim() || '口座', balance: changed ? num(f.balance.value) : a.balance, balanceAsOf: changed ? today() : a.balanceAsOf, image: f.image.value };
      const i = data.accounts.findIndex((x) => x.id === v.id);
      if (i >= 0) data.accounts[i] = v; else data.accounts.push(v);
      toast('保存しました');
    },
    id ? () => {
      data.accounts = data.accounts.filter((x) => x.id !== id);
      toast(used ? '削除しました（この口座を使っていた入出金は「口座未設定」になります）' : '削除しました');
      save(); renderAll();
    } : null);
    if (!id) sform.elements.name.focus();
  }

  // ---------- カード ----------
  function openCard(id) {
    const c = data.cards.find((x) => x.id === id) || { id: '', name: '', closingDay: 0, payDay: 27, payMonthOffset: 1, shift: 'next', accountId: data.accounts[0] ? data.accounts[0].id : '' };
    sform.dataset.isNew = id ? '0' : '1';
    openSheet(id ? 'カードを編集' : 'カードを追加', `<div class="group form">
        ${imageField(c.image, 'カードの画像（用意した画像から選ぶか、写真を選ぶ）', M.CARD_PRESETS)}
        ${field('カード名', text('name', c.name, '例：〇〇カード', 'maxlength="20" required'))}
        ${field('締め日', `<select name="closingDay">${dayOptions(c.closingDay, 30)}</select>`)}
        ${field('引き落とし', `<select name="payMonthOffset">${opt(1, '翌月', c.payMonthOffset)}${opt(2, '翌々月', c.payMonthOffset)}${opt(0, '当月', c.payMonthOffset)}</select>`)}
        ${field('引き落とし日', `<select name="payDay">${dayOptions(c.payDay)}</select>`)}
        ${field('土日祝のとき', `<select name="shift">${shiftOptions(c.shift, true)}</select>`)}
        ${field('引き落とし口座', `<select name="accountId">${accountOptions(c.accountId)}</select>`)}
        <div class="note">毎月の請求額は、一覧・カレンダーでカードの引き落としをタップして入れます（見込み／確定を選べます）。</div>
      </div>`,
    (f) => {
      const v = Object.assign({}, c, {
        id: c.id || uid(), name: f.name.value.trim() || 'カード', closingDay: Number(f.closingDay.value),
        payMonthOffset: Number(f.payMonthOffset.value), payDay: Number(f.payDay.value), shift: f.shift.value, accountId: f.accountId.value, image: f.image.value,
      });
      const i = data.cards.findIndex((x) => x.id === v.id);
      if (i >= 0) data.cards[i] = v; else data.cards.push(v);
      toast('保存しました');
    },
    id ? () => { data.cards = data.cards.filter((x) => x.id !== id); delete data.cardBills[id]; save(); renderAll(); toast('削除しました'); } : null);
  }

  /** 用意したカードと三菱UFJ銀行を、まだ無いものだけまとめて登録する */
  function addPresets() {
    let added = 0;
    M.ACCOUNT_PRESETS.forEach((p) => {
      if (data.accounts.some((a) => a.image === p.image || a.name === p.name)) return;
      data.accounts.push({ id: uid(), name: p.name, balance: 0, balanceAsOf: today(), image: p.image });
      added++;
    });
    const bank = data.accounts.find((a) => a.image === M.ACCOUNT_PRESETS[0].image) || data.accounts[0];
    M.CARD_PRESETS.forEach((p) => {
      if (data.cards.some((c) => c.image === p.image)) return;
      data.cards.push({ id: uid(), name: p.name, closingDay: p.closingDay, payDay: p.payDay, payMonthOffset: p.payMonthOffset, shift: 'next', accountId: bank ? bank.id : '', image: p.image });
      added++;
    });
    save(); renderAll();
    toast(added ? `${added}件を登録しました。残高・締め日・引き落とし口座を確認してください` : 'すべて登録済みです');
  }
  $('#addPresets').addEventListener('click', addPresets);

  // ---------- 定期の入出金（仕送り・固定費） ----------
  const TEMPLATES = {
    '仕送り': { category: '仕送り', name: '仕送り', day: 1, shift: 'none' },
    '家賃': { category: '家賃', name: '家賃', day: 27, shift: 'next' },
    'スマホ代': { category: '固定費', name: 'スマホ代', day: 26, shift: 'next' },
    'サブスク': { category: 'サブスク', name: 'サブスク', day: 1, shift: 'none' },
  };
  function openRecurring(id, type, tpl) {
    const base = Object.assign({ id: '', type, category: type === 'in' ? 'その他の収入' : '固定費', name: '', amount: '', day: 1, shift: 'none', accountId: data.accounts[0] ? data.accounts[0].id : '', everyMonths: 1, startMonth: '', endMonth: '', activeMonths: [], overrides: {} }, TEMPLATES[tpl] || {});
    const r = data.recurring.find((x) => x.id === id) || base;
    const isIn = r.type === 'in';
    const cycle = r.activeMonths && r.activeMonths.length ? 'pick' : String(r.everyMonths || 1);
    const cats = M.CATEGORIES[r.type];
    const catOpts = cats.concat(cats.includes(r.category) ? [] : [r.category]).map((c) => opt(c, c, r.category)).join('');
    const months = Array.from({ length: 12 }, (_, i) => i + 1).map((m) => `<label><input type="checkbox" name="am" value="${m}"${(r.activeMonths || []).includes(m) ? ' checked' : ''}>${m}月</label>`).join('');
    // 毎月の入金：金額はカードと同じく月ごとに入れる。土日祝のずらし・開始月・終了月は使わない（周期は「毎月」か「月を選ぶ」）
    const cycleOpts = isIn
      ? opt('1', '毎月', cycle) + opt('pick', '月を選ぶ', cycle)
      : opt('1', '毎月', cycle) + opt('2', '2か月ごと', cycle) + opt('3', '3か月ごと', cycle) + opt('6', '半年ごと', cycle) + opt('12', '1年ごと', cycle) + opt('pick', '月を選ぶ', cycle);
    openSheet(id ? `${r.name}を編集` : (isIn ? '毎月の入金を追加' : '固定費を追加'), `<div class="group form">
        ${field('名前', text('name', r.name, isIn ? '例：仕送り' : '例：家賃', 'maxlength="30" required'))}
        ${field('種類', `<select name="category">${catOpts}</select>`)}
        ${isIn ? '' : field('金額', money('amount', r.amount))}
        ${field(isIn ? '入金日' : '引き落とし日', `<select name="day">${dayOptions(r.day)}</select>`)}
        ${isIn ? '' : field('土日祝のとき', `<select name="shift">${shiftOptions(r.shift, true)}</select>`)}
        ${field(isIn ? '入金先の口座' : '引き落とし口座', `<select name="accountId">${accountOptions(r.accountId)}</select>`)}
        ${field('周期', `<select name="cycle">${cycleOpts}</select>`)}
        <div class="field stack" data-show-if="cycle=pick"><span>${isIn ? '入金がある月' : '引き落としがある月'}</span><div class="months">${months}</div></div>
        ${isIn ? '' : `${field('開始月（任意）', `<input type="month" name="startMonth" value="${esc(r.startMonth)}">`)}
        <div class="note" data-show-if="cycle=2|3|6|12">2か月ごと・1年ごとなどは、開始月から数えます（開始月を入れてください）。</div>
        ${field('終了月（任意）', `<input type="month" name="endMonth" value="${esc(r.endMonth)}">`)}`}
        <div class="note">${isIn ? '金額は、カードの請求額と同じように、一覧・カレンダーでその月の入金をタップして入れます（見込み／確定を選べます）。' : '金額が違う月や引き落としがない月は、一覧・カレンダーでその月の分をタップして変更できます。'}</div>
      </div>`,
    (f) => {
      const cyc = f.cycle.value;
      const am = $$('input[name=am]:checked', sform).map((x) => Number(x.value));
      if (cyc === 'pick' && !am.length) { toast('月を1つ以上選んでください'); return false; }
      if (!isIn && cyc !== '1' && cyc !== 'pick' && !f.startMonth.value) { toast('開始月を入れてください'); return false; }
      const v = Object.assign({}, r, {
        id: r.id || uid(), type: r.type, name: f.name.value.trim() || '定期', category: f.category.value,
        amount: isIn ? 0 : num(f.amount.value), day: Number(f.day.value), shift: isIn ? 'none' : f.shift.value, accountId: f.accountId.value,
        everyMonths: cyc === 'pick' ? 1 : Number(cyc), activeMonths: cyc === 'pick' ? am : [],
        startMonth: isIn ? '' : f.startMonth.value, endMonth: isIn ? '' : f.endMonth.value,
      });
      const i = data.recurring.findIndex((x) => x.id === v.id);
      if (i >= 0) data.recurring[i] = v; else data.recurring.push(v);
      toast('保存しました');
    },
    id ? () => { data.recurring = data.recurring.filter((x) => x.id !== id); save(); renderAll(); toast('削除しました'); } : null);
  }

  // ---------- 臨時の入出金 ----------
  function openOneoff(id, date) {
    const o = data.oneoffs.find((x) => x.id === id) || { id: '', date: date || today(), type: 'out', name: '', amount: '', accountId: data.accounts[0] ? data.accounts[0].id : '' };
    openSheet(id ? '臨時の入出金を編集' : '臨時の入出金を追加', `<div class="group form">
        ${field('', seg('type', [['out', '出金'], ['in', '入金']], o.type))}
        ${field('日付', `<input type="date" name="date" value="${esc(o.date)}" required>`)}
        ${field('内容', text('name', o.name, '例：教科書代', 'maxlength="30"'))}
        ${field('金額', money('amount', o.amount))}
        ${field('口座', `<select name="accountId">${accountOptions(o.accountId)}</select>`)}
      </div>`,
    (f) => {
      if (!f.date.value) { toast('日付を入れてください'); return false; }
      const type = radioVal(f, 'type') || 'out';
      const v = { id: o.id || uid(), date: f.date.value, type, name: f.name.value.trim() || (type === 'in' ? '臨時収入' : '臨時の出費'), amount: num(f.amount.value), accountId: f.accountId.value };
      const i = data.oneoffs.findIndex((x) => x.id === v.id);
      if (i >= 0) data.oneoffs[i] = v; else data.oneoffs.push(v);
      toast('保存しました');
    },
    id ? () => { data.oneoffs = data.oneoffs.filter((x) => x.id !== id); save(); renderAll(); toast('削除しました'); } : null);
  }
  $('#fab').addEventListener('click', () => openOneoff(null, curTab === 'cal' && calSel ? calSel : today()));

  // ---------- 予定をタップしたとき（その回だけの変更） ----------
  function openOccurrence(e) {
    const info = `<div class="sheet-info">${mdw(e.date)}・${esc(accountName(e.accountId))}</div>`;
    if (e.kind === 'oneoff') return openOneoff(e.ref.id);

    if (e.kind === 'card') {
      const card = data.cards.find((c) => c.id === e.ref.id);
      const bill = (data.cardBills[e.ref.id] || {})[e.ref.month];
      const p = e.ref.period;
      openSheet(`${e.name} の請求`, `${info}
        <div class="group form">
          <div class="note" style="border:0">${ymLabel(e.ref.month)}の引き落とし（${md(p.from)}〜${md(p.to)}のご利用分）</div>
          ${field('請求額', money('amount', bill ? bill.amount : ''))}
          ${field('状態', seg('status', [['estimate', '見込み'], ['confirmed', '確定']], bill ? bill.status : 'estimate'))}
        </div>
        <button type="button" class="sheet-link" data-edit-card="${esc(card.id)}">カードの設定を編集 ›</button>`,
      (f) => {
        if (f.amount.value === '') { toast('金額を入れてください'); return false; }
        data.cardBills[e.ref.id] = data.cardBills[e.ref.id] || {};
        data.cardBills[e.ref.id][e.ref.month] = { amount: num(f.amount.value), status: radioVal(f, 'status') || 'estimate' };
        toast('保存しました');
      },
      bill ? () => { delete data.cardBills[e.ref.id][e.ref.month]; save(); renderAll(); toast('請求額を消しました'); } : null, '請求額を消す');
      return;
    }

    if (e.kind === 'recurring' && e.type === 'in') {
      const r = data.recurring.find((x) => x.id === e.ref.id);
      const o = r.overrides[e.ref.month];
      openSheet(`${e.name}（${ymLabel(e.ref.month)}分）`, `${info}
        <div class="group form">
          ${field('入金額', money('amount', o && !o.skip ? o.amount : ''))}
          ${field('状態', seg('status', [['estimate', '見込み'], ['confirmed', '確定']], o && o.status ? o.status : 'estimate'))}
          ${field('この月は入金なし', '<input type="checkbox" name="skip">')}
        </div>
        <button type="button" class="sheet-link" data-edit-rec="${esc(r.id)}">毎月の設定を編集 ›</button>`,
      (f) => {
        if (f.skip.checked) { r.overrides[e.ref.month] = { skip: true }; toast('この月は入金なしにしました'); return; }
        if (f.amount.value === '') { toast('金額を入れてください'); return false; }
        r.overrides[e.ref.month] = { amount: num(f.amount.value), status: radioVal(f, 'status') || 'estimate' };
        toast('保存しました');
      },
      o ? () => { delete r.overrides[e.ref.month]; save(); renderAll(); toast('入金額を消しました'); } : null, '入金額を消す');
      return;
    }

    if (e.kind === 'recurring') {
      const r = data.recurring.find((x) => x.id === e.ref.id);
      const o = r.overrides[e.ref.month];
      openSheet(`${e.name}（${ymLabel(e.ref.month)}分）`, `${info}
        <div class="group form">
          ${field('いつもの金額', `<span class="num">${yen(r.amount)}</span>`)}
          ${field('この月の金額', money('amount', o && !o.skip ? o.amount : r.amount))}
          ${field(`この月は${r.type === 'in' ? '入金' : '引き落とし'}なし`, '<input type="checkbox" name="skip">')}
        </div>
        <button type="button" class="sheet-link" data-edit-rec="${esc(r.id)}">毎月の設定を編集 ›</button>`,
      (f) => {
        if (f.skip.checked) r.overrides[e.ref.month] = { skip: true };
        else if (num(f.amount.value) === r.amount) delete r.overrides[e.ref.month];
        else r.overrides[e.ref.month] = { amount: num(f.amount.value) };
        toast('この月だけ変更しました');
      },
      o ? () => { delete r.overrides[e.ref.month]; save(); renderAll(); toast('いつもの設定に戻しました'); } : null, 'いつもどおりに戻す');
      return;
    }

    if (e.kind === 'salary') {
      const actual = data.salary.overrides[e.ref.key];
      openSheet(`給料（${e.ref.label}）`, `${info}
        <div class="group form">
          ${field('kyuryo-keisan の計算', `<span class="num">${yen(e.ref.planned)}</span>`)}
          ${field('本来の支給日', `<span>${mdw(e.ref.rawDate)}</span>`)}
          ${field('実際の振込額', money('amount', actual != null ? actual : '').replace('value=""', `value="" placeholder="${e.ref.planned}"`))}
          <div class="note">税金などが引かれて金額が違ったときに入れてください。空にすると計算どおりの金額に戻ります。</div>
        </div>`,
      (f) => {
        if (f.amount.value === '') delete data.salary.overrides[e.ref.key];
        else data.salary.overrides[e.ref.key] = num(f.amount.value);
        toast('保存しました');
      },
      actual != null ? () => { delete data.salary.overrides[e.ref.key]; save(); renderAll(); toast('計算どおりに戻しました'); } : null, '計算どおりに戻す');
    }
  }
  sform.addEventListener('click', (e) => {
    const c = e.target.closest('[data-edit-card]');
    if (c) { closeSheet(); openCard(c.dataset.editCard); }
    const r = e.target.closest('[data-edit-rec]');
    if (r) { closeSheet(); const rec = data.recurring.find((x) => x.id === r.dataset.editRec); openRecurring(rec.id, rec.type); }
  });

  // ---------- 設定 ----------
  /** 口座の「今の残高」と、自動で反映した件数の説明 */
  function accountSummary(a) {
    const p = overview().proj[a.id];
    const now = B.balanceAt(p, today());
    return p.applied.length ? `今 ${yen(now)}（${md(a.balanceAsOf)}に入れた ${yen(a.balance)} から${p.applied.length}件を自動で反映）`
      : `今 ${yen(now)}（${a.balanceAsOf ? md(a.balanceAsOf) + 'に入力' : '日付なし'}）`;
  }
  function renderSettings() {
    $('#setAccounts').innerHTML = data.accounts.length ? data.accounts.map((a) => `<li><button class="item" data-open="account" data-id="${esc(a.id)}">
      <span class="item-body">${a.image ? `<img src="${esc(a.image)}" alt="">` : ''}<span>${esc(a.name)}<small>${accountSummary(a)}</small></span></span></button></li>`).join('') : '<li class="empty">まだありません</li>';
    $('#setCards').innerHTML = data.cards.length ? data.cards.map((c) => `<li><button class="item" data-open="card" data-id="${esc(c.id)}">
      <span class="item-body">${c.image ? `<img src="${esc(c.image)}" alt="">` : '<span class="noimg"></span>'}<span>${esc(c.name)}<small>${dayLabel(c.closingDay)}締め・${['当月', '翌月', '翌々月', '3か月後'][c.payMonthOffset]}${dayLabel(c.payDay)}払い・${esc(accountName(c.accountId))}</small></span></span></button></li>`).join('') : '<li class="empty">まだありません</li>';
    const missingPresets = M.CARD_PRESETS.filter((p) => !data.cards.some((c) => c.image === p.image)).length + M.ACCOUNT_PRESETS.filter((p) => !data.accounts.some((x) => x.image === p.image || x.name === p.name)).length;
    $('#addPresets').hidden = !missingPresets;
    const recRow = (r) => {
      const cyc = r.activeMonths.length && r.activeMonths.length < 12 ? `${r.activeMonths.slice().sort((a, b) => a - b).join('・')}月の` : r.everyMonths === 1 ? '毎月' : r.everyMonths === 12 ? '毎年' : `${r.everyMonths}か月ごと`;
      return `<li><button class="item" data-open="rec" data-id="${esc(r.id)}">
        <span>${esc(r.name)}<small>${cyc}${dayLabel(r.day)}・${r.type === 'in' ? '金額は毎月入力' : yen(r.amount)}・${esc(accountName(r.accountId))}</small></span></button></li>`;
    };
    const ins = data.recurring.filter((r) => r.type === 'in');
    const outs = data.recurring.filter((r) => r.type === 'out');
    $('#setRecIn').innerHTML = ins.length ? ins.map(recRow).join('') : '<li class="empty">まだありません</li>';
    $('#setRecOut').innerHTML = outs.length ? outs.map(recRow).join('') : '<li class="empty">まだありません</li>';

    const sf = $('#salaryForm');
    $$('[data-accounts]', sf).forEach((s) => (s.innerHTML = accountOptions(data.salary.accountId)));
    sf.elements.mode.value = data.salary.mode;
    sf.elements.shift.value = data.salary.shift;
    $('#salaryFileRow').hidden = data.salary.mode !== 'file';
    const t = today();
    const pays = salaryPayments(D.monthOf(t), D.addMonths(D.monthOf(t), 2));
    const nextPay = pays.find((p) => p.rawDate >= t && p.amount);
    $('#salaryStatus').className = 'status ' + (salaryStatus.ok ? 'ok' : 'ng');
    $('#salaryStatus').textContent = (salaryStatus.ok ? '✓ ' : '') + salaryStatus.msg + (salaryStatus.ok && nextPay ? `。次は ${md(nextPay.rawDate)} に ${yen(nextPay.amount)}（${nextPay.label}）の予定` : '');

    $('#warnForm').elements.minBalance.value = data.settings.minBalance;
    $('#warnForm').elements.autoApply.checked = data.settings.autoApply;
    $('#versionHint').textContent = `バージョン ${APP_VERSION}`;
    $('#holidayHint').textContent = holCache ? `祝日：祝日APIのデータを使用中（${new Date(holCache.fetchedAt).toLocaleDateString('ja-JP')} 取得）。` : '祝日：祝日法のルールから計算しています（祝日APIにつながったら自動で更新します）。';
  }
  $('#tab-set').addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]');
    if (o) {
      const id = o.dataset.id;
      if (o.dataset.open === 'account') openAccount(id);
      if (o.dataset.open === 'card') openCard(id);
      if (o.dataset.open === 'rec') { const r = data.recurring.find((x) => x.id === id); openRecurring(id, r.type); }
    }
    const a = e.target.closest('[data-add]');
    if (a) {
      if (a.dataset.add === 'account') openAccount(null);
      if (a.dataset.add === 'card') openCard(null);
      if (a.dataset.add === 'rec-in') openRecurring(null, 'in', a.dataset.tpl);
      if (a.dataset.add === 'rec-out') openRecurring(null, 'out', a.dataset.tpl);
    }
  });
  $('#salaryForm').addEventListener('change', (e) => {
    if (e.target.id === 'salaryFile') return;
    const f = $('#salaryForm').elements;
    data.salary.mode = f.mode.value;
    data.salary.accountId = f.accountId.value;
    data.salary.shift = f.shift.value;
    save(); renderAll();
  });
  $('#salaryFile').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        data.salary.imported = Sal.parseBackup(r.result);
        data.salary.mode = 'file';
        save(); renderAll(); toast(`シフト${data.salary.imported.shifts.length}件を読み込みました`);
      } catch (err) { toast('kyuryo-keisan のバックアップファイルではないようです'); }
      e.target.value = '';
    };
    r.readAsText(file);
  });
  $('#salaryForm').addEventListener('submit', (e) => e.preventDefault());
  $('#warnForm').addEventListener('change', () => {
    data.settings.minBalance = num($('#warnForm').elements.minBalance.value);
    data.settings.autoApply = $('#warnForm').elements.autoApply.checked;
    renderAll();
    save(); toast('保存しました');
  });
  $('#warnForm').addEventListener('submit', (e) => e.preventDefault());

  // ---------- データ（バックアップ） ----------
  function download(name, textBody, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([textBody], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $('#exportJson').addEventListener('click', () => {
    download(`okane-backup-${today()}.json`, JSON.stringify(Object.assign({ app: 'okane-kanri', exportedAt: new Date().toISOString() }, data), null, 2), 'application/json');
  });
  $('#importJson').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const d = JSON.parse(r.result);
        if (!d || d.app !== 'okane-kanri') throw new Error();
        data = M.normalize(d);
        save(); renderAll(); toast(`戻しました（口座${data.accounts.length}件・カード${data.cards.length}件）`);
      } catch (err) { toast('このファイルは読み込めませんでした'); }
      e.target.value = '';
    };
    r.readAsText(f);
  });
  function loadSample() {
    const hasData = data.accounts.length || data.cards.length || data.recurring.length || data.oneoffs.length;
    if (hasData) { toast('データが入っているときはサンプルを読み込めません（先に「すべてのデータを消す」）'); return; }
    data = M.sampleData(today());
    save(); renderAll(); toast('サンプルデータを入れました（架空の値です）');
  }
  $('#loadSample').addEventListener('click', loadSample);
  twoTap($('#resetAll'), 'もう一度押すとすべて消えます', () => {
    data = M.defaultData();
    save(); renderAll(); toast('消しました');
  });

  // 画像が読み込めなかったとき（公開の更新中に取りに行ってしまった、など）は、キャッシュを通さずにもう一度だけ取りに行く
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || img.dataset.retried) return;
    const src = img.getAttribute('src') || '';
    if (!src.startsWith('assets/')) return;
    img.dataset.retried = '1';
    img.src = src + '?r=' + Date.now();
  }, true);

  // ---------- 起動 ----------
  renderAll();
  refreshHolidays();
  // 別のタブで kyuryo-keisan を更新したとき・アプリに戻ってきたときに描き直す
  window.addEventListener('storage', (e) => { if (e.key === Sal.KYURYO_KEY || e.key === KEY) { if (e.key === KEY) data = load(); renderAll(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) renderAll(); });

  // ホーム画面に追加したときにオフラインでも開けるように（file:// で開いたときは使わない）
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
