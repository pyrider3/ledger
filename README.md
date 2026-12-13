# 记账

一个人用的记账系统。平时由 Claude 通过 MCP 帮你记，网页只是看账的仪表盘（也能手动补记、改、删）。

- 零依赖：Node 22.13 以上，自带的 `node:sqlite` 存数据。
- 和「规划」是两个独立的服务、独立的数据库，互不影响。

## 跑起来

```bash
node --no-warnings server.js          # 默认端口 3100，数据在 ./data/ledger.db
```

或者用 Docker：

```bash
docker build -t ledger .
docker run -d --name ledger -p 3100:3100 -v ledger-data:/app/data ledger
```

然后设登录密码（交互输入，不回显；改密码后所有设备要重新登录）：

```bash
node --no-warnings server.js passwd
```

- 网页：用密码登录，每台设备记住登录；「设置 → 账户」能看到已登录的设备、退出其他设备。
- agent：在「设置 → Agent」里给每个 agent 新建一个令牌（只显示一次），不用了就删掉。

请放在 HTTPS 后面（反向代理即可）。登录 cookie 带 Secure，只在 HTTPS 下生效；只在本机用 http 试的话设 `LEDGER_INSECURE_COOKIE=1`。

从 L1212-2 升级：旧版那一个令牌会自动变成令牌列表里的「原令牌」，已经接好的 `/mcp/<令牌>` 地址照常能用；旧版「带令牌的登录链接」不再用，网页改成密码登录。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | 3100 | 端口 |
| `LEDGER_DB` | `./data/ledger.db` | 数据库文件 |
| `LEDGER_ORIGIN` | 无 | 对外地址，只用在接口说明里，比如 `https://example.com/account` |
| `LEDGER_TOKEN` | 无 | 可选：额外认这个 agent 令牌 |
| `LEDGER_INTERNAL_TOKEN` | 无 | 可选：同一台机器上的「规划」把 MCP 合并过来时用的内部令牌，只认 `Authorization: Bearer` 请求头，不显示在令牌列表里 |
| `LEDGER_INSECURE_COOKIE` | 无 | 设成 `1` 时登录 cookie 去掉 Secure（只在本机 http 测试用） |
| `LEDGER_FX` | 开 | 设成 `off` 就不每天联网更新汇率，只用设置里填的 |

## 让 Claude 来记

先在网页「设置 → Agent」里新建一个令牌，然后在 Claude 里加一个自定义连接器，地址填 `https://你的域名/mcp/<令牌>`（Claude 的连接器不能加请求头，所以令牌放在地址里）。能加请求头的客户端用 `https://你的域名/mcp` 加 `Authorization: Bearer <令牌>`。工具有：

- 记账：`quick_add`（一句话可以记多笔，比如「午饭 35；打车 22 支付宝」）、`add_transaction`
- 改和撤销：`update_transaction`、`undo`、`delete_transaction`
- 查：`list_transactions`、`get_summary`、`get_budget_status`、`list_accounts`、`list_categories`、`list_recurring`
- 设置：`save_account`（新建或修改账户，也能设头像 emoji 和颜色）、`add_category`、`set_budget`、`save_recurring`

拿不准的（比如「给小王 200」不知道是什么类）会照记，标成「待确认」，网页首页右滑一下就确认。

## 网页

- 「还能花」液体卡片：这个月预算还剩多少，花一笔液面就降一点（按周看时缩成一条矮卡片）。下面常驻一行净资产，点开是账户列表。
- 累计曲线：手指左右划着看每天花到多少，和上个月同期比。
- 周 / 月：顶部那句话右边切换。按周看时收支、分类、每天花销、流水都只算这一周（周一到周日），‹ › 按周翻；预算还是按月设，液体卡片显示这个月还能花多少，旁边写这周已花和这周每天能花多少。
- 流水：左滑删除（可撤销），点一下打开收据式编辑，下拉保存。
- 右下角「记一笔」可以手动补记；右上角菜单里有搜索、账户、预算、周期账单、分类、导入导出、设置。
- 菜单最下面和设置里能看到版本号（现在是 `L1212-20`）。

## 接口

都要带令牌：`Authorization: Bearer <令牌>`，或登录后的 cookie。完整说明在 `GET /api/docs`（不用登录），网页「设置 → Agent」里有链接。

- `GET /api/view?month=2026-12` 或 `?week=2026-12-08` 看板数据（按月或按周）；`GET /api/meta` 账户、分类、预算等
- `POST /api/quick {text}` 一句话记账；`POST /api/parse {text}` 只解析不记
- `GET /api/tx`、`GET /api/tx/:id`、`POST /api/tx`、`PATCH /api/tx/:id`、`DELETE /api/tx/:id`、`POST /api/undo`
- `GET /api/export.csv` 导出；`POST /api/import[?commit=1]` 导入（认本系统、支付宝、微信和常见银行的 CSV，先预览再导入，重复的会跳过）

## 自测

```bash
node scripts/test-core.js             # 解析、入账、撤销、预算、周期账单、CSV
node scripts/build-preview.js         # 生成 dist/preview.html（数据只在浏览器里的预览版）
```

## 账户头像（L1212-8）

菜单 → 账户，点一个账户：选颜色，再选首字、emoji 或从相册传一张图（手机上先裁成 128×128 再上传，存在账户记录里）。首页账户卡、净资产那一行、流水和记一笔选账户的地方都用它。

账户原来就有的钱请用「期初余额」，不要记成收入；bot 这样记会被拒绝并提示改用 `save_account`。

## 账户页（L1212-9）

首页净资产那一行、账户卡的「管理」、菜单 → 账户都进这一页。每个账户是一张卡：标题旁四个图标换排列（钱包叠放、3D 转轮、摊开在桌面、大卡列表，记住上次选的），右边按类型的索引，底部「全部 / 资产 / 负债」。点卡飞进详情：记一笔、转账、看流水、本月流入流出、最近几笔、编辑账户。动效设成「减弱」时卡片直接到位。

## 主页（L1212-10）

液体杯（紧凑，可以拖着晃，记一笔时落一滴；点开飞进预算详情，没预算时可以「倒满」设成每月预算）、钱包一行（点开摊成一列，再点一张飞进账户详情）、待确认一叠卡（右甩确认、左甩放到最后）、滚快时各块拉开再弹回、分类积木（点一块飞成分类详情）、日历点某天有涟漪并飞成当天明细、曲线切换时弹簧变形。动效代码在 `public/home.js`。动效设成「减弱」时都直接到位。
