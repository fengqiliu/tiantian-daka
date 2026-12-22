# 架构地图

> 面向开发者与并行工作的 Agent：先读这一页，知道一段逻辑该放哪、谁拥有哪份状态、哪些约束会被 CI 拦下。
> 决策记录见 [adr/](adr/)，治理进度与待办见 [governance.md](governance.md)。数据结构细节见 [data-model.md](data-model.md)。

## 1. 分层

```
pages/*  custom-tab-bar  app.js        视图与交互：取数 → 调 utils → setData；不放可复用的业务规则
   │  只能依赖 utils/（R1）
   ▼
utils/*                                 业务逻辑（CommonJS，Node 可直接测试）
   │  不依赖 pages/、cloudfunctions/（R1），模块间无环（R2）
   ├─ store.js     唯一的本地存储出口（R3）
   └─ cloud.js     唯一的 wx.cloud 出口（R3）
cloudfunctions/*                        独立打包；只 require 自己目录、lib/ 副本与 npm 包（R4）
   └─ lib/        由 scripts/sync-cloud-libs.js 从 utils/ 复制，禁止手改
```

utils 内部按依赖深度大致分层（越往下越基础，`node scripts/check-arch.js` 保证无环）：

| 层 | 模块 | 说明 |
| --- | --- | --- |
| 基础（无依赖） | `date` `subjects` `calendar-config` `store` `history-merge` `sanitize` `cheer` `poems` `flashcard-decks` `english-content` `guide` `share-image` | 纯数据 / 纯函数；其中可进云函数的必须保持无依赖或只依赖同层 |
| 领域规则 | `tasks` `mastery` `review` `flashcards` `quiz-bank` `readaloud` `shop` `backup` `context` `display` `day-practice` `sync` `reset` | 单一领域的规则 |
| 领域服务 | `checkin` `arithmetic` `quiz` `timer` `week-brief` `cloud` | 组合基础规则并读写存储 |
| 组合 | `daily` `goals` `makeup` `wrongexport` → `badges` → `award` `report` → `term` | 跨领域汇总；越靠右依赖越多 |

## 2. 规则的唯一出处（Single Source of Truth）

新需求先查这张表，改已有规则只改这里列的文件。

| 规则 / 数据 | 唯一出处 | 使用方 |
| --- | --- | --- |
| 每日任务清单、必做项 | `utils/tasks.js`（`generateDailyTasks` / `mustTaskIds`） | 首页、日历、补卡、云函数 dailyRemind / weeklyReport |
| 星星总数 | `utils/checkin.js` `totalStars` | 首页、成长、我的、小铺、报告 |
| 单元掌握度、最薄弱单元 | `utils/mastery.js` | 单元星图、家长报告、周报「需关注」、今日一练、学期报告、周报推送云函数 |
| 期末复习计划、冲刺卷轮到哪科 | `utils/exam-plan.js`（掌握度取自 `mastery.js`） | 首页倒计时卡、小卷页 |
| 勋章条件与进度 | `utils/badges.js` `BADGE_DEFS`（计数类门槛写在 `goal`，判定与进度同源） | 成长页勋章墙、`award.js` |
| 勋章发放 + 通知家长 | `utils/award.js` `award()` | 所有会改变勋章条件的页面动作 |
| 古诗打卡 note 格式 | `utils/poems.js`（`appendNote` / `titlesIn`） | 古诗页、首页推荐 |
| 时间戳 → 本地日期 | `utils/date.js` `dateOfTs`（北京时间口径另见 `week-brief.cnToday`，云端用） | 报告、小铺、日历当天练习 |
| 备份包含哪些数据 | `utils/backup.js` `FIELDS` / `NOT_BACKED_UP` | 导出 / 导入、`scripts/backup-to-sqlite.js` |
| 历史合并规则（上限、去重） | `utils/history-merge.js` | 客户端同步、云函数 sync |
| 孩子端 / 家长端取数 | `utils/context.js` `scope()` | 所有同时服务两种身份的页面 |

## 3. 状态所有权

| 状态 | 所有者 | 写入入口 | 备注 |
| --- | --- | --- | --- |
| 本机全部持久数据 | `store.js` | `store.save*` | 打卡记录按年分片 + 内存缓存；键清单 `store.KEYS` |
| 孩子数据（家长手机上） | 同步写入的只读缓存 `child_*` | `store.saveChildData`（只由同步调用） | 页面经 `CTX.scope()` 读取；例外：首页先读 `getChildProfile` 判断是否已绑定（避免未绑定时整份读取），布置练习 `child_assign` 是家长端专属缓存 |
| 奖品架 / 兑换账本 | 孩子手机 | `utils/shop.js` | 整体时间戳 `shop_stamp`，同步时新者胜 |
| 错题本 | 孩子手机 | `utils/review.js` 及口算 / 小卷的 `markResult` | 整体时间戳 `wrong_stamp` |
| 心愿、大字模式、上次备份时间 | `settings`（本机） | `shop.setWish` / `display.setBigFont` / 我的页 | 进备份，不同步 |
| 云端数据 | 云函数 | 仅经 `utils/cloud.js` 调用 | 客户端不直接读写数据库 |

派生量（星星、连击、称号、单元掌握、周报）一律实时计算，不落盘，避免与源数据不一致。

## 4. 可执行的架构约束

`node scripts/check-arch.js`（`run-all` 与 CI 都会跑）：

| 规则 | 内容 | 为什么 |
| --- | --- | --- |
| R1 分层 | utils 不依赖 pages / cloudfunctions；页面之间不互相 require | 业务规则留在可测的 utils；页面可单独改 |
| R2 无环 | 客户端模块（含函数内延迟 require）无循环依赖 | 循环依赖会让加载顺序决定行为，难以拆分与并行修改 |
| R3 唯一出口 | `wx.*Storage*` 只在 `store.js`，`wx.cloud` 只在 `cloud.js` | 存储格式（分片、缓存、失败提示）与云调用降级集中处理 |
| R4 云函数边界 | 云函数只 require 自己目录；`lib/` 只放登记文件；共享文件的依赖也要登记 | 云函数独立打包，漏登记会在云端运行时才报错 |
| R5 无死依赖 | 顶层 require 的名字必须用到 | 重构残留的 require 让依赖图失真 |

测试里的结构性约束：

- 每个 `store.KEYS` 都在 `backup.FIELDS` 或 `backup.NOT_BACKED_UP` 里（新存储键必须决定进不进备份）
- `backup.FIELDS` 每一项导出 → 清空 → 导入原样恢复
- `CTX.scope()` 孩子端与家长端字段一致，差异只在登记的例外
- 云函数 lib 与 utils 一致（`sync-cloud-libs --check`）

## 5. 改动指南

- **加一个新的数据集合**：`store.KEYS` 加键与读写函数 → `backup.FIELDS` 加一行（或写进 `NOT_BACKED_UP` 并说明原因）→ 要家长端看就在 `context.scope()` 两端都加、在同步里加推拉 → 测试会提示漏掉的地方。
- **加一种会拿勋章的练习**：在 `badges.BADGE_DEFS` 加条件，练习完成时调用 `AWARD.award()`；不要在页面里自己 `evaluate` 或通知家长。
- **云函数要用客户端规则**：把规则放进只依赖基础层的 utils 文件，登记到 `scripts/sync-cloud-libs.js`，跑一遍脚本；check-arch 会检查依赖是否闭合。
