# UCL 今天吃啥

给在伦敦约饭的朋友用的选店工具。先按区域、预算和忌口缩小范围，再一起盲投。饭局结束后，可以记下点过的菜和评分，给下一次推荐做参考。

[在线体验](https://ucl-eat-picker.ochre-ghost-4070.chatgpt.site/) · [选店玩法](#选店玩法) · [本地运行](#本地运行) · [联机部署](#联机部署) · [贡献指南](#贡献指南)

## 选店玩法

1. **建房** — 选定 UCL 步行圈、Chinatown / Soho 或 King’s Cross，按需添加预算和就餐条件，把邀请链接发给同桌。
2. **选候选** — 快速盲投由房主确认 3–5 家，跳过的店不占名额。完整筛选则由全员逐家标记，再从共同保留的店里各投一票。
3. **拍板** — 快投从全员保留的店里等概率抽签。完整筛选按终选票数决定，最高票并列时抽签。结果页可以查看入签名单、抽中编号和随机数，也可以重播。
4. **记一餐** — 在结果页点「吃过了 · 写餐后评价」，记下评分、点过的菜和短评。也可以在首页「餐后评价」或餐厅库「菜品与评价」补记。

快选和逐家投票支持左滑跳过、右滑加入或保留，也支持鼠标拖动、按钮和方向键。快投和完整初筛标完最后一家后自动提交。如果提交失败，草稿会保留，可以重试。

快选提供「少重复」「纯随机」「按口味推荐」三种发牌顺序。按口味推荐会参考过去的用餐评分，以及同桌主动分享的菜系与风味分数。最终抽签独立进行，每家入签餐厅机会相同。

## 本地运行

用 Python 3 启动静态服务器即可体验。打开 [http://127.0.0.1:8080](http://127.0.0.1:8080) 后，创建房间后点「模拟一位课友进房」。标完自己的选择后，点「让模拟课友提交」，即可走到开奖。

```bash
git clone https://github.com/XingYujieee/ucl-eat-picker.git
cd ucl-eat-picker
python3 -m http.server 8080 --bind 127.0.0.1
```

本地体验的房间、餐厅库编辑和评价保存在当前浏览器。跨设备联机需要部署 Worker 和 Supabase。

## 联机部署

### 1. 初始化 Supabase

在自己的 Supabase 项目里运行 [supabase_schema.sql](supabase_schema.sql)。它创建房间表、房间操作函数和 Realtime 通知逻辑。

生成随机代理令牌并计算 SHA-256 摘要。后续将原始令牌填入 Worker，只把摘要写入 Supabase。

```bash
room_proxy_token="$(openssl rand -hex 32)"
printf '%s' "$room_proxy_token" | openssl dgst -sha256
```

在新项目的 SQL Editor 写入摘要并启用代理校验。

```sql
insert into public.eat_room_api_settings (singleton, proxy_token_sha256, require_proxy)
values (true, '<替换为 SHA-256 的 64 位十六进制摘要>', true);
```

### 2. 构建并发布 Worker

在 Node.js 环境中执行构建，产物入口为 `dist/server/index.js`。仓库中的 [.openai/hosting.json](.openai/hosting.json) 对应现有演示站。使用 Sites 自部署时，请把其中的项目 ID 换成自己的。

```bash
node scripts/build.mjs
```

在部署平台设置 Worker 服务端变量。

| 变量 | 填写内容 |
| --- | --- |
| `SUPABASE_URL` | 自己的 Supabase 项目 URL |
| `SUPABASE_PUBLISHABLE_KEY` | 项目的 publishable key |
| `ROOM_API_TOKEN` | 上一步生成的原始令牌 |

发布后，用两个独立浏览器会话建房和加入，检查双方的提交状态及时同步，并收到同一个开奖结果。

## 项目结构

| 文件 | 用途 |
| --- | --- |
| [index.html](index.html)、[css/styles.css](css/styles.css) | 页面、响应式布局与开奖动效 |
| [js/app.js](js/app.js)、[js/taste.js](js/taste.js) | 选店流程、餐后评价与口味推荐 |
| [js/sync.js](js/sync.js)、[worker/index.mjs](worker/index.mjs) | 本地房间、同源联机接口与实时通知 |
| [supabase_schema.sql](supabase_schema.sql) | 房间与投票状态、访问校验和服务端开奖 |
| [data/restaurants.json](data/restaurants.json) | 餐厅、菜品、价格证据和图片来源 |

### 评价与数据来源

评价原文、点单记录和评分保存在当前浏览器。在个人设置里选择分享口味后，房间只收到用于推荐的菜系与风味分数。

菜单价格会附上来源与核对日期，服务费单列。菜图需要能对应到具体菜品，并保留出处。餐厅库里的网页编辑仅在当前浏览器生效，联机房间使用部署时发布的餐厅数据。

## 贡献指南

发现图片和菜名不符、价格过期或门店变更，欢迎提 Issue 或 PR，并附上对应门店、菜名、来源链接和核对日期。修复交互问题时，请附复现步骤和设备或浏览器信息。

更新餐厅数据时，保留现有餐厅 ID，避免影响已保存的饭局和评价。提交前可运行 `node scripts/build.mjs`，并在本地走完一次快选、投票和开奖流程。

## 路线图

- 跨设备同步个人评价。
- 按门店整理中文口碑来源，优先收录可核对的小红书原帖。
- 用经同意的历史餐次评估 JEPA 推荐模型，并与当前的评分加权基线对照。 [JEPA4Rec 论文](https://openreview.net/forum?id=0Qbwjd0fxB)

项目目前处于私有开发阶段。开源许可证会在仓库公开时随项目发布。
