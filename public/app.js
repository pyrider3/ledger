/* 记账 · 仪表盘
 * 记账主要靠对 Claude 说话；这个页面负责「看」和顺手改。
 * 服务器版通过 /api 读写；预览版（window.LEDGER_PREVIEW）把账本整个放在浏览器里。
 */
(function () {
'use strict';
const C = window.Core, M = window.Motion, I = window.Icons;
const PREVIEW = !!window.LEDGER_PREVIEW;
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
const root = document.documentElement;
const BOT = '<svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M2 2h8a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 10 9H6l-3 2.2V9H2A1.5 1.5 0 0 1 .5 7.5v-4A1.5 1.5 0 0 1 2 2z"/></svg>';

/* ---------- 数据接口 ---------- */
let LG = null;
const PKEY = 'ledger_preview_v1';
function previewLedger() {
  let st = null;
  try { st = JSON.parse(lsGet(PKEY, 'null')); } catch (e) {}
  if (!st || st.v !== 1) st = C.demoState(Date.now());
  let t = 0;
  LG = new C.Ledger(st, { onChange() { clearTimeout(t); t = setTimeout(() => lsSet(PKEY, JSON.stringify(LG.s)), 250); } });
  LG.runRecurring();
  lsSet(PKEY, JSON.stringify(LG.s));
}
const later = (fn) => new Promise((ok, bad) => { try { ok(fn()); } catch (e) { bad(e); } });
async function req(method, p, body, raw) {
  const h = {};
  if (body !== undefined && !raw) h['Content-Type'] = 'application/json';
  // 用相对路径：挂在子路径（比如 /account/）下面也能找到自己的接口
  const r = await fetch(p.replace(/^\//, ''), { method, headers: h, body: body === undefined ? undefined : raw ? body : JSON.stringify(body), credentials: 'same-origin' });
  if (r.status === 401 && !/^\/api\/login$/.test(p)) { const e = new Error('没有登录'); e.status = 401; throw e; }
  const ct = r.headers.get('content-type') || '';
  const j = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error((j && j.error) || '出错了');
  return j;
}
const api = PREVIEW ? {
  view: (per, k) => later(() => per === 'week' ? LG.weekView(k) : LG.view(k)),
  meta: () => later(() => LG.meta()),
  ping: () => later(() => ({ lastChange: LG.s.changes.length ? LG.s.changes[LG.s.changes.length - 1].id : 0 })),
  parse: (text) => later(() => LG.parse(text).map((d) => Object.assign(LG.pub(Object.assign({ id: 0 }, LG.clean(Object.assign({}, d, { reasons: undefined })))), { unsure: d.reasons }))),
  quick: (text, by) => later(() => LG.quickAdd(text, by || 'web')),
  add: (t) => later(() => LG.pub(LG.addTx(t, 'web'))),
  get: (id) => later(() => { const t = LG.txById(id); return t ? LG.pub(t) : null; }),
  update: (id, p) => later(() => LG.pub(LG.updateTx(id, p, 'web'))),
  del: (id) => later(() => LG.pub(LG.deleteTx(id, 'web'))),
  undo: () => later(() => { const c = LG.undo('web'); return { undone: c ? c.action : null }; }),
  tx: (f) => later(() => { const l = LG.filterTx(f); return { total: l.length, items: l.slice(0, 300).map((t) => LG.pub(t)) }; }),
  settings: (p) => later(() => { LG.setSettings(p); return LG.meta(); }),
  account: (a) => later(() => LG.saveAccount(a)),
  category: (c) => later(() => LG.saveCategory(c)),
  budget: (b) => later(() => LG.setBudget(b.month, b.categoryId, b.amount)),
  recurring: (r) => later(() => LG.saveRecurring(r)),
  delRecurring: (id) => later(() => LG.deleteRecurring(id)),
  csv: () => later(() => LG.toCSV()),
  importCSV: (text, commit) => later(() => LG.importCSV(text, commit)),
} : {
  view: (per, k) => req('GET', '/api/view?' + (per === 'week' ? 'week=' : 'month=') + encodeURIComponent(k || '')),
  meta: () => req('GET', '/api/meta'),
  ping: () => req('GET', '/api/ping'),
  parse: (text) => req('POST', '/api/parse', { text }).then((r) => r.items),
  quick: (text, by) => req('POST', '/api/quick', { text, by }),
  add: (t) => req('POST', '/api/tx', t),
  get: (id) => req('GET', '/api/tx/' + id),
  update: (id, p) => req('PATCH', '/api/tx/' + id, p),
  del: (id) => req('DELETE', '/api/tx/' + id),
  undo: () => req('POST', '/api/undo', {}),
  tx: (f) => req('GET', '/api/tx?' + new URLSearchParams(Object.entries(f).filter(([, v]) => v != null && v !== '')).toString()),
  settings: (p) => req('PATCH', '/api/settings', p),
  account: (a) => req('POST', '/api/accounts', a),
  category: (c) => req('POST', '/api/categories', c),
  budget: (b) => req('POST', '/api/budget', b),
  recurring: (r) => req('POST', '/api/recurring', r),
  delRecurring: (id) => req('DELETE', '/api/recurring/' + id),
  csv: () => req('GET', '/api/export.csv'),
  importCSV: (text, commit) => req('POST', '/api/import' + (commit ? '?commit=1' : ''), text, true),
};

/* ---------- 状态 ---------- */
const S = { month: null, week: null, period: lsGet('ledger_period', 'month') === 'week' ? 'week' : 'month', v: null, meta: null, known: null, flowN: 40, drawn: {}, lastChange: 0, busy: false, inl: null, pmode: lsGet('ledger_pmode', 'month') };
const main = $('#main');
const money = (m, cur, o) => C.fmtMoney(m, cur || (S.v && S.v.currency) || 'CNY', o);
const money0 = (m, cur) => C.fmtMoney(Math.round(m / 100) * 100, cur || (S.v && S.v.currency) || 'CNY', { short: true });
const mName = (ym) => +ym.slice(5) + '月';
/* 周 / 月：一周从周一到周日 */
const todayYmd = () => C.nowIn(Date.now(), C.TZ).ymd;
const weekOf = (d) => C.addDays(d, -C.weekday(d));
const md = (d) => +d.slice(5, 7) + '月' + +d.slice(8) + '日';
const wkName = (a, b) => md(a) + '–' + (a.slice(5, 7) === b.slice(5, 7) ? +b.slice(8) + '日' : md(b));
const isWk = (v) => !!v && v.period === 'week';
const pName = (v) => isWk(v) ? (v.isCurrent ? '这周' : wkName(v.start, v.end)) : mName(v.month);
const rangeF = () => isWk(S.v) ? { from: S.v.start, to: S.v.end } : { month: S.month };
const T = { expense: '支出', income: '收入', transfer: '转账' };
// 图标、头像、金额排版（L1212-8）
const catOf = (id) => (S.meta && S.meta.categories.find((c) => c.id === id)) || null;
const catIc = (c, name, kind) => I.svg((c && c.icon) || I.guess(c ? c.name : name, c ? c.kind : kind));
const accOf = (id) => (S.v && S.v.accounts.list.find((a) => a.id === id)) || (S.meta && S.meta.accounts.find((a) => a.id === id)) || null;
function avatar(a, cls) {
  if (!a) return '';
  const inner = a.avatar ? '<img src="' + esc(a.avatar) + '" alt="">' : a.emoji ? '<span class="em">' + esc(a.emoji) + '</span>' : esc((a.name || '?').slice(0, 1));
  return '<span class="av' + (cls ? ' ' + cls : '') + (a.avatar ? ' img' : '') + '" style="--c:' + esc(I.pastel(a.color)) + '" aria-hidden="true">' + inner + '</span>';
}
// 金额：¥ 和小数部分缩小变灰，整数最显眼
const mH = (s) => esc(s).replace(/^([−+\-]?)([^\d−+\-]+?)(?=\d)/, '$1<i class="u">$2</i>').replace(/(\.\d+)$/, '<i class="u">$1</i>');
const catChip = (c, on, attr) => '<button type="button" class="cc' + (on ? ' on' : '') + '" ' + attr + ' style="--c:' + esc(c.color) + '"><span class="ci">' + catIc(c) + '</span>' + esc(c.name) + '</button>';
const accChip = (a, on, attr) => '<button type="button" class="ac' + (on ? ' on' : '') + '" ' + attr + '>' + avatar(a, 'xs') + esc(a.name) + '</button>';

/* ---------- 主题 / 偏好 ---------- */
function applyTheme() { const t = lsGet('ledger_theme', 'auto'); if (t === 'auto') delete root.dataset.theme; else root.dataset.theme = t; }
applyTheme();

/* ---------- 读数据并画 ---------- */
/* ---------- 主页动效（液体杯、飞进详情、钱包、甩卡、弹性滚动、曲线变形），代码在 home.js ---------- */
const HX = window.HomeFX({
  M, esc,
  sheetOpen: () => !!sheet,
  suppress: () => { suppressClick = performance.now() + 350; },
  afterFly: () => { if (S.pend) { const p = S.pend; S.pend = null; render(p[0], p[1]); } },
});

/* ---------- 账户页（卡片、四种排列、飞进详情），代码在 wallet.js ---------- */
const wallet = window.WalletPage({
  C, M, I, esc,
  list: () => S.v.accounts.list,
  fmtMain: (m) => C.fmtMoney(m, S.v.currency, { short: true }),
  month: () => todayYmd().slice(0, 7),
  tx: (f) => api.tx(f),
  rowHTML: (t) => rowHTML(t),
  openQuick: (t) => openQuick(t),
  openList: (o) => openList(o),
  openEdit: (id) => openEdit(id),
  editAccount: (id) => openSheet(accountForm(id == null ? null : S.meta.accounts.find((a) => a.id === id))),
  sheetOpen: () => !!sheet,
  haptic: (n) => M.haptic(n),
});

async function load(opts) {
  opts = opts || {};
  try {
    const [v, meta] = await Promise.all([api.view(S.period, S.period === 'week' ? S.week : S.month), opts.meta === false && S.meta ? Promise.resolve(S.meta) : api.meta()]);
    const first = !S.v;
    const sameMonth = S.v && S.v.key === v.key;
    const fresh = [];
    if (S.known && sameMonth) for (const t of v.flow) if (!S.known.has(t.id)) fresh.push(t);
    S.known = S.known && sameMonth ? S.known : new Set(); v.flow.forEach((t) => S.known.add(t.id)); v.review.forEach((t) => S.known.add(t.id));
    const prevV = S.v;
    S.v = v; S.meta = meta; S.lastChange = v.lastChange;
    if (isWk(v)) S.week = v.start; else S.month = v.month;
    const draw = () => render(prevV, { fresh, first, sameMonth, morph: !!opts.morph });
    if (opts.kind) M.transition(opts.kind, draw); else draw();
    return fresh;
  } catch (e) {
    if (e.status === 401) return showLogin();
    toast('读不到数据：' + e.message);
  }
}

function render(prevV, ctx) {
  if (HX.busy) { S.pend = S.pend ? [S.pend[0], Object.assign({}, ctx, { fresh: S.pend[1].fresh.concat(ctx.fresh) })] : [prevV, ctx]; return; } // 详情开着：关了再画
  const v = S.v;
  $('#monT').textContent = isWk(v) ? wkName(v.start, v.end) : mName(v.month);
  $('#monY').textContent = (isWk(v) ? v.start.slice(0, 4) : v.month.slice(0, 4)) + (v.isCurrent ? '' : isWk(v) ? ' · 点这里回到本周' : ' · 点这里回到本月');
  $('#monBtn').classList.toggle('wk', isWk(v));
  $('#prevM').setAttribute('aria-label', isWk(v) ? '上一周' : '上个月'); $('#nextM').setAttribute('aria-label', isWk(v) ? '下一周' : '下个月');
  const rd = $('#revDot'); rd.textContent = v.review.length; rd.classList.toggle('on', v.review.length > 0);
  const before = ctx.sameMonth ? M.snapshot(main) : null;
  const bsnap = !before && ctx.morph && M.on() ? blockSnap() : null;
  const wide = innerWidth >= 900;
  const blocks = {
    head: headHTML(v), hi: hiHTML(v), liquid: liquidHTML(v), nw: netHTML(v), trio: trioHTML(v), review: reviewHTML(v), pace: paceShell(v), cats: catsHTML(v),
    heat: heatHTML(v), trend: trendHTML(v), up: upHTML(v), flow: flowHTML(v), emp: '',
  };
  // 还没有任何收支：曲线写一句话、分类是虚线积木、流水是一张在打字的虚线卡；近六个月先不放
  if (!v.expense && !v.income && v.trend.every((t) => !t.expense && !t.income)) blocks.trend = '';
  const left = ['head', 'liquid', 'nw', 'trio', 'hi', 'review', 'emp', 'pace', 'cats', 'up'], right = ['heat', 'trend', 'flow'];
  main.innerHTML = '<div class="grid">' + (wide
    ? '<div class="col">' + left.map((k) => blocks[k]).join('') + '</div><div class="col">' + right.map((k) => blocks[k]).join('') + '</div>'
    : '<div class="col">' + ['head', 'liquid', 'nw', 'trio', 'hi', 'review', 'emp', 'pace', 'cats', 'heat', 'up', 'trend', 'flow'].map((k) => blocks[k]).join('') + '</div>') + '</div>';
  ctx.fresh.forEach((t) => M.land.add('r' + t.id));
  mountLiquid(v, prevV && prevV.month === v.month ? prevV : null, ctx);
  mountWalletRow(v, prevV);
  HX.mountReview($('.rvstk', main), { onConfirm: (id) => confirmTx(id, null), onEdit: (id) => openEdit(id) });
  HX.ghost($('#gtype', main));
  drawPace(v, 0, ctx.morph || ctx.sameMonth);
  moveInd(false);
  if (!ctx.sameMonth) S.inl = null;
  paintInl(true);
  if (before) M.flip(before, main);
  else if (bsnap) { morphBlocks(bsnap); HX.grow($$('.bk', main), 80); }
  else intro();
  // 新流水进来：杯子里落一滴、日历那天跳一下、那一类积木鼓一下
  if (ctx.sameMonth && ctx.fresh.length) {
    ctx.fresh.filter((t) => t.type === 'expense').slice(0, 3).forEach((t, i) => setTimeout(() => HX.LQ.drop(0.25 + Math.random() * 0.5), 200 + i * 260));
    ctx.fresh.forEach((t) => { HX.pop($('.heat button[data-d="' + t.date + '"]', main), 1.25); HX.pop($('.bk[data-id="' + t.topCategoryId + '"]', main), 1.1); });
  }
  celebrate(v);
  if (wallet.isOpen) wallet.refresh();
}
// 周 ↔ 月切换：不整页缩放，每张卡片从原来的位置和高度弹到新的位置和高度，里面的内容淡入（参考 Apple 钱包切换时间跨度）
function blockKey(el, seen) { const k = el.id || el.dataset.k || (el.className || '').toString().split(' ')[0] || el.tagName; const n = seen[k] = (seen[k] || 0) + 1; return n > 1 ? k + n : k; }
function blockSnap() {
  const m = new Map(), seen = {};
  $$('.col > *', main).forEach((el) => { const r = el.getBoundingClientRect(); m.set(blockKey(el, seen), { top: r.top, left: r.left, h: r.height }); });
  return m;
}
function morphBlocks(snap) {
  const seen = {}; let n = 0;
  $$('.col > *', main).forEach((el) => {
    const r = el.getBoundingClientRect(), b = snap.get(blockKey(el, seen));
    const vis = r.bottom > -40 && r.top < innerHeight + 40;
    if (!b) { if (vis) M.anim(el, [{ opacity: 0, transform: 'translateY(10px) scale(.98)' }, { opacity: 1, transform: 'none' }], Object.assign({}, M.SPR.soft, { delay: 60 + Math.min(n++, 6) * 30 })); return; }
    if (!vis && !(b.top < innerHeight && b.top + b.h > 0)) return;
    const dy = b.top - r.top, dx = b.left - r.left, dh = Math.abs(b.h - r.height) > 1;
    if (dh) { el.style.overflow = 'hidden'; M.done(M.anim(el, [{ height: b.h + 'px', transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { height: r.height + 'px', transform: 'none' }], M.SPR.soft)).then(() => { el.style.overflow = ''; }); }
    else if (Math.abs(dy) > 0.5 || Math.abs(dx) > 0.5) M.anim(el, [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], M.SPR.soft);
    // 内容换了：淡入，并且从切换的方向轻轻滑进来
    [...el.children].forEach((c) => { if (c.tagName === 'CANVAS' || c.classList.contains('t1') || c.classList.contains('t2') || c.classList.contains('wlst') || c.classList.contains('blk')) return; M.anim(c, [{ opacity: 0.15 }, { opacity: 1 }], { duration: 320, easing: M.OUT, delay: 40 }); });
  });
}
// 第一次进来 / 换月时：卡片依次浮上来，柱子长出来
function intro() {
  if (!M.on()) return;
  $$('.col > *', main).forEach((el, i) => M.anim(el, [{ opacity: 0, transform: 'translateY(18px) scale(.985)' }, { opacity: 1, transform: 'none' }], Object.assign({}, M.SPR.soft, { delay: Math.min(i, 8) * 45 })));
  HX.grow($$('.bk', main), 260);
  $$('.trend .bar', main).forEach((el, i) => M.anim(el, [{ transform: 'scaleY(0)' }, { transform: 'none' }], Object.assign({}, M.SPR.bouncy, { delay: 220 + i * 60 })));
  $$('.heat button:not(:disabled)', main).forEach((el, i) => M.anim(el, [{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: M.OUT, delay: 160 + i * 9 }));
}

/* ---------- 液体卡片 ---------- */
function liquidHTML(v) {
  const b = v.budget, has = b.total > 0;
  const num = has ? b.left : v.expense;
  let lab = has ? (b.over ? '这个月超支了' : (v.isCurrent ? '这个月还能花' : v.todayIdx < 0 ? '这个月预算' : '这个月剩下')) : '这个月已花';
  const metas = [];
  if (isWk(v)) {
    // 周视图：液体还是这个月的预算（预算按月设，不拆成周）
    const curM = v.today.slice(0, 7) === v.month, mn = curM ? '这个月' : mName(v.month);
    lab = has ? (b.over ? mn + '超支了' : curM ? '这个月还能花' : mn + (v.month < v.today.slice(0, 7) ? '剩下' : '预算')) : (v.isCurrent ? '这周已花' : '这一周花了');
    if (has) metas.push(v.isCurrent && curM && b.perDay > 0 ? '<span>这周每天能花 ' + esc(money0(b.perDay)) + '</span>' : '<span>预算 ' + esc(money0(b.total)) + '</span>');
  } else {
    if (has && !v.isCurrent && v.todayIdx >= 0 && !b.over) metas.push('<span class="r">没超支 ✓</span>');
    if (has) metas.push('<span>已用 ' + b.pct + '%</span>', '<span>预算 ' + esc(money0(b.total)) + '</span>');
    if (has && v.isCurrent) metas.push('<span>剩 ' + b.daysLeft + ' 天</span>');
  }
  if (!has) metas.push('<span class="r">点杯子，把预算倒进来</span>');
  const txt = (cls) => '<div class="txt ' + cls + '"' + (cls === 't2' ? ' aria-hidden="true"' : '') + '><div class="lab">' + lab + '</div><div class="big"><span class="cur">' + esc(v.sym) + '</span><span class="n"></span></div><div class="meta">' + metas.join('') + '</div></div>';
  return '<section class="lq' + (b.over ? ' over' : '') + (has ? '' : ' empty') + '" id="liq" data-k="liq" role="button" tabindex="0" aria-label="' + esc(lab + ' ' + money0(Math.abs(num)) + '，点开看预算') + '">'
    + '<i class="dash" aria-hidden="true"></i>' + txt('t1') + '<canvas aria-hidden="true"></canvas>' + txt('t2')
    + (needTiltAsk() && has ? '<button class="tilt" type="button" data-act="tilt" aria-label="打开倾斜液面">' + I.svg('phone') + '</button>' : '')
    + '</section>';
}
function levelOf(v) { const b = v.budget; if (!(b.total > 0)) return 0; return Math.max(0, Math.min(1, b.left / b.total)); }
function liqNum(v) {
  const b = v.budget, has = b.total > 0, num = Math.abs(has ? b.left : v.expense);
  return (has && b.left < 0 ? '−' : '') + C.fmtMoney(Math.round(num / 100) * 100, v.currency, { short: true, noSym: true });
}
function mountLiquid(v, prevV, ctx) {
  const el = $('#liq'); if (!el) return;
  HX.mountLiquid(el, { level: levelOf(v), over: v.budget.over, first: ctx.first, onTap: openBudget });
  const txt = liqNum(v), prevText = prevV ? (prevV.__numText || null) : null;
  $$('.n', el).forEach((n) => { if (prevText) { n._v = prevText; n.innerHTML = [...prevText].map((c) => '<span class="od"><i>' + c + '</i></span>').join(''); } M.odometer(n, txt); });
  v.__numText = txt;
  // 周/月切换时标签和胶囊换了字：淡入上移，不是一下换掉
  const lt = $('.t1 .lab', el).textContent, mt = $('.t1 .meta', el).textContent;
  if (prevV && M.on()) {
    if (prevV.__lab != null && prevV.__lab !== lt) $$('.lab', el).forEach((x) => x.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 0.75, transform: 'none' }], { duration: 320, easing: 'ease-out' }));
    if (prevV.__meta != null && prevV.__meta !== mt) $$('.meta', el).forEach((x) => x.animate([{ opacity: 0, transform: 'translateY(6px) scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.2,.8,.2,1)' }));
  }
  v.__lab = lt; v.__meta = mt;
  applyTilt();
}
function slosh() { HX.LQ.slosh(4); }

/* ---------- B 点杯子：杯子飞到顶上长高，下面是每天还能花、每周一杯 ---------- */
function cupsOf(v) {
  const b = v.budget, out = [];
  if (isWk(v)) {
    const per = b.total / C.daysInMonth(v.month);
    v.dates.forEach((d, i) => out.push({ lab: C.WD[C.weekday(d)], sp: v.daily[i], bud: per, fut: v.isCurrent && i > v.todayIdx }));
    return { title: '这周每天一杯', cups: out };
  }
  const per = b.total / v.days;
  for (let a = 0; a < v.days; a += 7) {
    const e = Math.min(v.days, a + 7), sp = v.daily.slice(a, e).reduce((s, x) => s + x, 0);
    out.push({ lab: (a + 1) + '–' + e + '日', sp, bud: per * (e - a), fut: v.isCurrent ? a > v.todayIdx : v.todayIdx < 0 });
  }
  return { title: '每周一杯', cups: out };
}
function budgetBody() {
  const v = S.v, b = v.budget, cur = v.currency;
  if (!(b.total > 0)) {
    const last = v.lastCumulative && v.lastCumulative.length ? v.lastCumulative[v.lastCumulative.length - 1] : 0;
    const sug = last > 0 ? Math.ceil(C.fromMinor(last, cur) / 500) * 500 : 3000;
    return '<h2>这个月还没设预算</h2><div class="sub">' + (v.expense ? '已经花了 ' + esc(money0(v.expense)) + '。' : '') + '设了预算，杯子就会装满，每记一笔往下落一点。</div>'
      + '<label class="pourf"><span>每月预算</span><b>' + esc(v.sym) + '</b><input id="pamt" inputmode="decimal" autocomplete="off" value="' + sug + '" aria-label="每月预算"></label>'
      + '<div class="sub">' + (last > 0 ? '按上个月花的 ' + esc(money0(last)) + ' 往上凑了个整，' : '') + '以后每个月都用这个数，随时可以改。</div>'
      + '<button type="button" class="pour" id="pour">倒满</button>';
  }
  const per = b.perDay, proj = !isWk(v) && v.isCurrent && v.todayIdx >= 0 ? b.total - v.expense / (v.todayIdx + 1) * v.days : null, cu = cupsOf(v);
  return '<h2>' + mName(v.month) + '预算</h2><div class="sub">已用 ' + b.pct + '% · 预算 ' + esc(money0(b.total)) + (v.isCurrent ? ' · 剩 ' + b.daysLeft + ' 天' : '') + '</div>'
    + '<div class="big" id="bdv"></div>'
    + '<div class="sub">' + (b.over ? '已经超了 ' + esc(money0(-b.left)) : v.isCurrent && per > 0 ? '每天还能花 ' + esc(money0(per)) + (proj != null ? '，照这个速度月底' + (proj >= 0 ? '还剩 ' + esc(money0(proj)) : '会超 ' + esc(money0(-proj))) : '') : '') + '</div>'
    + '<div class="lab">' + cu.title + '</div><div class="cups" style="--n:' + cu.cups.length + '">' + cu.cups.map((w) => '<div class="cup"><em>' + esc(w.lab) + '</em><i class="' + (!w.fut && w.sp > w.bud ? 'o' : '') + '" data-h="' + (w.fut || w.sp > w.bud ? 100 : Math.max(0, Math.min(100, (1 - w.sp / Math.max(1, w.bud)) * 100))).toFixed(0) + '"></i><span>' + (w.fut ? '还没到' : w.sp > w.bud ? '超 ' + esc(money0(w.sp - w.bud)) : esc(money0(w.bud - w.sp))) + '</span></div>').join('') + '</div>'
    + '<div class="acts two"><button type="button" data-b="edit">' + I.svg('pie') + '改预算</button><button type="button" data-b="list">' + I.svg('inbox') + '支出明细</button></div>';
}
function openBudget() {
  const el = $('#liq'); if (!el || HX.flying) return;
  HX.flyOpen(el, {
    move: true, h: 230, build: budgetBody,
    mount(pg) {
      const b = S.v.budget, bd = $('#bdv', pg);
      if (bd) { bd._v = null; M.odometer(bd, (b.left < 0 ? '−' : '') + money0(Math.abs(b.left))); }
      const fill = () => $$('.cup i', pg).forEach((e, i) => setTimeout(() => { e.style.height = e.dataset.h + '%'; }, M.on() ? i * 90 : 0));
      if (M.on()) setTimeout(fill, 250); else fill();
      const p = $('#pour', pg); if (p) p.onclick = () => pour(pg);
    },
    onClick(e) {
      const a = e.target.closest('[data-b]'); if (!a) return;
      if (a.dataset.b === 'edit') openPage(pages.budget);
      else if (a.dataset.b === 'list') openList({ title: pName(S.v) + '支出', filter: Object.assign(rangeF(), { type: 'expense' }) });
    },
  });
  HX.LQ.slosh(4);
}
// 没预算时「倒满」：存成每月默认预算，黄色液体从上面倒进杯子
async function pour(pg) {
  const inp = $('#pamt', pg), btn = $('#pour', pg), cur = S.v.currency;
  const n = parseFloat(String(inp.value).replace(/,/g, ''));
  if (!(n > 0)) { toast('先写个大于 0 的数'); inp.focus(); return; }
  btn.disabled = true; morph(btn, '倒进去了');
  try {
    const amt = C.toMinor(n, cur);
    await api.budget({ month: 'default', categoryId: null, amount: amt });
    M.haptic(12);
    const L = HX.LQ, left = amt - S.v.expense;
    L.color = left < 0 ? '#ff8f86' : '#ffd43b'; L.level.t = Math.max(0, Math.min(1, left / amt));
    if (M.on()) { L.stream = 1; L.wake(); setTimeout(() => { L.stream = 0; }, 1300); } else L.level.snap(L.level.t);
    const card = $('.hfly .lq');
    if (card) {
      card.classList.remove('empty');
      $$('.lab', card).forEach((e) => { e.textContent = left < 0 ? '这个月超支了' : '这个月还能花'; });
      $$('.meta', card).forEach((e) => { e.innerHTML = '<span>预算 ' + esc(money0(amt)) + '</span>'; });
      $$('.n', card).forEach((e) => M.odometer(e, (left < 0 ? '−' : '') + C.fmtMoney(Math.round(Math.abs(left) / 100) * 100, cur, { short: true, noSym: true })));
    }
    load({ meta: true }); // 详情关上后主页再重画
  } catch (e) { btn.disabled = false; morph(btn, '倒满'); toast(e.message); }
}
// 倾斜手机，液面跟着斜（要手动打开，iOS 会先问一下权限）
// 默认打开（参考 Kit 的水位、Up 的储蓄罐）。iPhone 要先点一下卡片右上角的「倾斜」给权限。
let tiltOn = false, tiltT = 0, tiltC = 0, tiltRaf = 0;
const tiltPref = () => lsGet('ledger_tilt', 'on') === 'on';
const tiltNeedsPerm = () => !!(window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function');
const needTiltAsk = () => tiltPref() && M.on() && tiltNeedsPerm() && lsGet('ledger_tilt_ok', '') !== '1';
function onOrient(e) { tiltT = Math.max(-25, Math.min(25, e.gamma || 0)); if (!tiltRaf) tiltRaf = requestAnimationFrame(tiltStep); }
function tiltStep() {
  tiltRaf = 0; tiltC += (tiltT - tiltC) * 0.14;
  HX.setTilt(-tiltC * 0.6);
  if (Math.abs(tiltT - tiltC) > 0.05) tiltRaf = requestAnimationFrame(tiltStep);
}
function applyTilt() {
  const want = tiltPref() && M.on() && (!tiltNeedsPerm() || lsGet('ledger_tilt_ok', '') === '1');
  if (want && !tiltOn) { addEventListener('deviceorientation', onOrient); tiltOn = true; }
  if (!want && tiltOn) { removeEventListener('deviceorientation', onOrient); tiltOn = false; HX.setTilt(0); }
}
async function askTilt() {
  try { if (tiltNeedsPerm()) { const r = await DeviceOrientationEvent.requestPermission(); if (r !== 'granted') { toast('没有拿到方向权限，倾斜液面用不了'); return false; } lsSet('ledger_tilt_ok', '1'); } } catch (e) { toast('这台设备不支持倾斜'); return false; }
  return true;
}

/* ---------- 其余卡片 ---------- */
function trioHTML(v) {
  return '<div class="trio"><button data-act="type" data-type="income" class="inc' + (v.income ? '' : ' zero') + '"><small>收入</small><b>' + mH(money0(v.income)) + '</b></button>'
    + '<button data-act="type" data-type="expense" class="' + (v.expense ? '' : 'zero') + '"><small>支出</small><b>' + mH(money0(v.expense)) + '</b></button>'
    + '<button data-act="type" data-type="" class="' + (v.net ? '' : 'zero') + '"><small>结余</small><b>' + mH(money0(v.net)) + '</b></button></div>';
}
const ini = (t) => esc((t.categoryName || t.note || '?').slice(0, 1));
function icon(t) { return '<span class="chip-ic" style="--c:' + esc(t.type === 'transfer' ? '#d9d5cb' : t.color) + '">' + (t.type === 'transfer' ? I.svg('transfer') : catIc(catOf(t.categoryId), t.categoryName, t.type)) + (t.source === 'bot' ? '<span class="bot" title="对 Claude 说的">' + BOT + '</span>' : '') + '</span>'; }
function amtHTML(t) {
  const sign = t.type === 'income' ? '+' : t.type === 'expense' ? '−' : '';
  const foreign = t.currency !== t.mainCur ? '<small>≈ ' + esc(money0(t.mainAmount)) + '</small>' : '';
  return '<span class="amt ' + (t.type === 'income' ? 'inc' : t.type === 'transfer' ? 'tr' : '') + '">' + sign + mH(t.display) + foreign + '</span>';
}
const WHY = { category: '分类我拿不准', amount: '这句话里有好几个数字', transfer: '没认出是哪两个账户之间转账' };
// D 待确认叠成一叠实物卡：右甩确认，左甩放到最后，点一下改
function reviewHTML(v) {
  if (!v.review.length) return '';
  const list = HX.orderReview(v.review), n = list.length;
  return '<section class="card review" id="rev" data-k="rev"><h2>待确认 <span class="n">' + n + '</span><small>右甩确认 · 左甩放到最后</small></h2><div class="rvstk" style="height:' + (80 + Math.min(n - 1, 2) * 10) + 'px">'
    + list.map((t) => '<div class="rvk" data-id="' + t.id + '" style="--c:' + esc(I.pastel(t.type === 'transfer' ? '#d9d5cb' : t.color)) + '"><span class="ic">' + (t.type === 'transfer' ? I.svg('transfer') : catIc(catOf(t.categoryId), t.categoryName, t.type)) + '</span>'
      + '<span class="m"><b>' + esc(t.note || t.categoryName) + ' · ' + esc(t.categoryName) + '？</b><small>' + (t.rawText ? '原话「' + esc(t.rawText) + '」' : esc(t.accountName)) + '</small></span><span class="a">' + esc(t.display) + '</span>'
      + '<button class="ok" type="button" data-act="confirm" data-id="' + t.id + '">确认</button><span class="st" aria-hidden="true">确认</span></div>').join('')
    + '</div>' + (n > 1 ? '<button class="allok" type="button" data-act="allok">全部确认 ' + n + ' 笔</button>' : '') + '</section>';
}
const PM = [['week', '周'], ['month', '月'], ['year', '年']];
function paceShell(v) {
  const s = series(v, S.pmode);
  return '<section class="card pace" id="pace"><h2>累计花销' + (isWk(v) ? '<small>这周每天累计，和上周比</small>' : '<span class="pseg" role="tablist" aria-label="时间跨度">' + PM.map(([k, n]) => '<button type="button" role="tab" aria-selected="' + (S.pmode === k) + '" data-act="pmode" data-m="' + k + '" class="' + (S.pmode === k ? 'on' : '') + '">' + n + '</button>').join('') + '<i class="ind" aria-hidden="true"></i></span>') + '</h2>'
    + '<div class="read"><b id="paceV"></b><small id="paceS"><span class="pd"></span><span class="cmp"><i aria-hidden="true">▲</i><span class="ct"></span></span><span class="pb"></span></small></div><div class="pw"><svg id="paceSvg" role="img" aria-label="每天累计花销，和上一期、预算线对比"></svg><div class="pmsg">记账后这里画出每天累计</div></div>'
    + '<div class="lg" id="paceLg">' + legendHTML(s) + '</div></section>';
}
function legendHTML(s) {
  return '<span><i style="background:var(--ink)"></i>' + s.curName + '</span><span><i style="background:var(--faint)"></i>' + s.lastName + '</span>' + (s.bud ? '<span><i style="background:var(--acc2)"></i>预算线</span>' : '') + '<span style="margin-left:auto">按住划着看</span>';
}
// 一条曲线的数据：周、月、年三种跨度用同一套画法（参考 Apple 钱包的周 / 月 / 年切换）
function series(v, mode) {
  const acc = (a) => { const o = []; a.reduce((s, x, i) => (o[i] = s + x), 0); return o; };
  if (isWk(v)) {
    const lab = (d) => md(d) + ' ' + C.WD[C.weekday(d)];
    return { mode: 'wk', n: 7, cum: v.cumulative, last: v.lastCumulative, ti: v.todayIdx, bud: v.budget.total ? Math.round(v.budget.total / C.daysInMonth(v.month) * 7) : 0, label: (i) => lab(v.dates[i]), vs: v.isCurrent ? '上周同一天' : '上一周同一天', curName: v.isCurrent ? '这周' : '这一周', lastName: '上一周', key: v.key };
  }
  if (mode === 'week') {
    const w = v.week, md = (d) => (+d.slice(5, 7)) + '月' + (+d.slice(8)) + '日 ' + C.WD[C.weekday(d)];
    return { mode, n: 7, cum: acc(w.daily), last: acc(w.prev), ti: 6, bud: v.budget.total ? Math.round(v.budget.total / v.days * 7) : 0, label: (i) => md(w.days[i]), vs: '上周同一天', curName: '这 7 天', lastName: '再往前 7 天', key: 'w' + w.anchor };
  }
  if (mode === 'year') {
    const y = v.year, bud = y.budget.reduce((s, x) => s + x, 0);
    return { mode, n: 12, cum: acc(y.spend), last: acc(y.prev), ti: y.idx, bud, label: (i) => y.year + '年' + (i + 1) + '月', vs: '去年同期', curName: y.year + '年', lastName: (y.year - 1) + '年', key: 'y' + y.year };
  }
  return { mode: 'month', n: v.days, cum: v.cumulative, last: v.lastCumulative, ti: v.todayIdx, bud: v.budget.total, label: (i) => (+v.month.slice(5)) + '月' + (i + 1) + '日', vs: '上月同期', curName: '这个月', lastName: '上个月', key: v.month };
}
// F 每类一块粉彩积木，大小按金额，大字压出边；点一块飞成分类详情
function catsHTML(v) {
  const pn = isWk(v) ? (v.isCurrent ? '这周' : '这一周') : '这个月';
  if (!v.byCategory.length) return '<section class="card" id="catC"><h2>分类<small>' + (v.expense || v.income ? pn + '还没有支出' : '记了第一笔这里就会长出积木') + '</small></h2><div class="blk">'
    + ['餐', '行', '购'].map((g) => '<div class="bk ghost" style="--g:1" aria-hidden="true"><small>还没有</small><b>—</b><span class="g">' + g + '</span></div>').join('') + '</div></section>';
  const tot = v.byCategory.reduce((s, c) => s + c.amount, 0) || 1;
  return '<section class="card" id="catC"><h2>分类<small>' + pn + ' · 点一块看明细</small></h2><div class="blk">' + v.byCategory.slice(0, 10).map((c) => {
    const bud = c.budget ? '<span class="bb"><i class="' + (c.amount > c.budget ? 'o' : '') + '" style="width:' + Math.min(100, c.amount / c.budget * 100).toFixed(1) + '%"></i></span>' : '';
    return '<button type="button" class="bk" data-act="cat" data-id="' + c.id + '" style="--c:' + esc(I.pastel(c.color)) + ';--g:' + Math.max(1, Math.round(c.amount / tot * 20)) + '" aria-label="' + esc(c.name + ' ' + money0(c.amount) + '，占 ' + Math.round(c.amount / tot * 100) + '%') + '"><small>' + esc(c.name) + ' · ' + Math.round(c.amount / tot * 100) + '%</small><b>' + mH(money0(c.amount)) + '</b>' + bud + '<span class="g" aria-hidden="true">' + esc((c.name || '?').slice(0, 1)) + '</span></button>';
  }).join('') + '</div></section>';
}
function detailRows(items) { return items.length ? '<div class="drows">' + items.slice(0, 8).map(rowHTML).join('') + '</div>' + (items.length > 8 ? '<button type="button" class="flow-more" data-x="all">看全部 ' + items.length + ' 笔</button>' : '') : '<div class="empty">这段时间没有记录</div>'; }
function detailClick(listFn) { return (e) => { const ed = e.target.closest('[data-act=edit]'); if (ed) { openEdit(+ed.dataset.id); return; } if (e.target.closest('[data-x=all]')) listFn(); }; }
function openCat(btn) {
  const v = S.v, id = +btn.dataset.id, c = v.byCategory.find((x) => x.id === id) || {}, items = inlItems({ kind: 'cat', key: id });
  const sum = items.filter((t) => t.type === 'expense').reduce((s, t) => s + t.mainAmount, 0), all = v.byCategory.reduce((s, x) => s + x.amount, 0) || 1;
  const notes = [...new Set(items.map((t) => (t.note || '').trim()).filter(Boolean))].slice(0, 10);
  const list = () => openList({ title: c.name || '分类', filter: Object.assign(rangeF(), { categoryId: id }) });
  HX.flyOpen(btn, {
    h: 150, build: () => '<h2>' + esc(c.name || '分类') + '</h2><div class="sub">' + pName(v) + ' · 占 ' + Math.round(sum / all * 100) + '% · ' + items.length + ' 笔</div>'
      + '<div class="two"><div><small>平均一笔</small><b>' + esc(money0(sum / Math.max(1, items.length))) + '</b></div><div><small>' + (c.budget ? '分类预算还剩' : '合计') + '</small><b>' + esc(money0(c.budget ? c.budget - sum : sum)) + '</b></div></div>'
      + '<div class="lab">明细</div>' + detailRows(items)
      + (notes.length ? '<div class="lab">对 Claude 说这些话会记成' + esc(c.name || '') + '</div><div class="chips">' + notes.map((n) => '<span>' + esc(n) + '</span>').join('') + '</div>' : ''),
    onClick: detailClick(list),
  });
}
// G 点某天：周围格子一圈圈弹一下，那一格飞出来变成当天明细
function openDay(btn) {
  if (btn.classList.contains('fut') || HX.flying) return;
  const v = S.v, d = btn.dataset.d, items = inlItems({ kind: 'day', key: d });
  const exp = items.filter((t) => t.type === 'expense').reduce((s, t) => s + t.mainAmount, 0), per = v.budget.total ? v.budget.total / C.daysInMonth(d.slice(0, 7)) : 0;
  const cells = $$('button', btn.parentNode), wait = HX.ripple(cells, btn, 7);
  M.haptic(6);
  setTimeout(() => HX.flyOpen(btn, {
    h: 120, build: () => '<h2>' + esc(C.dayLabel(d, v.today)) + '</h2><div class="sub">' + (items.length ? items.length + ' 笔' + (exp ? '，支出 ' + esc(money0(exp)) : '') + (per && exp ? '，' + (exp > per ? '超过' : '没超过') + '日均预算 ' + esc(money0(per)) : '') : '这天一分钱没花') + '</div>'
      + '<div class="lab">这天的流水</div>' + detailRows(items),
    mount(pg, node) { const a = $('.da', node) || $('.dn', node); if (a && exp) { const s = document.createElement('b'); s.className = 'fx'; s.textContent = money0(exp); node.appendChild(s); } },
    onClick: detailClick(() => openList({ title: C.dayLabel(d, v.today), filter: { from: d, to: d } })),
  }), wait);
}
function heatHTML(v) {
  const wdh = '一二三四五六日'.split('').map((d) => '<span class="wd">' + d + '</span>').join('');
  if (isWk(v)) {
    // 一周：一行 7 格，格子大一点，写当天花了多少；点一格在下面展开当天明细
    const target = v.budget.total ? v.budget.total / C.daysInMonth(v.month) : Math.max(1, ...v.daily) / 2;
    let cells = wdh;
    v.dates.forEach((d, i) => {
      const a = v.daily[i]; let l = '';
      if (a > 0) l = a < target * 0.5 ? 'l1' : a < target ? 'l2' : a < target * 1.8 ? 'l3' : 'l4';
      const fut = v.isCurrent && i > v.todayIdx, dn = +d.slice(8) === 1 || i === 0 ? +d.slice(5, 7) + '/' + +d.slice(8) : String(+d.slice(8));
      cells += '<button class="' + l + (d === v.today ? ' td' : '') + (fut ? ' fut' : !(a > 0) ? ' z' : '') + '" data-act="day" data-d="' + d + '" aria-label="' + md(d) + ' ' + esc(money0(a)) + '"><span class="dn">' + dn + '</span><span class="da">' + (a > 0 ? esc(tiny(a)) : '') + '</span></button>';
    });
    return '<section class="card" id="heatC"><h2>这周每天花了多少<small>' + (v.budget.total ? '越深越接近日均预算，橙色是超了' : '颜色越深花得越多') + '</small></h2><div class="heat wk">' + cells + '</div><div class="inl" id="inlH"></div></section>';
  }
  const first = C.weekday(v.month + '-01');
  const target = v.budget.total ? v.budget.total / v.days : Math.max(1, ...v.daily) / 2;
  let cells = wdh;
  for (let i = 0; i < first; i++) cells += '<button disabled></button>';
  for (let i = 0; i < v.days; i++) {
    const a = v.daily[i]; let l = '';
    if (a > 0) l = a < target * 0.5 ? 'l1' : a < target ? 'l2' : a < target * 1.8 ? 'l3' : 'l4';
    const fut = v.isCurrent && i > v.todayIdx;
    const past = v.todayIdx < 0 ? v.month < v.today.slice(0, 7) : i <= v.todayIdx;
    cells += '<button class="' + l + (i === v.todayIdx && v.isCurrent ? ' td' : '') + (fut || !past ? ' fut' : !(a > 0) ? ' z' : '') + '" data-act="day" data-d="' + v.month + '-' + C.pad(i + 1) + '" aria-label="' + (i + 1) + '日 ' + esc(money0(a)) + '"><span class="dn">' + (i + 1) + '</span></button>';
  }
  return '<section class="card" id="heatC"><h2>每天花了多少<small>' + (v.budget.total ? '越黄越接近日均预算，橙色是超了' : '花得越多越黄，绿点是没花钱') + '</small></h2><div class="heat">' + cells + '</div><div class="inl" id="inlH"></div></section>';
}
// C 钱包：平时一行（左边净资产，右边迷你卡探出钱包口），点开摊成一列，再点一张飞进账户详情
function netHTML(v) {
  const a = v.accounts, list = wallet.sortList(a.list), n = list.length;
  return '<section class="card wl" id="wl" data-k="nw"><div class="wlup"><button type="button" aria-label="收起卡片" tabindex="-1">收起</button></div><div class="wlst">'
    + '<button type="button" class="wlnw" aria-expanded="false" aria-label="净资产 ' + esc(a.netDisplay) + '，' + n + ' 个账户，点开看卡片"><small>净资产 · ' + n + ' 个账户</small><b>' + esc(a.netDisplay.replace(/\.\d+$/, '')) + '</b></button>'
    + '<button type="button" class="lnk wlgo" data-act="page" data-page="accounts">账户页 ›</button>'
    + list.map((x) => '<div class="' + wallet.cardClass(x) + '" data-id="' + x.id + '" role="button" aria-label="' + esc(x.name + ' ' + x.display) + '" style="' + wallet.cardStyle(x) + '">' + wallet.cardHTML(x) + '</div>').join('')
    + '<button type="button" class="pk" aria-label="钱包，点开看卡片"><span class="pkc">钱包 · ' + n + ' 张</span><span class="pke">收起</span></button></div></section>';
}
function mountWalletRow(v, prevV) {
  const sec = $('#wl', main); if (!sec) return;
  HX.mountWallet(sec, { onCard: (id, el, rot) => wallet.openAccount(id, el.getBoundingClientRect(), rot) });
  // 净资产跟着滚
  const b = $('.wlnw b', sec), txt = v.accounts.netDisplay.replace(/\.\d+$/, ''), pt = prevV && prevV.accounts ? prevV.accounts.netDisplay.replace(/\.\d+$/, '') : null;
  if (pt && pt !== txt) { b._v = pt; b.innerHTML = [...pt].map((c) => '<span class="od"><i>' + esc(c) + '</i></span>').join(''); M.odometer(b, txt); }
}
function walletHTML(v) {
  const a = v.accounts;
  return '<section class="card"><h2>账户<button class="lnk" data-act="page" data-page="accounts">管理</button></h2><div class="wallet">'
    + a.list.map((x) => '<button class="acard" data-k="a' + x.id + '" data-act="acct" data-id="' + x.id + '" style="--c:' + esc(I.pastel(x.color)) + '">' + avatar(x, 'sm') + '<span class="nm">' + esc(x.name) + '</span><b>' + mH(x.display) + '</b></button>').join('') + '</div></section>';
}
function trendHTML(v) {
  if (isWk(v)) {
    const mx = Math.max(1, ...v.trend.map((t) => t.expense));
    return '<section class="card"><h2>近六周</h2><div class="trend">' + v.trend.map((t) => {
      const h = Math.max(4, t.expense / mx * 112);
      return '<button class="bc' + (t.week === v.start ? ' cur' : '') + '" data-act="week" data-w="' + t.week + '"><span class="v">' + esc(C.fmtMoney(Math.round(t.expense / 100) * 100, v.currency, { short: true, compact: true, noSym: true })) + '</span><span class="bar" style="height:' + h.toFixed(1) + 'px"></span><small>' + +t.week.slice(5, 7) + '/' + +t.week.slice(8) + '</small></button>';
    }).join('') + '</div></section>';
  }
  const max = Math.max(1, ...v.trend.map((t) => Math.max(t.expense, t.budget || 0)));
  const bl = v.budget.total ? '<div class="bl" style="bottom:' + (v.budget.total / max * 112 + 22).toFixed(1) + 'px"></div>' : '';
  return '<section class="card"><h2>近六个月<small>' + (v.budget.total ? '虚线是预算' : '') + '</small></h2><div class="trend">' + bl + v.trend.map((t) => {
    const h = Math.max(4, t.expense / max * 112);
    return '<button class="bc' + (t.month === v.month ? ' cur' : '') + (t.budget && t.expense > t.budget ? ' over' : '') + '" data-act="month" data-m="' + t.month + '"><span class="v">' + esc(C.fmtMoney(Math.round(t.expense / 100) * 100, v.currency, { short: true, compact: true, noSym: true })) + '</span><span class="bar" style="height:' + h.toFixed(1) + 'px"></span><small>' + mName(t.month) + '</small></button>';
  }).join('') + '</div></section>';
}
function upHTML(v) {
  if (!v.upcoming.length) return '';
  return '<section class="card"><h2>快到期的周期账单<button class="lnk" data-act="page" data-page="recurring">全部</button></h2>' + v.upcoming.map((r) => {
    const d = C.diffDays(v.today, r.nextDate);
    return '<div class="up"><span class="d"><b>' + +r.nextDate.slice(8) + '</b><small>' + +r.nextDate.slice(5, 7) + '月</small></span><span class="nm">' + esc(r.note) + '<br><small style="color:var(--mute);font-weight:600">' + (d === 0 ? '今天' : d === 1 ? '明天' : d + ' 天后') + (r.autoConfirm ? ' · 自动入账' : ' · 到时候等你确认') + '</small></span><b>' + esc(r.display) + '</b></div>';
  }).join('') + '</section>';
}
function rowHTML(t) {
  const ac = accOf(t.accountId);
  const sub = [t.type === 'transfer' ? esc(t.accountName + ' → ' + t.toAccountName) : esc(t.categoryName) + ' · ' + avatar(ac, 'xs') + esc(t.accountName), esc(t.time || ''), esc((t.tags || []).map((x) => '#' + x).join(' '))].filter(Boolean).join(' · ');
  return '<div class="row' + (t.needsReview ? ' rvw' : '') + '" data-k="r' + t.id + '" data-id="' + t.id + '"><div class="under">删除</div><div class="face" data-act="edit" data-id="' + t.id + '">' + icon(t)
    + '<div class="mid"><div class="nt">' + esc(t.note || t.categoryName) + '</div><div class="sub">' + sub + '</div></div>' + amtHTML(t) + '</div></div>';
}
function groupRows(list, today) {
  let out = '', cur = null, sum = 0, buf = '';
  const flush = () => { if (cur) out += '<div class="day-h"><b>' + esc(C.dayLabel(cur, today)) + '</b><span>' + (sum ? '支出 ' + esc(money0(sum)) : '') + '</span></div>' + buf; };
  for (const t of list) {
    if (t.date !== cur) { flush(); cur = t.date; sum = 0; buf = ''; }
    if (t.type === 'expense') sum += t.mainAmount;
    buf += rowHTML(t);
  }
  flush(); return out;
}
function flowHTML(v) {
  const list = v.flow.slice(0, S.flowN);
  return '<section class="card" id="flow"><h2>流水<small>' + v.flow.length + ' 笔 · 左滑删除</small></h2>' + (list.length ? groupRows(list, v.today) : '<div class="ghosttx"><span class="ic">' + BOT + '</span><span class="m"><b id="gtype"></b><small>' + (isWk(v) ? (v.isCurrent ? '这周' : '这一周') : '这个月') + '还没有记录。对 Claude 说一句，它就会记在这里</small></span></div>')
    + (v.flow.length > S.flowN ? '<button class="flow-more" data-act="more">再看 ' + Math.min(40, v.flow.length - S.flowN) + ' 笔</button>' : '') + '</section>';
}

/* ---------- 累计曲线：周 / 月 / 年，今天的点会呼吸，划看时后面变淡、数字逐位滚 ---------- */
// 参考 Coinbase 的 Scrubber（idle 时呼吸的点、淡化后面的数据）、Robinhood 的滚动数字、Family 划看时翻转的涨跌箭头
function drawPace(v, dir, morphIt) {
  const svg = $('#paceSvg'); if (!svg) return;
  const s = series(v, S.pmode);
  const blank = !s.cum.some((x) => x > 0) && !s.last.some((x) => x > 0);
  const card = svg.closest('.pace'); if (card) card.classList.toggle('blank', blank);
  const W = Math.max(200, svg.clientWidth || 320), H = blank ? 90 : 180, pad = 6;
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  const n = s.n, cum = s.cum, last = s.last, ti = s.ti;
  const maxY = Math.max(1, s.bud || 0, last[last.length - 1] || 0, cum[Math.max(0, ti)] || 0) * 1.08;
  const X = (i) => (i / (n - 1)) * W, Y = (a) => H - pad - (a / maxY) * (H - pad * 2);
  const lastPts = []; for (let i = 0; i < n; i++) lastPts.push([X(i), Y(last[Math.min(i, last.length - 1)] || 0)]);
  const pts = []; for (let i = 0; i <= ti; i++) pts.push([X(i), Y(cum[i])]);
  const d = (p) => p.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('');
  let html = '<defs><linearGradient id="pg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ffd43b" stop-opacity=".55"/><stop offset="1" stop-color="#ffd43b" stop-opacity="0"/></linearGradient></defs>';
  for (let k = 1; k <= 3; k++) html += '<line class="gl" x1="0" x2="' + W + '" y1="' + Y(maxY / 1.08 * k / 3).toFixed(1) + '" y2="' + Y(maxY / 1.08 * k / 3).toFixed(1) + '"/>';
  if (s.bud) html += '<path class="bud" data-w="' + W + '" d="M0 ' + Y(0) + 'L' + W + ' ' + Y(s.bud).toFixed(1) + '"/>';
  if (!blank) html += '<path class="ln-draw lastl" d="' + d(lastPts) + '"/>';
  if (pts.length > 1 && !blank) {
    html += '<path class="area" d="' + d(pts) + 'L' + pts[pts.length - 1][0].toFixed(1) + ' ' + (H - pad) + 'L0 ' + (H - pad) + 'Z" fill="url(#pg)"/>';
    html += '<path class="ln-draw main" d="' + d(pts) + '"/>';
  }
  html += '<rect class="veil" x="' + W + '" y="0" width="0" height="' + H + '"/>';
  if (ti >= 0 && !blank) html += '<circle class="beacon" cx="' + X(ti).toFixed(1) + '" cy="' + Y(cum[ti]).toFixed(1) + '" r="6"/><circle class="now" cx="' + X(ti).toFixed(1) + '" cy="' + Y(cum[ti]).toFixed(1) + '" r="6"/>';
  html += '<g class="scrub" style="opacity:0"><line y1="0" y2="' + H + '"/><circle r="7"/></g><rect x="0" y="0" width="' + W + '" height="' + H + '" fill="transparent"/>';
  svg.innerHTML = html;
  const lg = $('#paceLg'); if (lg) lg.innerHTML = legendHTML(s);
  setPaceRead(v, s, ti >= 0 ? ti : n - 1, true);
  const key = s.key;
  // 和上一次画的形状比：能变形就用弹簧从旧形状长成新形状，不再从头画一遍
  const shape = { W, H, main: blank ? null : HX.sample(pts, HX.NS), last: blank ? null : HX.sample(lastPts, HX.NS), bud: s.bud ? Y(s.bud) : null }, prev = S.paceShape;
  S.paceShape = shape;
  if (morphIt && M.on() && prev && prev.W === W && prev.H === H && prev.main && shape.main) { S.drawn[key] = 1; HX.morphPace(svg, prev, shape, H); dir = 0; }
  if (dir && M.on()) M.anim(svg, [{ opacity: 0, transform: 'translateX(' + (dir * 28) + 'px)' }, { opacity: 1, transform: 'none' }], M.SPR.soft);
  if (!S.drawn[key] && M.on()) {
    S.drawn[key] = 1;
    $$('.ln-draw', svg).forEach((p, i) => {
      let L = 0; try { L = p.getTotalLength(); } catch (e) {}
      if (!(L > 1)) return;
      const a = M.anim(p, [{ strokeDashoffset: L, strokeDasharray: L + ' ' + L }, { strokeDashoffset: 0, strokeDasharray: L + ' ' + L }], { duration: (dir ? 700 : 1100) + i * 150, easing: 'cubic-bezier(.4,.1,.2,1)', delay: dir ? 60 : 250 });
      if (a) M.done(a).then(() => { p.style.strokeDasharray = ''; p.style.strokeDashoffset = ''; });
    });
    const area = $('.area', svg); if (area) M.anim(area, [{ opacity: 0 }, { opacity: 1 }], { duration: 600, delay: dir ? 400 : 900 });
    const now = $('.now', svg); if (now) M.anim(now, [{ transform: 'scale(0)' }, { transform: 'none' }], Object.assign({}, M.SPR.pop, { delay: dir ? 700 : 1300 }));
  }
  // 手指划着看
  let lastI = -1;
  const g = $('.scrub', svg), veil = $('.veil', svg), tr = HX.trail(g, H);
  const at = (e) => { const r = svg.getBoundingClientRect(); return Math.max(0, Math.min(n - 1, Math.round((e.clientX - r.left) / r.width * (n - 1)))); };
  const show = (i) => {
    if (i === lastI) return; lastI = i; M.haptic(3);
    svg.classList.add('scrubbing');
    const val = i <= ti || ti < 0 ? cum[i] : null;
    const y = val == null ? Y(last[Math.min(i, last.length - 1)] || 0) : Y(val);
    tr.to(X(i), y, g.style.opacity !== '1');
    veil.setAttribute('x', (X(i) + 2).toFixed(1)); veil.setAttribute('width', Math.max(0, W - X(i) - 2).toFixed(1));
    g.style.opacity = 1; setPaceRead(v, s, i);
  };
  const end = () => { lastI = -1; tr.off(); svg.classList.remove('scrubbing'); g.style.transition = 'opacity .3s'; g.style.opacity = 0; veil.setAttribute('x', W); veil.setAttribute('width', 0); setPaceRead(v, s, ti >= 0 ? ti : n - 1); };
  let active = null;
  const h = {};
  h.pointerdown = (e) => { active = { id: e.pointerId, x: e.clientX, y: e.clientY, on: e.pointerType === 'mouse' }; if (active.on) show(at(e)); };
  h.pointermove = (e) => {
    if (e.pointerType === 'mouse' && !active) { g.style.transition = ''; show(at(e)); return; }
    if (!active || e.pointerId !== active.id) return;
    if (!active.on) { if (Math.abs(e.clientX - active.x) > 6 && Math.abs(e.clientX - active.x) > Math.abs(e.clientY - active.y)) { active.on = true; try { svg.setPointerCapture(e.pointerId); } catch (x) {} } else if (Math.abs(e.clientY - active.y) > 8) { active = null; return; } }
    if (active.on) { g.style.transition = ''; show(at(e)); }
  };
  h.pointerup = h.pointercancel = () => { active = null; end(); };
  h.pointerleave = (e) => { if (e.pointerType === 'mouse') end(); };
  svg._h = h;
  if (!svg._bound) { svg._bound = true; Object.keys(h).forEach((k) => svg.addEventListener(k, (e) => svg._h[k](e))); }
}
function setPaceRead(v, s, i, instant) {
  const pv = $('#paceV'), ps = $('#paceS'); if (!pv) return;
  const ti = s.ti;
  const val = i <= ti || ti < 0 ? s.cum[i] : null;
  const last = s.last[Math.min(i, s.last.length - 1)] || 0;
  const bud = s.bud ? Math.round(s.bud * (i + 1) / s.n) : 0;
  const txt = val == null ? '—' : money0(val);
  if (instant) { pv._v = null; pv.textContent = ''; }
  M.odometer(pv, txt); pv.setAttribute('aria-label', txt);
  $('.pd', ps).textContent = s.label(i);
  const cmp = $('.cmp', ps), diff = val == null ? null : val - last;
  cmp.hidden = diff == null;
  if (diff != null) { cmp.classList.toggle('down', diff < 0); cmp.classList.toggle('up', diff > 0); cmp.classList.toggle('flat', diff === 0); $('.ct', cmp).textContent = '比' + s.vs + (diff >= 0 ? '多 ' : '少 ') + money0(Math.abs(diff)); }
  $('.pb', ps).textContent = bud && val != null ? (val > bud ? '高于预算线' : '低于预算线') : '';
}
function setPmode(m) {
  if (m === S.pmode) return;
  const order = PM.map((x) => x[0]), dir = Math.sign(order.indexOf(m) - order.indexOf(S.pmode));
  S.pmode = m; lsSet('ledger_pmode', m); M.haptic(5);
  $$('.pseg button', main).forEach((b) => { const on = b.dataset.m === m; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  moveInd(true);
  drawPace(S.v, dir, true);
}
// 周 / 月 / 年 下面那块黑色滑块，跟着选中的按钮滑过去
function moveInd(animate) {
  const seg = $('.pseg', main); if (!seg) return;
  const ind = $('.ind', seg), b = $('button.on', seg); if (!ind || !b) return;
  const x = b.offsetLeft, w = b.offsetWidth;
  const from = ind.style.transform, fromW = ind.style.width;
  ind.style.transform = 'translateX(' + x + 'px)'; ind.style.width = w + 'px';
  if (animate && from) M.anim(ind, [{ transform: from, width: fromW }, { transform: 'translateX(' + x + 'px)', width: w + 'px' }], M.SPR.snappy);
}

/* ---------- 首页一句话（参考 Copilot：先给结论） ---------- */
function perSeg(v) {
  return '<div class="perseg" role="tablist" aria-label="按周还是按月看">' + [['week', '周'], ['month', '月']].map(([k, n]) => '<button type="button" role="tab" data-act="period" data-p="' + k + '" aria-selected="' + (v.period === k) + '" class="' + (v.period === k ? 'on' : '') + '">' + n + '</button>').join('') + '</div>';
}
function headHTML(v) {
  return '<div class="headrow" data-k="hd">' + headInner(v) + perSeg(v) + '</div>';
}
function headInner(v) {
  const b = v.budget, has = b.total > 0;
  if (isWk(v)) {
    if (v.todayIdx < 0) return '<div class="head"><p class="h1">这一周还没开始</p></div>';
    const i = v.todayIdx, cur = v.cumulative[i] || 0, lc = v.lastCumulative, last = v.isCurrent ? (lc[i] || 0) : (lc[6] || 0), diff = cur - last;
    // 液体卡片没预算时写的就是「这周已花」，这里不再说一遍
    const days = v.isCurrent ? i + 1 : 7;
    const lead = has ? (v.isCurrent ? '这周已花 ' : '这一周花了 ') + '<b>' + esc(money0(cur)) + '</b>' : cur ? '这周日均 <b>' + esc(money0(Math.round(cur / days))) + '</b>' : (v.isCurrent ? '这周还没花钱' : '这一周没花钱');
    const cmp = (last > 0 || cur > 0) ? '<p class="cmp ' + (diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat') + '"><i aria-hidden="true">▲</i>比' + (v.isCurrent ? '上周同期' : '上一周') + (diff >= 0 ? '多花 ' : '少花 ') + esc(money0(Math.abs(diff))) + '</p>' : '';
    return '<div class="head"><p class="h1">' + lead + '</p>' + cmp + '</div>';
  }
  if (v.todayIdx < 0) return '<div class="head"><p class="h1">' + mName(v.month) + '还没开始</p></div>';
  const i = v.todayIdx, cur = v.cumulative[i] || 0;
  const lc = v.lastCumulative, last = v.isCurrent ? (lc[Math.min(i, lc.length - 1)] || 0) : (lc[lc.length - 1] || 0);
  const diff = cur - last;
  let lead;
  if (has && b.over) lead = (v.isCurrent ? '这个月' : mName(v.month)) + '超支了 <b class="neg">' + esc(money0(-b.left)) + '</b>';
  else if (has && v.isCurrent) lead = '每天还能花 <b>' + esc(money0(b.perDay)) + '</b>';
  else if (has) lead = mName(v.month) + '省下了 <b class="pos">' + esc(money0(b.left)) + '</b>';
  else lead = cur ? '日均 <b>' + esc(money0(Math.round(cur / (i + 1)))) + '</b><span class="nb">还没设预算</span>' : (v.isCurrent ? '这个月还没花钱' : mName(v.month) + '没花钱') + '<span class="nb">还没设预算</span>';
  const cmp = (last > 0 || cur > 0) ? '<p class="cmp ' + (diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat') + '"><i aria-hidden="true">▲</i>比' + (v.isCurrent ? '上月同期' : '上个月') + (diff >= 0 ? '多花 ' : '少花 ') + esc(money0(Math.abs(diff))) + '</p>' : '';
  return '<div class="head"><p class="h1">' + lead + '</p>' + cmp + '</div>';
}

/* ---------- 高光一行（参考 Apple 钱包的消费高光） ---------- */
function tiny(a) { const n = Math.round(a / 100); return n >= 10000 ? (n / 10000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + '万' : String(n); }
function hiHTML(v) {
  const ex = v.flow.filter((t) => t.type === 'expense');
  if (!ex.length) return '';
  const big = ex.reduce((m, t) => (t.mainAmount > m.mainAmount ? t : m), ex[0]);
  const cnt = new Map(); ex.forEach((t) => { const k = (t.note || t.categoryName || '').trim(); if (k) cnt.set(k, (cnt.get(k) || 0) + 1); });
  let fav = null; cnt.forEach((c, k) => { if (!fav || c > fav[1]) fav = [k, c]; });
  const favSum = fav ? ex.filter((t) => (t.note || t.categoryName || '').trim() === fav[0]).reduce((s, t) => s + t.mainAmount, 0) : 0;
  const days = Math.max(1, v.todayIdx + 1), avg = Math.round(v.expense / days);
  const tile = (attrs, lab, val, sub, c) => '<button type="button" class="hi" ' + attrs + ' style="--c:' + c + '"><small>' + lab + '</small><b>' + esc(val) + '</b><span>' + esc(sub) + '</span></button>';
  return '<div class="his" data-k="hi">'
    + tile('data-act="edit" data-id="' + big.id + '"', '最大一笔', money0(big.mainAmount), big.note || big.categoryName, esc(big.color))
    + (fav && fav[1] > 1 ? tile('data-act="fav" data-q="' + esc(fav[0]) + '"', '最常花在', fav[0], fav[1] + ' 次 · ' + money0(favSum), '#d5c9ff') : '')
    + tile('data-act="type" data-type="expense"', '日均', money0(avg), isWk(v) ? (v.isCurrent ? '这周 ' + days + ' 天' : '全周 7 天') : (v.isCurrent ? '过去 ' : '全月 ') + days + ' 天', '#a9dcff')
    + '</div>';
}

/* ---------- 原地筛选：点分类或某一天，明细在卡片里展开（参考 Monarch） ---------- */
function inlItems(o) {
  const v = S.v;
  if (o.kind === 'cat') return v.flow.filter((t) => t.type === 'expense' && t.topCategoryId === o.key);
  return v.flow.filter((t) => t.date === o.key);
}
function inlHTML(o) {
  const items = inlItems(o), v = S.v;
  const exp = items.filter((t) => t.type === 'expense').reduce((s, t) => s + t.mainAmount, 0);
  const title = o.kind === 'cat' ? ((v.byCategory.find((c) => c.id === o.key) || {}).name || '分类') : C.dayLabel(o.key, v.today);
  const show = items.slice(0, 6);
  return '<div class="inl-h"><b>' + esc(title) + '</b><span>' + items.length + ' 笔' + (exp ? ' · 支出 ' + esc(money0(exp)) : '') + '</span><button type="button" class="x" data-act="inlx" aria-label="收起">×</button></div>'
    + (show.length ? show.map(rowHTML).join('') : '<div class="empty">这天没有记录</div>')
    + (items.length > show.length ? '<button type="button" class="flow-more" data-act="inlall">看全部 ' + items.length + ' 笔</button>' : '');
}
function setInl(o) {
  const same = o && S.inl && S.inl.kind === o.kind && S.inl.key === o.key;
  S.inl = same ? null : o; M.haptic(5);
  paintInl(false);
}
function paintInl(instant) {
  const o = S.inl;
  [['inlC', 'cat'], ['inlH', 'day']].forEach(([id, kind]) => {
    const box = $('#' + id); if (!box) return;
    const want = o && o.kind === kind;
    const html = want ? inlHTML(o) : '';
    const had = box.dataset.on || '', now = want ? kind + o.key : '';
    if (had === now && !instant) return;
    box.dataset.on = now;
    if (instant || !M.on()) { box.innerHTML = html; return; }
    const h0 = box.offsetHeight;
    if (!want) { M.done(M.anim(box, [{ height: h0 + 'px', opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 260, easing: M.OUT })).then(() => { if (!box.dataset.on) box.innerHTML = ''; }); return; }
    box.innerHTML = html;
    const h1 = box.scrollHeight;
    M.anim(box, [{ height: h0 + 'px' }, { height: h1 + 'px' }], M.SPR.soft);
    $$('.row, .inl-h', box).forEach((el, i) => M.anim(el, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], Object.assign({}, M.SPR.soft, { delay: 40 + i * 28 })));
    setTimeout(() => { const r = box.getBoundingClientRect(); if (r.bottom > innerHeight - 90) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 120);
  });
  $$('.cat', main).forEach((b) => { const sel = o && o.kind === 'cat' && +b.dataset.id === o.key; b.classList.toggle('sel', !!sel); b.classList.toggle('dim', !!(o && o.kind === 'cat' && !sel)); });
  $$('.sbar i', main).forEach((b) => b.classList.toggle('dim', !!(o && o.kind === 'cat' && +b.dataset.id !== o.key)));
  $$('.heat button[data-d]', main).forEach((b) => b.classList.toggle('sel', !!(o && o.kind === 'day' && b.dataset.d === o.key)));
}

/* ---------- 月底没超支：撒一次彩带（一个月一次，参考 Kit 和 Up 的庆祝时刻） ---------- */
function celebrate(v) {
  if (isWk(v) || v.isCurrent || v.todayIdx < 0 || !(v.budget.total > 0) || v.budget.over || !(v.expense > 0)) return;
  if (v.month !== C.addMonths(v.today.slice(0, 7), -1)) return;
  const k = 'ledger_cele_' + v.month; if (lsGet(k, '')) return;
  lsSet(k, '1');
  setTimeout(() => { M.confetti(); toast(mName(v.month) + '没超支，省下 ' + money0(v.budget.left)); }, M.on() ? 900 : 0);
}

/* ---------- 按钮文字逐字变（参考 Family 的 Continue → Confirm） ---------- */
function morph(el, text) {
  if (!el || el.textContent === text) return;
  if (!M.on()) { el.textContent = text; return; }
  const w0 = el.offsetWidth;
  el.innerHTML = [...text].map((c) => '<span class="mc">' + esc(c) + '</span>').join('');
  const w1 = el.offsetWidth;
  if (w0 && w1 && Math.abs(w0 - w1) > 1 && !el.classList.contains('pri')) M.anim(el, [{ width: w0 + 'px' }, { width: w1 + 'px' }], M.SPR.snappy);
  $$('.mc', el).forEach((c, i) => M.anim(c, [{ opacity: 0, transform: 'translateY(55%)', filter: 'blur(3px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], Object.assign({}, M.SPR.snappy, { delay: i * 22 })));
}

/* ---------- 金额输入：数字逐位弹出，千分位逗号跟着挪（参考 Family） ---------- */
function mfieldHTML(id, val, sym) {
  return '<label class="mfield" for="' + id + '"><span class="sym">' + esc(sym || '') + '</span><span class="mdig" aria-hidden="true"></span><i class="caret" aria-hidden="true"></i><input id="' + id + '" inputmode="decimal" autocomplete="off" aria-label="金额" value="' + esc(val == null ? '' : val) + '"></label>';
}
function cleanAmt(s) {
  s = String(s).replace(/[^\d.]/g, ''); const i = s.indexOf('.');
  if (i >= 0) s = s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, '').slice(0, 2);
  s = s.replace(/^0+(?=\d)/, ''); if (s[0] === '.') s = '0' + s;
  return s.slice(0, 12);
}
function mfieldMount(scope, id, onChange) {
  const inp = $('#' + id, scope); if (!inp) return;
  const lab = inp.parentElement, box = $('.mdig', lab);
  const toEnd = () => { const n = inp.value.length; try { inp.setSelectionRange(n, n); } catch (e) {} };
  const paint = (animate) => {
    const raw = cleanAmt(inp.value) || '0', [ip, fp] = raw.split('.');
    const parts = []; const L = ip.length;
    for (let k = 0; k < L; k++) { parts.push(['d' + k, ip[k]]); const r = L - 1 - k; if (r > 0 && r % 3 === 0) parts.push(['c' + (r / 3), ',']); }
    if (fp != null) { parts.push(['p', '.']); [...fp].forEach((c, k) => parts.push(['f' + k, c])); }
    const old = new Map(); if (animate && M.on()) $$('span', box).forEach((sp) => old.set(sp.dataset.mk, sp.getBoundingClientRect().left));
    box.innerHTML = parts.map(([k, c]) => '<span data-mk="' + k + '"' + (c === ',' || c === '.' ? ' class="pun"' : '') + '>' + c + '</span>').join('');
    box.classList.toggle('zero', !inp.value);
    if (!animate || !M.on()) return;
    $$('span', box).forEach((sp) => {
      const x0 = old.get(sp.dataset.mk);
      if (x0 == null) M.anim(sp, [{ opacity: 0, transform: 'translateY(45%) scale(.6)' }, { opacity: 1, transform: 'none' }], M.SPR.pop);
      else { const dx = x0 - sp.getBoundingClientRect().left; if (Math.abs(dx) > 0.5) M.anim(sp, [{ transform: 'translateX(' + dx + 'px)' }, { transform: 'none' }], M.SPR.snappy); }
    });
  };
  inp.addEventListener('input', () => { const c = cleanAmt(inp.value); if (c !== inp.value) inp.value = c; paint(true); M.haptic(3); onChange && onChange(c); });
  inp.addEventListener('focus', () => { lab.classList.add('focus'); setTimeout(toEnd, 0); });
  inp.addEventListener('blur', () => lab.classList.remove('focus'));
  inp.addEventListener('click', toEnd);
  paint(false);
}

/* ---------- 点击 ---------- */
let suppressClick = 0;
main.addEventListener('click', (e) => {
  if (performance.now() < suppressClick) { e.preventDefault(); e.stopPropagation(); return; }
  const a = e.target.closest('[data-act]'); if (!a || !main.contains(a)) return;
  const act = a.dataset.act, id = +a.dataset.id;
  if (act === 'edit') openEdit(id);
  else if (act === 'confirm') { e.stopPropagation(); confirmTx(id, a.closest('.rv')); }
  else if (act === 'budget') openBudget();
  else if (act === 'tilt') { e.stopPropagation(); askTilt().then((ok) => { if (!ok) return; applyTilt(); M.done(M.anim(a, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.6)' }], { duration: 220, easing: M.OUT, fill: 'forwards' })).then(() => a.remove()); toast('晃一晃手机试试'); }); }
  else if (act === 'cat') openCat(a);
  else if (act === 'day') openDay(a);
  else if (act === 'inlx') setInl(null);
  else if (act === 'inlall') { const o = S.inl; if (!o) return; if (o.kind === 'cat') openList({ title: (S.v.byCategory.find((c) => c.id === o.key) || {}).name || '分类', filter: Object.assign(rangeF(), { categoryId: o.key }) }); else { const d = o.key; openList({ title: C.dayLabel(d, S.v.today), filter: { from: d, to: d } }); } }
  else if (act === 'pmode') setPmode(a.dataset.m);
  else if (act === 'allok') confirmAll(a);
  else if (act === 'fav') openList({ title: a.dataset.q, filter: Object.assign(rangeF(), { q: a.dataset.q }) });
  else if (act === 'acct') openList({ title: (S.v.accounts.list.find((x) => x.id === id) || {}).name || '账户', filter: { accountId: id }, account: id });
  else if (act === 'type') openList({ title: pName(S.v) + (a.dataset.type ? T[a.dataset.type] : '全部'), filter: Object.assign(rangeF(), { type: a.dataset.type || undefined }) });
  else if (act === 'month') { const m = a.dataset.m; if (m !== S.month) goMonth(m); }
  else if (act === 'week') { const w = a.dataset.w; if (w !== S.week) goWeek(w); }
  else if (act === 'period') setPeriod(a.dataset.p);
  else if (act === 'page' && a.dataset.page === 'accounts') wallet.open();
  else if (act === 'page') openPage(pages[a.dataset.page]);
  else if (act === 'more') { S.flowN += 40; const f = $('#flow'); const b = M.snapshot(f); f.outerHTML = flowHTML(S.v); M.flip(b, $('#flow')); }
});

async function confirmTx(id, rv) {
  M.haptic(8);
  if (rv) { const r = rv.getBoundingClientRect(); M.burst(r.left + r.width - 40, r.top + r.height / 2, '#2b9a4e', 8); }
  try { await api.update(id, { confirm: true }); await load({ meta: false }); toast('确认了'); } catch (e) { toast(e.message); }
}
// 全部确认：第一下按钮变成「再点一下确认 N 笔」，3 秒内再点才真的确认（参考 Monarch 的二次确认）
let allT = 0;
async function confirmAll(btn) {
  const n = S.v.review.length;
  if (!btn.classList.contains('arm')) {
    btn.classList.add('arm'); morph(btn, '再点一下，确认这 ' + n + ' 笔'); M.haptic(8);
    clearTimeout(allT); allT = setTimeout(() => { if (btn.isConnected) { btn.classList.remove('arm'); morph(btn, '全部确认 ' + n + ' 笔'); } }, 3000);
    return;
  }
  clearTimeout(allT);
  const ids = S.v.review.map((t) => t.id);
  const r = btn.getBoundingClientRect(); M.burst(r.left + r.width / 2, r.top + r.height / 2, '#2b9a4e', 16);
  try { for (const id of ids) await api.update(id, { confirm: true }); M.haptic(16); await load({ meta: false }); toast(ids.length + ' 笔都确认了'); } catch (e) { toast(e.message); }
}
async function deleteTx(id) {
  try {
    const t = await api.del(id); M.haptic(10);
    await load({ meta: false });
    toast('删了「' + (t.note || t.categoryName) + ' ' + t.display + '」', '撤销', async () => { await api.undo(); M.land.add('r' + id); await load({ meta: false }); });
  } catch (e) { toast(e.message); }
}

/* ---------- 左右滑：流水左滑删除，待确认右滑确认 ---------- */
let sw = null;
const dbg = (m) => { const d = $('#dbg'); if (d.hidden) return; d.textContent = (m + '\n' + d.textContent).split('\n').slice(0, 10).join('\n'); };
main.addEventListener('pointerdown', (e) => {
  dbg('down ' + e.pointerType + ' ' + (e.target.className && e.target.className.baseVal == null ? e.target.className : 'svg'));
  const face = e.target.closest('.row .face, .rv .face'); if (!face || e.button > 0) return;
  if (e.target.closest('button.ok')) return;
  const row = face.parentElement;
  sw = { id: e.pointerId, x: e.clientX, y: e.clientY, face, row, kind: row.classList.contains('rv') ? 'confirm' : 'delete', on: false, dx: 0, t: performance.now(), lastX: e.clientX, lastT: performance.now(), v: 0, armed: false };
});
main.addEventListener('pointermove', (e) => {
  if (!sw || e.pointerId !== sw.id) return;
  const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
  if (!sw.on) {
    if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.3) { sw.on = true; try { sw.face.setPointerCapture(e.pointerId); } catch (x) {} sw.face.style.transition = 'none'; dbg('swipe ' + sw.kind); }
    else if (Math.abs(dy) > 10) { sw = null; return; }
    else return;
  }
  const now = performance.now(); sw.v = (e.clientX - sw.lastX) / Math.max(1, now - sw.lastT); sw.lastX = e.clientX; sw.lastT = now;
  const W = sw.row.clientWidth;
  let x = dx;
  if (sw.kind === 'delete') x = dx > 0 ? dx * 0.15 : dx; else x = dx < 0 ? dx * 0.15 : dx;
  sw.dx = x;
  sw.face.style.transform = 'translateX(' + x + 'px)';
  const p = Math.min(1, Math.abs(x) / (W * 0.38));
  const under = $('.under', sw.row); under.style.opacity = p;
  const armed = Math.abs(x) > W * 0.38;
  if (armed !== sw.armed) { sw.armed = armed; M.haptic(armed ? 12 : 5); under.style.transform = armed ? 'scale(1.02)' : ''; sw.row.classList.toggle('go', armed); }
  e.preventDefault();
}, { passive: false });
function swipeEnd(e) {
  if (!sw || e.pointerId !== sw.id) return;
  const s = sw; sw = null; if (!s.on) return;
  suppressClick = performance.now() + 350;
  const W = s.row.clientWidth, fast = Math.abs(s.v) > 0.6 && Math.sign(s.v) === (s.kind === 'delete' ? -1 : 1) && Math.abs(s.dx) > 40;
  const go = (s.armed || fast) && e.type !== 'pointercancel';
  dbg('end ' + (go ? 'go' : 'back') + ' dx=' + Math.round(s.dx));
  s.face.style.transition = '';
  if (go) {
    if (s.kind === 'confirm') { const r = s.row.getBoundingClientRect(); M.burst(r.left + r.width - 40, r.top + r.height / 2, '#2b9a4e', 8); }
    const to = s.kind === 'delete' ? -W - 20 : W + 20;
    M.done(M.anim(s.face, [{ transform: 'translateX(' + s.dx + 'px)' }, { transform: 'translateX(' + to + 'px) rotate(' + (s.kind === 'confirm' ? 4 : 0) + 'deg)' }], { duration: 170, easing: M.OUT, fill: 'forwards' })).then(() => {
      s.face.style.transform = 'translateX(' + to + 'px)';
      const h = s.row.offsetHeight, stacked = s.kind === 'confirm';
      M.done(stacked ? Promise.resolve() : M.anim(s.row, [{ height: h + 'px', opacity: 1 }, { height: '0px', opacity: 0, marginTop: '0px' }], { duration: 190, easing: M.OUT, fill: 'forwards' })).then(() => {
        M.hush.add(+s.row.dataset.id);
        if (s.kind === 'delete') deleteTx(+s.row.dataset.id); else confirmTx(+s.row.dataset.id, null);
      });
    });
  } else {
    M.anim(s.face, [{ transform: 'translateX(' + s.dx + 'px)' }, { transform: 'none' }], M.SPR.bouncy);
    s.face.style.transform = '';
    const u = $('.under', s.row); u.style.opacity = 0; s.row.classList.remove('go');
  }
}
main.addEventListener('pointerup', swipeEnd);
main.addEventListener('pointercancel', swipeEnd);

/* ---------- 换月份：按钮、键盘、在顶栏左右滑 ---------- */
function goMonth(m, kind) {
  if (!m) return; kind = kind || (m > S.month ? 'next' : 'prev');
  S.month = m; S.flowN = 40; M.haptic(6);
  load({ kind, meta: false });
}
function goWeek(w, kind) {
  if (!w) return; kind = kind || (w > S.week ? 'next' : 'prev');
  S.week = w; S.flowN = 40; M.haptic(6);
  load({ kind, meta: false });
}
// ‹ › 、键盘、顶栏左右滑：周视图按周翻，月视图按月翻
function goStep(dir) { if (S.period === 'week') goWeek(C.addDays(S.week, 7 * dir), dir > 0 ? 'next' : 'prev'); else goMonth(C.addMonths(S.month, dir), dir > 0 ? 'next' : 'prev'); }
// 周 ↔ 月：从月切到周时，本月就到本周，往月就到那个月的第一周；从周切回月，回到这周所在的月
function setPeriod(p) {
  if (p === S.period || !S.v) return;
  const t = todayYmd();
  if (p === 'week') { const f = S.month + '-01'; S.week = S.month === t.slice(0, 7) ? weekOf(t) : weekOf(C.addDays(f, (10 - C.weekday(f)) % 7)); } // 往月：第一个周四所在的周（周跟着周四归月，和预算的算法一样）
  else S.month = S.v.month;
  S.period = p; lsSet('ledger_period', p); S.flowN = 40; S.inl = null; M.haptic(8);
  $$('.perseg button', main).forEach((b) => { const on = b.dataset.p === p; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  load({ morph: true, meta: false });
}
$('#prevM').onclick = () => goStep(-1);
$('#nextM').onclick = () => goStep(1);
$('#monBtn').onclick = () => { const t = todayYmd(); if (S.period === 'week') { if (S.week !== weekOf(t)) goWeek(weekOf(t)); } else if (S.month !== t.slice(0, 7)) goMonth(t.slice(0, 7)); };
(function () {
  const top = $('#top'); let s = null;
  top.addEventListener('pointerdown', (e) => { if (e.target.closest('button.ib, .menub')) return; s = { x: e.clientX, y: e.clientY }; });
  top.addEventListener('pointerup', (e) => { if (!s) return; const dx = e.clientX - s.x, dy = e.clientY - s.y; s = null; if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { suppressClick = performance.now() + 300; goStep(dx < 0 ? 1 : -1); } });
})();
addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input,textarea,select')) return;
  if (sheet) { if (e.key === 'Escape') closeSheet('cancel'); return; }
  if (e.key === 'ArrowLeft') goStep(-1);
  else if (e.key === 'ArrowRight') goStep(1);
  else if (e.key === 'w' || e.key === 'W') setPeriod('week');
  else if (e.key === 'm' || e.key === 'M') setPeriod('month');
  else if (e.key === 'n' || e.key === 'N') openQuick();
});

/* ---------- 提示条 ---------- */
let toastT = 0;
function toast(msg, btn, fn) {
  const t = $('#toast');
  t.innerHTML = '<span>' + esc(msg) + '</span>' + (btn ? '<button type="button">' + esc(btn) + '</button>' : '');
  t.classList.add('on');
  if (btn) t.querySelector('button').onclick = () => { t.classList.remove('on'); fn(); };
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), btn ? 5000 : 2200);
}

/* ---------- 新到一笔：上面掉下一条提示，液面晃一下 ---------- */
function announce(list) {
  const bots = list.filter((t) => t.source === 'bot' || t.source === 'recurring');
  if (!bots.length) return;
  const t = bots[0];
  const d = document.createElement('div'); d.className = 'drop'; d.setAttribute('role', 'status');
  d.innerHTML = icon(t) + '<span>' + (t.source === 'bot' ? 'Claude 记了' : '自动记了') + ' ' + esc(t.note || t.categoryName) + ' <b>' + esc((t.type === 'income' ? '+' : '') + t.display) + '</b>' + (bots.length > 1 ? ' 等 ' + bots.length + ' 笔' : '') + '</span>';
  document.body.appendChild(d);
  M.haptic(14);
  M.anim(d, [{ transform: 'translate(-50%,-140%) scale(.9)', opacity: 0 }, { transform: 'translate(-50%,0)', opacity: 1 }], M.SPR.bouncy);
  setTimeout(() => M.done(M.anim(d, [{ transform: 'translate(-50%,0)', opacity: 1 }, { transform: 'translate(-50%,-140%)', opacity: 0 }], { duration: 320, easing: M.IN, fill: 'forwards' })).then(() => d.remove()), 2600);
  if (!M.on()) setTimeout(() => d.remove(), 2600);
}

/* ---------- 底部抽屉 ---------- */
const modal = $('#modal');
let sheet = null;
function openSheet(page) {
  if (sheet) { pushPage(page); return; }
  modal.innerHTML = '<div class="scrim"></div><div class="sheet" role="dialog" aria-modal="true"><div class="grab" aria-hidden="true"><i></i></div><div class="pg"></div></div>';
  const el = $('.sheet', modal);
  sheet = { el, stack: [page] };
  drawPage(page);
  modal.classList.add('on'); document.body.classList.add('sheet-open');
  el.style.transform = 'none';
  M.anim(el, [{ transform: 'translateY(105%)' }, { transform: 'none' }], M.SPR.soft);
  M.haptic(6);
  $('.scrim', modal).onclick = () => closeSheet('scrim');
  dragToClose(el);
}
// 抽屉高度跟着内容变（参考 Family 的高度不同的托盘）：每换一页或一步，高度用弹簧过渡
function trayResize(h0) {
  if (!sheet || !M.on() || !h0) return;
  const el = sheet.el, h1 = el.getBoundingClientRect().height;
  if (Math.abs(h1 - h0) < 2) return;
  el.style.overflow = 'hidden';
  M.done(M.anim(el, [{ height: h0 + 'px' }, { height: h1 + 'px' }], M.SPR.soft)).then(() => { el.style.overflow = ''; });
}
function drawPage(page, dir) {
  const pg = $('.pg', sheet.el);
  const h0 = dir ? sheet.el.getBoundingClientRect().height : 0;
  const back = sheet.stack.length > 1;
  pg.style.display = 'contents';
  pg.innerHTML = '<div class="sh-h">' + (back ? '<button class="back" type="button" data-sh="back" aria-label="返回">‹</button>' : '') + '<h3>' + esc(page.title) + '</h3>' + (page.headR || '') + '</div><div class="sh-b">' + page.html() + '</div>' + (page.foot ? '<div class="sh-f">' + page.foot() + '</div>' : '');
  const b = $('[data-sh=back]', pg); if (b) b.onclick = () => popPage();
  if (page.mount) page.mount(pg);
  if (dir && M.on()) {
    const body = $('.sh-b', pg), head = $('.sh-h', pg);
    [head, body].forEach((x) => M.anim(x, [{ opacity: 0, transform: 'translateX(' + (dir > 0 ? 40 : -40) + 'px)' }, { opacity: 1, transform: 'none' }], M.SPR.snappy));
    trayResize(h0);
  }
}
function pushPage(page) { sheet.stack.push(page); drawPage(page, 1); }
function popPage() { if (sheet && sheet.stack.length <= 1) { closeSheet('done'); return; } const p = sheet.stack.pop(); if (p && p.onLeave) p.onLeave(); drawPage(sheet.stack[sheet.stack.length - 1], -1); }
function closeSheet(how) {
  if (!sheet) return;
  const top = sheet.stack[sheet.stack.length - 1];
  if ((how === 'swipe' || how === 'scrim') && top.onSwipe) { const r = top.onSwipe(); if (r === false) { springBack(); return; } }
  const el = sheet.el; const cur = getComputedStyle(el).transform;
  sheet.stack.forEach((p) => p.onLeave && p.onLeave());
  sheet = null;
  modal.classList.remove('on'); document.body.classList.remove('sheet-open');
  M.done(M.anim(el, [{ transform: cur === 'none' ? 'none' : cur }, { transform: 'translateY(105%)' }], { duration: 280, easing: M.IN, fill: 'forwards' })).then(() => { if (!sheet) modal.innerHTML = ''; });
  if (!M.on()) modal.innerHTML = '';
}
function springBack() { if (!sheet) return; const el = sheet.el; const cur = getComputedStyle(el).transform; el.style.transform = 'none'; M.anim(el, [{ transform: cur }, { transform: 'none' }], M.SPR.bouncy); }
function dragToClose(el) {
  let d = null;
  el.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.grab, .sh-h') || e.target.closest('button,input,select')) return;
    d = { id: e.pointerId, y: e.clientY, t: performance.now(), dy: 0, v: 0, ly: e.clientY, lt: performance.now() };
    try { el.setPointerCapture(e.pointerId); } catch (x) {}
  });
  el.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    const now = performance.now(); d.v = (e.clientY - d.ly) / Math.max(1, now - d.lt); d.ly = e.clientY; d.lt = now;
    let dy = e.clientY - d.y; if (dy < 0) dy = dy * 0.2; d.dy = dy;
    el.style.transform = 'translateY(' + dy + 'px)';
  });
  const up = (e) => {
    if (!d || e.pointerId !== d.id) return;
    const s = d; d = null;
    if (s.dy > 110 || (s.v > 0.5 && s.dy > 30)) closeSheet('swipe');
    else if (Math.abs(s.dy) > 2) springBack();
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}
const openPage = (p) => openSheet(typeof p === 'function' ? p() : p);

/* ---------- 记一笔 ---------- */
const EGI = ['utensils', 'car', 'coffee', 'coins', 'card', 'coffee', 'house', 'book'];
const EG = ['午饭 35', '昨天打车 28 支付宝', '咖啡 5.5 刀', '收到客户尾款 3000 刀', '还信用卡 2000', '星巴克 38；地铁 4', '房租 3200 银行卡', '12月3号 买书 89 #学习'];
// 记一笔分两步（参考 Family 一次只做一件事）：先说一句话，再确认金额、分类和账户。一句话里有好几笔时直接记下。
function openQuick(prefill) {
  let pt = 0, step = 1, items = [], text = typeof prefill === 'string' ? prefill : '';
  const one = { categoryId: null, accountId: null, amount: '', note: '' };
  const step1 = () => '<form class="qin" id="qf" autocomplete="off"><input id="qi" enterkeyhint="next" placeholder="比如：午饭 35 微信" value="' + esc(text) + '"></form><div class="qp" id="qp"></div>'
    + '<div class="eg">' + EG.map((x, i) => '<button type="button" data-eg="' + esc(x) + '">' + I.svg(EGI[i] || 'sparkles') + esc(x) + '</button>').join('') + '</div>'
    + '<p class="tip">平时直接对 Claude 说就行，这里是顺手记。一次可以写好几笔，用换行或分号隔开。金额、币种、日期、账户、分类都会自己认。</p>';
  const step2 = () => {
    const t = items[0], meta = S.meta, sym = (C.CUR[t.currency] || {}).sym || t.currency;
    const cats = t.type === 'transfer' ? '' : '<div class="fld"><label>分类</label><div class="chips" id="q2c">' + meta.categories.filter((c) => c.kind === t.type && !c.archived).map((c) => catChip(c, c.id === one.categoryId, 'data-cat="' + c.id + '"')).join('') + '</div></div>';
    return '<div class="q2"><div class="q2t">' + T[t.type] + ' · ' + esc(C.dayLabel(t.date, S.v.today).split(' · ')[0]) + (t.time ? ' ' + esc(t.time) : '') + '</div>' + mfieldHTML('q2a', one.amount, sym)
      + '<input class="inp q2n" id="q2n" value="' + esc(one.note) + '" placeholder="备注" aria-label="备注"></div>' + cats
      + '<div class="fld"><label>' + (t.type === 'transfer' ? '从哪个账户' : '账户') + '</label><div class="chips" id="q2acc">' + meta.accounts.filter((a) => !a.archived).map((a) => accChip(a, a.id === one.accountId, 'data-acc="' + a.id + '"')).join('') + '</div></div>'
      + (t.unsure && t.unsure.length ? '<p class="tip">' + esc(t.unsure.map((u) => WHY[u]).join('，')) + '，记下后会先放进待确认。</p>' : '');
  };
  openSheet({
    title: '记一笔',
    html: step1,
    foot: () => '<button class="btn txt" type="button" data-q="cancel">取消</button><button class="btn pri" type="button" data-q="ok"><span>下一步</span></button>',
    mount(pg) {
      const okB = $('[data-q=ok]', pg), okL = $('span', okB), cancelB = $('[data-q=cancel]', pg);
      const label = () => step === 2 ? '记下' : items.length > 1 ? '记下 ' + items.length + ' 笔' : '下一步';
      const prev = async () => {
        const inp = $('#qi', pg); if (!inp) return;
        text = inp.value; const tx = text.trim(); const box = $('#qp', pg);
        if (!tx) { box.innerHTML = ''; items = []; morph(okL, label()); return; }
        try {
          items = await api.parse(tx);
          const b = M.snapshot(box);
          box.innerHTML = items.length ? items.map((t, i) => '<div class="pv" data-k="p' + i + '">' + icon(t) + '<div class="mid"><div class="nt">' + esc(t.note || t.categoryName) + '</div><div class="sub" style="font-size:12px;color:var(--mute);font-weight:600">' + esc([T[t.type], t.type === 'transfer' ? t.accountName + ' → ' + t.toAccountName : t.categoryName + ' · ' + t.accountName, C.dayLabel(t.date, S.v.today).split(' · ')[0], t.time].filter(Boolean).join(' · ')) + '</div>' + (t.unsure && t.unsure.length ? '<div class="warn">' + esc(t.unsure.map((u) => WHY[u]).join('，')) + '，会先放进待确认</div>' : '') + '</div>' + amtHTML(t) + '</div>').join('') : '<div class="empty">还没认出金额</div>';
          M.flip(b, box);
          morph(okL, label());
        } catch (e) {}
      };
      const wire1 = () => {
        const inp = $('#qi', pg);
        inp.addEventListener('input', () => { clearTimeout(pt); pt = setTimeout(prev, 120); });
        $$('[data-eg]', pg).forEach((b) => b.onclick = () => { inp.value = b.dataset.eg; prev(); inp.focus(); M.haptic(4); });
        $('#qf', pg).onsubmit = (e) => { e.preventDefault(); next(); };
        if (text) prev();
      };
      const wire2 = () => {
        mfieldMount(pg, 'q2a', (c) => { one.amount = c; });
        $('#q2n', pg).oninput = (e) => { one.note = e.target.value; };
        $$('#q2c [data-cat]', pg).forEach((b) => b.onclick = () => { one.categoryId = +b.dataset.cat; M.haptic(5); $$('#q2c [data-cat]', pg).forEach((x) => x.classList.toggle('on', x === b)); });
        $$('#q2acc [data-acc]', pg).forEach((b) => b.onclick = () => { one.accountId = +b.dataset.acc; M.haptic(5); $$('#q2acc [data-acc]', pg).forEach((x) => x.classList.toggle('on', x === b)); });
      };
      const go = (n) => {
        const h0 = sheet.el.getBoundingClientRect().height, body = $('.sh-b', pg);
        step = n; body.innerHTML = n === 2 ? step2() : step1();
        if (n === 2) wire2(); else wire1();
        morph(okL, label()); morph(cancelB, n === 2 ? '返回' : '取消');
        if (M.on()) M.anim(body, [{ opacity: 0, transform: 'translateX(' + (n === 2 ? 36 : -36) + 'px)' }, { opacity: 1, transform: 'none' }], M.SPR.snappy);
        trayResize(h0); M.haptic(6);
        if (n === 1) setTimeout(() => { const i = $('#qi', pg); if (i) i.focus(); }, 60);
      };
      const shake = (el) => { M.anim(el, [{ transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(-4px)' }, { transform: 'none' }], 320); M.haptic(20); };
      const next = async () => {
        if (step === 2) return submit();
        const inp = $('#qi', pg); text = inp.value;
        if (!text.trim()) return shake(inp);
        if (!items.length) { try { items = await api.parse(text.trim()); } catch (e) { items = []; } }
        if (!items.length) { toast('没认出金额，写上数字再试'); return shake(inp); }
        if (items.length > 1) return submit();
        const t = items[0];
        Object.assign(one, { categoryId: t.categoryId, accountId: t.accountId, amount: String(C.fromMinor(t.amount, t.currency)), note: t.note || '' });
        go(2);
      };
      const submit = async () => {
        const from = okB.getBoundingClientRect();
        try {
          const r = await api.quick(text.trim(), 'web');
          if (!r.items.length) { toast('没认出金额，写上数字再试'); return; }
          if (step === 2 && r.items.length === 1) {
            const t0 = items[0], tx = r.items[0].tx, patch = {};
            const amt = parseFloat(one.amount);
            if (amt > 0 && String(amt) !== String(C.fromMinor(t0.amount, t0.currency))) patch.amountValue = amt;
            if (one.categoryId && one.categoryId !== t0.categoryId) patch.categoryId = one.categoryId;
            if (one.accountId && one.accountId !== t0.accountId) patch.accountId = one.accountId;
            if (one.note !== (t0.note || '')) patch.note = one.note;
            if (Object.keys(patch).length) { if (patch.categoryId) patch.confirm = true; await api.update(tx.id, patch); }
          }
          closeSheet('done');
          const liq = $('#liq');
          if (liq) { liq.scrollIntoView({ behavior: M.on() ? 'smooth' : 'auto', block: 'nearest' }); M.fly(from, liq.getBoundingClientRect(), esc(r.items.map((i) => i.tx.display).join(' + ')), '', 80); }
          setTimeout(async () => { await load({ meta: false }); M.haptic(12); toast('记了 ' + r.items.length + ' 笔' + (r.items.some((i) => i.tx.needsReview) ? '，有拿不准的放进了待确认' : ''), '撤销', async () => { for (let i = 0; i < r.items.length; i++) await api.undo(); load({ meta: false }); }); }, M.on() ? 420 : 0);
        } catch (e) { toast(e.message); }
      };
      okB.onclick = next;
      cancelB.onclick = () => { if (step === 2) go(1); else closeSheet('cancel'); };
      wire1();
      setTimeout(() => { const i = $('#qi', pg); if (!i) return; i.focus(); if (prefill) { const at = /^从/.test(prefill) ? i.value.length : 0; try { i.setSelectionRange(at, at); } catch (e) {} } }, 60);
    },
  });
}
$('#fab').onclick = () => openQuick();

/* ---------- 收据式编辑 ---------- */
async function openEdit(id) {
  let t;
  try { t = S.v.flow.find((x) => x.id === id) || S.v.review.find((x) => x.id === id) || await api.get(id); } catch (e) {}
  if (!t) return toast('找不到这笔');
  const meta = S.meta;
  const f = { type: t.type, amount: C.fromMinor(t.amount, t.currency), currency: t.currency, accountId: t.accountId, toAccountId: t.toAccountId, categoryId: t.categoryId, date: t.date, time: t.time || '', note: t.note, tags: (t.tags || []).join(' ') };
  let dirty = false;
  const save = async (closeAfter) => {
    const amt = parseFloat(String(f.amount).replace(/,/g, ''));
    if (!(amt > 0)) { toast('金额要大于 0'); return false; }
    const patch = { type: f.type, amountValue: amt, currency: f.currency, accountId: f.accountId, toAccountId: f.type === 'transfer' ? f.toAccountId : null, categoryId: f.type === 'transfer' ? null : f.categoryId, date: f.date, time: f.time || null, note: f.note, tags: f.tags, confirm: true };
    try { await api.update(id, patch); if (closeAfter) closeSheet('done'); await load({ meta: false }); toast(t.needsReview ? '确认好了' : '改好了'); M.haptic(10); return true; }
    catch (e) { toast(e.message); return false; }
  };
  const catChips = () => meta.categories.filter((c) => c.kind === f.type && !c.archived).map((c) => catChip(c, c.id === f.categoryId, 'data-cat="' + c.id + '"')).join('');
  const accChips = (key) => meta.accounts.filter((a) => !a.archived).map((a) => accChip(a, a.id === f[key], 'data-acc="' + a.id + '" data-key="' + key + '"')).join('');
  const today = S.v.today;
  const dayChips = () => [[today, '今天'], [C.addDays(today, -1), '昨天'], [C.addDays(today, -2), '前天']].map(([d, l]) => '<button type="button" class="' + (f.date === d ? 'on' : '') + '" data-date="' + d + '">' + l + '</button>').join('');
  const body = () => '<div class="receipt"><div class="seg" id="eseg">' + ['expense', 'income', 'transfer'].map((k) => '<button type="button" class="' + (f.type === k ? 'on' : '') + '" data-type="' + k + '">' + T[k] + '</button>').join('') + '</div>'
    + '<div class="amtin"><select id="ecur" aria-label="币种">' + meta.currencies.map((c) => '<option value="' + c.code + '"' + (c.code === f.currency ? ' selected' : '') + '>' + esc(c.sym + ' ' + c.code) + '</option>').join('') + '</select>' + mfieldHTML('eamt', f.amount, '') + '</div>'
    + (t.rawText ? '<div class="raw">' + (t.source === 'bot' ? '你对 Claude 说的' : '原话') + '：<b>「' + esc(t.rawText) + '」</b></div>' : '<div class="raw">' + (t.source === 'recurring' ? '周期账单自动记的' : t.source === 'import' ? '从表格导入的' : '在网页上记的') + '</div>') + '</div>'
    + '<div id="ecats" class="fld"' + (f.type === 'transfer' ? ' hidden' : '') + '><label>分类</label><div class="chips">' + catChips() + '</div></div>'
    + '<div class="fld"><label>' + (f.type === 'transfer' ? '从哪个账户' : '账户') + '</label><div class="chips" id="eacc">' + accChips('accountId') + '</div></div>'
    + (f.type === 'transfer' ? '<div class="fld"><label>转到哪个账户</label><div class="chips" id="eto">' + accChips('toAccountId') + '</div></div>' : '')
    + '<div class="fld"><label>日期和时间</label><div class="chips" id="edays">' + dayChips() + '</div><div class="two" style="margin-top:8px"><input class="inp" type="date" id="edate" value="' + esc(f.date) + '"><input class="inp" type="time" id="etime" value="' + esc(f.time) + '"></div></div>'
    + '<div class="fld"><label>备注</label><input class="inp" id="enote" value="' + esc(f.note) + '"></div>'
    + '<div class="fld"><label>标签（空格隔开）</label><input class="inp" id="etags" value="' + esc(f.tags) + '" placeholder="比如 AI获客"></div>'
    + '<button type="button" class="btn dan" id="edel" style="width:100%;margin-top:18px">删除这笔</button>';
  const page = {
    title: t.needsReview ? '确认这笔' : '这一笔',
    html: body,
    foot: () => '<button class="btn txt" type="button" id="ecancel">取消</button><button class="btn pri" type="button" id="esave">' + (t.needsReview ? '确认' : '保存') + '</button>',
    onSwipe: () => { if (dirty || t.needsReview) { save(false); } },
    mount(pg) {
      const redraw = () => { const b = $('.sh-b', pg); const st = b.scrollTop; b.innerHTML = body(); b.scrollTop = st; wire(); };
      const wire = () => {
        $$('#eseg button', pg).forEach((b) => b.onclick = () => { if (f.type === b.dataset.type) return; f.type = b.dataset.type; dirty = true; M.haptic(6); if (f.type !== 'transfer') { const c = meta.categories.find((x) => x.id === f.categoryId); if (!c || c.kind !== f.type) f.categoryId = (meta.categories.find((x) => x.kind === f.type && /其他/.test(x.name)) || {}).id; } else if (!f.toAccountId) f.toAccountId = (meta.accounts.find((a) => a.id !== f.accountId) || {}).id; redraw(); });
        $$('[data-cat]', pg).forEach((b) => b.onclick = () => { f.categoryId = +b.dataset.cat; dirty = true; M.haptic(6); $$('[data-cat]', pg).forEach((x) => x.classList.toggle('on', x === b)); M.anim(b, [{ transform: 'scale(.9)' }, { transform: 'none' }], M.SPR.pop); });
        $$('[data-acc]', pg).forEach((b) => b.onclick = () => { f[b.dataset.key] = +b.dataset.acc; dirty = true; M.haptic(6); const acc = meta.accounts.find((a) => a.id === +b.dataset.acc); if (b.dataset.key === 'accountId' && acc && acc.currency !== f.currency && !t.rawText) { f.currency = acc.currency; } redraw(); });
        $$('[data-date]', pg).forEach((b) => b.onclick = () => { f.date = b.dataset.date; dirty = true; M.haptic(6); $('#edate', pg).value = f.date; $$('[data-date]', pg).forEach((x) => x.classList.toggle('on', x === b)); });
        $('#ecur', pg).onchange = (e) => { f.currency = e.target.value; dirty = true; };
        mfieldMount(pg, 'eamt', (c) => { f.amount = c; dirty = true; });
        $('#edate', pg).onchange = (e) => { f.date = e.target.value; dirty = true; $$('[data-date]', pg).forEach((x) => x.classList.toggle('on', x.dataset.date === f.date)); };
        $('#etime', pg).onchange = (e) => { f.time = e.target.value; dirty = true; };
        $('#enote', pg).oninput = (e) => { f.note = e.target.value; dirty = true; };
        $('#etags', pg).oninput = (e) => { f.tags = e.target.value; dirty = true; };
        $('#edel', pg).onclick = () => { closeSheet('done'); setTimeout(() => deleteTx(id), M.on() ? 250 : 0); };
      };
      wire();
      $('#ecancel', pg).onclick = () => closeSheet('cancel');
      $('#esave', pg).onclick = () => save(true);
    },
  };
  openSheet(page);
}

/* ---------- 列表抽屉：分类、某天、账户、搜索 ---------- */
function listHTML(items, today) { return items.length ? groupRows(items, today) : '<div class="empty">没有记录</div>'; }
function openList(o) {
  let items = [];
  const page = {
    title: o.title,
    html: () => '<div id="lsum" class="tip" style="margin-top:0"></div><div id="lbox"><div class="empty">读取中…</div></div>',
    async mount(pg) {
      const r = await api.tx(o.filter); items = r.items;
      const exp = items.filter((t) => t.type === 'expense').reduce((s, t) => s + t.mainAmount, 0), inc = items.filter((t) => t.type === 'income').reduce((s, t) => s + t.mainAmount, 0);
      $('#lsum', pg).textContent = r.total + ' 笔' + (exp ? ' · 支出 ' + money0(exp) : '') + (inc ? ' · 收入 ' + money0(inc) : '') + (r.total > items.length ? ' · 只显示最近 ' + items.length + ' 笔' : '');
      $('#lbox', pg).innerHTML = listHTML(items, S.v.today);
      $('#lbox', pg).onclick = (e) => { const f = e.target.closest('[data-act=edit]'); if (f) { closeSheet('done'); setTimeout(() => openEdit(+f.dataset.id), M.on() ? 300 : 0); } };
      if (M.on()) $$('.row', pg).slice(0, 12).forEach((el, i) => M.anim(el, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], Object.assign({}, M.SPR.soft, { delay: i * 25 })));
    },
  };
  openSheet(page);
}

/* ---------- 菜单和各页 ---------- */
const TOP4 = [['search', '搜索', 'search', '#a9dcff'], ['accounts', '账户', 'wallet', '#b4edc0'], ['budget', '预算', 'pie', '#f3dc8a'], ['review', '待确认', 'inbox', '#ffc1d9']];
const MORE = [['recurring', '周期账单', 'repeat', '#d5c9ff'], ['categories', '分类', 'tags', '#ffc9a8'], ['io', '导入导出', 'updown', '#9fe6d6'], ['settings', '设置', 'settings', '#e8d5b5'], ['help', '怎么用', 'help', '#c9cdd6']];
const pages = {
  menu: () => ({
    title: '菜单',
    html: () => '<div class="tiles4">' + TOP4.map(([k, n, ic, c]) => '<button class="tile" type="button" data-pg="' + k + '"><span class="ic" style="--c:' + c + '">' + I.svg(ic) + '</span>' + n + (k === 'review' && S.v.review.length ? '<em>' + S.v.review.length + '</em>' : '') + '</button>').join('') + '</div>'
      + '<div class="grp">' + MORE.map(([k, n, ic, c]) => '<button class="gr" type="button" data-pg="' + k + '"><span class="ic" style="--c:' + c + '">' + I.svg(ic) + '</span><span class="nm">' + n + '</span>' + I.svg('chev', 'ch') + '</button>').join('') + '</div>'
      + (PREVIEW ? '<button class="demo" type="button" id="demoBot">' + BOT.replace('viewBox', 'width="18" height="18" viewBox') + '演示：模拟 Claude 记一笔</button>' : '')
      + verHTML(),
    mount(pg) {
      $$('[data-pg]', pg).forEach((b) => b.onclick = () => { M.haptic(5); if (b.dataset.pg === 'accounts') { closeSheet('done'); setTimeout(() => wallet.open(), M.on() ? 180 : 0); return; } if (b.dataset.pg === 'review') { pushPage(listPage('待确认', { needsReview: true })); return; } pushPage(pages[b.dataset.pg]()); });
      const d = $('#demoBot', pg); if (d) d.onclick = () => { closeSheet('done'); setTimeout(simulateBot, M.on() ? 450 : 0); };
    },
  }),
  search: () => {
    let t = 0;
    return {
      title: '搜索',
      html: () => '<div class="srch"><input class="inp" id="sq" placeholder="备注、分类、账户、标签都能搜" enterkeyhint="search"></div><div id="sqk"></div><div id="sres"></div>',
      mount(pg) {
        const inp = $('#sq', pg), box = $('#sres', pg), qk = $('#sqk', pg);
        const recent = () => { try { return JSON.parse(lsGet('ledger_recent', '[]')).slice(0, 8); } catch (e) { return []; } };
        const remember = () => { const q = inp.value.trim(); if (!q) return; lsSet('ledger_recent', JSON.stringify([q].concat(recent().filter((x) => x !== q)).slice(0, 8))); };
        const quick = () => {
          const r = recent();
          qk.innerHTML = (r.length ? '<div class="fld" style="margin-top:4px"><label>最近搜过<button type="button" class="lnk" data-clr style="margin-left:8px;min-height:0">清空</button></label><div class="chips">' + r.map((q) => '<button type="button" class="ac" data-rq="' + esc(q) + '">' + I.svg('clock') + esc(q) + '</button>').join('') + '</div></div>' : '')
            + '<div class="fld"><label>快捷筛选</label><div class="chips"><button type="button" class="ac" data-sf="period">' + I.svg('calendar') + esc(pName(S.v)) + '的全部</button><button type="button" class="ac" data-sf="cat">' + I.svg('tags') + '按分类</button><button type="button" class="ac" data-sf="acc">' + I.svg('wallet') + '按账户</button></div></div><div id="ssub"></div>';
        };
        qk.onclick = (e) => {
          const rq = e.target.closest('[data-rq]'); if (rq) { inp.value = rq.dataset.rq; run(); return; }
          if (e.target.closest('[data-clr]')) { lsSet('ledger_recent', '[]'); quick(); return; }
          const sf = e.target.closest('[data-sf]'); const sub = $('#ssub', pg);
          if (sf) {
            M.haptic(5);
            if (sf.dataset.sf === 'period') return pushPage(listPage(pName(S.v) + '的全部', rangeF()));
            if (sf.dataset.sf === 'cat') sub.innerHTML = '<div class="fld"><label>选一个分类</label><div class="chips">' + S.meta.categories.filter((c) => !c.archived && !c.parentId).map((c) => catChip(c, false, 'data-fc="' + c.id + '"')).join('') + '</div></div>';
            else sub.innerHTML = '<div class="fld"><label>选一个账户</label><div class="chips">' + S.meta.accounts.filter((a) => !a.archived).map((a) => accChip(a, false, 'data-fa="' + a.id + '"')).join('') + '</div></div>';
            return;
          }
          const fc = e.target.closest('[data-fc]'); if (fc) { const c = catOf(+fc.dataset.fc); return pushPage(listPage(c.name, { categoryId: c.id })); }
          const fa = e.target.closest('[data-fa]'); if (fa) { const a = accOf(+fa.dataset.fa); return pushPage(listPage(a.name, { accountId: a.id })); }
        };
        quick();
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { remember(); inp.blur(); } });
        const run = async () => { const q = inp.value.trim(); qk.hidden = !!q; if (!q) { box.innerHTML = ''; quick(); return; } const r = await api.tx({ q }); const sum = r.items.filter((x) => x.type === 'expense').reduce((s, x) => s + x.mainAmount, 0); box.innerHTML = '<div class="tip" style="margin-top:0">' + r.total + ' 笔' + (sum ? ' · 支出合计 ' + esc(money0(sum)) : '') + '</div>' + listHTML(r.items.slice(0, 120), S.v.today); };
        inp.oninput = () => { clearTimeout(t); t = setTimeout(run, 160); };
        box.onclick = (e) => { const f = e.target.closest('[data-act=edit]'); if (f) { remember(); closeSheet('done'); setTimeout(() => openEdit(+f.dataset.id), M.on() ? 300 : 0); } };
        setTimeout(() => inp.focus(), 80);
      },
    };
  },
  accounts: () => ({
    title: '账户',
    html: () => '<div class="grp">' + S.v.accounts.list.map((a) => '<button type="button" class="gr acc" data-ea="' + a.id + '">' + avatar(a) + '<span class="nm">' + esc(a.name) + '<small>' + esc(C.ACCOUNT_KINDS[a.kind]) + ' · ' + esc(a.currency) + '</small></span><b>' + mH(a.display) + '</b>' + I.svg('chev', 'ch') + '</button>').join('') + '</div>'
      + '<button class="btn pri" type="button" id="addAcc" style="width:100%;margin-top:16px">新建账户</button><p class="tip">余额 = 期初余额 + 这个账户的所有收支和转账。点一个账户可以换头像、改别名和期初余额。</p>',
    mount(pg) { $$('[data-ea]', pg).forEach((b) => b.onclick = () => { M.haptic(5); pushPage(accountForm(S.meta.accounts.find((a) => a.id === +b.dataset.ea))); }); $('#addAcc', pg).onclick = () => pushPage(accountForm(null)); },
  }),
  budget: () => {
    const b = S.v.budget, cur = S.v.currency;
    const bud = (S.meta.budgets || []);
    const val = (cid) => { const x = bud.find((y) => y.month === 'default' && (y.categoryId || null) === cid); return x ? C.fromMinor(x.amount, cur) : ''; };
    return {
      title: '预算',
      html: () => '<div class="fld" style="margin-top:0"><label>每月总预算（' + esc(cur) + '）</label><input class="inp" id="btot" inputmode="decimal" value="' + val(null) + '" placeholder="比如 8000，空着就是不设"></div>'
        + '<div class="fld"><label>分类预算（可选）</label>' + S.meta.categories.filter((c) => c.kind === 'expense' && !c.parentId && !c.archived).map((c) => '<div class="list-r"><span class="chip-ic" style="--c:' + esc(c.color) + '">' + catIc(c) + '</span><span class="nm">' + esc(c.name) + '</span><input class="inp" style="width:120px;height:42px" inputmode="decimal" data-bc="' + c.id + '" value="' + val(c.id) + '" placeholder="不设"></div>').join('') + '</div>'
        + '<p class="tip">这里设的是每个月都用的预算。' + (b.total ? '本月现在：' + esc(b.text) + '。' : '') + '</p>',
      foot: () => '<button class="btn pri" type="button" id="bsave">保存预算</button>',
      mount(pg) {
        $('#bsave', pg).onclick = async () => {
          const toM = (s) => { const n = parseFloat(String(s).replace(/,/g, '')); return n > 0 ? C.toMinor(n, cur) : 0; };
          try {
            await api.budget({ month: 'default', categoryId: null, amount: toM($('#btot', pg).value) });
            for (const i of $$('[data-bc]', pg)) await api.budget({ month: 'default', categoryId: +i.dataset.bc, amount: toM(i.value) });
            closeSheet('done'); await load(); toast('预算存好了'); M.haptic(12);
          } catch (e) { toast(e.message); }
        };
      },
    };
  },
  recurring: () => ({
    title: '周期账单',
    html: () => (S.meta.recurring.length ? S.meta.recurring.map((r) => '<div class="list-r"><span class="nm">' + esc(r.note) + '<small>' + esc(ruleText(r.rule)) + ' · 下次 ' + esc(r.nextDate) + (r.autoConfirm ? ' · 自动入账' : ' · 等你确认') + '</small></span><b>' + esc(r.display) + '</b><button class="s" data-er="' + r.id + '">改</button></div>').join('') : '<div class="empty">还没有周期账单。房租、会员这类固定开销放这里，到日子会自动记一笔。</div>')
      + '<button class="btn pri" type="button" id="addRec" style="width:100%;margin-top:16px">新建周期账单</button>',
    mount(pg) { $$('[data-er]', pg).forEach((b) => b.onclick = () => pushPage(recurringForm(S.meta.recurring.find((r) => r.id === +b.dataset.er)))); $('#addRec', pg).onclick = () => pushPage(recurringForm(null)); },
  }),
  categories: () => ({
    title: '分类',
    html: () => ['expense', 'income'].map((k) => '<div class="fld"><label>' + T[k] + '</label><div class="chips">' + S.meta.categories.filter((c) => c.kind === k && !c.archived).map((c) => catChip(c, false, 'data-ec="' + c.id + '"')).join('') + '</div></div>').join('')
      + '<button class="btn pri" type="button" id="addCat" style="width:100%;margin-top:16px">新建分类</button><p class="tip">点一个分类可以改名字和关键词。关键词决定一句话里出现什么词时归到这类。</p>',
    mount(pg) { $$('[data-ec]', pg).forEach((b) => b.onclick = () => pushPage(categoryForm(S.meta.categories.find((c) => c.id === +b.dataset.ec)))); $('#addCat', pg).onclick = () => pushPage(categoryForm(null)); },
  }),
  io: () => ({
    title: '导入导出',
    html: () => '<button class="btn pri" type="button" id="exp" style="width:100%">导出全部流水（CSV）</button>'
      + '<div class="fld"><label>导入表格</label><input class="inp" type="file" id="impf" accept=".csv,text/csv" style="padding-top:10px"></div><div id="impr"></div>'
      + '<p class="tip">能认这个系统自己导出的表，也尽量认支付宝、微信和常见银行导出的 CSV。先给你看会导入多少笔，确认后才入账；重复的会跳过。</p>',
    mount(pg) {
      $('#exp', pg).onclick = async () => {
        const name = 'ledger-' + S.v.today + '.csv';
        try {
          const csv = await api.csv();
          if (PREVIEW) {
            // 预览页面在 Claude 的查看器里，普通下载链接不管用：先走查看器的「保存文件」，不行就复制到剪贴板
            const dl = window.claude && window.claude.use ? await Promise.race([window.claude.use('downloads'), new Promise((r) => setTimeout(() => r(null), 3000))]).catch(() => null) : null;
            if (dl) { try { await dl.save({ filename: name, data: csv }); toast('已导出'); M.confetti(); return; } catch (e) {} }
            try { await navigator.clipboard.writeText(csv); toast('这里不能直接下载，已把 CSV 复制到剪贴板'); } catch (e) { toast('这里不能直接下载，部署后的服务器版可以'); }
            return;
          }
          const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        } catch (e) { toast(e.message); }
      };
      $('#impf', pg).onchange = async (e) => {
        const file = e.target.files[0]; if (!file) return; const text = await file.text(); const box = $('#impr', pg);
        try {
          const r = await api.importCSV(text, false);
          box.innerHTML = '<div class="tip">能导入 <b>' + r.count + '</b> 笔，跳过 ' + r.skipped + ' 行（重复或认不出）。</div>' + (r.sample || []).map(rowHTML).join('') + (r.count ? '<button class="btn y" type="button" id="impgo" style="width:100%;margin-top:10px">导入这 ' + r.count + ' 笔</button>' : '');
          const go = $('#impgo', pg); if (go) go.onclick = async () => { const c = await api.importCSV(text, true); closeSheet('done'); await load(); toast('导入了 ' + c.count + ' 笔'); M.confetti(); };
        } catch (err) { box.innerHTML = '<div class="tip">' + esc(err.message) + '</div>'; }
      };
    },
  }),
  settings: () => settingsPage(),
  help: () => ({
    title: '怎么用',
    html: () => '<p class="tip" style="margin-top:0"><b>记账：</b>直接对 Claude 说，比如「午饭 35」「昨天打车 28 支付宝」「收到客户尾款 3000 刀」「星巴克 38；地铁 4」。它会记好，回你一句。说「撤销」能撤掉刚才那笔。</p>'
      + '<p class="tip"><b>查账：</b>问 Claude「这个月吃饭花了多少」「这周超预算了吗」「上个月副业收入多少」。</p>'
      + '<p class="tip"><b>这个页面：</b>最上面一句话告诉你每天还能花多少、比上月同期多花还是少花；液体卡片是本月还剩的预算，手机倾斜它会跟着晃；曲线可以切周、月、年，按住左右划看每一天；待确认叠成一叠，右滑最上面那张确认，也可以一次全部确认；点分类或日历的某一天，明细就在原地展开；流水左滑删除，删了能撤销；点任何一笔可以改；右上角菜单里是账户、预算、周期账单这些。</p>'
      + '<p class="tip"><b>账户头像：</b>菜单 → 账户，点一个账户，可以选颜色、emoji，或者从相册传一张图。</p><p class="tip"><b>按周看：</b>顶部那句话右边的「周 / 月」切换，周视图里收支、分类、流水都只算这一周，‹ › 按周翻；预算还是按月设，液体卡片显示这个月还能花多少。</p><p class="tip"><b>电脑上：</b>← → 翻页，W / M 切到按周 / 按月，按 N 记一笔。</p>',
  }),
};
function listPage(title, filter) {
  return {
    title,
    html: () => '<div id="lbox2"><div class="empty">读取中…</div></div>',
    async mount(pg) { const r = await api.tx(filter); const box = $('#lbox2', pg); box.innerHTML = listHTML(r.items, S.v.today); box.onclick = (e) => { const f = e.target.closest('[data-act=edit]'); if (f) { closeSheet('done'); setTimeout(() => openEdit(+f.dataset.id), M.on() ? 300 : 0); } }; },
  };
}
function ruleText(r) { return r.freq === 'weekly' ? '每' + C.WD[r.weekday] : r.freq === 'yearly' ? '每年' + r.month + '月' + r.day + '日' : '每月' + r.day + '号'; }
function verHTML() {
  return '<div class="ver">版本 <b>' + esc(C.VERSION) + '</b> · ' + (PREVIEW ? '预览版（数据只存在这个浏览器里）' : '服务器版') + '<br>动效' + (M.reduced() ? '关' : '开') + ' · 触感' + (M.haptics ? '开' : '关') + ' · 汇率 ' + esc((S.meta && S.meta.fxDate) || '预设') + '</div>';
}
// 把选的图片在手机上先裁成正方形、压到 128×128，再传上去
// 卡面背景图：按卡片比例（约 1.58:1）居中裁成 640×404
async function cardImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('这张图打不开')); i.src = url; });
    const TW = 640, TH = 404, r = TW / TH, iw = img.naturalWidth, ih = img.naturalHeight;
    const sw = iw / ih > r ? ih * r : iw, sh = iw / ih > r ? ih : iw / r;
    const cv = document.createElement('canvas'); cv.width = TW; cv.height = TH;
    const cx = cv.getContext('2d'); cx.imageSmoothingQuality = 'high';
    cx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, TW, TH);
    for (const q of [0.82, 0.68, 0.55, 0.4]) {
      let d = cv.toDataURL('image/webp', q); if (!/^data:image\/webp/.test(d)) d = cv.toDataURL('image/jpeg', q);
      if (d.length < 230000) return d;
    }
    throw new Error('这张图太复杂了，换一张试试');
  } finally { URL.revokeObjectURL(url); }
}
async function squareImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('这张图打不开')); i.src = url; });
    const s = Math.min(img.naturalWidth, img.naturalHeight), cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const cx = cv.getContext('2d'); cx.imageSmoothingQuality = 'high';
    cx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 128, 128);
    let d = cv.toDataURL('image/webp', 0.85); if (!/^data:image\/webp/.test(d)) d = cv.toDataURL('image/jpeg', 0.85);
    return d;
  } finally { URL.revokeObjectURL(url); }
}
function accountForm(a) {
  const f = Object.assign({ name: '', kind: 'debit', currency: S.meta.settings.defaultCur, color: I.AV_COLORS[S.meta.accounts.length % I.AV_COLORS.length], aliases: [], openingBalance: 0, emoji: '', avatar: '', cardPattern: '', cardText: '', cardInk: '', cardImage: '', cardMode: '', cardNoText: false }, a || {});
  f.color = I.pastel(f.color);
  const PATS = [['', '跟类型'], ['none', '无'], ['arc', '圆弧'], ['stripe', '斜纹'], ['dots', '圆点'], ['wave', '波纹'], ['check', '棋格'], ['grid', '网格']];
  const cfImg = () => '<label class="upl">' + I.svg('image') + '<span>' + (f.cardImage ? '换一张背景图' : '卡面背景图（可选），自动裁成卡片比例') + '</span><input type="file" id="cfimg" accept="image/*" hidden></label>'
    + (f.cardImage ? '<button type="button" class="btn txt" id="cfimgx" style="width:100%;margin-top:4px">不用背景图了</button>' : '');
  let mode = f.avatar ? 'img' : f.emoji ? 'emoji' : 'char';
  const avBody = () => mode === 'emoji' ? '<div class="emo">' + I.EMOJI.map((e) => '<button type="button" data-em="' + e + '" class="' + (e === f.emoji ? 'on' : '') + '">' + e + '</button>').join('') + '</div><input class="inp" id="aemo" maxlength="8" placeholder="或者自己输入一个 emoji" value="' + esc(I.EMOJI.includes(f.emoji) ? '' : f.emoji) + '" style="margin-top:8px">'
    : mode === 'img' ? '<label class="upl">' + I.svg('image') + '<span>' + (f.avatar ? '换一张图' : '从相册选一张，自动裁成方形') + '</span><input type="file" id="aimg" accept="image/*" hidden></label>' + (f.avatar ? '<button type="button" class="btn txt" id="aimgx" style="width:100%;margin-top:4px">不用图片了</button>' : '')
    : '<p class="tip" style="margin:4px 2px 0">用名字的第一个字。</p>';
  return {
    title: a ? '改账户' : '新账户',
    html: () => '<div class="avpick"><div id="avPrev">' + avatar(Object.assign({}, f, { name: f.name || '新' }), 'lg') + '</div>'
      + '<div class="sw12" id="acol">' + I.AV_COLORS.map((c) => '<button type="button" data-c="' + c + '" class="' + (c === f.color ? 'on' : '') + '" style="--c:' + c + '" aria-label="颜色 ' + c + '"></button>').join('') + '</div>'
      + '<div class="seg" id="avMode">' + [['char', '首字'], ['emoji', 'Emoji'], ['img', '图片']].map(([k, n]) => '<button type="button" data-m="' + k + '" class="' + (mode === k ? 'on' : '') + '">' + n + '</button>').join('') + '</div><div id="avBody">' + avBody() + '</div></div>'
      + '<div class="fld"><label>名字</label><input class="inp" id="an" value="' + esc(f.name) + '"></div>'
      + '<div class="fld"><label>类型</label><div class="chips" id="ak">' + Object.entries(C.ACCOUNT_KINDS).map(([k, n]) => '<button type="button" data-k="' + k + '" class="' + (f.kind === k ? 'on' : '') + '">' + n + '</button>').join('') + '</div></div>'
      + '<div class="two"><div class="fld"><label>币种</label><select class="inp" id="ac">' + S.meta.currencies.map((c) => '<option value="' + c.code + '"' + (c.code === f.currency ? ' selected' : '') + '>' + c.code + ' ' + esc(c.name) + '</option>').join('') + '</select></div>'
      + '<div class="fld"><label>期初余额</label><input class="inp" id="ao" inputmode="decimal" value="' + C.fromMinor(f.openingBalance, f.currency) + '"></div></div>'
      + '<div class="fld"><label>别名（空格隔开，对 Claude 说话时会认，比如「招行」）</label><input class="inp" id="aa" value="' + esc((f.aliases || []).join(' ')) + '"></div>'
      + '<div class="fld"><label>卡面</label><div class="cfprev" id="cfPrev"></div>'
      + '<div class="seg" id="cfm" style="margin-bottom:10px">' + [['', '完整'], ['photo', '纯图片'], ['photo-bal', '纯图片+余额']].map(([k, n]) => '<button type="button" data-m="' + k + '" class="' + (f.cardMode === k ? 'on' : '') + '">' + n + '</button>').join('') + '</div>'
      + '<div class="chips" id="cfp">' + PATS.map(([k, n]) => '<button type="button" data-p="' + k + '" class="' + (f.cardPattern === k ? 'on' : '') + '">' + n + '</button>').join('') + '</div>'
      + '<input class="inp" id="cft" maxlength="6" placeholder="卡上的大字，最多 3 个字；空着就用头像" value="' + esc(f.cardText) + '" style="margin-top:10px">'
      + '<label class="cfnt" style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:14px;font-weight:600"><input type="checkbox" id="cfnt"' + (f.cardNoText ? ' checked' : '') + '>右下角不显示大字</label>'
      + '<div class="seg" id="cfi" style="margin-top:10px">' + [['', '字色自动'], ['dark', '深色字'], ['light', '浅色字']].map(([k, n]) => '<button type="button" data-i="' + k + '" class="' + (f.cardInk === k ? 'on' : '') + '">' + n + '</button>').join('') + '</div>'
      + '<div id="cfImg" style="margin-top:10px">' + cfImg() + '</div></div>'
      + (a ? '<button class="btn dan" type="button" id="aarch" style="width:100%;margin-top:16px">' + (f.archived ? '取消归档' : '归档这个账户') + '</button>' : ''),
    foot: () => '<button class="btn pri" type="button" id="asave">保存</button>',
    mount(pg) {
      $$('#ak button', pg).forEach((b) => b.onclick = () => { f.kind = b.dataset.k; $$('#ak button', pg).forEach((x) => x.classList.toggle('on', x === b)); prev(); });
      const prevCard = () => {
        const g = Object.assign({}, f, { name: $('#an', pg).value || '新账户', emoji: mode === 'emoji' ? f.emoji : '', avatar: mode === 'img' ? f.avatar : '', cardText: [...$('#cft', pg).value.trim()].slice(0, 3).join(''),
          aliases: $('#aa', pg).value.split(/[,，\s]+/).filter(Boolean), balance: a && a.balance != null ? a.balance : C.toMinor(parseFloat($('#ao', pg).value) || 0, $('#ac', pg).value), currency: $('#ac', pg).value });
        $('#cfPrev', pg).innerHTML = '<div class="' + wallet.cardClass(g) + '" style="' + wallet.cardStyle(g) + '">' + wallet.cardHTML(g) + '</div>';
      };
      const prev = () => { $('#avPrev', pg).innerHTML = avatar(Object.assign({}, f, { name: $('#an', pg).value || '新', emoji: mode === 'emoji' ? f.emoji : '', avatar: mode === 'img' ? f.avatar : '' }), 'lg'); prevCard(); };
      $$('#cfp button', pg).forEach((b) => b.onclick = () => { f.cardPattern = b.dataset.p; $$('#cfp button', pg).forEach((x) => x.classList.toggle('on', x === b)); prevCard(); M.haptic(4); });
      $('#cfnt', pg).onchange = (e) => { f.cardNoText = e.target.checked; $('#cft', pg).disabled = f.cardNoText; prevCard(); M.haptic(4); };
      $('#cft', pg).disabled = !!f.cardNoText;
      $$('#cfm button', pg).forEach((b) => b.onclick = () => { f.cardMode = b.dataset.m; $$('#cfm button', pg).forEach((x) => x.classList.toggle('on', x === b)); prevCard(); M.haptic(4); });
      $$('#cfi button', pg).forEach((b) => b.onclick = () => { f.cardInk = b.dataset.i; $$('#cfi button', pg).forEach((x) => x.classList.toggle('on', x === b)); prevCard(); M.haptic(4); });
      ['#cft', '#aa', '#ao'].forEach((s) => $(s, pg).addEventListener('input', prevCard)); $('#ac', pg).addEventListener('change', prevCard);
      const wireCf = () => {
        const ci = $('#cfimg', pg); if (ci) ci.onchange = async () => { const file = ci.files[0]; if (!file) return; try { f.cardImage = await cardImage(file); $('#cfImg', pg).innerHTML = cfImg(); wireCf(); prevCard(); M.haptic(8); } catch (e) { toast(e.message); } };
        const cx = $('#cfimgx', pg); if (cx) cx.onclick = () => { f.cardImage = ''; $('#cfImg', pg).innerHTML = cfImg(); wireCf(); prevCard(); };
      };
      wireCf();
      const wireAv = () => {
        $$('[data-em]', pg).forEach((b) => b.onclick = () => { f.emoji = b.dataset.em; $('#aemo', pg).value = ''; $$('[data-em]', pg).forEach((x) => x.classList.toggle('on', x === b)); prev(); M.haptic(5); });
        const ae = $('#aemo', pg); if (ae) ae.oninput = () => { const v = ae.value.trim(); if (v) { f.emoji = v; $$('[data-em]', pg).forEach((x) => x.classList.remove('on')); } prev(); };
        const ai = $('#aimg', pg); if (ai) ai.onchange = async () => { const file = ai.files[0]; if (!file) return; try { f.avatar = await squareImage(file); $('#avBody', pg).innerHTML = avBody(); wireAv(); prev(); M.haptic(8); } catch (e) { toast(e.message); } };
        const ax = $('#aimgx', pg); if (ax) ax.onclick = () => { f.avatar = ''; $('#avBody', pg).innerHTML = avBody(); wireAv(); prev(); };
      };
      $$('#acol button', pg).forEach((b) => b.onclick = () => { f.color = b.dataset.c; $$('#acol button', pg).forEach((x) => x.classList.toggle('on', x === b)); prev(); M.haptic(4); });
      $$('#avMode button', pg).forEach((b) => b.onclick = () => { mode = b.dataset.m; $$('#avMode button', pg).forEach((x) => x.classList.toggle('on', x === b)); if (mode === 'emoji' && !f.emoji) f.emoji = I.EMOJI[0]; $('#avBody', pg).innerHTML = avBody(); wireAv(); prev(); M.haptic(5); });
      $('#an', pg).addEventListener('input', prev);
      wireAv(); prevCard();
      const save = async (extra) => { try { await api.account(Object.assign({ id: a ? a.id : undefined, name: $('#an', pg).value, kind: f.kind, currency: $('#ac', pg).value, openingValue: parseFloat($('#ao', pg).value) || 0, aliases: $('#aa', pg).value, color: f.color, emoji: mode === 'emoji' ? f.emoji : '', avatar: mode === 'img' ? f.avatar : '', cardPattern: f.cardPattern, cardText: $('#cft', pg).value, cardInk: f.cardInk, cardImage: f.cardImage || '', cardMode: f.cardMode, cardNoText: !!f.cardNoText }, extra || {})); await load(); popPage(); toast('存好了'); } catch (e) { toast(e.message); } };
      $('#asave', pg).onclick = () => save();
      const ar = $('#aarch', pg); if (ar) ar.onclick = () => save({ archived: !f.archived });
    },
  };
}
function categoryForm(c) {
  const f = Object.assign({ name: '', kind: 'expense', color: C.COLORS[S.meta.categories.length % C.COLORS.length], keywords: [], icon: '' }, c || {});
  if (!f.icon) f.icon = I.guess(f.name, f.kind);
  return {
    title: c ? '改分类' : '新分类',
    html: () => '<div class="fld" style="margin-top:0"><label>名字</label><input class="inp" id="cn" value="' + esc(f.name) + '"></div>'
      + (c ? '' : '<div class="fld"><label>收支</label><div class="seg" id="ck"><button type="button" data-k="expense" class="' + (f.kind === 'expense' ? 'on' : '') + '">支出</button><button type="button" data-k="income" class="' + (f.kind === 'income' ? 'on' : '') + '">收入</button></div></div>')
      + '<div class="fld"><label>关键词（空格隔开）</label><input class="inp" id="ckw" value="' + esc((f.keywords || []).join(' ')) + '"></div>'
      + '<div class="fld"><label>图标</label><div class="icp" id="cico" style="--c:' + esc(f.color) + '">' + I.CAT_ICONS.map((n) => '<button type="button" data-i="' + n + '" class="' + (n === f.icon ? 'on' : '') + '">' + I.svg(n) + '</button>').join('') + '</div></div>'
      + '<div class="fld"><label>颜色</label><div class="sw12" id="ccol">' + C.COLORS.map((x) => '<button type="button" class="' + (x === f.color ? 'on' : '') + '" data-c="' + x + '" style="--c:' + x + '" aria-label="颜色 ' + x + '"></button>').join('') + '</div></div>'
      + (c ? '<button class="btn dan" type="button" id="carch" style="width:100%;margin-top:16px">归档这个分类</button>' : ''),
    foot: () => '<button class="btn pri" type="button" id="csave">保存</button>',
    mount(pg) {
      $$('#ck button', pg).forEach((b) => b.onclick = () => { f.kind = b.dataset.k; $$('#ck button', pg).forEach((x) => x.classList.toggle('on', x === b)); });
      $$('#ccol button', pg).forEach((b) => b.onclick = () => { f.color = b.dataset.c; $('#cico', pg).style.setProperty('--c', f.color); $$('#ccol button', pg).forEach((x) => x.classList.toggle('on', x === b)); });
      $$('#cico button', pg).forEach((b) => b.onclick = () => { f.icon = b.dataset.i; M.haptic(4); $$('#cico button', pg).forEach((x) => x.classList.toggle('on', x === b)); });
      const save = async (extra) => { try { await api.category(Object.assign({ id: c ? c.id : undefined, name: $('#cn', pg).value, kind: f.kind, keywords: $('#ckw', pg).value, color: f.color, icon: f.icon }, extra || {})); await load(); popPage(); toast('存好了'); } catch (e) { toast(e.message); } };
      $('#csave', pg).onclick = () => save();
      const ar = $('#carch', pg); if (ar) ar.onclick = () => save({ archived: true });
    },
  };
}
function recurringForm(r) {
  const f = Object.assign({ type: 'expense', amount: 0, currency: S.meta.settings.defaultCur, note: '', rule: { freq: 'monthly', day: 1, weekday: 0, month: 1 }, autoConfirm: false, active: true, categoryId: null, accountId: null }, r || {});
  return {
    title: r ? '改周期账单' : '新周期账单',
    html: () => '<div class="fld" style="margin-top:0"><label>名称</label><input class="inp" id="rn" value="' + esc(f.note) + '" placeholder="比如 房租"></div>'
      + '<div class="two"><div class="fld"><label>金额</label><input class="inp" id="ra" inputmode="decimal" value="' + (f.amount ? C.fromMinor(f.amount, f.currency) : '') + '"></div><div class="fld"><label>币种</label><select class="inp" id="rc">' + S.meta.currencies.map((c) => '<option value="' + c.code + '"' + (c.code === f.currency ? ' selected' : '') + '>' + c.code + '</option>').join('') + '</select></div></div>'
      + '<div class="fld"><label>多久一次</label><div class="seg" id="rf">' + [['monthly', '每月'], ['weekly', '每周'], ['yearly', '每年']].map(([k, n]) => '<button type="button" data-k="' + k + '" class="' + (f.rule.freq === k ? 'on' : '') + '">' + n + '</button>').join('') + '</div></div>'
      + '<div class="two"><div class="fld"><label>几号 / 周几（0=周一）</label><input class="inp" id="rd" inputmode="numeric" value="' + (f.rule.freq === 'weekly' ? f.rule.weekday : f.rule.day) + '"></div><div class="fld"><label>几月（每年时用）</label><input class="inp" id="rm" inputmode="numeric" value="' + f.rule.month + '"></div></div>'
      + '<div class="fld"><label>分类</label><div class="chips" id="rcat">' + S.meta.categories.filter((c) => c.kind === 'expense' && !c.archived).map((c) => catChip(c, c.id === f.categoryId, 'data-c="' + c.id + '"')).join('') + '</div></div>'
      + '<div class="fld"><label>账户</label><div class="chips" id="racc">' + S.meta.accounts.filter((a) => !a.archived).map((a) => accChip(a, a.id === f.accountId, 'data-a="' + a.id + '"')).join('') + '</div></div>'
      + '<div class="list-r"><span class="nm">到日子直接入账<small>关掉的话，会先放进待确认</small></span><button type="button" class="sw' + (f.autoConfirm ? ' on' : '') + '" id="rauto" aria-label="直接入账"></button></div>'
      + (r ? '<button class="btn dan" type="button" id="rdel" style="width:100%;margin-top:16px">删除这个周期账单</button>' : ''),
    foot: () => '<button class="btn pri" type="button" id="rsave">保存</button>',
    mount(pg) {
      $$('#rf button', pg).forEach((b) => b.onclick = () => { f.rule.freq = b.dataset.k; $$('#rf button', pg).forEach((x) => x.classList.toggle('on', x === b)); });
      $$('#rcat button', pg).forEach((b) => b.onclick = () => { f.categoryId = +b.dataset.c; $$('#rcat button', pg).forEach((x) => x.classList.toggle('on', x === b)); });
      $$('#racc button', pg).forEach((b) => b.onclick = () => { f.accountId = +b.dataset.a; $$('#racc button', pg).forEach((x) => x.classList.toggle('on', x === b)); });
      $('#rauto', pg).onclick = (e) => { f.autoConfirm = !f.autoConfirm; e.currentTarget.classList.toggle('on', f.autoConfirm); M.haptic(6); };
      $('#rsave', pg).onclick = async () => {
        const d = +$('#rd', pg).value || 1;
        const rule = { freq: f.rule.freq, day: f.rule.freq === 'weekly' ? 1 : d, weekday: f.rule.freq === 'weekly' ? d : 0, month: +$('#rm', pg).value || 1 };
        try { await api.recurring({ id: r ? r.id : undefined, type: 'expense', amountValue: parseFloat($('#ra', pg).value), currency: $('#rc', pg).value, note: $('#rn', pg).value || '周期账单', rule, nextDate: r && JSON.stringify(r.rule) === JSON.stringify(rule) ? r.nextDate : null, categoryId: f.categoryId, accountId: f.accountId, autoConfirm: f.autoConfirm }); await load(); popPage(); toast('存好了'); } catch (e) { toast(e.message); }
      };
      const del = $('#rdel', pg); if (del) del.onclick = async () => { await api.delRecurring(r.id); await load(); popPage(); toast('删了'); };
    },
  };
}
function settingsPage() {
  const sw = (id, on, label, sub) => '<div class="list-r"><span class="nm">' + label + (sub ? '<small>' + sub + '</small>' : '') + '</span><button type="button" class="sw' + (on ? ' on' : '') + '" id="' + id + '" aria-label="' + label + '"></button></div>';
  const seg = (id, val, opts) => '<div class="seg" id="' + id + '">' + opts.map(([k, n]) => '<button type="button" data-k="' + k + '" class="' + (val === k ? 'on' : '') + '">' + n + '</button>').join('') + '</div>';
  return {
    title: '设置',
    html: () => '<div class="gh" style="margin-top:0">偏好</div>'
      + '<div class="fld" style="margin-top:0"><label>动效</label>' + seg('smo', M.pref, [['auto', '跟随系统'], ['full', '全开'], ['reduced', '减弱']]) + '</div>'
      + '<div class="fld"><label>主题</label>' + seg('sth', lsGet('ledger_theme', 'auto'), [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']]) + '</div>'
      + sw('shap', M.haptics, '触感', 'iPhone 和安卓上点按时轻震')
      + sw('stilt', tiltPref(), '倾斜液面', '手机倾斜时，液体卡片跟着斜' + (tiltNeedsPerm() ? '（iPhone 第一次要给权限）' : ''))
      + sw('sdbg', !$('#dbg').hidden, '触摸排查', '屏幕左下角显示触摸事件，出问题时截图给我')
      + '<div class="gh">汇率</div><div class="fld" style="margin-top:0"><label>主币种（统计和预算按它折算）</label><select class="inp" id="smc">' + S.meta.currencies.map((c) => '<option value="' + c.code + '"' + (c.code === S.meta.settings.mainCur ? ' selected' : '') + '>' + c.code + ' ' + esc(c.name) + '</option>').join('') + '</select></div>'
      + '<div class="fld"><label>汇率（1 单位 = 多少' + esc(S.meta.settings.mainCur) + '）· ' + esc(S.meta.fxDate ? S.meta.fxDate + ' 更新' : '预设值') + '</label><div class="two">' + Object.keys(S.meta.fx).filter((k) => k !== 'CNY').slice(0, 10).map((k) => '<div class="list-r" style="border:0;min-height:44px"><span class="nm">' + k + '</span><input class="inp" style="width:96px;height:40px" inputmode="decimal" data-fx="' + k + '" value="' + S.meta.fx[k] + '"></div>').join('') + '</div>'
      + sw('sfx', S.meta.settings.fxAuto, '每天自动更新汇率', PREVIEW ? '预览版不联网，只用上面的数' : '服务器每天联网取一次') + '</div>'
      + (PREVIEW ? '<button class="btn dan" type="button" id="sreset" style="width:100%;margin-top:16px">重置演示数据</button>' : agentHTML() + accountHTML())
      + verHTML(),
    foot: () => '<button class="btn pri" type="button" id="ssave">保存</button>',
    mount(pg) {
      const segw = (id, fn) => $$('#' + id + ' button', pg).forEach((b) => b.onclick = () => { $$('#' + id + ' button', pg).forEach((x) => x.classList.toggle('on', x === b)); fn(b.dataset.k); M.haptic(5); });
      segw('smo', (k) => { M.setPref(k); });
      segw('sth', (k) => { lsSet('ledger_theme', k); applyTheme(); });
      $('#shap', pg).onclick = (e) => { M.setHaptics(!M.haptics); e.currentTarget.classList.toggle('on', M.haptics); M.haptic(10); };
      $('#stilt', pg).onclick = async (e) => { const el = e.currentTarget; const on = !tiltPref(); if (on && tiltNeedsPerm() && !(await askTilt())) return; lsSet('ledger_tilt', on ? 'on' : 'off'); el.classList.toggle('on', on); applyTilt(); const tb = $('#liq .tilt'); if (tb && !needTiltAsk()) tb.remove(); };
      $('#sdbg', pg).onclick = (e) => { const d = $('#dbg'); d.hidden = !d.hidden; d.textContent = '触摸排查开着 · ' + C.VERSION + ' · ' + navigator.userAgent.replace(/^.*?\(/, '(').slice(0, 60); e.currentTarget.classList.toggle('on', !d.hidden); };
      $('#sfx', pg).onclick = (e) => { e.currentTarget.classList.toggle('on'); };
      $('#ssave', pg).onclick = async () => {
        const fx = {}; $$('[data-fx]', pg).forEach((i) => { const n = parseFloat(i.value); if (n > 0) fx[i.dataset.fx] = n; });
        try { await api.settings({ mainCur: $('#smc', pg).value, fx, fxAuto: $('#sfx', pg).classList.contains('on') }); closeSheet('done'); await load(); toast('设置存好了'); } catch (e) { toast(e.message); }
      };
      if (!PREVIEW) { agentMount(pg); accountMount(pg); }
      const rs = $('#sreset', pg); if (rs) rs.onclick = () => { localStorage.removeItem(PKEY); previewLedger(); S.known = null; S.drawn = {}; closeSheet('done'); load(); toast('演示数据重置了'); };
    },
  };
}
/* ---------- 设置 → Agent / 账户 ---------- */
const mcpUrl = () => new URL('mcp', location.href).href;
function ago(t) {
  const d = Math.max(0, Date.now() - t) / 1000;
  if (d < 90) return '刚刚'; if (d < 3600) return Math.round(d / 60) + ' 分钟前'; if (d < 86400) return Math.round(d / 3600) + ' 小时前';
  if (d < 86400 * 30) return Math.round(d / 86400) + ' 天前'; return new Date(t).toLocaleDateString('zh-CN');
}
const codeRow = (txt, pri) => '<div class="code-r"><code>' + esc(txt) + '</code><button type="button" class="s' + (pri ? ' pri' : '') + '" data-copy="' + esc(txt) + '">复制</button></div>';
function agentHTML() {
  return '<div class="gh">给 Agent 用</div><details class="fold"><summary>MCP 地址和访问令牌' + I.svg('chev', 'ch') + '</summary>'
    + '<div class="list-r stk"><span class="nm">MCP 地址<small>支持 MCP 的 agent 填这个地址，再带上下面的令牌（Authorization: Bearer 令牌）</small></span>' + codeRow(mcpUrl()) + '</div>'
    + '<div class="list-r"><span class="nm">REST 接口说明<small>不支持 MCP 的 bot 按这份文档直接调 HTTP</small></span><a class="s lnk" href="api/docs" target="_blank" rel="noopener">打开</a></div>'
    + '<div class="list-r stk"><span class="nm">访问令牌<small>每个 agent 用一个，不用了就删掉。令牌只在新建时显示一次</small></span><div id="tokList" class="sub-l"><div class="tip">读取中…</div></div>'
    + '<form class="new-r" id="tokNew"><input class="inp" id="tokName" placeholder="给它起个名字，比如 Claude" maxlength="40" autocomplete="off"><button class="s pri">新建令牌</button></form><div id="tokOut"></div></div></details>';
}
function accountHTML() {
  return '<div class="gh">登录和设备</div><div class="fld" style="margin-top:0">'
    + '<div class="list-r stk"><span class="nm">已登录的设备</span><div id="sesList" class="sub-l"><div class="tip">读取中…</div></div></div>'
    + '<div class="list-r"><span class="nm">退出登录<small>这台设备需要重新输入密码</small></span><button type="button" class="s dan" id="logout">退出</button></div></div>';
}
function agentMount(pg) {
  pg.addEventListener('click', (e) => { const b = e.target.closest('[data-copy]'); if (!b) return; navigator.clipboard.writeText(b.dataset.copy).then(() => { toast('已复制'); M.haptic(8); }, () => toast('复制不了，请手动选中复制')); });
  const paint = async () => {
    const el = $('#tokList', pg); if (!el) return;
    try {
      const { tokens } = await req('GET', '/api/tokens');
      el.innerHTML = tokens.length ? tokens.map((t) => '<div class="sub-r"><span class="nm">' + esc(t.name) + '<small>' + esc(t.prefix) + '… · ' + (t.used ? '上次使用 ' + ago(t.used) : '还没用过') + '</small></span><button type="button" class="s" data-tdel="' + esc(t.id) + '" data-tname="' + esc(t.name) + '">删除</button></div>').join('') : '<div class="tip" style="margin-top:4px">还没有令牌</div>';
    } catch (e) { el.innerHTML = '<div class="tip">读不到：' + esc(e.message) + '</div>'; }
  };
  paint();
  $('#tokNew', pg).onsubmit = async (e) => {
    e.preventDefault(); const name = $('#tokName', pg).value.trim() || 'Agent';
    try {
      const r = await req('POST', '/api/tokens', { name }); $('#tokName', pg).value = ''; $('#tokName', pg).blur();
      const url = mcpUrl() + '/' + r.token;
      $('#tokOut', pg).innerHTML = '<div class="once"><b>「' + esc(r.name) + '」的令牌</b><small>只显示这一次，现在复制给你的 agent。丢了就删掉重建。</small>' + codeRow(r.token, true)
        + '<small>如果你的 bot 只能填一个地址、不能加请求头（比如 Claude 的自定义连接器），就用这个带令牌的地址（它等于密码，别发给别人）：</small>' + codeRow(url) + '</div>';
      M.haptic(12); paint();
    } catch (err) { toast(err.message); }
  };
  $('#tokList', pg).onclick = async (e) => {
    const b = e.target.closest('[data-tdel]'); if (!b) return;
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '确认删除'; b.classList.add('dan'); setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.textContent = '删除'; b.classList.remove('dan'); } }, 3000); return; }
    try { await req('DELETE', '/api/tokens/' + b.dataset.tdel); toast('已删除「' + b.dataset.tname + '」，用它的 agent 立刻失效'); $('#tokOut', pg).innerHTML = ''; paint(); } catch (err) { toast(err.message); }
  };
}
function accountMount(pg) {
  const paint = async () => {
    const el = $('#sesList', pg); if (!el) return;
    try {
      const { sessions } = await req('GET', '/api/sessions');
      sessions.sort((a, b) => b.current - a.current || b.seen - a.seen);
      el.innerHTML = sessions.map((x) => '<div class="sub-r"><span class="nm">' + esc(x.device) + (x.current ? ' <em>这台</em>' : '') + '<small>' + (x.current ? '正在使用' : '上次打开 ' + ago(x.seen)) + '</small></span></div>').join('')
        + (sessions.length > 1 ? '<div class="sub-r"><span class="nm"></span><button type="button" class="s" id="outOthers">退出其他设备</button></div>' : '');
      const o = $('#outOthers', pg); if (o) o.onclick = async () => { try { const r = await req('DELETE', '/api/sessions/others'); toast('已退出 ' + r.removed + ' 台设备'); paint(); } catch (err) { toast(err.message); } };
    } catch (e) { el.innerHTML = '<div class="tip">读不到：' + esc(e.message) + '</div>'; }
  };
  paint();
  $('#logout', pg).onclick = async () => { await req('POST', '/api/logout').catch(() => {}); location.reload(); };
}
$('#menuBtn').onclick = () => { M.haptic(6); openPage(pages.menu); };

/* ---------- 预览版：模拟 Claude 记一笔 ---------- */
const SIM = ['午饭 黄焖鸡 32', '打车回家 46 滴滴', '奶茶 18 微信', '买了个 Type-C 线 39 淘宝', '咖啡 6 刀', '超市 128', '收到客户定金 1500 刀', '电影票 2 张 98', '地铁 4；早餐 12'];
let simI = Math.floor(Math.random() * SIM.length);
async function simulateBot() {
  const text = SIM[simI++ % SIM.length];
  await api.quick(text, 'bot');
  const curM = C.nowIn(Date.now(), C.TZ).ymd.slice(0, 7);
  if (S.month !== curM) { S.month = curM; }
  if (S.week !== weekOf(todayYmd())) S.week = weekOf(todayYmd());
  const fresh = await load({ meta: false });
  if (fresh) announce(fresh);
  const liq = $('#liq'); if (liq) liq.scrollIntoView({ behavior: M.on() ? 'smooth' : 'auto', block: 'nearest' });
}

/* ---------- 服务器版：有新改动就刷新 ---------- */
let polling = 0;
async function poll() {
  if (document.hidden || sheet || sw) return;
  try { const p = await api.ping(); if (p.lastChange !== S.lastChange) { const fresh = await load({ meta: false }); if (fresh && fresh.length) announce(fresh); } } catch (e) {}
}
function startPoll() { clearInterval(polling); polling = setInterval(poll, PREVIEW ? 60000 : 5000); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

/* ---------- 登录（服务器版） ---------- */
function showLogin() {
  closeSheet(); document.body.classList.add('nolog');
  main.innerHTML = '<form class="login" id="lgf"><h1>记账</h1><p>输入密码登录。这台设备会一直记住，可以在「设置 → 账户」里退出。</p><input type="text" name="username" value="ledger" autocomplete="username" hidden><input class="inp" id="pw" type="password" placeholder="密码" autocomplete="current-password" required><button class="btn pri" id="pwgo" style="width:100%;margin-top:10px">登录</button><p class="err" id="lgerr" role="alert"></p></form>';
  const pw = $('#pw'); setTimeout(() => pw.focus(), 50);
  $('#lgf').onsubmit = async (e) => {
    e.preventDefault(); const b = $('#pwgo'); b.disabled = true; $('#lgerr').textContent = '';
    try { await req('POST', '/api/login', { password: pw.value }); location.reload(); }
    catch (err) { $('#lgerr').textContent = err.message; pw.select(); M.haptic(20); }
    finally { b.disabled = false; }
  };
}
try { localStorage.removeItem('ledger_token'); } catch (e) {} // 旧版存在浏览器里的令牌：网页改用密码登录了，清掉

/* ---------- 窗口变化时重画曲线和布局 ---------- */
let rzT = 0, lastWide = innerWidth >= 900;
addEventListener('resize', () => { clearTimeout(rzT); rzT = setTimeout(() => { if (!S.v) return; const w = innerWidth >= 900; if (w !== lastWide) { lastWide = w; render(S.v, { fresh: [], first: false, sameMonth: false }); } else { drawPace(S.v); moveInd(false); } }, 150); });

/* ---------- 记一笔按钮：往下滑缩成圆形，往上滑恢复 ---------- */
let lastY = 0;
main.addEventListener('scroll', () => { const y = main.scrollTop, fab = $('#fab'); if (y > lastY + 6 && y > 80) fab.classList.add('mini'); else if (y < lastY - 6 || y < 40) fab.classList.remove('mini'); lastY = y; }, { passive: true });

/* ---------- 启动 ---------- */
if (PREVIEW) previewLedger();
S.month = todayYmd().slice(0, 7); S.week = weekOf(todayYmd());
load().then(startPoll);
window.__ledger = { S, api, wallet, simulateBot, openEdit, openQuick, pages, openPage, closeSheet, get sheet() { return sheet; } };
})();
