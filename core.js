/* 记账 · 共享核心（浏览器和服务器共用，零依赖）
 * 账本的全部规则都在这里：一句话解析、增删改和撤销、预算、统计、周期账单、汇率折算、CSV。
 * 服务器把它装进 SQLite，预览版把它存在浏览器里，两边算出来的结果一模一样。
 * 约定：
 *   金额一律存整数「最小单位」（分 / 美分；日元没有小数）。
 *   日期存北京时间的墙上日期 YYYY-MM-DD，时间 HH:mm（可为空）。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = 'L1212-20';
const CARD_PATTERNS = ['none', 'arc', 'stripe', 'dots', 'wave', 'check', 'grid'];
  const TZ = 'Asia/Shanghai';
  const pad = (n) => String(n).padStart(2, '0');

  /* ---------- 日期 ---------- */
  function ymdToUTC(ymd) { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); }
  function utcToYmd(ms) { const d = new Date(ms); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function addDays(ymd, n) { return utcToYmd(ymdToUTC(ymd) + n * 86400000); }
  function weekday(ymd) { return (new Date(ymdToUTC(ymd)).getUTCDay() + 6) % 7; } // 0=周一
  function daysInMonth(ym) { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function addMonths(ym, n) {
    let [y, m] = ym.split('-').map(Number); m += n;
    while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; }
    return y + '-' + pad(m);
  }
  function diffDays(a, b) { return Math.round((ymdToUTC(b) - ymdToUTC(a)) / 86400000); }
  const isYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(ymdToUTC(s));
  const isYm = (s) => typeof s === 'string' && /^\d{4}-\d{2}$/.test(s);
  const isHM = (s) => typeof s === 'string' && /^\d{2}:\d{2}$/.test(s);
  const fmtCache = {};
  function partsIn(ms, tz) {
    if (!fmtCache[tz]) fmtCache[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const p = {}; for (const x of fmtCache[tz].formatToParts(new Date(ms))) p[x.type] = x.value;
    return { ymd: p.year + '-' + p.month + '-' + p.day, hm: pad(+p.hour % 24) + ':' + p.minute };
  }
  const nowIn = (ms, tz) => partsIn(ms == null ? Date.now() : ms, tz || TZ);
  const WD = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  function dayLabel(ymd, today) {
    const d = diffDays(ymd, today);
    const md = +ymd.slice(5, 7) + '月' + +ymd.slice(8) + '日';
    if (d === 0) return '今天 · ' + md;
    if (d === 1) return '昨天 · ' + md;
    if (d === 2) return '前天 · ' + md;
    return md + ' · ' + WD[weekday(ymd)];
  }

  /* ---------- 币种和金额 ---------- */
  const CUR = {
    CNY: { sym: '¥', dec: 2, name: '人民币' }, USD: { sym: '$', dec: 2, name: '美元' }, USDT: { sym: '₮', dec: 2, name: 'USDT' },
    EUR: { sym: '€', dec: 2, name: '欧元' }, GBP: { sym: '£', dec: 2, name: '英镑' }, HKD: { sym: 'HK$', dec: 2, name: '港币' },
    JPY: { sym: '¥', dec: 0, name: '日元' }, TWD: { sym: 'NT$', dec: 0, name: '新台币' }, SGD: { sym: 'S$', dec: 2, name: '新加坡元' },
    CAD: { sym: 'C$', dec: 2, name: '加元' }, AUD: { sym: 'A$', dec: 2, name: '澳元' },
  };
  // 预设汇率（1 单位外币 = 多少人民币）。服务器每天联网更新一次；预览版只用这张表。
  const DEFAULT_FX = { CNY: 1, USD: 7.1, USDT: 7.1, EUR: 7.75, GBP: 9.0, HKD: 0.913, JPY: 0.047, TWD: 0.22, SGD: 5.3, CAD: 5.1, AUD: 4.7 };
  const decOf = (cur) => (CUR[cur] ? CUR[cur].dec : 2);
  const scaleOf = (cur) => Math.pow(10, decOf(cur));
  const toMinor = (num, cur) => Math.round(Number(num) * scaleOf(cur));
  const fromMinor = (minor, cur) => minor / scaleOf(cur);
  function fmtMoney(minor, cur, o) {
    o = o || {}; cur = cur || 'CNY';
    const c = CUR[cur] || { sym: cur + ' ', dec: 2 };
    const neg = minor < 0, v = Math.abs(minor) / scaleOf(cur);
    let dec = c.dec;
    if (o.short && Math.abs(v - Math.round(v)) < 1e-9) dec = 0;
    let s;
    if (o.compact && v >= 10000) s = (v / 10000).toFixed(v >= 100000 ? 0 : 1).replace(/\.0$/, '') + '万';
    else s = v.toFixed(dec).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const sign = neg ? '−' : (o.sign && minor > 0 ? '+' : '');
    return sign + (o.noSym ? '' : c.sym) + s;
  }

  /* ---------- 默认数据 ---------- */
  const COLORS = ['#ffc9a8', '#a9dcff', '#ffc1d9', '#f3dc8a', '#d5c9ff', '#b4edc0', '#ffb3a7', '#9fe6d6', '#e8d5b5', '#c9cdd6'];
  const DEFAULT_CATEGORIES = [
    ['餐饮', 'expense', '#ffc9a8', '饭 早饭 早餐 午饭 午餐 晚饭 晚餐 夜宵 宵夜 外卖 咖啡 奶茶 饮料 零食 水果 买菜 吃 火锅 烧烤 面包 甜品 麦当劳 肯德基 星巴克 瑞幸 喜茶 美团 饿了么 食堂 餐 chipotle doordash ubereats boba coffee lunch dinner breakfast'],
    ['交通', 'expense', '#a9dcff', '打车 出租 的士 滴滴 地铁 公交 高铁 火车 动车 机票 飞机 航班 油费 加油 停车 过路费 车费 单车 共享单车 uber lyft 充电 车票'],
    ['购物', 'expense', '#ffc1d9', '买 淘宝 天猫 京东 拼多多 闲鱼 衣服 裤子 鞋 包 日用 超市 便利店 化妆品 护肤 数码 耳机 手机壳 amazon costco target walmart'],
    ['住房', 'expense', '#f3dc8a', '房租 租金 水电 电费 水费 燃气 煤气 物业 宽带 网费 话费 流量 家具 维修 rent'],
    ['订阅和软件', 'expense', '#d5c9ff', '订阅 会员 续费 claude chatgpt openai cursor notion netflix spotify youtube icloud apple 服务器 域名 vps 云 软件 app 年费 月费'],
    ['学习', 'expense', '#b4edc0', '书 课 课程 学费 培训 考试 报名 网课 教材 文具'],
    ['娱乐', 'expense', '#ffb3a7', '电影 游戏 ktv 唱歌 演出 演唱会 门票 旅游 旅行 酒店 民宿 景点 steam 桌游 健身 运动 球'],
    ['医疗', 'expense', '#9fe6d6', '医院 药 看病 挂号 体检 牙 诊所 医保'],
    ['社交', 'expense', '#e8d5b5', '请客 礼物 份子 随礼 发红包 送 聚会 请'],
    ['其他', 'expense', '#c9cdd6', ''],
    ['工资', 'income', '#b4edc0', '工资 薪水 发薪 薪资 奖金 年终 补贴 salary'],
    ['副业', 'income', '#ffd43b', '副业 客户 尾款 定金 项目款 稿费 接单 佣金 广告 赞助 收款 分成 打赏 订阅收入 x收入'],
    ['红包和转入', 'income', '#ffc1d9', '红包 转入 转给我 还我 还钱 生活费 压岁钱'],
    ['其他收入', 'income', '#c9cdd6', '退款 返现 利息 分红 卖了 二手'],
  ];
  const DEFAULT_ACCOUNTS = [
    ['支付宝', 'wallet', 'CNY', '#4dabf7', '阿里 余额宝 花呗'],
    ['微信', 'wallet', 'CNY', '#51cf66', '微信支付 零钱 wx'],
    ['银行卡', 'debit', 'CNY', '#ffd43b', '储蓄卡 借记卡 工资卡 招行 招商 工行 建行 中行 农行 银行'],
    ['信用卡', 'credit', 'CNY', '#ff8787', '信用 白条'],
    ['美元卡', 'debit', 'USD', '#845ef7', 'chase visa 美卡 美国卡 debit boa'],
    ['现金', 'cash', 'CNY', '#adb5bd', '现金 现钞 纸币'],
  ];
  const ACCOUNT_KINDS = { cash: '现金', debit: '借记卡', credit: '信用卡', wallet: '钱包', crypto: '虚拟货币', other: '其他' };

  function seedState() {
    const st = emptyState();
    DEFAULT_CATEGORIES.forEach(([name, kind, color, kw], i) => st.categories.push({ id: i + 1, name, kind, parentId: null, color, keywords: kw ? kw.split(' ') : [], archived: false, sort: i }));
    DEFAULT_ACCOUNTS.forEach(([name, kind, currency, color, al], i) => st.accounts.push({ id: i + 1, name, kind, currency, openingBalance: 0, color, aliases: al.split(' '), archived: false, sort: i }));
    st.seq.categories = st.categories.length; st.seq.accounts = st.accounts.length;
    return st;
  }
  function emptyState() {
    return {
      v: 1, settings: { mainCur: 'CNY', defaultCur: 'CNY', fxAuto: true },
      accounts: [], categories: [], tx: [], budgets: [], recurring: [], changes: [],
      fx: Object.assign({}, DEFAULT_FX), fxDate: null,
      seq: { tx: 0, accounts: 0, categories: 0, budgets: 0, recurring: 0, changes: 0 },
    };
  }

  /* ---------- 一句话解析 ---------- */
  const CUR_WORDS = [
    [/^(?:美元|美金|刀|usd|us\$|\$)$/i, 'USD'], [/^(?:元|块钱|块|rmb|人民币|cny|¥|￥)$/i, 'CNY'], [/^(?:usdt|u)$/i, 'USDT'],
    [/^(?:欧元|eur|€)$/i, 'EUR'], [/^(?:英镑|gbp|£)$/i, 'GBP'], [/^(?:港币|港元|hkd|hk\$)$/i, 'HKD'], [/^(?:日元|円|jpy)$/i, 'JPY'],
    [/^(?:新台币|台币|twd)$/i, 'TWD'], [/^(?:新币|sgd)$/i, 'SGD'], [/^(?:加元|加币|cad)$/i, 'CAD'], [/^(?:澳元|澳币|aud)$/i, 'AUD'],
  ];
  const curFromWord = (w) => { if (!w) return null; for (const [re, c] of CUR_WORDS) if (re.test(w.trim())) return c; return null; };
  const PRE = '(US\\$|HK\\$|[¥￥$€£])';
  const POST = '(美元|美金|刀|usdt|USDT|usd|USD|rmb|RMB|人民币|cny|CNY|元|块钱|块|欧元|eur|EUR|英镑|gbp|GBP|港币|港元|hkd|HKD|日元|円|jpy|JPY|新台币|台币|twd|TWD|新币|sgd|SGD|加元|加币|cad|CAD|澳元|澳币|aud|AUD|U(?![a-zA-Z])|u(?![a-zA-Z]))';
  const AMOUNT_RE = new RegExp('([+\\-＋－])?\\s*' + PRE + '?\\s*((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?)\\s*(k|K|千|w|W|万)?\\s*' + POST + '?', 'g');
  const INCOME_RE = /工资|薪水|发薪|奖金|年终|收到|收入|进账|到账|入账|报销|退款|返现|利息|分红|稿费|尾款|定金|佣金|赚了?|卖了|收款|打赏|红包收|收红包|转给我|还我/;
  const TRANSFER_RE = /转账|转到|转进|转出|转入(?=.*(卡|宝|信|账))|还信用卡|还款|还花呗|提现|充值|存入|取现|取钱/;
  const DATE_RES = [
    { re: /大前天/, f: (t) => addDays(t, -3) }, { re: /前天/, f: (t) => addDays(t, -2) }, { re: /昨天|昨日|昨晚|昨儿/, f: (t) => addDays(t, -1) },
    { re: /今天|今日|今晚/, f: (t) => t }, { re: /明天/, f: (t) => addDays(t, 1) },
    { re: /上(?:个)?(?:周|星期|礼拜)([一二三四五六日天])/, f: (t, m) => addDays(t, -weekday(t) - 7 + wdIdx(m[1])) },
    { re: /(?:周|星期|礼拜)([一二三四五六日天])/, f: (t, m) => { const d = addDays(t, -weekday(t) + wdIdx(m[1])); return d > t ? addDays(d, -7) : d; } },
    { re: /(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]?/, f: (t, m) => mdDate(t, m[1], m[2], m[3]) },
    { re: /(?:(\d{4})[\/-])?(\d{1,2})\/(\d{1,2})(?!\d)/, f: (t, m) => mdDate(t, m[1], m[2], m[3]) },
    { re: /(?<![\d.])(\d{1,2})[号日](?![元块])/, f: (t, m) => { let d = t.slice(0, 8) + pad(+m[1]); if (!isYmd(d) || +m[1] > daysInMonth(t.slice(0, 7))) return null; if (d > t) { const pm = addMonths(t.slice(0, 7), -1); d = pm + '-' + pad(Math.min(+m[1], daysInMonth(pm))); } return d; } },
  ];
  const wdIdx = (c) => '一二三四五六'.indexOf(c) >= 0 ? '一二三四五六'.indexOf(c) : 6;
  function mdDate(today, y, m, d) {
    let ymd = (y || today.slice(0, 4)) + '-' + pad(+m) + '-' + pad(+d);
    if (!isYmd(ymd) || +m > 12 || +d > daysInMonth(ymd.slice(0, 7))) return null;
    if (!y && ymd > addDays(today, 1)) ymd = (+today.slice(0, 4) - 1) + ymd.slice(4);
    return ymd;
  }
  const TIME_RE = /(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上)?\s*(\d{1,2})(?:[:：](\d{2})|点(半|(\d{1,2})分?)?)(?![\d元块刀])/;
  function timeFrom(m) {
    let h = +m[2]; const mi = m[3] ? +m[3] : m[4] === '半' ? 30 : m[5] ? +m[5] : 0;
    const p = m[1];
    if (p && /下午|傍晚|晚上/.test(p) && h < 12) h += 12;
    if (p === '中午' && h < 6) h += 12;
    if (h > 23 || mi > 59) return null;
    return pad(h) + ':' + pad(mi);
  }
  const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');

  // 把一段话切成几笔：换行、分号一定切；逗号顿号只在每段都有金额时切
  function splitEntries(text) {
    const out = [];
    for (const part of String(text || '').split(/[\n；;]+/)) {
      const p = part.trim(); if (!p) continue;
      const bits = p.split(/[，,、]\s*(?!\d{3}(?!\d))/).map((s) => s.trim()).filter(Boolean);
      if (bits.length > 1 && bits.every((b) => /\d/.test(b.replace(TIME_RE, '').replace(/\d{1,2}月\d{1,2}[日号]?/, '')))) out.push(...bits); else out.push(p);
    }
    return out;
  }

  /* ---------- 账本 ---------- */
  class Ledger {
    constructor(state, opts) {
      this.s = state || seedState();
      this.opts = opts || {};
      this.onChange = this.opts.onChange || null; // (table, op, row) => void
      this.now = this.opts.now || (() => Date.now());
      this.rev = 0;
    }
    today() { return nowIn(this.now(), TZ).ymd; }
    nowHM() { return nowIn(this.now(), TZ).hm; }
    emit(table, op, row) { this.rev++; if (this.onChange) this.onChange(table, op, row); }
    nextId(t) { this.s.seq[t] = (this.s.seq[t] || 0) + 1; return this.s.seq[t]; }

    /* 查找 */
    account(id) { return this.s.accounts.find((a) => a.id === +id) || null; }
    category(id) { return this.s.categories.find((c) => c.id === +id) || null; }
    txById(id) { return this.s.tx.find((t) => t.id === +id) || null; }
    findAccount(name) {
      if (name == null || name === '') return null;
      if (typeof name === 'number' || /^\d+$/.test(String(name))) return this.account(+name);
      const n = norm(name);
      return this.s.accounts.find((a) => norm(a.name) === n) || this.s.accounts.find((a) => (a.aliases || []).some((x) => norm(x) === n)) || null;
    }
    findCategory(name, kind) {
      if (name == null || name === '') return null;
      if (typeof name === 'number' || /^\d+$/.test(String(name))) return this.category(+name);
      const n = norm(name);
      const pool = this.s.categories.filter((c) => !kind || c.kind === kind);
      return pool.find((c) => norm(c.name) === n) || pool.find((c) => norm(c.name).includes(n) || n.includes(norm(c.name))) || null;
    }
    fallbackCategory(kind) {
      const pool = this.s.categories.filter((c) => c.kind === kind && !c.archived);
      return pool.find((c) => /其他/.test(c.name)) || pool[pool.length - 1] || null;
    }
    topCategory(c) { let x = c; let guard = 0; while (x && x.parentId && guard++ < 5) x = this.category(x.parentId) || x; return x; }

    /* 汇率 */
    rate(cur) { return this.s.fx[cur] || DEFAULT_FX[cur] || 1; }
    convert(minor, from, to) {
      if (from === to) return minor;
      const v = fromMinor(minor, from) * this.rate(from) / this.rate(to);
      return Math.round(v * scaleOf(to));
    }
    toMain(t) { return this.convert(t.amount, t.currency, this.s.settings.mainCur); }

    /* ---------- 解析 ---------- */
    parse(text, opts) {
      opts = opts || {};
      const today = opts.today || this.today();
      return splitEntries(text).map((seg) => this.parseOne(seg, today, opts)).filter(Boolean);
    }
    parseOne(seg, today, opts) {
      let s = ' ' + seg.replace(/[　]/g, ' ') + ' ';
      const reasons = [];
      // 标签
      const tags = [];
      s = s.replace(/[#＃]([^\s#＃,，。;；]+)/g, (_, t) => { tags.push(t); return ' '; });
      // 日期
      let date = null;
      for (const d of DATE_RES) { const m = s.match(d.re); if (m) { const v = d.f(today, m); if (v) { date = v; s = s.replace(m[0], ' '); break; } } }
      // 时间
      let time = null;
      const tm = s.match(TIME_RE); if (tm) { const v = timeFrom(tm); if (v) { time = v; s = s.replace(tm[0], ' '); } }
      // 金额：带币种或正负号的优先，否则取最后一个数字
      const cands = [];
      AMOUNT_RE.lastIndex = 0; let m;
      while ((m = AMOUNT_RE.exec(s))) {
        if (!m[3]) continue;
        const before = s[m.index - 1] || ' ';
        if (/[a-zA-Z]/.test(before) && !m[1] && !m[2]) continue; // 产品型号里的数字，比如 m4、iphone16
        let num = Number(m[3].replace(/,/g, ''));
        const mult = m[4] ? (/[kK千]/.test(m[4]) ? 1000 : 10000) : 1;
        num *= mult;
        const cur = curFromWord(m[2]) || curFromWord(m[5]);
        cands.push({ num, cur, sign: m[1] ? (/[+＋]/.test(m[1]) ? 1 : -1) : 0, text: m[0], marked: !!(cur || m[1] || m[4]), idx: m.index });
      }
      if (!cands.length) return null;
      const marked = cands.filter((c) => c.marked);
      const pick = marked.length ? marked[marked.length - 1] : cands[cands.length - 1];
      if (cands.length > 1 && marked.length !== 1) reasons.push('amount');
      s = s.slice(0, pick.idx) + ' ' + s.slice(pick.idx + pick.text.length);
      // 账户
      const found = [];
      const names = [];
      this.s.accounts.filter((a) => !a.archived).forEach((a) => [a.name, ...(a.aliases || [])].forEach((n) => n && names.push({ n, a })));
      names.sort((x, y) => y.n.length - x.n.length);
      let low = s.toLowerCase();
      for (const { n, a } of names) {
        const i = low.indexOf(n.toLowerCase());
        if (i >= 0 && !found.some((f) => f.a.id === a.id)) { found.push({ a, i }); s = s.slice(0, i) + ' '.repeat(n.length) + s.slice(i + n.length); low = s.toLowerCase(); }
      }
      found.sort((x, y) => x.i - y.i);
      // 收支方向
      let type = 'expense';
      const raw = seg;
      if (pick.sign > 0 || INCOME_RE.test(raw)) type = 'income';
      if (pick.sign < 0) type = 'expense';
      let from = found[0] ? found[0].a : null, to = found[1] ? found[1].a : null;
      if (TRANSFER_RE.test(raw) && pick.sign === 0) {
        if (!from && !/还信用卡|还款|还花呗/.test(raw)) from = this.s.accounts.find((a) => a.kind === 'wallet' && !a.archived) || null;
        if (/还信用卡|还款|还花呗/.test(raw)) { to = to || (found.find((f) => f.a.kind === 'credit') || {}).a || this.s.accounts.find((a) => a.kind === 'credit'); if (from && to && from.id === to.id) from = null; from = from && from.kind !== 'credit' ? from : this.s.accounts.find((a) => a.kind === 'debit' && a.currency === (to ? to.currency : 'CNY')); type = 'transfer'; }
        else if (/提现|取现|取钱/.test(raw)) { to = to || this.s.accounts.find((a) => (/提现/.test(raw) ? a.kind === 'debit' : a.kind === 'cash')); type = 'transfer'; }
        else if (/充值/.test(raw)) { if (!to && found.length === 1 && found[0].a.kind === 'wallet') { to = found[0].a; from = this.s.accounts.find((a) => a.kind === 'debit' && a.currency === to.currency && !a.archived); } type = 'transfer'; }
        else if (from && to) type = 'transfer';
      }
      if (type === 'transfer' && (!from || !to || from.id === to.id)) { type = 'expense'; reasons.push('transfer'); }
      if (type !== 'transfer') to = null;
      // 币种
      let currency = pick.cur || (from ? from.currency : null) || this.s.settings.defaultCur || 'CNY';
      if (!from) from = this.defaultAccount(currency);
      const amount = toMinor(pick.num, currency);
      if (!(amount > 0)) return null;
      // 备注
      let note = s.replace(/[+＋]/g, ' ').replace(TRANSFER_RE, (x) => (type === 'transfer' ? ' ' : x)).replace(/\s+/g, ' ').replace(/^[\s,，。:：、-]+|[\s,，。:：、-]+$/g, '').trim();
      if (/^(用|在|从|通过|花了|花|付|付了|给|还|转|卡|到)$/.test(note) || (type === 'transfer' && note.length <= 2)) note = '';
      note = note.replace(/^(用|在|从|花了|付了)\s*/, '').replace(/\s*(用|付|付的|支付)$/, '');
      // 分类
      let categoryId = null;
      if (type !== 'transfer') {
        const c = this.guessCategory(note || raw, type, raw);
        if (c) categoryId = c.cat.id;
        if (!c || c.fallback) reasons.push('category');
      }
      if (!note) note = type === 'transfer' ? (from.name + ' → ' + to.name) : (categoryId ? this.category(categoryId).name : '');
      if (!date) date = opts.date && isYmd(opts.date) ? opts.date : today;
      if (!time && date === today && !opts.noTime) time = this.nowHM();
      return { type, amount, currency, accountId: from ? from.id : null, toAccountId: to ? to.id : null, toAmount: null, categoryId, date, time, note, tags, rawText: seg.trim(), reasons };
    }
    defaultAccount(currency) {
      // 习惯：这个币种最近一笔用的账户；没有就取第一个同币种账户
      const recent = [...this.s.tx].reverse().find((t) => t.currency === currency && t.type !== 'transfer' && this.account(t.accountId) && !this.account(t.accountId).archived);
      if (recent) return this.account(recent.accountId);
      return this.s.accounts.find((a) => a.currency === currency && !a.archived && a.kind !== 'credit') || this.s.accounts.find((a) => !a.archived) || null;
    }
    guessCategory(note, type, raw) {
      const n = norm(note);
      // 习惯：同样的备注上次怎么分
      if (n) {
        const prev = [...this.s.tx].reverse().find((t) => t.type === type && norm(t.note) === n && t.categoryId && !t.needsReview);
        if (prev && this.category(prev.categoryId)) return { cat: this.category(prev.categoryId), fallback: false };
      }
      const hay = norm(raw + ' ' + note);
      let best = null, bestLen = 0;
      for (const c of this.s.categories) {
        if (c.kind !== type || c.archived) continue;
        for (const k of [c.name, ...(c.keywords || [])]) {
          const kk = norm(k); if (!kk || kk.length < 1) continue;
          if (hay.includes(kk) && kk.length > bestLen) { best = c; bestLen = kk.length; }
        }
      }
      if (best) return { cat: best, fallback: /其他/.test(best.name) };
      const fb = this.fallbackCategory(type);
      return fb ? { cat: fb, fallback: true } : null;
    }

    /* ---------- 增删改 ---------- */
    clean(input, base) {
      const t = Object.assign({}, base || {}, input || {});
      const err = (m) => { const e = new Error(m); e.status = 400; throw e; };
      if (!['expense', 'income', 'transfer'].includes(t.type)) err('类型只能是 expense / income / transfer');
      if (t.currency) t.currency = String(t.currency).toUpperCase();
      const acc = t.accountId != null ? this.account(t.accountId) : null;
      if (t.account != null) { const a = this.findAccount(t.account); if (!a) err('找不到账户：' + t.account); t.accountId = a.id; }
      if (t.toAccount != null) { const a = this.findAccount(t.toAccount); if (!a) err('找不到账户：' + t.toAccount); t.toAccountId = a.id; }
      if (t.category != null) { const c = this.findCategory(t.category, t.type === 'transfer' ? null : t.type); if (!c) err('找不到分类：' + t.category); t.categoryId = c.id; }
      delete t.account; delete t.toAccount; delete t.category;
      if (!t.currency) t.currency = (this.account(t.accountId) || acc || {}).currency || this.s.settings.defaultCur || 'CNY';
      if (!CUR[t.currency]) err('不认识的币种：' + t.currency);
      if (t.amountValue != null) { t.amount = toMinor(t.amountValue, t.currency); delete t.amountValue; }
      t.amount = Math.round(Number(t.amount));
      if (!(t.amount > 0)) err('金额要大于 0');
      if (!t.accountId || !this.account(t.accountId)) { const a = this.defaultAccount(t.currency); if (!a) err('还没有账户'); t.accountId = a.id; }
      if (t.type === 'transfer') {
        if (!t.toAccountId || !this.account(t.toAccountId)) err('转账要有转入账户');
        if (+t.toAccountId === +t.accountId) err('转出和转入不能是同一个账户');
        t.categoryId = null;
        const toAcc = this.account(t.toAccountId);
        if (t.toAmount == null || t.toAmount === '' || toAcc.currency === t.currency) t.toAmount = toAcc.currency === t.currency ? t.amount : this.convert(t.amount, t.currency, toAcc.currency);
        t.toAmount = Math.round(Number(t.toAmount));
      } else {
        t.toAccountId = null; t.toAmount = null;
        if (!t.categoryId || !this.category(t.categoryId) || this.category(t.categoryId).kind !== t.type) { const fb = this.fallbackCategory(t.type); t.categoryId = fb ? fb.id : null; }
      }
      if (!t.date) t.date = this.today();
      if (!isYmd(t.date)) err('日期格式要像 2026-12-12');
      if (t.time === '' || t.time == null) t.time = null; else if (!isHM(t.time)) err('时间格式要像 08:30');
      t.note = String(t.note == null ? '' : t.note).slice(0, 200);
      t.tags = Array.isArray(t.tags) ? [...new Set(t.tags.map((x) => String(x).replace(/^#/, '').trim()).filter(Boolean))] : typeof t.tags === 'string' ? t.tags.split(/[,，\s]+/).map((x) => x.replace(/^#/, '')).filter(Boolean) : [];
      t.source = ['bot', 'web', 'import', 'recurring'].includes(t.source) ? t.source : 'web';
      t.rawText = t.rawText == null ? '' : String(t.rawText).slice(0, 500);
      t.needsReview = !!t.needsReview;
      t.recurringId = t.recurringId == null ? null : +t.recurringId;
      t.importHash = t.importHash || null;
      return t;
    }
    pub(t) { // 对外的样子：带折算金额和名字
      const a = this.account(t.accountId), c = this.category(t.categoryId), ta = this.account(t.toAccountId);
      return Object.assign({}, t, {
        mainAmount: this.toMain(t), mainCur: this.s.settings.mainCur,
        accountName: a ? a.name : '', toAccountName: ta ? ta.name : '',
        categoryName: c ? c.name : (t.type === 'transfer' ? '转账' : ''), color: c ? c.color : '#c9cdd6',
        topCategoryId: c ? (this.topCategory(c) || c).id : 0, parentColor: c && c.parentId ? ((this.topCategory(c) || c).color) : null,
        display: fmtMoney(t.amount, t.currency, { short: true }),
      });
    }
    log(action, by, before, after) {
      const ch = { id: this.nextId('changes'), at: new Date(this.now()).toISOString(), by: by || 'web', txId: (after || before).id, action, before: before || null, after: after || null, undone: false };
      this.s.changes.push(ch); this.emit('changes', 'put', ch);
      return ch;
    }
    addTx(input, by) {
      const now = new Date(this.now()).toISOString();
      const t = this.clean(Object.assign({ source: by === 'bot' ? 'bot' : input && input.source }, input));
      t.id = this.nextId('tx'); t.createdAt = now; t.updatedAt = now;
      this.s.tx.push(t); this.emit('tx', 'put', t);
      this.log('add', by, null, t);
      return t;
    }
    updateTx(id, patch, by) {
      const cur = this.txById(id); if (!cur) { const e = new Error('找不到这笔：' + id); e.status = 404; throw e; }
      const before = Object.assign({}, cur);
      const p = Object.assign({}, patch); delete p.id; delete p.createdAt; delete p.source;
      if (p.type && p.type !== cur.type && p.categoryId == null && p.category == null) p.categoryId = null;
      if (p.currency && p.amount == null && p.amountValue == null) p.amount = toMinor(fromMinor(cur.amount, cur.currency), p.currency);
      if (p.confirm) { p.needsReview = false; delete p.confirm; }
      else if (('categoryId' in p || 'category' in p || 'amount' in p || 'amountValue' in p || 'type' in p) && p.needsReview === undefined) p.needsReview = false;
      const t = this.clean(p, cur);
      t.id = cur.id; t.createdAt = cur.createdAt; t.updatedAt = new Date(this.now()).toISOString();
      Object.keys(cur).forEach((k) => delete cur[k]); Object.assign(cur, t);
      this.emit('tx', 'put', cur);
      this.log('update', by, before, Object.assign({}, cur));
      return cur;
    }
    deleteTx(id, by) {
      const i = this.s.tx.findIndex((t) => t.id === +id); if (i < 0) { const e = new Error('找不到这笔：' + id); e.status = 404; throw e; }
      const [t] = this.s.tx.splice(i, 1); this.emit('tx', 'del', t);
      this.log('delete', by, t, null);
      return t;
    }
    undo(by) {
      const ch = [...this.s.changes].reverse().find((c) => !c.undone && c.action !== 'undo');
      if (!ch) return null;
      if (ch.action === 'add') { const i = this.s.tx.findIndex((t) => t.id === ch.after.id); if (i >= 0) { const [t] = this.s.tx.splice(i, 1); this.emit('tx', 'del', t); } }
      else if (ch.action === 'update') { const cur = this.txById(ch.before.id); if (cur) { Object.keys(cur).forEach((k) => delete cur[k]); Object.assign(cur, ch.before); this.emit('tx', 'put', cur); } }
      else if (ch.action === 'delete') { if (!this.txById(ch.before.id)) { const t = Object.assign({}, ch.before); this.s.tx.push(t); this.emit('tx', 'put', t); } }
      ch.undone = true; this.emit('changes', 'put', ch);
      this.log('undo', by, ch.action === 'add' ? ch.after : ch.after || ch.before, ch.before || ch.after);
      return ch;
    }
    quickAdd(text, by, opts) {
      opts = opts || {};
      const drafts = this.parse(text, opts);
      const items = drafts.map((d) => {
        const review = d.reasons.includes('category') || d.reasons.includes('amount');
        const t = this.addTx(Object.assign({}, d, { source: by === 'bot' ? 'bot' : by === 'import' ? 'import' : 'web', needsReview: review, reasons: undefined }), by);
        delete t.reasons;
        return { tx: this.pub(t), unsure: d.reasons };
      });
      return { items, budget: this.budgetStatus(this.today().slice(0, 7)) };
    }

    /* ---------- 账户、分类、预算、周期账单、设置 ---------- */
    saveAccount(a) {
      const cur = a.id ? this.account(a.id) : null;
      const row = Object.assign({ name: '账户', kind: 'debit', currency: 'CNY', openingBalance: 0, color: COLORS[this.s.accounts.length % COLORS.length], aliases: [], archived: false, sort: this.s.accounts.length }, cur || {}, a);
      row.name = String(row.name).trim().slice(0, 30) || '账户';
      if (!ACCOUNT_KINDS[row.kind]) row.kind = 'other';
      row.currency = String(row.currency).toUpperCase(); if (!CUR[row.currency]) throw Object.assign(new Error('不认识的币种：' + row.currency), { status: 400 });
      if (a.openingValue != null) { row.openingBalance = toMinor(a.openingValue, row.currency); delete row.openingValue; }
      row.openingBalance = Math.round(+row.openingBalance || 0);
      if (typeof row.aliases === 'string') row.aliases = row.aliases.split(/[,，\s]+/).filter(Boolean);
      // 头像：颜色、emoji（可选）、一张裁好的小方图（data URL，网页上传时已压到 128×128）
      if (!/^#[0-9a-fA-F]{6}$/.test(String(row.color || ''))) throw Object.assign(new Error('颜色要写成 #RRGGBB，比如 #a9dcff'), { status: 400 });
      row.emoji = String(row.emoji || '').trim().slice(0, 16);
      row.avatar = row.avatar ? String(row.avatar) : '';
      if (row.avatar && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(row.avatar) || row.avatar.length > 120000)) throw Object.assign(new Error('头像图片格式不对或太大'), { status: 400 });
      // 卡面：花纹（空 = 跟着账户类型）、卡上的大字（空 = 用头像）、字的颜色、背景图（网页上传，已压到 640×404）
      row.cardPattern = CARD_PATTERNS.includes(row.cardPattern) ? row.cardPattern : '';
      row.cardText = [...String(row.cardText || '').trim()].slice(0, 3).join('');
      row.cardInk = ['dark', 'light'].includes(row.cardInk) ? row.cardInk : '';
      row.cardMode = ['photo', 'photo-bal'].includes(row.cardMode) ? row.cardMode : '';
      row.cardNoText = !!row.cardNoText; // 卡面右下角不显示大字（也不显示头像） // 纯图片：卡上什么都不叠（photo-bal 只在角上留一个小余额）
      row.cardImage = row.cardImage ? String(row.cardImage) : '';
      if (row.cardImage && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(row.cardImage) || row.cardImage.length > 240000)) throw Object.assign(new Error('卡面图片格式不对或太大'), { status: 400 });
      row.aliases = [...new Set((row.aliases || []).map((x) => String(x).trim().slice(0, 20)).filter((x) => x && norm(x) !== norm(row.name)))];
      if (this.s.accounts.some((x) => x.id !== row.id && norm(x.name) === norm(row.name))) throw Object.assign(new Error('已经有叫「' + row.name + '」的账户了'), { status: 400 });
      // 名字和别名不能和别的账户的名字或别名撞上，否则一句话里说「招行」就分不清是哪个账户
      for (const n of [row.name, ...row.aliases]) {
        const o = this.s.accounts.find((x) => x.id !== row.id && (norm(x.name) === norm(n) || (x.aliases || []).some((y) => norm(y) === norm(n))));
        if (o) throw Object.assign(new Error('「' + n + '」已经是账户「' + o.name + '」的' + (norm(o.name) === norm(n) ? '名字' : '别名') + '了。换一个叫法，或者先把它从「' + o.name + '」的别名里去掉'), { status: 400 });
      }
      if (cur) Object.assign(cur, row); else { row.id = this.nextId('accounts'); this.s.accounts.push(row); }
      const r = cur || row; this.emit('accounts', 'put', r); return r;
    }
    saveCategory(c) {
      const cur = c.id ? this.category(c.id) : null;
      const row = Object.assign({ name: '分类', kind: 'expense', parentId: null, color: COLORS[this.s.categories.length % COLORS.length], keywords: [], archived: false, sort: this.s.categories.length }, cur || {}, c);
      row.name = String(row.name).trim().slice(0, 20) || '分类';
      if (!['expense', 'income'].includes(row.kind)) row.kind = 'expense';
      if (typeof row.keywords === 'string') row.keywords = row.keywords.split(/[,，\s]+/).filter(Boolean);
      row.icon = /^[a-z]{1,16}$/.test(String(row.icon || '')) ? row.icon : '';
      if (!/^#[0-9a-fA-F]{6}$/.test(String(row.color || ''))) row.color = COLORS[0];
      if (row.parent != null) { const p = this.findCategory(row.parent, row.kind); row.parentId = p ? p.id : null; delete row.parent; }
      if (this.s.categories.some((x) => x.id !== row.id && x.kind === row.kind && norm(x.name) === norm(row.name))) throw Object.assign(new Error('已经有叫「' + row.name + '」的分类了'), { status: 400 });
      if (cur) Object.assign(cur, row); else { row.id = this.nextId('categories'); this.s.categories.push(row); }
      const r = cur || row; this.emit('categories', 'put', r); return r;
    }
    setBudget(month, categoryId, amount) {
      month = month || 'default';
      if (month !== 'default' && !isYm(month)) throw Object.assign(new Error('月份格式要像 2026-12，或 default'), { status: 400 });
      const cid = categoryId == null || categoryId === '' ? null : +categoryId;
      const i = this.s.budgets.findIndex((b) => b.month === month && (b.categoryId || null) === cid);
      if (amount == null || +amount <= 0) {
        if (i >= 0) { const [b] = this.s.budgets.splice(i, 1); this.emit('budgets', 'del', b); }
        return null;
      }
      const row = i >= 0 ? this.s.budgets[i] : { id: this.nextId('budgets'), month, categoryId: cid };
      row.amount = Math.round(+amount);
      if (i < 0) this.s.budgets.push(row);
      this.emit('budgets', 'put', row); return row;
    }
    budgetFor(ym, cid) {
      cid = cid == null ? null : cid;
      const b = this.s.budgets.find((x) => x.month === ym && (x.categoryId || null) === cid) || this.s.budgets.find((x) => x.month === 'default' && (x.categoryId || null) === cid);
      return b ? b.amount : 0;
    }
    saveRecurring(r) {
      const cur = r.id ? this.s.recurring.find((x) => x.id === +r.id) : null;
      const row = Object.assign({ type: 'expense', amount: 0, currency: this.s.settings.defaultCur, accountId: null, categoryId: null, note: '', rule: { freq: 'monthly', day: 1 }, nextDate: null, autoConfirm: false, active: true }, cur || {}, r);
      if (row.category != null) { const c = this.findCategory(row.category, row.type); if (c) row.categoryId = c.id; delete row.category; }
      if (row.account != null) { const a = this.findAccount(row.account); if (a) row.accountId = a.id; delete row.account; }
      if (row.amountValue != null) { row.amount = toMinor(row.amountValue, row.currency); delete row.amountValue; }
      if (!(row.amount > 0)) throw Object.assign(new Error('金额要大于 0'), { status: 400 });
      const ru = row.rule || {}; const freq = ['monthly', 'weekly', 'yearly'].includes(ru.freq) ? ru.freq : 'monthly';
      row.rule = { freq, day: Math.min(31, Math.max(1, +ru.day || 1)), weekday: Math.min(6, Math.max(0, +ru.weekday || 0)), month: Math.min(12, Math.max(1, +ru.month || 1)) };
      if (!row.nextDate || !isYmd(row.nextDate)) row.nextDate = this.firstDue(row.rule, this.today());
      if (!row.accountId) { const a = this.defaultAccount(row.currency); row.accountId = a ? a.id : null; }
      if (!row.categoryId) { const c = this.guessCategory(row.note, row.type, row.note); row.categoryId = c ? c.cat.id : null; }
      if (cur) Object.assign(cur, row); else { row.id = this.nextId('recurring'); this.s.recurring.push(row); }
      const out = cur || row; this.emit('recurring', 'put', out); return out;
    }
    deleteRecurring(id) { const i = this.s.recurring.findIndex((x) => x.id === +id); if (i < 0) return null; const [r] = this.s.recurring.splice(i, 1); this.emit('recurring', 'del', r); return r; }
    firstDue(rule, from) {
      if (rule.freq === 'weekly') { let d = addDays(from, (rule.weekday - weekday(from) + 7) % 7); return d; }
      if (rule.freq === 'yearly') { let y = +from.slice(0, 4); let d = mdDate(y + '-01-01', y, rule.month, Math.min(rule.day, daysInMonth(y + '-' + pad(rule.month)))); if (d < from) d = (y + 1) + d.slice(4); return d; }
      let ym = from.slice(0, 7); let d = ym + '-' + pad(Math.min(rule.day, daysInMonth(ym)));
      if (d < from) { ym = addMonths(ym, 1); d = ym + '-' + pad(Math.min(rule.day, daysInMonth(ym))); }
      return d;
    }
    advance(rule, d) {
      if (rule.freq === 'weekly') return addDays(d, 7);
      if (rule.freq === 'yearly') { const y = +d.slice(0, 4) + 1; return y + '-' + pad(rule.month) + '-' + pad(Math.min(rule.day, daysInMonth(y + '-' + pad(rule.month)))); }
      const ym = addMonths(d.slice(0, 7), 1); return ym + '-' + pad(Math.min(rule.day, daysInMonth(ym)));
    }
    runRecurring() {
      const today = this.today(); const made = [];
      for (const r of this.s.recurring) {
        if (!r.active) continue; let guard = 0;
        while (r.nextDate && r.nextDate <= today && guard++ < 24) {
          try {
            made.push(this.addTx({ type: r.type, amount: r.amount, currency: r.currency, accountId: r.accountId, categoryId: r.categoryId, date: r.nextDate, time: null, note: r.note, source: 'recurring', recurringId: r.id, needsReview: !r.autoConfirm, rawText: '' }, 'recurring'));
          } catch (e) { break; }
          r.nextDate = this.advance(r.rule, r.nextDate);
        }
        if (guard) this.emit('recurring', 'put', r);
      }
      return made;
    }
    setSettings(p) {
      const st = this.s.settings;
      if (p.mainCur && CUR[p.mainCur]) st.mainCur = p.mainCur;
      if (p.defaultCur && CUR[p.defaultCur]) st.defaultCur = p.defaultCur;
      if (p.fxAuto != null) st.fxAuto = !!p.fxAuto;
      if (p.fx && typeof p.fx === 'object') for (const k in p.fx) if (CUR[k] && +p.fx[k] > 0) this.s.fx[k] = +p.fx[k];
      this.s.fx.CNY = 1;
      this.emit('settings', 'put', { settings: st, fx: this.s.fx, fxDate: this.s.fxDate });
      return st;
    }
    setFx(rates, date) { for (const k in rates) if (CUR[k] && rates[k] > 0) this.s.fx[k] = rates[k]; this.s.fx.CNY = 1; this.s.fxDate = date || this.today(); this.emit('settings', 'put', { settings: this.s.settings, fx: this.s.fx, fxDate: this.s.fxDate }); }

    /* ---------- 统计 ---------- */
    balances() {
      const bal = new Map(this.s.accounts.map((a) => [a.id, a.openingBalance || 0]));
      for (const t of this.s.tx) {
        const a = this.account(t.accountId); if (!a) continue;
        const amtA = this.convert(t.amount, t.currency, a.currency);
        if (t.type === 'income') bal.set(a.id, bal.get(a.id) + amtA);
        else bal.set(a.id, bal.get(a.id) - amtA);
        if (t.type === 'transfer') { const b = this.account(t.toAccountId); if (b) bal.set(b.id, bal.get(b.id) + (t.toAmount != null ? t.toAmount : this.convert(t.amount, t.currency, b.currency))); }
      }
      return bal;
    }
    accountsView() {
      const bal = this.balances(), main = this.s.settings.mainCur;
      const list = this.s.accounts.filter((a) => !a.archived).sort((a, b) => a.sort - b.sort || a.id - b.id).map((a) => {
        const b = bal.get(a.id) || 0;
        return Object.assign({}, a, { balance: b, display: fmtMoney(b, a.currency), mainBalance: this.convert(b, a.currency, main) });
      });
      const net = list.reduce((s, a) => s + a.mainBalance, 0);
      return { list, netWorth: net, netDisplay: fmtMoney(net, main) };
    }
    filterTx(f) {
      f = f || {};
      const q = f.q ? norm(f.q) : null;
      let list = this.s.tx.filter((t) => {
        if (f.from && t.date < f.from) return false;
        if (f.to && t.date > f.to) return false;
        if (f.month && t.date.slice(0, 7) !== f.month) return false;
        if (f.type && t.type !== f.type) return false;
        if (f.accountId && t.accountId !== +f.accountId && t.toAccountId !== +f.accountId) return false;
        if (f.categoryId) { const c = this.category(t.categoryId); if (!c || (c.id !== +f.categoryId && c.parentId !== +f.categoryId)) return false; }
        if (f.tag && !(t.tags || []).some((x) => norm(x) === norm(f.tag))) return false;
        if (f.needsReview != null && !!t.needsReview !== !!f.needsReview) return false;
        if (f.source && t.source !== f.source) return false;
        if (q) { const c = this.category(t.categoryId); const a = this.account(t.accountId); if (!norm([t.note, t.rawText, (t.tags || []).join(' '), c ? c.name : '', a ? a.name : ''].join(' ')).includes(q)) return false; }
        const mm = this.toMain(t);
        if (f.min != null && mm < +f.min) return false;
        if (f.max != null && mm > +f.max) return false;
        return true;
      });
      list.sort((a, b) => (b.date + (b.time || '99:99')).localeCompare(a.date + (a.time || '99:99')) || b.id - a.id);
      return list;
    }
    summary(from, to, groupBy) {
      const main = this.s.settings.mainCur;
      const list = this.filterTx({ from, to });
      let income = 0, expense = 0; const groups = new Map();
      for (const t of list) {
        if (t.type === 'transfer') continue;
        const m = this.toMain(t);
        if (t.type === 'income') income += m; else expense += m;
        let key, label;
        if (groupBy === 'account') { const a = this.account(t.accountId); key = 'a' + t.accountId; label = a ? a.name : '?'; }
        else if (groupBy === 'tag') { (t.tags && t.tags.length ? t.tags : ['（无标签）']).forEach((tg) => { const g = groups.get('t' + tg) || { label: tg, income: 0, expense: 0, count: 0 }; g[t.type] += m; g.count++; groups.set('t' + tg, g); }); continue; }
        else if (groupBy === 'day') { key = t.date; label = t.date; }
        else if (groupBy === 'month') { key = t.date.slice(0, 7); label = key; }
        else { const c = this.topCategory(this.category(t.categoryId)); key = 'c' + (c ? c.id : 0); label = c ? c.name : '未分类'; }
        const g = groups.get(key) || { label, income: 0, expense: 0, count: 0 }; g[t.type] += m; g.count++; groups.set(key, g);
      }
      const rows = [...groups.values()].sort((a, b) => b.expense + b.income - (a.expense + a.income));
      const f = (v) => fmtMoney(v, main);
      return { from, to, currency: main, income, expense, net: income - expense, incomeText: f(income), expenseText: f(expense), netText: f(income - expense),
        groups: rows.map((g) => Object.assign(g, { incomeText: f(g.income), expenseText: f(g.expense) })) };
    }
    monthSpend(ym) { let e = 0, i = 0; for (const t of this.s.tx) { if (t.date.slice(0, 7) !== ym || t.type === 'transfer') continue; const m = this.toMain(t); if (t.type === 'expense') e += m; else i += m; } return { expense: e, income: i }; }
    budgetStatus(ym) {
      ym = ym || this.today().slice(0, 7);
      const main = this.s.settings.mainCur, today = this.today();
      const total = this.budgetFor(ym, null);
      const { expense, income } = this.monthSpend(ym);
      const days = daysInMonth(ym);
      const isCur = today.slice(0, 7) === ym, isPast = ym < today.slice(0, 7);
      const daysLeft = isCur ? days - +today.slice(8) + 1 : isPast ? 0 : days;
      const left = total - expense;
      const cats = this.s.categories.filter((c) => c.kind === 'expense' && !c.parentId).map((c) => {
        const b = this.budgetFor(ym, c.id); if (!b) return null;
        const spent = this.s.tx.filter((t) => t.type === 'expense' && t.date.slice(0, 7) === ym && this.topCategory(this.category(t.categoryId)) === c).reduce((s, t) => s + this.toMain(t), 0);
        return { id: c.id, name: c.name, color: c.color, budget: b, spent, left: b - spent, over: spent > b, pct: Math.round(spent / b * 100) };
      }).filter(Boolean);
      const f = (v) => fmtMoney(v, main);
      return { month: ym, currency: main, total, spent: expense, income, left, daysLeft, perDay: daysLeft > 0 && left > 0 ? Math.floor(left / daysLeft) : 0,
        pct: total ? Math.round(expense / total * 100) : null, over: total > 0 && expense > total,
        text: total ? `本月预算 ${f(total)}，已花 ${f(expense)}，还剩 ${f(left)}${daysLeft > 0 && left > 0 ? `，平均每天还能花 ${f(Math.floor(left / daysLeft))}` : ''}` : `本月还没设预算，已花 ${f(expense)}`,
        categories: cats };
    }
    view(ym) {
      ym = isYm(ym) ? ym : this.today().slice(0, 7);
      const main = this.s.settings.mainCur, today = this.today();
      const days = daysInMonth(ym);
      const budget = this.budgetStatus(ym);
      const monthTx = this.filterTx({ month: ym });
      const daily = new Array(days).fill(0);
      const catMap = new Map();
      for (const t of monthTx) {
        if (t.type !== 'expense') continue;
        const m = this.toMain(t); daily[+t.date.slice(8) - 1] += m;
        const c = this.topCategory(this.category(t.categoryId)) || { id: 0, name: '未分类', color: '#c9cdd6' };
        const g = catMap.get(c.id) || { id: c.id, name: c.name, color: c.color, amount: 0, count: 0 }; g.amount += m; g.count++; catMap.set(c.id, g);
      }
      const byCategory = [...catMap.values()].sort((a, b) => b.amount - a.amount).map((g) => Object.assign(g, { pct: budget.spent ? g.amount / budget.spent : 0, budget: this.budgetFor(ym, g.id) || 0 }));
      const cum = []; daily.reduce((s, v, i) => (cum[i] = s + v), 0);
      const pm = addMonths(ym, -1), pdays = daysInMonth(pm), pdaily = new Array(pdays).fill(0);
      for (const t of this.s.tx) if (t.type === 'expense' && t.date.slice(0, 7) === pm) pdaily[+t.date.slice(8) - 1] += this.toMain(t);
      const pcum = []; pdaily.reduce((s, v, i) => (pcum[i] = s + v), 0);
      const trend = [];
      for (let k = 5; k >= 0; k--) { const m = addMonths(ym, -k); const s = this.monthSpend(m); trend.push({ month: m, expense: s.expense, income: s.income, budget: this.budgetFor(m, null) }); }
      // 周和年：给曲线的「周 / 月 / 年」切换用。周取到今天（看往月时取到月底）为止的 7 天，年取这个月所在的一年
      const anchor = today.slice(0, 7) === ym ? today : ym < today.slice(0, 7) ? ym + '-' + pad(days) : ym + '-01';
      const spendOn = new Map();
      for (const t of this.s.tx) if (t.type === 'expense') spendOn.set(t.date, (spendOn.get(t.date) || 0) + this.toMain(t));
      const wkDays = [], wkDaily = [], wkPrev = [];
      for (let k = 6; k >= 0; k--) { const d = addDays(anchor, -k); wkDays.push(d); wkDaily.push(spendOn.get(d) || 0); wkPrev.push(spendOn.get(addDays(d, -7)) || 0); }
      const yr = +ym.slice(0, 4), yrMonths = [], yrSpend = [], yrPrev = [], yrBudget = [];
      for (let k = 1; k <= 12; k++) { const m = yr + '-' + pad(k), pm2 = (yr - 1) + '-' + pad(k); yrMonths.push(m); yrSpend.push(this.monthSpend(m).expense); yrPrev.push(this.monthSpend(pm2).expense); yrBudget.push(this.budgetFor(m, null) || 0); }
      const yrIdx = yr === +today.slice(0, 4) ? +today.slice(5, 7) - 1 : yr < +today.slice(0, 4) ? 11 : -1;
      const review = this.filterTx({ needsReview: true }).slice(0, 30).map((t) => this.pub(t));
      const upcoming = this.s.recurring.filter((r) => r.active && r.nextDate && diffDays(today, r.nextDate) >= 0 && diffDays(today, r.nextDate) <= 10).sort((a, b) => a.nextDate.localeCompare(b.nextDate)).map((r) => Object.assign({}, r, { display: fmtMoney(r.amount, r.currency, { short: true }), categoryName: (this.category(r.categoryId) || {}).name || '' }));
      return {
        version: VERSION, period: 'month', key: ym, month: ym, today, days, isCurrent: today.slice(0, 7) === ym, todayIdx: today.slice(0, 7) === ym ? +today.slice(8) - 1 : ym < today.slice(0, 7) ? days - 1 : -1,
        currency: main, sym: (CUR[main] || {}).sym || '', budget, income: budget.income, expense: budget.spent, net: budget.income - budget.spent,
        byCategory, daily, cumulative: cum, lastCumulative: pcum, trend, review, upcoming,
        week: { days: wkDays, daily: wkDaily, prev: wkPrev, anchor }, year: { year: yr, months: yrMonths, spend: yrSpend, prev: yrPrev, budget: yrBudget, idx: yrIdx },
        accounts: this.accountsView(),
        flow: monthTx.map((t) => this.pub(t)),
        lastChange: this.s.changes.length ? this.s.changes[this.s.changes.length - 1].id : 0,
        fxDate: this.s.fxDate,
      };
    }
    // 按周看（周一到周日）。预算还是按月设：budget 给的是这周所在月（看本周时就是本月）的预算情况，不拆成周预算
    weekView(ymd) {
      const today = this.today();
      const start = addDays(isYmd(ymd) ? ymd : today, -weekday(isYmd(ymd) ? ymd : today)), end = addDays(start, 6);
      const main = this.s.settings.mainCur;
      const isCurrent = start <= today && today <= end;
      const todayIdx = isCurrent ? diffDays(start, today) : end < today ? 6 : -1;
      // 跨月的周：看本周时用本月，其他周用周四所在的月（和 ISO 周的归属一样）
      const bm = isCurrent ? today.slice(0, 7) : addDays(start, 3).slice(0, 7);
      const budget = this.budgetStatus(bm);
      const days = [], spendOn = new Map();
      for (let k = 0; k < 7; k++) days.push(addDays(start, k));
      for (const t of this.s.tx) if (t.type === 'expense') spendOn.set(t.date, (spendOn.get(t.date) || 0) + this.toMain(t));
      const daily = days.map((d) => spendOn.get(d) || 0), prev = days.map((d) => spendOn.get(addDays(d, -7)) || 0);
      const acc = (a) => { const o = []; a.reduce((x, v, i) => (o[i] = x + v), 0); return o; };
      const list = this.filterTx({ from: start, to: end });
      let income = 0, expense = 0; const catMap = new Map();
      for (const t of list) {
        if (t.type === 'transfer') continue;
        const m = this.toMain(t);
        if (t.type === 'income') { income += m; continue; }
        expense += m;
        const c = this.topCategory(this.category(t.categoryId)) || { id: 0, name: '未分类', color: '#c9cdd6' };
        const g = catMap.get(c.id) || { id: c.id, name: c.name, color: c.color, amount: 0, count: 0 }; g.amount += m; g.count++; catMap.set(c.id, g);
      }
      const byCategory = [...catMap.values()].sort((a, b) => b.amount - a.amount).map((g) => Object.assign(g, { pct: expense ? g.amount / expense : 0, budget: 0 }));
      const trend = [];
      for (let k = 5; k >= 0; k--) {
        const ws = addDays(start, -7 * k), we = addDays(ws, 6); let e = 0, i = 0;
        for (const t of this.s.tx) { if (t.date < ws || t.date > we || t.type === 'transfer') continue; const m = this.toMain(t); if (t.type === 'expense') e += m; else i += m; }
        trend.push({ week: ws, expense: e, income: i, budget: 0 });
      }
      const review = this.filterTx({ needsReview: true }).slice(0, 30).map((t) => this.pub(t));
      const upcoming = this.s.recurring.filter((r) => r.active && r.nextDate && diffDays(today, r.nextDate) >= 0 && diffDays(today, r.nextDate) <= 10).sort((a, b) => a.nextDate.localeCompare(b.nextDate)).map((r) => Object.assign({}, r, { display: fmtMoney(r.amount, r.currency, { short: true }), categoryName: (this.category(r.categoryId) || {}).name || '' }));
      return {
        version: VERSION, period: 'week', key: 'w' + start, start, end, dates: days, month: bm, today, days: 7, isCurrent, todayIdx,
        currency: main, sym: (CUR[main] || {}).sym || '', budget, income, expense, net: income - expense,
        byCategory, daily, cumulative: acc(daily), lastCumulative: acc(prev), trend, review, upcoming,
        accounts: this.accountsView(),
        flow: list.map((t) => this.pub(t)),
        lastChange: this.s.changes.length ? this.s.changes[this.s.changes.length - 1].id : 0,
        fxDate: this.s.fxDate,
      };
    }
    meta() {
      return { version: VERSION, settings: this.s.settings, fx: this.s.fx, fxDate: this.s.fxDate, currencies: Object.keys(CUR).map((k) => ({ code: k, sym: CUR[k].sym, name: CUR[k].name })),
        accounts: this.s.accounts.slice().sort((a, b) => a.sort - b.sort || a.id - b.id), categories: this.s.categories.slice().sort((a, b) => a.sort - b.sort || a.id - b.id),
        budgets: this.s.budgets, recurring: this.s.recurring.map((r) => Object.assign({}, r, { display: fmtMoney(r.amount, r.currency, { short: true }) })), accountKinds: ACCOUNT_KINDS,
        lastChange: this.s.changes.length ? this.s.changes[this.s.changes.length - 1].id : 0 };
    }
    lastBotChanges(sinceId) { return this.s.changes.filter((c) => c.id > sinceId && c.action === 'add' && (c.by === 'bot' || c.by === 'recurring')).map((c) => c.after.id); }

    /* ---------- CSV ---------- */
    toCSV(list) {
      list = list || this.filterTx({});
      const q = (v) => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      const head = ['日期', '时间', '类型', '金额', '币种', '分类', '账户', '转入账户', '备注', '标签', '来源', '原话'];
      const T = { expense: '支出', income: '收入', transfer: '转账' };
      const rows = list.slice().reverse().map((t) => [t.date, t.time || '', T[t.type], fromMinor(t.amount, t.currency), t.currency, (this.category(t.categoryId) || {}).name || '', (this.account(t.accountId) || {}).name || '', (this.account(t.toAccountId) || {}).name || '', t.note, (t.tags || []).join(' '), t.source, t.rawText || ''].map(q).join(','));
      return '﻿' + head.join(',') + '\n' + rows.join('\n') + '\n';
    }
    // 读 CSV（本系统导出的、支付宝、微信、常见银行导出都尽量认），先返回预览，commit 时才入账
    importCSV(text, commit) {
      const rows = parseCSV(String(text || '').replace(/^﻿/, ''));
      let hi = rows.findIndex((r) => r.some((c) => /^(日期|交易时间|交易日期|时间|date)$/i.test(c.trim())) && r.some((c) => /金额|amount/i.test(c)));
      if (hi < 0) throw Object.assign(new Error('没认出表头：需要有「日期/交易时间」和「金额」两列'), { status: 400 });
      const H = rows[hi].map((h) => h.trim());
      const col = (...res) => H.findIndex((h) => res.some((re) => re.test(h)));
      const ci = { date: col(/^(日期|交易时间|交易日期|时间|date)$/i), time: col(/^时间$/), type: col(/^(类型|收\/支|收支|type)$/i), amount: col(/金额|amount/i), cur: col(/^(币种|currency)$/i), cat: col(/^(分类|交易分类|category)$/i), acc: col(/^(账户|支付方式|收\/付款方式|account)$/i), to: col(/^转入账户$/), note: col(/^(备注|商品说明|商品|note|description)$/i), party: col(/^(交易对方|对方)$/), tags: col(/^标签$/), status: col(/^(交易状态|当前状态)$/) };
      const out = [], skipped = []; const seen = new Set(this.s.tx.map((t) => t.importHash || [t.date, t.time || '', t.type, fromMinor(t.amount, t.currency), t.currency, t.note].join('|')));
      for (let i = hi + 1; i < rows.length; i++) {
        const r = rows[i]; if (!r || r.every((c) => !c.trim())) continue;
        const g = (k) => (ci[k] >= 0 ? String(r[ci[k]] || '').trim() : '');
        const dm = g('date').match(/(\d{4})[-\/.年](\d{1,2})[-\/.月](\d{1,2})(?:日)?(?:\s+(\d{1,2}):(\d{2}))?/);
        if (!dm) { skipped.push(i + 1); continue; }
        if (/关闭|失败|已退款/.test(g('status'))) { skipped.push(i + 1); continue; }
        const date = dm[1] + '-' + pad(+dm[2]) + '-' + pad(+dm[3]);
        let time = dm[4] ? pad(+dm[4]) + ':' + dm[5] : (isHM(g('time')) ? g('time') : null);
        let amtStr = g('amount').replace(/[¥￥$,\s]/g, ''); let neg = /^-/.test(amtStr); amtStr = amtStr.replace(/^[-+]/, '');
        const num = Number(amtStr); if (!(num > 0)) { skipped.push(i + 1); continue; }
        const tStr = g('type');
        let type = /收入|income|入/.test(tStr) ? 'income' : /转账|transfer/.test(tStr) ? 'transfer' : /支出|expense|支/.test(tStr) ? 'expense' : neg ? 'expense' : (tStr ? 'expense' : 'expense');
        if (/不计收支/.test(tStr)) { skipped.push(i + 1); continue; }
        const currency = (g('cur') || this.s.settings.defaultCur).toUpperCase();
        const acc = this.findAccount(g('acc')) || this.defaultAccount(CUR[currency] ? currency : 'CNY');
        const toAcc = type === 'transfer' ? this.findAccount(g('to')) : null;
        if (type === 'transfer' && !toAcc) type = 'expense';
        const note = [g('note'), g('party')].filter((x) => x && x !== '/').join(' · ').slice(0, 120);
        const cat = g('cat') ? this.findCategory(g('cat'), type) : null;
        const guessed = !cat && type !== 'transfer' ? this.guessCategory(note, type, note) : null;
        const hash = [date, time || '', type, num, currency, note].join('|');
        if (seen.has(hash)) { skipped.push(i + 1); continue; } seen.add(hash);
        out.push({ type, amount: toMinor(num, CUR[currency] ? currency : 'CNY'), currency: CUR[currency] ? currency : 'CNY', accountId: acc ? acc.id : null, toAccountId: toAcc ? toAcc.id : null, categoryId: cat ? cat.id : guessed ? guessed.cat.id : null, date, time, note, tags: g('tags') ? g('tags').split(/\s+/) : [], source: 'import', importHash: hash, needsReview: !cat && (!guessed || guessed.fallback) && type !== 'transfer' });
      }
      if (!commit) return { count: out.length, skipped: skipped.length, sample: out.slice(0, 5).map((t) => this.pub(t)) };
      const added = out.map((t) => this.addTx(t, 'import'));
      return { count: added.length, skipped: skipped.length };
    }
  }
  function parseCSV(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
      if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  /* ---------- 演示数据（只给预览版用） ---------- */
  function demoState(nowMs) {
    const L = new Ledger(seedState(), { now: () => nowMs });
    const today = L.today(), ym = today.slice(0, 7);
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const pickOf = (arr) => arr[Math.floor(rnd() * arr.length)];
    const plan = [
      ['餐饮', ['午饭', '晚饭', '咖啡', '奶茶', '外卖', '早餐', '火锅', '超市买菜'], [18, 95], 1.6, '微信'],
      ['交通', ['打车', '地铁', '滴滴', 'Uber'], [6, 60], 0.7, '支付宝'],
      ['购物', ['淘宝', '日用品', '衣服', 'Amazon 耳机'], [30, 380], 0.25, '支付宝'],
      ['娱乐', ['电影', '游戏', 'KTV', '健身'], [40, 260], 0.15, '支付宝'],
      ['学习', ['书', '网课'], [30, 200], 0.08, '支付宝'],
      ['社交', ['请客', '礼物'], [80, 400], 0.07, '微信'],
    ];
    L.setBudget('default', null, toMinor(9500, 'CNY'));
    L.setBudget('default', L.findCategory('餐饮').id, toMinor(2200, 'CNY'));
    for (let k = 5; k >= 0; k--) {
      const m = addMonths(ym, -k); const dim = daysInMonth(m); const last = k === 0 ? +today.slice(8) : dim;
      L.addTx({ type: 'income', amount: toMinor(12000, 'CNY'), category: '工资', account: '银行卡', date: m + '-05' <= today ? m + '-05' : m + '-01', note: '工资' }, 'web');
      if (m + '-01' <= today) L.addTx({ type: 'expense', amount: toMinor(3200, 'CNY'), category: '住房', account: '银行卡', date: m + '-01', note: '房租', source: 'recurring' }, 'recurring');
      L.addTx({ type: 'expense', amount: toMinor(20, 'USD'), currency: 'USD', category: '订阅和软件', account: '美元卡', date: m + '-' + pad(Math.min(8, last)), note: 'Claude 会员' }, 'bot');
      if (rnd() > 0.3) L.addTx({ type: 'income', amount: toMinor(Math.round(800 + rnd() * 2400), 'USD'), currency: 'USD', category: '副业', account: '美元卡', date: m + '-' + pad(Math.max(1, Math.min(last, 12 + Math.floor(rnd() * 10)))), note: 'AI 获客 客户尾款', tags: ['AI获客'] }, 'bot');
      for (let d = 1; d <= last; d++) {
        const date = m + '-' + pad(d);
        for (const [cat, notes, [lo, hi], perDay, acc] of plan) {
          let n = perDay; while (n > 0) { if (rnd() < Math.min(1, n)) { const v = Math.round(lo + rnd() * rnd() * (hi - lo)); const note = pickOf(notes); const usd = /Uber|Amazon/.test(note); L.addTx({ type: 'expense', amount: usd ? toMinor(Math.max(6, Math.round(v / 7)), 'USD') : toMinor(v, 'CNY'), currency: usd ? 'USD' : 'CNY', category: cat, account: usd ? '美元卡' : acc, date, time: pad(8 + Math.floor(rnd() * 14)) + ':' + pad(Math.floor(rnd() * 60)), note, rawText: note + ' ' + (usd ? Math.max(6, Math.round(v / 7)) + ' 刀' : v), source: rnd() > 0.2 ? 'bot' : 'web' }, rnd() > 0.2 ? 'bot' : 'web'); } n -= 1; }
        }
      }
    }
    L.addTx({ type: 'transfer', amount: toMinor(2500, 'CNY'), account: '银行卡', toAccount: '信用卡', date: ym + '-' + pad(Math.min(10, +today.slice(8))), note: '还信用卡' }, 'bot');
    L.saveAccount(Object.assign({}, L.findAccount('银行卡'), { openingBalance: toMinor(18000, 'CNY') }));
    L.saveAccount(Object.assign({}, L.findAccount('支付宝'), { openingBalance: toMinor(3000, 'CNY') }));
    L.saveAccount(Object.assign({}, L.findAccount('微信'), { openingBalance: toMinor(2400, 'CNY') }));
    L.saveAccount(Object.assign({}, L.findAccount('美元卡'), { openingBalance: toMinor(1500, 'USD') }));
    L.saveRecurring({ type: 'expense', amountValue: 3200, currency: 'CNY', category: '住房', account: '银行卡', note: '房租', rule: { freq: 'monthly', day: 1 }, nextDate: addMonths(ym, 1) + '-01' });
    L.saveRecurring({ type: 'expense', amountValue: 20, currency: 'USD', category: '订阅和软件', account: '美元卡', note: 'Claude 会员', rule: { freq: 'monthly', day: 8 }, nextDate: (+today.slice(8) < 8 ? ym : addMonths(ym, 1)) + '-08', autoConfirm: true });
    L.saveRecurring({ type: 'expense', amountValue: 59, currency: 'CNY', category: '住房', account: '支付宝', note: '话费', rule: { freq: 'monthly', day: Math.min(28, +today.slice(8) + 3) } });
    // 两笔我拿不准的
    L.quickAdd('昨天 闲鱼卖了个二手键盘 150', 'bot');
    L.quickAdd('给小王 200', 'bot');
    L.s.changes = []; L.s.seq.changes = 0;
    return L.s;
  }

  return { VERSION, CARD_PATTERNS, TZ, CUR, DEFAULT_FX, ACCOUNT_KINDS, COLORS, pad, addDays, addMonths, daysInMonth, diffDays, weekday, isYmd, isYm, isHM, nowIn, dayLabel, WD,
    toMinor, fromMinor, fmtMoney, decOf, Ledger, seedState, emptyState, demoState, splitEntries, parseCSV };
});
