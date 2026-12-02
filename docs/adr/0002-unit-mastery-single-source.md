# ADR 0002：单元掌握度只有一套规则（utils/mastery.js）

- 状态：已采纳（2026-12-02）
- 相关：`utils/mastery.js`、`utils/week-brief.js`、`cloudfunctions/weeklyReport/lib/`

## 背景

「这个单元掌握了吗 / 哪个单元最薄弱」在 4 个地方各算一遍：

| 位置 | 口径 |
| --- | --- |
| `report.unitMastery`（家长报告） | 答满 3 题，**四舍五入后**正确率 ≥ 80% 为掌握 |
| `report.weeklyDigest` 需关注 | 同上，但另写一遍筛选排序 |
| `daily.weakUnit`（今日一练出题） | 调 report，导致 daily → report → badges → daily 成环 |
| `week-brief.weakUnit`（周报推送，云函数） | 自己累计，**未四舍五入**的 < 80% |

后两者在 79.5%–80% 之间结论相反：周报推送说「再练第 4 单元」，家长报告却说已掌握。

## 决策

- 新建只依赖 `subjects.js` 的 `utils/mastery.js`：`tally` / `classify` / `unitMastery` / `weakest`，登记进 weeklyReport 云函数 lib。
- 统一采用家长报告的四舍五入口径（孩子与家长最常看到的就是报告页）。
- 删除旧出口 `quiz.unitTally`、`report.unitMastery`、`report.MASTERY_MIN / MASTERY_PCT`，不保留转发。

## 后果

- 周报推送在 79.5%–80% 区间不再提示该单元（行为变化，有意为之，有回归测试）。
- 循环依赖消失，check-arch R2 生效。
- weeklyReport 云函数需要重新上传（lib 多了 mastery.js，week-brief.js 变了）。
