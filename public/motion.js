/* 记账 · 动效层（沿用「规划」那套，做了记账要用的补充）
 * 只动 transform 和 opacity（个别单元素才动宽高），保证手机上 60 帧。
 * 系统开了「减少动态效果」或设置里选了「减弱」时，所有动画直接跳到结果。
 */
(function () {
const root = document.documentElement;
const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
let pref = lsGet('ledger_motion', 'auto');
let hapticsOn = lsGet('ledger_haptics', 'on') !== 'off';
const reduced = () => pref === 'reduced' || (pref === 'auto' && !!mq.matches);
const canAnim = typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';
const on = () => canAnim && !reduced();
function applyPref() { root.dataset.motion = reduced() ? 'reduced' : 'full'; }
applyPref();
if (mq.addEventListener) mq.addEventListener('change', applyPref); else if (mq.addListener) mq.addListener(applyPref);

/* ---------- 弹簧曲线：模拟阻尼弹簧，转成 CSS linear() ---------- */
function spring(k, c) {
  const dt = 1 / 240; let x = 0, v = 0, t = 0; const pts = [0];
  while (t < 1.6) { const f = -k * (x - 1) - c * v; v += f * dt; x += v * dt; t += dt; pts.push(x); if (t > 0.08 && Math.abs(x - 1) < 0.001 && Math.abs(v) < 0.02) break; }
  const n = 48, out = [];
  for (let i = 0; i <= n; i++) out.push(+pts[Math.round(i / n * (pts.length - 1))].toFixed(4));
  out[n] = 1;
  return { easing: 'linear(' + out.join(', ') + ')', duration: Math.round(t * 1000) };
}
const linearOK = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 1)');
const SPR = linearOK
  ? { snappy: spring(560, 36), bouncy: spring(420, 17), soft: spring(240, 27), pop: spring(700, 20) }
  : { snappy: { easing: 'cubic-bezier(.2,.9,.25,1.1)', duration: 340 }, bouncy: { easing: 'cubic-bezier(.3,1.6,.5,1)', duration: 520 }, soft: { easing: 'cubic-bezier(.2,.8,.2,1)', duration: 440 }, pop: { easing: 'cubic-bezier(.3,1.8,.5,1)', duration: 380 } };
const OUT = 'cubic-bezier(.22,.8,.3,1)', IN = 'cubic-bezier(.5,0,.75,0)';
root.style.setProperty('--spring', SPR.snappy.easing); root.style.setProperty('--spring-d', SPR.snappy.duration + 'ms');
root.style.setProperty('--bounce', SPR.bouncy.easing); root.style.setProperty('--bounce-d', SPR.bouncy.duration + 'ms');
root.style.setProperty('--soft', SPR.soft.easing); root.style.setProperty('--soft-d', SPR.soft.duration + 'ms');

const DONE = { finished: Promise.resolve(), cancel() {}, finish() {} };
function anim(el, frames, opts) {
  if (!el || !on()) return DONE;
  const o = Object.assign({ fill: 'backwards' }, typeof opts === 'number' ? { duration: opts } : opts);
  try { const a = el.animate(frames, o); a.finished.catch(() => {}); return a; } catch (e) { return DONE; }
}
const done = (a) => (a && a.finished ? a.finished.catch(() => {}) : Promise.resolve());

/* ---------- 触感 ---------- */
// Android 用 vibrate；iOS 18 起 Safari 点一下 switch 开关会给一下轻震，借它做触感。
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let lastBuzz = 0;
function haptic(ms) {
  if (!hapticsOn) return;
  const now = performance.now(); if (now - lastBuzz < 40) return; lastBuzz = now;
  try {
    if (navigator.vibrate && !isIOS) { navigator.vibrate(ms || 8); return; }
    if (isIOS) {
      const lb = document.createElement('label'); lb.setAttribute('aria-hidden', 'true'); lb.style.display = 'none';
      const inp = document.createElement('input'); inp.type = 'checkbox'; inp.setAttribute('switch', ''); lb.appendChild(inp);
      // 这一下点击只为触感：拦住它，别让页面上的点击处理把它当成用户点了空白处
      const stop = (e) => { e.stopPropagation(); }; lb.addEventListener('click', stop); inp.addEventListener('click', stop);
      document.head.appendChild(lb); lb.click(); lb.remove();
    }
  } catch (e) {}
}

/* ---------- 浮层 ---------- */
let layer;
function fxLayer() {
  if (!layer || !layer.isConnected) { layer = document.createElement('div'); layer.className = 'fxl'; document.body.appendChild(layer); }
  return layer;
}
const inView = (r) => r.bottom > -40 && r.top < innerHeight + 40 && r.right > -40 && r.left < innerWidth + 40 && (r.width || r.height);

/* ---------- FLIP：数据变了重画时，留下来的元素滑到新位置，新的弹进来，删掉的淡出 ---------- */
const quiet = new Set(), land = new Set(), hush = new Set();
const idOf = (k) => +k.slice(1).split('@')[0];
function snapshot(scope) {
  const m = new Map(); if (!on()) return m;
  scope.querySelectorAll('[data-k]').forEach((el) => { const r = el.getBoundingClientRect(); m.set(el.dataset.k, { r, el }); });
  return m;
}
function flip(before, scope) {
  if (!on() || !before) { quiet.clear(); land.clear(); hush.clear(); return; }
  const after = new Map(); scope.querySelectorAll('[data-k]').forEach((el) => after.set(el.dataset.k, el));
  let n = 0, exits = 0;
  after.forEach((el, k) => {
    if (quiet.has(k) || hush.has(idOf(k))) return;
    const r = el.getBoundingClientRect(); const b = before.get(k);
    if (land.has(k)) { if (inView(r)) landPop(el); return; }
    if (b) {
      const dx = b.r.left - r.left, dy = b.r.top - r.top, dw = b.r.width - r.width, dh = b.r.height - r.height;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(dw) < 0.5 && Math.abs(dh) < 0.5) return;
      if (!inView(r) && !inView(b.r)) return;
      if (k[0] === 'b' && (Math.abs(dw) > 0.5 || Math.abs(dh) > 0.5)) {
        // 时间块：位置走 transform，高宽是单个绝对定位元素，直接动
        anim(el, [{ transform: `translate(${dx}px,${dy}px)`, width: b.r.width + 'px', height: b.r.height + 'px' }, { transform: 'none', width: r.width + 'px', height: r.height + 'px' }], SPR.snappy);
      } else anim(el, [{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], SPR.snappy);
    } else if (inView(r)) {
      anim(el, [{ opacity: 0, transform: 'translateY(-6px) scale(.94)' }, { opacity: 1, transform: 'none' }], Object.assign({}, SPR.snappy, { delay: Math.min(n++, 8) * 22 }));
    }
  });
  before.forEach((b, k) => {
    if (after.has(k) || quiet.has(k) || hush.has(idOf(k)) || !b.el || exits > 8 || !inView(b.r)) return;
    exits++; exitGhost(b.el, b.r);
  });
  quiet.clear(); land.clear(); hush.clear();
}
function exitGhost(el, r) {
  const L = fxLayer(); el.classList.remove('cur', 'lifted', 'dragging', 'pressing');
  el.style.cssText += `;position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;margin:0;pointer-events:none`;
  L.appendChild(el);
  done(anim(el, [{ opacity: el.style.opacity || 1, transform: 'none' }, { opacity: 0, transform: 'scale(.86)' }], { duration: 260, easing: OUT, fill: 'forwards' })).then(() => el.remove());
}
function landPop(el) {
  anim(el, [{ transform: 'scale(1.07)', filter: 'brightness(1.12)' }, { transform: 'none', filter: 'none' }], SPR.bouncy);
  const f = document.createElement('i'); f.className = 'landflash'; el.appendChild(f);
  done(anim(f, [{ opacity: 0.55 }, { opacity: 0 }], { duration: 650, easing: OUT })).then(() => f.remove());
  if (!on()) f.remove();
}

/* ---------- 视图切换：日/周/月之间缩放，翻日期左右滑 ---------- */
let vtBusy = null;
function transition(kind, fn, origin) {
  if (origin) { root.style.setProperty('--vx', origin.x + 'px'); root.style.setProperty('--vy', origin.y + 'px'); }
  else { root.style.removeProperty('--vx'); root.style.removeProperty('--vy'); }
  if (!on() || !kind) { fn(); return; }
  if (document.startViewTransition) {
    if (vtBusy) try { vtBusy.skipTransition(); } catch (e) {}
    root.dataset.vt = kind;
    const t = document.startViewTransition(() => fn());
    vtBusy = t;
    t.finished.catch(() => {}).then(() => { if (vtBusy === t) { delete root.dataset.vt; vtBusy = null; } });
    return;
  }
  // 不支持 View Transitions 的浏览器：只给新内容做入场
  fn();
  const el = document.querySelector('#main > *'); if (!el) return;
  const F = {
    next: [{ opacity: 0, transform: 'translateX(18%)' }, { opacity: 1, transform: 'none' }],
    prev: [{ opacity: 0, transform: 'translateX(-18%)' }, { opacity: 1, transform: 'none' }],
    zoomin: [{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }],
    zoomout: [{ opacity: 0, transform: 'scale(1.08)' }, { opacity: 1, transform: 'none' }],
    fade: [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
  }[kind];
  if (F) { if (origin) el.style.transformOrigin = origin.x + 'px ' + origin.y + 'px'; anim(el, F, SPR.soft); }
}

/* ---------- 完成：勾弹一下、迸出火花、删除线划过 ---------- */
function colorOf(el) {
  const v = getComputedStyle(el).getPropertyValue('--c').trim();
  return v || getComputedStyle(el).color || '#111';
}
function burst(x, y, color, n) {
  if (!on()) return;
  const L = fxLayer(); n = n || 10;
  const ring = document.createElement('i'); ring.className = 'fxring'; ring.style.cssText = `left:${x}px;top:${y}px;border-color:${color}`; L.appendChild(ring);
  done(anim(ring, [{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 0.7 }, { transform: 'translate(-50%,-50%) scale(2.4)', opacity: 0 }], { duration: 520, easing: OUT, fill: 'forwards' })).then(() => ring.remove());
  for (let i = 0; i < n; i++) {
    const p = document.createElement('i'); p.className = 'spark'; p.style.cssText = `left:${x}px;top:${y}px;background:${color}`; L.appendChild(p);
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.5, d = 20 + Math.random() * 18, s = 0.6 + Math.random() * 0.7;
    done(anim(p, [
      { transform: `translate(-50%,-50%) scale(${s})`, opacity: 1 },
      { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), calc(-50% + ${Math.sin(a) * d}px)) scale(0)`, opacity: 0.9 },
    ], { duration: 480 + Math.random() * 220, easing: 'cubic-bezier(.12,.75,.3,1)', fill: 'forwards' })).then(() => p.remove());
  }
}
function complete(els, becameDone) {
  els.forEach((el, i) => {
    const host = el.closest('.blk, .li, .adi, .goal') || el;
    host.classList.add(becameDone ? 'justdone' : 'justundone');
    setTimeout(() => host.classList.remove('justdone', 'justundone'), 900);
    if (!becameDone || i > 0) return;
    const r = el.getBoundingClientRect(); if (!inView(r)) return;
    burst(r.left + r.width / 2, r.top + r.height / 2, colorOf(el));
  });
  haptic(becameDone ? 14 : 6);
}
function confetti() {
  if (!on()) return;
  const L = fxLayer(); const cols = ['#ffd43b', '#111', '#a9dcff', '#ffc9a8', '#b4edc0', '#d5c9ff', '#ffc1d9', '#f3dc8a'];
  const W = innerWidth, n = Math.min(70, Math.round(W / 9));
  for (let i = 0; i < n; i++) {
    const p = document.createElement('i'); p.className = 'confetti';
    const x0 = W / 2 + (Math.random() - 0.5) * 60, y0 = innerHeight * 0.32;
    const vx = (Math.random() - 0.5) * W * 0.9, up = -(120 + Math.random() * 220), fall = innerHeight * (0.55 + Math.random() * 0.3);
    const rot = (Math.random() - 0.5) * 1080;
    p.style.cssText = `left:${x0}px;top:${y0}px;background:${cols[i % cols.length]};width:${5 + Math.random() * 5}px;height:${8 + Math.random() * 8}px`;
    L.appendChild(p);
    done(anim(p, [
      { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
      { transform: `translate(${vx * 0.55}px,${up}px) rotate(${rot * 0.4}deg)`, opacity: 1, offset: 0.3 },
      { transform: `translate(${vx}px,${fall}px) rotate(${rot}deg)`, opacity: 0 },
    ], { duration: 1500 + Math.random() * 700, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'forwards' })).then(() => p.remove());
  }
  haptic(20);
}

/* ---------- 飞行：一个元素从 A 飞到 B（一句话录入、拖进收件箱） ---------- */
function fly(fromRect, toRect, html, cls, arc) {
  if (!on() || !fromRect || !toRect) return Promise.resolve();
  const L = fxLayer(); const c = document.createElement('div'); c.className = 'flyer ' + (cls || ''); c.innerHTML = html;
  c.style.cssText = `left:0;top:0;width:${fromRect.width}px;height:${fromRect.height}px`;
  L.appendChild(c);
  const mx = (fromRect.left + toRect.left) / 2, my = Math.min(fromRect.top, toRect.top) - (arc == null ? 60 : arc);
  return done(anim(c, [
    { transform: `translate(${fromRect.left}px,${fromRect.top}px)`, width: fromRect.width + 'px', height: fromRect.height + 'px', opacity: 1 },
    { transform: `translate(${mx}px,${my}px) scale(1.04)`, offset: 0.45 },
    { transform: `translate(${toRect.left}px,${toRect.top}px)`, width: toRect.width + 'px', height: toRect.height + 'px', opacity: 0.9 },
  ], { duration: 560, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'forwards' })).then(() => c.remove());
}

/* ---------- 倒计时数字滚动 ---------- */
function odometer(el, text) {
  if (!el) return;
  const prev = el._v; if (prev === text) return; el._v = text;
  const chars = [...text];
  if (!on() || prev == null || [...prev].length !== chars.length) {
    el.innerHTML = chars.map((c) => `<span class="od"><i>${c === ' ' ? '&nbsp;' : c}</i></span>`).join('');
    return;
  }
  const p = [...prev];
  chars.forEach((c, i) => {
    if (p[i] === c) return;
    const cell = el.children[i]; if (!cell) return;
    const old = cell.lastElementChild, ni = document.createElement('i'); ni.textContent = c; cell.appendChild(ni);
    // 倒数：新数字从上面落下，旧数字往下掉
    if (old) done(anim(old, [{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(70%)', opacity: 0 }], { duration: 300, easing: OUT, fill: 'forwards' })).then(() => old.remove());
    anim(ni, [{ transform: 'translateY(-80%)', opacity: 0 }, { transform: 'none', opacity: 1 }], SPR.snappy);
  });
}

/* ---------- 数字滚动到目标（复盘页） ---------- */
function countUp(el, to, fmt, ms) {
  if (!on()) { el.textContent = fmt(to, 1); return; }
  const t0 = performance.now(); ms = ms || 700;
  const tick = (t) => { const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(to * e, k); if (k < 1) requestAnimationFrame(tick); };
  el.textContent = fmt(0, 0); requestAnimationFrame(tick);
}

/* ---------- 设置 ---------- */
function setPref(p) { pref = p; lsSet('ledger_motion', p); applyPref(); }
function setHaptics(v) { hapticsOn = !!v; lsSet('ledger_haptics', v ? 'on' : 'off'); }

window.Motion = { SPR, OUT, IN, anim, done, on, reduced, haptic, fxLayer, snapshot, flip, quiet, land, hush, landPop, transition, burst, complete, confetti, fly, odometer, countUp,
  get pref() { return pref; }, setPref, get haptics() { return hapticsOn; }, setHaptics };
})();
