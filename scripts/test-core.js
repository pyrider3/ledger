// 核心逻辑自测：解析、入账、撤销、预算、周期账单、CSV 往返。用法：node scripts/test-core.js
const C = require('../core.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const L = new C.Ledger(C.seedState());
const one = (s) => L.parse(s)[0];
const name = (t) => (L.category(t.categoryId) || {}).name;
const acc = (id) => (L.account(id) || {}).name;

console.log('解析');
let t = one('午饭 35'); ok(t.type === 'expense' && t.amount === 3500 && name(t) === '餐饮', '午饭 35 → 餐饮 ¥35');
t = one('昨天打车 28 支付宝'); ok(t.date === C.addDays(C.nowIn().ymd, -1) && acc(t.accountId) === '支付宝' && name(t) === '交通', '昨天打车 28 支付宝');
t = one('收到客户尾款 3000 刀'); ok(t.type === 'income' && t.currency === 'USD' && t.amount === 300000, '收到客户尾款 3000 刀 → 收入 $3000');
t = one('咖啡 5.5 美元'); ok(t.currency === 'USD' && t.amount === 550, '咖啡 5.5 美元');
ok(L.parse('星巴克 38；地铁 4').length === 2, '一句话两笔');
t = one('12月3号 买书 89 #学习'); ok(/-12-03$/.test(t.date) && t.tags.includes('学习'), '日期和标签');
t = one('晚上8点 火锅 268 微信'); ok(t.time === '20:00' && acc(t.accountId) === '微信', '晚上8点 → 20:00');
t = one('+500 红包'); ok(t.type === 'income', '+500 红包 → 收入');
t = L.quickAdd('给小王 200', 'bot').items[0].tx; ok(t.needsReview, '给小王 200 → 待确认');
t = one('还信用卡 2000'); ok(t.type === 'transfer' && acc(t.toAccountId) === '信用卡', '还信用卡 → 转账到信用卡');
t = one('提现 1000'); ok(t.type === 'transfer' && acc(t.toAccountId) === '银行卡', '提现 → 转到银行卡');
t = one('充值 100 微信'); ok(t.type === 'transfer' && acc(t.toAccountId) === '微信', '充值 100 微信 → 转到微信');
ok(one('今天心情不错') == null || one('今天心情不错').amount == null || L.parse('今天心情不错').length === 0, '没有金额不记');

console.log('入账、改、撤销');
const r = L.quickAdd('午饭 35；咖啡 20', 'bot'); ok(r.items.length === 2, 'quickAdd 两笔');
const id = r.items[0].tx.id;
L.updateTx(id, { amount: 4000 }, 'web'); ok(L.txById(id).amount === 4000, '改金额');
L.undo('web'); ok(L.txById(id).amount === 3500, '撤销改动');
L.deleteTx(id, 'web'); ok(!L.txById(id), '删除'); L.undo('web'); ok(!!L.txById(id), '撤销删除');

console.log('预算和看板');
L.setBudget('default', null, C.toMinor(6000, 'CNY'));
const ym = C.nowIn().ymd.slice(0, 7);
const v = L.view(ym); ok(v.budget.total === 600000 && v.budget.left === 600000 - v.expense, '还能花 = 预算 − 本月支出');
ok(v.cumulative.length === C.daysInMonth(ym), '累计曲线每天一个点');

console.log('周期账单');
const rec = L.saveRecurring({ name: '房租', amount: 300000, currency: 'CNY', type: 'expense', categoryId: L.findCategory('住房').id, accountId: L.findAccount('银行卡').id, rule: { freq: 'monthly', day: 1 }, nextDate: C.addMonths(ym, -1) + '-01' });
const n0 = L.s.tx.length; L.runRecurring(); const n1 = L.s.tx.length; L.runRecurring();
ok(n1 > n0 && L.s.tx.length === n1, '到期自动记，重复跑不重记（记了 ' + (n1 - n0) + ' 笔）');

console.log('CSV');
const D = new C.Ledger(C.demoState(Date.now()));
const csv = D.toCSV(); const back = D.importCSV(csv, false);
ok(back.count === 0, '导出再导回：全部认成重复（可导 ' + back.count + '，跳过 ' + back.skipped + '）');
const E = new C.Ledger(C.seedState());
const r2 = E.importCSV(csv, false); ok(r2.count === D.s.tx.length, '导进空账本：' + r2.count + ' 笔');
const ali = '交易时间,交易分类,交易对方,商品说明,收/支,金额,收/付款方式,交易状态\n2026-12-01 12:30:00,餐饮美食,某面馆,牛肉面,支出,32.00,余额宝,交易成功\n2026-12-02 09:00:00,转账红包,张三,红包,收入,88.00,余额宝,交易成功\n2026-12-03 10:00:00,日用百货,超市,纸巾,支出,15.00,花呗,交易关闭\n';
const r3 = E.importCSV(ali, false); ok(r3.count === 2 && r3.skipped === 1, '支付宝格式：2 笔，跳过 1 笔已关闭');

console.log(`\n${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
