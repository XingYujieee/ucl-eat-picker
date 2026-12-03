# UCL 今天吃啥

- **两轮选店（新房间默认）** 第一轮每人对候选逐家选「想吃 / 否决」，有人点过「想吃」且没人否决的餐厅合并去重，放进公共箱。第二轮大家对公共箱里的餐厅逐家选「保留 / 否决」：**否决是一票否决**，只要有一个人否决，这家就出局；没被否决的店每有一人保留就多一张签，最后从所有签里等概率抽一张。否决只在这一局内有效，新开一局时所有店重新参选。只有一家留下时直接揭晓；全被否决时提示再开一局。
- **快速盲投** 房主设置每人的选择上限，默认 3 家。每位成员从符合筛选条件的餐厅中放入 1 到上限家，否决不占名额。
- **完整筛选** 房主可以选「全部区域」以覆盖整库中可选的餐厅，预算和忌口仍会生效。

**房主等人工具** 有人迟迟不交时，房主可以在投签台把没交的人「移出」，或点「不等了，按已交的开箱」：没交的人这一轮视为弃权（不算否决），至少要有一个人提交才能开箱。被移出的人会回到首页，重新输入邀请码可以再加入。

快选和逐家投票可左滑否决、右滑加入或保留，也支持鼠标拖动、按钮和左右方向键。快速投票和完整初筛标完最后一家时自动提交。投签台会展示每位成员放入的签数和仍在选择的人。每个人可看自己的餐厅签，封箱后公布共同候选。多人尚未投完时仍可修改已提交的选择。网络失败时保留本地草稿并提供重试。

## 本地体验

运行 `python3 -m http.server 8080 --bind 127.0.0.1`，打开 `http://127.0.0.1:8080`。本地房间与餐厅库编辑保存在浏览器中，房间可用模拟课友体验多人投票。

## 新手引导

引导默认关闭。首页点「💡 第一次用？30 秒看懂流程」后开启跟随模式：签箱先讲首页，之后第一次进入房间大厅、选店、第二轮和开箱时也会用聚光灯一步步讲解（`js/guide.js`、`css/guide.css`）。中途点「跳过」会关掉跟随模式；开关记在 `ucl_eat_guide_on_v1`，看过的页面记在 `ucl_eat_guide_seen_v1`。右上角「?」随时重看当前页面的引导。

## 餐厅评分与菜图

- 卡片上的 ⭐ 评分只来自 Google Maps（`data/google-ratings.json` 快照，含评论数和核对日期）。更新快照后运行 `node scripts/apply-google-ratings.mjs` 写回 `restaurants.json`；Google 标为关闭的店会自动设为 unavailable。查不到的店不显示评分。
- 菜图全部本地托管，外链只作为 `photo.source` / `photo.originalUrl` 保留出处。还有外链时，在能上网的电脑上运行 `node scripts/localize-dish-photos.mjs download`，再运行 `... convert`（需要 ffmpeg 或 Pillow）转成最长边 420px 的 webp 并改写路径。
- 默认菜图以 base64 打进 Worker。图片多了以后可以运行 `scripts/upload-photos.mjs` 传到 Supabase Storage 公共桶，再用 `PHOTO_BASE_URL=... node scripts/build.mjs` 构建，Worker 包会从约 3.7 MB 降到约 0.6 MB。

## 联机部署

- Supabase SQL Editor 依次运行 `supabase_schema.sql`、`supabase_invites.sql`、`supabase_restaurants.sql`（餐厅库云端表，`/api/restaurants` 从这里读，没有这张表时退回打包的 JSON）。饭局表仅供授权后的房间操作使用。
- Sites 的服务端环境变量包括 `SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY` 和 `ROOM_API_TOKEN`。将代理令牌的 SHA-256 摘要写入 `public.eat_room_api_settings.proxy_token_sha256`。代理验收通过后设 `require_proxy = true`。
- 改过 SQL 后重新运行 `supabase_schema.sql` 和 `supabase_restaurants.sql`（可重复执行）。`supabase_tests.sql` 是房间状态机的回归测试，在本地 Postgres 里运行，全部在事务里回滚。
- 更新「移出房间」状态码时，先运行 `supabase_schema.sql`，再构建和部署 Worker。房间读取拒绝会由 Worker 转成 `NOT_MEMBER`，前端据此退出房间。
- 餐厅库更新后运行 `node scripts/sync-restaurants.mjs push --prune`，云端会去掉旧的默认 4.5 分和已删掉的店；`pull` 会保留本地文件原有顺序。
- 使用 `node scripts/build.mjs` 将浏览器资源打包进 Sites Worker。构建从托管站点的 `.openai/hosting.json` 读取站点配置。部署包的服务端入口为 `dist/server/index.js`。

联机饭局使用网站发布的餐厅库。网页编辑器中的改动保存在当前浏览器，导出 JSON 后可替换 `data/restaurants.json` 并重新发布。

## 技术栈和后续路线图

**现有实现**使用原生 HTML、CSS、JavaScript 和同源 Cloudflare Worker。Supabase Postgres 集中控制房间阶段和投票，Realtime 发送房间变化通知。抽签由 Postgres 生成随机数并记录候选顺序、编号和结果；前端按这份记录播放开奖。快速盲投提供少重复、纯随机和按口味推荐。菜图需要有菜品名与来源页，保留来源链接；菜单核价独立记录。

**餐后评价和口味推荐** 开奖结果、首页「餐后评价」和餐厅库「菜品与评价」都能进入评价。每次实际用餐可记录 1–5 分、点过的菜和短评，保存在当前浏览器。已抽中的待评价饭局不计入口味模型。

口味模型有三类特征：菜系、风味标签和菜品类别（如牛肉汉堡、烧腊饭、拉面，见 `js/taste.js` 的 `DISH_CATEGORIES`，每道推荐菜在 `restaurants.json` 里带 `category`）。偏好按菜品类别记录，在不同店吃同一类菜会累积到同一个特征上。少样本会向中性收缩。

- **照片墙冷启动**：首页「选几道常吃的菜」或个人设置里，按菜品类别选 3–8 类常吃的菜，每选一类相当于两顿好评记录，之后的餐后评分会逐渐覆盖。
- **推荐档位**：「按口味推荐」下可选稳妥 / 均衡 / 尝鲜。排序时对每个特征按样本量从近似后验抽样（Thompson sampling）：样本少的特征波动大，尝鲜档波动更大并给没吃过的店加分，稳妥档更集中在高分类型。
- 推荐只影响候选餐厅的出场顺序，仍先经过区域、预算和忌口筛选。
- 同桌可在个人设置主动分享有限的菜系、风味和菜品类别分数，关闭后下次更新房间资料时会移除自己的分数。评价文本、具体菜名和历史均留在浏览器。

**房主** 房间里还有其他成员时，房主主动退出会把房主转给下一位成员；只剩房主一人时退出不改动房间。

**动效** 页面转场参数在 `js/app.js` 的 `MOTION` 常量。投签台在两页之间平滑移动，开奖滚轴减速后回到中心线。离屏和后台的循环动画暂停，尊重系统的「减少动态效果」设置。

**前端结构** 浏览器原生模块分别处理房间同步（`js/sync.js`）、抽签（`js/draw.js`）、滑卡（`js/swipe.js`）、渲染与转场（`js/render.js`、`js/render-motion.js`）和口味（`js/taste.js`）。正文用系统字体，标题和数字用 `fonts/` 内的 WOFF2 子集，字体许可证也在该目录。

**后续** 跨设备同步本人评价需要账号与独立的 Supabase 行级权限，暂不做。

交互参考了 [Apple 的动效指南](https://developer.apple.com/design/human-interface-guidelines/motion) 与 [Linear 的界面更新](https://linear.app/changelog/2026-03-12-ui-refresh)。
