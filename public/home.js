/* 记账 · 主页动效（L1212-10）
   每一块都是能摸的实物：液体杯是一排弹簧、点开的卡片自己飞到顶上、钱包里的卡会探头、待确认可以甩、滚快了各块拉开再弹回。
   动效设成「减弱」时：所有弹簧直接到终点，不飞、不晃、不拉伸。 */
window.HomeFX = function (X) {
  'use strict';
  const { M, esc } = X;
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const R = (a, b, x) => Math.max(a, Math.min(b, x));
  const anim = () => M.on();
  class Sp {
    constructor(x) { this.x = x; this.t = x; this.v = 0; }
    step(k, d) { if (!anim()) { this.x = this.t; this.v = 0; return this.x; } this.v = (this.v + (this.t - this.x) * (k || 0.12)) * (d || 0.74); this.x += this.v; return this.x; }
    snap(x) { this.x = this.t = x; this.v = 0; }
    rest(e) { e = e || 0.05; return Math.abs(this.t - this.x) < e && Math.abs(this.v) < e; }
  }

  // 不过冲的补间：钱包的展开/收起用它，0→1 一次到位，不弹
  class Tw {
    constructor(x) { this.x = x; this.t = x; this.f = x; this.t0 = 0; }
    set(t, dur) { if (t === this.t) return; this.f = this.x; this.t = t; this.t0 = performance.now(); this.dur = dur; }
    step() { if (!anim()) { this.x = this.t; return this.x; } const p = Math.min(1, (performance.now() - this.t0) / (this.dur || 400)), q = 1 - Math.pow(1 - p, 3); this.x = this.f + (this.t - this.f) * q; return this.x; }
    rest() { return this.x === this.t; }
  }

  /* ---------- 一个共用的逐帧循环：有活才跑，没活就停 ---------- */
  const tasks = new Set(); let raf = 0;
  function loop(now) { raf = 0; tasks.forEach((f) => { if (f(now) === false) tasks.delete(f); }); if (tasks.size) raf = requestAnimationFrame(loop); }
  function run(f) { tasks.add(f); if (!raf) raf = requestAnimationFrame(loop); }

  /* ---------- A 液体杯：液面是一排弹簧，跟着杯子的倾斜和手指晃 ---------- */
  class Liquid {
    constructor() { this.N = 30; this.h = new Float32Array(this.N); this.v = new Float32Array(this.N); this.level = new Sp(0); this.ang = new Sp(0); this.tilt = new Sp(0); this.shift = new Sp(0); this.press = new Sp(1); this.drops = []; this.parts = []; this.stream = 0; this.W = 0; this.H = 0; this.color = '#ffd43b'; this.ext = 0; this.vis = true; this.calm = 0; }
    bind(card) {
      this.card = card; this.cv = $('canvas', card); this.cx = this.cv.getContext('2d'); this.t2 = $('.t2', card); this.clip = ''; this.W = 0;
      if (this.io) this.io.disconnect();
      if (window.IntersectionObserver) { this.io = new IntersectionObserver((es) => { this.vis = es[0].isIntersecting; if (this.vis) this.wake(); }); this.io.observe(card); }
      this.wake();
    }
    wake() { this.calm = 0; if (!this.running) { this.running = true; run((n) => this.tick(n)); } }
    kick(fx, a) { const i = R(0, this.N - 1, Math.round(fx * (this.N - 1))); for (let k = -2; k <= 2; k++) { const j = i + k; if (j >= 0 && j < this.N) this.v[j] += a * (1 - Math.abs(k) * 0.3); } this.wake(); }
    slosh(a) { for (let i = 0; i < this.N; i++) this.v[i] += a * (i / (this.N - 1) - 0.5) * 2; this.wake(); }
    drop(fx) { if (!anim()) return; this.drops.push({ x: fx, y: -14, vy: 2 }); this.wake(); }
    tick(now) {
      const c = this.card;
      if (!c || !c.isConnected) { this.running = false; return false; }
      if (document.hidden || (!this.vis && !c.classList.contains('flying'))) { this.running = false; return false; }
      this.step(now / 1000);
      // 减弱动效：画一帧就停；平时液面一直有一点点起伏
      if (!anim() && this.level.rest(0.001)) { this.running = false; return false; }
    }
    surfY(i, t) {
      const x = i / (this.N - 1) * this.W, wob = anim() ? Math.sin(t * 1.7 + i * 0.55) * 1.4 + Math.sin(t * 1.1 - i * 0.31) * 1.1 : 0;
      return this.base + (x - this.W / 2) * Math.tan(this.ang.x * Math.PI / 180) + this.h[i] + wob;
    }
    step(t) {
      const c = this.card, W = c.clientWidth, H = c.clientHeight; if (!W) return;
      if (W !== this.W || H !== this.H) { const d = Math.min(2, devicePixelRatio || 1); this.cv.width = W * d; this.cv.height = H * d; this.cx.setTransform(d, 0, 0, d, 0, 0); this.W = W; this.H = H; }
      this.level.step(0.045, 0.86); this.tilt.step(0.14, 0.7); this.shift.step(0.14, 0.7); this.press.step(0.3, 0.6);
      const pa = this.ang.x; this.ang.t = -this.tilt.x * 1.1 + this.ext; this.ang.step(0.05, 0.9);
      const da = this.ang.x - pa; if (Math.abs(da) > 0.01) this.slosh(da * -1.4);
      if (!c.classList.contains('flying')) c.style.transform = anim() && (Math.abs(this.shift.x) > 0.01 || Math.abs(this.tilt.x) > 0.001 || Math.abs(this.press.x - 1) > 0.0005) ? 'translateX(' + this.shift.x.toFixed(2) + 'px) rotate(' + this.tilt.x.toFixed(3) + 'deg) scale(' + this.press.x.toFixed(4) + ')' : '';
      const N = this.N, h = this.h, v = this.v;
      if (anim()) {
        for (let i = 0; i < N; i++) { v[i] += -h[i] * 0.025; v[i] *= 0.982; }
        for (let p = 0; p < 2; p++) for (let i = 1; i < N; i++) { const d = (h[i - 1] - h[i]) * 0.12; v[i] += d; v[i - 1] -= d; }
        for (let i = 0; i < N; i++) { h[i] += v[i]; h[i] = R(-40, 40, h[i]); }
      } else { h.fill(0); v.fill(0); }
      const lv = this.level.x, top = c.classList.contains('flying') ? 14 : 16; this.base = lv <= 0.001 ? H + 30 : top + (1 - lv) * (H - top - 6);
      const cx = this.cx; cx.clearRect(0, 0, W, H); cx.fillStyle = this.color;
      if (this.stream > 0) { const sx = W * 0.72; cx.globalAlpha = Math.min(1, this.stream); cx.fillRect(sx - 5, 0, 10, Math.min(H, this.base)); cx.globalAlpha = 1; this.kick(0.72, 0.9 * this.stream); if (Math.random() < 0.5) this.parts.push({ x: sx + (Math.random() - 0.5) * 8, y: Math.min(H, this.base), vx: (Math.random() - 0.5) * 4, vy: -2 - Math.random() * 4, r: 2 + Math.random() * 3 }); }
      const ys = []; for (let i = 0; i < N; i++) ys.push(this.surfY(i, t));
      const path = (off) => { cx.beginPath(); cx.moveTo(0, ys[0] + off); for (let i = 1; i < N; i++) { const x0 = (i - 1) / (N - 1) * W, x1 = i / (N - 1) * W, xm = (x0 + x1) / 2; cx.quadraticCurveTo(x0, ys[i - 1] + off, xm, (ys[i - 1] + ys[i]) / 2 + off); } cx.lineTo(W, ys[N - 1] + off); cx.lineTo(W, H + 40); cx.lineTo(0, H + 40); cx.closePath(); };
      cx.globalAlpha = 0.45; path(-6 + (anim() ? Math.sin(t * 1.3) * 2 : 0)); cx.fill(); cx.globalAlpha = 1; path(0); cx.fill();
      for (const d of this.drops) {
        d.vy += 0.55; d.y += d.vy; const i = Math.round(d.x * (N - 1)), sy = ys[i];
        cx.beginPath(); cx.ellipse(d.x * W, d.y, 6, 8 + Math.min(6, d.vy * 0.4), 0, 0, 7); cx.fill();
        if (d.y >= sy && !d.hit) { d.hit = 1; this.kick(d.x, -9); for (let k = 0; k < 9; k++) this.parts.push({ x: d.x * W, y: sy, vx: (Math.random() - 0.5) * 6, vy: -3 - Math.random() * 5, r: 1.5 + Math.random() * 3 }); M.haptic(6); }
      }
      this.drops = this.drops.filter((d) => !d.hit && d.y < H + 20);
      for (const p of this.parts) { p.vy += 0.35; p.x += p.vx; p.y += p.vy; cx.globalAlpha = 0.9; cx.beginPath(); cx.arc(p.x, p.y, p.r, 0, 7); cx.fill(); }
      cx.globalAlpha = 1;
      this.parts = this.parts.filter((p) => { const i = R(0, N - 1, Math.round(p.x / W * (N - 1))); return !(p.vy > 0 && p.y > ys[i]) && p.y < H + 10; });
      // 液面以下的字换成深色
      let cp = 'polygon(';
      for (let i = 0; i < N; i += 3) cp += (i / (N - 1) * W).toFixed(0) + 'px ' + ys[i].toFixed(0) + 'px,';
      cp += W + 'px ' + ys[N - 1].toFixed(0) + 'px,' + W + 'px ' + H + 'px,0px ' + H + 'px)';
      if (cp !== this.clip) { this.t2.style.clipPath = cp; this.t2.style.webkitClipPath = cp; this.clip = cp; }
    }
  }
  const LQ = new Liquid();
  // 每次主页重画都换一个新的杯子元素，液体本身（水位、波）接着用，所以记一笔时是从原来的水位落下去
  function mountLiquid(el, o) {
    if (!el) return;
    const first = !LQ.card;
    LQ.bind(el);
    LQ.color = o.over ? '#ff8f86' : '#ffd43b';
    if (first || !anim()) LQ.level.snap(o.first && anim() ? 0 : o.level);
    LQ.level.t = o.level;
    let sx = null, sy, drag = false, t0, lx, lt, vx = 0;
    el.addEventListener('pointerdown', (e) => { if (FL || e.target.closest('button')) return; sx = lx = e.clientX; sy = e.clientY; t0 = lt = performance.now(); drag = false; vx = 0; LQ.press.t = 0.97; LQ.wake(); });
    el.addEventListener('pointermove', (e) => {
      if (sx == null || FL) return; const dx = e.clientX - sx, dy = e.clientY - sy;
      if (!drag && Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) { drag = true; LQ.press.t = 1; try { el.setPointerCapture(e.pointerId); } catch (x) {} }
      if (!drag && Math.abs(dy) > 8) { sx = null; LQ.press.t = 1; return; }
      if (drag) { const n = performance.now(); vx = (e.clientX - lx) / Math.max(1, n - lt); lx = e.clientX; lt = n; LQ.tilt.t = R(-10, 10, dx * 0.07); LQ.shift.t = dx * 0.22; LQ.kick(R(0, 1, (e.clientX - el.getBoundingClientRect().left) / el.clientWidth), vx * 1.2); }
    });
    const up = (e) => {
      if (sx == null) return; LQ.press.t = 1; LQ.tilt.t = 0; LQ.shift.t = 0; if (drag) LQ.tilt.v += vx * 1.5;
      if (!drag && e.type === 'pointerup' && performance.now() - t0 < 450) o.onTap();
      sx = null;
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); o.onTap(); } });
  }

  /* ---------- B/F/G 飞进详情：卡片自己飞到顶上变大，后面模糊，返回时飞回原处 ---------- */
  let FL = null, layer, dt, inner;
  function ensureLayer() {
    if (layer) return;
    dt = document.createElement('div'); dt.className = 'hdt'; dt.setAttribute('role', 'dialog'); dt.setAttribute('aria-modal', 'true');
    dt.innerHTML = '<button type="button" class="hbk" aria-label="返回">‹</button><div class="hin"></div>';
    layer = document.createElement('div'); layer.className = 'hfly';
    document.body.appendChild(dt); document.body.appendChild(layer);
    inner = $('.hin', dt);
    $('.hbk', dt).onclick = () => closeFly();
    let dsx = null, dsy = 0;
    dt.addEventListener('pointerdown', (e) => { dsx = e.clientX; dsy = e.clientY; });
    dt.addEventListener('pointerup', (e) => { if (dsx != null && e.clientX - dsx > 90 && Math.abs(e.clientY - dsy) < 60) closeFly(); dsx = null; });
    dt.addEventListener('click', (e) => { if (FL && FL.onClick) FL.onClick(e); });
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && FL && !X.sheetOpen()) closeFly(); });
  }
  const sat = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0;
  function flyOpen(src, o) {
    ensureLayer(); if (FL) finishFly();
    const r = src.getBoundingClientRect(); let node, ph = null;
    if (o.move) { ph = document.createElement('div'); ph.className = 'hph'; ph.style.height = r.height + 'px'; src.parentNode.insertBefore(ph, src); node = src; }
    else { node = src.cloneNode(true); node.removeAttribute('id'); src.style.visibility = 'hidden'; }
    // 整块搬过去的（杯子）：先放进飞行层，下一帧再加 flying，字号和边距才会跟着飞平滑放大，不是一下跳大
    if (o.move && anim()) requestAnimationFrame(() => requestAnimationFrame(() => { if (FL && FL.node === node && !FL.closing) node.classList.add('flying'); }));
    else node.classList.add('flying');
    node.style.translate = ''; node.style.transform = '';
    Object.assign(node.style, { position: 'absolute', left: '0', top: '0', margin: '0', right: 'auto', bottom: 'auto', flex: 'none', zIndex: '1', maxWidth: 'none' });
    layer.appendChild(node);
    const vw = document.documentElement.clientWidth, w = Math.min(vw - 32, 472), to = { x: Math.round((vw - w) / 2), y: sat() + 62, w, h: o.h };
    FL = { node, src, ph, move: o.move, x: new Sp(r.left), y: new Sp(r.top), w: new Sp(r.width), h: new Sp(r.height), rot: new Sp(o.rot || 0), closing: false, after: o.after, onClick: o.onClick };
    FL.x.t = to.x; FL.y.t = to.y; FL.w.t = to.w; FL.h.t = to.h; FL.rot.t = 0;
    inner.style.paddingTop = (to.y + to.h + 18) + 'px';
    inner.innerHTML = o.build();
    Array.from(inner.children).forEach((x, i) => { x.style.transitionDelay = anim() ? (120 + i * 40) + 'ms' : '0ms'; });
    dt.scrollTop = 0; dt.classList.add('on'); layer.classList.add('on'); document.body.classList.add('hfx-open');
    M.haptic(8);
    if (o.mount) o.mount(inner, node);
    const f = FL; run(() => stepFly(f));
  }
  function closeFly() {
    if (!FL || FL.closing) return; FL.closing = true; M.haptic(5);
    Array.from(inner.children).forEach((x) => { x.style.transitionDelay = '0ms'; });
    dt.classList.remove('on'); document.body.classList.remove('hfx-open');
    if (FL.move) FL.node.classList.remove('flying'); // 飞回去的路上就缩回原来的字号，落位时不再跳变
    if (!anim()) { finishFly(); return; }
    const f = FL; setTimeout(() => { if (FL === f) finishFly(); }, 1600); // 万一页面被切到后台、动画没跑完
  }
  function finishFly() {
    const f = FL; FL = null; if (!f) return;
    if (f.move) { if (f.ph.parentNode) { f.ph.parentNode.insertBefore(f.node, f.ph); f.ph.remove(); } else f.node.remove(); f.node.classList.remove('flying'); ['position', 'left', 'top', 'margin', 'right', 'bottom', 'flex', 'zIndex', 'width', 'height', 'transform', 'maxWidth'].forEach((k) => { f.node.style[k] = ''; }); }
    else { f.node.remove(); f.src.style.visibility = ''; }
    dt.classList.remove('on'); layer.classList.remove('on'); document.body.classList.remove('hfx-open'); inner.innerHTML = '';
    if (f.after) f.after();
    if (X.afterFly) X.afterFly();
  }
  function stepFly(f) {
    if (FL !== f) return false;
    if (f.closing) { const tg = f.ph || f.src; if (!tg.isConnected) { finishFly(); return false; } const r = tg.getBoundingClientRect(); f.x.t = r.left; f.y.t = r.top; f.w.t = r.width; f.h.t = r.height; f.rot.t = 0; }
    [f.x, f.y, f.w, f.h].forEach((s) => s.step(0.1, 0.72)); f.rot.step(0.1, 0.7);
    const n = f.node; n.style.width = f.w.x.toFixed(2) + 'px'; n.style.height = f.h.x.toFixed(2) + 'px';
    n.style.transform = 'translate3d(' + f.x.x.toFixed(2) + 'px,' + f.y.x.toFixed(2) + 'px,0) rotate(' + f.rot.x.toFixed(2) + 'deg)';
    if (f.closing && f.x.rest(0.4) && f.y.rest(0.4) && f.w.rest(0.4) && f.h.rest(0.4)) { finishFly(); return false; }
  }

  /* ---------- C 钱包收成一行：迷你卡探出钱包口，点开摊成一列 ---------- */
  let WL = null, wlOpen = false;
  function mountWallet(sec, o) {
    const st = $('.wlst', sec); if (!st) { WL = null; return; }
    const cards = $$('.wcd', st), pk = $('.pk', st), go = $('.wlgo', sec);
    const CW = st.clientWidth, CH = Math.round(CW / 1.586), n = cards.length, ms = 0.24, mw = CW * ms;
    const step = n > 1 ? Math.min(24, (CW * 0.5 - mw) / (n - 1)) : 0, fanW = mw + (n - 1) * step, fanL = CW - fanW - 4;
    st.style.setProperty('--W', CW + 'px'); st.style.setProperty('--H', CH + 'px');
    const prevE = WL ? WL.e.x : (wlOpen ? 1 : 0);
    WL = { st, pk, go, n, CW, CH, ms, step, fanW, fanL, cards: cards.map((el, i) => ({ el, i, id: +el.dataset.id, x: new Sp(0), y: new Sp(0), s: new Sp(ms), r: new Sp(0), p: new Sp(1) })), e: new Tw(prevE), hgt: new Sp(64) };
    WL.e.set(wlOpen ? 1 : 0, 420);
    const tog = () => {
      wlOpen = !wlOpen; WL.e.set(wlOpen ? 1 : 0, wlOpen ? 440 : 380); M.haptic(6);
      sec.classList.toggle('open', wlOpen); $('.wlnw', sec).setAttribute('aria-expanded', wlOpen);
      const ub = $('.wlup button', sec); if (ub) ub.tabIndex = wlOpen ? 0 : -1;
      kickW();
    };
    sec.classList.toggle('open', wlOpen); { const ub = $('.wlup button', sec); if (ub) ub.tabIndex = wlOpen ? 0 : -1; }
    pk.onclick = tog; $('.wlnw', sec).onclick = tog;
    // 摊开后顶部的「收起」：往下滚时吸在屏幕上方；收起时如果钱包已经滚出屏幕，就把页面带回钱包这里
    const up = $('.wlup button', sec);
    if (up) up.onclick = () => {
      if (!wlOpen) return; tog();
      const sc = document.getElementById('main'), r = sec.getBoundingClientRect();
      if (sc && r.top < 0) sc.scrollBy({ top: r.top - 12, behavior: M.on() ? 'smooth' : 'auto' });
    };
    WL.cards.forEach((c) => {
      c.el.addEventListener('pointerdown', () => { c.p.t = 0.96; kickW(); });
      const rel = () => { c.p.t = 1; kickW(); };
      c.el.addEventListener('pointerup', rel); c.el.addEventListener('pointercancel', rel); c.el.addEventListener('pointerleave', rel);
      c.el.addEventListener('click', () => { if (WL.e.t < 0.5) tog(); else o.onCard(c.id, c.el, c.r.x); });
      c.el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); c.el.click(); } });
    });
    stepWallet(true); kickW();
  }
  let wRun = false;
  function kickW() { if (wRun) return; wRun = true; run(() => { const busy = stepWallet(); if (!busy) { wRun = false; return false; } }); }
  function stepWallet(snap) {
    const W = WL; if (!W || !W.st.isConnected) return false;
    const e = R(0, 1, snap === true ? W.e.x : W.e.step()), n = W.n, CH = W.CH, top = 58;
    let busy = !W.e.rest(), moving = false;
    W.cards.forEach((c) => {
      const i = c.i, mid = (n - 1) / 2;
      const m = { x: W.fanL + i * W.step, y: 4 + Math.abs(i - mid), s: W.ms, r: (i - mid) * 2.5 }, x = { x: 0, y: top + i * (CH + 10), s: 1, r: 0 };
      const L = (k) => m[k] + (x[k] - m[k]) * e;
      c.x.t = L('x'); c.y.t = L('y'); c.s.t = L('s'); c.r.t = L('r');
      if (snap === true) { c.x.snap(c.x.t); c.y.snap(c.y.t); c.s.snap(c.s.t); c.r.snap(c.r.t); }
      c.x.step(0.25, 0.5); c.y.step(0.25, 0.5); c.s.step(0.25, 0.5); c.r.step(0.25, 0.5); c.p.step(0.3, 0.6); // 几乎不过冲
      if (!(c.x.rest(0.2) && c.y.rest(0.2) && c.s.rest(0.001) && c.r.rest(0.05) && c.p.rest(0.001))) { busy = true; moving = true; }
      c.el.style.transform = 'translate3d(' + c.x.x.toFixed(2) + 'px,' + c.y.x.toFixed(2) + 'px,0) rotate(' + c.r.x.toFixed(2) + 'deg) scale(' + (c.s.x * c.p.x).toFixed(4) + ')';
      c.el.style.zIndex = c.i + 1;
      c.el.tabIndex = 0;
    });
    const pc = { l: W.fanL - 10, w: W.fanW + 20, t: 28, h: 36 }, pe = { l: -6, w: W.CW + 12, t: top + n * (CH + 10), h: 44 }, P = (k) => pc[k] + (pe[k] - pc[k]) * e;
    if (n) Object.assign(W.pk.style, { left: P('l').toFixed(1) + 'px', width: P('w').toFixed(1) + 'px', top: P('t').toFixed(1) + 'px', height: P('h').toFixed(1) + 'px', borderRadius: (12 + 10 * e).toFixed(1) + 'px' });
    W.pk.hidden = !n;
    const op = R(0, 1, e * 2 - 1);
    $('.pke', W.pk).style.opacity = op.toFixed(2); $('.pkc', W.pk).style.opacity = (1 - R(0, 1, e * 3)).toFixed(2);
    W.st.style.clipPath = 'inset(-60px -60px 0 -60px)'; // 只裁底边（跟着钱包口下沿走），收的全程卡片都被皮夹自然挡住，最后一帧不会有角突然消失；左右和上方的阴影不裁
    W.pk.setAttribute('aria-label', op > 0.5 ? '收起' : '钱包，点开看卡片');
    if (W.go) { W.go.style.opacity = op.toFixed(2); W.go.style.pointerEvents = op > 0.5 ? '' : 'none'; }
    W.hgt.t = n ? 64 + (top + n * (CH + 10) + 46 - 64) * e : 52; if (snap === true) W.hgt.snap(W.hgt.t); W.hgt.snap(W.hgt.t); // 高度和钱包口用同一个进度，钱包口下沿永远在裁切线以内
    if (!W.hgt.rest(0.2)) busy = true;
    W.st.style.height = W.hgt.x.toFixed(1) + 'px';
    return busy;
  }

  /* ---------- D 待确认：右甩确认，左甩放到最后 ---------- */
  let RV = [], OUT = [], rvOrder = [];
  function orderReview(list) {
    const ids = list.map((t) => t.id);
    rvOrder = rvOrder.filter((id) => ids.includes(id)).concat(ids.filter((id) => !rvOrder.includes(id)));
    return rvOrder.map((id) => list.find((t) => t.id === id));
  }
  function mountReview(stk, o) {
    OUT.forEach((x) => x.el.remove()); OUT = [];
    if (!stk) { RV = []; return; }
    RV = $$('.rvk', stk).map((el) => mkRv(el, o));
    layoutRv(true); kickR();
  }
  function mkRv(el, o) {
    const r = { id: +el.dataset.id, el, x: new Sp(0), y: new Sp(0), s: new Sp(1), rot: new Sp(0), free: false, vx: 0, vy: 0, gone: false, drag: false };
    const st = $('.st', el);
    let sx = null, sy, lx, lt, t0, mode = 0;
    el.addEventListener('pointerdown', (e) => { if (RV[0] !== r || r.free || e.target.closest('button')) return; sx = lx = e.clientX; sy = e.clientY; t0 = lt = performance.now(); mode = 0; r.vx = 0; });
    el.addEventListener('pointermove', (e) => {
      if (sx == null) return; const dx = e.clientX - sx, dy = e.clientY - sy;
      if (!mode) { if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) { mode = 1; r.drag = true; try { el.setPointerCapture(e.pointerId); } catch (x) {} } else if (Math.abs(dy) > 10) { sx = null; return; } }
      if (mode) {
        const n = performance.now(); r.vx = (e.clientX - lx) / Math.max(1, n - lt) * 16; lx = e.clientX; lt = n; r.x.snap(dx); r.rot.snap(dx * 0.05);
        st.textContent = dx >= 0 ? '确认' : '放到最后'; st.classList.toggle('l', dx < 0); st.style.opacity = R(0, 1, Math.abs(dx) / 90); kickR();
      }
    });
    const up = (e) => {
      if (sx == null) return; const was = mode; sx = null;
      if (!was) { if (e.type === 'pointerup' && performance.now() - t0 < 450) o.onEdit(r.id); return; }
      r.drag = false; X.suppress(); const dx = r.x.x;
      if (dx > 90 || r.vx > 9) fling(r, 1, Math.max(r.vx, 14), o);
      else if (dx < -90 || r.vx < -9) fling(r, -1, Math.min(r.vx, -14), o);
      else { r.x.t = 0; r.rot.t = 0; st.style.opacity = 0; kickR(); }
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    return r;
  }
  function layoutRv(snap) {
    const live = RV.filter((r) => !r.gone);
    live.forEach((r, i) => { const y = Math.min(i, 2) * 10, s = 1 - Math.min(i, 2) * 0.05; if (snap) { r.y.snap(y); r.s.snap(s); } else { r.y.t = y; r.s.t = s; } r.el.style.zIndex = 50 - i; r.el.style.opacity = i > 2 ? 0 : 1; r.el.setAttribute('aria-hidden', i ? 'true' : 'false'); r.el.classList.toggle('top', !i); });
  }
  function fling(r, dir, v, o) {
    M.haptic(7);
    if (dir > 0) { RV = RV.filter((x) => x !== r); r.gone = true; OUT.push(r); layoutRv(false); }
    if (!anim()) { // 直接到位
      if (dir > 0) { r.el.remove(); OUT = OUT.filter((x) => x !== r); o.onConfirm(r.id); }
      else { RV = RV.filter((x) => x !== r).concat(r); rvOrder = rvOrder.filter((id) => id !== r.id).concat(r.id); r.x.snap(0); r.rot.snap(0); $('.st', r.el).style.opacity = 0; r.el.parentNode.appendChild(r.el); layoutRv(true); }
      return;
    }
    r.free = true; r.vx = v; r.vy = -2 - Math.random() * 3; r.dir = dir; r.o = o; kickR();
  }
  let rRun = false;
  function kickR() { if (rRun) return; rRun = true; run(() => { const b = stepReview(); if (!b) { rRun = false; return false; } }); }
  function stepReview() {
    let busy = false; const vw = innerWidth;
    RV.concat(OUT).forEach((r) => {
      if (!r.el.isConnected && !r.free) return;
      if (r.free) {
        busy = true; r.x.x += r.vx; r.vx *= 1.02; r.vy += 0.6; r.y.x += r.vy; r.rot.x += r.vx * 0.25;
        if (Math.abs(r.x.x) > vw * 1.2) {
          r.free = false;
          if (r.dir < 0) { RV = RV.filter((x) => x !== r).concat(r); rvOrder = rvOrder.filter((id) => id !== r.id).concat(r.id); if (r.el.parentNode) r.el.parentNode.appendChild(r.el); r.x.snap(-170); r.x.t = 0; r.rot.snap(0); r.y.snap(40); $('.st', r.el).style.opacity = 0; layoutRv(false); }
          else { r.el.style.visibility = 'hidden'; OUT = OUT.filter((x) => x !== r); r.o.onConfirm(r.id); }
        }
      } else if (!r.drag) { r.x.step(0.12, 0.72); r.rot.step(0.12, 0.72); }
      r.y.step(0.12, 0.7); r.s.step(0.12, 0.7);
      if (!(r.x.rest(0.3) && r.y.rest(0.3) && r.s.rest(0.001) && r.rot.rest(0.05))) busy = true;
      if (r.drag) busy = true;
      r.el.style.transform = 'translate3d(' + r.x.x.toFixed(2) + 'px,' + r.y.x.toFixed(2) + 'px,0) rotate(' + r.rot.x.toFixed(2) + 'deg) scale(' + r.s.x.toFixed(4) + ')';
    });
    return busy;
  }

  /* ---------- E 弹性滚动：滑得快时各块拉开一点，停下再弹回 ---------- */
  const sc = () => document.getElementById('main');
  let lastY = null, vel = 0, str = 0, eRun = false, cols = [], idle = 0;
  function measure() {
    const m = sc(), mt = m.getBoundingClientRect().top - m.scrollTop;
    cols = $$('.col', m).map((col) => ({ top: col.getBoundingClientRect().top - mt, els: Array.from(col.children).map((el) => ({ el, y: el.offsetTop - col.offsetTop, h: el.offsetHeight })) }));
  }
  function onScroll() {
    if (!anim() || FL) return;
    idle = 0;
    if (lastY == null) lastY = sc().scrollTop;
    if (!eRun) { eRun = true; measure(); run(stepElastic); }
  }
  addEventListener('DOMContentLoaded', () => { const m = sc(); if (m) m.addEventListener('scroll', onScroll, { passive: true }); });
  if (document.readyState !== 'loading') { const m = sc(); if (m) m.addEventListener('scroll', onScroll, { passive: true }); }
  function stepElastic() {
    const m = sc(), y = m.scrollTop; vel = vel * 0.8 + (y - lastY) * 0.2; lastY = y;
    str += (R(0, 30, Math.abs(vel) * 1.8) - str) * 0.16;
    if (!anim()) str = 0;
    const mid = y + m.clientHeight / 2;
    cols.forEach((c) => {
      let ci = 0; c.els.forEach((b, i) => { if (c.top + b.y < mid) ci = i; });
      c.els.forEach((b, i) => {
        if (!b.el.isConnected) return;
        const off = Math.sign(i - ci) * Math.min(Math.abs(i - ci), 3) * str * 0.5;
        if (Math.abs(off) > 0.05 || b.o) { b.el.style.translate = Math.abs(off) > 0.05 ? '0 ' + off.toFixed(2) + 'px' : ''; b.o = Math.abs(off) > 0.05; }
      });
    });
    if (str < 0.05 && Math.abs(vel) < 0.05 && ++idle > 6) { cols.forEach((c) => c.els.forEach((b) => { b.el.style.translate = ''; })); eRun = false; return false; }
  }

  /* ---------- G 日历涟漪：从点的那天开始一圈圈弹一下 ---------- */
  function ripple(cells, b, cols) {
    if (!anim()) return 0;
    const idx = cells.indexOf(b), r0 = Math.floor(idx / cols), c0 = idx % cols;
    cells.forEach((t, i) => {
      if (t === b || t.disabled) return;
      const dist = Math.hypot(i % cols - c0, Math.floor(i / cols) - r0);
      M.anim(t, [{ transform: 'scale(1)' }, { transform: 'scale(.8)' }, { transform: 'scale(1.07)' }, { transform: 'none' }], { duration: 560, delay: dist * 55, easing: 'ease-out' });
    });
    M.anim(b, [{ transform: 'scale(1)' }, { transform: 'scale(.86)' }, { transform: 'none' }], { duration: 180 });
    return 170;
  }

  /* ---------- H 曲线变形：从旧形状用弹簧长成新形状 ---------- */
  const NS = 40;
  function sample(pts, n) {
    if (!pts || pts.length < 2) return null;
    const out = [];
    for (let k = 0; k < n; k++) { const p = k / (n - 1) * (pts.length - 1), i = Math.floor(p), f = p - i, a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)]; out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); }
    return out;
  }
  let pmRun = 0;
  function morphPace(svg, from, to, H) {
    if (!anim() || !from || !to.main || !from.main) return;
    const id = ++pmRun;
    const mk = (a, b) => a.map((p, i) => [new Sp(p[0]), new Sp(p[1]), b[i]]);
    const S1 = mk(from.main, to.main), S2 = from.last && to.last ? mk(from.last, to.last) : null;
    const bud = from.bud && to.bud ? [new Sp(from.bud), to.bud] : null;
    [S1, S2].forEach((s) => s && s.forEach((q) => { q[0].t = q[2][0]; q[1].t = q[2][1]; }));
    if (bud) bud[0].t = bud[1];
    const pm = $('.main', svg), pl = $('.lastl', svg), pa = $('.area', svg), pb = $('.bud', svg), dots = $$('.now, .beacon', svg);
    const d = (p) => p.map((q, i) => (i ? 'L' : 'M') + q[0].x.toFixed(1) + ' ' + q[1].x.toFixed(1)).join('');
    const f = () => {
      if (id !== pmRun || !svg.isConnected) return false;
      let busy = false;
      [S1, S2].forEach((s) => s && s.forEach((q) => { q[0].step(0.09, 0.76); q[1].step(0.09, 0.76); if (!q[0].rest(0.2) || !q[1].rest(0.2)) busy = true; }));
      if (pm) pm.setAttribute('d', d(S1));
      if (pa) pa.setAttribute('d', d(S1) + 'L' + S1[NS - 1][0].x.toFixed(1) + ' ' + (H - 6) + 'L' + S1[0][0].x.toFixed(1) + ' ' + (H - 6) + 'Z');
      if (pl && S2) pl.setAttribute('d', d(S2));
      if (pb && bud) { bud[0].step(0.09, 0.76); pb.setAttribute('d', 'M0 ' + (H - 6) + 'L' + pb.dataset.w + ' ' + bud[0].x.toFixed(1)); }
      const e = S1[NS - 1]; dots.forEach((c) => { c.setAttribute('cx', e[0].x.toFixed(1)); c.setAttribute('cy', e[1].x.toFixed(1)); });
      if (!busy) return false;
    };
    f(); run(f); // 先同步画成旧形状，免得闪一帧新形状
  }
  // 划着看：圆点带一点拖尾跟手
  function trail(g, H) {
    const dot = $('circle', g), line = $('line', g), x = new Sp(0), y = new Sp(0); let live = false, on = false;
    return {
      to(px, py, first) { if (first || !anim()) { x.snap(px); y.snap(py); } x.t = px; y.t = py; on = true; if (!live) { live = true; run(() => { x.step(0.25, 0.62); y.step(0.25, 0.62); dot.setAttribute('cx', x.x.toFixed(1)); dot.setAttribute('cy', y.x.toFixed(1)); line.setAttribute('x1', x.x.toFixed(1)); line.setAttribute('x2', x.x.toFixed(1)); if (!g.isConnected || (!on && x.rest(0.2)) || (x.rest(0.1) && y.rest(0.1))) { live = false; return false; } }); } },
      off() { on = false; },
    };
  }

  /* ---------- I 新流水掉进来：其它块跟着动一下 ---------- */
  function pop(el, k) { if (el && anim()) M.anim(el, [{ transform: 'scale(1)' }, { transform: 'scale(' + (k || 1.18) + ')' }, { transform: 'none' }], { duration: 600, easing: 'cubic-bezier(.3,1.6,.5,1)' }); }
  function grow(els, delay) { if (!anim()) return; els.forEach((el, i) => M.anim(el, [{ transform: 'scale(.3)', opacity: 0 }, { transform: 'scale(1.06)', opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 650, easing: 'cubic-bezier(.3,1.2,.5,1)', delay: (delay || 0) + i * 55, fill: 'backwards' })); }

  // 空账本：虚线卡在「打字」
  let ghostT = 0;
  function ghost(el) {
    clearInterval(ghostT); if (!el) return;
    const ex = ['午饭 35', '咖啡 28', '打车回家 23', '超市 86'];
    if (!anim()) { el.textContent = ex[0]; return; }
    let k = 0, i = 0, dir = 1;
    ghostT = setInterval(() => { if (!el.isConnected) { clearInterval(ghostT); return; } const s = ex[k % ex.length]; i += dir; if (i > s.length + 8) dir = -1; if (i <= 0 && dir < 0) { dir = 1; k++; } el.innerHTML = esc(s.slice(0, R(0, s.length, i))) + '<span class="gcaret"></span>'; }, 110);
  }

  return {
    Sp, run, LQ, mountLiquid, flyOpen, closeFly, get flying() { return !!FL && !FL.closing; }, get busy() { return !!FL; },
    mountWallet, mountReview, orderReview, ripple, sample, NS, morphPace, trail, pop, grow, ghost,
    setTilt(deg) { LQ.ext = deg; LQ.wake(); },
  };
};
