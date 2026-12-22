// 单元测试：node test/run-tests.js
// 无框架依赖，Node 直接运行；store 在 Node 下自动使用内存后端。
const assert = require('assert');
const store = require('../utils/store');
const T = require('../utils/tasks');
const C = require('../utils/checkin');
const B = require('../utils/badges');
const D = require('../utils/date');

let passed = 0;
// 串行执行（异步用例共享内存 store，不能并发）
let chain = Promise.resolve();
function t(name, fn) {
  chain = chain.then(() => {
    const r = fn();
    return Promise.resolve(r).then(() => { passed++; console.log('  ✓ ' + name); });
  });
}

function reset() { store.clearAll(); }

// 按某天生成清单，把指定任务全部打卡（默认给 2 星）
function seedDay(date, grade, taskIds, stars) {
  const tasks = T.generateDailyTasks(grade, date);
  taskIds.forEach(id => {
    const task = tasks.find(x => x.id === id);
    assert(task, '任务 ' + id + ' 应存在于 ' + date + ' 的清单中');
    C.upsertRecord(date, id, task.type === 'done' ? 1 : task.target, stars || 2, '');
  });
}
const mustIds = date => grade => T.generateDailyTasks(grade, date).filter(x => x.must).map(x => x.id);

console.log('— 日期工具 —');
t('2026-10-05 是周一，2026-10-10 是周六', () => {
  assert.strictEqual(D.dayOfWeek('2026-10-05'), 1);
  assert.strictEqual(D.dayOfWeek('2026-10-10'), 6);
});
t('跨月加一天 / 周一对齐', () => {
  assert.strictEqual(D.addDays('2026-09-30', 1), '2026-10-01');
  assert.strictEqual(D.mondayOf('2026-10-10'), '2026-10-05');
  assert.strictEqual(D.mondayOf('2026-10-04'), '2026-09-28'); // 周日归前一周
});

console.log('— 任务生成 —');
t('三年级上学日：4 项必做，周一含古诗，不含练字', () => {
  const ts = T.generateDailyTasks(3, '2026-10-05');
  const must = ts.filter(x => x.must);
  assert.strictEqual(must.length, 4);
  ['chinese_read', 'math_calc', 'english_listen', 'pe_rope', 'chinese_poem']
    .forEach(id => assert(ts.find(x => x.id === id), '应包含 ' + id));
  assert(!ts.find(x => x.id === 'chinese_write'), '周一不应有练字');
  const ids = ts.map(x => x.id);
  assert.strictEqual(new Set(ids).size, ids.length, '任务 id 不应重复');
});
t('生成是确定性的（同年级同日期结果一致）', () => {
  const a = JSON.stringify(T.generateDailyTasks(3, '2026-10-05'));
  const b = JSON.stringify(T.generateDailyTasks(3, '2026-10-05'));
  assert.strictEqual(a, b);
});
t('三年级周六：户外必做，含知识梳理与桌游', () => {
  const ts = T.generateDailyTasks(3, '2026-10-10');
  assert(ts.find(x => x.id === 'pe_outdoor').must, '周末户外应必做');
  assert(ts.find(x => x.id === 'math_review'), '周六应有知识梳理');
  assert(ts.find(x => x.id === 'fun_board'));
});
t('五年级：口算 50 题、跳绳 400 个', () => {
  const ts = T.generateDailyTasks(5, '2026-10-05');
  assert.strictEqual(ts.find(x => x.id === 'math_calc').target, 50);
  assert.strictEqual(ts.find(x => x.id === 'pe_rope').target, 400);
});
t('一年级：无思维题，周二有练字，屏幕任务需家长确认', () => {
  const ts = T.generateDailyTasks(1, '2026-10-06'); // 周二
  assert(!ts.find(x => x.id === 'math_think'));
  assert(ts.find(x => x.id === 'chinese_write'));
  assert.strictEqual(ts.find(x => x.id === 'fun_screen').parentConfirm, true);
});

console.log('— 打卡与统计 —');
t('打卡幂等：同日同任务覆盖为一条记录', () => {
  reset();
  C.upsertRecord('2026-10-05', 'math_calc', 30, 3, '');
  C.upsertRecord('2026-10-05', 'math_calc', 28, 2, '');
  const day = C.getDayRecords('2026-10-05');
  assert.strictEqual(day.length, 1);
  assert.strictEqual(day[0].value.n, 28);
  assert.strictEqual(day[0].stars, 2);
});
t('完成度：完成全部必做 → allMustDone', () => {
  reset();
  seedDay('2026-10-05', 3, mustIds('2026-10-05')(3), 2);
  const comp = C.dayCompletion(T.generateDailyTasks(3, '2026-10-05'), C.getDayRecords('2026-10-05'));
  assert.strictEqual(comp.mustDone, comp.mustTotal);
  assert.strictEqual(comp.allMustDone, true);
});
t('总星星 = 任务星 + 全必做加成 1 星', () => {
  reset();
  // 4 项必做分别 3/2/1/2 星 = 8，加成 1 → 9
  const must = T.generateDailyTasks(3, '2026-10-05').filter(x => x.must);
  const stars = [3, 2, 1, 2];
  must.forEach((task, i) => C.upsertRecord('2026-10-05', task.id, task.target, stars[i], ''));
  assert.strictEqual(C.totalStars(store.getRecords(), 3), 9);
});
t('总星星计入勋章奖励：百日挑战王 +50 应体现在总数', () => {
  reset();
  C.upsertRecord('2026-10-05', 'habit_sleep', 1, 2, '');
  const base = C.totalStars(store.getRecords(), 3);
  const withBadge = C.totalStars(store.getRecords(), 3, [{ id: 'streak_100', earnedAt: 1 }]);
  assert.strictEqual(withBadge - base, 50, '勋章奖励星应计入总星数');
  // 未知/未配置的勋章 id 不应报错也不加星
  assert.strictEqual(C.totalStars(store.getRecords(), 3, [{ id: 'no_such_badge' }]), base);
  // bonus 表与 BADGE_DEFS 的 bonus 字段一致（防两处失配）
  B.BADGE_DEFS.forEach(d => assert.strictEqual(d.bonus, C.BADGE_BONUS[d.id] || 0, d.id + ' 的 bonus 应与计算表一致'));
});
t('勋章奖励计入后称号门槛随之推进', () => {
  reset();
  for (let i = 0; i < 3; i++) C.upsertRecord(D.addDays('2026-10-05', i), 'habit_sleep', 1, 2, '');
  assert.strictEqual(B.rankInfo(C.totalStars(store.getRecords(), 3)).name, '见习小达人');
  // 6 星打卡 + 百日挑战王 50 + 月度坚持王 20 = 76 → 越过铜星门槛 50
  const boosted = [{ id: 'streak_100' }, { id: 'streak_30' }];
  assert.strictEqual(B.rankInfo(C.totalStars(store.getRecords(), 3, boosted)).name, '铜星小达人');
});
t('连击：5 天连续，中间断一天后重计', () => {
  reset();
  for (let i = 0; i < 5; i++) C.upsertRecord(D.addDays('2026-10-01', i), 'habit_sleep', 1, 2, '');
  let s = C.streaks(store.getRecords(), '2026-10-05');
  assert.strictEqual(s.current, 5); assert.strictEqual(s.best, 5);
  store.saveRecords(store.getRecords().filter(r => r.date !== '2026-10-03'));
  s = C.streaks(store.getRecords(), '2026-10-05');
  assert.strictEqual(s.current, 2); assert.strictEqual(s.best, 2);
});
t('今天还没打卡不打断连击', () => {
  reset();
  C.upsertRecord('2026-10-04', 'habit_sleep', 1, 2, '');
  C.upsertRecord('2026-10-05', 'habit_sleep', 1, 2, '');
  const s = C.streaks(store.getRecords(), '2026-10-06'); // 10-06 未打卡
  assert.strictEqual(s.current, 2);
});
t('周统计与月历', () => {
  reset();
  seedDay('2026-10-05', 3, mustIds('2026-10-05')(3), 2);
  const w = C.weeklyStats(store.getRecords(), 3, '2026-10-05');
  assert.strictEqual(w.days, 1); assert.strictEqual(w.achieved, 1); assert.strictEqual(w.stars, 8);
  const m = C.monthStats(2026, 10, store.getRecords(), 3);
  assert.strictEqual(m.cells.length, 31);
  assert.strictEqual(m.lead, 3); // 10-01 周四，周一起始网格前空 3 格
  assert.strictEqual(m.checkinDays, 1); assert.strictEqual(m.achievedDays, 1);
});

console.log('— 勋章 —');
t('首次打卡 → 第一次的勇气；重复评估不再触发', () => {
  reset();
  C.upsertRecord('2026-10-05', 'habit_sleep', 1, 2, '');
  let fresh = B.evaluate(store.getRecords(), { grade: 3 }, '2026-10-05');
  assert(fresh.find(b => b.id === 'first_checkin'));
  fresh = B.evaluate(store.getRecords(), { grade: 3 }, '2026-10-05');
  assert.strictEqual(fresh.length, 0);
});
t('勋章进度：计数类勋章的门槛只写在 goal 里，达成判定与进度同源；拿到的不再显示进度', () => {
  reset();
  // 每个 goal 勋章的达成判定恰好等于「数到门槛」
  B.BADGE_DEFS.filter(d => d.goal).forEach(d => {
    const at = ctxVal => d.check({ totalRecords: ctxVal, streak: { current: ctxVal, best: 0 }, sum: () => ctxVal * (d.goal.unit === '小时' ? 60 : 1), redemptions: ctxVal,
      quizSessions: new Array(ctxVal).fill({}), poemCount: ctxVal, drillPerfectCount: ctxVal, reviewDays: ctxVal, dailyStreak: () => ctxVal });
    assert.deepStrictEqual([at(d.goal.target - 1), at(d.goal.target)], [false, true], d.id + ' 门槛');
  });
  for (let i = 0; i < 4; i++) C.upsertRecord(D.addDays('2026-10-05', i), 'chinese_poem', 1, 3, ''); // 4 首、连续 4 天
  const data = () => ({ records: store.getRecords(), grade: 1, badges: store.getBadges(), redemptions: [] });
  const p = B.progress(data(), '2026-10-08');
  assert.deepStrictEqual(p.poem_6, { cur: 4, target: 6, unit: '首', pct: 66 });
  assert.deepStrictEqual([p.streak_7.cur, p.streak_7.target], [4, 7]);
  assert(!p.perfect_day, '不是计数类的不给进度');
  assert.strictEqual(B.nearest(p).id, 'poem_6', '最接近的一枚：66% 的背诗胜过 57% 的连续 7 天');
  B.evaluate(store.getRecords(), { grade: 1 }, '2026-10-08');
  assert(!B.progress(data(), '2026-10-08').first_checkin, '已获得的不再给进度');
  assert.strictEqual(p.first_redeem.cur, 0);
  assert(!B.progress({ ...data(), redemptions: undefined }, '2026-10-08').first_redeem, '家长端没有兑换记录：不给这枚的进度');
  assert.strictEqual(B.nearest({}), null);
});
t('勋章按获得日期归组（本地日期）；未知勋章与缺时间的忽略', () => {
  const at = new Date(2026, 9, 5, 21, 30).getTime(); // 本地晚上，UTC 下可能是同一天或前后一天，都按本地日期
  const g = B.byDate([{ id: 'first_checkin', earnedAt: at }, { id: 'poem_6', earnedAt: at + 60000 }, { id: 'gone', earnedAt: at }, { id: 'streak_7' }]);
  assert.deepStrictEqual(Object.keys(g), ['2026-10-05']);
  assert.deepStrictEqual(g['2026-10-05'].map(b => b.id), ['first_checkin', 'poem_6']);
  assert.deepStrictEqual(B.byDate(null), {});
});
t('连续 7 天 → 一周坚持王（+5 星）', () => {
  reset();
  for (let i = 0; i < 7; i++) C.upsertRecord(D.addDays('2026-10-05', i), 'habit_sleep', 1, 2, '');
  const fresh = B.evaluate(store.getRecords(), { grade: 3 }, '2026-10-11');
  assert(fresh.find(b => b.id === 'streak_7'));
});
t('完美一天勋章', () => {
  reset();
  seedDay('2026-10-05', 3, mustIds('2026-10-05')(3), 2);
  const fresh = B.evaluate(store.getRecords(), { grade: 3 }, '2026-10-05');
  assert(fresh.find(b => b.id === 'perfect_day'));
});
t('跳绳累计 10000 → 跳绳小飞人', () => {
  reset();
  C.upsertRecord('2026-10-05', 'pe_rope', 10000, 2, '');
  const fresh = B.evaluate(store.getRecords(), { grade: 3 }, '2026-10-05');
  assert(fresh.find(b => b.id === 'rope_10k'));
});
t('全勤周（周一至周日每天全必做）→ 全勤小明星', () => {
  reset();
  for (let i = 0; i < 7; i++) {
    const date = D.addDays('2026-10-05', i);
    seedDay(date, 3, mustIds(date)(3), 2);
  }
  const fresh = B.evaluate(store.getRecords(), { grade: 3 }, '2026-10-11');
  assert(fresh.find(b => b.id === 'full_week'));
});
t('称号进度：0 星见习、150 星银星', () => {
  assert.strictEqual(B.rankInfo(0).name, '见习小达人');
  assert.strictEqual(B.rankInfo(149).name, '铜星小达人');
  const r = B.rankInfo(150);
  assert.strictEqual(r.name, '银星小达人');
  assert.strictEqual(r.next.name, '金星小达人');
});

console.log('— 同步引擎 —');
const S = require('../utils/sync');
const CTX = require('../utils/context');
const HM = require('../utils/history-merge');
const T0 = 1727740800000;

function seedRaw(records) { store.saveRecords(records); }
function mkRec(id, ts, extra) {
  return { id, date: id.split('#')[0], taskId: id.split('#')[1], value: { type: 'done', n: 1 }, stars: 2, note: '', updatedAt: ts, ...extra };
}
// 模拟云端：按 updatedAt 新者胜接收推送，按 since 增量返回
function mockCloud() {
  const server = { records: [], profile: null, badges: [], overrides: null, shop: null, now: 0 };
  return {
    server,
    pushData: async p => {
      p.records.forEach(r => {
        const i = server.records.findIndex(x => x.id === r.id);
        if (i < 0) server.records.push(r);
        else if ((server.records[i].updatedAt || 0) < (r.updatedAt || 0)) server.records[i] = r;
      });
      if (p.profile && (!server.profile || (server.profile.updatedAt || 0) < (p.profile.updatedAt || 0))) server.profile = p.profile;
      if (p.overrides && (!server.overrides || (server.overrides.updatedAt || 0) < (p.overrides.updatedAt || 0))) server.overrides = p.overrides;
      if (p.shop && (!server.shop || (server.shop.updatedAt || 0) < (p.shop.updatedAt || 0))) server.shop = p.shop;
      if (p.practice) server.practice = HM.mergePractice(server.practice, p.practice);
      if (p.wrong && (!server.wrong || (server.wrong.updatedAt || 0) < (p.wrong.updatedAt || 0))) server.wrong = p.wrong;
      p.badges.forEach(b => { if (!server.badges.find(x => x.id === b.id)) server.badges.push(b); });
      return { ok: true, serverTime: server.now || Date.now() };
    },
    pullData: async q => ({
      ok: true,
      records: server.records.filter(r => (r.updatedAt || 0) > (q.since || 0)),
      profile: server.profile,
      overrides: server.overrides,
      shop: server.shop,
      practice: server.practice || null,
      wrong: server.wrong || null,
      badges: server.badges,
      serverTime: server.now || Date.now(),
    }),
  };
}

t('推送：首次全量，之后仅增量（含 profile/badges）', async () => {
  reset();
  seedRaw([mkRec('2026-10-05#math_calc', T0), mkRec('2026-10-05#pe_rope', T0 + 1)]);
  store.saveProfile({ nickname: '小豆', role: 'child' });
  store.saveBadges([{ id: 'first_checkin', earnedAt: T0 }]);
  const api = mockCloud();
  assert(await S.push(api));
  assert.strictEqual(api.server.records.length, 2);
  assert(api.server.profile && api.server.profile.nickname === '小豆');
  assert.strictEqual(api.server.badges.length, 1);
  const lastPushAt = store.getSyncState().lastPushAt;
  assert(lastPushAt >= T0 + 1, '游标应推进到最大已发送 updatedAt');

  await S.push(api); // 无变更
  assert.strictEqual(api.server.records.length, 2);

  seedRaw([...store.getRecordsRaw(), mkRec('2026-10-06#pe_rope', lastPushAt + 5)]);
  await S.push(api);
  assert.strictEqual(api.server.records.length, 3);
});

t('拉取合并：新者胜 + 勋章并集 + 远端资料较新才覆盖', async () => {
  reset();
  seedRaw([
    mkRec('2026-10-05#math_calc', T0),        // 远端更新 → 覆盖
    mkRec('2026-10-05#pe_rope', T0 + 100),    // 本地更新 → 保留
  ]);
  store.saveProfileRaw({ nickname: '本地名', updatedAt: T0 + 50 });
  store.saveBadges([{ id: 'first_checkin', earnedAt: T0 }]);
  const api = {
    ok: true,
    pullData: async () => ({
      ok: true,
      records: [
        mkRec('2026-10-05#math_calc', T0 + 10, { stars: 3 }),
        mkRec('2026-10-05#pe_rope', T0 + 10),
        mkRec('2026-10-07#habit_sleep', T0 + 20),
      ],
      profile: { nickname: '云端名', updatedAt: T0 + 60 },
      badges: [{ id: 'streak_7', earnedAt: T0 + 30 }],
    }),
  };
  assert(await S.pull(api));
  const local = {};
  store.getRecords().forEach(r => { local[r.id] = r; });
  assert.strictEqual(local['2026-10-05#math_calc'].stars, 3, '远端较新应覆盖');
  assert.strictEqual(local['2026-10-05#pe_rope'].updatedAt, T0 + 100, '本地较新应保留');
  assert(local['2026-10-07#habit_sleep'], '远端新增应写入');
  assert.strictEqual(store.getProfile().nickname, '云端名', '远端资料较新应覆盖');
  const ids = store.getBadges().map(b => b.id);
  assert(ids.includes('first_checkin') && ids.includes('streak_7'), '勋章应取并集');
});

t('墓碑：远端删除同步到本地；本地删除传播到云端', async () => {
  reset();
  seedRaw([mkRec('2026-10-05#habit_sleep', T0)]);
  const api = mockCloud();
  api.server.records.push(mkRec('2026-10-06#pe_rope', T0 + 1, { deleted: true }));
  await S.pull(api);
  assert(!store.getRecords().find(r => r.id === '2026-10-06#pe_rope'), '墓碑记录不应出现在业务读取');
  assert(store.getRecordsRaw().find(r => r.id === '2026-10-06#pe_rope' && r.deleted), 'raw 中保留墓碑');

  C.removeRecord('2026-10-05', 'habit_sleep'); // 本地删除 → 墓碑
  assert(!store.getRecords().find(r => r.id === '2026-10-05#habit_sleep'));
  await S.push(api);
  const pushed = api.server.records.find(r => r.id === '2026-10-05#habit_sleep');
  assert(pushed && pushed.deleted === true, '墓碑应被推送');
});

t('任务覆盖随同步往返：盖章才上传，远端较新才覆盖', async () => {
  reset();
  // 家长未改过（无盖章，如从未保存或同步来的默认态）→ push 不携带 overrides
  store.saveTaskOverridesRaw({ targets: {}, customs: [] });
  const api = mockCloud();
  await S.push(api);
  assert.strictEqual(api.server.overrides, null, '未盖章的空配置不应上传');

  // 家长调整目标（saveTaskOverrides 自动盖章）→ 上传
  store.saveTaskOverrides({ targets: { pe_rope: 500 }, customs: [{ id: 'custom_x', name: '练琴', target: 20 }] });
  await S.push(api);
  assert(api.server.overrides, '盖章后应上传');
  assert.strictEqual(api.server.overrides.targets.pe_rope, 500);

  // 孩子端 pull：远端较新 → 应用；本地相同/更新 → 保留
  await S.pull(api);
  assert.strictEqual(store.getTaskOverrides().targets.pe_rope, 500, '远端覆盖应写入本地');
  // 本地更新（时间戳更新）→ 不被远端旧数据覆盖
  // （用 Raw 入口显式指定更新的时间戳：真实场景 saveTaskOverrides 盖 Date.now()，天然晚于已推送的远端）
  const remoteTs = api.server.overrides.updatedAt;
  store.saveTaskOverridesRaw({ targets: { pe_rope: 600 }, customs: [], updatedAt: remoteTs + 10 });
  await S.pull(api);
  assert.strictEqual(store.getTaskOverrides().targets.pe_rope, 600, '本地较新不应被覆盖');
});

t('时钟快于服务器：游标被封顶，重推幂等不丢数据', async () => {
  reset();
  const api = mockCloud();
  api.server.now = 1000000; // 服务器真实时间
  // 设备时钟快 1 小时：记录时间戳是"未来"
  seedRaw([mkRec('2026-10-05#habit_sleep', 1000000 + 3600 * 1000)]);
  assert(await S.push(api));
  const cursor = store.getSyncState().lastPushAt;
  assert.strictEqual(cursor, 1000000, '游标应被 serverTime 封顶，不得越过真实时间');
  // 游标 < 记录时间戳 → 下次 push 仍会重发（云端幂等），记录不丢
  assert(await S.push(api));
  assert.strictEqual(api.server.records.length, 1, '重发后云端仍只有一份');
  assert.strictEqual(api.server.records[0].id, '2026-10-05#habit_sleep');
  // 对照：若不封顶（旧实现），游标=未来时间，新记录 updatedAt=正常时间将永远小于游标 → 丢失
  seedRaw([...store.getRecordsRaw(), mkRec('2026-10-06#habit_sleep', 1000000 + 5000)]);
  assert(await S.push(api));
  assert.strictEqual(api.server.records.length, 2, '后续正常记录应能推送');
});

t('任务生成缓存：同参命中缓存，覆盖变化立即生效', () => {
  reset();
  const a = T.generateDailyTasks(3, '2026-10-06');
  const b = T.generateDailyTasks(3, '2026-10-06');
  assert.strictEqual(a, b, '同 (grade, date) 应命中缓存返回同一对象');
  // 覆盖变化（含无盖章内容变化）→ 指纹变化 → 立即反映，不命中旧缓存
  withOverrides({ targets: { pe_rope: 100 }, customs: [] }, () => {
    const r = T.generateDailyTasks(3, '2026-10-06').find(x => x.id === 'pe_rope');
    assert.strictEqual(r.target, 100, '覆盖后应立即生效（缓存不得返回旧值）');
  });
  const back = T.generateDailyTasks(3, '2026-10-06').find(x => x.id === 'pe_rope');
  assert.strictEqual(back.target, 300, '移除覆盖后恢复默认');
});

t('数据作用域：孩子端读本机，家长端只读孩子缓存', () => {
  reset();
  store.saveProfile({ nickname: '小豆', role: 'child', grade: 3 });
  seedRaw([mkRec('2026-10-05#math_calc', T0)]);
  let s = CTX.scope();
  assert.strictEqual(s.role, 'child');
  assert.strictEqual(s.records.length, 1);
  assert.strictEqual(s.readOnly, false);

  store.saveProfileRaw({ nickname: '家长', role: 'parent', grade: 0, updatedAt: Date.now() });
  s = CTX.scope();
  assert.strictEqual(s.role, 'parent');
  assert.strictEqual(s.bound, false, '未绑定孩子');
  assert.strictEqual(s.records.length, 0, '家长端不读自己（空的）本机记录');

  store.saveChildData({ nickname: '小豆', grade: 3 }, [mkRec('2026-10-05#math_calc', T0)], []);
  s = CTX.scope();
  assert.strictEqual(s.bound, true);
  assert.strictEqual(s.grade, 3);
  assert.strictEqual(s.records.length, 1);
  assert.strictEqual(s.readOnly, true);
});

t('数据作用域：孩子端与家长端字段一致（页面不必分角色判断字段是否存在），差异只在登记的例外里', () => {
  reset();
  store.saveProfile({ nickname: '小豆', role: 'child', grade: 3 });
  const childKeys = Object.keys(CTX.scope()).sort();
  store.saveProfileRaw({ nickname: '家长', role: 'parent', grade: 0, updatedAt: Date.now() });
  const parentKeys = Object.keys(CTX.scope()).sort();
  // 例外：conquered 只存孩子本机、不同步；child 是家长端才有的孩子资料
  const ONLY_CHILD = ['conquered'];
  const ONLY_PARENT = ['child'];
  assert.deepStrictEqual(childKeys.filter(k => parentKeys.indexOf(k) < 0), ONLY_CHILD, '孩子端新加的字段家长端也要给（或登记为例外）');
  assert.deepStrictEqual(parentKeys.filter(k => childKeys.indexOf(k) < 0), ONLY_PARENT);
  // 数组 / 对象类型两端一致
  store.saveProfile({ nickname: '小豆', role: 'child', grade: 3 });
  const c = CTX.scope();
  store.saveProfileRaw({ nickname: '家长', role: 'parent', grade: 0, updatedAt: Date.now() });
  const p = CTX.scope();
  childKeys.filter(k => parentKeys.indexOf(k) > -1 && c[k] && typeof c[k] === 'object')
    .forEach(k => assert.strictEqual(Array.isArray(p[k]), Array.isArray(c[k]), k + ' 两端类型不一致'));
});

console.log('— 校历与假期模式 —');
const CAL = require('../utils/calendar-config');

t('校历：区间内外与边界判断', () => {
  assert.strictEqual(CAL.holidayAt('2027-01-23').name, '寒假');   // 起始日含
  assert.strictEqual(CAL.holidayAt('2027-02-21').name, '寒假');   // 结束日含
  assert.strictEqual(CAL.holidayAt('2027-02-22'), null);          // 开学日
  assert.strictEqual(CAL.holidayAt('2026-11-11'), null);          // 学期中
  assert.strictEqual(CAL.holidayAt('2026-08-15').name, '暑假');
});
t('期末倒计时：假期开始前 21 天内返回剩余天数，假期中与更早都为 null', () => {
  assert.strictEqual(CAL.examCountdown('2027-01-01'), null, '22 天前还不提示');
  assert.deepStrictEqual(CAL.examCountdown('2027-01-02'), { name: '寒假', emoji: '❄️', start: '2027-01-23', daysLeft: 21 });
  assert.strictEqual(CAL.examCountdown('2027-01-22').daysLeft, 1);
  assert.strictEqual(CAL.examCountdown('2027-01-23'), null, '假期第一天');
  assert.strictEqual(CAL.examCountdown('2026-10-31'), null);
  assert.strictEqual(CAL.examCountdown('2027-06-20').name, '暑假');
});
t('期末冲刺任务：一年级在倒计时期间多一项自选「期末冲刺」，必做仍为 4 项', () => {
  const inWindow = T.generateDailyTasks(1, '2027-01-05');
  const sprint = inWindow.find(x => x.id === 'exam_sprint');
  assert(sprint && !sprint.must, '自选任务');
  assert.strictEqual(sprint.type, 'done');
  assert.strictEqual(inWindow.filter(x => x.must).length, 4);
  assert(T.generateDailyTasks(1, '2027-01-09').some(x => x.id === 'exam_sprint'), '周末也有');
  assert(!T.generateDailyTasks(1, '2026-12-01').some(x => x.id === 'exam_sprint'), '窗口外没有');
  assert(!T.generateDailyTasks(3, '2027-01-05').some(x => x.id === 'exam_sprint'), '题库是一年级内容，其他年级不出');
  assert(!T.generateDailyTasks(1, '2027-01-25').some(x => x.id === 'exam_sprint'), '假期里没有');
});
t('今日一练连续天数：按做过今日一练的日期往前数；今天还没练从昨天数；断一天清零', () => {
  const DAILY = require('../utils/daily');
  const h = dates => dates.map((date, i) => ({ subject: 'math', daily: true, date, at: i + 1 }));
  assert.strictEqual(DAILY.streak(h(['2026-11-05', '2026-11-04', '2026-11-03']), '2026-11-05'), 3);
  assert.strictEqual(DAILY.streak(h(['2026-11-04', '2026-11-03']), '2026-11-05'), 2, '今天还没练：从昨天数');
  assert.strictEqual(DAILY.streak(h(['2026-11-03', '2026-11-02']), '2026-11-05'), 0, '昨天也没练：断了');
  assert.strictEqual(DAILY.streak(h(['2026-11-05', '2026-11-05', '2026-11-04']), '2026-11-05'), 2, '同一天两条（两个科目）只算一天');
  assert.strictEqual(DAILY.streak([{ subject: 'math', date: '2026-11-05', at: 1 }], '2026-11-05'), 0, '普通小卷不算');
  assert.strictEqual(DAILY.streak(null, '2026-11-05'), 0);
});
t('冲刺窗口可由家长设置：14/21/28 天或关闭，非法值回到 21 天，设置变化后清单立即变化', () => {
  const withDays = d => { T.setOverrideProvider(() => ({ targets: {}, customs: [], ...(d === undefined ? {} : { sprintDays: d }), updatedAt: 5 })); };
  try {
    withDays(undefined);
    assert.strictEqual(T.sprintDays(), 21, '默认 21 天');
    const has = date => T.generateDailyTasks(1, date).some(x => x.id === 'exam_sprint');
    assert.deepStrictEqual([has('2027-01-02'), has('2027-01-01')], [true, false], '默认：放假前 21 天');
    withDays(28);
    assert.strictEqual(T.sprintDays(), 28);
    assert.deepStrictEqual([has('2026-12-26'), has('2026-12-25')], [true, false], '28 天窗口提前一周');
    withDays(14);
    assert.deepStrictEqual([has('2027-01-09'), has('2027-01-08')], [true, false], '14 天窗口');
    withDays(0);
    assert.strictEqual(T.sprintDays(), 0);
    assert(!has('2027-01-15'), '0 = 关闭，窗口内也不出');
    withDays(17);
    assert.strictEqual(T.sprintDays(), 21, '不在可选项里的值按默认');
    withDays('28');
    assert.strictEqual(T.sprintDays(), 28, '字符串数字也认');
  } finally {
    T.setOverrideProvider(null);
  }
});
t('假期生成：4 必做（作业/阅读/口算减量/户外120），无整理书包，轮换正确', () => {
  assert.strictEqual(D.dayOfWeek('2027-01-27'), 3, '测试日期应为周三');
  const ts = T.generateDailyTasks(3, '2027-01-27'); // 寒假周三
  const must = ts.filter(x => x.must);
  assert.strictEqual(must.length, 4);
  ['holiday_homework', 'chinese_reading_ext', 'math_calc', 'pe_outdoor']
    .forEach(id => assert(ts.find(x => x.id === id), '应包含 ' + id));
  assert.strictEqual(ts.find(x => x.id === 'pe_outdoor').target, 120);
  assert(!ts.find(x => x.id === 'habit_bag'), '假期不应有整理书包');
  assert(ts.find(x => x.id === 'fun_board') && ts.find(x => x.id === 'habit_chore'));
  assert(ts.find(x => x.id === 'chinese_poem'), '周三应有古诗');
  assert(!ts.find(x => x.id === 'english_words'), '周三不应有单词');
});
t('假期与学期生成不同，且均确定', () => {
  const hol = T.generateDailyTasks(3, '2027-01-27');
  assert.strictEqual(JSON.stringify(hol), JSON.stringify(T.generateDailyTasks(3, '2027-01-27')));
  const term = T.generateDailyTasks(3, '2026-10-06'); // 学期周二
  assert(term.find(x => x.id === 'habit_bag'), '学期应有整理书包');
  assert(!hol.find(x => x.id === 'habit_bag'));
  assert(term.find(x => x.id === 'pe_rope').must, '学期跳绳必做');
  assert(!hol.find(x => x.id === 'pe_rope').must, '假期跳绳自选');
});
t('假期各年级段目标：口算 10/20/30 题，作业 30/40/60 分钟', () => {
  assert.strictEqual(D.dayOfWeek('2027-01-25'), 1, '测试日期应为周一');
  [1, 3, 5].forEach((g, i) => {
    const ts = T.generateDailyTasks(g, '2027-01-25');
    assert.strictEqual(ts.find(x => x.id === 'math_calc').target, [10, 20, 30][i]);
    assert.strictEqual(ts.find(x => x.id === 'holiday_homework').target, [30, 40, 60][i]);
  });
});
t('假期打卡统计照常：全必做 → 加成星', () => {
  reset();
  const date = '2027-01-25';
  T.generateDailyTasks(3, date).filter(x => x.must)
    .forEach(task => C.upsertRecord(date, task.id, task.target, 2, ''));
  const comp = C.dayCompletion(T.generateDailyTasks(3, date), C.getDayRecords(date));
  assert.strictEqual(comp.allMustDone, true);
  assert.strictEqual(C.totalStars(store.getRecords(), 3), 9);
});

console.log('— 跟读教室 —');
const RA = require('../utils/readaloud');
const EC = require('../utils/english-content');

t('内容库完整：Unit 1 句子/情境 id 唯一且非空', () => {
  const u = EC.units[0];
  assert.strictEqual(u.id, 'english-g1s1-u1');
  const ids = [...u.sentences, ...u.scenes].map(x => x.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'id 不应重复');
  assert(u.sentences.length + u.scenes.length >= 10, '内容量应足够');
  u.sentences.forEach(s => assert(s.text && s.tip));
  u.scenes.forEach(s => assert(s.when && s.say));
});
t('内容库扩到 Unit 1-6：每单元对应知识库试卷，全库 id 唯一', () => {
  const fs = require('fs');
  const path = require('path');
  assert.deepStrictEqual(EC.units.map(u => u.unit), [1, 2, 3, 4, 5, 6]);
  const all = [];
  EC.units.forEach(u => {
    assert(fs.existsSync(path.join(__dirname, '../content/exams/data', u.id + '.json')), '知识库缺 ' + u.id);
    assert(u.sentences.length >= 5 && u.scenes.length >= 4, u.title + ' 内容量应足够');
    u.sentences.forEach(s => assert(s.text && s.tip, s.id));
    u.scenes.forEach(s => assert(s.when && s.say, s.id));
    [...u.sentences, ...u.scenes].forEach(x => { assert(x.id.startsWith('u' + u.unit + '-'), x.id); all.push(x.id); });
  });
  assert.strictEqual(new Set(all).size, all.length, '全库 id 不应重复');
});
t('跟读听力原文：与知识库 listeningScripts 一致（A 卷在前、B 卷补充，去重）', () => {
  const norm = s => s.toLowerCase().replace(/[^a-z' ]/g, '').trim();
  EC.units.forEach(u => {
    const kb = require('../content/exams/data/' + u.id + '.json').listeningScripts;
    const seen = new Set();
    const expect = kb.A.concat(kb.B).filter(x => { const k = norm(x); if (seen.has(k)) return false; seen.add(k); return true; });
    assert.deepStrictEqual(u.listening, expect, u.title);
  });
  assert.deepStrictEqual(EC.units[2].listening, ['Pencil.', 'Book.', 'Schoolbag.', 'Pack my schoolbag.', 'Eraser.', 'Ruler.', 'Pencil case.']);
});
t('跟读选单元：指定的单元优先，否则接着上次录过的单元，都没有则 Unit 1', () => {
  assert.strictEqual(RA.pickUnit(EC.units, [], 3).unit, 3);
  assert.strictEqual(RA.pickUnit(EC.units, [], 99).unit, 1, '无效单元回落');
  assert.strictEqual(RA.pickUnit(EC.units, []).unit, 1);
  const readings = [
    { sentenceId: 'u2-s1', createdAt: 100 },
    { sentenceId: 'u4-sc2', createdAt: 300 },
    { sentenceId: 'u1-s1', createdAt: 200 },
  ];
  assert.strictEqual(RA.pickUnit(EC.units, readings).unit, 4, '最近一次录的是 Unit 4');
});
t('录音状态机：只允许合法转移', () => {
  assert(RA.canRecord('idle') && RA.canRecord('recorded'), '空闲/已录可开始录音');
  assert(!RA.canRecord('recording'), '录音中不能重复开始');
  assert(RA.canStop('recording') && !RA.canStop('idle'));
  assert(RA.canPlay('recorded') && !RA.canPlay('recording') && !RA.canPlay('idle'));
});
t('时长钳制到 1-60 秒', () => {
  assert.strictEqual(RA.clampDuration(0), 1);
  assert.strictEqual(RA.clampDuration(600), 60);
  assert.strictEqual(RA.clampDuration(8), 8);
  assert.strictEqual(RA.clampDuration(undefined), 1);
});
t('跟读记录：同日同句覆盖为一条 + 完成度计算', () => {
  reset();
  RA.saveReading('2026-10-01', 'u1-s1', '/a1.mp3', 3);
  const r2 = RA.saveReading('2026-10-01', 'u1-s1', '/a2.mp3', 5);
  assert(r2.previous && r2.previous.filePath === '/a1.mp3', '应返回被覆盖的旧记录');
  RA.saveReading('2026-10-01', 'u1-s2', '/b.mp3', 4);
  const rs = RA.getDayReadings('2026-10-01');
  assert.strictEqual(rs.length, 2);
  assert.strictEqual(rs.find(r => r.sentenceId === 'u1-s1').filePath, '/a2.mp3');
  const u = EC.units[0];
  const cards = [...u.sentences, ...u.scenes];
  const comp = RA.completion(cards, rs);
  assert.strictEqual(comp.total, cards.length);
  assert.strictEqual(comp.recorded, 2);
  assert.strictEqual(comp.allDone, false);
});
t('跨日记录互不影响', () => {
  RA.saveReading('2026-10-02', 'u1-s1', '/c.mp3', 2);
  assert.strictEqual(RA.getDayReadings('2026-10-01').length, 2);
  assert.strictEqual(RA.getDayReadings('2026-10-02').length, 1);
});

console.log('— 口算挑战 —');
const AR = require('../utils/arithmetic');

// 可复现的伪随机源
function seededRng(seed) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

t('级别表完整，按年级与学期进度推荐', () => {
  AR.LEVEL_ORDER.forEach(k => assert(AR.LEVELS[k] && AR.LEVELS[k].name));
  assert.deepStrictEqual(AR.LEVEL_ORDER.slice(3, 7), ['missing10', 'add20carry', 'sub20nb', 'addsub20']);
  // 一年级：上册 9-11 月 10以内；12-1 月学到第六单元进位加；下册学退位减后用 20以内加减
  assert.strictEqual(AR.recommendByGrade(1, '2026-09-10'), 'addsub10');
  assert.strictEqual(AR.recommendByGrade(1, '2026-11-30'), 'addsub10');
  assert.strictEqual(AR.recommendByGrade(1, '2026-12-01'), 'add20carry');
  assert.strictEqual(AR.recommendByGrade(1, '2027-01-15'), 'add20carry');
  assert.strictEqual(AR.recommendByGrade(1, '2027-03-01'), 'addsub20');
  assert.strictEqual(AR.recommendByGrade(2, '2026-10-01'), 'addsub20');
  assert.strictEqual(AR.recommendByGrade(5, '2026-10-01'), 'addsub100');
});
t('20以内进位加：两个一位数、个位相加满十，答案正确', () => {
  const ps = AR.generate('add20carry', 30, seededRng(3));
  assert(ps.length >= 25, '题量够（不重复的进位加共 36 道）');
  ps.forEach(p => {
    assert.strictEqual(p.op, '+');
    assert(p.a >= 2 && p.a <= 9 && p.b >= 2 && p.b <= 9, p.id);
    assert(p.a + p.b >= 11 && p.a + p.b <= 18, '必须进位: ' + p.id);
    assert.strictEqual(p.answer, p.a + p.b);
  });
});
t('20以内不退位减：十几减几不退位，或整十减 10，答案正确', () => {
  const ps = AR.generate('sub20nb', 40, seededRng(5));
  assert(ps.length >= 30);
  ps.forEach(p => {
    assert.strictEqual(p.op, '-');
    assert(p.a >= 11 && p.a <= 20, p.id);
    assert(p.b === 10 || (p.b >= 1 && p.b <= p.a % 10), '不能退位: ' + p.id);
    assert.strictEqual(p.answer, p.a - p.b);
  });
});
t('10以内加减：范围合法、答案正确、判定无误', () => {
  const rng = seededRng(42);
  const ps = AR.generate('addsub10', 50, rng);
  assert.strictEqual(ps.length, 50);
  ps.forEach(p => {
    assert(p.kind === 'result');
    if (p.op === '+') { assert(p.a + p.b <= 10 && p.a + p.b > 0); assert.strictEqual(p.answer, p.a + p.b); }
    else { assert(p.a >= 1 && p.b >= 0 && p.b <= p.a); assert.strictEqual(p.answer, p.a - p.b); }
    assert(AR.check(p, p.answer));
    assert(!AR.check(p, p.answer === 10 ? 9 : p.answer + 1));
  });
});
t('10以内填空：四种未知位变体、答案均在 0-10 且语义自洽', () => {
  const rng = seededRng(7);
  const ps = AR.generate('missing10', 60, rng);
  const shapes = new Set();
  ps.forEach(p => {
    assert.strictEqual(p.kind, 'missing');
    assert(p.answer >= 0 && p.answer <= 10);
    assert(AR.check(p, p.answer));
    if (p.op === '+' && p.a === null) { shapes.add('□+b=c'); assert.strictEqual(p.answer + p.b, p.c); }
    else if (p.op === '+') { shapes.add('a+□=c'); assert.strictEqual(p.a + p.answer, p.c); }
    else if (p.op === '-' && p.a === null) { shapes.add('□-b=c'); assert.strictEqual(p.answer - p.b, p.c); }
    else { shapes.add('a-□=c'); assert.strictEqual(p.a - p.answer, p.c); }
  });
  assert.strictEqual(shapes.size, 4, '应覆盖全部四种变体，实际: ' + [...shapes].join(','));
});
t('确定性：同一随机源两次生成完全一致', () => {
  const a = AR.generate('addsub10', 20, seededRng(99)).map(p => p.id);
  const b = AR.generate('addsub10', 20, seededRng(99)).map(p => p.id);
  assert.deepStrictEqual(a, b);
});
t('会话内按 id 去重，数量足够（窄级别不超过其容量）', () => {
  const rng = seededRng(3);
  // add5 全量仅 20 种（a+b≤5 且 >0），请求数须 ≤ 容量
  const ps5 = AR.buildSession('add5', 15, rng);
  assert.strictEqual(ps5.length, 15);
  assert.strictEqual(new Set(ps5.map(p => p.id)).size, 15);
  const psM = AR.buildSession('mul99', 30, rng);
  assert.strictEqual(psM.length, 30);
  assert.strictEqual(new Set(psM.map(p => p.id)).size, 30);
  const ps100 = AR.buildSession('addsub100', 30, rng);
  assert.strictEqual(ps100.length, 30);
  assert.strictEqual(new Set(ps100.map(p => p.id)).size, 30);
});
t('表内乘除法：乘积与除法商均正确', () => {
  const rng = seededRng(11);
  AR.generate('mul99', 40, rng).forEach(p => {
    if (p.op === '×') assert.strictEqual(p.answer, p.a * p.b);
    else { assert(p.b >= 1); assert.strictEqual(p.answer, p.a / p.b); assert(Number.isInteger(p.answer)); }
    assert(AR.check(p, p.answer));
  });
});
t('错题本：答错入本累计；间隔复习 1/3/7 天连对 3 次才销账', () => {
  reset();
  const rng = seededRng(5);
  const p = AR.generate('addsub10', 1, rng)[0];
  assert.strictEqual(AR.markResult(p, false, 'addsub10', '2026-10-05'), 'recorded');
  assert.strictEqual(AR.markResult(p, false, 'addsub10', '2026-10-05'), 'recorded');
  let wrong = store.getMathWrong();
  assert.strictEqual(wrong.length, 1);
  assert.strictEqual(wrong[0].wrongCount, 2, '同一题应累计次数');
  assert.strictEqual(wrong[0].level, 'addsub10');
  assert.strictEqual(wrong[0].due, '2026-10-06', '答错后隔 1 天复习');
  // 未到期答对：不升级（防止同一天反复答对刷掉）
  assert.strictEqual(AR.markResult(p, true, 'addsub10', '2026-10-05'), 'early');
  assert.strictEqual(AR.markResult(p, true, 'addsub10', '2026-10-06'), 'promoted');
  assert.strictEqual(store.getMathWrong()[0].due, '2026-10-09', '第 1 轮对 → 隔 3 天');
  assert.strictEqual(AR.markResult(p, true, 'addsub10', '2026-10-09'), 'promoted');
  assert.strictEqual(store.getMathWrong()[0].due, '2026-10-16', '第 2 轮对 → 隔 7 天');
  assert.strictEqual(AR.markResult(p, true, 'addsub10', '2026-10-16'), 'mastered');
  assert.strictEqual(store.getMathWrong().length, 0, '连对 3 次移出错题本');
});
t('会话自动混入错题（≤40%），当天答对不销账', () => {
  reset();
  const rng = seededRng(21);
  const seeds = AR.generate('addsub10', 3, rng);
  seeds.forEach(p => AR.markResult(p, false, 'addsub10'));
  const session = AR.buildSession('addsub10', 10, rng);
  const mixed = session.filter(p => seeds.find(s => s.id === p.id));
  assert.strictEqual(mixed.length, 3, '3 道错题应全部混入（3 ≤ ceil(10×0.4)）');
  // 当天再答对：未到复习日，不升级也不销账
  seeds.forEach(p => assert.strictEqual(AR.markResult(p, true, 'addsub10'), 'early'));
  assert.strictEqual(store.getMathWrong().length, 3);
  const next = AR.buildSession('addsub10', 10, seededRng(22));
  assert.strictEqual(next.length, 10);
});
t('不同级别的错题互不混入', () => {
  reset();
  // 选一道必然超出 10 以内范围的题（a>10），其 id 不可能被 addsub10 生成器撞出
  const p20 = AR.generate('addsub20', 10, seededRng(31)).find(p => p.a > 10);
  assert(p20, '应能取到超出 10 范围的题');
  AR.markResult(p20, false, 'addsub20');
  const s10 = AR.buildSession('addsub10', 10, seededRng(32));
  assert(!s10.find(p => p.id === p20.id), 'addsub10 会话不应混入 addsub20 错题');
  assert.strictEqual(store.getMathWrong().length, 1);
  assert.strictEqual(store.getMathWrong()[0].level, 'addsub20');
});

t('跟读记录清理：只删 cutoff 之前的，并同步存储', () => {
  reset();
  RA.saveReading('2026-09-20', 'u1-s1', '/old1.mp3', 3);
  RA.saveReading('2026-09-25', 'u1-s2', '/old2.mp3', 3);
  RA.saveReading('2026-10-01', 'u1-s1', '/new.mp3', 4);
  const { removed, kept } = RA.pruneReadings('2026-09-30'); // 保留 9-30 及以后
  assert.strictEqual(removed.length, 2);
  assert.strictEqual(kept, 1);
  assert.deepStrictEqual(removed.map(r => r.date).sort(), ['2026-09-20', '2026-09-25']);
  assert.strictEqual(RA.getDayReadings('2026-10-01').length, 1, '新记录保留');
  assert.strictEqual(store.getReadings().length, 1, '存储已同步清理');
});

console.log('— 任务管理 —');

// 安全设置覆盖源：用例结束（含失败）时恢复
function withOverrides(data, fn) {
  T.setOverrideProvider(() => data);
  try { fn(); } finally { T.setOverrideProvider(null); }
}

t('目标覆盖：生成清单使用新目标，必做结构不变', () => {
  reset();
  withOverrides({ targets: { pe_rope: 100 }, customs: [] }, () => {
    const ts = T.generateDailyTasks(3, '2026-10-06'); // 学期周二
    const rope = ts.find(x => x.id === 'pe_rope');
    assert.strictEqual(rope.target, 100);
    assert(rope.targetLabel.indexOf('100') >= 0, '目标文案应更新');
    assert.strictEqual(rope.customized, true);
    assert.strictEqual(ts.filter(x => x.must).length, 4, '必做恒 4 项不应被改变');
  });
  const back = T.generateDailyTasks(3, '2026-10-06').find(x => x.id === 'pe_rope');
  assert.strictEqual(back.target, 300, '移除覆盖后应恢复默认');
});
t('自定义任务：学期日/周末/假期都出现，可解析可打卡', () => {
  reset();
  const custom = { id: 'custom_test1', section: 'fun', name: '练钢琴', emoji: '🎹', type: 'duration', unit: '分钟', target: 20, desc: '自定义任务' };
  withOverrides({ targets: {}, customs: [custom] }, () => {
    ['2026-10-06', '2026-10-10', '2027-01-27'].forEach(date => { // 学期周二 / 周六 / 寒假周三
      const ts = T.generateDailyTasks(3, date);
      const c = ts.find(x => x.id === 'custom_test1');
      assert(c, '自定义任务应出现在 ' + date);
      assert.strictEqual(c.target, 20);
      assert.strictEqual(c.must, false, '自定义任务恒为自选');
      assert.strictEqual(T.SECTIONS[c.section].name, '娱乐');
    });
    assert.strictEqual(T.getTaskDef('custom_test1').name, '练钢琴');
    C.upsertRecord('2026-10-06', 'custom_test1', 20, 3, '');
    assert(C.getDayRecords('2026-10-06').find(r => r.taskId === 'custom_test1'), '自定义任务可打卡');
  });
  assert.strictEqual(T.getTaskDef('custom_test1'), null, '覆盖源移除后不再解析');
});
t('自定义任务不计入必做，不影响达成判定', () => {
  reset();
  const custom = { id: 'custom_test2', section: 'habit', name: '跳绳加练', emoji: '🤸', type: 'done', unit: '', target: 1 };
  withOverrides({ targets: {}, customs: [custom] }, () => {
    const date = '2026-10-06';
    T.generateDailyTasks(3, date).filter(x => x.must)
      .forEach(task => C.upsertRecord(date, task.id, task.target, 2, ''));
    const comp = C.dayCompletion(T.generateDailyTasks(3, date), C.getDayRecords(date));
    assert.strictEqual(comp.allMustDone, true, '完成全部必做即达成，自定义任务不拦路');
    assert.strictEqual(comp.total, 14, '三年级周二 13 项（10 基础 + 3 轮换）+ 自定义 1 项');
  });
});
t('覆盖源异常时安全回退默认值', () => {
  T.setOverrideProvider(() => { throw new Error('boom'); });
  try {
    const ts = T.generateDailyTasks(3, '2026-10-06');
    assert.strictEqual(ts.find(x => x.id === 'pe_rope').target, 300);
    assert(!ts.find(x => x.custom), '异常时不应出现自定义任务');
  } finally { T.setOverrideProvider(null); }
});
t('任务覆盖持久化读写', () => {
  reset();
  store.saveTaskOverrides({ targets: { chinese_read: 25 }, customs: [{ id: 'custom_x', name: 'x' }] });
  const o = store.getTaskOverrides();
  assert.strictEqual(o.targets.chinese_read, 25);
  assert.strictEqual(o.customs.length, 1);
  store.clearAll();
  assert.deepStrictEqual(store.getTaskOverrides(), { targets: {}, customs: [] });
});

console.log('— 每周一卷 —');
const QZ = require('../utils/quiz');
const QBANK = require('../utils/quiz-bank');

t('题库完整：id 唯一、来源可溯、选项与答案自洽（含多选）', () => {
  const ids = QBANK.bank.map(q => q.id);
  assert.strictEqual(new Set(ids).size, ids.length, '题 id 不应重复');
  QBANK.bank.forEach(q => {
    assert(q.id && q.subject && q.unit && q.prompt && q.source, '元数据齐全: ' + q.id);
    if (q.type === 'judge') {
      assert(['√', '×'].includes(q.answerText));
    } else if (q.type === 'multi') {
      assert(Array.isArray(q.answers) && q.answers.length >= 2, '多选答案至少 2 个: ' + q.id);
      q.answers.forEach(a => assert(q.options.includes(a), '答案必须在选项中: ' + q.id));
      assert.strictEqual(new Set(q.options).size, q.options.length, '选项不应重复: ' + q.id);
    } else {
      assert(q.options.length >= 2);
      assert(q.options.includes(q.answerText), '答案必须在选项中: ' + q.id);
    }
  });
});
t('期末卷：unit 90 显示为「期末」，周报"反复错的题型"同样用期末标签', () => {
  assert.strictEqual(QBANK.unitLabel(QBANK.FINAL_UNIT), '期末');
  assert.strictEqual(QBANK.unitLabel(5), '第5单元');
  const REPORT = require('../utils/report');
  const g = REPORT.stubbornGroup([], [{ subject: 'math', wrongCount: 5, question: { unit: QBANK.FINAL_UNIT } }]);
  assert.strictEqual(g.name, '数学期末');
});
t('口算提示：进位加凑十、十几加几、不退位减、减整十、退位减破十，其余不提示', () => {
  const h = (a, op, b) => AR.hintOf({ kind: 'result', a, op, b, c: null, answer: op === '+' ? a + b : a - b });
  assert.strictEqual(h(9, '+', 6), '凑十：把 6 分成 1 和 5，9+1=10，10+5=15');
  assert.strictEqual(h(6, '+', 9), '凑十：把 6 分成 1 和 5，9+1=10，10+5=15', '大数凑十');
  assert.strictEqual(h(8, '+', 2), '', '正好凑成 10 不用提示');
  assert.strictEqual(h(12, '+', 5), '先算个位：2+5=7，再算 10+7=17');
  assert.strictEqual(h(18, '-', 6), '先算个位：8-6=2，再算 10+2=12');
  assert.strictEqual(h(18, '-', 10), '拿走 1 个十：18-10=8');
  assert.strictEqual(h(13, '-', 8), '破十法：10-8=2，2+3=5');
  assert.strictEqual(h(5, '+', 3), '');
  assert.strictEqual(h(45, '+', 38), '');
  assert.strictEqual(AR.hintOf({ kind: 'missing', a: 3, op: '+', b: null, c: 9, answer: 6 }), '');
});
t('今日一练：3 题口算 + 5 题小卷；有薄弱单元时其中 2 题来自该单元，其余按星期轮换科目', () => {
  reset();
  const DAILY = require('../utils/daily');
  // 2026-11-04 周三 → 数学；11-05 周四 → 语文；11-06 周五 → 英语
  assert.deepStrictEqual(['2026-11-04', '2026-11-05', '2026-11-06'].map(DAILY.subjectOf), ['math', 'chinese', 'english']);
  assert.strictEqual(DAILY.subjectOf('2026-11-08'), 'math', '周日');
  let d = DAILY.build({ grade: 1, date: '2026-11-05', rng: seededRng(3), quizHistory: [] });
  assert.strictEqual(d.cards.length, 11, '3 口算 + 5 小卷 + 3 记忆卡');
  const math = d.cards.filter(c => c.source === 'math');
  const quiz = d.cards.filter(c => c.source === 'quiz');
  assert.deepStrictEqual([math.length, quiz.length], [3, 5]);
  math.forEach(c => assert(c.level === AR.recommendByGrade(1, '2026-11-05') && c.text, '口算级别跟学期进度'));
  assert(quiz.every(c => c.subject === 'chinese'), '没有薄弱单元：全是当天轮换科目');
  assert.strictEqual(new Set(quiz.map(c => c.id)).size, 5, '小卷题不重复');
  assert.strictEqual(d.weak, null);
  assert.strictEqual(d.cards.findIndex(c => c.source === 'quiz') > -1, true);
  // 数学第 6 单元只对 2/5：薄弱 → 2 题来自该单元，另 3 题按当天科目（周四 = 语文）
  const hist = [{ subject: 'math', at: 1, units: [{ unit: 6, total: 5, correct: 2 }, { unit: 5, total: 5, correct: 5 }] }];
  d = DAILY.build({ grade: 1, date: '2026-11-05', rng: seededRng(3), quizHistory: hist });
  const q2 = d.cards.filter(c => c.source === 'quiz');
  assert.strictEqual(q2.length, 5);
  assert.strictEqual(q2.filter(c => c.subject === 'math' && c.unit === 6).length, 2);
  assert.strictEqual(q2.filter(c => c.subject === 'chinese').length, 3);
  assert.strictEqual(new Set(q2.map(c => c.id)).size, 5);
  assert.deepStrictEqual(d.weak, { subject: 'math', unit: 6, label: '数学第6单元' });
  // 薄弱单元正好是当天科目：不会重复出同一道题，总数仍是 5
  const hist2 = [{ subject: 'chinese', at: 1, units: [{ unit: 4, total: 5, correct: 1 }] }];
  d = DAILY.build({ grade: 1, date: '2026-11-05', rng: seededRng(9), quizHistory: hist2 });
  const q3 = d.cards.filter(c => c.source === 'quiz');
  assert.deepStrictEqual([q3.length, new Set(q3.map(c => c.id)).size], [5, 5]);
  assert.strictEqual(q3.filter(c => c.unit === 4).length >= 2, true);
  // 有错题时优先带上（沿用小卷 / 口算的混入规则）
  const w = QZ.poolFor('chinese').find(q => q.unit === 4);
  QZ.markResult(w, false, '2026-11-02');
  d = DAILY.build({ grade: 1, date: '2026-11-05', rng: seededRng(5), quizHistory: [] });
  assert(d.cards.some(c => c.id === w.id), '到期错题优先混入');
});
t('今日一练：按科目汇总作答，写入小卷历史（带单元）与口算会话', () => {
  reset();
  const DAILY = require('../utils/daily');
  const results = [
    { source: 'math', level: 'addsub10', ok: true }, { source: 'math', level: 'addsub10', ok: false }, { source: 'math', level: 'addsub10', ok: true },
    { source: 'quiz', subject: 'math', unit: 6, ok: false }, { source: 'quiz', subject: 'math', unit: 6, ok: true },
    { source: 'quiz', subject: 'chinese', unit: 4, ok: true }, { source: 'quiz', subject: 'chinese', unit: 4, ok: true }, { source: 'quiz', subject: 'chinese', unit: 5, ok: true },
  ];
  DAILY.record(results, '2026-11-05');
  const hist = QZ.getHistory();
  assert.deepStrictEqual(hist.map(h => [h.subject, h.total, h.correct, h.daily]).sort(), [['chinese', 3, 3, true], ['math', 2, 1, true]]);
  assert.deepStrictEqual(hist.find(h => h.subject === 'math').units, [{ unit: 6, total: 2, correct: 1 }]);
  assert.deepStrictEqual(hist.find(h => h.subject === 'chinese').units, [{ unit: 4, total: 2, correct: 2 }, { unit: 5, total: 1, correct: 1 }]);
  assert.deepStrictEqual(hist.find(h => h.subject === 'chinese').label, '优秀');
  const sess = AR.getSessions();
  assert.deepStrictEqual([sess.length, sess[0].level, sess[0].total, sess[0].correct, sess[0].date], [1, 'addsub10', 3, 2, '2026-11-05']);
  assert.strictEqual(DAILY.doneOn('2026-11-05', QZ.getHistory()), true);
  assert.strictEqual(DAILY.doneOn('2026-11-06', QZ.getHistory()), false);
});
t('题库每个单元至少 10 题，每道题至少 2 个选项且答案在选项里', () => {
  const by = {};
  QBANK.bank.forEach(q => { const k = q.subject + ' 第' + q.unit; by[k] = (by[k] || 0) + 1; });
  const thin = Object.keys(by).filter(k => by[k] < 10);
  assert.deepStrictEqual(thin, [], '题量不足 10 题的单元：' + thin.map(k => k + '=' + by[k]).join('、'));
});
t('错题导出：按科目·单元整理成文字，含题目、选项、答案与解析，口算带方法提示', () => {
  reset();
  const EX = require('../utils/wrongexport');
  const cmp = QZ.poolFor('math').find(q => q.id === 'math-u6-a3-1');
  const judge = QZ.poolFor('chinese').find(q => q.type === 'judge');
  const multi = QZ.poolFor('chinese').find(q => q.type === 'multi');
  [cmp, judge, multi].forEach(q => QZ.markResult(q, false, '2026-11-02'));
  AR.markResult({ kind: 'result', a: 9, op: '+', b: 6, c: null, answer: 15, id: '9+6=' }, false, 'add20carry', '2026-11-02');
  const text = EX.build({ mathWrong: store.getMathWrong(), quizWrong: store.getQuizWrong(), nickname: '小豆', date: '2026-11-03' });
  const lines = text.split('\n');
  assert.strictEqual(lines[0], '小豆的错题本（2026-11-03）：口算 1 题 · 小卷 3 题');
  assert(text.includes('【口算 · 20以内进位加（凑十）】'), text);
  assert(text.includes('1. 9 + 6 = ?  答案：15（凑十：把 6 分成 1 和 5，9+1=10，10+5=15）'), text);
  assert(text.includes('【数学 · 第6单元】'));
  assert(text.includes('1. 12 + 5 ○ 18  选项：< / = / >  答案：<（12 + 5 = 17，17 < 18，所以填 <）'), text);
  assert(text.includes('【语文 · '), '语文在数学之后');
  assert(text.indexOf('【数学') < text.indexOf('【语文'), '数学 → 语文');
  assert(text.includes('答案：' + multi.answers.join('、')), '多选答案用顿号连接');
  assert(/答案：[√×]/.test(text), '判断题答案');
  assert.strictEqual(EX.build({ mathWrong: [], quizWrong: [], nickname: '小豆', date: '2026-11-03' }), '小豆的错题本（2026-11-03）：目前没有错题，太棒了！');
});
t('首次使用引导：新用户看一次，7 天前建档的老用户不打扰，看完或跳过后不再出现，可手动重看', () => {
  const GD = require('../utils/guide');
  const now = Date.UTC(2026, 10, 3);
  const fresh = { role: 'child', onboarded: true, createdAt: now - 3600 * 1000 };
  const old = { role: 'child', onboarded: true, createdAt: now - 8 * 24 * 3600 * 1000 };
  assert.strictEqual(GD.view(old, 0, now), null, '老用户不弹');
  assert.strictEqual(GD.view({ role: 'child' }, 0, now), null, '未建档不弹');
  assert.strictEqual(GD.view({ ...fresh, guideSeen: true }, 0, now), null, '看过不再弹');
  const v0 = GD.view(fresh, 0, now);
  assert.deepStrictEqual([v0.step, v0.total, v0.last, v0.next], [1, 3, false, '下一步']);
  assert(v0.title && v0.text && v0.emoji);
  const last = GD.view(fresh, 2, now);
  assert.deepStrictEqual([last.last, last.next], [true, '开始使用']);
  assert.strictEqual(GD.view(fresh, 3, now), null, '超出步数视为看完');
  const parent = GD.view({ role: 'parent', onboarded: true, createdAt: now }, 0, now);
  assert.strictEqual(parent.total, 3);
  assert.notStrictEqual(parent.title, v0.title, '家长与孩子的引导内容不同');
  const seen = GD.markSeen(fresh);
  assert.strictEqual(seen.guideSeen, true);
  assert.strictEqual(fresh.guideSeen, undefined, '不修改原对象');
  assert.strictEqual(GD.view(GD.replay(seen), 0, now).step, 1, '重看：清除已看标记');
  assert.strictEqual(GD.replay(old).createdAt, old.createdAt, '重看不改建档时间');
  assert.strictEqual(GD.view(GD.replay(old), 0, now).step, 1, '老用户手动重看也能看到');
  assert.strictEqual(GD.view(GD.markSeen(GD.replay(old)), 0, now), null, '看完后恢复不弹');
});
t('同步游标只看记录的时间戳：资料 / 勋章等整体同步的数据更新，不能让游标越过被截断没拉到的记录', async () => {
  reset();
  const SYNC = require('../utils/sync');
  // 云端按 3000 条上限截断，只返回了 updatedAt ≤ 3000 的记录；同时资料的时间戳更大
  const res = { ok: true, records: [{ id: '2026-10-01#pe_rope', date: '2026-10-01', taskId: 'pe_rope', value: { type: 'done', n: 1 }, stars: 2, note: '', updatedAt: 3000 }],
    profile: { role: 'child', grade: 1, nickname: '改名', onboarded: true, updatedAt: 9000 }, badges: [{ id: 'first_checkin', earnedAt: 8000 }], serverTime: 20000 };
  await SYNC.pull({ pullData: async () => res });
  assert.strictEqual(store.getSyncState().lastPullAt, 3000, '游标 = 本次拉到的最大记录时间戳，下次还能拉到 3001 以后的记录');
  // 没有记录时游标不动（资料每次都整体下发）
  store.saveSyncState({ lastPullAt: 500, lastPushAt: 0, cursorVersion: 2 });
  await SYNC.pull({ pullData: async () => ({ ok: true, records: [], profile: res.profile, badges: res.badges, serverTime: 20000 }) });
  assert.strictEqual(store.getSyncState().lastPullAt, 500);
});
t('云端入参清洗：只留白名单字段、限制长度与取值范围，未来时间戳按服务器时间封顶，非法记录丢弃', () => {
  const SAN = require('../utils/sanitize');
  const now = Date.UTC(2026, 10, 5, 12);
  const ok = SAN.cleanRecord({ id: '2026-11-05#pe_rope', date: '2026-11-05', taskId: 'pe_rope', value: { type: 'count', n: 120, extra: 'x' }, stars: 3, note: '好', updatedAt: now - 1000, evil: { a: 1 }, _id: 'hack', openid: 'someone-else' }, now);
  assert.deepStrictEqual(ok, { id: '2026-11-05#pe_rope', date: '2026-11-05', taskId: 'pe_rope', value: { type: 'count', n: 120 }, stars: 3, note: '好', deleted: false, updatedAt: now - 1000, makeup: false, makeupAt: 0 });
  assert.strictEqual(SAN.cleanRecord({ id: 'x', date: '2026-11-05', taskId: 'pe_rope' }, now), null, 'id 必须是 日期#任务');
  assert.strictEqual(SAN.cleanRecord({ id: '2026-13-45#a', date: '2026-13-45', taskId: 'a' }, now), null, '非法日期');
  assert.strictEqual(SAN.cleanRecord({ id: '2026-11-05#a b', date: '2026-11-05', taskId: 'a b' }, now), null, '任务 id 只允许字母数字下划线连字符');
  assert.strictEqual(SAN.cleanRecord(null, now), null);
  const big = SAN.cleanRecord({ id: '2026-11-05#a', date: '2026-11-05', taskId: 'a', value: { type: 'count', n: 1e12 }, stars: 99, note: 'x'.repeat(5000), updatedAt: now + 1e12, makeup: 1, makeupAt: now + 1e12 }, now);
  assert.deepStrictEqual([big.value.n, big.stars, big.note.length], [100000, 3, 200], '数值封顶、星级 0-3、备注 ≤200');
  assert.strictEqual(big.updatedAt, now + SAN.CLOCK_SKEW_MS, '未来时间戳封顶（容许 5 分钟时钟误差）');
  assert.strictEqual(big.makeup, true);
  assert.strictEqual(SAN.cleanRecord({ id: '2026-11-05#a', date: '2026-11-05', taskId: 'a', value: 'bad', stars: 'x', updatedAt: 'y' }, now).value.n, 0, '值不是对象按 0');
  assert.deepStrictEqual(SAN.cleanBadge({ id: 'streak_7', earnedAt: 5, extra: 1 }), { id: 'streak_7', earnedAt: 5 });
  assert.strictEqual(SAN.cleanBadge({ id: '../x' }), null);
  assert.strictEqual(SAN.cleanBadge({ id: 'a'.repeat(100) }), null);
  assert.strictEqual(SAN.withinBytes({ a: 'x'.repeat(100) }, 50), false);
  assert.strictEqual(SAN.withinBytes({ a: '汉'.repeat(10) }, 50), true, '按 UTF-8 字节算');
  assert.strictEqual(SAN.withinBytes({ a: '汉'.repeat(30) }, 50), false);
  assert.strictEqual(SAN.withinBytes(null, 50), false);
});
t('推送分批：记录多时每批 ≤200 条，资料等只随第一批发送；任一批失败游标不动，重试后补齐', async () => {
  reset();
  const SYNC = require('../utils/sync');
  store.saveProfile({ role: 'child', grade: 1, nickname: '小豆', onboarded: true });
  const recs = [];
  for (let i = 0; i < 450; i++) recs.push({ id: '2026-01-01#t' + i, date: '2026-01-01', taskId: 't' + i, value: { type: 'done', n: 1 }, stars: 2, note: '', updatedAt: 1000 + i });
  store.saveRecords(recs);
  const calls = [];
  let failAt = 2;
  const api = { pushData: async p => { calls.push(p); if (calls.length === failAt) return { ok: false }; return { ok: true, serverTime: 999999 }; } };
  assert.strictEqual(await SYNC.push(api), false, '第 2 批失败 → 整体失败');
  assert.strictEqual(store.getSyncState().lastPushAt || 0, 0, '游标不动');
  calls.length = 0; failAt = 0;
  assert.strictEqual(await SYNC.push(api), true);
  assert.deepStrictEqual(calls.map(c => c.records.length), [200, 200, 50]);
  assert.ok(calls[0].profile && !calls[1].profile && !calls[2].profile, '资料只随第一批');
  assert.strictEqual(store.getSyncState().lastPushAt, 1449, '全部成功后游标 = 最大 updatedAt');
  // 没有记录时仍发一次（资料 / 勋章等）
  calls.length = 0;
  assert.strictEqual(await SYNC.push(api), true);
  assert.deepStrictEqual(calls.map(c => c.records.length), [0]);
});
t('记忆卡进度合并：每张卡取最近练过的一方；两台设备各自练的卡都保留；可上云的练习历史带上记忆卡', () => {
  const HM = require('../utils/history-merge');
  const a = { 'cn-u1': { 天: { knownCount: 2, lastAt: 100 }, 地: { knownCount: 1, lastAt: 300 } }, 'en-u2': { friend: { knownCount: 1, lastAt: 50 } } };
  const b = { 'cn-u1': { 天: { knownCount: 0, lastAt: 200 }, 地: { knownCount: 2, lastAt: 250 } }, 'cn-u5': { 人: { knownCount: 2, lastAt: 10 } } };
  const m = HM.mergeFlashcards(a, b);
  assert.deepStrictEqual(m['cn-u1'], { 天: { knownCount: 0, lastAt: 200 }, 地: { knownCount: 1, lastAt: 300 } }, '每张卡取 lastAt 新的');
  assert.deepStrictEqual(Object.keys(m).sort(), ['cn-u1', 'cn-u5', 'en-u2'], '两边的牌组都保留');
  assert.deepStrictEqual(HM.mergeFlashcards(null, undefined), {});
  assert.deepStrictEqual(HM.mergeFlashcards({ x: 'bad', 'cn-u1': { 天: null } }, {}), { 'cn-u1': {} }, '坏数据丢弃');
  const p = HM.mergePractice({ drill: [], quiz: [], review: [], goals: {}, cards: a }, { cards: b });
  assert.deepStrictEqual(p.cards, m, 'mergePractice 带上记忆卡');
});
t('回归：记忆卡存储键此前漏定义（存成 "undefined" 键，清空数据也清不掉）；首次读取迁移到正式键，清空能清掉', () => {
  const mem = {};
  store.init({ get: k => mem[k], set: (k, v) => { mem[k] = JSON.parse(JSON.stringify(v)); }, remove: k => { delete mem[k]; } });
  try {
    mem.undefined = { 'cn-u1': { 天: { knownCount: 2, lastAt: 9 } } }; // 0.32.0-0.34.0 写下的旧数据
    assert.deepStrictEqual(store.getFlashcards(), { 'cn-u1': { 天: { knownCount: 2, lastAt: 9 } } }, '旧进度不丢');
    assert.strictEqual(mem.undefined, undefined, '迁移后删除旧键');
    assert.deepStrictEqual(mem.flashcards, { 'cn-u1': { 天: { knownCount: 2, lastAt: 9 } } });
    store.clearAll();
    assert.deepStrictEqual(store.getFlashcards(), {}, '清空所有数据能清掉记忆卡进度');
  } finally {
    store.init();
  }
});
t('记忆卡进度进备份：导出带上、导入恢复；旧备份没有这一项照常导入', () => {
  reset();
  store.saveFlashcards({ 'cn-u1': { 天: { knownCount: 2, lastAt: 9 } } });
  const text = JSON.stringify(BACKUP.serialize());
  store.clearAll();
  assert.strictEqual(BACKUP.restoreFromText(text).ok, true);
  assert.deepStrictEqual(store.getFlashcards(), { 'cn-u1': { 天: { knownCount: 2, lastAt: 9 } } });
  const old = JSON.parse(text); delete old.data.flashcards;
  store.clearAll();
  assert.strictEqual(BACKUP.restoreFromText(JSON.stringify(old)).ok, true);
  assert.deepStrictEqual(store.getFlashcards(), {});
  const bad = JSON.parse(text); bad.data.flashcards = [1, 2];
  assert.strictEqual(BACKUP.validate(JSON.stringify(bad)).ok, false, '格式不对拒绝');
});
t('同步推送 / 拉取带上记忆卡进度', async () => {
  reset();
  const SYNC = require('../utils/sync');
  store.saveFlashcards({ 'cn-u1': { 天: { knownCount: 1, lastAt: 100 } } });
  let sent = null;
  await SYNC.push({ pushData: async p => { if (!sent) sent = p; return { ok: true, serverTime: 1e15 }; } });
  assert.deepStrictEqual(sent.practice.cards, store.getFlashcards(), '推送带上');
  await SYNC.pull({ pullData: async () => ({ ok: true, records: [], practice: { cards: { 'cn-u1': { 天: { knownCount: 2, lastAt: 500 } }, 'en-u2': { name: { knownCount: 1, lastAt: 1 } } } }, serverTime: 1e15 }) });
  assert.deepStrictEqual(store.getFlashcards(), { 'cn-u1': { 天: { knownCount: 2, lastAt: 500 } }, 'en-u2': { name: { knownCount: 1, lastAt: 1 } } });
});
t('今日一练加 3 张记忆卡：选当天科目里未掌握最多的牌组（数学日选整体最弱的），全掌握时不加', () => {
  reset();
  const DAILY = require('../utils/daily');
  const FC = require('../utils/flashcards');
  let d = DAILY.build({ grade: 1, date: '2026-11-05', rng: seededRng(2), quizHistory: [] }); // 周四 → 语文
  const flash = d.cards.filter(c => c.source === 'flash');
  assert.strictEqual(flash.length, 3);
  assert(flash.every(c => c.deckId.startsWith('cn-') && c.front && c.back && c.tag === '记忆卡'), JSON.stringify(flash[0]));
  assert.strictEqual(d.cards.length, 11, '3 口算 + 5 小卷 + 3 记忆卡');
  assert.strictEqual(d.cards.slice(-3).every(c => c.source === 'flash'), true, '记忆卡放在最后');
  d = DAILY.build({ grade: 1, date: '2026-11-06', rng: seededRng(2), quizHistory: [] }); // 周五 → 英语
  assert(d.cards.filter(c => c.source === 'flash').every(c => c.deckId.startsWith('en-')));
  d = DAILY.build({ grade: 1, date: '2026-11-04', rng: seededRng(2), quizHistory: [] }); // 周三 → 数学
  assert(d.cards.filter(c => c.source === 'flash').every(c => c.deckId.startsWith('ma-')), '数学日出数学卡');
  // 全部掌握 → 不加
  const all = {};
  FC.DECKS.forEach(dk => { all[dk.id] = {}; dk.cards.forEach(c => { all[dk.id][c.front] = { knownCount: 4, lastAt: 1 }; }); }); // 已巩固两次：不再主动出现
  store.saveFlashcards(all);
  d = DAILY.build({ grade: 1, date: '2026-11-05', rng: seededRng(2), quizHistory: [] });
  assert.strictEqual(d.cards.filter(c => c.source === 'flash').length, 0);
});
t('拉取游标用记录的服务器时间 serverAt；升级后旧的（客户端时间）游标作废一次，从头拉', async () => {
  reset();
  const SYNC = require('../utils/sync');
  store.saveSyncState({ lastPullAt: 9e12, lastPushAt: 0 }); // 旧版本留下的客户端时间游标
  let asked = null;
  const res = { ok: true, records: [{ id: '2026-10-01#pe_rope', date: '2026-10-01', taskId: 'pe_rope', value: { type: 'done', n: 1 }, stars: 2, note: '', updatedAt: 100, serverAt: 7000 }], serverTime: 8000 };
  await SYNC.pull({ pullData: async q => { asked = q.since; return res; } });
  assert.strictEqual(asked, 0, '旧游标作废，从头拉（合并幂等）');
  assert.strictEqual(store.getSyncState().lastPullAt, 7000, '游标 = 记录的 serverAt，而不是客户端写的 updatedAt');
  await SYNC.pull({ pullData: async q => { asked = q.since; return { ok: true, records: [], serverTime: 9000 }; } });
  assert.strictEqual(asked, 7000, '之后按新游标增量拉');
});
t('每日练习日志：做完今日一练记下日期；连续天数不再受小卷历史 50 条上限限制；合并取并集', () => {
  reset();
  const DAILY = require('../utils/daily');
  const HM = require('../utils/history-merge');
  DAILY.record([{ source: 'quiz', subject: 'math', unit: 6, ok: true }], '2026-11-07');
  DAILY.record([{ source: 'quiz', subject: 'math', unit: 6, ok: true }], '2026-11-07');
  assert.deepStrictEqual(store.getDailyLog(), ['2026-11-07'], '同一天只记一次');
  // 40 天连续：小卷历史只留得下 50 条（每天 2 条 → 25 天），日志不受影响
  const log = Array.from({ length: 40 }, (_, i) => D.addDays('2026-11-07', -i));
  assert.strictEqual(DAILY.streak([], '2026-11-07', log), 40);
  assert.strictEqual(DAILY.streak([{ daily: true, date: '2026-11-07' }], '2026-11-07', ['2026-11-06']), 2, '日志与小卷历史取并集（兼容升级前的数据）');
  assert.deepStrictEqual(HM.mergeDates(['2026-11-07', '2026-11-05'], ['2026-11-06', '2026-11-05', 'bad', null]), ['2026-11-07', '2026-11-06', '2026-11-05']);
  const many = Array.from({ length: 450 }, (_, i) => D.addDays('2026-11-07', -i));
  const capped = HM.mergeDates(many, []);
  assert.deepStrictEqual([capped.length, capped[0]], [HM.DAILY_LOG_CAP, '2026-11-07'], '按上限截断，保留最新');
  assert.deepStrictEqual(HM.mergePractice(null, { daily: ['2026-11-07'] }).daily, ['2026-11-07']);
});
t('每日练习日志进备份、随同步上云；学期报告统计今日一练天数', async () => {
  reset();
  store.saveDailyLog(['2026-11-07', '2026-11-06']);
  const text = JSON.stringify(BACKUP.serialize());
  store.clearAll();
  BACKUP.restoreFromText(text);
  assert.deepStrictEqual(store.getDailyLog(), ['2026-11-07', '2026-11-06']);
  const SYNC = require('../utils/sync');
  let sent = null;
  await SYNC.push({ pushData: async p => { if (!sent) sent = p; return { ok: true, serverTime: 1e15 }; } });
  assert.deepStrictEqual(sent.practice.daily, ['2026-11-07', '2026-11-06']);
  await SYNC.pull({ pullData: async () => ({ ok: true, records: [], practice: { daily: ['2026-11-05'] }, serverTime: 1e15 }) });
  assert.deepStrictEqual(store.getDailyLog(), ['2026-11-07', '2026-11-06', '2026-11-05']);
  const TM_ = require('../utils/term');
  const s = TM_.termSummary({ records: [], grade: 1, dailyLog: store.getDailyLog() }, TM_.periodAt('2026-11-07'), '2026-11-07');
  assert.strictEqual(s.dailyDays, 3);
});
t('周报分享图排版（纯函数）：标题 / 关键数字 / 亮点 / 需关注逐行排开，长句按宽度换行，画布高度随内容', () => {
  const SI = require('../utils/share-image');
  const digest = { label: '10月19日–10月25日', checkinDays: 6, achievedDays: 5, stars: 38, vsPrev: 2,
    practiceLine: '🧮 口算 3 次 · 正确率 92%　📝 小卷 2 份',
    highlights: ['有 5 天完成了全部必做任务', '本周记住了 6 张记忆卡'], attention: ['「数学第6单元」小卷正确率 40%，可以按单元再练一组，这句话很长很长需要换行显示才放得下'] };
  const out = SI.layout(digest, '小豆');
  const texts = out.ops.filter(o => o.type === 'text').map(o => o.text);
  assert.strictEqual(texts[0], '小豆的周报');
  assert(texts.includes('10月19日–10月25日'));
  assert(texts.some(t => t.includes('打卡 6/7 天')) && texts.some(t => t.includes('达成 5 天')) && texts.some(t => t.includes('⭐ 38')));
  assert(texts.includes('✨ 有 5 天完成了全部必做任务'));
  const warnLines = texts.filter(t => t.startsWith('💡') || out.ops.find(o => o.text === t && o.indent));
  assert(warnLines.length >= 2, '长句换行：' + JSON.stringify(warnLines));
  texts.forEach(t => assert(SI.textWidth(t, 30) <= out.width - 2 * SI.PAD + 1, '每行不超出画布：' + t));
  assert.strictEqual(out.width, 750);
  const short = SI.layout({ ...digest, highlights: [], attention: [] }, '小豆');
  assert(short.height < out.height, '内容少画布更短');
  assert(texts[texts.length - 1].includes('天天小达人'), '落款');
});
t('学期成长证书排版：时段、打卡 / 达成 / 最长连续、勋章与星星、掌握单元、今日一练、记住的记忆卡、亮点', () => {
  const SI = require('../utils/share-image');
  const summary = { label: '2026 学年第一学期', checkinDays: 62, achievedDays: 50, bestStreak: 21, stars: 480, badges: [{ id: 'a' }, { id: 'b' }],
    masteredUnits: 7, dailyDays: 30, highlights: ['口算正确率从 70% 提高到 92%'] };
  const out = SI.certificate(summary, '小豆', { cardsMastered: 64 });
  const texts = out.ops.filter(o => o.type === 'text').map(o => o.text);
  assert.strictEqual(texts[0], '🏅 成长证书');
  assert(texts.includes('小豆'));
  assert(texts.includes('2026 学年第一学期'));
  ['坚持打卡 62 天', '达成 50 天', '最长连续 21 天', '获得 2 枚勋章', '⭐ 480', '小卷掌握 7 个单元', '今日一练 30 天', '记住 64 张记忆卡', '✨ 口算正确率从 70% 提高到 92%']
    .forEach(k => assert(texts.some(t => t.includes(k)), '缺少：' + k + ' in ' + JSON.stringify(texts)));
  const empty = SI.certificate({ label: 'x', checkinDays: 0, achievedDays: 0, bestStreak: 0, stars: 0, badges: [], masteredUnits: 0, dailyDays: 0, highlights: [] }, '小豆', { cardsMastered: 0 });
  const t2 = empty.ops.filter(o => o.type === 'text').map(o => o.text);
  assert(!t2.some(t => t.includes('小卷掌握') || t.includes('今日一练') || t.includes('记忆卡')), '为 0 的项不写');
  // paint：按指令画到任意 2d 上下文
  const calls = [];
  const ctx = new Proxy({}, { get: (t, k) => (...a) => calls.push([k].concat(a)), set: (t, k, v) => { calls.push(['set:' + k, v]); return true; } });
  SI.paint(ctx, out.ops);
  assert.strictEqual(calls.filter(c => c[0] === 'fillText').length, texts.length);
  assert.strictEqual(calls.filter(c => c[0] === 'fillRect').length >= 1, true);
});
t('大字模式：默认关；开关存在设置里，不影响其他设置', () => {
  reset();
  const UI = require('../utils/display');
  assert.strictEqual(UI.bigFont(), false);
  store.saveSettings({ cheerFrom: '妈妈' });
  UI.setBigFont(true);
  assert.strictEqual(UI.bigFont(), true);
  assert.strictEqual(store.getSettings().cheerFrom, '妈妈', '其他设置保留');
  UI.setBigFont(false);
  assert.strictEqual(UI.bigFont(), false);
});
t('已攻克的错题：口算 / 小卷错题连对 3 次移出错题本时记下来（最新在前，去重，≤200）；备份带上', () => {
  reset();
  const RV = require('../utils/review');
  const p = { kind: 'result', a: 9, op: '+', b: 6, c: null, answer: 15, id: '9+6=' };
  AR.markResult(p, false, 'add20carry', '2026-11-01');
  ['2026-11-02', '2026-11-05', '2026-11-12'].forEach(d => AR.markResult(p, true, 'add20carry', d));
  assert.strictEqual(store.getMathWrong().length, 0, '移出错题本');
  const q = QZ.poolFor('math').find(x => x.id === 'math-u6-a3-1');
  QZ.markResult(q, false, '2026-11-01');
  ['2026-11-02', '2026-11-05', '2026-11-12'].forEach(d => QZ.markResult(q, true, d));
  const list = RV.conquered();
  assert.deepStrictEqual(list.map(x => [x.source, x.text, x.date]), [['quiz', '12 + 5 ○ 18', '2026-11-12'], ['math', '9 + 6 = ?', '2026-11-12']]);
  assert.strictEqual(list[1].tag, '口算 · 20以内进位加（凑十）');
  assert.strictEqual(list[0].tag, '数学 · 第6单元');
  // 再错再攻克一次：不重复，只更新日期
  AR.markResult(p, false, 'add20carry', '2026-11-13');
  ['2026-11-14', '2026-11-17', '2026-11-24'].forEach(d => AR.markResult(p, true, 'add20carry', d));
  assert.strictEqual(RV.conquered().length, 2);
  assert.strictEqual(RV.conquered()[0].date, '2026-11-24');
  const text = JSON.stringify(BACKUP.serialize());
  store.clearAll();
  BACKUP.restoreFromText(text);
  assert.strictEqual(RV.conquered().length, 2, '备份恢复');
  for (let i = 0; i < 230; i++) RV.addConquered({ source: 'math', key: 'k' + i, text: 't' + i, tag: 'x' }, '2026-11-13');
  assert.strictEqual(RV.conquered().length, RV.CONQUERED_CAP);
});
t('学科常量只有一份：题库、报告、推送摘要用同一个单元标签与学科名', () => {
  const SUBJ = require('../utils/subjects');
  assert.deepStrictEqual(SUBJ.ORDER, ['math', 'chinese', 'english']);
  assert.strictEqual(SUBJ.nameOf('english'), '英语');
  assert.strictEqual(SUBJ.nameOf('art'), 'art', '未知学科原样返回');
  assert.strictEqual(QBANK.unitLabel, SUBJ.unitLabel, 'quiz-bank 直接复用');
  assert.strictEqual(QBANK.FINAL_UNIT, SUBJ.FINAL_UNIT);
  const rows = [{ subject: 'english', unit: 1 }, { subject: 'math', unit: 90 }, { subject: 'math', unit: 5 }, { subject: 'chinese', unit: 2 }];
  assert.deepStrictEqual(rows.sort(SUBJ.compareUnits).map(x => x.subject + x.unit), ['math5', 'math90', 'chinese2', 'english1']);
});
t('错题解析：比大小先算再比，读音分平翘舌 / 前后鼻 / 声调，标调给口诀，手写解析优先', () => {
  const q = id => QBANK.bank.find(x => x.id === id);
  assert.strictEqual(QZ.explainOf(q('math-u6-a3-1')), '12 + 5 = 17，17 < 18，所以填 <');
  assert.strictEqual(QZ.explainOf(q('math-u6-a3-6')), '8 + 4 = 12，6 + 6 = 12，12 = 12，所以填 =');
  assert.strictEqual(QZ.explainOf(q('math-u5-a3-1')), '12 < 15，所以填 <');
  assert.strictEqual(QZ.explainOf(q('chinese-u6-a2-2')), '“书”读 shū，sh 是翘舌音');
  assert.strictEqual(QZ.explainOf(q('chinese-u6-a2-1')), '“森”读 sēn，s 是平舌音');
  assert.strictEqual(QZ.explainOf(q('chinese-u7-a2-2')), '“影”读 yǐng，ing 是后鼻韵母');
  assert.strictEqual(QZ.explainOf(q('chinese-u7-a2-1')), '“弯”读 wān，注意是第一声');
  assert.strictEqual(QZ.explainOf(q('chinese-u4-a5-1')), '“帽子”读 mào zi，注意是第四声');
  assert.strictEqual(QZ.explainOf(q('chinese-u5-a2-1')), '“秋”读 qiū');
  assert.strictEqual(QZ.explainOf(q('chinese-u4-b4-1')), '标调口诀：有 a 不放过，没 a 找 o e，i u 并列标在后');
  assert(/4 \+ 2 - 1 = 5/.test(QZ.explainOf(q('math-final-b3-4'))), '手写解析');
  assert.strictEqual(QZ.explainOf(q('english-u2-a3-1')), '');
  // 覆盖：所有比大小、读音、标调题都有解析
  QBANK.bank.filter(x => /○/.test(x.prompt) || /读：$|正确拼音是：$|声调标对了/.test(x.prompt))
    .forEach(x => assert(QZ.explainOf(x), '缺解析: ' + x.id));
});
t('回归：一学期内每天做今日一练，早先点亮的单元星星不会因为小卷历史滚动而消失', () => {
  reset();
  const DAILY = require('../utils/daily');
  QZ.saveHistory({ subject: 'math', total: 10, correct: 10, label: '优秀', units: [{ unit: 5, total: 10, correct: 10 }] });
  // 一个学期约 140 天，今日一练每天写 2 条小卷历史
  for (let i = 1; i <= 140; i++) {
    DAILY.record([{ source: 'quiz', subject: 'chinese', unit: 4, ok: true }, { source: 'quiz', subject: 'english', unit: 2, ok: true }], D.addDays('2026-09-01', i));
  }
  const u5 = QZ.starMap(store.getQuizHistory())[0].units.find(u => u.unit === 5);
  assert.strictEqual(u5.stars, 3, '第 5 单元的 3 颗星还在');
  const HM = require('../utils/history-merge');
  const SAN = require('../utils/sanitize');
  const full = Array.from({ length: HM.QUIZ_CAP }, (_, i) => ({ subject: 'chinese', total: 3, correct: 3, label: '优秀', units: [{ unit: 4, total: 2, correct: 2 }, { unit: 5, total: 1, correct: 1 }], daily: true, date: '2026-11-10', at: 1762700000000 + i }));
  assert(Buffer.byteLength(JSON.stringify(full)) < SAN.LIMITS.practice / 2, '写满上限也远低于云端练习历史的字节上限');
});
t('单元星图：全册每个单元都列出，按答题量与正确率点亮 0-3 颗星', () => {
  const hist = [
    { subject: 'math', units: [{ unit: 2, total: 2, correct: 2 }, { unit: 5, total: 3, correct: 1 }] },
    { subject: 'math', units: [{ unit: 6, total: 5, correct: 4 }, { unit: 7, total: 10, correct: 9 }, { unit: 90, total: 10, correct: 8 }] },
  ];
  const map = QZ.starMap(hist);
  assert.deepStrictEqual(map.map(s => s.subject), ['math', 'chinese', 'english']);
  const math = map[0];
  assert.deepStrictEqual(math.units.map(u => [u.label, u.stars]), [
    ['第2单元', 0], ['第3单元', 0], ['第4单元', 0], ['第5单元', 1], ['第6单元', 2], ['第7单元', 3], ['期末', 2],
  ]);
  assert.strictEqual(math.lit, 4, '点亮（≥1 星）的单元数');
  assert.strictEqual(map[2].units.length, 6, '英语 Unit 1-6');
});
t('错题专练：只出指定单元的错题', () => {
  reset();
  const u5 = QZ.poolFor('math').filter(q => q.unit === 5).slice(0, 3);
  const u6 = QZ.poolFor('math').filter(q => q.unit === 6).slice(0, 2);
  u5.concat(u6).forEach(q => QZ.markResult(q, false, '2026-10-30'));
  const s = QZ.buildWrongQuiz('math', 5, seededRng(4));
  assert.deepStrictEqual(s.cards.map(c => c.id).sort(), u5.map(q => q.id).sort());
  assert.strictEqual(QZ.buildWrongQuiz('english', 2).total, 0);
});
t('题库与知识库对齐：每道题的单元都有试卷数据，index.json 收录全部数据文件', () => {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '../content/exams/data');
  const fileOf = (subject, unit) => subject + '-g1s1-' + (unit === QBANK.FINAL_UNIT ? 'final' : 'u' + unit) + '.json';
  QBANK.bank.forEach(q => assert(fs.existsSync(path.join(dir, fileOf(q.subject, q.unit))), '缺少试卷数据: ' + q.id));
  const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  const listed = index.papers.map(p => p.file.replace(/^data\//, '')).sort();
  const onDisk = fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'index.json').sort();
  assert.deepStrictEqual(listed, onDisk, 'index.json 与 data/ 目录不一致');
  onDisk.forEach(f => {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.strictEqual(d.id + '.json', f, 'id 与文件名一致: ' + f);
    const cov = index.coverage.subjects[d.subject];
    assert(d.unit === QBANK.FINAL_UNIT ? cov.final : cov.units.includes(d.unit), 'coverage 未登记: ' + f);
    assert(fs.existsSync(path.join(dir, d.pdf)), '原卷 PDF 不存在: ' + f);
  });
  const units = s => [...new Set(QBANK.bank.filter(q => q.subject === s).map(q => q.unit))].sort((a, b) => a - b);
  assert.deepStrictEqual(units('math'), [2, 3, 4, 5, 6, 7, 90]);
  assert.deepStrictEqual(units('chinese'), [1, 2, 3, 4, 5, 6, 7, 8, 90]);
  assert.deepStrictEqual(units('english'), [1, 2, 3, 4, 5, 6]);
});
t('期末冲刺：覆盖全册每个单元，错题多的单元多出题', () => {
  reset();
  const units = [...new Set(QZ.poolFor('math').map(q => q.unit))];
  let s = QZ.buildSprint('math', 20, seededRng(8));
  assert.strictEqual(s.total, 20);
  units.forEach(u => assert(s.cards.some(c => c.unit === u), '缺少单元 ' + u));
  assert.strictEqual(new Set(s.cards.map(c => c.id)).size, 20, '不重复');
  const even = s.cards.filter(c => c.unit === 5).length;
  // 第五单元错了 4 题 → 冲刺卷里第五单元的题应更多，且错题优先出现
  const wrongQs = QZ.poolFor('math').filter(q => q.unit === 5).slice(0, 4);
  wrongQs.forEach(q => QZ.markResult(q, false, '2026-12-01'));
  s = QZ.buildSprint('math', 20, seededRng(8));
  const weighted = s.cards.filter(c => c.unit === 5).length;
  assert(weighted > even, '第五单元题数应增加：' + even + ' → ' + weighted);
  wrongQs.forEach(q => assert(s.cards.some(c => c.id === q.id), '错题应出现: ' + q.id));
  units.forEach(u => assert(s.cards.some(c => c.unit === u), '加权后仍覆盖单元 ' + u));
});
t('期末冲刺分单元结果：按单元汇总，正确率 ≥80% 为掌握', () => {
  const rows = QZ.unitBreakdown([
    { unit: 90, ok: true }, { unit: 2, ok: true }, { unit: 2, ok: false },
    { unit: 5, ok: true }, { unit: 5, ok: true }, { unit: 5, ok: true }, { unit: 5, ok: true }, { unit: 5, ok: false },
  ]);
  assert.deepStrictEqual(rows.map(r => [r.label, r.correct, r.total, r.mastered]), [
    ['第2单元', 1, 2, false], ['第5单元', 4, 5, true], ['期末', 1, 1, true],
  ]);
});
t('多选题实例化与判分：乱序映射正确，集合精确匹配', () => {
  const q = QBANK.bank.find(x => x.type === 'multi');
  const card = QZ.instantiate(q, seededRng(55));
  assert.strictEqual(card.options.length, q.options.length);
  assert.deepStrictEqual(card.answerSet.map(i => card.options[i]).sort(), q.answers.slice().sort());
  assert.strictEqual(QZ.gradeMulti(card, card.answerSet), true, '全对');
  assert.strictEqual(QZ.gradeMulti(card, card.answerSet.slice().reverse()), true, '与顺序无关');
  assert.strictEqual(QZ.gradeMulti(card, card.answerSet.slice(1)), false, '漏选算错');
  const extra = card.options.findIndex((_, i) => !card.answerSet.includes(i));
  assert.strictEqual(QZ.gradeMulti(card, card.answerSet.concat([extra])), false, '多选算错');
});

console.log('— 备份与恢复 —');
const BACKUP = require('../utils/backup');

t('备份：序列化→恢复 完整往返（含墓碑与任务覆盖）', () => {
  reset();
  C.upsertRecord('2026-10-05', 'math_calc', 30, 3, '好');
  C.upsertRecord('2026-10-05', 'pe_rope', 300, 2, '');
  C.removeRecord('2026-10-05', 'pe_rope'); // 墓碑
  store.saveBadges([{ id: 'first_checkin', earnedAt: 1 }]);
  store.saveTaskOverrides({ targets: { pe_rope: 100 }, customs: [] });
  store.saveRedemptions([{ id: 'rd_1', name: '小零食', emoji: '🍬', cost: 5, at: 2 }]);
  const text = JSON.stringify(BACKUP.serialize());
  store.clearAll();
  assert.strictEqual(store.getRecords().length, 0);
  const r = BACKUP.restoreFromText(text);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.summary.records, 1, '墓碑不计入有效记录数');
  assert.strictEqual(store.getRecordsRaw().length, 2, 'raw 应含墓碑');
  assert.strictEqual(store.getRecordsRaw().find(x => x.id === '2026-10-05#pe_rope').deleted, true);
  assert.strictEqual(store.getBadges().length, 1);
  assert.strictEqual(store.getTaskOverrides().targets.pe_rope, 100);
  assert.strictEqual(store.getRedemptions().length, 1);
});

t('备份字段表：每个存储键都做了备份决定（进备份或写明不进的原因），没有遗漏或重复', () => {
  const keys = Object.values(store.KEYS);
  const backed = BACKUP.FIELDS.map(f => f[1]);
  const skipped = Object.keys(BACKUP.NOT_BACKED_UP);
  const missing = keys.filter(k => backed.indexOf(k) < 0 && skipped.indexOf(k) < 0);
  assert.deepStrictEqual(missing, [], '新加的存储键要在 utils/backup.js 里决定进不进备份');
  assert.deepStrictEqual(backed.filter(k => skipped.indexOf(k) > -1), [], '同一个键不能既备份又跳过');
  assert.strictEqual(new Set(BACKUP.FIELDS.map(f => f[0])).size, BACKUP.FIELDS.length);
  assert.deepStrictEqual(skipped.filter(k => keys.indexOf(k) < 0), [], '跳过清单里没有已删除的键');
});

t('备份往返：字段表里每一项导出后清空再导入都原样恢复', () => {
  reset();
  const sample = {
    profile: { role: 'child', grade: 2, nickname: '小豆', onboarded: true, updatedAt: 7 },
    records: [{ id: '2026-10-05#pe_rope', date: '2026-10-05', taskId: 'pe_rope', value: { type: 'count', n: 100 }, stars: 2, updatedAt: 5 }],
    taskOverrides: { targets: { pe_rope: 80 }, customs: [], updatedAt: 3 },
    goals: { '2026-10-05': { id: 'g1', label: '目标' } },
    flashcards: { deck1: { 'a': { knownCount: 1, lastAt: 2 } } },
    dailyLog: ['2026-10-05'],
    settings: { bigFont: true, wishId: 'r-toy' },
  };
  const valueOf = name => sample[name] || [{ id: name + '-1', at: 9, note: name }];
  BACKUP.FIELDS.forEach(([name, , , set]) => set(valueOf(name)));
  const before = {};
  BACKUP.FIELDS.forEach(([name, , get]) => { before[name] = JSON.parse(JSON.stringify(get())); });
  const text = JSON.stringify(BACKUP.serialize());
  store.clearAll();
  assert.strictEqual(BACKUP.restoreFromText(text).ok, true);
  BACKUP.FIELDS.forEach(([name, , get]) => assert.deepStrictEqual(get(), before[name], name + ' 没有原样恢复'));
});

t('备份校验更严：记录日期 / 星级 / 数值类型不对、文件过大都拒绝（不让坏数据进本机存储）', () => {
  const base = { app: 'tiantian-daka', version: 1, data: { records: [], badges: [], readings: [], rewards: [], redemptions: [], drillHistory: [], mathWrong: [], quizWrong: [], quizHistory: [] } };
  const withRec = r => JSON.stringify({ ...base, data: { ...base.data, records: [r] } });
  const good = { id: '2026-11-05#pe_rope', date: '2026-11-05', taskId: 'pe_rope', value: { type: 'count', n: 100 }, stars: 2, updatedAt: 5 };
  assert.strictEqual(BACKUP.validate(withRec(good)).ok, true);
  assert.strictEqual(BACKUP.validate(withRec({ ...good, date: '2026/11/05' })).ok, false, '日期格式');
  assert.strictEqual(BACKUP.validate(withRec({ ...good, stars: 'many' })).ok, false, '星级必须是数字');
  assert.strictEqual(BACKUP.validate(withRec({ ...good, value: { n: 'lots' } })).ok, false, '数值必须是数字');
  assert.strictEqual(BACKUP.validate(withRec({ ...good, id: 'other' })).ok, false, 'id 必须是 日期#任务');
  const big = JSON.stringify({ ...base, pad: 'x'.repeat(6 * 1024 * 1024) });
  const v = BACKUP.validate(big);
  assert.deepStrictEqual([v.ok, v.error], [false, '备份文件太大（超过 5MB）']);
  // 旧备份里的墓碑记录（deleted）同样要合法
  assert.strictEqual(BACKUP.validate(withRec({ ...good, deleted: true })).ok, true);
});
t('备份校验：拒绝非法输入并给出原因', () => {
  assert.strictEqual(BACKUP.validate('not json').ok, false);
  assert.strictEqual(BACKUP.validate('{"app":"other"}').ok, false);
  assert.strictEqual(BACKUP.validate('{"app":"tiantian-daka","version":1,"data":{}}').ok, false, '缺数组字段');
  assert.strictEqual(BACKUP.validate(JSON.stringify({
    app: 'tiantian-daka', version: 1,
    data: { records: [{ id: 'x' }], badges: [], readings: [], rewards: [], redemptions: [], drillHistory: [], mathWrong: [], quizWrong: [], quizHistory: [] },
  })).ok, false, '记录缺 date/taskId 应拒绝');
});
t('三个学科各有足够题量', () => {
  const subs = QZ.subjects();
  ['math', 'chinese', 'english'].forEach(s => {
    const row = subs.find(x => x.key === s);
    assert(row && row.count >= 10, s + ' 题量应 ≥10，实际 ' + (row && row.count));
  });
});
t('等第制：阈值正确，不打分数排名', () => {
  assert.strictEqual(QZ.verdict(10, 10).label, '优秀');
  assert.strictEqual(QZ.verdict(10, 9).label, '优秀');   // 90%
  assert.strictEqual(QZ.verdict(10, 8).label, '良好');   // 80%
  assert.strictEqual(QZ.verdict(10, 7).label, '合格');   // 70%
  assert.strictEqual(QZ.verdict(10, 5).label, '继续加油');
  assert.strictEqual(QZ.verdict(10, 9).accuracy, 90);
});
t('组卷：确定性、数量正确、judge/choice 实例化正确', () => {
  reset();
  const r1 = QZ.buildQuiz('english', 10, seededRng(77));
  const r2 = QZ.buildQuiz('english', 10, seededRng(77));
  assert.deepStrictEqual(r1.cards.map(c => c.id), r2.cards.map(c => c.id), '同种子组卷应一致');
  assert.strictEqual(r1.total, 10);
  r1.cards.forEach(c => {
    assert(c.options.length >= 2 && c.answerIndex >= 0 && c.answerIndex < c.options.length);
    assert.strictEqual(c.options[c.answerIndex], c.answerText);
  });
  // compare 类不打乱：< = > 顺序保持
  const cmp = QZ.buildQuiz('math', 10, seededRng(78)).cards.find(c => c.options.includes('<'));
  assert.deepStrictEqual(cmp.options, ['<', '=', '>']);
});
t('错题本：答错入本、混入重练（≤40%）、当天答对不销账', () => {
  reset();
  const rng = seededRng(91);
  const seeds = QZ.poolFor('chinese').slice(0, 3);
  seeds.forEach(q => QZ.markResult(q, false));
  assert.strictEqual(store.getQuizWrong().length, 3);
  const quiz = QZ.buildQuiz('chinese', 10, rng);
  const mixed = quiz.cards.filter(c => seeds.find(s => s.id === c.id));
  assert.strictEqual(mixed.length, 3, '3 道错题应全部混入');
  seeds.forEach(q => assert.strictEqual(QZ.markResult(q, true), 'early'));
  assert.strictEqual(store.getQuizWrong().length, 3, '未到复习日答对不销账');
  assert.strictEqual(QZ.markResult(seeds[0], true, D.addDays(D.todayStr(), 1)), 'promoted', '到期答对升级');
});
t('学科间错题互不混入', () => {
  reset();
  const q = QZ.poolFor('math')[0];
  QZ.markResult(q, false);
  const cn = QZ.buildQuiz('chinese', 10, seededRng(92));
  assert(!cn.cards.find(c => c.id === q.id), '语文卷不应混入数学错题');
  assert.strictEqual(store.getQuizWrong()[0].subject, 'math');
});
t('历史：最新在前且按上限（history-merge.QUIZ_CAP）截断', () => {
  reset();
  const CAP = require('../utils/history-merge').QUIZ_CAP;
  for (let i = 0; i < CAP + 5; i++) QZ.saveHistory({ subject: 'math', total: 10, correct: i, label: '良好' });
  const h = QZ.getHistory();
  assert.strictEqual(h.length, CAP);
  assert.strictEqual(h[0].correct, CAP + 4, '最新的在前');
  assert(h[0].at >= h[49].at, '时间戳应递减');
});

console.log('— 奖励小铺 —');
const SHOP = require('../utils/shop');

t('默认奖品架：首次读取自动播种 6 件并落盘', () => {
  reset();
  const r = SHOP.getRewards();
  assert.strictEqual(r.length, 6);
  assert(r.every(x => x.id && x.name && x.emoji && x.cost > 0));
  assert.strictEqual(store.getRewards().length, 6);
  assert(SHOP.getRewards().find(x => x.name === '一份小零食'), '应含零食类奖品');
});

t('奖品管理：上架与下架', () => {
  const added = SHOP.addReward({ name: '周末露营', emoji: '⛺', cost: 200 });
  assert(added && added.id, '应返回带 id 的新奖品');
  assert.strictEqual(SHOP.getRewards().find(x => x.id === added.id).cost, 200);
  SHOP.removeReward(added.id);
  assert(!SHOP.getRewards().find(x => x.id === added.id), '下架后不再出现');
});

t('心愿：设一个奖品为心愿，算进度；换到手或下架后心愿清掉', () => {
  reset();
  assert.strictEqual(SHOP.wishProgress(100), null, '没设心愿');
  SHOP.setWish('r-toy'); // 80 积分
  let w = SHOP.wishProgress(50);
  assert.deepStrictEqual([w.reward.id, w.have, w.pct, w.shortage, w.ready], ['r-toy', 50, 62, 30, false]);
  w = SHOP.wishProgress(200);
  assert.deepStrictEqual([w.have, w.pct, w.shortage, w.ready], [80, 100, 0, true], '超出部分不显示');
  assert.strictEqual(SHOP.wishProgress(-5).have, 0, '余额为负（撤销星星后）按 0 算');
  SHOP.redeem(SHOP.getRewards().find(r => r.id === 'r-snack'), 200);
  assert(SHOP.getWish(), '换别的奖品不影响心愿');
  SHOP.redeem(SHOP.getWish(), 200);
  assert.strictEqual(SHOP.getWish(), null, '心愿换到手后清掉');
  SHOP.setWish('r-book');
  SHOP.removeReward('r-book');
  assert.strictEqual(SHOP.getWish(), null, '下架后心愿失效');
  assert.strictEqual(store.getSettings().bigFont, undefined, '只改 wishId，不动其他设置');
});

t('积分余额 = 累计星数 − 已兑换', () => {
  reset();
  seedDay('2026-10-05', 3, mustIds('2026-10-05')(3), 2); // 4×2 星 + 日目标 1 = 9
  const earned = C.totalStars(store.getRecords(), 3, store.getBadges());
  assert.strictEqual(earned, 9);
  const bal = SHOP.balance(earned);
  assert.deepStrictEqual([bal.earned, bal.spent, bal.balance], [9, 0, 9]);
});

t('兑换：成功入账、余额不足拒绝且不入账', () => {
  reset();
  seedDay('2026-10-05', 3, mustIds('2026-10-05')(3), 2); // earned 9
  const earned = C.totalStars(store.getRecords(), 3, store.getBadges());
  const snack = { id: 'r-x', name: '小零食', emoji: '🍬', cost: 5 };
  assert.strictEqual(SHOP.redeem(snack, earned).ok, true);
  const bal = SHOP.balance(earned);
  assert.deepStrictEqual([bal.spent, bal.balance], [5, 4]);
  const pricey = { id: 'r-y', name: '大玩具', emoji: '🎁', cost: 50 };
  const r2 = SHOP.redeem(pricey, earned);
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.shortage, 46);
  assert.strictEqual(store.getRedemptions().length, 1, '被拒的兑换不入账');
  assert.strictEqual(SHOP.getRedemptions()[0].name, '小零食', '账本最新在前');
});

t('撤销兑换：删除记录即恢复积分', () => {
  reset();
  seedDay('2026-10-05', 3, mustIds('2026-10-05')(3), 2);
  const earned = C.totalStars(store.getRecords(), 3, store.getBadges());
  // 余额 9 < 30：兑换被拒，账本为空
  assert.strictEqual(SHOP.redeem({ id: 'r-a', name: '冰淇淋', emoji: '🍦', cost: 30 }, earned).ok, false);
  assert.strictEqual(store.getRedemptions().length, 0);
  // 先兑换再撤销 → 积分恢复
  SHOP.redeem({ id: 'r-b', name: '小零食', emoji: '🍬', cost: 5 }, earned);
  assert.strictEqual(SHOP.balance(earned).balance, 4);
  SHOP.removeRedemption(SHOP.getRedemptions()[0].id);
  assert.strictEqual(store.getRedemptions().length, 0);
  assert.strictEqual(SHOP.balance(earned).balance, 9);
});

t('下架全部奖品后默认架不复活', () => {
  reset();
  const all = SHOP.getRewards();
  assert(all.length >= 6, '默认架已播种');
  all.forEach(r => SHOP.removeReward(r.id));
  assert.strictEqual(SHOP.getRewards().length, 0, '全部下架后应为空');
  assert.strictEqual(SHOP.getRewards().length, 0, '再次读取仍为空（不重复播种）');
});

t('奖励小铺写入盖整体时间戳', () => {
  reset();
  assert.strictEqual(store.getShopStamp(), 0, '从未写入时 stamp 为 0');
  SHOP.getRewards(); // 播种
  const stamp1 = store.getShopStamp();
  assert(stamp1 > 0, '播种应盖章');
  SHOP.addReward({ name: '露营', emoji: '⛺', cost: 200 });
  assert(store.getShopStamp() >= stamp1, '每次写入都刷新 stamp');
  const stamp2 = store.getShopStamp();
  SHOP.redeem({ id: 'r-x', name: '小零食', emoji: '🍬', cost: 1 }, 100);
  assert(store.getShopStamp() >= stamp2, '兑换写入也刷新 stamp');
});

t('小铺同步往返：盖章才上传，远端较新才覆盖', async () => {
  reset();
  // 从未打开过小铺（无 stamp）→ 不上传
  const api = mockCloud();
  await S.push(api);
  assert.strictEqual(api.server.shop, null, '未初始化的小铺不应上传');

  // 家长上架奖品（盖章）→ 上传
  SHOP.getRewards(); // 播种
  SHOP.addReward({ name: '周末露营', emoji: '⛺', cost: 200 });
  await S.push(api);
  assert(api.server.shop, '盖章后应上传');
  assert.strictEqual(api.server.shop.rewards.length, 7, '奖品架应完整上传');
  assert.strictEqual(api.server.shop.rewards.find(x => x.name === '周末露营').cost, 200);

  // 孩子端兑换 → 账本上传
  SHOP.redeem({ id: 'r-snack', name: '一份小零食', emoji: '🍬', cost: 10 }, 100);
  await S.push(api);
  assert.strictEqual(api.server.shop.redemptions.length, 1, '兑换账本应上传');

  // pull：新设备获得奖品架 + 账本（余额一致的关键）
  reset();
  await S.pull(api);
  assert.strictEqual(store.getRewards().length, 7, '远端奖品架应写入本地');
  assert.strictEqual(store.getRedemptions().length, 1, '远端账本应写入本地');
  assert.strictEqual(store.getShopStamp(), api.server.shop.updatedAt, 'stamp 应保留远端值');

  // 本地更新（stamp 更新）→ 不被远端旧数据覆盖
  const remoteTs = api.server.shop.updatedAt;
  SHOP.removeReward(store.getRewards()[0].id);
  assert(store.getShopStamp() > remoteTs, '本地写入应晚于远端');
  await S.pull(api);
  assert.strictEqual(store.getRewards().length, 6, '本地较新不应被覆盖');
});

console.log('— 古诗库与单元筛选 —');
const POEMS = require('../utils/poems');

t('古诗库：统编版一上 6 首 + 一下 6 首，内容完整，按学期分组', () => {
  assert.strictEqual(POEMS.poems.length, 12);
  assert.deepStrictEqual(['一上', '一下'].map(t => POEMS.poems.filter(p => p.term === t).length), [6, 6]);
  assert.deepStrictEqual(POEMS.poems.filter(p => p.term === '一下').map(p => p.title), ['春晓', '赠汪伦', '静夜思', '寻隐者不遇', '池上', '小池']);
  assert.deepStrictEqual(POEMS.poems.find(p => p.title === '静夜思').lines, ['床前明月光，', '疑是地上霜。', '举头望明月，', '低头思故乡。']);
  const ids = POEMS.poems.map(p => p.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  POEMS.poems.forEach(p => {
    assert(p.id && p.title && p.author && p.tip, p.id + ' 元数据齐全');
    assert(p.lines.length >= 4 && p.lines.every(l => typeof l === 'string' && l.length > 0), p.title + ' 诗句非空');
    assert(p.text === undefined, 'text 由页面拼接，库中不存');
  });
  ['咏鹅', '悯农（其二）', '古朗月行（节选）'].forEach(t2 =>
    assert(POEMS.poems.find(p => p.title === t2), '应包含 ' + t2));
});

t('古诗推荐：按历史打卡算会背的（拆开同日多首），推荐当前学期第一首没会背的', () => {
  const recs = [
    { taskId: 'chinese_poem', note: '会背《咏鹅》、会背《江南》' },
    { taskId: 'chinese_poem', note: '会背《春晓》' },
    { taskId: 'chinese_read', note: '会背《画》' }, // 别的任务不算
  ];
  assert.deepStrictEqual(Object.keys(POEMS.masteredTitles(recs)).sort(), ['春晓', '咏鹅', '江南'].sort());
  assert.strictEqual(POEMS.recommend(recs, '2026-11-19').title, '画');
  assert.strictEqual(POEMS.recommend(recs, '2027-03-01').title, '赠汪伦');
  const all = [{ taskId: 'chinese_poem', note: POEMS.poems.map(p => '会背《' + p.title + '》').join('、') }];
  assert.strictEqual(POEMS.recommend(all, '2026-11-19'), null, '没有日期的记录不算温故');
});

t('日历当天练习：汇总今日一练 / 口算 / 小卷 / 错题复习，只算这一天', () => {
  const DP = require('../utils/day-practice');
  const at = d => new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), 19, 30).getTime(); // 本地时间晚上
  const data = {
    drillSessions: [
      { date: '2026-11-20', level: 'add10', total: 20, correct: 18 },
      { date: '2026-11-20', level: 'add20', total: 10, correct: 9 },
      { date: '2026-11-19', level: 'add10', total: 20, correct: 20 },
      { date: '2026-11-20', level: 'add10', total: 0, correct: 0 }, // 没答题的会话不算
    ],
    quizHistory: [
      { subject: 'math', total: 10, correct: 8, label: '良好', at: at('2026-11-20') + 60000 },
      { subject: 'chinese', total: 10, correct: 10, label: '优秀', at: at('2026-11-20') },
      { subject: 'math', total: 20, correct: 15, label: '合格', sprint: true, at: at('2026-11-21') },
      { subject: 'math', total: 5, correct: 4, daily: true, date: '2026-11-20', at: at('2026-11-20') },
    ],
    reviewLog: [{ date: '2026-11-20', total: 5, correct: 3 }],
    dailyLog: ['2026-11-20'],
  };
  assert.deepStrictEqual(DP.dayPractice(data, '2026-11-20').map(x => x.name + '｜' + x.detail), [
    '今日一练｜小卷部分答对 4/5',
    '口算｜2 次 · 答对 27/30',
    '语文小卷｜优秀 · 答对 10/10',
    '数学小卷｜良好 · 答对 8/10',
    '错题复习｜答对 3/5',
  ]);
  assert.deepStrictEqual(DP.dayPractice(data, '2026-11-21').map(x => x.name), ['期末冲刺卷']);
  assert.deepStrictEqual(DP.dayPractice(data, '2026-11-22'), []);
  assert.deepStrictEqual(DP.dayPractice({}, '2026-11-20'), [], '旧数据缺字段不报错');
  assert.deepStrictEqual(DP.dayPractice({ dailyLog: ['2026-11-20'] }, '2026-11-20').map(x => x.detail), ['做完了'], '小卷历史被挤掉时今日一练仍显示');
});

t('明天预告：轮换任务、周末、放假与开学都说清楚，必做在前，最多列 3 个', () => {
  const TMR = require('../utils/tomorrow');
  const line = (g, d) => TMR.line(TMR.preview(g, d));
  assert.strictEqual(line(1, '2026-12-15'), '明天周三 · 多了 📜古诗古文背诵');
  assert.strictEqual(line(1, '2026-12-16'), '明天周四 · 多了 ✍️写字练字');
  const sat = TMR.preview(1, '2026-12-18');
  assert(sat.title.indexOf('周末') > -1, sat.title);
  const mon = TMR.preview(3, '2026-12-20');
  assert.strictEqual(mon.title, '明天周一上学，记得整理书包 🎒');
  assert.strictEqual(mon.extras[0].must, true, '必做（跳绳）排在前面');
  assert(line(1, '2027-01-22').indexOf('开始放寒假') > -1 && line(1, '2027-01-22').indexOf(' 等 ') > -1, '超过 3 项只列 3 个');
  assert.strictEqual(TMR.preview(1, '2027-02-21').title, '明天周一开学啦 🎒');
  assert.strictEqual(TMR.preview(1, '2026-12-22').extras.length, 1, '周二 → 周三只多古诗');
});

t('期末复习计划：薄弱单元优先、各科轮流、当天不变；按计划做放假前一周过完全册，之后只补薄弱单元', () => {
  const EXAM = require('../utils/exam-plan');
  const CAL = require('../utils/calendar-config');
  const at = d => new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), 18).getTime();
  const run = (hist, d) => EXAM.plan(hist, d, CAL.examCountdown(d, 21), 21);
  // 窗口之前练过且薄弱的排最前；窗口前的练习不算「复习过」
  const old = [{ subject: 'english', at: at('2026-11-10'), units: [{ unit: 4, total: 10, correct: 5 }] }];
  const first = run(old, '2027-01-02');
  assert.deepStrictEqual([first.today[0].name, first.today[0].status, first.reviewed, first.total], ['英语第4单元', 'practice', 0, 22]);
  let hist = [];
  let finished = '';
  for (let d = '2027-01-02'; d < '2027-01-23'; d = D.addDays(d, 1)) {
    const p = run(hist, d);
    assert(p.today.length <= EXAM.MAX_PER_DAY);
    p.today.forEach(u => hist.unshift({ subject: u.subject, at: at(d), units: [{ unit: u.unit, total: 10, correct: 9 }] }));
    const after = run(hist, d);
    assert.deepStrictEqual(after.today.map(u => u.name), p.today.map(u => u.name), d + ' 当天清单不因做题改变');
    assert(after.today.every(u => u.done));
    if (!finished && after.reviewed === after.total) finished = d;
  }
  assert(finished && finished <= '2027-01-16', '放假前一周过完：' + finished);
  assert.deepStrictEqual(run(hist, '2027-01-20').today, [], '都掌握了不再安排');
  hist = hist.map(h => (h.subject === 'math' && h.units[0].unit === 5 ? { ...h, units: [{ unit: 5, total: 10, correct: 4 }] } : h));
  assert.deepStrictEqual(run(hist, '2027-01-20').today.map(u => [u.name, u.done]), [['数学第5单元', false]], '过完一遍后只补薄弱的');
  // 中途才开始：每天最多 3 个
  assert.strictEqual(run([], '2027-01-18').today.length, 3);
  assert.strictEqual(EXAM.sprintSubject([]), 'math');
  assert.strictEqual(EXAM.sprintSubject([{ subject: 'math', sprint: true, at: 5 }, { subject: 'chinese', sprint: true, at: 3 }]), 'english');
  assert.strictEqual(EXAM.sprintSubject(['math', 'chinese', 'english'].map((s, i) => ({ subject: s, sprint: true, at: 9 - i }))), 'english');
});

t('古诗温故：全会背后推荐最久没背的（隔 7 天以上），同一首取最近一次', () => {
  const titles = POEMS.poems.map(p => p.title);
  const recs = [
    { taskId: 'chinese_poem', date: '2026-11-01', note: titles.map(x => '会背《' + x + '》').join('、') },
    { taskId: 'chinese_poem', date: '2026-11-15', note: titles.slice(1).map(x => '会背《' + x + '》').join('、') },
    { taskId: 'chinese_poem', date: '2026-10-01', note: '会背《' + titles[1] + '》' }, // 更早的不覆盖
  ];
  assert.strictEqual(POEMS.lastRecited(recs)[titles[0]], '2026-11-01');
  assert.strictEqual(POEMS.lastRecited(recs)[titles[1]], '2026-11-15');
  assert.strictEqual(POEMS.recommend(recs, '2026-11-07'), null, '不到 7 天不温故');
  const r = POEMS.recommend(recs, '2026-11-08');
  assert.strictEqual(r.title, titles[0]);
  assert.strictEqual(r.review, true);
  assert(!POEMS.poems[0].review, '不改动诗库对象');
  assert.strictEqual(POEMS.daysBetween('2026-10-25', '2026-11-01'), 7, '跨夏令时 / 月份按自然日算');
});
t('每周一卷按单元筛选：只出该单元的题（不超单元容量）', () => {
  const quiz3 = QZ.buildQuiz('math', 5, seededRng(101), 3);   // 数学第三单元共 5 题
  assert.strictEqual(quiz3.total, 5);
  quiz3.cards.forEach(c => assert.strictEqual(c.unit, 3));
  const quiz1 = QZ.buildQuiz('chinese', 4, seededRng(102), 1); // 语文第一单元共 4 题
  assert.strictEqual(quiz1.total, 4);
  quiz1.cards.forEach(c => assert.strictEqual(c.unit, 1));
});

t('单元筛选下错题本同样按单元过滤', () => {
  reset();
  const u2 = QZ.poolFor('math').find(q => q.unit === 2);
  QZ.markResult(u2, false);
  const quiz4 = QZ.buildQuiz('math', 10, seededRng(103), 4);
  assert(!quiz4.cards.find(c => c.id === u2.id), '第 4 单元的卷子不应混入第 2 单元错题');
  const quizAll = QZ.buildQuiz('math', 10, seededRng(104));
  assert(quizAll.cards.find(c => c.id === u2.id), '不筛单元时应混入错题');
});

console.log('— 练习勋章（TDD）—');

t('勋章：首次兑换 → 兑换初体验 🛍️', () => {
  reset();
  B.evaluate([], { grade: 3 }, '2026-10-05');
  assert(!store.getBadges().find(b => b.id === 'first_redeem'), '无兑换不应触发');
  store.saveRedemptions([{ id: 'rd1', name: '小零食', emoji: '🍬', cost: 5, at: 1 }]);
  B.evaluate(store.getRecords(), { grade: 3 }, '2026-10-05');
  assert(store.getBadges().find(b => b.id === 'first_redeem'), '有兑换应触发');
});

t('勋章：小卷练 3 次 → 小卷爱好者 📝', () => {
  reset();
  store.saveQuizHistory([
    { subject: 'math', total: 10, correct: 8, label: '良好', at: 1 },
    { subject: 'math', total: 10, correct: 9, label: '良好', at: 2 },
  ]);
  B.evaluate([], { grade: 3 }, '2026-10-05');
  assert(!store.getBadges().find(b => b.id === 'quiz_fan'), '2 次不应触发');
  store.saveQuizHistory(store.getQuizHistory().concat([
    { subject: 'math', total: 10, correct: 7, label: '合格', at: 3 },
  ]));
  B.evaluate([], { grade: 3 }, '2026-10-05');
  assert(store.getBadges().find(b => b.id === 'quiz_fan'), '3 次应触发');
});

t('勋章：10 题满分小卷 → 满分小卷 💯', () => {
  reset();
  store.saveQuizHistory([{ subject: 'math', total: 10, correct: 9, label: '良好', at: 1 }]);
  B.evaluate([], { grade: 3 }, '2026-10-05');
  assert(!store.getBadges().find(b => b.id === 'quiz_perfect'), '非满分不应触发');
  store.saveQuizHistory(store.getQuizHistory().concat([
    { subject: 'math', total: 10, correct: 10, label: '优秀', at: 2 },
  ]));
  B.evaluate([], { grade: 3 }, '2026-10-05');
  assert(store.getBadges().find(b => b.id === 'quiz_perfect'), '满分应触发');
});

t('勋章：累计背诗 6 首 → 背诗小能手 📜（同日多首要累计）', () => {
  reset();
  // 第一天背 2 首（value 逐次累计），第二天背 4 首 —— 复现古诗页的真实写入方式
  C.upsertRecord('2026-10-04', 'chinese_poem', 1, 3, '会背《咏鹅》');
  C.upsertRecord('2026-10-04', 'chinese_poem', 2, 3, '会背《咏鹅》、会背《画》');
  C.upsertRecord('2026-10-05', 'chinese_poem', 1, 3, '会背《悯农（其二）》');
  C.upsertRecord('2026-10-05', 'chinese_poem', 2, 3, '');
  C.upsertRecord('2026-10-05', 'chinese_poem', 3, 3, '');
  C.upsertRecord('2026-10-05', 'chinese_poem', 4, 3, '');
  assert.strictEqual(C.aggregateSum(store.getRecords(), ['chinese_poem']), 6);
  B.evaluate(store.getRecords(), { grade: 3 }, '2026-10-05');
  assert(store.getBadges().find(b => b.id === 'poem_6'), '累计 6 首应触发');
});

t('勋章：口算满分 3 次（每次 ≥10 题）→ 口算满分王 🎯', () => {
  reset();
  const perfect = (date, total) => AR.saveSession({ date, level: 'addsub10', total, correct: total });
  perfect('2026-10-01', 20); perfect('2026-10-02', 20);
  B.evaluate([], { grade: 3 }, '2026-10-05');
  assert(!store.getBadges().find(b => b.id === 'drill_perfect_3'), '2 次不应触发');
  perfect('2026-10-03', 5); // 不足 10 题，不应计数
  perfect('2026-10-04', 20);
  B.evaluate([], { grade: 3 }, '2026-10-05');
  assert(store.getBadges().find(b => b.id === 'drill_perfect_3'), '3 次（≥10 题）应触发');
});

console.log('— 云能力封装 —');
// cloud.js 用模块级 available 缓存状态，且 CLOUD_ENV 为空；测试需整体重载模块
const CLOUD_PATH = require.resolve('../utils/cloud');
function reloadCloud(handlers) {
  delete require.cache[CLOUD_PATH];
  global.wx = { cloud: { init: () => (handlers.initThrows ? (() => { throw new Error('init failed'); })() : {}), callFunction: handlers.call } };
  return require('../utils/cloud');
}
function unloadCloud() { delete require.cache[CLOUD_PATH]; delete global.wx; }

t('未配置环境 ID：全部调用静默降级为 {ok:false,degraded:true}', async () => {
  reset();
  const cloud = reloadCloud({ call: () => { throw new Error('不应发起真实调用'); } });
  unloadCloud();
  assert.strictEqual(cloud.isAvailable(), false, '无 wx.cloud 或 CLOUD_ENV 空时应不可用');
  const res = await cloud.call('sync', { action: 'push' });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.degraded, true, '降级调用方无需判空');
  assert.strictEqual(await cloud.syncAll(true), false);
});

t('同步节流：1 分钟内再次触发不立即同步，但会在节流期结束时补发一次（只排一次）', async () => {
  reset();
  const calls = [];
  const cloud = reloadCloud({ call: ({ name, data }) => { calls.push(data.action); return Promise.resolve({ result: { ok: true, records: [], serverTime: Date.now() } }); } });
  const scheduled = [];
  cloud._setScheduler((fn, ms) => { scheduled.push({ fn, ms }); });
  cloud.init('test-env');
  await cloud.syncAll(true);
  const first = calls.length;
  assert(first >= 2, '首次同步：拉 + 推');
  assert.strictEqual(await cloud.syncAll(), false, '节流期内不立即同步');
  assert.strictEqual(await cloud.syncAll(), false);
  assert.strictEqual(scheduled.length, 1, '只排一次补发');
  assert(scheduled[0].ms > 0 && scheduled[0].ms <= 60 * 1000);
  cloud._setNow(() => Date.now() + 61 * 1000);
  await scheduled[0].fn();
  assert(calls.length > first, '补发执行了同步');
  unloadCloud();
});
t('init 抛异常时降级而非崩溃', () => {
  const cloud = reloadCloud({ call: () => {}, initThrows: true });
  unloadCloud();
  assert.strictEqual(cloud.init(), false);
  assert.strictEqual(cloud.isAvailable(), false);
});

t('familyRefresh：成功时写入 store 的孩子缓存（回归：store 曾未 require 导致 ReferenceError）', async () => {
  reset();
  const calls = [];
  const cloud = reloadCloud({
    call: (p) => {
      calls.push({ name: p.name, data: p.data });
      return Promise.resolve({ result: { ok: true, profile: { nickname: '小豆', grade: 4 }, records: [], badges: [{ id: 'first_checkin', earnedAt: 1 }] } });
    },
  });
  assert.strictEqual(cloud.init("prod-test"), true);
  const res = await cloud.familyRefresh();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(calls[0].name, 'family');
  assert.strictEqual(calls[0].data.action, 'summary');
  assert.strictEqual(store.getChildProfile().nickname, '小豆', '孩子资料应写入缓存');
  assert.deepStrictEqual(store.getChildBadges(), [{ id: 'first_checkin', earnedAt: 1 }]);
  unloadCloud();
});

t('familyRefresh：res.ok 非真时不写缓存且不抛错', async () => {
  reset();
  const cloud = reloadCloud({ call: () => Promise.resolve({ result: { ok: false, error: '尚未绑定' } }) });
  cloud.init("prod-test");
  const res = await cloud.familyRefresh();
  assert.strictEqual(res.error, '尚未绑定');
  assert.strictEqual(store.getChildProfile(), null, '失败不应写缓存');
  unloadCloud();
});

t('familyJoin：邀请码去空格并转大写', async () => {
  reset();
  let seen = null;
  const cloud = reloadCloud({ call: (p) => { seen = p.data; return Promise.resolve({ result: { ok: true } }); } });
  cloud.init("prod-test");
  await cloud.familyJoin('  ab3fgh ');
  assert.strictEqual(seen.code, 'AB3FGH');
  unloadCloud();
});

t('call：云函数返回空 result 时兜底为失败而非 undefined', async () => {
  reset();
  const cloud = reloadCloud({ call: () => Promise.resolve({}) });
  cloud.init("prod-test");
  const res = await cloud.call('sync', {});
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error, 'empty result');
  unloadCloud();
});

t('call：底层 reject 被转为 {ok:false,error}，不外泄异常', async () => {
  reset();
  const cloud = reloadCloud({ call: () => Promise.reject({ errMsg: 'request:fail timeout' }) });
  cloud.init("prod-test");
  const res = await cloud.call('sync', {});
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error, 'request:fail timeout');
  unloadCloud();
});

console.log('— 家长报告 —');
const REPORT = require('../utils/report');

t('任务完成率：常做的 100%，从不做的 0% 且排最前', () => {
  reset();
  const today = '2026-10-05'; // 周一；近 7 天 = 09-29(二) ~ 10-05(一)，含一个周末
  const days = 7;
  const schoolDays = [];
  for (let i = 0; i < days; i++) {
    const date = D.addDays(today, -i);
    if (!D.isWeekend(date)) schoolDays.push(date);
  }
  assert.strictEqual(schoolDays.length, 5, '区间应含 5 个上学日');
  // math_calc 每天都做；habit_bag（仅上学日出现）从不做
  for (let i = 0; i < days; i++) {
    const date = D.addDays(today, -i);
    const ts = T.generateDailyTasks(3, date);
    const calc = ts.find(x => x.id === 'math_calc');
    C.upsertRecord(date, 'math_calc', calc.target, 2, '');
  }
  const rates = REPORT.taskRates(store.getRecords(), 3, days, today);
  const calc = rates.find(a => a.id === 'math_calc');
  const bag = rates.find(a => a.id === 'habit_bag');
  assert.strictEqual(calc.appeared, 7); assert.strictEqual(calc.done, 7); assert.strictEqual(calc.rate, 100);
  assert.strictEqual(bag.appeared, 5); assert.strictEqual(bag.done, 0); assert.strictEqual(bag.rate, 0);
  assert.strictEqual(rates[0].rate, 0, '完成率最低的排最前');
  assert.strictEqual(rates[rates.length - 1].rate, 100);
  assert.strictEqual(rates.filter(a => a.rate === 0).length, rates.length - 1, '只做了口算，其余任务全部 0%');
});

t('报告总览：打卡天数/达成天数/星星按区间统计', () => {
  reset();
  const today = '2026-10-05';
  // 近 7 天只打卡 2 天，其中 1 天达成
  seedDay('2026-10-04', 3, mustIds('2026-10-04')(3), 2); // 周日，达成
  C.upsertRecord('2026-10-05', 'habit_sleep', 1, 1, '');  // 只打一项
  const ov = REPORT.overview(store.getRecords(), 3, 7, today);
  assert.strictEqual(ov.checkinDays, 2);
  assert.strictEqual(ov.achievedDays, 1);
  assert(ov.stars > 0);
});

t('口算趋势：区间过滤与正确率汇总', () => {
  reset();
  AR.saveSession({ date: '2026-09-20', level: 'addsub10', total: 20, correct: 10 }); // 区间外
  AR.saveSession({ date: '2026-10-03', level: 'addsub10', total: 20, correct: 16 });
  AR.saveSession({ date: '2026-10-05', level: 'missing10', total: 10, correct: 9 });
  const s = REPORT.drillSummary(AR.getSessions(), 7, '2026-10-05');
  assert.strictEqual(s.count, 2);
  assert.strictEqual(s.total, 30);
  assert.strictEqual(s.correct, 25);
  assert.strictEqual(s.accuracy, 83);
});

t('口算会话历史：最新在前且最多 100 条', () => {
  reset();
  for (let i = 0; i < 105; i++) AR.saveSession({ date: '2026-10-05', level: 'addsub10', total: 10, correct: i });
  const list = AR.getSessions();
  assert.strictEqual(list.length, 100);
  assert.strictEqual(list[0].correct, 104, '最新的在前');
});

console.log('— 练习记录上云（口算会话 + 小卷历史）—');
t('mergeHistory：按 at 并集去重、最新在前、按上限截断、丢弃无 at 条目', () => {
  const a = [{ at: 30, n: 'a3' }, { at: 10, n: 'a1' }];
  const b = [{ at: 20, n: 'b2' }, { at: 10, n: 'b1-dup' }, { n: 'no-at' }, null];
  const m = HM.mergeHistory(a, b, 100);
  assert.deepStrictEqual(m.map(x => x.at), [30, 20, 10]);
  assert.strictEqual(m.find(x => x.at === 10).n, 'a1', '同 at 保留第一方（本地）条目');
  assert.deepStrictEqual(HM.mergeHistory(a, b, 2).map(x => x.at), [30, 20], '超上限丢最旧');
  assert.deepStrictEqual(HM.mergeHistory(null, undefined, 5), [], '空输入安全');
});
t('mergePractice：口算 / 小卷分别按各自上限截断', () => {
  const drill = Array.from({ length: 120 }, (_, i) => ({ at: i + 1 }));
  const quiz = Array.from({ length: HM.QUIZ_CAP + 10 }, (_, i) => ({ at: i + 1 }));
  const m = HM.mergePractice({ drill, quiz: [] }, { drill: [], quiz });
  assert.strictEqual(m.drill.length, HM.DRILL_CAP);
  assert.strictEqual(m.quiz.length, HM.QUIZ_CAP);
  assert.strictEqual(m.drill[0].at, 120, '保留最新');
  assert.deepStrictEqual(HM.mergePractice(null, null), { drill: [], quiz: [], review: [], goals: {}, cards: {}, daily: [] });
});
t('练习记录同步往返：推送全量，拉取按并集合并（两台设备各自的练习都保留）', async () => {
  reset();
  const api = mockCloud();
  // 无练习记录 → 不上传
  await S.push(api);
  assert.strictEqual(api.server.practice, undefined, '空历史不应上传');

  // 设备 A：一次口算 + 一次小卷
  store.saveDrillHistory([{ date: '2026-10-05', level: 'addsub10', total: 10, correct: 9, at: T0 + 1 }]);
  store.saveQuizHistory([{ subject: 'math', total: 10, correct: 10, label: '优秀', at: T0 + 2 }]);
  await S.push(api);
  assert.strictEqual(api.server.practice.drill.length, 1);
  assert.strictEqual(api.server.practice.quiz.length, 1);

  // 设备 B：本机已有另一次口算；拉取后两条都在
  reset();
  store.saveDrillHistory([{ date: '2026-10-06', level: 'addsub20', total: 10, correct: 7, at: T0 + 5 }]);
  await S.pull(api);
  assert.deepStrictEqual(store.getDrillHistory().map(x => x.at), [T0 + 5, T0 + 1], '并集合并，最新在前');
  assert.strictEqual(store.getQuizHistory().length, 1, '远端小卷历史写入本地');

  // B 回推后云端也收敛为并集
  await S.push(api);
  assert.strictEqual(api.server.practice.drill.length, 2, '云端收敛为两台设备的并集');
});
t('家长端：familyRefresh 缓存孩子练习记录，scope 读取它', async () => {
  reset();
  const practice = {
    drill: [{ date: '2026-10-05', level: 'addsub10', total: 10, correct: 8, at: T0 }],
    quiz: [{ subject: 'math', total: 10, correct: 9, label: '良好', at: T0 }],
  };
  const cloud = reloadCloud({
    call: () => Promise.resolve({ result: { ok: true, profile: { nickname: '小豆', grade: 1 }, records: [], badges: [], practice } }),
  });
  cloud.init('prod-test');
  await cloud.familyRefresh();
  unloadCloud();
  assert.deepStrictEqual(store.getChildDrillHistory(), practice.drill, '口算会话写入孩子缓存');
  assert.deepStrictEqual(store.getChildQuizHistory(), practice.quiz, '小卷历史写入孩子缓存');

  store.saveProfile({ role: 'parent' });
  const s = CTX.scope();
  assert.strictEqual(s.drillSessions.length, 1, '家长 scope 读孩子口算缓存');
  assert.strictEqual(s.quizHistory.length, 1, '家长 scope 读孩子小卷缓存');

  // 旧版云函数不返回 practice：不应清掉已有缓存
  const cloud2 = reloadCloud({ call: () => Promise.resolve({ result: { ok: true, profile: null, records: [], badges: [] } }) });
  cloud2.init('prod-test');
  await cloud2.familyRefresh();
  unloadCloud();
  assert.strictEqual(store.getChildDrillHistory().length, 1, '缺 practice 字段时保留旧缓存');
});
t('孩子端 scope 读本机练习记录', () => {
  reset();
  store.saveProfile({ role: 'child', grade: 1 });
  AR.saveSession({ date: '2026-10-05', level: 'addsub10', total: 10, correct: 10 });
  QZ.saveHistory({ subject: 'math', total: 10, correct: 10, label: '优秀' });
  const s = CTX.scope();
  assert.strictEqual(s.drillSessions.length, 1);
  assert.strictEqual(s.quizHistory.length, 1);
});
t('云函数 lib：sync/lib/history-merge.js 与 utils/ 一致', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const lib = path.join(root, 'cloudfunctions/sync/lib/history-merge.js');
  assert(fs.existsSync(lib), '应由 scripts/sync-cloud-libs.js 复制到 sync 云函数');
  assert.strictEqual(fs.readFileSync(lib, 'utf8'), fs.readFileSync(path.join(root, 'utils/history-merge.js'), 'utf8'));
});

console.log('— 错题统一复习（间隔重复）—');
const RV = require('../utils/review');
t('apply：错 → 盒 0 明天到期；到期对升级 1/3/7 天；第 3 次对移出；错随时打回盒 0', () => {
  const mk = () => ({ key: 'k1', payload: 1 });
  let list = [];
  let r = RV.apply(list, 'k1', false, '2026-10-05', mk);
  assert.strictEqual(r.result, 'recorded');
  assert.deepStrictEqual([r.list[0].box, r.list[0].due, r.list[0].wrongCount], [0, '2026-10-06', 1]);
  assert.strictEqual(r.list[0].payload, 1, '保留业务字段');
  r = RV.apply(r.list, 'k1', true, '2026-10-06', mk);
  assert.deepStrictEqual([r.result, r.list[0].box, r.list[0].due], ['promoted', 1, '2026-10-09']);
  r = RV.apply(r.list, 'k1', false, '2026-10-07', mk); // 中途答错
  assert.deepStrictEqual([r.result, r.list[0].box, r.list[0].due, r.list[0].wrongCount], ['recorded', 0, '2026-10-08', 2]);
  assert.strictEqual(RV.apply([], 'nope', true, '2026-10-05', mk).result, 'none', '不在本里的题答对无变化');
});
t('旧版错题（无 box/due）视为今天到期，首次答对升到盒 1', () => {
  const legacy = [{ key: 'old', wrongCount: 3, lastWrongAt: 1 }];
  assert(RV.isDue(legacy[0], '2026-10-05'));
  const r = RV.apply(legacy, 'old', true, '2026-10-05', () => ({}));
  assert.deepStrictEqual([r.result, r.list[0].box, r.list[0].due], ['promoted', 1, '2026-10-08']);
});
t('dailyQueue：合并口算+小卷，只取到期题，先到期先复习、同日错得多优先，最多 5 题', () => {
  reset();
  const today = '2026-10-10';
  store.saveMathWrong([
    { key: 'm-future', level: 'addsub10', problem: { id: 'm-future' }, wrongCount: 9, box: 1, due: '2026-10-12' },
    { key: 'm1', level: 'addsub10', problem: { id: 'm1' }, wrongCount: 1, box: 0, due: '2026-10-10' },
    { key: 'm2', level: 'addsub10', problem: { id: 'm2' }, wrongCount: 4, box: 0, due: '2026-10-10' },
    { key: 'm-legacy', level: 'add5', problem: { id: 'm-legacy' }, wrongCount: 1 },
  ]);
  store.saveQuizWrong([
    { key: 'q1', subject: 'math', question: { id: 'q1' }, wrongCount: 1, box: 1, due: '2026-10-08' },
    { key: 'q2', subject: 'chinese', question: { id: 'q2' }, wrongCount: 1, box: 0, due: '2026-10-09' },
    { key: 'q3', subject: 'chinese', question: { id: 'q3' }, wrongCount: 1, box: 0, due: '2026-10-10' },
  ]);
  assert.strictEqual(RV.dueCount(today), 6, '未到期的不算');
  const q = RV.dailyQueue(today);
  assert.strictEqual(q.length, RV.DAILY_N);
  assert.deepStrictEqual(q.map(x => x.key), ['m-legacy', 'q1', 'q2', 'm2', 'm1']);
  assert.strictEqual(q[0].source, 'math');
  assert.strictEqual(q[1].source, 'quiz');
  assert.strictEqual(q[0].level, 'add5', '口算题带级别（判分入本用）');
});
t('复习日志：同日多组累计，reviewedToday / reviewDays', () => {
  reset();
  RV.logSession('2026-10-05', 5, 4);
  RV.logSession('2026-10-05', 2, 2);
  RV.logSession('2026-10-06', 5, 5);
  assert.deepStrictEqual(store.getReviewLog().find(x => x.date === '2026-10-05'), { date: '2026-10-05', total: 7, correct: 6 });
  assert(RV.reviewedToday('2026-10-06'));
  assert(!RV.reviewedToday('2026-10-07'));
  assert.strictEqual(RV.reviewDays(), 2);
});
t('勋章「错题克星」：累计复习 7 天获得，+10⭐ 计入总星', () => {
  reset();
  const profile = { grade: 1 };
  for (let i = 0; i < 6; i++) RV.logSession(D.addDays('2026-10-01', i), 5, 5);
  assert(!B.evaluate([], profile).find(b => b.id === 'review_7'), '6 天不够');
  RV.logSession('2026-10-07', 3, 2);
  assert(B.evaluate([], profile).find(b => b.id === 'review_7'), '7 天获得');
  assert.strictEqual(C.BADGE_BONUS.review_7, 10);
  assert.strictEqual(C.totalStars([], 1, store.getBadges()), 10);
  assert.strictEqual(B.BADGE_DEFS.length, 21);
});
t('勋章「单元点灯人」：任意一科全册单元都达到 2 颗星', () => {
  reset();
  const profile = { grade: 1 };
  for (let u = 1; u <= 5; u++) QZ.saveHistory({ subject: 'english', total: 5, correct: 5, label: '优秀', units: [{ unit: u, total: 5, correct: 5 }] });
  assert(!B.evaluate([], profile).find(b => b.id === 'units_lit'), 'Unit 6 还没点亮');
  QZ.saveHistory({ subject: 'english', total: 5, correct: 4, label: '良好', units: [{ unit: 6, total: 5, correct: 4 }] });
  assert(B.evaluate([], profile).find(b => b.id === 'units_lit'), '英语 6 个单元都 2 星');
  assert.strictEqual(C.BADGE_BONUS.units_lit, 10);
});
t('备份包含复习日志；旧备份（无 reviewLog）仍可导入', () => {
  reset();
  RV.logSession('2026-10-05', 5, 4);
  const text = JSON.stringify(BACKUP.serialize());
  reset();
  assert.strictEqual(BACKUP.restoreFromText(text).ok, true);
  assert.strictEqual(store.getReviewLog().length, 1);
  const old = JSON.parse(text);
  delete old.data.reviewLog;
  reset();
  assert.strictEqual(BACKUP.restoreFromText(JSON.stringify(old)).ok, true);
  assert.deepStrictEqual(store.getReviewLog(), []);
});

console.log('— 家长周报 —');
const W0 = '2026-10-19'; // 周一
const weekDates = monday => Array.from({ length: 7 }, (_, i) => D.addDays(monday, i));
const ts = (date, hh) => new Date(date + 'T' + (hh || '10') + ':00:00').getTime();
function digestOf(extra) {
  return REPORT.weeklyDigest({
    records: store.getRecords(), grade: 1, badges: [], drillSessions: [], quizHistory: [], reviewLog: [], ...extra,
  }, W0);
}
t('单元掌握：汇总各份小卷的单元答题，≥3 题才判断，≥80% 掌握，并带上错题本未销账题数', () => {
  const hist = [
    { subject: 'math', at: 3, total: 10, correct: 8, units: [{ unit: 5, total: 4, correct: 2 }, { unit: 90, total: 6, correct: 6 }] },
    { subject: 'math', at: 2, total: 10, correct: 9, units: [{ unit: 5, total: 1, correct: 1 }, { unit: 2, total: 2, correct: 2 }] },
    { subject: 'english', at: 1, total: 10, correct: 9, units: [{ unit: 3, total: 10, correct: 9 }] },
    { subject: 'chinese', at: 0, total: 10, correct: 7 }, // 0.27.0 之前的历史没有 units：跳过
  ];
  const wrong = [
    { subject: 'math', question: { unit: 5 } }, { subject: 'math', question: { unit: 5 } },
    { subject: 'chinese', question: { unit: 4 } },
  ];
  const rows = require("../utils/mastery").unitMastery(hist, wrong);
  assert.deepStrictEqual(rows.map(r => [r.subjectName + r.label, r.correct, r.total, r.rate, r.status, r.wrongOpen]), [
    ['数学第2单元', 2, 2, 100, 'few', 0],
    ['数学第5单元', 3, 5, 60, 'practice', 2],
    ['数学期末', 6, 6, 100, 'mastered', 0],
    ['语文第4单元', 0, 0, null, 'few', 1], // 只有错题、没有新答题记录也列出
    ['英语第3单元', 9, 10, 90, 'mastered', 0],
  ]);
  assert.deepStrictEqual(require("../utils/mastery").unitMastery([], []), []);
});
t('周报需关注：本周练过、正确率不到 80% 的最薄弱单元', () => {
  reset();
  weekDates(W0).forEach(d => seedDay(d, 1, mustIds(d)(1)));
  const inWeek = ts(D.addDays(W0, 2));
  const before = ts(D.addDays(W0, -3));
  const g = digestOf({
    quizHistory: [
      { subject: 'math', at: inWeek, total: 10, correct: 6, label: '合格', units: [{ unit: 6, total: 5, correct: 2 }, { unit: 5, total: 5, correct: 4 }] },
      { subject: 'english', at: before, total: 5, correct: 1, label: '继续加油', units: [{ unit: 2, total: 5, correct: 1 }] },
    ],
  });
  assert(g.attention.some(a => a === '「数学第6单元」小卷正确率 40%，可以按单元再练一组'), JSON.stringify(g.attention));
  assert(!g.attention.some(a => a.includes('英语')), '本周没练的单元不在周报里提示');
});
t('周报亮点：本周攻克了错题（连对 3 次移出错题本）就写进亮点，只算本周；孩子端的 scope 带上攻克列表', () => {
  reset();
  const conquered = [
    { source: 'math', key: 'a', text: '9 + 6 = ?', tag: '口算', date: '2026-10-21' },
    { source: 'quiz', key: 'b', text: 'x', tag: '数学', date: '2026-10-25' },
    { source: 'quiz', key: 'c', text: 'y', tag: '数学', date: '2026-10-18' }, // 上周日，不算
  ];
  const g = digestOf({ conquered });
  assert.strictEqual(g.conquered.count, 2);
  assert(g.highlights.indexOf('攻克了 2 道错题（连对 3 次移出错题本）') > -1, JSON.stringify(g.highlights));
  assert.strictEqual(digestOf({}).conquered.count, 0, '家长端没有攻克列表时为 0');
  assert(!digestOf({ conquered: conquered.slice(2) }).highlights.some(h => /攻克/.test(h)));
  require('../utils/review').addConquered({ source: 'math', key: 'k', text: 't', tag: 'x' }, '2026-10-21');
  assert.strictEqual(require('../utils/context').scope().conquered.length, 1);
});
t('进行中的周：和上一周"同样天数"比，周二不会因为本周只有 2 天就提示"达成天数比前一周少"', () => {
  reset();
  weekDates('2026-10-12').slice(0, 5).forEach(d => seedDay(d, 1, mustIds(d)(1))); // 上周一至周五都达成
  weekDates(W0).slice(0, 2).forEach(d => seedDay(d, 1, mustIds(d)(1)));           // 本周一、二达成
  const g = REPORT.weeklyDigest({ records: store.getRecords(), grade: 1, today: '2026-10-20' }, W0);
  assert.deepStrictEqual([g.achievedDays, g.vsPrev], [2, 0], '本周 2 天 vs 上周同期 2 天');
  assert(!g.attention.some(a => a.includes('比前一周少')), JSON.stringify(g.attention));
  // 周日（本周整周）仍按整周对比
  const full = REPORT.weeklyDigest({ records: store.getRecords(), grade: 1, today: '2026-10-26' }, W0);
  assert.deepStrictEqual([full.achievedDays, full.vsPrev], [2, -3]);
});
t('周报：今日一练天数与本周记住的记忆卡进练习概况；达到 5 天 / 5 张进亮点', () => {
  reset();
  weekDates(W0).forEach(d => seedDay(d, 1, mustIds(d)(1)));
  const quizHistory = weekDates(W0).slice(0, 5).map((date, i) => ({ subject: 'math', total: 5, correct: 5, label: '优秀', daily: true, date, at: ts(date) + i }));
  quizHistory.push({ subject: 'math', total: 5, correct: 5, label: '优秀', daily: true, date: '2026-10-12', at: ts('2026-10-12') }); // 上周，不算
  const inWeek = ts(D.addDays(W0, 3));
  const flashcards = { 'en-u5': { eye: { knownCount: 2, lastAt: inWeek }, ear: { knownCount: 3, lastAt: inWeek }, nose: { knownCount: 2, lastAt: inWeek }, mouth: { knownCount: 2, lastAt: inWeek }, face: { knownCount: 2, lastAt: inWeek } },
    'en-u6': { mum: { knownCount: 2, lastAt: ts('2026-10-12') }, dad: { knownCount: 1, lastAt: inWeek } } };
  const g = digestOf({ quizHistory, flashcards });
  assert.deepStrictEqual([g.daily.days, g.cards.learned], [5, 5], '今日一练 5 天、本周记住 5 张（上周记住的、没掌握的不算）');
  assert(g.highlights.some(x => x === '今日一练坚持了 5 天'), JSON.stringify(g.highlights));
  assert(g.highlights.some(x => x === '本周记住了 5 张记忆卡') || g.highlights.length === 3, '亮点最多 3 条');
  const none = digestOf({});
  assert.deepStrictEqual([none.daily.days, none.cards.learned], [0, 0]);
});
t('进步曲线：近 8 周每周星星数与小卷正确率（没做小卷的周为 null），柱高按最大值归一', () => {
  reset();
  seedDay('2026-11-02', 1, mustIds('2026-11-02')(1));   // 本周（11-02 周一）
  seedDay('2026-10-26', 1, ['pe_rope']);               // 上周
  const quiz = [
    { subject: 'math', total: 10, correct: 8, at: ts('2026-11-03') },
    { subject: 'math', total: 10, correct: 10, at: ts('2026-11-04') },
    { subject: 'math', total: 5, correct: 1, at: ts('2026-09-01') }, // 8 周以外
  ];
  const t = REPORT.weeklyTrend(store.getRecords(), quiz, '2026-11-05', 8);
  assert.strictEqual(t.length, 8);
  assert.deepStrictEqual([t[7].monday, t[6].monday, t[0].monday], ['2026-11-02', '2026-10-26', '2026-09-14'], '旧 → 新');
  assert(t[7].stars > t[6].stars && t[6].stars > 0);
  assert.strictEqual(t[7].accuracy, 90);
  assert.strictEqual(t[6].accuracy, null);
  assert.strictEqual(t[7].starPct, 100, '最高的一周 100%');
  assert(t[6].starPct > 0 && t[6].starPct < 100);
  assert.strictEqual(t[0].starPct, 0);
  assert.strictEqual(t[7].label, '11/2');
});
t('周区间：上周一 / 区间标签', () => {
  assert.strictEqual(REPORT.lastWeekMonday('2026-10-26'), '2026-10-19', '周一看上周');
  assert.strictEqual(REPORT.lastWeekMonday('2026-10-25'), '2026-10-12', '周日看的是前一个完整周');
  assert.strictEqual(REPORT.weekLabel('2026-10-19'), '10月19日–10月25日');
  assert.strictEqual(REPORT.weekLabel('2026-12-28'), '12月28日–1月3日', '跨年');
});
t('全勤周：7/7 达成、对比前一周、亮点含全勤与坚持的选做任务、无需关注', () => {
  reset();
  weekDates(W0).forEach(d => seedDay(d, 1, mustIds(d)(1).concat(['habit_sleep'])));
  weekDates('2026-10-12').slice(0, 3).forEach(d => seedDay(d, 1, mustIds(d)(1)));
  const g = digestOf();
  assert.strictEqual(g.label, '10月19日–10月25日');
  assert.deepStrictEqual([g.checkinDays, g.achievedDays, g.vsPrev], [7, 7, 4]);
  assert(g.stars > 0);
  assert(g.highlights.some(h => h.includes('全勤')), '应有全勤亮点');
  assert(g.highlights.some(h => h.includes(T.getTaskDef('habit_sleep').name)), '坚持 7 天的选做任务是亮点');
  assert.deepStrictEqual(g.attention, [], '必做全完成时不提示关注（选做没做不算问题）');
});
t('需关注：必做任务常漏、口算正确率低、达成天数比前一周明显下降', () => {
  reset();
  weekDates('2026-10-12').forEach(d => seedDay(d, 1, mustIds(d)(1)));
  weekDates(W0).slice(0, 4).forEach(d => seedDay(d, 1, mustIds(d)(1).filter(id => id !== 'english_listen')));
  const g = digestOf({ drillSessions: [{ date: '2026-10-20', level: 'addsub10', total: 10, correct: 6, at: ts('2026-10-20') }] });
  assert.deepStrictEqual([g.checkinDays, g.achievedDays, g.vsPrev], [4, 0, -7]);
  const en = T.getTaskDef('english_listen').name;
  assert(g.attention.some(a => a.includes(en) && a.includes('0/7')), '漏做的必做任务：' + JSON.stringify(g.attention));
  assert(g.attention.some(a => a.includes('口算') && a.includes('60%')), '口算正确率偏低');
  assert(g.attention.some(a => a.includes('少 7 天')), '达成天数下降');
  assert(g.attention.length <= 3, '最多 3 条');
});
t('练习概况与勋章：只统计本周（口算按 date、小卷按 at、复习按 date、勋章按 earnedAt）', () => {
  reset();
  const g = digestOf({
    drillSessions: [
      { date: '2026-10-20', total: 10, correct: 10, at: ts('2026-10-20') },
      { date: '2026-10-22', total: 10, correct: 9, at: ts('2026-10-22') },
      { date: '2026-10-27', total: 10, correct: 1, at: ts('2026-10-27') }, // 下周
    ],
    quizHistory: [
      { subject: 'math', total: 10, correct: 9, label: '优秀', at: ts('2026-10-21') },
      { subject: 'chinese', total: 10, correct: 5, label: '继续加油', at: ts('2026-10-12') }, // 上上周
    ],
    reviewLog: [
      { date: '2026-10-19', total: 5, correct: 4 }, { date: '2026-10-21', total: 5, correct: 5 },
      { date: '2026-10-23', total: 3, correct: 3 }, { date: '2026-10-30', total: 5, correct: 5 },
    ],
    badges: [{ id: 'quiz_fan', earnedAt: ts('2026-10-21') }, { id: 'first_checkin', earnedAt: ts('2026-09-01') }],
  });
  assert.deepStrictEqual(g.drill, { count: 2, total: 20, correct: 19, accuracy: 95 });
  assert.deepStrictEqual(g.quiz, { count: 1, labels: ['优秀'] });
  assert.deepStrictEqual(g.review, { days: 3, total: 13, correct: 12 });
  assert.deepStrictEqual(g.badgesEarned.map(b => b.id), ['quiz_fan']);
  assert(g.badgesEarned[0].name, '带勋章名');
  ['勋章', '口算', '复习'].forEach(k => assert(g.highlights.some(h => h.includes(k)), '亮点应含' + k + '：' + JSON.stringify(g.highlights)));
  assert(g.highlights.length <= 3, '最多 3 条');
});
t('进行中的本周：只统计到今天，未来的日子不算漏做', () => {
  reset();
  // 周二打开：周一、周二都只漏了英语跟读
  weekDates(W0).slice(0, 2).forEach(d => seedDay(d, 1, mustIds(d)(1).filter(id => id !== 'english_listen')));
  const g = REPORT.weeklyDigest({ records: store.getRecords(), grade: 1, today: '2026-10-20' }, W0);
  assert(g.attention.every(a => !a.includes('/7')), '不应按 7 天算：' + JSON.stringify(g.attention));
  assert.deepStrictEqual(g.attention, [], '才过 2 天，不足 3 天不下结论');
  const g3 = REPORT.weeklyDigest({ records: store.getRecords(), grade: 1, today: '2026-10-21' }, W0);
  assert(g3.attention.some(a => a.includes('0/3')), '第 3 天起按已过天数提示：' + JSON.stringify(g3.attention));
});
t('空周：没有打卡也给出提示，不报错', () => {
  reset();
  const g = digestOf();
  assert.deepStrictEqual([g.checkinDays, g.achievedDays, g.stars], [0, 0, 0]);
  assert.deepStrictEqual(g.highlights, []);
  assert(g.attention.some(a => a.includes('没有打卡')));
  assert.strictEqual(g.drill.accuracy, null);
});
t('复习日志合并：按日期，同日取次数多的一份；mergePractice 带上 review', () => {
  const a = [{ date: '2026-10-05', total: 5, correct: 4 }, { date: '2026-10-04', total: 5, correct: 5 }];
  const b = [{ date: '2026-10-05', total: 10, correct: 9 }, { date: '2026-10-06', total: 5, correct: 3 }, { total: 1 }];
  const m = HM.mergeReviewLog(a, b, 100);
  assert.deepStrictEqual(m.map(x => x.date), ['2026-10-06', '2026-10-05', '2026-10-04'], '最新在前，丢弃无日期条目');
  assert.strictEqual(m[1].total, 10, '同日取次数多的');
  assert.strictEqual(HM.mergeReviewLog(a, b, 2).length, 2);
  assert.deepStrictEqual(HM.mergePractice({ review: a }, null).review.length, 2);
});
t('复习日志随同步往返，家长端缓存并经 scope 读取', async () => {
  reset();
  const api = mockCloud();
  store.saveReviewLog([{ date: '2026-10-05', total: 5, correct: 5 }]);
  await S.push(api);
  assert.strictEqual(api.server.practice.review.length, 1, '只有复习日志也应上传');
  reset();
  store.saveReviewLog([{ date: '2026-10-06', total: 5, correct: 4 }]);
  await S.pull(api);
  assert.strictEqual(store.getReviewLog().length, 2, '拉取后两台设备的复习日都在');

  reset();
  const cloud = reloadCloud({
    call: () => Promise.resolve({ result: { ok: true, profile: null, records: [], badges: [], practice: { drill: [], quiz: [], review: [{ date: '2026-10-05', total: 5, correct: 5 }] } } }),
  });
  cloud.init('prod-test');
  await cloud.familyRefresh();
  unloadCloud();
  store.saveProfile({ role: 'parent' });
  assert.strictEqual(CTX.scope().reviewLog.length, 1, '家长 scope 读孩子复习缓存');
  store.saveProfile({ role: 'child', grade: 1 });
  assert.strictEqual(CTX.scope().reviewLog.length, 0, '孩子 scope 读本机');
});

console.log('— 错题本上云 + 家长端错题本 —');
const mw = (key, extra) => ({ key, level: 'addsub20', problem: { id: key, kind: 'result', a: 1, op: '+', b: 1, c: null, answer: 2 }, wrongCount: 1, box: 0, due: '2026-10-06', ...extra });
const qw = (key, extra) => ({ key, subject: 'math', question: { id: key, unit: 2, prompt: key }, wrongCount: 1, box: 0, due: '2026-10-06', ...extra });
t('错题本时间戳：每次保存严格递增，Raw 写入保留远端时间戳', () => {
  reset();
  assert.strictEqual(store.getWrongStamp(), 0);
  store.saveMathWrong([mw('a')]);
  const s1 = store.getWrongStamp();
  assert(s1 > 0);
  store.saveQuizWrong([qw('q')]);
  assert(store.getWrongStamp() > s1, '两本共用一个时间戳且严格递增');
  store.saveWrongRaw([mw('x')], [], 12345);
  assert.strictEqual(store.getWrongStamp(), 12345);
  assert.strictEqual(store.getMathWrong()[0].key, 'x');
  assert.deepStrictEqual(store.getQuizWrong(), []);
});
t('错题本同步：空本不传、旧版无戳也上传一次、远端较新才覆盖、销账能传播', async () => {
  reset();
  const api = mockCloud();
  await S.push(api);
  assert.strictEqual(api.server.wrong, undefined, '空错题本不上传');

  // 旧版数据：有错题但没有时间戳 → 以 1 上传（任何真实写入都比它新）
  store.saveWrongRaw([mw('legacy')], [], 0);
  await S.push(api);
  assert.strictEqual(api.server.wrong.updatedAt, 1);
  assert.strictEqual(api.server.wrong.math.length, 1);

  // 设备 A 新增错题 → 覆盖云端
  store.saveQuizWrong([qw('q1')]);
  await S.push(api);
  assert.strictEqual(api.server.wrong.quiz.length, 1);
  const stampA = api.server.wrong.updatedAt;

  // 新设备拉取：得到两本 + 远端时间戳
  reset();
  await S.pull(api);
  assert.strictEqual(store.getMathWrong()[0].key, 'legacy');
  assert.strictEqual(store.getQuizWrong()[0].key, 'q1');
  assert.strictEqual(store.getWrongStamp(), stampA);

  // 在新设备上销账（本地较新）→ 再拉取不被旧云端覆盖；推送后云端也少一题
  store.saveMathWrong([]);
  await S.pull(api);
  assert.strictEqual(store.getMathWrong().length, 0, '本地较新不应被覆盖（否则已掌握的题会复活）');
  await S.push(api);
  assert.strictEqual(api.server.wrong.math.length, 0, '销账传播到云端');
});
t('家长端：familyRefresh 缓存孩子错题本，scope 读取；缺字段保留旧缓存', async () => {
  reset();
  const wrongBook = { math: [mw('m1')], quiz: [qw('q1'), qw('q2')], updatedAt: 99 };
  let cloud = reloadCloud({ call: () => Promise.resolve({ result: { ok: true, profile: null, records: [], badges: [], wrongBook } }) });
  cloud.init('prod-test');
  await cloud.familyRefresh();
  unloadCloud();
  store.saveProfile({ role: 'parent' });
  let s = CTX.scope();
  assert.deepStrictEqual([s.mathWrong.length, s.quizWrong.length], [1, 2], '家长 scope 读孩子错题缓存');
  cloud = reloadCloud({ call: () => Promise.resolve({ result: { ok: true, profile: null, records: [], badges: [] } }) });
  cloud.init('prod-test');
  await cloud.familyRefresh();
  unloadCloud();
  assert.strictEqual(CTX.scope().quizWrong.length, 2, '旧版云函数不返回 wrongBook 时保留缓存');
  store.saveProfile({ role: 'child', grade: 1 });
  store.saveMathWrong([mw('local')]);
  s = CTX.scope();
  assert.deepStrictEqual([s.mathWrong.length, s.quizWrong.length], [1, 0], '孩子 scope 读本机');
});
t('周报需关注：反复错（≥3 次）的题型按口算级别 / 小卷科目单元归类，取最多的一类', () => {
  reset();
  seedDay('2026-10-19', 1, mustIds('2026-10-19')(1));
  const g = REPORT.weeklyDigest({
    records: store.getRecords(), grade: 1,
    mathWrong: [mw('a', { wrongCount: 3 }), mw('b', { wrongCount: 5 }), mw('c', { wrongCount: 1 }), mw('d', { level: 'add5', wrongCount: 4 })],
    quizWrong: [qw('q1', { wrongCount: 3 })],
  }, W0);
  const line = g.attention.find(a => a.includes('反复错'));
  assert(line, '应提示反复错的题型：' + JSON.stringify(g.attention));
  assert(line.includes(AR.LEVELS.addsub20.name) && line.includes('2 道'), line);
  const g2 = REPORT.weeklyDigest({ records: store.getRecords(), grade: 1, mathWrong: [], quizWrong: [qw('q1', { wrongCount: 3 }), qw('q2', { wrongCount: 4 })] }, W0);
  assert(g2.attention.some(a => a.includes('数学第2单元') && a.includes('2 道')), JSON.stringify(g2.attention));
  const g3 = REPORT.weeklyDigest({ records: store.getRecords(), grade: 1, mathWrong: [mw('a', { wrongCount: 2 })] }, W0);
  assert(!g3.attention.some(a => a.includes('反复错')), '错不到 3 次不提示');
});

console.log('— 一键清空（本机 + 云端）—');
const RESET = require('../utils/reset');
function seedAll() {
  store.saveProfile({ role: 'child', grade: 1, nickname: '小豆' });
  seedDay('2026-10-05', 1, mustIds('2026-10-05')(1));
  store.saveMathWrong([mw('a')]);
  store.saveReviewLog([{ date: '2026-10-05', total: 5, correct: 5 }]);
  store.saveSyncState({ lastPullAt: 5, lastPushAt: 5 });
}
t('纯本地模式（未开通云）：只清本机', async () => {
  reset();
  seedAll();
  let called = 0;
  const res = await RESET.clearEverything({ isAvailable: () => false, resetCloud: () => { called++; return Promise.resolve({ ok: true }); } });
  assert.deepStrictEqual(res, { ok: true, cloud: false });
  assert.strictEqual(called, 0, '未开通云不调用云函数');
  assert.strictEqual(store.getProfile(), null);
  assert.strictEqual(store.getRecords().length, 0);
});
t('云可用：先清云端，成功后再清本机（含同步游标）', async () => {
  reset();
  seedAll();
  const order = [];
  const res = await RESET.clearEverything({
    isAvailable: () => true,
    resetCloud: () => { order.push('cloud:' + store.getRecords().length); return Promise.resolve({ ok: true }); },
  });
  assert.deepStrictEqual(res, { ok: true, cloud: true });
  assert.deepStrictEqual(order, ['cloud:' + 4], '云端清空时本机数据还在（失败可保留）');
  assert.strictEqual(store.getRecords().length, 0);
  assert.deepStrictEqual(store.getMathWrong(), []);
  assert.deepStrictEqual(store.getSyncState(), { lastPullAt: 0, lastPushAt: 0 }, '游标归零');
});
t('云端清空失败：本机不动，返回错误（避免本机清了、云端数据下次又同步回来）', async () => {
  reset();
  seedAll();
  const res = await RESET.clearEverything({ isAvailable: () => true, resetCloud: () => Promise.resolve({ ok: false, error: 'timeout' }) });
  assert.deepStrictEqual(res, { ok: false, error: 'timeout' });
  assert.strictEqual(store.getRecords().length, 4, '本机数据保留');
  assert.strictEqual(store.getProfile().nickname, '小豆');
  const res2 = await RESET.clearEverything({ isAvailable: () => true, resetCloud: () => Promise.reject(new Error('boom')) });
  assert.strictEqual(res2.ok, false, '异常也不清本机');
  assert.strictEqual(store.getRecords().length, 4);
});
t('cloud.resetCloud 调用 sync 云函数的 reset 动作；未配置环境时降级', async () => {
  reset();
  const calls = [];
  let cloud = reloadCloud({ call: p => { calls.push(p.data); return Promise.resolve({ result: { ok: true } }); } });
  cloud.init('prod-test');
  assert.strictEqual((await cloud.resetCloud()).ok, true);
  assert.deepStrictEqual(calls, [{ action: 'reset' }]);
  unloadCloud();
  cloud = reloadCloud({ call: () => Promise.resolve({ result: { ok: true } }) });
  cloud.init('');
  const d = await cloud.resetCloud();
  unloadCloud();
  assert.strictEqual(d.degraded, true);
});

console.log('— 家长鼓励留言 —');
const CHEER = require('../utils/cheer');
t('validate：称呼白名单、去首尾与连续空白、1-40 字（emoji 按 1 字计）、关联标签 ≤20', () => {
  assert.deepStrictEqual(CHEER.validate({ from: '妈妈', text: '  今天  真棒 ' }), { ok: true, from: '妈妈', text: '今天 真棒', recordId: null, recordLabel: '' });
  assert.strictEqual(CHEER.validate({ from: '妈妈', text: '👍'.repeat(40) }).ok, true, 'emoji 按字符计');
  assert.strictEqual(CHEER.validate({ from: '妈妈', text: '👍'.repeat(41) }).ok, false);
  assert.strictEqual(CHEER.validate({ from: '妈妈', text: '' }).ok, false);
  assert.strictEqual(CHEER.validate({ from: '叔叔阿姨们', text: '好' }).ok, false);
  assert.strictEqual(CHEER.validate({ from: '妈妈', text: '好', recordLabel: '长'.repeat(21) }).ok, false);
  const v = CHEER.validate({ from: '爸爸', text: '好', recordId: '2026-10-05#pe_rope', recordLabel: '跳绳' });
  assert.deepStrictEqual([v.recordId, v.recordLabel], ['2026-10-05#pe_rope', '跳绳']);
  assert(CHEER.isPreset(CHEER.PRESETS[0]));
  assert(!CHEER.isPreset('自定义的话'));
  assert(CHEER.FROM_OPTIONS.includes('妈妈') && CHEER.FROM_OPTIONS.includes('爸爸'));
});
t('banner：最新一条未读 + 未读总数；全读完返回 null', () => {
  const list = [
    { id: 'c3', text: '最新已读', createdAt: 30, readAt: 31 },
    { id: 'c2', text: '较新未读', createdAt: 20, readAt: 0 },
    { id: 'c1', text: '最早未读', createdAt: 10, readAt: 0 },
  ];
  const b = CHEER.banner(list);
  assert.deepStrictEqual([b.cheer.id, b.unread], ['c2', 2]);
  assert.strictEqual(CHEER.banner([{ id: 'x', readAt: 5 }]), null);
  assert.strictEqual(CHEER.banner([]), null);
});
t('孩子端缓存：本地标记已读后横幅换下一条', () => {
  reset();
  store.saveCheers([{ id: 'c2', createdAt: 20, readAt: 0 }, { id: 'c1', createdAt: 10, readAt: 0 }]);
  store.markCheersRead(['c2']);
  assert.strictEqual(CHEER.banner(store.getCheers()).cheer.id, 'c1');
  assert(store.getCheers().find(c => c.id === 'c2').readAt > 0);
});
t('cloud 封装：cheerSend / cheerList（成功时写入孩子缓存）/ cheerRead', async () => {
  reset();
  const calls = [];
  const cloud = reloadCloud({
    call: p => {
      calls.push(p.data);
      if (p.data.action === 'cheers') return Promise.resolve({ result: { ok: true, cheers: [{ id: 'c1', text: '加油', createdAt: 1, readAt: 0 }] } });
      return Promise.resolve({ result: { ok: true } });
    },
  });
  cloud.init('prod-test');
  await cloud.cheerSend({ from: '妈妈', text: '加油', recordId: 'd#t', recordLabel: '跳绳' });
  await cloud.cheerList();
  await cloud.cheerRead(['c1']);
  unloadCloud();
  assert.deepStrictEqual(calls.map(c => c.action), ['cheer', 'cheers', 'cheerRead']);
  assert.deepStrictEqual(calls[0], { action: 'cheer', from: '妈妈', text: '加油', recordId: 'd#t', recordLabel: '跳绳' });
  assert.deepStrictEqual(calls[2].ids, ['c1']);
  assert.strictEqual(store.getCheers().length, 1, '列表写入缓存');
});
t('cheerList 在家长端不写缓存（家长拿到的是发出的留言，切回孩子身份时不能当成收到的）', async () => {
  reset();
  store.saveProfile({ role: 'parent' });
  const cloud = reloadCloud({ call: () => Promise.resolve({ result: { ok: true, cheers: [{ id: 'sent', createdAt: 1, readAt: 0 }] } }) });
  cloud.init('prod-test');
  const res = await cloud.cheerList();
  unloadCloud();
  assert.strictEqual(res.cheers.length, 1, '结果照常返回给页面');
  assert.deepStrictEqual(store.getCheers(), [], '不写孩子端缓存');
});
t('回复表情：固定 5 个；latestReaction 取最近一次回复', () => {
  assert.deepStrictEqual(CHEER.REACTIONS, ['❤️', '😊', '💪', '🤗', '👍']);
  assert(CHEER.isReaction('❤️'));
  assert(!CHEER.isReaction('hi'));
  const list = [
    { id: 'a', text: '早', reaction: '❤️', reactedAt: 10 },
    { id: 'b', text: '晚', reaction: '💪', reactedAt: 30 },
    { id: 'c', text: '没回' },
  ];
  assert.strictEqual(CHEER.latestReaction(list).id, 'b');
  assert.strictEqual(CHEER.latestReaction([{ id: 'x' }]), null);
});
t('孩子端本地回复：写入表情并标已读，横幅换下一条', () => {
  reset();
  store.saveCheers([{ id: 'c2', createdAt: 20, readAt: 0 }, { id: 'c1', createdAt: 10, readAt: 0 }]);
  store.reactCheerLocal('c2', '🤗');
  const c2 = store.getCheers().find(c => c.id === 'c2');
  assert.deepStrictEqual([c2.reaction, c2.readAt > 0, c2.reactedAt > 0], ['🤗', true, true]);
  assert.strictEqual(CHEER.banner(store.getCheers()).cheer.id, 'c1');
});
t('cloud.cheerReact 调用 family 的 cheerReact', async () => {
  reset();
  const calls = [];
  const cloud = reloadCloud({ call: p => { calls.push(p.data); return Promise.resolve({ result: { ok: true } }); } });
  cloud.init('prod-test');
  await cloud.cheerReact('c1', '👍');
  unloadCloud();
  assert.deepStrictEqual(calls, [{ action: 'cheerReact', id: 'c1', reaction: '👍' }]);
});
t('cheerList 失败时保留旧缓存', async () => {
  reset();
  store.saveCheers([{ id: 'old', createdAt: 1, readAt: 0 }]);
  const cloud = reloadCloud({ call: () => Promise.resolve({ result: { ok: false, error: 'net' } }) });
  cloud.init('prod-test');
  await cloud.cheerList();
  unloadCloud();
  assert.strictEqual(store.getCheers()[0].id, 'old');
});

console.log('— 每周小目标 —');
const GOALS = require('../utils/goals');
const GW = '2026-10-19'; // 周一
const goalData = extra => ({ records: store.getRecords(), grade: 1, reviewLog: store.getReviewLog(), ...extra });
t('presets：按年级给出 4 个目标，任务累计量随年级的每日目标放大', () => {
  const p3 = GOALS.presets(3);
  assert.strictEqual(p3.length, 4);
  assert.deepStrictEqual(p3.map(g => g.type), ['achieve_days', 'task_sum', 'task_sum', 'review_days']);
  const rope = p3.find(g => g.taskId === 'pe_rope');
  assert.strictEqual(rope.target, T.buildTask('pe_rope', 3, false).target * 5);
  assert(rope.label.includes(String(rope.target)), rope.label);
  assert(GOALS.presets(5).find(g => g.taskId === 'pe_rope').target > GOALS.presets(1).find(g => g.taskId === 'pe_rope').target);
  p3.forEach(g => assert(g.id && g.emoji && g.label));
});
t('setGoal：可更换；达成后锁定；读取按周', () => {
  reset();
  const [a, b] = GOALS.presets(1);
  assert.strictEqual(GOALS.setGoal(GW, a), true);
  assert.strictEqual(GOALS.getGoal(GW).id, a.id);
  assert.strictEqual(GOALS.setGoal(GW, b), true, '未达成前可以换');
  assert.strictEqual(GOALS.getGoal(GW).id, b.id);
  assert(GOALS.getGoal(GW).setAt > 0);
  assert.strictEqual(GOALS.getGoal('2026-10-26'), null, '别的周没有');
  store.saveGoals({ ...store.getGoals(), [GW]: { ...GOALS.getGoal(GW), achievedAt: 123 } });
  assert.strictEqual(GOALS.setGoal(GW, a), false, '达成后不能换');
  assert.strictEqual(GOALS.getGoal(GW).id, b.id);
});
t('progress：达成天数 / 任务累计 / 复习天数只算本周（且只到今天）', () => {
  reset();
  weekDates(GW).slice(0, 3).forEach(d => seedDay(d, 1, mustIds(d)(1)));          // 周一到周三达成
  seedDay('2026-10-12', 1, mustIds('2026-10-12')(1));                             // 上周不算
  store.saveReviewLog([{ date: '2026-10-20', total: 5, correct: 5 }, { date: '2026-10-13', total: 5, correct: 5 }]);
  const days = GOALS.progress({ type: 'achieve_days', target: 5 }, goalData(), GW, '2026-10-25');
  assert.deepStrictEqual([days.current, days.target, days.done, days.pct], [3, 5, false, 60]);
  const rope = GOALS.progress({ type: 'task_sum', taskId: 'pe_rope', target: 250 }, goalData(), GW, '2026-10-25');
  assert.deepStrictEqual([rope.current, rope.done], [300, true], '3 天 × 100 个');
  assert.strictEqual(rope.pct, 100, '超过目标封顶 100%');
  const rv = GOALS.progress({ type: 'review_days', target: 3 }, goalData(), GW, '2026-10-25');
  assert.strictEqual(rv.current, 1);
  const early = GOALS.progress({ type: 'achieve_days', target: 5 }, goalData(), GW, '2026-10-20');
  assert.strictEqual(early.current, 2, '只算到今天（周二）');
});
t('checkAchievements：本周与上周达成时盖章一次，返回新达成的', () => {
  reset();
  const days = GOALS.presets(1)[0]; // 达成 5 天
  GOALS.setGoal(GW, { ...days, target: 2 });
  GOALS.setGoal('2026-10-26', { ...days, target: 7 });
  weekDates(GW).slice(0, 2).forEach(d => seedDay(d, 1, mustIds(d)(1)));
  const fresh = GOALS.checkAchievements(goalData(), '2026-10-27'); // 周二看：上周已达成
  assert.deepStrictEqual(fresh.map(f => f.monday), [GW]);
  assert(GOALS.getGoal(GW).achievedAt > 0);
  assert.deepStrictEqual(GOALS.checkAchievements(goalData(), '2026-10-27'), [], '不重复盖章');
  assert(!GOALS.getGoal('2026-10-26').achievedAt, '本周没达成不盖章');
});
t('总星数：每个达成的周目标 +5⭐；不传 goals 时与原来一致', () => {
  reset();
  assert.strictEqual(C.GOAL_BONUS, 5);
  const goals = { [GW]: { id: 'x', achievedAt: 1 }, '2026-10-26': { id: 'y', achievedAt: 0 }, '2026-10-12': { id: 'z', achievedAt: 9 } };
  assert.strictEqual(C.totalStars([], 1, [], goals), 10);
  assert.strictEqual(C.totalStars([], 1, []), 0);
});
t('mergeGoals：按周合并——已达成优先（都达成取更早），否则后设置的胜', () => {
  const a = { w1: { id: 'a', setAt: 10, achievedAt: 0 }, w2: { id: 'a2', setAt: 10, achievedAt: 50 }, w3: { id: 'a3', setAt: 10, achievedAt: 30 } };
  const b = { w1: { id: 'b', setAt: 20, achievedAt: 0 }, w2: { id: 'b2', setAt: 30, achievedAt: 0 }, w3: { id: 'b3', setAt: 20, achievedAt: 20 }, w4: { id: 'b4', setAt: 5 } };
  const m = HM.mergeGoals(a, b);
  assert.deepStrictEqual([m.w1.id, m.w2.id, m.w3.id, m.w4.id], ['b', 'a2', 'b3', 'b4']);
  assert.deepStrictEqual(HM.mergeGoals(null, undefined), {});
  assert.deepStrictEqual(Object.keys(HM.mergePractice({ goals: a }, null).goals).sort(), ['w1', 'w2', 'w3']);
});
t('周目标随同步往返，家长端缓存并经 scope 读取', async () => {
  reset();
  const api = mockCloud();
  GOALS.setGoal(GW, GOALS.presets(1)[3]);
  await S.push(api);
  assert.strictEqual(api.server.practice.goals[GW].type, 'review_days', '只有目标也应上传');
  reset();
  GOALS.setGoal('2026-10-26', GOALS.presets(1)[0]);
  await S.pull(api);
  assert.deepStrictEqual(Object.keys(store.getGoals()).sort(), [GW, '2026-10-26'], '两台设备的周目标合并');

  reset();
  const cloud = reloadCloud({
    call: () => Promise.resolve({ result: { ok: true, profile: null, records: [], badges: [], practice: { drill: [], quiz: [], review: [], goals: { [GW]: { id: 'x', type: 'achieve_days', target: 5, setAt: 1 } } } } }),
  });
  cloud.init('prod-test');
  await cloud.familyRefresh();
  unloadCloud();
  store.saveProfile({ role: 'parent' });
  assert.strictEqual(CTX.scope().goals[GW].id, 'x', '家长 scope 读孩子周目标');
  store.saveProfile({ role: 'child', grade: 1 });
  assert.deepStrictEqual(CTX.scope().goals, {}, '孩子 scope 读本机');
});
t('备份包含每周小目标（含达成戳，恢复后奖励星不丢）；旧备份无 goals 仍可导入；goals 类型不对时拒绝', () => {
  reset();
  GOALS.setGoal(GW, GOALS.presets(1)[0]);
  store.saveGoals({ ...store.getGoals(), [GW]: { ...GOALS.getGoal(GW), achievedAt: 777 } });
  const text = JSON.stringify(BACKUP.serialize());
  reset();
  assert.strictEqual(BACKUP.restoreFromText(text).ok, true);
  assert.strictEqual(store.getGoals()[GW].achievedAt, 777, '达成戳随备份恢复');
  assert.strictEqual(C.totalStars([], 1, [], store.getGoals()), C.GOAL_BONUS, '恢复后奖励星还在');
  const old = JSON.parse(text);
  delete old.data.goals;
  reset();
  assert.strictEqual(BACKUP.restoreFromText(JSON.stringify(old)).ok, true, '0.19.0 之前的备份可导入');
  assert.deepStrictEqual(store.getGoals(), {});
  const bad = JSON.parse(text);
  bad.data.goals = [1, 2];
  assert.strictEqual(BACKUP.validate(JSON.stringify(bad)).ok, false, 'goals 应为对象');
});
t('周报：展示本周目标进度，达成时进亮点', () => {
  reset();
  weekDates(GW).forEach(d => seedDay(d, 1, mustIds(d)(1)));
  const goals = { [GW]: { id: 'g', type: 'achieve_days', target: 5, label: '5 天完成全部必做', emoji: '✅', setAt: 1 } };
  const g = REPORT.weeklyDigest({ records: store.getRecords(), grade: 1, goals }, GW);
  assert.deepStrictEqual([g.goal.label, g.goal.current, g.goal.target, g.goal.done], ['5 天完成全部必做', 7, 5, true]);
  assert(g.highlights.some(h => h.includes('本周目标')), JSON.stringify(g.highlights));
  const none = REPORT.weeklyDigest({ records: store.getRecords(), grade: 1 }, GW);
  assert.strictEqual(none.goal, null);
});

console.log('— 补打卡 —');
const MK = require('../utils/makeup');
const MT = '2026-10-21'; // 周三，"今天"
t('窗口：只能补昨天和前天；今天、未来、三天前都不行', () => {
  assert(MK.canMakeupDate('2026-10-20', MT));
  assert(MK.canMakeupDate('2026-10-19', MT));
  assert(!MK.canMakeupDate('2026-10-21', MT), '今天正常打卡，不算补');
  assert(!MK.canMakeupDate('2026-10-22', MT));
  assert(!MK.canMakeupDate('2026-10-18', MT));
});
t('save：补卡记录固定 1⭐、带补卡标记；窗口外拒绝', () => {
  reset();
  const ok = MK.save('2026-10-20', 'pe_rope', 100, '补上', MT, 1);
  assert.strictEqual(ok.ok, true, JSON.stringify(ok));
  const rec = store.getRecords().find(r => r.date === '2026-10-20');
  assert.deepStrictEqual([rec.taskId, rec.stars, rec.makeup, rec.value.n, rec.note], ['pe_rope', 1, true, 100, '补上']);
  assert(rec.makeupAt > 0);
  assert.strictEqual(MK.save('2026-10-18', 'pe_rope', 100, '', MT, 1).ok, false);
  assert.strictEqual(MK.save('2026-10-21', 'pe_rope', 100, '', MT, 1).ok, false);
});
t('每周最多补 2 天：同一天补多项不重复计数；跨周额度恢复', () => {
  reset();
  const base = new Date(MT + 'T10:00:00').getTime();
  assert.strictEqual(MK.remaining(store.getRecords(), MT), 2);
  assert.strictEqual(MK.save('2026-10-20', 'pe_rope', 100, '', MT, 1, base).ok, true);
  assert.strictEqual(MK.save('2026-10-20', 'chinese_read', 15, '', MT, 1, base).ok, true, '同一天第二项不额外占额度');
  assert.strictEqual(MK.remaining(store.getRecords(), MT), 1);
  assert.strictEqual(MK.save('2026-10-19', 'pe_rope', 100, '', MT, 1, base).ok, true);
  assert.strictEqual(MK.remaining(store.getRecords(), MT), 0);
  // 周四想补周三（新的一天）：本周额度已用完
  const thu = '2026-10-22';
  const over = MK.save('2026-10-21', 'pe_rope', 100, '', thu, 1, base + 86400000);
  assert.strictEqual(over.ok, false, '本周额度用完');
  assert.strictEqual(MK.save('2026-10-20', 'math_calc', 10, '', thu, 1, base + 86400000).ok, true, '已补过的那天还能再补别的项');
  // 下周一：额度恢复
  assert.strictEqual(MK.remaining(store.getRecords(), '2026-10-26'), 2);
});
t('补卡接上连击；补卡那天不拿"全部必做"+1 加成', () => {
  reset();
  seedDay('2026-10-19', 1, mustIds('2026-10-19')(1));
  seedDay('2026-10-21', 1, mustIds('2026-10-21')(1));
  assert.strictEqual(C.streaks(store.getRecords(), MT).current, 1, '断了一天');
  const before = C.totalStars(store.getRecords(), 1, []);
  mustIds('2026-10-20')(1).forEach(id => {
    const task = T.generateDailyTasks(1, '2026-10-20').find(x => x.id === id);
    assert.strictEqual(MK.save('2026-10-20', id, task.type === 'done' ? 1 : task.target, '', MT, 1).ok, true);
  });
  assert.strictEqual(C.streaks(store.getRecords(), MT).current, 3, '补卡接上连击');
  assert.strictEqual(C.totalStars(store.getRecords(), 1, []) - before, mustIds('2026-10-20')(1).length, '每项 1⭐，没有当日 +1');
});
t('当天按时完成全部必做，之后补一个选做任务：当日 +1 加成不丢；必做全靠补卡完成的那天才没有', () => {
  reset();
  seedDay('2026-10-20', 1, mustIds('2026-10-20')(1)); // 按时完成全部必做
  const base = C.totalStars(store.getRecords(), 1, []);
  const optional = T.generateDailyTasks(1, '2026-10-20').find(x => !x.must && x.type === 'done');
  assert.strictEqual(MK.save('2026-10-20', optional.id, 1, '', MT, 1).ok, true);
  assert.strictEqual(C.totalStars(store.getRecords(), 1, []) - base, 1, '补一个选做任务 = 它自己的 1⭐，当日 +1 仍在');
});
t('missingTasks：列出那天还没打卡的任务', () => {
  reset();
  seedDay('2026-10-20', 1, ['pe_rope']);
  const miss = MK.missingTasks(store.getRecords(), 1, '2026-10-20').map(t => t.id);
  assert(!miss.includes('pe_rope'));
  assert(miss.includes('chinese_read'));
  assert.strictEqual(miss.length, T.generateDailyTasks(1, '2026-10-20').length - 1);
});
t('补卡标记随同步往返保留', async () => {
  reset();
  const api = mockCloud();
  MK.save('2026-10-20', 'pe_rope', 100, '', MT, 1);
  await S.push(api);
  reset();
  await S.pull(api);
  const rec = store.getRecords()[0];
  assert.deepStrictEqual([rec.makeup, rec.makeupAt > 0], [true, true]);
});

console.log('— 计时打卡 —');
const TM = require('../utils/timer');
const MIN = 60 * 1000;
const N0 = 1761530400000; // 任意基准时刻
t('start / view：按开始时间计算，倒计时到目标，超时显示 +', () => {
  reset();
  const s = TM.start('chinese_reading_ext', '2026-10-27', 20, N0);
  assert.strictEqual(s.ok, true);
  let v = TM.view(TM.getActive(), N0 + 5 * MIN + 30 * 1000);
  assert.deepStrictEqual([v.minutes, v.reached, v.clock, v.overtime, v.pct], [5, false, '14:30', false, 28]);
  v = TM.view(TM.getActive(), N0 + 21 * MIN + 5 * 1000);
  assert.deepStrictEqual([v.minutes, v.reached, v.clock, v.overtime, v.pct], [21, true, '+01:05', true, 100]);
});
t('pause / resume：暂停的时间不算；重复暂停/继续无副作用', () => {
  reset();
  TM.start('pe_outdoor', '2026-10-27', 30, N0);
  TM.pause(N0 + 10 * MIN);
  TM.pause(N0 + 11 * MIN); // 重复暂停不改暂停起点
  assert.strictEqual(TM.view(TM.getActive(), N0 + 40 * MIN).minutes, 10, '暂停期间不走');
  assert.strictEqual(TM.view(TM.getActive(), N0 + 40 * MIN).paused, true);
  TM.resume(N0 + 40 * MIN);
  TM.resume(N0 + 41 * MIN); // 重复继续无副作用
  assert.strictEqual(TM.view(TM.getActive(), N0 + 45 * MIN).minutes, 15);
});
t('状态持久化：离开页面/锁屏后回来时间不丢；同时只允许一个计时', () => {
  reset();
  TM.start('chinese_write', '2026-10-27', 15, N0);
  assert.strictEqual(TM.getActive().taskId, 'chinese_write', '状态存在 store 里');
  const again = TM.start('chinese_write', '2026-10-27', 15, N0 + MIN);
  assert.strictEqual(again.ok, true, '同一任务再点开始：沿用原计时');
  assert.strictEqual(TM.getActive().startAt, N0);
  const other = TM.start('pe_outdoor', '2026-10-27', 30, N0 + MIN);
  assert.strictEqual(other.ok, false, '别的任务在计时时不能开新的');
  assert.strictEqual(other.active.taskId, 'chinese_write');
});
t('stop：返回整分钟并清除；不满 1 分钟为 0；忘了关最多记 180 分钟', () => {
  reset();
  TM.start('fun_hobby', '2026-10-27', 30, N0);
  const r1 = TM.stop(N0 + 12 * MIN + 59 * 1000);
  assert.deepStrictEqual([r1.minutes, r1.taskId, r1.date], [12, 'fun_hobby', '2026-10-27']);
  assert.strictEqual(TM.getActive(), null);
  TM.start('fun_hobby', '2026-10-27', 30, N0);
  assert.strictEqual(TM.stop(N0 + 40 * 1000).minutes, 0);
  TM.start('fun_hobby', '2026-10-27', 30, N0);
  assert.strictEqual(TM.stop(N0 + 10 * 60 * MIN).minutes, TM.CAP_MIN, '封顶');
  assert.strictEqual(TM.stop(N0), null, '没有计时时 stop 返回 null');
});
t('cancel 清除；isTimerTask 只认时长类任务', () => {
  reset();
  TM.start('pe_outdoor', '2026-10-27', 30, N0);
  TM.cancel();
  assert.strictEqual(TM.getActive(), null);
  assert(TM.isTimerTask('chinese_reading_ext'));
  assert(TM.isTimerTask('fun_screen'), '屏幕时间也能计时（保存仍需家长确认）');
  assert(!TM.isTimerTask('pe_rope'), '计数类不计时');
  assert(!TM.isTimerTask('habit_sleep'), '完成类不计时');
});

console.log('— 自定义任务的生效日期 —');
t('自定义任务从添加当天起出现，不追溯到过去；旧版没有 from 的照常每天出现', () => {
  reset();
  const custom = { id: 'custom_p', section: 'fun', name: '练钢琴', emoji: '🎹', type: 'duration', unit: '分钟', target: 20, from: '2026-10-20' };
  const legacy = { id: 'custom_old', section: 'fun', name: '围棋', emoji: '⚫', type: 'done', target: 1 };
  T.setOverrideProvider(() => ({ targets: {}, customs: [custom, legacy], updatedAt: 1 }));
  try {
    const has = (date, id) => T.generateDailyTasks(2, date).some(x => x.id === id);
    assert.strictEqual(has('2026-10-19', 'custom_p'), false, '添加前一天不出现');
    assert.strictEqual(has('2026-10-20', 'custom_p'), true, '添加当天出现');
    assert.strictEqual(has('2026-10-28', 'custom_p'), true);
    assert.strictEqual(has('2026-07-15', 'custom_p'), false, '假期模板同样不追溯');
    assert.strictEqual(has('2025-01-01', 'custom_old'), true, '旧版自定义任务不受影响');
    assert(T.getTaskDef('custom_p'), '任务定义仍可查（历史记录显示名称）');
  } finally {
    T.setOverrideProvider(null);
  }
});

console.log('— 学期成长报告 —');
const TERM = require('../utils/term');
t('回顾提醒：学期 / 假期刚结束的一周内提示看上一时段的报告；那段时间没打卡或超过一周不提示', () => {
  const recs = [{ date: '2027-01-10', taskId: 'pe_rope' }];
  assert.deepStrictEqual(TERM.recap(recs, '2027-01-23'), { label: '2026 学年第一学期', emoji: '📖', kind: 'term' });
  assert(TERM.recap(recs, '2027-01-29'), '放假第 7 天仍提示');
  assert.strictEqual(TERM.recap(recs, '2027-01-30'), null, '第 8 天不再提示');
  assert.strictEqual(TERM.recap(recs, '2027-01-20'), null, '学期没结束不提示');
  assert.strictEqual(TERM.recap([], '2027-01-23'), null, '上学期没打卡不提示');
  const holiday = [{ date: '2027-02-05', taskId: 'pe_rope' }];
  assert.deepStrictEqual(TERM.recap(holiday, '2027-02-22'), { label: '2027 寒假', emoji: '❄️', kind: 'holiday' }, '开学第一天回顾寒假');
});
t('periodAt：由校历推出学期与假期；暑假后是第一学期、寒假后是第二学期', () => {
  const a = TERM.periodAt('2026-09-15');
  assert.deepStrictEqual([a.kind, a.label, a.start, a.end], ['term', '2026 学年第一学期', '2026-09-01', '2027-01-22']);
  const b = TERM.periodAt('2026-03-10');
  assert.deepStrictEqual([b.kind, b.label, b.start, b.end], ['term', '2025 学年第二学期', '2026-02-28', '2026-06-30']);
  const c = TERM.periodAt('2026-07-15');
  assert.deepStrictEqual([c.kind, c.label, c.start, c.end], ['holiday', '2026 暑假', '2026-07-01', '2026-08-31']);
  const w = TERM.periodAt('2027-02-01');
  assert.deepStrictEqual([w.kind, w.label], ['holiday', '2027 寒假']);
  assert.strictEqual(a.approx, false);
});
t('校历之外按惯例推算并标记 approx', () => {
  const before = TERM.periodAt('2025-10-01');
  assert.deepStrictEqual([before.label, before.start, before.end, before.approx], ['2025 学年第一学期', '2025-09-01', '2026-02-01', true]);
  const after = TERM.periodAt('2027-10-01');
  assert.deepStrictEqual([after.label, after.start, after.approx], ['2027 学年第一学期', '2027-09-01', true]);
  assert(after.end > '2027-12-31', '学期末取次年 1 月底');
});
t('prev / next：在学期与假期之间前后翻', () => {
  const t1 = TERM.periodAt('2026-09-15');
  assert.strictEqual(TERM.prev(t1).label, '2026 暑假');
  assert.strictEqual(TERM.prev(TERM.prev(t1)).label, '2025 学年第二学期');
  assert.strictEqual(TERM.next(t1).label, '2027 寒假');
  assert.strictEqual(TERM.next(TERM.prev(t1)).label, t1.label);
});
t('termSummary：只统计本学期（进行中则到今天），累计量/连击/勋章/周目标/口算前后对比', () => {
  reset();
  const P0 = TERM.periodAt('2026-09-15'); // 2026-09-01 ~ 2027-01-22
  // 学期内连续 3 天全部必做 + 每天跳绳 100、阅读 20 分；学期外一天不算
  ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-10'].forEach(d => {
    seedDay(d, 1, mustIds(d)(1));
    C.upsertRecord(d, 'chinese_reading_ext', 30, 2, '');
  });
  seedDay('2026-08-20', 1, mustIds('2026-08-20')(1)); // 暑假，不属于本学期
  const ts = d => new Date(d + 'T10:00:00').getTime();
  const data = {
    records: store.getRecords(), grade: 1,
    badges: [{ id: 'streak_7', earnedAt: ts('2026-09-20') }, { id: 'first_checkin', earnedAt: ts('2026-08-20') }],
    goals: { '2026-08-31': { id: 'g', achievedAt: ts('2026-09-05') }, '2026-09-07': { id: 'h', achievedAt: 0 }, '2026-08-17': { id: 'old', achievedAt: ts('2026-08-20') } },
    drillSessions: [
      { date: '2026-09-02', total: 10, correct: 6, at: ts('2026-09-02') },
      { date: '2026-09-03', total: 10, correct: 7, at: ts('2026-09-03') },
      { date: '2026-10-20', total: 10, correct: 9, at: ts('2026-10-20') },
      { date: '2026-10-21', total: 10, correct: 10, at: ts('2026-10-21') },
    ],
    quizHistory: [{ subject: 'math', total: 10, correct: 9, label: '优秀', at: ts('2026-09-30') }],
    reviewLog: [{ date: '2026-09-05', total: 5, correct: 5 }, { date: '2026-08-01', total: 5, correct: 5 }],
  };
  const s = TERM.termSummary(data, P0, '2026-10-31');
  assert.strictEqual(s.label, '2026 学年第一学期');
  assert.strictEqual(s.inProgress, true);
  assert.strictEqual(s.to, '2026-10-31', '进行中只统计到今天');
  assert.deepStrictEqual([s.checkinDays, s.achievedDays, s.bestStreak], [4, 4, 3]);
  assert.strictEqual(s.totals.rope, 400);
  assert.strictEqual(s.totals.readingMinutes, 120);
  assert.strictEqual(s.totals.calc, 80);
  assert.deepStrictEqual(s.badges.map(b => b.id), ['streak_7']);
  assert.strictEqual(s.goalsAchieved, 1, '只算本学期内的周目标');
  assert.deepStrictEqual(s.drill, { count: 4, firstAccuracy: 65, lastAccuracy: 95 });
  assert.deepStrictEqual([s.quizCount, s.reviewDays], [1, 1]);
  assert(s.stars > 0);
  assert(s.highlights.length > 0 && s.highlights.length <= 4);
  assert(s.highlights.some(h => h.includes('口算正确率')), JSON.stringify(s.highlights));
});
t('termSummary：本学期各单元掌握与期末冲刺次数，学期外的小卷不算', () => {
  const P0 = TERM.periodAt('2026-09-15');
  const ts = d => new Date(d + 'T10:00:00').getTime();
  const data = {
    records: [], grade: 1,
    quizHistory: [
      { subject: 'math', total: 20, correct: 18, at: ts('2026-12-20'), sprint: true, units: [{ unit: 5, total: 10, correct: 10 }, { unit: 6, total: 10, correct: 8 }] },
      { subject: 'math', total: 5, correct: 2, at: ts('2026-10-10'), units: [{ unit: 6, total: 5, correct: 2 }] },
      { subject: 'english', total: 5, correct: 5, at: ts('2026-08-10'), units: [{ unit: 1, total: 5, correct: 5 }] }, // 暑假
    ],
  };
  const s = TERM.termSummary(data, P0, '2026-12-31');
  assert.strictEqual(s.sprintCount, 1);
  assert.deepStrictEqual(s.units.map(u => [u.subjectName + u.label, u.correct, u.total, u.status]), [
    ['数学第5单元', 10, 10, 'mastered'], ['数学第6单元', 10, 15, 'practice'],
  ]);
  assert.strictEqual(s.masteredUnits, 1);
  assert(s.highlights.some(h => h === '小卷里掌握了 1 个单元'), JSON.stringify(s.highlights));
  const empty = TERM.termSummary({ records: [], grade: 1 }, TERM.periodAt('2027-03-10'), '2026-10-31');
  assert.deepStrictEqual([empty.sprintCount, empty.units, empty.masteredUnits], [0, [], 0]);
});
t('termSummary：已结束的学期统计到学期末；没有数据也不报错', () => {
  reset();
  const P1 = TERM.periodAt('2026-03-10');
  const s = TERM.termSummary({ records: [], grade: 1 }, P1, '2026-10-31');
  assert.deepStrictEqual([s.inProgress, s.to, s.checkinDays, s.bestStreak, s.drill.count], [false, '2026-06-30', 0, 0, 0]);
  assert.deepStrictEqual(s.highlights, []);
  const future = TERM.termSummary({ records: [], grade: 1 }, TERM.periodAt('2027-03-10'), '2026-10-31');
  assert.strictEqual(future.notStarted, true, '还没开始的学期');
});

console.log('— 周报推送摘要（云函数共用）—');
const WB = require('../utils/week-brief');
t('cnToday：不论服务器时区，都按北京时间取日期', () => {
  assert.strictEqual(WB.cnToday(Date.UTC(2026, 9, 25, 16, 30)), '2026-10-26', 'UTC 周日 16:30 = 北京周一 00:30');
  assert.strictEqual(WB.cnToday(Date.UTC(2026, 9, 26, 0, 0)), '2026-10-26', '北京周一 08:00');
  assert.strictEqual(WB.lastWeekMonday('2026-10-26'), '2026-10-19');
});
t('brief：上周打卡/达成天数与星星，推送文案不超过 20 字', () => {
  reset();
  ['2026-10-19', '2026-10-20', '2026-10-21'].forEach(d => seedDay(d, 1, mustIds(d)(1)));
  seedDay('2026-10-23', 1, ['pe_rope']);
  seedDay('2026-10-26', 1, mustIds('2026-10-26')(1)); // 下周，不算
  const b = WB.brief(store.getRecords(), 1, '2026-10-19');
  assert.deepStrictEqual([b.checkinDays, b.achievedDays], [4, 3]);
  assert(b.stars > 0);
  assert(Array.from(b.text).length <= 20, b.text);
  assert(b.text.indexOf('打卡4天') > -1 && b.text.indexOf('达成3天') > -1, b.text);
});
t('brief：有本周练过、正确率不到 80% 的单元时推送带上「再练」，仍不超过 20 字', () => {
  reset();
  ['2026-10-19', '2026-10-20'].forEach(d => seedDay(d, 1, mustIds(d)(1)));
  const ts = d => new Date(d + 'T10:00:00').getTime();
  const quiz = [
    { subject: 'math', at: ts('2026-10-21'), units: [{ unit: 6, total: 5, correct: 2 }, { unit: 5, total: 5, correct: 4 }] },
    { subject: 'english', at: ts('2026-10-12'), units: [{ unit: 2, total: 5, correct: 0 }] }, // 上上周，不算
  ];
  const b = WB.brief(store.getRecords(), 1, '2026-10-19', quiz);
  assert.strictEqual(b.weakUnit, '数学第6单元');
  assert(b.text.indexOf('再练数学第6单元') > -1, b.text);
  assert(Array.from(b.text).length <= 20, b.text);
  // 与家长报告同一规则：周报"需关注"里提示的也是这个单元
  const g = REPORT.weeklyDigest({ records: store.getRecords(), grade: 1, quizHistory: quiz.map(q => ({ ...q, total: 10, correct: 6 })) }, '2026-10-19');
  assert(g.attention.some(a => a.indexOf('「' + b.weakUnit + '」') === 0), JSON.stringify(g.attention));
  const fin = WB.brief([], 1, '2026-10-19', [{ subject: 'math', at: ts('2026-10-21'), units: [{ unit: 90, total: 4, correct: 1 }] }]);
  assert.strictEqual(fin.weakUnit, '数学期末', '期末卷标签与 quiz-bank.unitLabel 一致');
  const none = WB.brief(store.getRecords(), 1, '2026-10-19');
  assert.strictEqual(none.weakUnit, null);
  assert(none.text.indexOf('再练') === -1);
});
// 云函数 lib 副本与 utils/ 一致由 scripts/sync-cloud-libs.js --check 与 check-arch.js R4 保证（run-all 都会跑）
t('最薄弱单元只有一套规则：周报推送、家长周报「需关注」、今日一练挑出的是同一个单元（正确率四舍五入到 80% 算掌握）', () => {
  const MASTERY = require('../utils/mastery');
  const DAILY = require('../utils/daily');
  const at = new Date('2026-10-21T10:00:00').getTime();
  const quiz = [{ subject: 'math', at, total: 260, correct: 202, units: [
    { unit: 4, total: 250, correct: 199 }, // 79.6% → 80%，算掌握，不是薄弱
    { unit: 6, total: 5, correct: 3 },     // 60%
    { unit: 7, total: 2, correct: 0 },     // 题少不下结论
  ] }];
  assert.strictEqual(MASTERY.weakest(quiz).unit, 6);
  assert.strictEqual(WB.weakUnit(quiz, '2026-10-19'), '数学第6单元');
  assert.strictEqual(DAILY.weakUnit(quiz).label, '数学第6单元');
  reset();
  ['2026-10-19', '2026-10-20'].forEach(d => seedDay(d, 1, mustIds(d)(1))); // 周报只在有打卡的周给「需关注」
  const g = REPORT.weeklyDigest({ records: store.getRecords(), grade: 1, quizHistory: quiz }, '2026-10-19');
  assert(g.attention.some(a => a.indexOf('「数学第6单元」') === 0), JSON.stringify(g.attention));
  assert.strictEqual(MASTERY.weakest([]), null);
});

console.log('— 存储：打卡记录按年分片 + 读缓存 + 写失败可见 —');
// 模拟 wx storage：存 JSON 字符串，记录每个键的读写次数；failKeys 中的键写入时抛错（模拟超 1MB）
function fakeWxBackend(failKeys) {
  const data = {};
  const stats = { gets: {}, sets: {} };
  return {
    data, stats,
    get(k) { stats.gets[k] = (stats.gets[k] || 0) + 1; return data[k] === undefined ? undefined : JSON.parse(data[k]); },
    set(k, v) {
      stats.sets[k] = (stats.sets[k] || 0) + 1;
      if ((failKeys || []).includes(k)) throw new Error('setStorageSync:fail exceed max size');
      data[k] = JSON.stringify(v);
    },
    remove(k) { delete data[k]; },
  };
}
const rec2 = (date, taskId, extra) => ({ id: date + '#' + taskId, date, taskId, value: { type: 'done', n: 1 }, stars: 2, note: '', updatedAt: 1, ...extra });
function withBackend(b, fn) {
  store.init(b);
  try { return fn(); } finally { store.init(); }
}
t('按年分片：跨年的记录写进各自的年键，读回来合在一起；不再写单一大键', () => {
  const b = fakeWxBackend();
  withBackend(b, () => {
    store.saveRecords([rec2('2025-12-31', 'pe_rope'), rec2('2026-01-01', 'pe_rope'), rec2('2026-10-05', 'math_calc')]);
    assert.deepStrictEqual(Object.keys(b.data).sort(), ['records_2025', 'records_2026', 'records_years']);
    assert.deepStrictEqual(JSON.parse(b.data.records_years), [2025, 2026]);
    assert.deepStrictEqual(store.getRecordsRaw().map(r => r.date), ['2025-12-31', '2026-01-01', '2026-10-05']);
  });
});
t('旧版单一 records 键：首次读取自动迁移到年分片并删除旧键', () => {
  const b = fakeWxBackend();
  b.data.records = JSON.stringify([rec2('2025-11-01', 'pe_rope'), rec2('2026-03-01', 'pe_rope')]);
  withBackend(b, () => {
    assert.strictEqual(store.getRecordsRaw().length, 2);
    assert.strictEqual(b.data.records, undefined, '旧键已删除');
    assert(b.data.records_2025 && b.data.records_2026);
    assert.strictEqual(store.getRecords().length, 2);
  });
});
t('只改了今年：保存时只重写今年的分片', () => {
  const b = fakeWxBackend();
  withBackend(b, () => {
    store.saveRecords([rec2('2025-05-01', 'pe_rope'), rec2('2026-05-01', 'pe_rope')]);
    b.stats.sets = {};
    const raw = store.getRecordsRaw();
    raw.push(rec2('2026-05-02', 'pe_rope'));
    store.saveRecords(raw);
    assert.deepStrictEqual(Object.keys(b.stats.sets), ['records_2026'], '去年的分片没有重写');
  });
});
t('读缓存：重复读取不再反序列化；改动返回的数组不影响缓存', () => {
  const b = fakeWxBackend();
  withBackend(b, () => {
    store.saveRecords([rec2('2026-05-01', 'pe_rope')]);
    store.init(Object.assign({}, b)); // 模拟重新打开小程序：缓存清空
    b.stats.gets = {};
    store.getRecordsRaw(); store.getRecordsRaw(); store.getRecords();
    assert.strictEqual(b.stats.gets.records_2026, 1, '同一分片只从存储读一次');
    const a = store.getRecordsRaw();
    a.push(rec2('2026-05-09', 'x'));
    a[0] = null;
    assert.strictEqual(store.getRecordsRaw().length, 1, '调用方改自己的副本不污染缓存');
    assert.strictEqual(store.getRecordsRaw()[0].taskId, 'pe_rope');
  });
});
t('一年真实规模：每个分片远小于微信 1MB 单键上限', () => {
  const b = fakeWxBackend();
  withBackend(b, () => {
    store.saveProfile({ role: 'child', grade: 5, onboarded: true });
    require('./perf-fixture').seedYear('2027-12-31', 3 * 365, 5);
    const sizes = Object.keys(b.data).filter(k => /^records_\d{4}$/.test(k)).map(k => b.data[k].length);
    assert(sizes.length >= 3, '三年数据分成至少 3 片');
    assert(Math.max(...sizes) < 700 * 1024, '最大分片 ' + Math.round(Math.max(...sizes) / 1024) + 'KB');
  });
});
t('回归：六年打卡历史下，累计星星第二次计算不再逐天重新生成任务清单（之前缓存 800 天，超过就每次全量重算）', () => {
  const b = fakeWxBackend();
  withBackend(b, () => {
    store.saveProfile({ role: 'child', grade: 3, onboarded: true });
    require('./perf-fixture').seedYear('2027-12-31', 6 * 365, 3);
    const recs = store.getRecords();
    const days = new Set(recs.map(r => r.date)).size;
    assert(days > 1500, '历史远超 800 天：' + days);
    // 与逐天生成清单、用 dayCompletion 判断的老算法结果一致
    const byDate = {};
    recs.forEach(r => { (byDate[r.date] = byDate[r.date] || []).push(r); });
    let expect = 0;
    Object.keys(byDate).forEach(d => {
      byDate[d].forEach(r => { expect += r.stars || 0; });
      if (C.dayCompletion(T.generateDailyTasks(3, d), byDate[d].filter(r => !r.makeup)).allMustDone) expect += 1;
    });
    assert.strictEqual(C.totalStars(recs, 3, [], {}), expect);
    const orig = CAL.holidayAt;
    let gen = 0;
    CAL.holidayAt = function () { gen++; return orig.apply(this, arguments); };
    try {
      assert.strictEqual(C.totalStars(recs, 3, [], {}), expect);
    } finally { CAL.holidayAt = orig; }
    assert.strictEqual(gen, 0, '第二次全部命中缓存，重新生成了 ' + gen + ' 天');
  });
});
t('备份转 SQLite（scripts/backup-to-sqlite.js）：各集合成表、记录带任务名、墓碑不进每日汇总；坏备份 / 已存在的文件报错', () => {
  const B2S = require('../scripts/backup-to-sqlite');
  let sqlite;
  try { sqlite = B2S.loadSqlite(); } catch (e) { console.log('    （本机 Node 没有 node:sqlite，跳过）'); return; }
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  reset();
  store.saveProfile({ role: 'child', grade: 1, nickname: '小豆', onboarded: true });
  const lego = { id: 'custom_lego', section: 'fun', name: '搭乐高', emoji: '🧱', type: 'done', unit: '次', target: 1, desc: '' };
  store.saveTaskOverrides({ targets: {}, customs: [lego] }); // 进备份
  C.upsertRecord('2026-11-17', 'chinese_read', 20, 3, '读了两遍');
  withOverrides({ targets: {}, customs: [lego] }, () => C.upsertRecord('2026-11-17', 'custom_lego', 1, 2, ''));
  C.upsertRecord('2026-11-18', 'math_calc', 30, 2, '');
  C.removeRecord('2026-11-18', 'math_calc'); // 墓碑
  store.saveFlashcards({ 'cn-g1-u1': { '天': { knownCount: 2, lastAt: 5 } } });
  const text = JSON.stringify(BACKUP.serialize());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b2s-'));
  const out = path.join(dir, 'daka.sqlite');
  const sum = B2S.convert(text, out);
  assert.strictEqual(sum.tables.records, 3);
  const db = new sqlite.DatabaseSync(out);
  try {
    const q = (sql, ...a) => db.prepare(sql).all(...a);
    assert.strictEqual(q("SELECT value FROM meta WHERE key = 'nickname'")[0].value, '小豆');
    const recs = q('SELECT date, task_id, task_name, value_type, value_n, stars, note, deleted FROM records ORDER BY date, task_id');
    assert.deepStrictEqual(recs.map(r => [r.task_id, r.task_name, r.deleted]), [['chinese_read', '课文朗读', 0], ['custom_lego', '搭乐高', 0], ['math_calc', '口算天天练', 1]]);
    assert.deepStrictEqual([recs[0].value_type, recs[0].value_n, recs[0].note], ['duration', 20, '读了两遍']);
    const daily = q('SELECT date, tasks, stars FROM daily_summary ORDER BY date');
    assert.deepStrictEqual(daily.map(d => [d.date, d.tasks, d.stars]), [['2026-11-17', 2, 5]], '墓碑不算');
    assert.deepStrictEqual(q('SELECT deck, card, known_count FROM flashcards').map(r => [r.deck, r.card, r.known_count]), [['cn-g1-u1', '天', 2]]);
    assert(JSON.parse(q("SELECT json FROM records WHERE task_id = 'chinese_read'")[0].json).value.n === 20, '每行保留原始 JSON');
  } finally { db.close(); }
  assert.throws(() => B2S.convert(text, out), /已存在/);
  B2S.convert(text, out, { force: true });
  assert.throws(() => B2S.convert('{"app":"x"}', path.join(dir, 'bad.sqlite')), /不是本项目的备份文件/);
  assert(!fs.existsSync(path.join(dir, 'bad.sqlite')), '坏备份不留下空文件');
  fs.rmSync(dir, { recursive: true, force: true });
});
t('写入失败（超限）不丢当前会话的数据，并记录错误供页面提示', () => {
  const b = fakeWxBackend(['records_2026']);
  withBackend(b, () => {
    assert.strictEqual(store.getStorageError(), null);
    store.saveRecords([rec2('2026-05-01', 'pe_rope')]);
    assert.strictEqual(store.getRecords().length, 1, '本次会话里还能读到');
    const err = store.getStorageError();
    assert(err && err.key === 'records_2026', JSON.stringify(err));
    assert(/exceed/.test(err.message));
  });
});
t('一键清空：分片与年索引一并删除', () => {
  const b = fakeWxBackend();
  withBackend(b, () => {
    store.saveRecords([rec2('2025-05-01', 'pe_rope'), rec2('2026-05-01', 'pe_rope')]);
    store.clearAll();
    assert.deepStrictEqual(Object.keys(b.data).filter(k => k.startsWith('records')), []);
    assert.deepStrictEqual(store.getRecordsRaw(), []);
  });
});

console.log('— 记忆卡 —');
const FC = require('../utils/flashcards');

t('牌库完整：15 个牌库（语文 8 + 英语 5 + 数学 2），卡面不重复、释义非空', () => {
  assert.strictEqual(FC.DECKS.length, 15);
  assert.strictEqual(FC.DECKS.filter(d => d.subject === 'math').length, 2);
  assert.strictEqual(FC.DECKS.filter(d => d.subject === 'chinese').length, 8);
  assert.strictEqual(FC.DECKS.filter(d => d.subject === 'english').length, 5);
  FC.DECKS.forEach(deck => {
    const fronts = deck.cards.map(c => c.front);
    assert.strictEqual(new Set(fronts).size, fronts.length, deck.id + ' 卡面不应重复');
    assert(deck.cards.length >= 4, deck.id + ' 至少 4 张卡');
    deck.cards.forEach(c => assert(c.front && c.back, deck.id + ' 卡内容非空'));
  });
});

t('拼音记忆卡：语文第 2/3/4 单元「音节 → 汉字」，每张都出自知识库试卷答案页；正面是拼音（不用大字号）', () => {
  ['cn-u2', 'cn-u3', 'cn-u4'].forEach((id, i) => {
    const deck = FC.getDeck(id);
    assert(deck, id);
    assert.deepStrictEqual([deck.subject, deck.unit, deck.kind], ['chinese', i + 2, 'pinyin']);
    assert(deck.cards.length >= 6, id + ' 至少 6 张');
    const kb = JSON.stringify(require('../content/exams/data/chinese-g1s1-u' + (i + 2) + '.json'));
    deck.cards.forEach(c => {
      assert(kb.includes(c.front), id + ' 拼音出自试卷：' + c.front);
      assert(c.back.split('').every(ch => kb.includes(ch)), id + ' 汉字出自试卷：' + c.back);
    });
  });
});
t('数学记忆卡：凑十搭档（9 张）与 20 以内数的组成（10 张），答案都和算式一致', () => {
  const ten = FC.getDeck('ma-ten');
  const comp = FC.getDeck('ma-u5');
  assert(ten && comp, '两个数学牌组');
  assert.deepStrictEqual([ten.subject, ten.cards.length, comp.subject, comp.cards.length], ['math', 9, 'math', 10]);
  ten.cards.forEach(c => { const a = Number(/^(\d+) /.exec(c.front)[1]); assert.strictEqual(a + Number(c.back), 10, c.front); });
  comp.cards.forEach(c => {
    const m = /^(\d+) 个十(?:和 (\d+) 个一)?/.exec(c.front);
    assert.strictEqual(Number(m[1]) * 10 + Number(m[2] || 0), Number(c.back), c.front);
  });
});
t('记忆卡汇总（纯函数，可传入孩子的进度）：每个牌组已掌握 / 总数 / 还没记住的卡', () => {
  const st = { 'en-u5': { eye: { knownCount: 2, lastAt: 1 }, ear: { knownCount: 1, lastAt: 1 } }, 'ma-ten': {} };
  const sum = FC.summary(st);
  assert.strictEqual(sum.decks.length, FC.DECKS.length);
  const u5 = sum.decks.find(d => d.id === 'en-u5');
  assert.deepStrictEqual([u5.mastered, u5.total], [1, 5]);
  assert.deepStrictEqual(u5.left, ['ear', 'nose', 'mouth', 'face'], '没记住的按牌组顺序列出');
  assert.strictEqual(sum.mastered, 1);
  assert.strictEqual(sum.total, FC.DECKS.reduce((s, d) => s + d.cards.length, 0));
  assert.strictEqual(sum.fullDecks, 0);
  const full = {}; full['en-u2'] = {}; FC.getDeck('en-u2').cards.forEach(c => { full['en-u2'][c.front] = { knownCount: 2, lastAt: 1 }; });
  assert.strictEqual(FC.summary(full).fullDecks, 1);
  assert.deepStrictEqual(FC.summary(null).mastered, 0);
});
t('勋章「天天练」：今日一练连续 7 天', () => {
  reset();
  const days = n => Array.from({ length: n }, (_, i) => D.addDays('2026-11-07', -i));
  days(6).forEach((date, i) => QZ.saveHistory({ subject: 'math', total: 5, correct: 5, label: '优秀', daily: true, date }));
  assert(!B.evaluate([], { grade: 1 }, '2026-11-07').find(b => b.id === 'daily_7'), '6 天不够');
  QZ.saveHistory({ subject: 'math', total: 5, correct: 5, label: '优秀', daily: true, date: '2026-11-01' });
  assert(B.evaluate([], { grade: 1 }, '2026-11-07').find(b => b.id === 'daily_7'), '连续 7 天');
  assert.strictEqual(C.BADGE_BONUS.daily_7, 10);
});
t('勋章「小小字典」：任意一个记忆卡牌组全部掌握', () => {
  reset();
  const deck = FC.getDeck('en-u2');
  deck.cards.slice(0, -1).forEach(c => { FC.markCard('en-u2', c.front, true, 1); FC.markCard('en-u2', c.front, true, 2); });
  assert(!B.evaluate([], { grade: 1 }).find(b => b.id === 'deck_master'), '还差一张');
  const last = deck.cards[deck.cards.length - 1].front;
  FC.markCard('en-u2', last, true, 3); FC.markCard('en-u2', last, true, 4);
  assert(B.evaluate([], { grade: 1 }).find(b => b.id === 'deck_master'));
  assert.strictEqual(C.BADGE_BONUS.deck_master, 10);
});
t('记忆卡间隔巩固：掌握后 3 天 / 7 天再出现一次，答对延后、忘了回到未掌握；连认 4 次后不再主动出现', () => {
  reset();
  const DAY = 24 * 3600 * 1000;
  const t0 = Date.UTC(2026, 10, 1);
  assert.strictEqual(FC.isDue({ knownCount: 1, lastAt: t0 }, t0), false, '未掌握的卡不算"到期巩固"');
  assert.strictEqual(FC.isDue({ knownCount: 2, lastAt: t0 }, t0 + 2 * DAY), false);
  assert.strictEqual(FC.isDue({ knownCount: 2, lastAt: t0 }, t0 + 3 * DAY), true, '掌握 3 天后到期');
  assert.strictEqual(FC.isDue({ knownCount: 3, lastAt: t0 }, t0 + 6 * DAY), false);
  assert.strictEqual(FC.isDue({ knownCount: 3, lastAt: t0 }, t0 + 7 * DAY), true, '第二次巩固隔 7 天');
  assert.strictEqual(FC.isDue({ knownCount: 4, lastAt: t0 }, t0 + 100 * DAY), false, '巩固两次后不再主动出现');
  // 组会话：未掌握 → 到期巩固 → 其余；牌组全部掌握且有到期的卡时，会话里先出到期的
  const deck = FC.getDeck('en-u5');
  deck.cards.forEach((c, i) => FC.markCard('en-u5', c.front, true, t0), FC);
  deck.cards.forEach(c => FC.markCard('en-u5', c.front, true, t0)); // 全部 knownCount = 2
  FC.markCard('en-u5', 'nose', true, t0 + 5 * DAY); // nose 已巩固过一次（3，最近才练）
  const s = FC.buildSession('en-u5', 2, seededRng(1), t0 + 4 * DAY);
  assert.deepStrictEqual(s.cards.map(c => c.front).sort(), ['eye', 'ear'].sort(), '最久没练且到期的先出');
  assert(s.cards.every(c => c.due), '标记为巩固卡');
  assert.strictEqual(FC.dueCount('en-u5', t0 + 4 * DAY), 4, '除 nose 外 4 张到期');
  // 巩固时忘了 → 回到未掌握
  FC.markCard('en-u5', 'eye', false, t0 + 4 * DAY);
  assert.strictEqual(FC.deckStats('en-u5').mastered, 4);
});
t('组会话：未掌握优先入选，已掌握仅兜底补齐，确定性', () => {
  reset();
  const deckId = 'en-u5'; // 5 张卡：eye/ear/nose/mouth/face
  FC.markCard(deckId, 'eye', true, 1);
  FC.markCard(deckId, 'eye', true, 2); // eye 已掌握
  FC.markCard(deckId, 'ear', true, 1); // ear 练过 1 次（未达标）
  // n=3 < 4 张未掌握 → 3 张全部是未掌握卡，已掌握的 eye 不出现
  const s1 = FC.buildSession(deckId, 3, seededRng(61));
  assert.strictEqual(s1.total, 3);
  assert(!s1.cards.find(c => c.front === 'eye'), '未掌握足够时，已掌握的卡不应入选');
  assert(!s1.cards.find(c => c.front === 'ear'), 'knownCount 最高的未达标卡优先级最低，n=3 时被裁掉');
  assert(s1.cards.find(c => c.front === 'nose') && s1.cards.find(c => c.front === 'face'), '从未练过的卡优先入选');
  // n=5 > 4 张未掌握 → 全部未掌握 + eye 兜底
  const s2 = FC.buildSession(deckId, 5, seededRng(61));
  assert.strictEqual(s2.cards.length, 5);
  assert(s2.cards.find(c => c.front === 'eye'), '未掌握不够时已掌握的兜底补齐');
  // 确定性：同种子同顺序
  const s3 = FC.buildSession(deckId, 5, seededRng(61));
  assert.deepStrictEqual(s2.cards.map(c => c.front), s3.cards.map(c => c.front), '同种子应一致');
});

t('掌握进度：认识 2 次达标，再练练清零', () => {
  reset();
  const s1 = FC.markCard('cn-u1', '天', true, 1);
  assert.strictEqual(s1.knownCount, 1);
  const s2 = FC.markCard('cn-u1', '天', true, 2);
  assert.strictEqual(s2.knownCount, 2);
  const st = FC.deckStats('cn-u1');
  assert.strictEqual(st.mastered, 1);
  const s3 = FC.markCard('cn-u1', '天', false, 3);
  assert.strictEqual(s3.knownCount, 0, '再练练清零');
  assert.strictEqual(FC.deckStats('cn-u1').mastered, 0);
});

t('牌组统计：total / mastered / unseen', () => {
  reset();
  FC.markCard('en-u3', 'pencil', true, 1);
  const st = FC.deckStats('en-u3');
  assert.strictEqual(st.total, 6);
  assert.strictEqual(st.mastered, 0); // 只认过 1 次，未达标
  assert.strictEqual(st.unseen, 5);
});

chain.then(() => {
  console.log('\n全部通过：' + passed + ' 项 ✓');
}).catch(e => {
  console.error('\n✗ 测试失败：' + ((e && e.message) || e));
  console.error(e && e.stack);
  process.exit(1);
});
