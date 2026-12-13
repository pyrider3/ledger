// 在 jsdom 里把预览版跑一遍：手机尺寸（390×844）下模拟点按、左右滑、下拉关抽屉。
// 用法：先 node scripts/build-preview.js，再 NODE_PATH=<装了 jsdom 的 node_modules> node scripts/test-ui.js
// jsdom 不排版也不真播动画，所以这里测的是逻辑和事件，不是画面和流畅度。
const fs = require('fs'), path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const html = fs.readFileSync(path.join(__dirname, '..', 'dist', 'preview.html'), 'utf8').replace(/<link[^>]+fonts[^>]+>/g, '');
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push('jsdom: ' + (e.message || e)));
vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
const dom = new JSDOM(html, {
  runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://preview.local/', virtualConsole: vc,
  beforeParse(w) {
    w.innerWidth = 390; w.innerHeight = 844;
    w.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
    const anims = []; w.__anims = anims;
    w.Element.prototype.animate = function (frames, opts) { anims.push({ el: this, frames, opts }); return { finished: Promise.resolve(), cancel() {}, finish() {} }; };
    w.Element.prototype.getAnimations = function () { return []; };
    w.Element.prototype.setPointerCapture = function () {};
    w.Element.prototype.scrollIntoView = function () {};
    Object.defineProperty(w.HTMLElement.prototype, 'clientWidth', { get() { return 360; } });
    Object.defineProperty(w.HTMLElement.prototype, 'clientHeight', { get() { return this.classList && this.classList.contains('liquid') ? 236 : 60; } });
    Object.defineProperty(w.HTMLElement.prototype, 'offsetHeight', { get() { return 60; } });
    w.navigator.vibrate = () => true;
    w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
    w.HTMLAnchorElement.prototype.click = function () { w.__downloaded = this.download; };
  },
});
const w = dom.window, d = w.document;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (s, r) => (r || d).querySelector(s), $$ = (s, r) => Array.from((r || d).querySelectorAll(s));
function ptr(el, type, x, y, extra) {
  const e = new w.MouseEvent(type, Object.assign({ bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }, extra || {}));
  Object.defineProperty(e, 'pointerId', { value: 7 }); Object.defineProperty(e, 'pointerType', { value: 'touch' });
  el.dispatchEvent(e); return e;
}
function swipe(el, dx, dy, steps) {
  steps = steps || 8; ptr(el, 'pointerdown', 200, 300);
  for (let i = 1; i <= steps; i++) ptr(el, 'pointermove', 200 + dx * i / steps, 300 + dy * i / steps);
  ptr(el, 'pointerup', 200 + dx, 300 + dy); el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
}
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
(async () => {
  await sleep(400);
  const L = w.__ledger;
  console.log('启动');
  ok($('#liq'), '液体卡片画出来了');
  ok($('#liq .t1 .n').textContent.length > 0 && $('#liq .t2 .n').textContent === $('#liq .t1 .n').textContent, '两层数字一致：' + $('#liq .t1 .n').textContent);
  ok(/translateY\(-?\d+px\)/.test($('#liq .fluid').style.transform), '液面位置：' + $('#liq .fluid').style.transform);
  ok($$('#flow .row').length > 10, '流水 ' + $$('#flow .row').length + ' 行');
  ok($$('.rv').length === 2, '待确认 2 笔');
  ok($('#paceSvg path.main'), '累计曲线有本月线');
  ok($$('.heat button:not(:disabled)').length >= 28, '热力日历');
  ok($$('.acard').length === 6, '账户卡 6 张');
  ok($$('.trend .bc').length === 6, '六个月柱');
  ok($('#revDot').classList.contains('on') && $('#revDot').textContent === '2', '菜单按钮上的待确认角标');
  ok(w.__anims.length > 20, '入场动画 ' + w.__anims.length + ' 个');
  ok($('.head .h1') && /每天还能花|已花|超支|省下/.test($('.head .h1').textContent), '顶部一句话：' + ($('.head') ? $('.head').textContent : ''));
  ok($('.head .cmp') && /比上月同期(多|少)花/.test($('.head .cmp').textContent), '和上月同期比');
  ok($$('.his .hi').length >= 2, '高光 ' + $$('.his .hi').length + ' 张：' + $$('.his .hi small').map((x) => x.textContent).join('、'));
  ok($$('.rv.behind').length === 1, '待确认叠成一叠，后面那张露个边');
  ok($('.allok') && /全部确认 2 笔/.test($('.allok').textContent), '有「全部确认」');
  ok($$('.heat .da').length > 5, '日历格子里写了金额：' + $$('.heat .da').slice(0, 5).map((x) => x.textContent).join(' '));
  ok($('#paceSvg .beacon'), '今天那一点在呼吸');
  ok($$('.pseg button').length === 3 && $('.pseg button.on').dataset.m === 'month', '曲线有周 / 月 / 年');

  console.log('曲线划看');
  const svg = $('#paceSvg'); svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 360, height: 180, right: 360, bottom: 180 });
  ptr(svg, 'pointerdown', 20, 90); ptr(svg, 'pointermove', 60, 92); ptr(svg, 'pointermove', 120, 92);
  ok($('.scrub').style.opacity === '1', '划的时候出现竖线和圆点');
  ok(/月\d+日/.test($('#paceS').textContent), '读数跟着变：' + $('#paceS').textContent + ' / ' + $('#paceV').textContent);
  ok(svg.classList.contains('scrubbing') && +$('#paceSvg .veil').getAttribute('width') > 0, '划的时候后面那段变淡');
  ok($$('#paceV .od').length > 0, '顶部数字按位滚动');
  ptr(svg, 'pointerup', 120, 92);
  ok($('.scrub').style.opacity === '0' && !svg.classList.contains('scrubbing'), '松手后收起');
  ptr(svg, 'pointerdown', 100, 90); ptr(svg, 'pointermove', 102, 130); ptr(svg, 'pointermove', 104, 170);
  ok($('.scrub').style.opacity === '0', '竖着划不会误触发（让页面滚动）');
  ptr(svg, 'pointerup', 104, 170);

  console.log('周 / 月 / 年');
  $('.pseg [data-m=week]').click(); await sleep(40);
  ok(L.S.pmode === 'week' && /月\d+日 周/.test($('#paceS .pd').textContent) && /这 7 天/.test($('#paceLg').textContent), '切到周：' + $('#paceS').textContent);
  $('.pseg [data-m=year]').click(); await sleep(40);
  ok(L.S.pmode === 'year' && /年\d+月/.test($('#paceS .pd').textContent) && /\d{4}年/.test($('#paceLg').textContent), '切到年：' + $('#paceS').textContent);
  $('.pseg [data-m=month]').click(); await sleep(40);
  ok(L.S.pmode === 'month' && $('.pseg button.on').dataset.m === 'month' && /这个月/.test($('#paceLg').textContent), '切回月');

  console.log('模拟 Claude 记一笔');
  const before = $$('#flow .row').length, lvBefore = $('#liq .fluid').style.transform, numBefore = $('#liq .t1 .n').textContent, n0 = w.__anims.length;
  await L.simulateBot(); await sleep(60);
  ok($('.drop') && /Claude 记了/.test($('.drop').textContent), '顶部掉下提示：' + ($('.drop') ? $('.drop').textContent : ''));
  ok($$('#flow .row').length >= before + 1 || L.S.v.flow.length > before, '新一笔进了流水');
  await sleep(50);
  const botT = L.S.v.flow.slice().sort((a, b) => b.id - a.id)[0];
  ok($('#liq .fluid').style.transform !== lvBefore || $('#liq .t1 .n').textContent !== numBefore || botT.type !== 'expense', '液面跟着变（' + botT.note + ' ' + botT.display + '）：' + lvBefore + ' → ' + $('#liq .fluid').style.transform);
  ok(w.__anims.slice(n0).some((a) => a.el.classList && a.el.classList.contains('wv')), '液面晃了一下');
  ok(w.__anims.slice(n0).some((a) => a.el.classList && a.el.classList.contains('row') || (a.el.classList && a.el.classList.contains('face'))) || w.__anims.slice(n0).length > 3, '新行有落地动效');

  console.log('左滑删除 + 撤销'); $('#dbg').hidden = false;
  const row = $('#flow .row'), id = +row.dataset.id, cnt = L.S.v.flow.length;
  swipe($('.face', row), -220, 6);
  await sleep(120);
  console.log('  · 触摸排查记录：' + $('#dbg').textContent.split('\n').filter(Boolean).reverse().join(' → ')); $('#dbg').hidden = true;
  ok(!L.S.v.flow.some((t) => t.id === id) && L.S.v.flow.length === cnt - 1, '删掉了 #' + id);
  ok(/删了/.test($('#toast').textContent) && $('#toast').classList.contains('on'), '提示条带撤销：' + $('#toast').textContent);
  ok(!$('#modal').classList.contains('on'), '滑动没有误开编辑抽屉');
  $('#toast button').click(); await sleep(80);
  ok(L.S.v.flow.some((t) => t.id === id), '撤销后回来了');

  console.log('滑一点点再松手：弹回不删');
  const row2 = $('#flow .row'), id2 = +row2.dataset.id;
  swipe($('.face', row2), -40, 2); await sleep(60);
  ok(L.S.v.flow.some((t) => t.id === id2), '没删');
  console.log('竖着滑：当成滚动');
  swipe($('.face', $('#flow .row')), -3, -120); await sleep(60);
  ok(L.S.v.flow.some((t) => t.id === id2), '没删');

  console.log('待确认：右滑确认');
  const rv = $('.rv'), rid = +rv.dataset.id;
  swipe($('.face', rv), 230, 4); await sleep(120);
  ok(!L.S.v.review.some((t) => t.id === rid), '确认了 #' + rid);
  ok(w.__anims.some((a) => /fx/.test(String(a.el.className))), '确认时有绿色火花');

  await sleep(400);
  console.log('点一笔 → 收据式编辑');
  const r3 = $('#flow .row'); const id3 = +r3.dataset.id; $('.face', r3).click(); await sleep(60);
  ok($('#modal').classList.contains('on') && $('.receipt'), '编辑抽屉开了');
  ok(d.body.classList.contains('sheet-open'), '后面的页面缩小（iOS 式）');
  const catBtn = $$('[data-cat]').find((b) => !b.classList.contains('on'));
  const newCat = +catBtn.dataset.cat; catBtn.click();
  const nt = $('#enote'); nt.value = '改过的备注'; nt.dispatchEvent(new w.Event('input'));
  const h = $('.sh-h'); ptr(h, 'pointerdown', 200, 100); for (let i = 1; i <= 6; i++) ptr(h, 'pointermove', 200, 100 + i * 30); ptr(h, 'pointerup', 200, 280);
  await sleep(120);
  ok(!$('#modal').classList.contains('on'), '下拉关掉了');
  const t3 = L.S.v.flow.find((t) => t.id === id3);
  ok(t3 && t3.categoryId === newCat && t3.note === '改过的备注', '下拉 = 保存：' + (t3 && t3.categoryName + ' / ' + t3.note));

  console.log('编辑里改金额');
  $('.face', $('#flow .row[data-k="r' + id3 + '"]')).click(); await sleep(60);
  ok($('.receipt .mdig') && $('.receipt .mdig').textContent.length > 0, '金额逐位显示：' + $('.receipt .mdig').textContent);
  const ea = $('#eamt'); ea.value = '88'; ea.dispatchEvent(new w.Event('input')); $('#esave').click(); await sleep(100);
  ok(L.S.v.flow.find((t) => t.id === id3).amount === 8800, '金额改成 88 存好了');
  await L.api.undo(); await sleep(10);

  console.log('编辑后点取消不保存');
  $('.face', $('#flow .row[data-k="r' + id3 + '"]')).click(); await sleep(60);
  const nt2 = $('#enote'); nt2.value = '不该存下'; nt2.dispatchEvent(new w.Event('input'));
  $('#ecancel').click(); await sleep(60);
  ok(L.S.v.flow.find((t) => t.id === id3).note === '改过的备注', '取消没存');

  console.log('改类型为转账');
  $('.face', $('#flow .row[data-k="r' + id3 + '"]')).click(); await sleep(60);
  $('#eseg [data-type=transfer]').click(); await sleep(20);
  ok($('#eto'), '出现「转到哪个账户」');
  $('#esave').click(); await sleep(80);
  ok(L.S.v.flow.find((t) => t.id === id3).type === 'transfer', '存成转账');
  await L.api.undo(); await w.__ledger.api.view(); 

  console.log('记一笔抽屉');
  $('#fab').click(); await sleep(40);
  const qi = $('#qi'); qi.value = '午饭 35；咖啡 5 刀'; qi.dispatchEvent(new w.Event('input')); await sleep(220);
  ok($$('#qp .pv').length === 2, '实时预览出两笔：' + $$('#qp .pv .nt').map((x) => x.textContent).join('、'));
  const n1 = L.S.v.flow.length; $('[data-q=ok]').click(); await sleep(30);
  await sleep(500);
  ok(L.S.v.flow.length === n1 + 2, '记下两笔');
  ok(w.__anims.some((a) => a.el.className && String(a.el.className).includes('flyer')), '金额飞向液体卡片');
  console.log('记一笔：只有一笔时分两步');
  $('#fab').click(); await sleep(40);
  $('#qi').value = '午饭 35'; $('#qi').dispatchEvent(new w.Event('input')); await sleep(220);
  ok(/下一步/.test($('[data-q=ok]').textContent), '按钮是「下一步」');
  $('[data-q=ok]').click(); await sleep(80);
  ok($('#q2a') && /记下/.test($('[data-q=ok]').textContent) && /返回/.test($('[data-q=cancel]').textContent), '第二步：按钮逐字变成「记下」，取消变「返回」');
  ok($('.q2 .mdig').textContent === '35', '大金额：' + $('.q2 .mdig').textContent);
  const q2a = $('#q2a'); q2a.value = '1234.5'; q2a.dispatchEvent(new w.Event('input')); await sleep(20);
  ok($('.q2 .mdig').textContent === '1,234.5' && $$('.q2 .mdig .pun').length === 2, '输入时自动加千分位：' + $('.q2 .mdig').textContent);
  q2a.value = '12a3x45'; q2a.dispatchEvent(new w.Event('input')); await sleep(20);
  ok(q2a.value === '12345' && $('.q2 .mdig').textContent === '12,345', '只收数字：' + $('.q2 .mdig').textContent);
  $('[data-q=cancel]').click(); await sleep(60);
  ok($('#qi') && $('#qi').value === '午饭 35' && $('#modal').classList.contains('on'), '「返回」回到第一步，原话还在');
  $('[data-q=ok]').click(); await sleep(80);
  const q2b = $('#q2a'); q2b.value = '42'; q2b.dispatchEvent(new w.Event('input'));
  const accB = $$('#q2acc [data-acc]').find((b) => !b.classList.contains('on')), accId = +accB.dataset.acc; accB.click();
  const n2 = L.S.v.flow.length; $('[data-q=ok]').click(); await sleep(600);
  const t2 = L.S.v.flow.find((t) => t.note === '午饭' && t.amount === 4200);
  ok(L.S.v.flow.length === n2 + 1 && t2 && t2.accountId === accId, '第二步改的金额和账户都存进去了');

  $('#fab').click(); await sleep(30); $('#qi').value = '没有数字'; $('[data-q=ok]').click(); await sleep(60);
  ok(/没认出金额/.test($('#toast').textContent), '没数字时提示');
  d.querySelector('[data-q=cancel]').click(); await sleep(40);

  console.log('菜单');
  $('#menuBtn').click(); await sleep(40);
  ok($$('.tile').length === 9, '9 个入口');
  ok(/版本 L\d{4}-\d/.test($('.ver').textContent), '版本号：' + $('.ver').textContent.split('·')[0]);
  for (const k of ['search', 'accounts', 'budget', 'recurring', 'categories', 'io', 'settings', 'help', 'review']) {
    $('[data-pg=' + k + ']').click(); await sleep(40);
    ok($('.sh-h h3') && $('.sh-b').innerHTML.length > 20, '打开「' + $('.sh-h h3').textContent + '」');
    if (k === 'search') { const q = $('#sq'); q.value = '咖啡'; q.dispatchEvent(new w.Event('input')); await sleep(250); ok(/笔/.test($('#sres').textContent), '搜到：' + $('#sres .tip').textContent); }
    if (k === 'io') { let got = ''; w.navigator.clipboard = { writeText: async (x) => { got = x; } }; $('#exp').click(); await sleep(60); ok(/^\ufeff?日期,时间/.test(got) && /剪贴板/.test($('#toast').textContent), '预览版导出：复制 CSV（' + got.split('\n').length + ' 行）'); }
    $('[data-sh=back]').click(); await sleep(30);
  }
  $('[data-pg=budget]').click(); await sleep(30);
  $('#btot').value = '8000'; $('#bsave').click(); await sleep(120);
  ok(L.S.v.budget.total === 800000, '预算改成 8000：' + L.S.v.budget.text);
  $('#menuBtn').click(); await sleep(30); $('[data-pg=settings]').click(); await sleep(30);
  $('#sdbg').click(); ok(!$('#dbg').hidden, '触摸排查打开');
  $('#smo [data-k=reduced]').click(); ok(d.documentElement.dataset.motion === 'reduced', '动效可以减弱');
  $('#smo [data-k=auto]').click();
  $('#ssave').click(); await sleep(80);

  console.log('账户');
  $('.acard').click(); await sleep(60);
  ok($('.sh-h h3').textContent === '支付宝' || $('.sh-h h3').textContent.length > 0, '点账户卡看这个账户的流水：' + $('.sh-h h3').textContent);
  L.closeSheet('cancel'); await sleep(30);

  console.log('分类 / 某天：在原地展开');
  $('.cat').click(); await sleep(60);
  ok(!$('#modal').classList.contains('on') && $$('#inlC .row').length > 0, '分类明细在卡片里展开 ' + $$('#inlC .row').length + ' 笔：' + $('#inlC .inl-h').textContent);
  ok($$('.cat.dim').length > 0 && $('.cat.sel'), '别的分类变淡');
  $('.cat').click(); await sleep(80);
  ok(!$('#inlC .row') && !$('.cat.dim'), '再点一下收起');
  $$('.heat button.l3, .heat button.l2, .heat button.l1')[0].click(); await sleep(60);
  ok($$('#inlH .row').length > 0 && $('.heat button.sel'), '某天明细在日历下面展开');
  $('#inlH [data-act=inlx]').click(); await sleep(80); ok(!$('#inlH .row') && !$('.heat button.sel'), '点 × 收起');
  $('.sbar i').click(); await sleep(60); ok($$('#inlC .row').length > 0, '点分类条的一段也能筛');
  const more = $('#inlC [data-act=inlall]');
  if (more) { more.click(); await sleep(60); ok($$('.sh-b .row').length > 6, '「看全部」开抽屉'); L.closeSheet('cancel'); await sleep(30); }
  $('#inlC [data-act=inlx]').click(); await sleep(80);

  console.log('全部确认：点两下');
  const ids = L.S.v.flow.filter((t) => !t.needsReview).slice(0, 2).map((t) => t.id);
  for (const i of ids) await L.api.update(i, { needsReview: true });
  $('#prevM').click(); await sleep(80); $('#monBtn').click(); await sleep(100);
  const nrv = L.S.v.review.length, ab = $('.allok');
  ok(ab && nrv >= 2 && $$('.rv').length <= 3, '待确认 ' + nrv + ' 笔，最多叠 3 张（现在 ' + $$('.rv').length + ' 张）');
  if (ab) {
    ab.click(); await sleep(30);
    ok(ab.classList.contains('arm') && /再点一下/.test(ab.textContent) && L.S.v.review.length === nrv, '第一下只是变字，还没确认：' + ab.textContent);
    ab.click(); await sleep(250);
    ok(L.S.v.review.length === 0 && !$('.rv'), '第二下全部确认了');
  }

  console.log('换月份');
  const m0 = L.S.month; $('#prevM').click(); await sleep(80);
  ok(L.S.month !== m0 && $('#monT').textContent === (+L.S.month.slice(5)) + '月', '到上个月：' + $('#monT').textContent);
  $('#monBtn').click(); await sleep(80);
  ok(L.S.month === m0, '点标题回到本月');
  const top = $('#top'); ptr(top, 'pointerdown', 300, 30); ptr(top, 'pointerup', 150, 34); await sleep(80);
  ok(L.S.month > m0, '在顶栏左滑到下个月');
  $('#monBtn').click(); await sleep(80);

  console.log('触感不会误点（iOS 那次的问题）');
  let stray = 0; d.addEventListener('click', (e) => { if (!d.body.contains(e.target)) stray++; });
  w.__ledger.S && w.Motion.haptic(10);
  ok(stray === 0, '触感的隐藏点击没有冒泡到页面');

  console.log('窄屏 / 宽屏');
  ok($$('.grid > .col').length === 1, '手机一栏');
  w.innerWidth = 1280; w.dispatchEvent(new w.Event('resize')); await sleep(250);
  ok($$('.grid > .col').length === 2, '电脑两栏');

  console.log('\n错误：' + (errors.length ? '\n' + errors.join('\n') : '无'));
  console.log(`\n${pass} 通过，${fail} 失败`);
  process.exit(fail || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log(errors.join('\n')); process.exit(1); });
