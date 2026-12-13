#!/usr/bin/env node
/* 记账 · 自托管服务器
 * 一个进程，一个 SQLite 文件，零第三方依赖（需要 Node.js 22.13 或更新版本）。
 * 启动：node server.js
 * 环境变量：HOST（默认所有网卡）、PORT（默认 3100）、LEDGER_DB（默认 ./data/ledger.db）
 *           LEDGER_ORIGIN 对外地址，只用于接口文档（比如 https://example.com/account）
 *           LEDGER_TOKEN 可选：额外认这个令牌（列表里显示为「环境变量 LEDGER_TOKEN」）
 *           LEDGER_INTERNAL_TOKEN 可选：给本机「规划」转发 MCP 用的内部令牌（只认请求头，不显示在令牌列表里）
 *           LEDGER_INSECURE_COOKIE=1 不走 HTTPS 时用（登录 cookie 去掉 Secure）
 *           LEDGER_FX=off 关掉每日联网更新汇率
 * 设密码：node server.js passwd（交互输入，不回显；改完所有设备要重新登录）
 * 登录：网页用密码登录；每个 agent / bot 用自己的令牌（网页「设置 → Agent」里新建）
 * 接口：网页仪表盘 /、REST /api/*、MCP /mcp（Authorization: Bearer 令牌）或 /mcp/<令牌>
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const C = require('./core.js');

const ROOT = __dirname;
const PORT = +process.env.PORT || 3100;
const DB_PATH = process.env.LEDGER_DB || path.join(ROOT, 'data', 'ledger.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
const TABLES = ['tx', 'accounts', 'categories', 'budgets', 'recurring', 'changes'];
db.exec(`PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
${TABLES.map((t) => `CREATE TABLE IF NOT EXISTS ${t} (id INTEGER PRIMARY KEY, data TEXT NOT NULL);`).join('\n')}
CREATE INDEX IF NOT EXISTS tx_date ON tx(json_extract(data,'$.date'));`);

const getSetting = (k, d) => { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k); return r ? JSON.parse(r.value) : d; };
const setSetting = (k, v) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, JSON.stringify(v));

/* ---------- 登录和令牌 ----------
 * 网页：密码登录，每台设备一个会话（cookie 里是随机串，库里只存它的哈希）。
 * agent：每个一个令牌，库里只存哈希和前几位，明文只在新建时给一次。 */
db.exec(`CREATE TABLE IF NOT EXISTS auth_tokens (id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER);
CREATE TABLE IF NOT EXISTS auth_sessions (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, device TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL);`);
const sha = (x) => crypto.createHash('sha256').update(String(x)).digest('hex');
const rid = (n) => crypto.randomBytes(n || 6).toString('base64url');
const now = () => Date.now();
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 << 20 };
function addToken(name, tok, id) {
  const t = { id: id || rid(), name, hash: sha(tok), prefix: tok.slice(0, 7), created: now(), used: null };
  db.prepare('INSERT INTO auth_tokens(id,name,hash,prefix,created,used) VALUES(?,?,?,?,?,?)').run(t.id, t.name, t.hash, t.prefix, t.created, t.used);
  return t;
}
// 旧版只有一个令牌（存在 settings.api_token 里，明文）：转成列表里的「原令牌」，已经接上的地址照常能用；明文从库里删掉
{
  const old = getSetting('api_token', null);
  if (old) {
    db.exec('BEGIN');
    if (!db.prepare('SELECT 1 FROM auth_tokens WHERE hash=?').get(sha(old))) addToken('原令牌', old);
    db.prepare('DELETE FROM settings WHERE key=?').run('api_token');
    db.exec('COMMIT');
    console.log('旧令牌已转成令牌列表里的「原令牌」');
  }
  const env = process.env.LEDGER_TOKEN;
  if (env && !db.prepare('SELECT 1 FROM auth_tokens WHERE hash=?').get(sha(env))) addToken('环境变量 LEDGER_TOKEN', env);
}
// 内部令牌：给同一台机器上的「规划」转发 MCP 用（规划的 agent 令牌能直接记账）。不进令牌列表，只在请求头里认
const INTERNAL = process.env.LEDGER_INTERNAL_TOKEN ? sha(process.env.LEDGER_INTERNAL_TOKEN) : null;
function tokenAuth(tok, viaHeader) {
  if (!tok) return null;
  if (INTERNAL && viaHeader && crypto.timingSafeEqual(Buffer.from(sha(tok)), Buffer.from(INTERNAL))) return { kind: 'token', t: { id: 'internal', name: '规划转发' } };
  const t = db.prepare('SELECT * FROM auth_tokens WHERE hash=?').get(sha(tok));
  if (!t) return null;
  if (now() - (t.used || 0) > 60e3) db.prepare('UPDATE auth_tokens SET used=? WHERE id=?').run(now(), t.id);
  return { kind: 'token', t };
}
const COOKIE = 'ledger_s';
function cookies(req) { const o = {}; for (const x of (req.headers.cookie || '').split(';')) { const i = x.indexOf('='); if (i > 0) { try { o[x.slice(0, i).trim()] = decodeURIComponent(x.slice(i + 1).trim()); } catch (e) {} } } return o; }
function auth(req) {
  const c = cookies(req)[COOKIE];
  if (c) {
    const s = db.prepare('SELECT * FROM auth_sessions WHERE hash=?').get(sha(c));
    if (s) { if (now() - s.seen > 3600e3) db.prepare('UPDATE auth_sessions SET seen=? WHERE id=?').run(now(), s.id); return { kind: 'session', s }; }
  }
  const m = /^Bearer\s+(\S+)/i.exec(req.headers.authorization || '');
  return m ? tokenAuth(m[1], true) : null;
}
function checkPassword(pw) {
  const p = getSetting('password', null); if (!p) return false;
  const h = crypto.scryptSync(String(pw), Buffer.from(p.salt, 'base64url'), 32, SCRYPT);
  return crypto.timingSafeEqual(h, Buffer.from(p.hash, 'base64url'));
}
const cookieFlags = () => 'Path=/; HttpOnly; SameSite=Lax' + (process.env.LEDGER_INSECURE_COOKIE === '1' ? '' : '; Secure');
const ipOf = (req) => String(req.headers['x-real-ip'] || req.socket.remoteAddress || '');
const fails = new Map(); // ip -> [失败时间]
function uaName(ua) {
  ua = ua || '';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '设备';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return os + (br ? ' · ' + br : '');
}

/* ---------- 命令行：设密码 ---------- */
if (require.main === module && process.argv[2] === 'passwd') {
  const ask = (q) => new Promise((ok) => {
    process.stdout.write(q); let buf = '';
    const onData = (ch) => {
      for (const c of String(ch)) {
        if (c === '\n' || c === '\r' || c === '\u0004') { process.stdin.removeListener('data', onData); if (process.stdin.setRawMode) process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n'); return ok(buf); }
        if (c === '\u0003') process.exit(1);
        if (c === '\u007f' || c === '\b') buf = buf.slice(0, -1); else buf += c;
      }
    };
    if (process.stdin.setRawMode) process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.on('data', onData);
  });
  (async () => {
    const a = await ask('新密码：'), b = await ask('再输一次：');
    if (a !== b) { console.log('两次不一样，没改。'); process.exit(1); }
    if (a.length < 8) { console.log('至少 8 位，没改。'); process.exit(1); }
    const salt = crypto.randomBytes(16);
    setSetting('password', { salt: salt.toString('base64url'), hash: crypto.scryptSync(a, salt, 32, SCRYPT).toString('base64url') });
    db.exec('DELETE FROM auth_sessions'); // 改密码后所有设备都要重新登录
    console.log('密码已设好。之前登录过的设备都需要用新密码重新登录。');
    process.exit(0);
  })();
  return;
}

/* ---------- 读入和落盘 ---------- */
function load() {
  if (!getSetting('seeded', false)) {
    const s = C.seedState();
    db.exec('BEGIN');
    for (const t of TABLES) for (const row of s[t]) db.prepare(`INSERT INTO ${t}(id,data) VALUES(?,?)`).run(row.id, JSON.stringify(row));
    setSetting('state', { settings: s.settings, fx: s.fx, fxDate: s.fxDate, seq: s.seq });
    setSetting('seeded', true);
    db.exec('COMMIT');
  }
  const st = C.emptyState();
  for (const t of TABLES) st[t] = db.prepare(`SELECT data FROM ${t} ORDER BY id`).all().map((r) => JSON.parse(r.data));
  const meta = getSetting('state', {});
  Object.assign(st.settings, meta.settings || {}); Object.assign(st.fx, meta.fx || {}); st.fxDate = meta.fxDate || null;
  for (const t of TABLES) st.seq[t] = Math.max((meta.seq || {})[t] || 0, ...st[t].map((r) => r.id), 0);
  return st;
}
const L = new C.Ledger(load(), {
  onChange(table, op, row) {
    if (table === 'settings') { saveMeta(); return; }
    if (op === 'del') db.prepare(`DELETE FROM ${table} WHERE id=?`).run(row.id);
    else db.prepare(`INSERT INTO ${table}(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data`).run(row.id, JSON.stringify(row));
    saveMeta();
  },
});
function saveMeta() { setSetting('state', { settings: L.s.settings, fx: L.s.fx, fxDate: L.s.fxDate, seq: L.s.seq }); }
// 改动日志只留最近 2000 条
function trimChanges() { const n = L.s.changes.length; if (n > 2200) { const cut = L.s.changes.splice(0, n - 2000); db.prepare('DELETE FROM changes WHERE id<=?').run(cut[cut.length - 1].id); } }
// 账户里原来就有的钱不是收入：bot 想这样记时拦下来，让它改用 save_account
function noOpening(t) { if (t && /期初|初始余额|余额初始化|原有余额|起始余额/.test(String(t))) throw httpError(400, '账户原来就有的钱（期初余额）不要记成收入流水，否则收入和结余会算错。请用 save_account 设置这个账户的 openingBalance（先跟用户确认金额）。'); }
function txn(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); trimChanges(); return r; } catch (e) { db.exec('ROLLBACK'); reloadState(); throw e; } }
function reloadState() { L.s = load(); }

/* ---------- 汇率和周期账单（每小时看一次） ---------- */
async function refreshFx() {
  if (process.env.LEDGER_FX === 'off' || !L.s.settings.fxAuto) return;
  if (L.s.fxDate === L.today()) return;
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    if (j.result !== 'success' || !j.rates || !j.rates.CNY) return;
    const cny = j.rates.CNY, rates = {};
    for (const k of Object.keys(C.CUR)) { if (k === 'USDT') rates[k] = cny; else if (j.rates[k]) rates[k] = +(cny / j.rates[k]).toFixed(6); }
    txn(() => L.setFx(rates, L.today()));
    console.log('汇率已更新', L.s.fxDate, 'USD→CNY', cny);
  } catch (e) { console.log('汇率更新失败，继续用旧汇率：', e.message); }
}
function tick() { try { const made = txn(() => L.runRecurring()); if (made.length) console.log('周期账单入账', made.length, '笔'); } catch (e) { console.log('周期账单出错', e.message); } refreshFx(); }

/* ---------- HTTP ---------- */
const httpError = (status, msg) => Object.assign(new Error(msg), { status });
function send(res, status, body, headers) {
  const isStr = typeof body === 'string' || Buffer.isBuffer(body);
  res.writeHead(status, Object.assign({ 'Content-Type': isStr ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {}));
  res.end(isStr ? body : JSON.stringify(body));
}
function readBody(req, limit) {
  return new Promise((ok, bad) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > (limit || 5e6)) { bad(httpError(413, '内容太大')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8'))); req.on('error', bad);
  });
}
async function readJson(req) { const t = await readBody(req); if (!t) return {}; try { return JSON.parse(t); } catch { throw httpError(400, '请求体不是合法 JSON'); } }
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
function serveStatic(res, p) {
  if (p === '/') p = '/index.html';
  const file = p === '/core.js' ? path.join(ROOT, 'core.js') : path.normalize(path.join(ROOT, 'public', p));
  if (p !== '/core.js' && !file.startsWith(path.join(ROOT, 'public') + path.sep)) return send(res, 403, 'forbidden');
  fs.readFile(file, (err, buf) => { if (err) return send(res, 404, 'not found'); send(res, 200, buf, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); });
}
const num = (v) => (v == null || v === '' ? undefined : +v);

/* ---------- REST ---------- */
async function api(req, res, url, who) {
  const p = url.pathname, m = req.method;
  const q = Object.fromEntries(url.searchParams);
  const sessionOnly = () => { if (who.kind !== 'session') throw httpError(403, '这个操作只能在网页里登录后做'); };
  /* 账户和令牌 */
  if (p === '/api/me') return send(res, 200, { ok: true, kind: who.kind, device: who.s ? who.s.device : who.t.name, version: C.VERSION });
  if (p === '/api/logout' && m === 'POST') { sessionOnly(); db.prepare('DELETE FROM auth_sessions WHERE id=?').run(who.s.id); return send(res, 200, { ok: true }, { 'Set-Cookie': COOKIE + '=; Max-Age=0; ' + cookieFlags() }); }
  if (p === '/api/sessions' && m === 'GET') { sessionOnly(); return send(res, 200, { sessions: db.prepare('SELECT id,device,created,seen FROM auth_sessions ORDER BY seen DESC').all().map((s) => Object.assign({}, s, { current: s.id === who.s.id })) }); }
  if (p === '/api/sessions/others' && m === 'DELETE') { sessionOnly(); const r = db.prepare('DELETE FROM auth_sessions WHERE id<>?').run(who.s.id); return send(res, 200, { ok: true, removed: Number(r.changes) }); }
  if (p === '/api/tokens' && m === 'GET') { sessionOnly(); return send(res, 200, { tokens: db.prepare('SELECT id,name,prefix,created,used FROM auth_tokens ORDER BY created').all() }); }
  if (p === '/api/tokens' && m === 'POST') {
    sessionOnly();
    const name = String((await readJson(req)).name || '').trim().slice(0, 40) || 'Agent';
    const tok = 'lg_' + crypto.randomBytes(24).toString('base64url');
    const t = addToken(name, tok);
    return send(res, 200, { id: t.id, name, token: tok }); // 明文只在这一次返回
  }
  let tm;
  if ((tm = p.match(/^\/api\/tokens\/([\w-]+)$/)) && m === 'DELETE') { sessionOnly(); const r = db.prepare('DELETE FROM auth_tokens WHERE id=?').run(tm[1]); return send(res, 200, { ok: true, deleted: Number(r.changes) }); }
  if (p === '/api/ping') return send(res, 200, { ok: true, version: C.VERSION, lastChange: L.s.changes.length ? L.s.changes[L.s.changes.length - 1].id : 0 });
  if (p === '/api/view' && m === 'GET') return send(res, 200, q.week ? L.weekView(q.week) : L.view(q.month));
  if (p === '/api/meta' && m === 'GET') return send(res, 200, L.meta());
  if (p === '/api/since' && m === 'GET') return send(res, 200, { ids: L.lastBotChanges(+q.id || 0) });
  if (p === '/api/tx' && m === 'GET') {
    const list = L.filterTx({ from: q.from, to: q.to, month: q.month, type: q.type, accountId: num(q.accountId), categoryId: num(q.categoryId), tag: q.tag, q: q.q, needsReview: q.needsReview == null ? undefined : q.needsReview === 'true' });
    return send(res, 200, { total: list.length, items: list.slice(0, +q.limit || 300).map((t) => L.pub(t)) });
  }
  if (p === '/api/parse' && m === 'POST') { const b = await readJson(req); return send(res, 200, { items: L.parse(b.text || '').map((d) => Object.assign(L.pub(Object.assign({ id: 0 }, L.clean(Object.assign({}, d, { reasons: undefined })))), { unsure: d.reasons })) }); }
  if (p === '/api/quick' && m === 'POST') { const b = await readJson(req); return send(res, 200, txn(() => L.quickAdd(b.text || '', b.by === 'bot' || who.kind === 'token' ? 'bot' : 'web'))); }
  if (p === '/api/tx' && m === 'POST') { const b = await readJson(req); return send(res, 200, L.pub(txn(() => L.addTx(b, 'web')))); }
  let mm;
  if ((mm = p.match(/^\/api\/tx\/(\d+)$/))) {
    if (m === 'GET') { const t = L.txById(+mm[1]); if (!t) throw httpError(404, '找不到这笔'); return send(res, 200, L.pub(t)); }
    if (m === 'PATCH') { const b = await readJson(req); return send(res, 200, L.pub(txn(() => L.updateTx(+mm[1], b, 'web')))); }
    if (m === 'DELETE') return send(res, 200, L.pub(txn(() => L.deleteTx(+mm[1], 'web'))));
  }
  if (p === '/api/undo' && m === 'POST') { const ch = txn(() => L.undo('web')); return send(res, 200, { undone: ch ? ch.action : null }); }
  if (p === '/api/settings' && m === 'PATCH') { const b = await readJson(req); txn(() => L.setSettings(b)); return send(res, 200, L.meta()); }
  if (p === '/api/fx/refresh' && m === 'POST') { L.s.fxDate = null; await refreshFx(); return send(res, 200, { fx: L.s.fx, fxDate: L.s.fxDate }); }
  if (p === '/api/accounts' && m === 'POST') { const b = await readJson(req); return send(res, 200, txn(() => L.saveAccount(b))); }
  if (p === '/api/categories' && m === 'POST') { const b = await readJson(req); return send(res, 200, txn(() => L.saveCategory(b))); }
  if (p === '/api/budget' && m === 'POST') { const b = await readJson(req); return send(res, 200, { budget: txn(() => L.setBudget(b.month, b.categoryId, b.amount)) }); }
  if (p === '/api/recurring' && m === 'POST') { const b = await readJson(req); return send(res, 200, txn(() => L.saveRecurring(b))); }
  if ((mm = p.match(/^\/api\/recurring\/(\d+)$/)) && m === 'DELETE') return send(res, 200, { deleted: !!txn(() => L.deleteRecurring(+mm[1])) });
  if (p === '/api/export.csv' && m === 'GET') return send(res, 200, L.toCSV(), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="ledger-' + L.today() + '.csv"' });
  if (p === '/api/import' && m === 'POST') { const text = await readBody(req, 2e7); return send(res, 200, url.searchParams.get('commit') === '1' ? txn(() => L.importCSV(text, true)) : L.importCSV(text, false)); }
  throw httpError(404, '没有这个接口');
}

/* ---------- MCP（给 Claude 用） ---------- */
const S = (props, req) => ({ type: 'object', properties: props, required: req || [] });
const str = (d) => ({ type: 'string', description: d }), nmb = (d) => ({ type: 'number', description: d }), int = (d) => ({ type: 'integer', description: d }), bool = (d) => ({ type: 'boolean', description: d });
const txFields = {
  type: { type: 'string', enum: ['expense', 'income', 'transfer'], description: '支出 expense / 收入 income / 转账 transfer' },
  amount: nmb('金额，按正常写法，比如 35.5（不是分）'), currency: str('币种代码，如 CNY、USD；不填则用账户的币种'),
  account: str('账户名或别名，如 支付宝、微信、美元卡'), toAccount: str('转账的转入账户'), toAmount: nmb('转入账户实际收到的金额（跨币种转账时填）'),
  category: str('分类名，如 餐饮、交通'), date: str('YYYY-MM-DD，北京时间'), time: str('HH:mm'), note: str('备注'), tags: { type: 'array', items: { type: 'string' } },
};
const TOOLS = [
  { name: 'quick_add', description: '把一句话记成账，能一次记多笔（换行或分号分开）。会自动认金额、币种、日期、账户、分类和收支方向；拿不准分类的会标成待确认。用户说「午饭 35」「昨天打车 28 支付宝」「收到客户尾款 3000 刀」时用它。返回记好的每一笔和本月预算剩余。账户里原来就有的钱（期初余额）不要用它记，用 save_account。', inputSchema: S({ text: str('用户的原话') }, ['text']) },
  { name: 'add_transaction', description: '按字段精确记一笔。账户的期初余额不要记成收入，用 save_account 的 openingBalance。', inputSchema: S(txFields, ['amount']) },
  { name: 'update_transaction', description: '改一笔账。只传要改的字段。confirm=true 表示把待确认的这笔确认掉。', inputSchema: S(Object.assign({ id: int('账目 id'), confirm: bool('确认这笔') }, txFields), ['id']) },
  { name: 'undo', description: '撤销最近一次改动（记账、修改或删除）。', inputSchema: S({}) },
  { name: 'delete_transaction', description: '删除一笔账。删之前先问用户。', inputSchema: S({ id: int('账目 id') }, ['id']) },
  { name: 'list_transactions', description: '查账目。可按时间段、分类、账户、标签、关键词、待确认筛选。', inputSchema: S({ from: str('起始日 YYYY-MM-DD'), to: str('结束日'), month: str('YYYY-MM'), type: str('expense/income/transfer'), category: str('分类名'), account: str('账户名'), tag: str('标签'), q: str('关键词'), needsReview: bool('只看待确认'), limit: int('最多几条，默认 50') }) },
  { name: 'get_summary', description: '某段时间的收入、支出、结余，可按分类/账户/标签/日/月分组。金额都已折成主币种。', inputSchema: S({ from: str('起始日，默认本月 1 号'), to: str('结束日，默认今天'), groupBy: { type: 'string', enum: ['category', 'account', 'tag', 'day', 'month'] } }) },
  { name: 'get_budget_status', description: '本月（或指定月）预算用了多少、还剩多少、每天还能花多少，以及各分类预算。', inputSchema: S({ month: str('YYYY-MM，默认本月') }) },
  { name: 'list_accounts', description: '所有账户和余额、净资产。', inputSchema: S({}) },
  { name: 'list_categories', description: '所有分类。', inputSchema: S({}) },
  { name: 'add_category', description: '新建或修改分类。新建前先问用户。', inputSchema: S({ name: str('分类名'), kind: { type: 'string', enum: ['expense', 'income'] }, parent: str('上级分类名'), keywords: { type: 'array', items: { type: 'string' } } }, ['name']) },
  { name: 'set_budget', description: '设预算。categoryId 不填就是总预算；month 填 default 表示每个月都用。amount 填 0 表示取消。改之前先问用户。', inputSchema: S({ amount: nmb('金额，主币种'), month: str('YYYY-MM 或 default'), category: str('分类名，不填为总预算') }, ['amount']) },
  { name: 'save_account', description: '新建或修改账户（钱包、借记卡、信用卡、现金、虚拟货币等）。新建前先问用户，把名称、类型、币种、期初余额、别名跟用户确认好再建。修改已有账户时传 id（从 list_accounts 拿）或 account（现在的名字），只传要改的字段。别名是用户说话时对这个账户的叫法，不能和别的账户的名字或别名重复，重复会被拒绝并告诉你是哪个账户。头像可以设 emoji 和颜色。卡面（账户页上那张卡）可以设：底色 color（和头像共用）、花纹 cardPattern、卡上的大字 cardText、字的颜色 cardInk；用户说「把招行那张卡换成斜纹」「卡上写个『招』」「卡面换成深色字」「这张卡只显示照片」时用它，改前把要改成什么跟用户说清楚。头像图片和卡面背景图只能在网页上传，这里只能用 removeCardImage 去掉背景图。', inputSchema: S({ id: int('要修改的账户 id；新建不填'), account: str('要修改的账户现在的名字或别名；新建不填'), name: str('账户名称，比如 招行万事达'), kind: { type: 'string', enum: ['wallet', 'debit', 'credit', 'cash', 'crypto', 'other'], description: '钱包 wallet / 借记卡 debit / 信用卡 credit / 现金 cash / 虚拟货币 crypto（交易所、链上钱包、冷钱包）/ 其他 other' }, currency: str('币种代码，如 CNY、USD，默认 CNY'), openingBalance: nmb('期初余额，按正常写法，比如 1200.5；信用卡欠款写负数'), aliases: { type: 'array', items: { type: 'string' }, description: '别名，比如 ["招行信用卡","万事达"]；修改时传完整列表（会替换原来的）' }, archived: bool('停用这个账户（不再出现在选择里，历史账目保留）'), emoji: str('头像用的 emoji，比如 💳；传空字符串换回默认的首字头像'), color: str('颜色，#RRGGBB，头像和卡面底色共用，比如 #a9dcff（粉彩色最好看：#a9dcff 天蓝、#b4edc0 薄荷、#f3dc8a 奶黄、#ffc9a8 杏、#ffc1d9 粉、#d5c9ff 薰衣草、#9fe6d6 青、#ffb3a7 珊瑚、#e8d5b5 奶茶）'), cardPattern: { type: 'string', enum: ['', 'none', 'arc', 'stripe', 'dots', 'wave', 'check', 'grid'], description: '卡面花纹：空字符串 = 跟着账户类型（借记卡圆弧、信用卡斜纹、钱包圆点、现金波纹、其他棋格）；none 无花纹；arc 圆弧；stripe 斜纹；dots 圆点；wave 波纹；check 棋格；grid 网格' }, cardText: str('卡上压出卡边的大字，最多 3 个字（多的会截掉），比如「招」「工行」「USD」；空字符串 = 用头像（emoji 或名字第一个字）'), cardInk: { type: 'string', enum: ['', 'dark', 'light'], description: '卡上字的颜色：空字符串 = 自动（浅色底用深色字，深色底或有背景图用浅色字）；dark 深色；light 浅色' }, cardMode: { type: 'string', enum: ['', 'photo', 'photo-bal'], description: '卡面内容：空字符串 = 完整（名称、余额、大字、花纹都在）；photo = 纯图片，只显示底色或背景图，名称、余额、大字、花纹、别名、类型都不显示（适合上传了真实卡片照片）；photo-bal = 纯图片，右上角留一个小余额' }, cardNoText: bool('true = 卡面右下角不显示大字（也不用头像顶上），false = 恢复显示；只在用户说「卡上那个字不要了」「隐藏右下角的字」时改'), removeCardImage: bool('去掉网页上传的卡面背景图') }) },
  { name: 'list_recurring', description: '周期账单（房租、订阅等）和下次日期。', inputSchema: S({}) },
  { name: 'save_recurring', description: '新建或修改周期账单。新建前先问用户。', inputSchema: S({ id: int('改已有的就填'), type: str('expense/income'), amount: nmb('金额'), currency: str('币种'), account: str('账户'), category: str('分类'), note: str('名称'), freq: { type: 'string', enum: ['monthly', 'weekly', 'yearly'] }, day: int('每月几号'), weekday: int('每周几，0=周一'), month: int('每年几月'), autoConfirm: bool('到期直接入账，不用确认') }, ['amount', 'note']) },
];
const pubList = (list, n) => list.slice(0, n || 50).map((t) => { const x = L.pub(t); return { id: x.id, type: x.type, date: x.date, time: x.time, amount: x.display, currency: x.currency, mainAmount: C.fmtMoney(x.mainAmount, x.mainCur), category: x.categoryName, account: x.accountName, toAccount: x.toAccountName || undefined, note: x.note, tags: x.tags, needsReview: x.needsReview || undefined, source: x.source }; });
const fields = (a) => {
  const o = {}; for (const k of ['type', 'currency', 'account', 'toAccount', 'category', 'date', 'time', 'note', 'tags']) if (a[k] != null) o[k] = a[k];
  if (a.amount != null) o.amountValue = a.amount; if (a.toAmount != null) o.toAmount = C.toMinor(a.toAmount, (L.findAccount(a.toAccount) || {}).currency || 'CNY');
  return o;
};
function callTool(name, a) {
  a = a || {};
  switch (name) {
    case 'quick_add': { noOpening(a.text); const r = txn(() => L.quickAdd(a.text, 'bot')); if (!r.items.length) return { ok: false, message: '没认出金额，问一下用户花了多少' }; return { items: r.items.map((i) => Object.assign(pubList([i.tx])[0], { unsure: i.unsure.length ? i.unsure : undefined })), budget: r.budget.text }; }
    case 'add_transaction': { noOpening(a.note); noOpening(a.category); const t = txn(() => L.addTx(Object.assign({ type: 'expense', source: 'bot' }, fields(a)), 'bot')); return { item: pubList([t])[0], budget: L.budgetStatus().text }; }
    case 'update_transaction': { const p = fields(a); if (a.confirm) p.confirm = true; return { item: pubList([txn(() => L.updateTx(a.id, p, 'bot'))])[0] }; }
    case 'undo': { const ch = txn(() => L.undo('bot')); return ch ? { undone: ch.action, item: pubList([ch.after || ch.before])[0] } : { undone: null, message: '没有可以撤销的改动' }; }
    case 'delete_transaction': return { deleted: pubList([txn(() => L.deleteTx(a.id, 'bot'))])[0] };
    case 'list_transactions': {
      const acc = a.account ? L.findAccount(a.account) : null, cat = a.category ? L.findCategory(a.category) : null;
      const list = L.filterTx({ from: a.from, to: a.to, month: a.month, type: a.type, accountId: acc && acc.id, categoryId: cat && cat.id, tag: a.tag, q: a.q, needsReview: a.needsReview });
      return { total: list.length, items: pubList(list, a.limit || 50) };
    }
    case 'get_summary': { const t = L.today(); const r = L.summary(a.from || t.slice(0, 8) + '01', a.to || t, a.groupBy || 'category'); return { from: r.from, to: r.to, income: r.incomeText, expense: r.expenseText, net: r.netText, groups: r.groups.map((g) => ({ name: g.label, expense: g.expenseText, income: g.incomeText, count: g.count })) }; }
    case 'get_budget_status': { const b = L.budgetStatus(a.month); return { text: b.text, month: b.month, total: C.fmtMoney(b.total, b.currency), spent: C.fmtMoney(b.spent, b.currency), left: C.fmtMoney(b.left, b.currency), perDay: C.fmtMoney(b.perDay, b.currency), daysLeft: b.daysLeft, over: b.over, categories: b.categories.map((c) => ({ name: c.name, budget: C.fmtMoney(c.budget, b.currency), spent: C.fmtMoney(c.spent, b.currency), over: c.over })) }; }
    case 'list_accounts': { const v = L.accountsView(); return { netWorth: v.netDisplay, accounts: v.list.map((x) => ({ id: x.id, name: x.name, kind: C.ACCOUNT_KINDS[x.kind], currency: x.currency, balance: x.display, aliases: x.aliases })) }; }
    case 'list_categories': return { categories: L.s.categories.filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name, kind: c.kind, parent: c.parentId ? (L.category(c.parentId) || {}).name : undefined })) };
    case 'add_category': { const cur = L.s.categories.find((c) => c.name === a.name && c.kind === (a.kind || 'expense')); const c = txn(() => L.saveCategory(Object.assign(cur ? { id: cur.id } : {}, { name: a.name, kind: a.kind || 'expense', parent: a.parent, keywords: a.keywords }))); return { category: { id: c.id, name: c.name, kind: c.kind } }; }
    case 'set_budget': { const cat = a.category ? L.findCategory(a.category, 'expense') : null; if (a.category && !cat) throw httpError(400, '找不到分类：' + a.category); txn(() => L.setBudget(a.month || 'default', cat ? cat.id : null, C.toMinor(a.amount || 0, L.s.settings.mainCur))); return { ok: true, budget: L.budgetStatus().text }; }
    case 'save_account': {
      let cur = null;
      if (a.id != null || a.account) { cur = a.id != null ? L.account(+a.id) : L.findAccount(a.account); if (!cur) throw httpError(400, '找不到要修改的账户：' + (a.id != null ? 'id ' + a.id : a.account)); }
      else if (!a.name) throw httpError(400, '新建账户要有名称');
      const p = cur ? { id: cur.id } : {};
      for (const k of ['name', 'kind', 'currency', 'aliases', 'archived', 'emoji', 'color', 'cardPattern', 'cardText', 'cardInk', 'cardMode', 'cardNoText']) if (a[k] != null) p[k] = a[k];
      if (a.removeCardImage) p.cardImage = '';
      if (a.openingBalance != null) p.openingValue = +a.openingBalance;
      const r = txn(() => L.saveAccount(p));
      const v = L.accountsView().list.find((x) => x.id === r.id) || {};
      return { [cur ? 'updated' : 'created']: { id: r.id, name: r.name, kind: C.ACCOUNT_KINDS[r.kind], currency: r.currency, openingBalance: C.fmtMoney(r.openingBalance, r.currency), balance: v.display, aliases: r.aliases, emoji: r.emoji || '', color: r.color, hasPhoto: !!r.avatar, card: { pattern: r.cardPattern || '跟类型', text: r.cardText || '用头像', ink: r.cardInk || '自动', bigText: r.cardNoText ? '不显示' : '显示', mode: r.cardMode === 'photo' ? '纯图片' : r.cardMode === 'photo-bal' ? '纯图片+小余额' : '完整', hasImage: !!r.cardImage }, archived: !!r.archived } };
    }
    case 'list_recurring': return { items: L.s.recurring.map((r) => ({ id: r.id, note: r.note, amount: C.fmtMoney(r.amount, r.currency, { short: true }), rule: r.rule, nextDate: r.nextDate, autoConfirm: r.autoConfirm, active: r.active })) };
    case 'save_recurring': { const r = txn(() => L.saveRecurring({ id: a.id, type: a.type || 'expense', amountValue: a.amount, currency: a.currency || L.s.settings.defaultCur, account: a.account, category: a.category, note: a.note, rule: { freq: a.freq || 'monthly', day: a.day, weekday: a.weekday, month: a.month }, autoConfirm: !!a.autoConfirm })); return { id: r.id, note: r.note, nextDate: r.nextDate }; }
  }
  throw httpError(400, '没有这个工具：' + name);
}
async function mcp(req, res) {
  if (req.method === 'DELETE') { res.writeHead(204); return res.end(); }
  if (req.method !== 'POST') return send(res, 405, { error: '只支持 POST' }, { Allow: 'POST' });
  const msg = await readJson(req);
  const one = async (m) => {
    const reply = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') return reply({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: '记账', version: C.VERSION }, instructions: '这是用户的个人账本。金额按北京时间记账。用户随口说的花销和收入用 quick_add 直接记，记完用一句话回报；删除、新建分类、改预算前先问用户。' });
    if (m.method && m.method.startsWith('notifications/')) return null;
    if (m.method === 'ping') return reply({});
    if (m.method === 'tools/list') return reply({ tools: TOOLS });
    if (m.method === 'tools/call') {
      try { const out = callTool(m.params.name, m.params.arguments); return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] }); }
      catch (e) { return reply({ content: [{ type: 'text', text: '出错了：' + e.message }], isError: true }); }
    }
    return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'method not found' } };
  };
  if (Array.isArray(msg)) { const out = (await Promise.all(msg.map(one))).filter(Boolean); return out.length ? send(res, 200, out) : send(res, 202, ''); }
  const out = await one(msg); return out ? send(res, 200, out) : send(res, 202, '');
}

/* ---------- 给 agent 看的接口说明 ---------- */
function DOCS() {
  const O = (process.env.LEDGER_ORIGIN || 'https://你的域名').replace(/\/$/, '');
  return `# 记账 · Agent 接口

所有接口都要带令牌：\`Authorization: Bearer <令牌>\`。令牌在网页「设置 → Agent」里新建，每个 agent 用一个。

## MCP（推荐）
- 地址：\`${O}/mcp\`（Streamable HTTP，无状态），请求头带 \`Authorization: Bearer <令牌>\`
- 客户端不能加请求头时（比如 Claude 的自定义连接器），用 \`${O}/mcp/<令牌>\`（令牌就在地址里，地址要当密码保管）
- 工具：${TOOLS.map((t) => '`' + t.name + '`').join('、')}

## REST
基础地址：\`${O}/api\`。返回里的 \`amount\` 是以「分」为单位的整数（美元也是美分）；一句话记账用 /quick 最省事。

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | /quick {"text":"午饭 35；打车 22 支付宝","by":"bot"} | 一句话记账，能一次记多笔 |
| POST | /parse {"text":"…"} | 只解析，不记 |
| GET | /tx?from=&to=&month=YYYY-MM&type=&accountId=&categoryId=&tag=&q=&needsReview=true&limit= | 查流水 |
| GET | /tx/:id | 单笔 |
| POST | /tx | 按字段记一笔：type、amountValue（正常写法，如 35.5）或 amount（分）、currency、accountId、toAccountId、categoryId、date、time、note、tags |
| PATCH | /tx/:id | 改一笔（只传要改的字段；{"confirm":true} 确认待确认的） |
| DELETE | /tx/:id | 删一笔 |
| POST | /undo | 撤销最近一次改动 |
| GET | /view?month=YYYY-MM 或 /view?week=YYYY-MM-DD | 看板数据（按月或按那天所在的周一到周日）：收支、预算、分类、每天花销、流水 |
| GET | /meta | 账户、分类、预算、周期账单、汇率 |
| GET | /export.csv | 导出全部流水 |

日期按北京时间。
`;
}

/* ---------- 路由 ---------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  try {
    // ---- 不需要登录的 ----
    if (p === '/api/docs') return send(res, 200, DOCS(), { 'Content-Type': 'text/markdown; charset=utf-8' });
    if (p === '/api/login' && req.method === 'POST') {
      const ip = ipOf(req), f = (fails.get(ip) || []).filter((x) => now() - x < 15 * 60e3);
      if (f.length >= 8) return send(res, 429, { error: '试错太多次了，15 分钟后再试' });
      if (!getSetting('password', null)) return send(res, 503, { error: '还没设密码。在服务器上运行：ledger-passwd' });
      const { password } = await readJson(req);
      if (!checkPassword(password || '')) { f.push(now()); fails.set(ip, f); await new Promise((r) => setTimeout(r, 600)); return send(res, 401, { error: '密码不对' }); }
      fails.delete(ip);
      const tok = rid(32);
      db.prepare('INSERT INTO auth_sessions(id,hash,device,created,seen) VALUES(?,?,?,?,?)').run(rid(), sha(tok), uaName(req.headers['user-agent']), now(), now());
      return send(res, 200, { ok: true }, { 'Set-Cookie': COOKIE + '=' + tok + '; Max-Age=315360000; ' + cookieFlags() });
    }
    // 旧版的「带令牌的登录链接」不再用：令牌只给 agent，网页用密码
    if (p === '/login') return send(res, 302, '', { Location: '/' });
    // ---- MCP ----
    let mu;
    if ((mu = /^\/mcp\/([\w-]+)$/.exec(p))) {
      // 地址里带令牌（给不能加请求头的客户端，比如 Claude 的自定义连接器）：只认 agent 令牌
      const w = tokenAuth(mu[1]); if (!w) return send(res, 401, { error: '令牌不对或已删除' });
      return await mcp(req, res);
    }
    if (p === '/mcp') {
      const who = auth(req);
      if (!who) return send(res, 401, { error: '需要令牌：Authorization: Bearer <令牌>' }, { 'WWW-Authenticate': 'Bearer' });
      return await mcp(req, res);
    }
    if (p.startsWith('/api/')) {
      const who = auth(req);
      if (!who) return send(res, 401, { error: '没有登录' });
      return await api(req, res, url, who);
    }
    return serveStatic(res, p);
  } catch (e) { send(res, e.status || 500, { error: e.message }); if (!e.status) console.error(e); }
});
if (require.main === module) {
  server.listen(PORT, process.env.HOST || undefined, () => { // HOST=127.0.0.1 只给本机的反向代理用
    console.log(`记账 ${C.VERSION} 在 http://localhost:${PORT}`);
    if (!getSetting('password', null)) console.log('还没设登录密码：运行 node server.js passwd');
    console.log(`agent 令牌 ${db.prepare('SELECT COUNT(*) n FROM auth_tokens').get().n} 个，在网页「设置 → Agent」里管理`);
  });
  tick(); setInterval(tick, 3600e3);
}
module.exports = { server, L, callTool, db, addToken };
