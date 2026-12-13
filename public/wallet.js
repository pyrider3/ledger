/* 记账 · 账户页（L1212-9）
   参考一个名片夹 app：每个账户是一张实物卡片。换排列、点开详情时都是卡片自己飞过去，页面从不跳。
   四种排列：钱包叠放 / 3D 转轮 / 摊开在桌面 / 大卡列表；右侧按类型的索引；底部「全部 / 资产 / 负债」筛选。
   动效关掉时：卡片直接到位，点卡直接出详情，没有飞行和模糊。 */
window.WalletPage = function (X) {
  'use strict';
  const { C, M, I, esc } = X;
  const $ = (s, r) => (r || document).querySelector(s);
  const R = (a, b, x) => Math.max(a, Math.min(b, x));
  const KN = Object.assign({}, C.ACCOUNT_KINDS), KS = { debit: '借', credit: '信', wallet: '钱', cash: '现', crypto: '币', other: '其' };
  const KORDER = ['debit', 'credit', 'wallet', 'cash', 'crypto', 'other'];
  const LAYOUTS = [
    ['wallet', '钱包叠放', '<rect x="4" y="9" width="16" height="11" rx="2.5"/><path d="M6 6.5h12M8 4h8"/>'],
    ['wheel', '3D 转轮', '<path d="M7 4.5h10M5 9.5h14M7 14.5h10M9 19.5h6"/>'],
    ['pile', '摊开', '<rect x="3.5" y="5" width="11" height="8" rx="2" transform="rotate(-12 9 9)"/><rect x="9.5" y="11" width="11" height="8" rx="2" transform="rotate(10 15 15)"/>'],
    ['list', '大卡列表', '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/>'],
  ];
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  let root = null, sc, stage, sp, fly, dt, ix, hd, pill;
  let cards = [], order = [], layout = LAYOUTS.some((l) => l[0] === lsGet('ledger_wlayout', '')) ? lsGet('ledger_wlayout', '') : 'wallet', filter = 'all';
  let lastDs = 0, W = 0, H = 0, VH = 0, HT = 0, CX = 16, morphAt = 0, open = null, vel = 0, str = 0, lastSt = 0, running = false, isOpen = false, netV = 0, fromHome = false;
  const anim = () => M.on();

  /* ---------- 一张卡 ---------- */
  const isDebt = (a) => a.kind === 'credit' || a.balance < 0;
  function balHTML(a) {
    const d = C.fmtMoney(a.balance, a.currency), m = d.match(/^(.*?)(\.\d+)$/);
    return m ? esc(m[1]) + '<i>' + esc(m[2]) + '</i>' : esc(d);
  }
  // 卡面：花纹空着就跟账户类型走；有背景图时默认不要花纹、用浅色字
  const KP = { debit: 'arc', credit: 'stripe', wallet: 'dots', cash: 'wave', crypto: 'grid', other: 'check' };
  const cardPat = (a) => a.cardPattern || (a.cardImage ? 'none' : KP[a.kind] || 'check');
  const cardInk = (a) => a.cardInk || (a.cardImage ? 'light' : 'dark');
  const cardClass = (a) => 'wcd k-' + a.kind + ' pp-' + cardPat(a) + (cardInk(a) === 'light' ? ' ink-l' : '') + (a.cardImage ? ' has-img' : '') + (a.cardMode ? ' ph' : '');
  const cardStyle = (a) => '--c:' + I.pastel(a.color) + (a.cardImage ? ';--img:url(&quot;' + esc(a.cardImage) + '&quot;)' : '');
  function paint(el, a) {
    el.className = cardClass(a); el.style.setProperty('--c', I.pastel(a.color));
    if (a.cardImage) el.style.setProperty('--img', 'url("' + a.cardImage + '")'); else el.style.removeProperty('--img');
    el.innerHTML = cardInner(a);
  }
  function cardInner(a) {
    // 纯图片：照片原样显示，卡上什么都不叠；photo-bal 在右上角留一个很小的余额
    if (a.cardMode) return a.cardMode === 'photo-bal' ? '<span class="phb">' + balHTML(a) + '</span>' : '';
    const ct = [...String(a.cardText || '')].slice(0, 3);
    const g = a.cardNoText ? '' : ct.length ? '<b class="g t' + ct.length + '">' + esc(ct.join('')) + '</b>' : a.avatar ? '<img class="gi" src="' + esc(a.avatar) + '" alt="">' : '<b class="g' + (a.emoji ? ' em' : '') + '">' + esc(a.emoji || (a.name || '?').slice(0, 1)) + '</b>';
    const al = (a.aliases || []).slice(0, 3);
    return '<div class="pt"></div>' + g
      + '<div class="tp"><span class="nm">' + esc(a.name) + '<small>' + esc(KN[a.kind] || '') + ' · ' + esc(a.currency) + '</small></span><span class="bl">' + balHTML(a) + '</span></div>'
      + '<div class="bt"><span class="al">' + (al.length ? esc(al.join(' · ')) : '&nbsp;') + '</span><span class="kd">' + esc(KN[a.kind] || '账户') + '</span></div>';
  }
  function makeCard(a) {
    const el = document.createElement('div');
    paint(el, a);
    el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0'); el.setAttribute('aria-label', a.name + ' ' + C.fmtMoney(a.balance, a.currency));
    const c = { a, el, c: { x: CX, y: VH + 40, s: 1, rx: 0, ry: 0, rz: 0, o: 0, z: 0, ps: 1 }, v: { x: 0, y: 0, s: 0, rx: 0, ry: 0, rz: 0, o: 0 }, pr: 1, pile: null, drag: false, back: false };
    bindCard(c);
    stage.appendChild(el);
    return c;
  }
  function sortList(list) { return list.slice().sort((p, q) => KORDER.indexOf(p.kind) - KORDER.indexOf(q.kind) || p.sort - q.sort || p.id - q.id); }
  function sync() {
    const list = sortList(X.list()), seen = new Set();
    list.forEach((a) => {
      seen.add(a.id);
      const c = cards.find((x) => x.a.id === a.id);
      if (c) { c.a = a; paint(c.el, a); }
      else { const n = makeCard(a); cards.push(n); order.push(n); if (W) scatterOne(n); }
    });
    cards.filter((c) => !seen.has(c.a.id)).forEach((c) => { c.el.remove(); if (open === c) closeCard(true); });
    cards = list.map((a) => cards.find((c) => c.a.id === a.id));
    order = order.filter((c) => seen.has(c.a.id));
  }
  const vis = () => cards.filter((c) => filter === 'all' || (filter === 'debt' ? isDebt(c.a) : !isDebt(c.a)));

  /* ---------- 尺寸和排列 ---------- */
  let rs = 1; const rnd = () => { rs = (rs * 16807) % 2147483647; return rs / 2147483647; };
  function scatterOne(c) { c.pile = { x: CX + (rnd() - 0.5) * W * 0.55 + W * 0.04, y: HT + 30 + rnd() * Math.max(40, VH - HT - H * 0.62 - 170), rz: (rnd() - 0.5) * 46 }; }
  function scatter() { rs = Math.floor(Math.random() * 1e6) + 1; cards.forEach(scatterOne); }
  function size() {
    VH = root.clientHeight; const vw = root.clientWidth;
    W = Math.min(vw - 32, 440); CX = Math.round((vw - W) / 2); H = Math.round(W / 1.586);
    HT = hd.offsetHeight - 6;
    root.style.setProperty('--W', W + 'px'); root.style.setProperty('--H', H + 'px');
    if (cards.some((c) => !c.pile)) scatter();
    content(); thumbs();
  }
  const P = () => Math.round(H * 0.31), STEP = 110;
  function content() {
    const n = vis().length; let h = VH;
    if (layout === 'wallet') h = HT + 8 + Math.max(0, n - 1) * P() + H + 130;
    if (layout === 'list') h = HT + 8 + n * (H + 14) + 120;
    if (layout === 'wheel') h = VH + Math.max(0, n - 1) * STEP;
    h = Math.max(h, VH);
    sc.classList.toggle('snap', layout === 'wheel');
    sp.innerHTML = layout === 'wheel' ? Array.from({ length: n }, (_, i) => '<i style="height:' + (i < n - 1 ? STEP : VH) + 'px"></i>').join('') : '';
    sp.style.marginTop = -VH + 'px'; sp.style.height = h + 'px';
    root.classList.toggle('pile', layout === 'pile');
    ix.classList.toggle('off', !(layout === 'wallet' || layout === 'list') || n < 2);
    drawIx();
  }
  function targets(st) {
    const v = vis(), T = new Map();
    v.forEach((c, j) => {
      let t;
      if (layout === 'wallet' || layout === 'list') {
        const p = layout === 'wallet' ? P() : H + 14, jt = st / p;
        let y = HT + 8 + j * p - st + (j - jt) * (layout === 'wallet' ? str : str * 0.4);
        let s = 1, o = 1;
        if (y < HT) { const dp = (HT - y) / p * (layout === 'wallet' ? 1 : 3); y = HT - Math.min(dp, 3) * 7; s = 1 - Math.min(dp, 3) * 0.04; o = dp > 3.3 ? 0 : 1; }
        t = { x: CX, y, s, rx: 0, ry: 0, rz: 0, o, z: j + 1 };
      } else if (layout === 'wheel') {
        const f = st / STEP, d = j - f, ad = Math.abs(d), cy = HT + (VH - HT - 110) / 2 - H / 2;
        t = { x: CX + d * 10, y: cy + Math.sign(d) * (1 - Math.exp(-ad * 0.8)) * (VH * 0.36), s: 1 - Math.min(ad, 3.2) * 0.1, rx: R(-62, 62, -d * 24), ry: d * 7, rz: -d * 2.5, o: ad > 3.4 ? 0 : 1, z: Math.round(100 - ad * 10) };
      } else {
        const p = c.pile; t = { x: p.x, y: p.y, s: 0.64, rx: 0, ry: 0, rz: p.rz, o: 1, z: order.indexOf(c) + 1 };
      }
      T.set(c, t);
    });
    cards.forEach((c) => { if (!T.has(c)) T.set(c, Object.assign({}, c.c, { s: c.c.s * 0.6, o: 0, z: 0 })); });
    return T;
  }
  const K = ['x', 'y', 's', 'rx', 'ry', 'rz', 'o'];
  function frame(now) {
    if (!running) return;
    const st = sc.scrollTop;
    vel = vel * 0.8 + (st - lastSt) * 0.2; lastSt = st;
    str += (R(0, 26, Math.abs(vel) * 2.2) - str) * 0.18;
    if (!anim()) str = 0;
    const T = targets(st), mo = now - morphAt < 900;
    const ds = open ? dt.scrollTop : 0, dd = ds - lastDs; lastDs = ds;
    const topY = detailTop - ds; // 详情页上下滑时，卡片跟着内容一起走
    cards.forEach((c) => {
      let t = T.get(c);
      if (c === open) t = { x: CX, y: topY, s: 1, rx: 0, ry: 0, rz: 0, o: 1, z: 999 };
      if (c.drag) t = Object.assign({}, t, { x: c.pile.x, y: c.pile.y, rz: c.pile.rz, s: 0.7 });
      if (c === open && dd) c.c.y -= dd; // 跟手：滚多少挪多少，不等弹簧
      const spring = anim() && (mo || c === open || c.back || c.drag);
      K.forEach((k) => {
        if (spring) { c.v[k] = (c.v[k] + (t[k] - c.c[k]) * (k === 'o' ? 0.2 : 0.11)) * 0.74; c.c[k] += c.v[k]; }
        else { c.c[k] = t[k]; c.v[k] = 0; }
      });
      c.c.z = t.z;
      c.c.ps += (c.pr - c.c.ps) * 0.35;
      const s = c.c.s * c.c.ps;
      c.el.style.transform = 'translate3d(' + c.c.x.toFixed(2) + 'px,' + c.c.y.toFixed(2) + 'px,0) perspective(1100px) rotateX(' + c.c.rx.toFixed(2) + 'deg) rotateY(' + c.c.ry.toFixed(2) + 'deg) rotateZ(' + c.c.rz.toFixed(2) + 'deg) scale(' + s.toFixed(4) + ')';
      c.el.style.opacity = R(0, 1, c.c.o).toFixed(3);
      c.el.style.zIndex = c.c.z;
      c.el.style.pointerEvents = t.o < 0.5 ? 'none' : '';
      if (c.back) {
        // 飞回时，按它落位后的层级把压在它上面的卡「挡住」的部分裁掉，落位那一下就不会有卡突然跳到上面
        let cut = H; const top = c.c.y + H / 2 * (1 - s);
        cards.forEach((n) => {
          if (n === c || n.back || n === open || n.c.o < 0.5 || n.c.z <= t.z) return;
          const nt = n.c.y + H / 2 * (1 - n.c.s * n.c.ps);
          if (nt > top && Math.abs(n.c.x - c.c.x) < W * 0.9) cut = Math.min(cut, (nt - top) / s);
        });
        c.el.style.clipPath = cut < H ? 'inset(0 0 ' + Math.max(0, H - cut).toFixed(1) + 'px 0 round 18px 18px 0 0)' : '';
        if (!anim() || (Math.abs(c.c.y - t.y) < 0.6 && Math.abs(c.v.y) < 0.3 && Math.abs(c.c.x - t.x) < 0.6) || now - c.backAt > 1400) { c.back = false; c.el.style.clipPath = ''; stage.appendChild(c.el); }
      }
    });
    if (layout === 'wallet' || layout === 'list') curIx(st);
    requestAnimationFrame(frame);
  }

  /* ---------- 换排列、筛选、合计 ---------- */
  function thumbs() {
    $$('.wsw button').forEach((b, i) => { const on = b.dataset.l === layout; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); if (on) $('.wsw .th', root).style.transform = 'translateX(' + i * 36 + 'px)'; });
    $$('.wpill button').forEach((b) => { const on = b.dataset.f === filter; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); if (on) { const th = $('.wpill .th', root); th.style.width = b.offsetWidth + 'px'; th.style.transform = 'translateX(' + b.offsetLeft + 'px)'; } });
  }
  const $$ = (s) => Array.from(root.querySelectorAll(s));
  function setLayout(l) {
    if (l === layout) return;
    layout = l; lsSet('ledger_wlayout', l); morphAt = performance.now(); X.haptic(6);
    if (l === 'pile') scatter();
    thumbs(); content(); sc.scrollTop = 0; lastSt = 0;
  }
  function setFilter(f) { if (f === filter) return; filter = f; morphAt = performance.now(); X.haptic(6); thumbs(); content(); sc.scrollTop = 0; net(); }
  function roll(el, from, to, ms, fmt) {
    if (!anim()) { el.textContent = fmt(to); return; }
    const t0 = performance.now();
    const go = (n) => { const p = R(0, 1, (n - t0) / ms), e = 1 - Math.pow(1 - p, 4); el.textContent = fmt(from + (to - from) * e); if (p < 1 && isOpen) requestAnimationFrame(go); else el.textContent = fmt(to); };
    requestAnimationFrame(go);
  }
  function net() {
    const v = vis().reduce((s, c) => s + c.a.mainBalance, 0);
    roll($('.wnet b', root), netV, v, 900, (x) => X.fmtMain(Math.round(x)));
    netV = v;
    $('.wnet small', root).textContent = { all: '净资产 · ' + cards.length + ' 个账户', asset: '资产合计', debt: '负债合计' }[filter];
  }

  /* ---------- 右侧类型索引 ---------- */
  let ixKinds = [], ixOn = '';
  function drawIx() { ixKinds = [...new Set(vis().map((c) => c.a.kind))]; ix.innerHTML = ixKinds.map((k) => '<span data-k="' + k + '">' + (KS[k] || '其') + '</span>').join(''); ixOn = ''; }
  function curIx(st) {
    const v = vis(); if (!v.length) return;
    const p = layout === 'wallet' ? P() : H + 14, j = R(0, v.length - 1, Math.round(st / p)), k = v[j].a.kind;
    if (k !== ixOn) { ixOn = k; Array.from(ix.children).forEach((s) => s.classList.toggle('on', s.dataset.k === k)); }
  }
  function jump(k) { const v = vis(), j = v.findIndex((c) => c.a.kind === k); if (j < 0) return; const p = layout === 'wallet' ? P() : H + 14; if (k !== ixOn) X.haptic(4); sc.scrollTop = j * p; }

  /* ---------- 点卡、拖卡、甩卡 ---------- */
  function bindCard(c) {
    const el = c.el; let sx = null, sy, t0, moved, lx, ly, lt, vx, vy;
    el.addEventListener('pointerdown', (e) => {
      if (open) return; sx = lx = e.clientX; sy = ly = e.clientY; t0 = lt = performance.now(); moved = false; vx = vy = 0; c.pr = 0.965;
      if (layout === 'pile') { try { el.setPointerCapture(e.pointerId); } catch (x) {} order = order.filter((x) => x !== c).concat(c); c.drag = true; }
    });
    el.addEventListener('pointermove', (e) => {
      if (sx == null) return;
      if (Math.hypot(e.clientX - sx, e.clientY - sy) > 8) { moved = true; c.pr = 1; }
      if (layout === 'pile' && c.drag) { const n = performance.now(), d = Math.max(1, n - lt); vx = (e.clientX - lx) / d * 16; vy = (e.clientY - ly) / d * 16; c.pile.x += e.clientX - lx; c.pile.y += e.clientY - ly; c.pile.rz += (e.clientX - lx) * 0.08; lx = e.clientX; ly = e.clientY; lt = n; }
    });
    const up = (e) => {
      if (sx == null) return; c.pr = 1;
      if (layout === 'pile' && c.drag) { c.drag = false; morphAt = performance.now() - 300; if (moved) fling(c, vx, vy); else c.pile.rz *= 0.4; }
      if (!moved && e.type === 'pointerup' && performance.now() - t0 < 500) openCard(c);
      sx = null;
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', () => { c.pr = 1; });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCard(c); } });
  }
  function fling(c, vx, vy) {
    if (!anim()) return;
    const p = c.pile, minX = CX - W * 0.12, maxX = CX + W * 0.36, minY = HT, maxY = VH - H * 0.62 - 110;
    const go = () => {
      vx *= 0.93; vy *= 0.93; p.x += vx; p.y += vy; p.rz += vx * 0.15;
      if (p.x < minX) { p.x = minX; vx = -vx * 0.6; } if (p.x > maxX) { p.x = maxX; vx = -vx * 0.6; }
      if (p.y < minY) { p.y = minY; vy = -vy * 0.6; } if (p.y > maxY) { p.y = maxY; vy = -vy * 0.6; }
      morphAt = performance.now() - 500; if (Math.hypot(vx, vy) > 0.3 && running) requestAnimationFrame(go);
    };
    go(); X.haptic(5);
  }

  /* ---------- 卡片飞进详情 ---------- */
  let dtSeq = 0, detailTop = 66;
  async function openCard(c) {
    open = c; X.haptic(8); fly.appendChild(c.el); morphAt = performance.now(); lastDs = 0;
    if (layout === 'wheel') { const j = vis().indexOf(c); if (j >= 0) { sc.scrollTop = j * STEP; lastSt = sc.scrollTop; } } // 转轮：回来时它在正中间、最上层
    { const bk = $('.wdbk', root); detailTop = bk.offsetTop + bk.offsetHeight + 12; } // 返回按钮下面（已算上刘海）。用布局位置算：不受详情滚动、编辑页推入时的位移缩放影响
    const a = c.a, seq = ++dtSeq, ym = X.month();
    $('.win', root).innerHTML = '<h2>' + esc(a.name) + '</h2><div class="sub">' + esc(KN[a.kind] || '') + ' · ' + esc(a.currency) + '</div><div class="bal" id="wbal"></div>'
      + '<div class="acts"><button type="button" data-w="add">' + I.svg('plus') + '记一笔</button><button type="button" data-w="tr">' + I.svg('transfer') + '转账</button><button type="button" data-w="list">' + I.svg('inbox') + '看流水</button></div>'
      + '<div class="two"><div class="gi"><small>本月流入</small><b id="win">…</b></div><div><small>本月流出</small><b id="wout">…</b></div></div>'
      + '<div class="lab">最近</div><div class="tx" id="wtx"><div class="empty">读取中…</div></div>'
      + '<div class="lab">对 Claude 说时认得的叫法</div><div class="chips">' + ((a.aliases || []).length ? a.aliases.map((x) => '<span>' + esc(x) + '</span>').join('') : '<span class="no">还没有别名</span>') + '</div>'
      + '<button type="button" class="wedit" data-w="edit">' + I.svg('settings') + '编辑账户<small>名称、卡面、头像、别名、期初余额</small></button>';
    Array.from($('.win', root).children).forEach((x, i) => { x.style.transitionDelay = anim() ? (120 + i * 45) + 'ms' : '0ms'; });
    dt.scrollTop = 0; dt.classList.add('on'); root.classList.add('detail');
    roll($('#wbal', root), 0, a.balance, 1000, (x) => C.fmtMoney(x === a.balance ? x : Math.round(x), a.currency));
    try {
      const r = await X.tx({ accountId: a.id, month: ym });
      if (seq !== dtSeq || open !== c) return;
      let inn = 0, out = 0;
      r.items.forEach((t) => {
        const m = t.currency === a.currency ? t.amount : null; if (m == null) return;
        if (t.type === 'income' || (t.type === 'transfer' && t.toAccountId === a.id)) inn += m;
        else if (t.type === 'expense' || (t.type === 'transfer' && t.accountId === a.id)) out += m;
      });
      $('#win', root).textContent = C.fmtMoney(inn, a.currency, { short: true }); $('#wout', root).textContent = C.fmtMoney(out, a.currency, { short: true });
      const recent = await X.tx({ accountId: a.id });
      if (seq !== dtSeq || open !== c) return;
      $('#wtx', root).innerHTML = recent.items.length ? recent.items.slice(0, 6).map(X.rowHTML).join('') : '<div class="empty">这个账户还没有流水</div>';
    } catch (e) { const w = $('#wtx', root); if (w) w.innerHTML = '<div class="empty">读不到：' + esc(e.message) + '</div>'; }
  }
  function closeCard(silent) {
    if (!open) return;
    if (fromHome && !silent) { fromHome = false; close(); return; } // 从主页钱包点进来的：返回直接回主页
    const c = open; open = null; c.back = true; c.backAt = performance.now(); morphAt = performance.now(); if (!silent) X.haptic(5);
    Array.from($('.win', root).children).forEach((x) => { x.style.transitionDelay = '0ms'; });
    dt.classList.remove('on'); root.classList.remove('detail'); content();
  }

  /* ---------- 搭页面 ---------- */
  function build() {
    root = document.createElement('div');
    root.className = 'wal'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', '账户');
    root.innerHTML = '<div class="wsc"><div class="wst"></div><div class="wsp"></div></div>'
      + '<div class="whd"><div class="whr"><button type="button" class="wbk" aria-label="返回">‹</button><h1>账户</h1>'
      + '<div class="wsw"><span class="th"></span>' + LAYOUTS.map(([k, n, p]) => '<button type="button" data-l="' + k + '" aria-label="' + n + '" title="' + n + '"><svg viewBox="0 0 24 24">' + p + '</svg></button>').join('') + '</div>'
      + '<button type="button" class="wadd" aria-label="新建账户">' + I.svg('plus') + '</button></div>'
      + '<div class="wnet"><b>¥0</b><small>净资产</small></div></div>'
      + '<div class="wix off"></div>'
      + '<div class="wpill"><span class="th"></span><button type="button" data-f="all">全部</button><button type="button" data-f="asset">资产</button><button type="button" data-f="debt">负债</button></div>'
      + '<div class="wdt"><button type="button" class="wdbk" aria-label="返回账户">‹</button><div class="win"></div></div>'
      + '<div class="wfly"></div>';
    document.body.appendChild(root);
    sc = $('.wsc', root); stage = $('.wst', root); sp = $('.wsp', root); fly = $('.wfly', root); dt = $('.wdt', root); ix = $('.wix', root); hd = $('.whd', root); pill = $('.wpill', root);
    $('.wbk', root).onclick = () => close();
    $('.wadd', root).onclick = () => X.editAccount(null);
    $('.wsw', root).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { closeCard(); setLayout(b.dataset.l); } });
    pill.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setFilter(b.dataset.f); });
    $('.wdbk', root).onclick = () => closeCard();
    dt.addEventListener('click', (e) => {
      const w = e.target.closest('[data-w]'), a = open && open.a; if (!a) return;
      if (w) {
        const k = w.dataset.w; X.haptic(6);
        if (k === 'add') X.openQuick(' ' + a.name);
        else if (k === 'tr') X.openQuick('从' + a.name + '转到');
        else if (k === 'list') X.openList({ title: a.name + ' 的流水', filter: { accountId: a.id } });
        else if (k === 'edit') X.editAccount(a.id);
        return;
      }
      const f = e.target.closest('[data-act=edit]'); if (f) X.openEdit(+f.dataset.id);
    });
    let dsx = null, dsy = 0;
    dt.addEventListener('pointerdown', (e) => { dsx = e.clientX; dsy = e.clientY; });
    dt.addEventListener('pointerup', (e) => { if (dsx != null && e.clientX - dsx > 90 && Math.abs(e.clientY - dsy) < 60) closeCard(); dsx = null; });
    ix.addEventListener('pointerdown', (e) => {
      try { ix.setPointerCapture(e.pointerId); } catch (x) {}
      const m = (ev) => { const r = ix.getBoundingClientRect(), i = R(0, ixKinds.length - 1, Math.floor((ev.clientY - r.top - 6) / 26)); jump(ixKinds[i]); };
      m(e); ix.onpointermove = m; ix.onpointerup = ix.onpointercancel = () => { ix.onpointermove = null; };
    });
    new ResizeObserver(() => { if (isOpen) size(); }).observe(root);
  }
  function onKey(e) { if (e.key === 'Escape' && !X.sheetOpen()) { if (open) closeCard(); else close(); } }
  function show(quiet) {
    if (!root) build();
    fromHome = false;
    sync();
    isOpen = true; root.classList.add('on'); document.body.classList.add('wal-open');
    size(); net(); thumbs();
    cards.forEach((c, i) => { c.c = Object.assign(c.c, { y: VH + i * 40, o: 0 }); c.v = { x: 0, y: 0, s: 0, rx: 0, ry: 0, rz: 0, o: 0 }; });
    morphAt = performance.now() + 120; sc.scrollTop = 0; lastSt = 0;
    if (anim() && !quiet) M.anim(root, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
    if (!running) { running = true; requestAnimationFrame(frame); }
    addEventListener('keydown', onKey);
    X.haptic(6);
  }
  function close() {
    if (!isOpen) return;
    if (open) closeCard(true);
    isOpen = false; document.body.classList.remove('wal-open');
    removeEventListener('keydown', onKey);
    const done = () => { if (!isOpen) { root.classList.remove('on'); running = false; cards.forEach((c) => { if (c.back) { c.back = false; c.el.style.clipPath = ''; stage.appendChild(c.el); } }); } };
    if (anim()) M.done(M.anim(root, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.97)' }], { duration: 220, easing: 'ease-in' })).then(done); else done();
  }
  // 数据变了（改了账户、记了一笔）：卡片原地更新，详情里的数字也跟着变
  function refresh() {
    if (!isOpen) return;
    sync(); content(); net();
    // 改完账户回来：详情重新铺一遍、滚回顶部，卡片直接放到顶部原位（编辑页还盖着，看不到跳动），不再从滚动后的位置慢慢弹回来
    if (open) { const c = open; open = null; dt.classList.remove('on'); fly.appendChild(c.el); openCard(c); c.c.y = detailTop; c.v.y = 0; }
  }
  // 主页钱包里点一张卡：账户页在底下铺好，那张卡从主页上的位置直接飞进详情
  function openAccount(id, rect, rot) {
    show(true);
    const c = cards.find((x) => x.a.id === id); if (!c) return;
    if (rect && anim()) { c.c = Object.assign(c.c, { x: rect.left + rect.width / 2 - W / 2, y: rect.top + rect.height / 2 - H / 2, s: rect.width / W, rz: rot || 0, rx: 0, ry: 0, o: 1 }); c.v = { x: 0, y: 0, s: 0, rx: 0, ry: 0, rz: 0, o: 0 }; }
    fromHome = true;
    openCard(c);
  }
  return { open: () => show(), close, refresh, openAccount, cardHTML: cardInner, cardClass, cardStyle, KP, sortList, get isOpen() { return isOpen; } };
};
