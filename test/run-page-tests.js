// 页面流程测试：node test/run-page-tests.js
// 用 test/page-harness.js 在 Node 里加载真实页面，按用户操作顺序调用页面方法，
// 校验 data、存储与界面反馈；家长/孩子联动走真实云函数 + 内存数据库。
// 不覆盖：WXML 渲染与样式（静态绑定检查见 scripts/check-pages.js）、真机录音、真实云环境。
const assert = require('assert');
const H = require('./page-harness');
const store = require('../utils/store');
const D = require('../utils/date');
const POEMS = require('../utils/poems');
const T = require('../utils/tasks');
const C = require('../utils/checkin');
const QZ = require('../utils/quiz');
const AR_ = require('../utils/arithmetic');
const SHOP = require('../utils/shop');
const cloud = require('../utils/cloud');

const { ui, load, CM } = H;
let passed = 0;
let chain = Promise.resolve();
function t(name, fn) {
  chain = chain.then(() => {
    reset();
    return Promise.resolve(fn()).then(() => { passed++; console.log('  ✓ ' + name); });
  });
}
function reset() {
  store.clearAll();
  CM.reset();
  H.resetUI();
  H.restoreNow();
  H.setToday(TEST_TODAY); // 固定在一个上学日：清单随星期变化（周末无跳绳、阅读加量），测试不能随运行日期变
  cloud.init(''); // 默认纯本地模式；需要云的用例自行 cloud.init('test-env')
}
const TEST_TODAY = '2026-10-28'; // 周三，学期中
const today = () => D.todayStr();
const child = (grade) => store.saveProfile({ role: 'child', grade: grade || 2, nickname: '小豆', onboarded: true });
const tap = data => ({ currentTarget: { dataset: data } });
const input = value => ({ detail: { value } });

console.log('— 引导 —');
t('孩子引导：没选年级不能完成；选好后建档并回首页', () => {
  const p = load('pages/onboarding/onboarding');
  p.pickRole(tap({ role: 'child' }));
  assert.strictEqual(p.data.step, 1);
  p.finish();
  assert.strictEqual(ui.toasts.pop(), '先选择年级哦');
  assert.strictEqual(store.getProfile(), null);
  p.pickGrade(tap({ grade: 3 }));
  p.onNickname(input('小豆'));
  p.finish();
  const prof = store.getProfile();
  assert.deepStrictEqual([prof.role, prof.grade, prof.nickname, prof.onboarded], ['child', 3, '小豆', true]);
  assert.strictEqual(ui.navs.pop(), 'tab:/pages/index/index');
});
t('家长引导：跳过年级，grade 为 0', () => {
  const p = load('pages/onboarding/onboarding');
  p.pickRole(tap({ role: 'parent' }));
  p.finish();
  assert.deepStrictEqual([store.getProfile().role, store.getProfile().grade], ['parent', 0]);
});

console.log('— 今日与打卡 —');
t('首页：清单含 4 项必做；选本周目标', () => {
  child(2);
  const home = load('pages/index/index');
  home.onShow();
  const tasks = home.data.sections.reduce((a, s) => a.concat(s.tasks), []);
  assert.strictEqual(tasks.filter(x => x.must).length, 4);
  assert.strictEqual(home.data.done, 0);
  assert.strictEqual(home.data.goal, null);
  ui.sheetPick = 3;
  home.onGoalTap();
  assert.strictEqual(ui.sheets[0].length, 4);
  assert.strictEqual(home.data.goal.label, '错题复习 3 天');
});
t('首页古诗任务卡：没打卡时显示「推荐背《…》」，打卡后不再显示', () => {
  child(1); // TEST_TODAY 周三，有古诗任务
  let home = load('pages/index/index');
  home.onShow();
  const poemCard = h => h.data.sections.reduce((a, s) => a.concat(s.tasks), []).find(x => x.id === 'chinese_poem');
  assert(poemCard(home), '周三有古诗任务');
  assert.strictEqual(poemCard(home).hint, '推荐背《咏鹅》');
  C.upsertRecord(today(), 'chinese_poem', 1, 3, '会背《咏鹅》');
  home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(poemCard(home).hint, '');
});
t('古诗：存在比今天更晚的打卡（设备时间回拨 / 导入备份）时，今天背过的仍显示已背、不能重复计数', () => {
  child(1);
  const first = POEMS.poems[0];
  C.upsertRecord(D.addDays(today(), 3), 'chinese_poem', 1, 3, '会背《' + first.title + '》');
  let p = load('pages/poems/poems');
  p.onLoad();
  assert.strictEqual(p.data.poems[0].doneToday, false, '今天还没背');
  p.onRecite(tap({ id: first.id }));
  p = load('pages/poems/poems');
  p.onLoad();
  assert.strictEqual(p.data.poems[0].doneToday, true, '重新进入仍显示今天已背');
  p.onRecite(tap({ id: first.id }));
  assert.strictEqual(C.getDayRecords(today()).find(r => r.taskId === 'chinese_poem').value.n, 1, '没有重复计数');
});
t('古诗温故：全都会背后，首页与古诗页推荐最久没背的一首', () => {
  child(1);
  const titles = POEMS.poems.map(p => p.title);
  C.upsertRecord(D.addDays(today(), -10), 'chinese_poem', titles.length, 3, titles.map(x => '会背《' + x + '》').join('、'));
  C.upsertRecord(D.addDays(today(), -2), 'chinese_poem', titles.length - 1, 3, titles.slice(1).map(x => '会背《' + x + '》').join('、'));
  const home = load('pages/index/index');
  home.onShow();
  const card = home.data.sections.reduce((a, s) => a.concat(s.tasks), []).find(x => x.id === 'chinese_poem');
  assert.strictEqual(card.hint, '温故《' + titles[0] + '》');
  const p = load('pages/poems/poems');
  p.onLoad();
  assert.strictEqual(p.data.pickId, POEMS.poems[0].id);
  assert.strictEqual(p.data.pickReview, true);
  assert.strictEqual(p.data.poems[0].lastAgo, '10 天前背过');
  assert.strictEqual(p.data.poems[1].lastAgo, '2 天前背过');
  p.onRecite(tap({ id: POEMS.poems[0].id }));
  assert.strictEqual(p.data.poems[0].lastAgo, '今天背过');
});
t('首页明天预告：必做全部完成后才显示', () => {
  child(1); // TEST_TODAY 周三
  let home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.tomorrow, '', '必做没做完不显示');
  T.mustTaskIds(1, today()).forEach(id => C.upsertRecord(today(), id, 1, 3, ''));
  home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.tomorrow, '明天周四 · 多了 ✍️写字练字');
});
t('首页回顾提醒：放寒假头一周提示看上学期报告，点进去学期报告停在上学期', () => {
  child(1);
  C.upsertRecord('2027-01-10', 'pe_rope', 100, 3, '');
  H.setToday('2027-01-24');
  const home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.recap.label, '2026 学年第一学期');
  home.goRecap();
  assert.strictEqual(ui.navs.pop(), '/pages/term/term?prev=1');
  const term = load('pages/term/term');
  term.onLoad({ prev: '1' });
  assert.strictEqual(term.data.s.label, '2026 学年第一学期', '直接看上学期');
  const plain = load('pages/term/term');
  plain.onLoad({});
  assert.strictEqual(plain.data.s.label, '2027 寒假', '不带参数仍看当前时段');
  H.setToday('2027-02-03');
  const later = load('pages/index/index');
  later.onShow();
  assert.strictEqual(later.data.recap, null, '过了一周不再提示');
});
t('任务打卡：保存记录、提示星星并返回', () => {
  child(2);
  const p = load('pages/task-detail/task-detail');
  p.onLoad({ taskId: 'pe_rope', date: today() });
  p.onStar(tap({ stars: 3 }));
  p.onSave();
  const rec = store.getRecords().find(r => r.taskId === 'pe_rope');
  assert.deepStrictEqual([rec.stars, rec.value.n], [3, T.generateDailyTasks(2, today()).find(x => x.id === 'pe_rope').target]);
  assert(ui.navs.includes('back'));
  // 第一次打卡拿到勋章：提示里星星和勋章都有（此前只显示勋章表情，看不到得了几颗星）
  assert.strictEqual(ui.toasts.pop(), '打卡成功 +3 ⭐，获得新勋章 🎉 第一次的勇气');
});
t('屏幕时间：家长不确认就不保存', () => {
  child(2);
  const p = load('pages/task-detail/task-detail');
  p.onLoad({ taskId: 'fun_screen', date: today() });
  ui.modalAnswer = false;
  p.onSave();
  assert.strictEqual(ui.modals.pop(), '请家长确认');
  assert.strictEqual(store.getRecords().length, 0);
  ui.modalAnswer = true;
  p.onSave();
  assert.strictEqual(store.getRecords().length, 1);
});
t('计时打卡：倒计时、到点只震一次、离开再回来不丢时间、结束填入分钟', () => {
  child(2);
  const N0 = new Date(today() + 'T16:00:00').getTime();
  H.setNow(N0);
  let p = load('pages/task-detail/task-detail');
  p.onLoad({ taskId: 'chinese_reading_ext', date: today() });
  p.onShow();
  assert.strictEqual(p.data.canTime, true);
  p.onTimerStart();
  H.setNow(N0 + 30 * 1000);
  p.onTimerStop();
  assert.strictEqual(ui.toasts.pop(), '还不到 1 分钟，再坚持一下');
  p.onHide();
  H.setNow(N0 + 25 * 60 * 1000); // 锁屏 25 分钟
  p = load('pages/task-detail/task-detail');
  p.onLoad({ taskId: 'chinese_reading_ext', date: today() });
  p.onShow();
  assert.strictEqual(p.data.timer.minutes, 25);
  assert.strictEqual(p.data.timer.clock, '+05:00');
  ui.interval();
  assert.strictEqual(ui.vibrates, 0, '回到页面时已过目标，不再震');
  const other = load('pages/task-detail/task-detail');
  other.onLoad({ taskId: 'pe_outdoor', date: today() });
  other.onShow();
  assert.strictEqual(other.data.timerBusy, '课外阅读');
  p.onTimerStop();
  assert.strictEqual(p.data.value, 25);
  p.onSave();
  assert.strictEqual(store.getRecords().find(r => r.taskId === 'chinese_reading_ext').value.n, 25);
});
t('计时：在页面上跑到目标时震动一次', () => {
  child(1);
  const N0 = new Date(today() + 'T16:00:00').getTime();
  H.setNow(N0);
  const p = load('pages/task-detail/task-detail');
  p.onLoad({ taskId: 'chinese_write', date: today() });
  p.onShow();
  p.onTimerStart();
  H.setNow(N0 + 9 * 60 * 1000); ui.interval();
  assert.strictEqual(ui.vibrates, 0);
  H.setNow(N0 + 10 * 60 * 1000); ui.interval();
  H.setNow(N0 + 11 * 60 * 1000); ui.interval();
  assert.strictEqual(ui.vibrates, 1);
});

console.log('— 补打卡 —');
t('日历：昨天出现补卡区；补卡要家长确认，记 1⭐ 并标「补」', () => {
  child(2);
  const y = D.addDays(today(), -1);
  const cal = load('pages/calendar/calendar');
  cal.onShow();
  cal.onPickDay(tap({ date: D.addDays(today(), -3) }));
  assert.strictEqual(cal.data.makeup, null, '三天前不能补');
  cal.onPickDay(tap({ date: y }));
  assert.strictEqual(cal.data.makeup.remaining, 2);
  cal.onMakeupTask(tap({ id: 'pe_rope' }));
  const url = ui.navs.pop();
  const q = Object.fromEntries(url.split('?')[1].split('&').map(kv => kv.split('=')));
  const p = load('pages/task-detail/task-detail');
  p.onLoad(q);
  ui.modalAnswer = false;
  p.onSave();
  assert.strictEqual(ui.modals.pop(), '请家长确认补打卡');
  assert.strictEqual(store.getRecords().length, 0, '家长没确认不保存');
  ui.modalAnswer = true;
  p.onSave();
  const rec = store.getRecords()[0];
  assert.deepStrictEqual([rec.date, rec.stars, rec.makeup], [y, 1, true]);
  cal.onPickDay(tap({ date: y }));
  assert(cal.data.dayRecords.some(r => r.makeup));
  assert.strictEqual(cal.data.makeup.remaining, 1);
});
t('日历：选中的那天显示当天练习（口算 / 小卷）；家长端读孩子同步过来的练习记录', () => {
  child(1);
  require('../utils/arithmetic').saveSession({ date: today(), level: 'add10', total: 20, correct: 19 });
  require('../utils/quiz').saveHistory({ subject: 'math', total: 10, correct: 9, label: '优秀' });
  let cal = load('pages/calendar/calendar');
  cal.onShow();
  assert.deepStrictEqual(cal.data.dayPractice.map(x => x.name + '｜' + x.detail), ['口算｜1 次 · 答对 19/20', '数学小卷｜优秀 · 答对 9/10']);
  cal.onPickDay(tap({ date: D.addDays(today(), -1) }));
  assert.deepStrictEqual(cal.data.dayPractice, []);
  const practice = { drill: store.getDrillHistory(), quiz: store.getQuizHistory() };
  store.clearAll();
  store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
  store.saveChildData({ role: 'child', grade: 1, nickname: '小豆' }, [], [], practice, null, null);
  cal = load('pages/calendar/calendar');
  cal.onShow();
  assert.strictEqual(cal.data.dayPractice.length, 2, '家长端也能看到孩子当天的练习');
});
t('日历：拿到勋章的那天格子带 🏅，单日明细列出勋章；家长端读孩子的勋章', () => {
  child(1);
  C.upsertRecord(today(), 'pe_rope', 100, 3, '');
  require('../utils/award').award(); // 第一次打卡 → 第一次的勇气
  let cal = load('pages/calendar/calendar');
  cal.onShow();
  assert(cal.data.grid.find(c => c.date === today()).badge, '今天的格子带标记');
  assert(!cal.data.grid.find(c => c.date === D.addDays(today(), -1) && c.badge), '别的天没有');
  assert.deepStrictEqual(cal.data.dayBadges.map(b => b.label), ['🎉 第一次的勇气']);
  cal.onPickDay(tap({ date: D.addDays(today(), -1) }));
  assert.deepStrictEqual(cal.data.dayBadges, []);
  const records = store.getRecordsRaw();
  const badges = store.getBadges();
  store.clearAll();
  store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
  store.saveChildData({ role: 'child', grade: 1 }, records, badges, null, null);
  cal = load('pages/calendar/calendar');
  cal.onShow();
  assert.strictEqual(cal.data.dayBadges.length, 1, '家长端也能看到');
});
t('补卡模式绕过日历直接打开：窗口外被拦下', () => {
  child(2);
  const p = load('pages/task-detail/task-detail');
  p.onLoad({ taskId: 'pe_rope', date: D.addDays(today(), -5), makeup: '1' });
  assert.strictEqual(ui.toasts.pop(), '只能补昨天或前天的打卡');
  assert(ui.navs.includes('back'));
});

console.log('— 练习 —');
t('口算挑战：全对 → 完成打卡并记会话', () => {
  child(1);
  const p = load('pages/math-drill/math-drill');
  p.onLoad();
  const total = p.data.total;
  for (let i = 0; i < total; i++) {
    String(p.data.problems[p.data.idx].answer).split('').forEach(d => p.onKey(tap({ d })));
    p.onConfirm();
  }
  assert.strictEqual(p.data.phase, 'done');
  assert.strictEqual(p.data.correctCount, total);
  p.onFinish();
  const rec = store.getRecords().find(r => r.taskId === 'math_calc');
  assert.deepStrictEqual([rec.value.n, rec.stars], [total, 3]);
  assert.strictEqual(store.getDrillHistory()[0].correct, total);
});
t('每周一卷：全对得「优秀」并记历史', () => {
  child(1);
  const p = load('pages/quiz/quiz');
  p.onLoad();
  p.onStart();
  while (p.data.phase === 'play') {
    const c = p.data.cards[p.data.idx];
    if (c.type === 'multi') {
      c.answerSet.forEach(i => p.onOption(tap({ index: i })));
      p.onMultiSubmit();
    } else {
      p.onOption(tap({ index: c.answerIndex }));
    }
  }
  assert.strictEqual(p.data.verdict.label, '优秀');
  assert.strictEqual(QZ.getHistory()[0].label, '优秀');
});
t('勋章当场发放并通知家长：做完普通小卷拿「小卷满分」、第一次兑换拿「第一次兑换」、记忆卡拿勋章也通知', () => {
  const cloudMod = require('../utils/cloud');
  const orig = cloudMod.notifyParents;
  const sent = [];
  cloudMod.notifyParents = (title, body) => { sent.push(title + '｜' + body); return Promise.resolve({ ok: true }); };
  try {
    child(1);
    const p = load('pages/quiz/quiz');
    p.onLoad();
    p.onStart();
    while (p.data.phase === 'play') {
      const c = p.data.cards[p.data.idx];
      if (c.type === 'multi') { c.answerSet.forEach(i => p.onOption(tap({ index: i }))); p.onMultiSubmit(); } else p.onOption(tap({ index: c.answerIndex }));
    }
    assert(store.getBadges().some(b => b.id === 'quiz_perfect'), '做完小卷当场发勋章：' + JSON.stringify(store.getBadges()));
    assert(sent.some(s => s.indexOf('「') > -1), '通知了家长：' + JSON.stringify(sent));
    assert.strictEqual(p.data.newBadge, '💯 满分小卷', '完成页告诉孩子拿到了什么勋章');
    p.onStart(); // 再做一张：没有新勋章时完成页不再显示
    assert.strictEqual(p.data.newBadge, '');
    store.saveBadges(store.getBadges().concat([{ id: 'streak_100', earnedAt: 1 }])); // 50⭐ 够换零食
    const shop = load('pages/shop/shop');
    shop.onLoad({});
    ui.modalAnswer = true;
    ui.toasts.length = 0;
    shop.onRedeem(tap({ id: 'r-snack' }));
    assert(store.getBadges().some(b => b.id === 'first_redeem'), '兑换后当场发「第一次兑换」');
    assert.strictEqual(ui.toasts.pop(), '兑换成功！找爸妈领取 🎉，获得新勋章 🛍️ 兑换初体验');
    shop.onRedeem(tap({ id: 'r-snack' }));
    assert.strictEqual(ui.toasts.pop(), '兑换成功！找爸妈领取 🎉', '没有新勋章时只有原提示');
  } finally {
    cloudMod.notifyParents = orig;
  }
});
t('首次使用引导：首页弹 3 步卡片，下一步 / 跳过都会记住，「我的」可重看', () => {
  store.saveProfile({ role: 'child', grade: 1, nickname: '小豆', onboarded: true, createdAt: Date.now() });
  let home = load('pages/index/index');
  home.onShow();
  assert.deepStrictEqual([home.data.guide.step, home.data.guide.total], [1, 3]);
  home.onGuideNext();
  home.onGuideNext();
  assert.strictEqual(home.data.guide.last, true);
  home.onGuideNext(); // 最后一步的「开始使用」
  assert.strictEqual(home.data.guide, null);
  assert.strictEqual(store.getProfile().guideSeen, true);
  home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.guide, null, '再进首页不再弹');
  const me = load('pages/profile/profile');
  me.onShow();
  me.onReplayGuide();
  assert.strictEqual(store.getProfile().guideSeen, false);
  assert.strictEqual(ui.navs.pop(), 'tab:/pages/index/index');
  home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.guide.step, 1, '重看引导');
  home.onGuideSkip();
  assert.strictEqual(store.getProfile().guideSeen, true, '跳过也记住');
});
t('家长端：成长页小卷入口读孩子的小卷历史；报告里不显示家长手机上算不准的「可用积分」', () => {
  child(1);
  QZ.saveHistory({ subject: 'chinese', total: 10, correct: 9, label: '优秀', units: [{ unit: 4, total: 10, correct: 9 }] });
  QZ.markResult(QZ.poolFor('chinese').find(q => q.unit === 4), false);
  const hist = QZ.getHistory();
  const wrong = { math: [], quiz: store.getQuizWrong() };
  store.clearAll();
  store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
  store.saveChildData({ role: 'child', grade: 1, nickname: '小豆' }, [], [], { drill: [], quiz: hist, review: [], goals: {} }, wrong);
  const g = load('pages/growth/growth');
  g.onShow();
  assert.strictEqual(g.data.quizHint, '上次语文小卷「优秀」 · 错题 1 题');
  const rp = load('pages/report/report');
  rp.onLoad();
  assert.strictEqual(rp.data.role, 'parent');
});
t('家长端：孩子的自定义任务在日历里显示任务名（不是 custom_xxx），家长首页清单总数与孩子一致', () => {
  const CTX = require('../utils/context');
  T.setOverrideProvider(() => CTX.taskOverrides()); // 与 app.js 一致：家长端读孩子的任务覆盖
  try {
    const overrides = { targets: {}, customs: [{ id: 'custom_p1', name: '练钢琴', emoji: '🎹', type: 'done', unit: '', target: 1 }], updatedAt: 5 };
    child(1);
    store.saveTaskOverrides(overrides);
    const childTotal = T.generateDailyTasks(1, today()).length;
    C.upsertRecord(today(), 'custom_p1', 1, 3, '');
    const records = store.getRecordsRaw();
    store.clearAll();
    store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
    store.saveChildData({ role: 'child', grade: 1, nickname: '小豆' }, records, [], null, null, overrides);
    const cal = load('pages/calendar/calendar');
    cal.onShow();
    cal.loadDay(today());
    const row = cal.data.dayRecords.find(x => x.id === today() + '#custom_p1');
    assert.deepStrictEqual([row.name, row.emoji], ['练钢琴', '🎹']);
    assert.strictEqual(T.generateDailyTasks(1, today()).length, childTotal, '家长端清单里也有这项自定义任务');
    assert.deepStrictEqual(store.getTaskOverrides(), { targets: {}, customs: [] }, '家长自己的任务覆盖不受影响');
  } finally {
    T.setOverrideProvider(null);
  }
});
t('记忆卡：一组练完检查勋章——把一个牌组全部认识两遍拿到「小小字典」；成长页显示记忆卡掌握数', () => {
  child(1);
  const FC = require('../utils/flashcards');
  const p = load('pages/flashcards/flashcards');
  p.onLoad();
  assert(p.data.groups.some(g => g.key === 'math' && g.decks.length === 2), '数学牌组出现在牌库列表');
  for (let round = 0; round < 2; round++) {
    p.onStart(tap({ id: 'en-u2' }));
    while (p.data.phase === 'play') { p.onFlip(); p.onMark(tap({ known: '1' })); }
  }
  assert.strictEqual(FC.deckStats('en-u2').mastered, 4);
  assert(store.getBadges().some(b => b.id === 'deck_master'), '拿到勋章');
  assert.strictEqual(p.data.newBadge, '📖 小小字典');
  const g = load('pages/growth/growth');
  g.onShow();
  const total = FC.DECKS.reduce((s, d) => s + d.cards.length, 0);
  assert.strictEqual(g.data.flashLine, '记忆卡已掌握 4/' + total + ' 张 · 1 个牌组全部记住');
});
t('家长报告：记忆卡进度（读孩子同步过来的进度），列出各牌组还没记住的字词', () => {
  child(1);
  const FC = require('../utils/flashcards');
  FC.markCard('en-u5', 'eye', true, 1); FC.markCard('en-u5', 'eye', true, 2);
  const cards = store.getFlashcards();
  store.clearAll();
  store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
  store.saveChildData({ role: 'child', grade: 1, nickname: '小豆' }, [], [], { drill: [], quiz: [], review: [], goals: {}, cards }, null);
  const rp = load('pages/report/report');
  rp.onLoad();
  const row = rp.data.flashRows.find(x => x.id === 'en-u5');
  assert.deepStrictEqual([row.text, row.left], ['1/5', '还没记住：ear、nose、mouth、face']);
  assert(/^记忆卡已掌握 1\/\d+ 张$/.test(rp.data.flashLine), rp.data.flashLine);
  const untouched = rp.data.flashRows.find(x => x.id === 'cn-u1');
  assert.strictEqual(untouched.left, '还没开始练', '一张都没练过的牌组不列一长串');
});
t('今日一练连续天数：孩子首页卡片显示连续天数；家长首页显示孩子今天练没练；周报练习概况带上今日一练与记忆卡', () => {
  child(1);
  [1, 2].forEach(i => QZ.saveHistory({ subject: 'math', total: 5, correct: 5, label: '优秀', daily: true, date: D.addDays(today(), -i) }));
  let home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.daily.streakText, '已连续 2 天，今天接着练');
  QZ.saveHistory({ subject: 'chinese', total: 5, correct: 5, label: '优秀', daily: true, date: today() });
  home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.daily.streakText, '已连续 3 天');
  const hist = QZ.getHistory();
  store.clearAll();
  store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
  store.saveChildData({ role: 'child', grade: 1, nickname: '小豆' }, [], [], { drill: [], quiz: hist, review: [], goals: {}, cards: {} }, null);
  cloud.init('test-env'); // 家长首页需要云（未开通时只显示开通提示）
  CM.setOpenid('parent1');
  home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.childDaily, '🎯 今日一练：今天已练 · 连续 3 天');
  const rp = load('pages/report/report');
  rp.setData({ weekMonday: D.mondayOf(today()) });
  rp.refresh();
  assert(/🎯 今日一练 \d 天/.test(rp.data.week.practiceLine) && /🃏 记住 \d+ 张/.test(rp.data.week.practiceLine), rp.data.week.practiceLine);
});
t('记忆卡牌库列表显示「待巩固」张数；巩固卡在练习时标出来', () => {
  child(1);
  const FC = require('../utils/flashcards');
  const long = Date.now() - 10 * 24 * 3600 * 1000;
  FC.getDeck('en-u5').cards.forEach(c => { FC.markCard('en-u5', c.front, true, long); FC.markCard('en-u5', c.front, true, long); });
  const p = load('pages/flashcards/flashcards');
  p.onLoad();
  const deck = p.data.groups.find(g => g.key === 'english').decks.find(d => d.id === 'en-u5');
  assert.deepStrictEqual([deck.mastered, deck.due], [5, 5]);
  p.onStart(tap({ id: 'en-u5' }));
  assert(p.data.cards.every(c => c.due), '全部是巩固卡');
});
t('大字模式：「我的」里打开后，首页、小卷、复习、记忆卡、口算页都带上 big 样式；关掉恢复', () => {
  child(1);
  const me = load('pages/profile/profile');
  me.onShow();
  assert.strictEqual(me.data.bigFont, false);
  me.onToggleBigFont();
  assert.strictEqual(me.data.bigFont, true);
  const pages = {
    index: p => p.onShow(), quiz: p => p.onLoad({}), review: p => p.onLoad({}),
    flashcards: p => p.onLoad(), 'math-drill': p => p.onLoad(),
  };
  Object.keys(pages).forEach(name => {
    const p = load('pages/' + name + '/' + name);
    pages[name](p);
    assert.strictEqual(p.data.big, true, name + ' 应为大字');
  });
  me.onToggleBigFont();
  const q = load('pages/quiz/quiz');
  q.onLoad({});
  assert.strictEqual(q.data.big, false);
});
t('成长页进步曲线：近 8 周柱状图（家长端读孩子的数据）', () => {
  child(1);
  C.upsertRecord(today(), 'pe_rope', 100, 3, '');
  const g = load('pages/growth/growth');
  g.onShow();
  assert.strictEqual(g.data.trend.length, 8);
  assert.strictEqual(g.data.trend[7].stars, 3);
  assert.strictEqual(g.data.trend[7].starPct, 100);
  assert.strictEqual(g.data.trendLine, '近 8 周共 3 ⭐');
});
t('错题本筛选：按科目、只看今天到期的，两个条件可叠加；清空和导出仍针对全部', () => {
  child(1);
  const yest = D.addDays(today(), -1); // 昨天答错 → 今天到期
  const old = D.addDays(today(), -10);
  const pool = s => QZ.poolFor(s);
  QZ.markResult(pool('math').find(q => q.id === 'math-u6-a3-1'), false, yest);   // 到期
  QZ.markResult(pool('math').find(q => q.id === 'math-u6-a3-2'), false, today()); // 今天才错，明天到期
  QZ.markResult(pool('chinese').find(q => q.unit === 4), false, yest);             // 到期
  AR_.markResult({ kind: 'result', a: 9, op: '+', b: 6, c: null, answer: 15, id: '9+6=' }, false, 'add20carry', yest);
  const wb = load('pages/wrong-book/wrong-book');
  wb.onShow();
  const names = () => wb.data.quizGroups.map(g => g.name + g.items.length);
  assert.deepStrictEqual(wb.data.filters, { subject: '', dueOnly: false });
  assert.deepStrictEqual(wb.data.subjectOptions.map(o => o.key), ['', 'math', 'chinese', 'english']);
  assert.deepStrictEqual(names(), ['数学 · 第6单元2', '语文 · 第4单元1']);
  assert.strictEqual(wb.data.mathGroups.length, 1);
  wb.onFilterSubject(tap({ key: 'chinese' }));
  assert.deepStrictEqual(names(), ['语文 · 第4单元1']);
  assert.strictEqual(wb.data.mathGroups.length, 0, '口算属于数学：选语文时不显示');
  wb.onFilterSubject(tap({ key: 'math' }));
  assert.strictEqual(wb.data.mathGroups.length, 1);
  assert.deepStrictEqual(names(), ['数学 · 第6单元2']);
  wb.onToggleDue();
  assert.strictEqual(wb.data.filters.dueOnly, true);
  assert.deepStrictEqual(names(), ['数学 · 第6单元1'], '只看到期：今天才错的那题不算');
  wb.onFilterSubject(tap({ key: '' }));
  assert.deepStrictEqual(names(), ['数学 · 第6单元1', '语文 · 第4单元1']);
  assert.strictEqual(wb.data.shown, 3, '筛选后可见 3 题（口算 1 + 小卷 2）');
  assert.strictEqual(wb.data.mathCount + wb.data.quizCount, 4, '总数不受筛选影响');
  wb.onToggleDue();
  assert.strictEqual(wb.data.shown, 4);
  // 筛选结果为空时有提示文案，不是一片空白
  wb.onFilterSubject(tap({ key: 'english' }));
  assert.strictEqual(wb.data.shown, 0);
  assert.strictEqual(wb.data.emptyHint, '这个条件下没有错题');
  wb.onFilterSubject(tap({ key: '' }));
  assert.strictEqual(wb.data.emptyHint, '');
});
t('错题本：显示「已攻克 N 题」和最近攻克的题；没有时不显示', () => {
  child(1);
  let wb = load('pages/wrong-book/wrong-book');
  wb.onShow();
  assert.deepStrictEqual([wb.data.conqueredCount, wb.data.conquered.length], [0, 0]);
  const RV = require('../utils/review');
  RV.addConquered({ source: 'math', key: '9+6=', text: '9 + 6 = ?', tag: '口算' }, today());
  wb = load('pages/wrong-book/wrong-book');
  wb.onShow();
  assert.strictEqual(wb.data.conqueredCount, 1);
  assert.strictEqual(wb.data.conquered[0].text, '9 + 6 = ?');
});
t('错题本导出：孩子端与家长端都能复制成文字，没有错题时提示', () => {
  child(1);
  let wb = load('pages/wrong-book/wrong-book');
  wb.onShow();
  wb.onExport();
  assert.strictEqual(ui.toasts.pop(), '还没有错题，不用导出哦');
  QZ.markResult(QZ.poolFor('math').find(q => q.id === 'math-u6-a3-1'), false);
  wb.onShow();
  wb.onExport();
  assert(/^小豆的错题本（\d{4}-\d{2}-\d{2}）：口算 0 题 · 小卷 1 题/.test(ui.clipboard), ui.clipboard);
  assert(/已复制/.test(ui.toasts.pop()));
  // 家长端：读孩子缓存，同样可以导出（家长拿去打印）
  const wrong = { math: [], quiz: store.getQuizWrong() };
  store.clearAll();
  store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
  store.saveChildData({ role: 'child', grade: 1, nickname: '小豆' }, [], [], null, wrong);
  wb = load('pages/wrong-book/wrong-book');
  wb.onShow();
  ui.clipboard = '';
  wb.onExport();
  assert(/^小豆的错题本/.test(ui.clipboard), '家长端导出的是孩子的错题：' + ui.clipboard);
});
t('首次使用引导：看到第 2 步时切到后台再回来，接着第 2 步（不从头开始）', () => {
  store.saveProfile({ role: 'child', grade: 1, nickname: '小豆', onboarded: true, createdAt: Date.now() });
  const home = load('pages/index/index');
  home.onShow();
  home.onGuideNext();
  assert.strictEqual(home.data.guide.step, 2);
  home.onShow(); // 小程序切回前台
  assert.strictEqual(home.data.guide.step, 2, '停留在第 2 步');
});
t('云端自检失败提示里的云函数数量与 cloudfunctions/ 目录一致', () => {
  const fs = require('fs');
  const n = fs.readdirSync('cloudfunctions', { withFileTypes: true }).filter(e => e.isDirectory()).length;
  const src = fs.readFileSync('pages/profile/profile.js', 'utf8');
  const m = /(\d+) 个云函数/.exec(src);
  assert(m, '提示里写了云函数数量');
  assert.strictEqual(Number(m[1]), n);
});
t('每周一卷：单元筛选显示「期末」，选中后只出期末卷的题', () => {
  child(1);
  const p = load('pages/quiz/quiz');
  p.onLoad();
  p.onPick(tap({ key: 'math' }));
  const last = p.data.units[p.data.units.length - 1];
  assert.deepStrictEqual(last, { value: 90, label: '期末' });
  assert.strictEqual(p.data.units[0].label, '第2单元');
  p.onPickUnit(tap({ unit: 90 }));
  p.onStart();
  assert(p.data.cards.length > 0);
  p.data.cards.forEach(c => assert.strictEqual(c.unit, 90, c.id));
});
t('小卷历史按单元记下答题数；家长报告显示各单元掌握情况', () => {
  child(1);
  const p = load('pages/quiz/quiz');
  p.onLoad();
  p.onPick(tap({ key: 'math' }));
  p.onPickUnit(tap({ unit: 5 }));
  p.onStart();
  while (p.data.phase === 'play') {
    const c = p.data.cards[p.data.idx];
    if (c.type === 'multi') {
      c.answerSet.forEach(i => p.onOption(tap({ index: i })));
      p.onMultiSubmit();
    } else {
      p.onOption(tap({ index: (c.answerIndex + 1) % c.options.length })); // 全部答错
    }
  }
  const h = QZ.getHistory()[0];
  assert.deepStrictEqual(h.units, [{ unit: 5, total: h.total, correct: h.correct }]);
  // 家长端：读孩子同步过来的缓存
  const childPractice = { drill: [], quiz: QZ.getHistory(), review: [], goals: {} };
  const childWrong = { math: [], quiz: store.getQuizWrong() };
  store.clearAll();
  store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
  store.saveChildData({ role: 'child', grade: 1, nickname: '小豆' }, [], [], childPractice, childWrong);
  const rp = load('pages/report/report');
  rp.onLoad();
  const row = rp.data.mastery.find(x => x.name === '数学第5单元');
  assert(row, JSON.stringify(rp.data.mastery));
  assert.strictEqual(row.status, 'practice');
  assert.strictEqual(row.text, h.correct + '/' + h.total + ' · ' + row.rate + '%');
  assert(row.wrongOpen > 0, '带上错题本未销账题数');
  assert.strictEqual(rp.data.masteryLine, '1 个单元需要再练');
});
t('今日一练：首页卡片 → 11 题混合练习（含 3 张记忆卡）→ 记入历史，卡片变已完成；一年级以外不显示', () => {
  child(1);
  let home = load('pages/index/index');
  home.onShow();
  assert.deepStrictEqual(home.data.daily, { done: false, streakText: '', title: '今日一练', desc: '3 题口算 + 5 题小卷 + 3 张记忆卡，约 4 分钟' });
  home.goDaily();
  assert.strictEqual(ui.navs.pop(), '/pages/review/review?mode=today');
  const p = load('pages/review/review');
  p.onLoad({ mode: 'today' });
  assert.deepStrictEqual([p.data.phase, p.data.total, p.data.mode], ['play', 11, 'today']);
  const FC = require('../utils/flashcards');
  while (p.data.phase === 'play') {
    const c = p.data.cards[p.data.idx];
    if (c.source === 'flash') {
      p.onFlash(tap({ known: true }));
      assert.strictEqual(p.data.feedback, '', '没翻面不能自评');
      p.onFlip();
      p.onFlash(tap({ known: true }));
    } else if (c.source === 'math') { String(c.problem.answer).split('').forEach(d => p.onKey(tap({ d }))); p.onConfirm(); }
    else if (c.type === 'multi') { c.answerSet.forEach(i => p.onOption(tap({ index: i }))); p.onMultiSubmit(); }
    else p.onOption(tap({ index: c.answerIndex }));
  }
  assert.strictEqual(p.data.phase, 'done');
  assert.strictEqual(p.data.correctCount, 11);
  const deck = p.data.cards.find(c => c.source === 'flash').deckId;
  assert.strictEqual(FC.deckStats(deck).total - FC.deckStats(deck).unseen >= 3, true, '记忆卡进度已记录');
  assert.strictEqual(AR_.getSessions().length >= 1, true, '口算会话已记录');
  const hist = QZ.getHistory();
  assert(hist.length >= 1 && hist.every(h => h.daily && h.date === today() && h.units.length), JSON.stringify(hist));
  assert.strictEqual(hist.reduce((s, h) => s + h.total, 0), 5);
  assert.strictEqual(require('../utils/review').reviewedToday(today()), false, '今日一练不算错题复习，不影响「错题克星」');
  home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.daily.done, true);
  child(3);
  home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.daily, null, '题库是一年级内容，其他年级不显示');
});
t('任务管理：家长改冲刺窗口，首页倒计时按新窗口显示；选「关闭」则不再出现', () => withOverrides(() => {
  H.setToday('2026-12-28'); // 距寒假 26 天
  child(1);
  let home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.exam, null, '默认 21 天，26 天前不显示');
  const tm = load('pages/tasks-manage/tasks-manage');
  tm.onLoad();
  assert.strictEqual(tm.data.sprintDays, 21);
  assert.deepStrictEqual(tm.data.sprintOptions.map(o => [o.days, o.label]), [[14, '14 天'], [21, '21 天'], [28, '28 天'], [0, '关闭']]);
  tm.onSprintDays(tap({ days: 28 }));
  assert.strictEqual(store.getTaskOverrides().sprintDays, 28);
  assert.strictEqual(tm.data.sprintDays, 28);
  home = load('pages/index/index');
  home.onShow();
  assert.deepStrictEqual([home.data.exam.title, home.data.exam.emoji, home.data.exam.done], ['距离寒假还有 26 天', '❄️', false]);
  tm.onSprintDays(tap({ days: 0 }));
  assert.strictEqual(store.getTaskOverrides().sprintDays, 0);
  home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.exam, null);
  assert.strictEqual(tm.data.sprintDays, 0);
}));
t('期末倒计时：一年级寒假前首页出倒计时卡，做完冲刺卷自动完成「期末冲刺」打卡', () => {
  H.setToday('2027-01-12');
  child(1);
  let home = load('pages/index/index');
  home.onShow();
  assert.deepStrictEqual([home.data.exam.title, home.data.exam.emoji, home.data.exam.done], ['距离寒假还有 11 天', '❄️', false]);
  assert.strictEqual(home.data.exam.subjectName, '数学');
  home.goSprint();
  assert.strictEqual(ui.navs.pop(), '/pages/quiz/quiz?mode=sprint');
  const p = load('pages/quiz/quiz');
  p.onLoad({ mode: 'sprint' });
  assert.deepStrictEqual([p.data.mode, p.data.phase], ['sprint', 'play']);
  while (p.data.phase === 'play') {
    const c = p.data.cards[p.data.idx];
    if (c.type === 'multi') { c.answerSet.forEach(i => p.onOption(tap({ index: i }))); p.onMultiSubmit(); } else p.onOption(tap({ index: c.answerIndex }));
  }
  const rec = store.getRecords().find(r => r.taskId === 'exam_sprint');
  assert(rec, '冲刺卷完成后打卡');
  assert.strictEqual(rec.stars, 3, '全对 3 星');
  home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.exam.done, true);
  assert.strictEqual(home.data.exam.subjectName, '语文', '数学冲刺过，下次轮到语文');
  const next = load('pages/quiz/quiz');
  next.onLoad({ mode: 'sprint' });
  assert.strictEqual(next.data.selected, 'chinese', '冲刺卷三科轮流，不再永远是数学');
  H.setToday('2026-11-10');
  home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.exam, null, '窗口外不显示');
});
t('期末复习计划：首页列出今天的单元，点进去直达该单元小卷，做完打勾且当天清单不变', () => {
  H.setToday('2027-01-02');
  child(1);
  let home = load('pages/index/index');
  home.onShow();
  const names = home.data.exam.plan.today.map(u => u.name);
  assert.deepStrictEqual(names, ['数学第2单元', '语文第1单元']);
  home.goPlanUnit(tap({ subject: 'math', unit: 2 }));
  assert.strictEqual(ui.navs.pop(), '/pages/quiz/quiz?subject=math&unit=2');
  const p = load('pages/quiz/quiz');
  p.onLoad({ subject: 'math', unit: '2' });
  while (p.data.phase === 'play') {
    const c = p.data.cards[p.data.idx];
    if (c.type === 'multi') { c.answerSet.forEach(i => p.onOption(tap({ index: i }))); p.onMultiSubmit(); } else p.onOption(tap({ index: c.answerIndex }));
  }
  home = load('pages/index/index');
  home.onShow();
  assert.deepStrictEqual(home.data.exam.plan.today.map(u => [u.name, u.done]), [['数学第2单元', true], ['语文第1单元', false]]);
  assert.strictEqual(home.data.exam.plan.reviewed, 1);
});
t('家长首页：期末倒计时期间显示孩子的复习进度；窗口外、非一年级不显示', () => {
  const at = d => new Date(d + 'T18:00:00').getTime();
  const quiz = [{ subject: 'math', at: at('2027-01-02'), total: 10, correct: 9, units: [{ unit: 2, total: 10, correct: 9 }] }];
  const open = (date, grade) => {
    store.clearAll();
    H.setToday(date);
    cloud.init('test-env');
    store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
    store.saveChildData({ role: 'child', grade, nickname: '小豆' }, [], [], { quiz }, null, null);
    const home = load('pages/index/index');
    home.onShow();
    return home.data.childExam;
  };
  const e = open('2027-01-02', 1);
  assert.deepStrictEqual([e.title, e.reviewed, e.total, e.line], ['❄️ 距离寒假还有 21 天', 1, 22, '今天：数学第2单元 ✓、语文第1单元（还没练）']);
  assert.strictEqual(open('2026-12-20', 1), null);
  assert.strictEqual(open('2027-01-02', 3), null);
});
t('口算答错进位加：显示凑十提示', () => {
  child(1);
  const p = load('pages/math-drill/math-drill');
  p.onLoad();
  p.setData({ problems: [{ kind: 'result', a: 9, op: '+', b: 6, c: null, answer: 15, id: '9+6=', text: '9 + 6 = ?' }], idx: 0, total: 1 });
  p.onKey(tap({ d: '1' })); p.onKey(tap({ d: '4' }));
  const shown = [];
  const orig = p.setData;
  p.setData = function (patch) { if (patch.hint) shown.push(patch.hint); orig.call(this, patch); };
  p.onConfirm();
  assert.deepStrictEqual(shown, ['凑十：把 6 分成 1 和 5，9+1=10，10+5=15']);
});
t('错题本：小卷错题按「科目 · 单元」分组，可只练这个单元的错题', () => {
  child(1);
  const u5 = QZ.poolFor('math').filter(q => q.unit === 5).slice(0, 2);
  const fin = QZ.poolFor('math').filter(q => q.unit === 90).slice(0, 1);
  u5.concat(fin).forEach(q => QZ.markResult(q, false));
  const AR = require('../utils/arithmetic');
  AR.markResult({ kind: 'result', a: 9, op: '+', b: 6, c: null, answer: 15, id: '9+6=' }, false, 'add20carry');
  const wb = load('pages/wrong-book/wrong-book');
  wb.onShow();
  assert.deepStrictEqual(wb.data.quizGroups.map(g => [g.name, g.items.length]), [['数学 · 第5单元', 2], ['数学 · 期末', 1]]);
  assert.strictEqual(wb.data.mathGroups[0].items[0].hint, '凑十：把 6 分成 1 和 5，9+1=10，10+5=15', '口算错题带提示');
  wb.onPracticeUnit(tap({ subject: 'math', unit: 5 }));
  assert.strictEqual(ui.navs.pop(), '/pages/quiz/quiz?subject=math&unit=5&wrong=1');
  const p = load('pages/quiz/quiz');
  p.onLoad({ subject: 'math', unit: '5', wrong: '1' });
  assert.strictEqual(p.data.phase, 'play');
  assert.deepStrictEqual(p.data.cards.map(c => c.id).sort(), u5.map(q => q.id).sort());
});
t('报告：「再练练」的单元点一下（孩子端）直接开这个单元的小卷；家长端不跳转', () => {
  child(1);
  QZ.saveHistory({ subject: 'math', total: 5, correct: 1, label: '继续加油', units: [{ unit: 6, total: 5, correct: 1 }] });
  let rp = load('pages/report/report');
  rp.onLoad();
  const row = rp.data.mastery.find(x => x.name === '数学第6单元');
  assert(row.canPractice);
  rp.onPracticeUnit(tap({ subject: 'math', unit: 6 }));
  assert.strictEqual(ui.navs.pop(), '/pages/quiz/quiz?subject=math&unit=6');
  const p = load('pages/quiz/quiz');
  p.onLoad({ subject: 'math', unit: '6' });
  assert.deepStrictEqual([p.data.selected, p.data.selectedUnit, p.data.phase], ['math', 6, 'play']);
  p.data.cards.forEach(c => assert.strictEqual(c.unit, 6));
  // 家长端
  const hist = QZ.getHistory();
  store.clearAll();
  store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
  store.saveChildData({ role: 'child', grade: 1 }, [], [], { drill: [], quiz: hist, review: [], goals: {} }, { math: [], quiz: [] });
  rp = load('pages/report/report');
  rp.onLoad();
  assert.strictEqual(rp.data.mastery[0].canPractice, false);
  const before = ui.navs.length;
  rp.onPracticeUnit(tap({ subject: 'math', unit: 6 }));
  assert.strictEqual(ui.navs.length, before, '家长端不跳转');
});
t('小卷答错显示「为什么」，答对不显示', () => {
  child(1);
  const p = load('pages/quiz/quiz');
  p.onLoad({ subject: 'math', unit: '6' });
  const shown = [];
  const orig = p.setData;
  p.setData = function (patch) { if ('explain' in patch) shown.push(patch.explain); orig.call(this, patch); };
  const idx = p.data.cards.findIndex(c => /○/.test(c.prompt));
  p.setData({ idx });
  const c = p.data.cards[idx];
  p.onOption(tap({ index: (c.answerIndex + 1) % c.options.length }));
  assert(shown.some(x => /所以填/.test(x)), JSON.stringify(shown));
  const right = p.data.cards[p.data.idx];
  shown.length = 0;
  if (right && right.type !== 'multi') {
    p.onOption(tap({ index: right.answerIndex }));
    assert(!shown.some(Boolean), '答对不显示解析');
  }
});
t('成长页单元星图：全册单元按星级点亮，点单元直达小卷；家长端只看', () => {
  child(1);
  QZ.saveHistory({ subject: 'math', total: 10, correct: 10, label: '优秀', units: [{ unit: 5, total: 10, correct: 10 }] });
  let g = load('pages/growth/growth');
  g.onShow();
  const math = g.data.starMap.find(s => s.subject === 'math');
  const u5 = math.units.find(u => u.unit === 5);
  assert.deepStrictEqual([u5.stars, u5.starText], [3, '★★★']);
  assert.strictEqual(math.units.find(u => u.unit === 6).starText, '☆☆☆');
  assert.strictEqual(math.summary, '已点亮 1/7 个单元');
  g.onStarUnit(tap({ subject: 'math', unit: 6 }));
  assert.strictEqual(ui.navs.pop(), '/pages/quiz/quiz?subject=math&unit=6');
  const hist = QZ.getHistory();
  store.clearAll();
  store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
  store.saveChildData({ role: 'child', grade: 1 }, [], [], { drill: [], quiz: hist, review: [], goals: {} }, { math: [], quiz: [] });
  g = load('pages/growth/growth');
  g.onShow();
  assert.strictEqual(g.data.starMap[0].units.find(u => u.unit === 5).stars, 3, '家长端读孩子缓存');
  const before = ui.navs.length;
  g.onStarUnit(tap({ subject: 'math', unit: 6 }));
  assert.strictEqual(ui.navs.length, before, '家长端不跳转');
});
t('成长页勋章进度：没拿到的计数类勋章显示「4/6 首」，顶部提示最接近的一枚；家长端读孩子同步的数据同样显示', () => {
  child(1);
  for (let i = 0; i < 4; i++) C.upsertRecord(D.addDays(today(), -i), 'chinese_poem', 1, 3, '');
  require('../utils/award').award(); // 真实打卡流程每次都会判定勋章
  let g = load('pages/growth/growth');
  g.onShow();
  const poem = g.data.wall.find(w => w.id === 'poem_6');
  assert.deepStrictEqual([poem.progress, poem.pct], ['4/6 首', 66]);
  assert.strictEqual(g.data.wall.find(w => w.id === 'first_checkin').progress, '', '已获得的不显示进度');
  assert.strictEqual(g.data.nextBadge, '📜 离「背诗小能手」还差 2 首，加油！');
  const records = store.getRecordsRaw();
  const badges = store.getBadges();
  store.clearAll();
  store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
  store.saveChildData({ role: 'child', grade: 1 }, records, badges, null, null);
  g = load('pages/growth/growth');
  g.onShow();
  assert.strictEqual(g.data.nextBadge, '📜 离「背诗小能手」还差 2 首', '家长端同样提示（不对家长说加油）');
  assert.strictEqual(g.data.wall.find(w => w.id === 'poem_6').progress, '4/6 首');
  assert.strictEqual(g.data.wall.find(w => w.id === 'first_redeem').progress, '', '兑换记录不同步：家长端不显示这枚的进度');
  assert.strictEqual(g.data.wall.find(w => w.id === 'first_checkin').progress, '', '孩子已获得的按孩子的勋章算');
});
t('学期报告：显示本学期各单元掌握与期末冲刺次数', () => {
  child(1);
  QZ.saveHistory({ subject: 'math', total: 20, correct: 18, label: '优秀', sprint: true, units: [{ unit: 5, total: 10, correct: 10 }, { unit: 6, total: 10, correct: 8 }] });
  const p = load('pages/term/term');
  p.onLoad();
  assert.strictEqual(p.data.s.sprintCount, 1);
  assert.deepStrictEqual(p.data.unitRows.map(u => [u.name, u.mark]), [['数学第5单元', '👍 掌握'], ['数学第6单元', '👍 掌握']]);
});
t('错题复习：答错口算显示凑十提示，答错小卷显示「为什么」', () => {
  child(1);
  const AR = require('../utils/arithmetic');
  const yest = D.addDays(today(), -1); // 昨天答错 → 今天到期
  AR.markResult({ kind: 'result', a: 9, op: '+', b: 6, c: null, answer: 15, id: '9+6=' }, false, 'add20carry', yest);
  const cmp = QZ.poolFor('math').find(q => q.id === 'math-u6-a3-1');
  QZ.markResult(cmp, false, yest);
  const p = load('pages/review/review');
  const shown = [];
  const orig = p.setData;
  p.setData = function (patch) { if (patch.explain) shown.push(patch.explain); orig.call(this, patch); };
  p.onLoad();
  while (p.data.phase === 'play') {
    const c = p.data.cards[p.data.idx];
    if (c.source === 'math') { p.onKey(tap({ d: '1' })); p.onConfirm(); } else p.onOption(tap({ index: (c.answerIndex + 1) % c.options.length }));
  }
  assert.deepStrictEqual(shown.sort(), ['12 + 5 = 17，17 < 18，所以填 <', '凑十：把 6 分成 1 和 5，9+1=10，10+5=15']);
});
t('错题本：小卷错题带「为什么」', () => {
  child(1);
  QZ.markResult(QZ.poolFor('math').find(q => q.id === 'math-u6-a3-1'), false);
  const wb = load('pages/wrong-book/wrong-book');
  wb.onShow();
  assert.strictEqual(wb.data.quizGroups[0].items[0].explain, '12 + 5 = 17，17 < 18，所以填 <');
});
t('期末冲刺：20 题覆盖全册各单元，做完按单元给出掌握情况', () => {
  child(1);
  const p = load('pages/quiz/quiz');
  p.onLoad();
  p.onPick(tap({ key: 'english' }));
  p.onSprint();
  assert.strictEqual(p.data.mode, 'sprint');
  assert.strictEqual(p.data.total, 20);
  assert.deepStrictEqual([...new Set(p.data.cards.map(c => c.unit))].sort(), [1, 2, 3, 4, 5, 6]);
  let first = true;
  while (p.data.phase === 'play') {
    const c = p.data.cards[p.data.idx];
    if (c.type === 'multi') {
      c.answerSet.forEach(i => p.onOption(tap({ index: i })));
      p.onMultiSubmit();
    } else {
      // 第一题故意答错，其余全对
      p.onOption(tap({ index: first ? (c.answerIndex + 1) % c.options.length : c.answerIndex }));
    }
    first = false;
  }
  assert.strictEqual(p.data.phase, 'done');
  const rows = p.data.breakdown;
  assert.strictEqual(rows.length, 6);
  assert.strictEqual(rows.reduce((s, r) => s + r.total, 0), 20);
  assert.strictEqual(rows.reduce((s, r) => s + r.correct, 0), 19);
  assert.strictEqual(QZ.getHistory()[0].sprint, true, '历史记录标记为冲刺卷');
  p.onAgain();
  assert.deepStrictEqual([p.data.mode, p.data.phase, p.data.total], ['sprint', 'play', 20], '再来一组仍是冲刺卷');
});
t('口算挑战：判分反馈期间切换难度，旧的"下一题"定时器不能跳过新会话的第一题', () => {
  child(1);
  const p = load('pages/math-drill/math-drill');
  p.onLoad();
  ui.deferTimers = true;
  p.onKey(tap({ d: '9' })); p.onKey(tap({ d: '9' })); // 故意答错
  p.onConfirm();
  assert.strictEqual(p.data.feedback, 'wrong');
  p.onLevel(tap({ key: 'add5' })); // 反馈期间点了难度标签
  ui.runTimers(); // 旧定时器此时才到点
  assert.deepStrictEqual([p.data.idx, p.data.answered, p.data.level], [0, 0, 'add5'], '新会话从第一题开始');
  assert.strictEqual(p.data.feedback, '');
});
t('口算挑战：完成页连点两次「完成打卡」只记一次，同一天第二组较少题数不会把当天口算量改小', () => {
  child(1);
  const answerAll = (p, n) => {
    for (let i = 0; i < n; i++) {
      String(p.data.problems[p.data.idx].answer).split('').forEach(d => p.onKey(tap({ d })));
      p.onConfirm();
    }
  };
  let p = load('pages/math-drill/math-drill');
  p.onLoad();
  const total = p.data.total;
  answerAll(p, total);
  p.onFinish(); p.onFinish(); // 连点
  assert.strictEqual(AR_.getSessions().length, 1, '只写一条会话');
  assert.strictEqual(ui.navs.filter(n => n === 'back').length, 1, '只返回一次');
  const first = store.getRecords().find(r => r.taskId === 'math_calc');
  assert.strictEqual(first.value.n, total);
  // 当天再练一小组：累计，不是覆盖
  p = load('pages/math-drill/math-drill');
  p.onLoad();
  p.target = 5;
  p.startSession(p.level);
  answerAll(p, p.data.total);
  p.onFinish();
  const rec = store.getRecords().find(r => r.taskId === 'math_calc');
  assert.strictEqual(rec.value.n, total + 5, '当天口算量累加');
});
t('错题复习：答错进本 → 到期出现在复习 → 答对升级', () => {
  child(1);
  const AR = require('../utils/arithmetic');
  const prob = { kind: 'result', a: 3, op: '+', b: 4, c: null, answer: 7, id: '3+4=' };
  AR.markResult(prob, false, 'addsub10', D.addDays(today(), -1)); // 昨天答错 → 今天到期
  const home = load('pages/index/index');
  home.onShow();
  assert.strictEqual(home.data.reviewDue, 1);
  const p = load('pages/review/review');
  p.onLoad();
  '7'.split('').forEach(d => p.onKey(tap({ d })));
  p.onConfirm();
  assert.strictEqual(p.data.phase, 'done');
  assert.strictEqual(p.data.promoted, 1);
  assert.strictEqual(store.getMathWrong()[0].box, 1);
});

console.log('— 奖励小铺 —');
t('孩子兑换：积分足够才能换，换后余额减少', () => {
  child(2);
  store.saveBadges([{ id: 'streak_100', earnedAt: 1 }]); // 50⭐
  const p = load('pages/shop/shop');
  p.onLoad({});
  const cheap = p.data.rewards.filter(r => r.can).sort((a, b) => a.cost - b.cost)[0];
  assert(cheap, '至少有一个能兑换的奖品');
  p.onRedeem(tap({ id: cheap.id }));
  assert.strictEqual(SHOP.getRedemptions().length, 1);
  assert.strictEqual(p.data.balance.balance, 50 - cheap.cost);
});
t('心愿：孩子在小铺把奖品设为心愿，小铺和成长页显示还差多少；再点取消', () => {
  child(2);
  store.saveBadges([{ id: 'streak_100', earnedAt: 1 }]); // 50⭐
  const p = load('pages/shop/shop');
  p.onLoad({});
  assert.strictEqual(p.data.wish, null);
  p.onWish(tap({ id: 'r-toy' })); // 80 积分
  assert.deepStrictEqual([p.data.wish.reward.id, p.data.wish.shortage], ['r-toy', 30]);
  assert.strictEqual(p.data.rewards.filter(r => r.isWish).map(r => r.id).join(), 'r-toy');
  const g = load('pages/growth/growth');
  g.onShow();
  assert.strictEqual(g.data.shopHint, '🌟 心愿「神秘小玩具」还差 30 积分');
  p.onWish(tap({ id: 'r-cartoon' })); // 换一个心愿：同时只有一个
  assert.strictEqual(p.data.rewards.filter(r => r.isWish).map(r => r.id).join(), 'r-cartoon');
  assert.strictEqual(p.data.wish.ready, true);
  p.onWish(tap({ id: 'r-cartoon' }));
  assert.strictEqual(p.data.wish, null, '再点一次取消');
});
t('奖品管理：从孩子手机「我的 → 奖品管理」进入可以上架（家长在孩子手机上操作）', () => {
  child(2);
  const p = load('pages/shop/shop');
  p.onLoad({ manage: '1' });
  assert(!ui.navs.includes('back'), '不应被弹回：' + ui.toasts.join(' / '));
  assert.strictEqual(p.data.manage, true);
  p.onToggleForm();
  p.onFormName(input('周末露营'));
  p.onFormSubmit();
  assert(SHOP.getRewards().some(r => r.name === '周末露营'));
});
t('奖品管理：家长自己的手机上不提供（数据在孩子手机上）', () => {
  store.saveProfile({ role: 'parent', onboarded: true });
  const p = load('pages/shop/shop');
  p.onLoad({ manage: '1' });
  assert(ui.navs.includes('back'));
});

console.log('— 我的：一键清空 —');
t('纯本地：确认两次后清空并回到引导', () => {
  child(2);
  C.upsertRecord(today(), 'pe_rope', 100, 2, '');
  const p = load('pages/profile/profile');
  p.onShow();
  p.clearData();
  assert.deepStrictEqual(ui.modals, ['清空所有数据', '再次确认']);
  return H.flush().then(() => {
    assert.strictEqual(store.getProfile(), null);
    assert.strictEqual(ui.navs.pop(), 'relaunch:/pages/onboarding/onboarding');
  });
});
t('更换邀请码：确认后换新码并解除全部家长；取消则什么都不变', () => {
  cloud.init('test-env');
  CM.setOpenid('kid1');
  child(2);
  const p = load('pages/profile/profile');
  p.onShow();
  return H.flush().then(() => {
    const old = p.data.familyCode;
    assert(old, '先拿到邀请码');
    ui.modalAnswer = false;
    p.onResetCode();
    return H.flush().then(() => {
      assert.strictEqual(p.data.familyCode, old, '取消：邀请码不变');
      ui.modalAnswer = true;
      p.onResetCode();
      return H.flush();
    }).then(() => {
      assert.notStrictEqual(p.data.familyCode, old, '换了新码');
      assert.strictEqual(CM.db.families[0].code, p.data.familyCode);
      assert(/已更换/.test(ui.toasts.pop()));
    });
  });
});
t('布置练习全流程：家长在报告里给薄弱单元点「布置」→ 孩子首页出现 → 孩子做完回报 → 家长报告看到结果', () => {
  cloud.init('test-env');
  const family = CM.load('family');
  CM.setOpenid('kid1');
  return CM.load('login').main({}).then(() => family.main({ action: 'create' })).then(r0 => {
    CM.setOpenid('parent1');
    return family.main({ action: 'join', code: r0.code });
  }).then(() => {
    // 家长端：报告里布置
    store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
    store.saveChildData({ role: 'child', grade: 1, nickname: '小豆' }, [], [], { drill: [], quiz: [{ subject: 'math', total: 5, correct: 1, label: '继续加油', at: 1, units: [{ unit: 6, total: 5, correct: 1 }] }], review: [], goals: {} }, null);
    const rp = load('pages/report/report');
    rp.onLoad();
    const row = rp.data.mastery.find(x => x.name === '数学第6单元');
    assert.strictEqual(row.canAssign, true, '家长端「再练练」的单元可以布置');
    rp.onAssignUnit(tap({ subject: 'math', unit: 6 }));
    return H.flush().then(() => {
      assert.strictEqual(CM.db.families[0].assignments.length, 1);
      assert(/已布置/.test(ui.toasts.pop()));
    });
  }).then(() => {
    // 孩子端：首页出现布置的练习
    store.clearAll();
    CM.setOpenid('kid1');
    child(1);
    const home = load('pages/index/index');
    home.onShow();
    return H.flush().then(() => {
      home.onShow();
      assert.strictEqual(home.data.assignment.label, '数学第6单元');
      home.goAssignment();
      const url = ui.navs.pop();
      assert(/^\/pages\/quiz\/quiz\?subject=math&unit=6&assign=as/.test(url), url);
      const id = url.split('assign=')[1];
      const p = load('pages/quiz/quiz');
      p.onLoad({ subject: 'math', unit: '6', assign: id });
      while (p.data.phase === 'play') {
        const c = p.data.cards[p.data.idx];
        if (c.type === 'multi') { c.answerSet.forEach(i => p.onOption(tap({ index: i }))); p.onMultiSubmit(); } else p.onOption(tap({ index: c.answerIndex }));
      }
      return H.flush().then(() => {
        const a = CM.db.families[0].assignments[0];
        assert(a.doneAt > 0 && a.correct === a.total && a.total > 0, JSON.stringify(a));
        const home2 = load('pages/index/index');
        home2.onShow();
        assert.strictEqual(home2.data.assignment, null, '做完后首页不再显示');
      });
    });
  }).then(() => {
    // 家长端：报告看到结果
    CM.setOpenid('parent1');
    store.clearAll();
    store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
    return cloud.familyRefresh().then(() => {
      const rp = load('pages/report/report');
      rp.onLoad();
      assert.strictEqual(rp.data.assignRows[0].label, '数学第6单元');
      assert(/^已完成 · 答对 \d+\/\d+$/.test(rp.data.assignRows[0].status), rp.data.assignRows[0].status);
    });
  });
});
t('周报分享图：画到画布上，导出图片后弹分享菜单（可保存相册 / 发给家人）', () => {
  child(1);
  const rp = load('pages/report/report');
  rp.onLoad();
  rp.onShareImage();
  const texts = ui.canvas.getContext('2d').calls.filter(c => c[0] === 'fillText').map(c => c[1]);
  assert(texts[0] === '小豆的周报', JSON.stringify(texts.slice(0, 3)));
  assert.strictEqual(ui.shared, 'tmp://share.png');
});
t('布置记忆卡全流程：家长在报告记忆卡里点「布置」→ 孩子首页 → 直接进这个牌组练 → 练完回报认识几张', () => {
  cloud.init('test-env');
  const family = CM.load('family');
  CM.setOpenid('kid1');
  return CM.load('login').main({}).then(() => family.main({ action: 'create' })).then(r0 => {
    CM.setOpenid('parent1');
    return family.main({ action: 'join', code: r0.code });
  }).then(() => {
    store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
    store.saveChildData({ role: 'child', grade: 1, nickname: '小豆' }, [], [], { drill: [], quiz: [], review: [], goals: {}, cards: {} }, null);
    const rp = load('pages/report/report');
    rp.onLoad();
    const row = rp.data.flashRows.find(x => x.id === 'en-u2');
    assert.strictEqual(row.canAssign, true);
    rp.onAssignDeck(tap({ id: 'en-u2' }));
    return H.flush();
  }).then(() => {
    assert.strictEqual(CM.db.families[0].assignments[0].deckId, 'en-u2');
    store.clearAll();
    CM.setOpenid('kid1');
    child(1);
    const home = load('pages/index/index');
    home.onShow();
    return H.flush().then(() => {
      home.onShow();
      assert.strictEqual(home.data.assignment.label, '英语 · U2 新朋友');
      home.goAssignment();
      const url = ui.navs.pop();
      assert(/^\/pages\/flashcards\/flashcards\?deck=en-u2&assign=as/.test(url), url);
      const p = load('pages/flashcards/flashcards');
      p.onLoad({ deck: 'en-u2', assign: url.split('assign=')[1] });
      assert.strictEqual(p.data.phase, 'play', '直接进牌组');
      while (p.data.phase === 'play') { p.onFlip(); p.onMark(tap({ known: '1' })); }
      return H.flush().then(() => {
        const a = CM.db.families[0].assignments[0];
        assert(a.doneAt > 0 && a.total === 4 && a.correct === 4, JSON.stringify(a));
      });
    });
  });
});
t('学期成长证书：学期报告一键生成图片并弹分享菜单', () => {
  child(1);
  C.upsertRecord(today(), 'pe_rope', 100, 3, '');
  const p = load('pages/term/term');
  p.onLoad();
  p.onCertificate();
  const texts = ui.canvas.getContext('2d').calls.filter(c => c[0] === 'fillText').map(c => c[1]);
  assert.deepStrictEqual(texts.slice(0, 2), ['🏅 成长证书', '小豆']);
  assert.strictEqual(ui.shared, 'tmp://share.png');
});
t('报告页撤销布置：还没做的练习可撤销（确认后），撤后列表刷新', () => {
  cloud.init('test-env');
  const family = CM.load('family');
  CM.setOpenid('kid1');
  return CM.load('login').main({}).then(() => family.main({ action: 'create' })).then(r0 => {
    CM.setOpenid('parent1');
    return family.main({ action: 'join', code: r0.code });
  }).then(() => family.main({ action: 'assign', subject: 'math', unit: 6 })).then(() => {
    store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', onboarded: true });
    return cloud.familyRefresh();
  }).then(() => {
    const rp = load('pages/report/report');
    rp.onLoad();
    const row = rp.data.assignRows[0];
    assert.strictEqual(row.canCancel, true);
    ui.modalAnswer = true;
    rp.onUnassign(tap({ id: row.id }));
    return H.flush().then(() => H.flush()).then(() => {
      assert.strictEqual(CM.db.families[0].assignments.length, 0);
      assert.strictEqual(rp.data.assignRows.length, 0);
    });
  });
});
t('开通云：云端先清；云端失败时本机不动', () => {
  cloud.init('test-env');
  CM.setOpenid('kid1');
  child(2);
  C.upsertRecord(today(), 'pe_rope', 100, 2, '');
  const p = load('pages/profile/profile');
  p.onShow();
  const realReset = cloud.resetCloud;
  cloud.resetCloud = () => Promise.resolve({ ok: false, error: 'timeout' });
  ui.modalAnswer = true; // 两次确认；失败弹窗点确认 =「稍后重试」（取消 =「只清本机」）
  p.clearData();
  return H.flush().then(() => {
    assert(ui.modals.includes('云端清空失败'));
    assert.strictEqual(store.getRecords().length, 1, '选「稍后重试」：本机数据保留');
    ui.modalAnswer = o => o.title !== '云端清空失败'; // 这次选「只清本机」
    p.clearData();
    return H.flush();
  }).then(() => {
    cloud.resetCloud = realReset;
    assert.strictEqual(store.getRecords().length, 0, '选「只清本机」：本机清空');
    assert.strictEqual(ui.navs.pop(), 'relaunch:/pages/onboarding/onboarding');
  });
});
t('开通云：云端清空成功后才清本机，云端数据也没了', () => {
  cloud.init('test-env');
  CM.setOpenid('kid1');
  child(2);
  return CM.load('login').main({}).then(() => {
    C.upsertRecord(today(), 'pe_rope', 100, 2, '');
    return cloud.syncAll(true);
  }).then(() => {
    assert.strictEqual(CM.db.checkins.length, 1);
    const p = load('pages/profile/profile');
    p.onShow();
    p.clearData();
    return H.flush();
  }).then(() => {
    assert.strictEqual(CM.db.checkins.length, 0, '云端记录删除');
    assert.strictEqual(store.getRecords().length, 0, '本机清空');
    assert.strictEqual(ui.navs.pop(), 'relaunch:/pages/onboarding/onboarding');
  });
});

console.log('— 家长 ⇄ 孩子（真实云函数 + 内存库）—');
t('绑定 → 家长看孩子进度/日历/错题本 → 留言 → 孩子表情回复 → 家长看到', () => {
  cloud.init('test-env');
  // 孩子手机：建档、打卡、错题、同步、生成邀请码
  CM.setOpenid('kid1');
  child(2);
  return CM.load('login').main({})
    .then(() => {
      C.upsertRecord(today(), 'pe_rope', 100, 3, '');
      require('../utils/arithmetic').markResult({ kind: 'result', a: 9, op: '+', b: 8, c: null, answer: 17, id: '9+8=' }, false, 'addsub20');
      return cloud.syncAll(true);
    })
    .then(() => cloud.familyCreate())
    .then(res => {
      const code = res.code;
      // 家长手机
      store.clearAll();
      CM.setOpenid('mom');
      store.saveProfile({ role: 'parent', onboarded: true });
      const home = load('pages/index/index');
      home.onShow();
      home.onBindInput(input(code));
      home.onBind();
      return H.flush().then(() => home);
    })
    .then(home => {
      assert.strictEqual(home.data.bound, true, '绑定成功：' + ui.toasts.join(' / '));
      assert.strictEqual(home.data.childDone, 1, '家长看到孩子今天打了 1 项');
      const cal = load('pages/calendar/calendar');
      cal.onShow();
      cal.onPickDay(tap({ date: today() }));
      assert.strictEqual(cal.data.dayRecords.length, 1, '家长日历当天明细读孩子数据');
      assert.strictEqual(cal.data.makeup, null, '家长端没有补卡区');
      const wb = load('pages/wrong-book/wrong-book');
      wb.refresh();
      assert.deepStrictEqual([wb.data.readOnly, wb.data.mathCount], [true, 1]);
      // 留言
      const cheer = load('pages/cheer/cheer');
      cheer.onLoad({});
      cheer.onPreset(tap({ v: '今天表现真棒！👍' }));
      cheer.onSend();
      return H.flush();
    })
    .then(() => {
      // 孩子手机：收到 → 回复
      store.clearAll();
      CM.setOpenid('kid1');
      child(2);
      const home = load('pages/index/index');
      home.onShow();
      return H.flush().then(() => home);
    })
    .then(home => {
      assert.strictEqual(home.data.cheer.cheer.text, '今天表现真棒！👍');
      home.onCheerReact(tap({ r: '❤️' }));
      assert.strictEqual(home.data.cheer, null);
      return H.flush();
    })
    .then(() => {
      store.clearAll();
      CM.setOpenid('mom');
      store.saveProfile({ role: 'parent', onboarded: true });
      const cheer = load('pages/cheer/cheer');
      cheer.onLoad({});
      return H.flush().then(() => cheer);
    })
    .then(cheer => {
      assert.strictEqual(cheer.data.sent[0].reaction, '❤️', '家长看到孩子的回复');
    });
});

console.log('— 周报推送订阅 —');
t('家长首页订阅周报：模板未配置时提示；配置后授权成功累加配额', () => {
  cloud.init('test-env');
  CM.setOpenid('kid1');
  return CM.load('login').main({}).then(() => cloud.familyCreate()).then(res => {
    CM.setOpenid('mom');
    return CM.load('family').main({ action: 'join', code: res.code });
  }).then(() => {
    store.saveProfile({ role: 'parent', onboarded: true });
    const home = load('pages/index/index');
    home.onSubscribeWeekly();
    return H.flush().then(() => {
      assert.strictEqual(ui.toasts.pop(), '模板 ID 未配置', '占位模板时不打扰家长');
      CM.setConfig('family', { NOTIFY_TEMPLATE_ID: 'tmpl-n', WEEKLY_TEMPLATE_ID: 'tmpl-weekly' });
      home.onSubscribeWeekly();
      return H.flush();
    }).then(() => {
      assert.strictEqual(ui.toasts.pop(), '已订阅，下周一早上推送');
      const m = CM.db.families[0].members.find(x => x.openid === 'mom');
      assert.strictEqual(m.weeklyQuota, 1);
      ui.subscribeAnswer = 'reject';
      home.onSubscribeWeekly();
      return H.flush();
    }).then(() => {
      assert.strictEqual(ui.toasts.pop(), '未授权订阅');
      assert.strictEqual(CM.db.families[0].members.find(x => x.openid === 'mom').weeklyQuota, 1, '拒绝不加配额');
    });
  });
});

console.log('— 学期成长报告 —');
t('成长页入口 → 学期报告：当前学期、可往前翻、不能翻到未来；家长端读孩子数据', () => {
  child(2);
  C.upsertRecord(today(), 'pe_rope', 100, 2, '');
  const g = load('pages/growth/growth');
  g.onShow();
  assert(g.data.termHint.indexOf(require('../utils/term').periodAt(today()).label) === 0);
  g.goTerm();
  assert.strictEqual(ui.navs.pop(), '/pages/term/term');
  const p = load('pages/term/term');
  p.onLoad();
  assert.strictEqual(p.data.s.inProgress, true);
  assert.strictEqual(p.data.s.checkinDays, 1);
  assert.strictEqual(p.data.s.totals.rope, 100);
  assert.strictEqual(p.data.canNext, false);
  const label = p.data.s.label;
  p.onNext();
  assert.strictEqual(p.data.s.label, label, '不能翻到未来');
  p.onPrev();
  assert.notStrictEqual(p.data.s.label, label);
  assert.strictEqual(p.data.canNext, true);
  p.onNext();
  assert.strictEqual(p.data.s.label, label);
  // 家长端：读孩子缓存
  const rec = store.getRecords()[0];
  store.clearAll();
  store.saveProfile({ role: 'parent', onboarded: true });
  store.saveChildData({ nickname: '小豆', grade: 2 }, [rec], [], null, null);
  const pp = load('pages/term/term');
  pp.onLoad();
  assert.deepStrictEqual([pp.data.role, pp.data.s.checkinDays], ['parent', 1]);
});

console.log('— 任务管理 —');
function withOverrides(fn) {
  T.setOverrideProvider(() => store.getTaskOverrides()); // 与 app.js 启动时一致
  try { return fn(); } finally { T.setOverrideProvider(null); }
}
t('调整目标：保存后今日清单用新目标，恢复默认后回到原值；完成类任务不能调', () => withOverrides(() => {
  child(2);
  const p = load('pages/tasks-manage/tasks-manage');
  p.onLoad();
  const def = T.generateDailyTasks(2, today()).find(x => x.id === 'pe_rope').target;
  p.onEdit(tap({ id: 'pe_rope' }));
  p.onEditPlus(); p.onEditPlus();
  p.onEditSave();
  assert.strictEqual(T.generateDailyTasks(2, today()).find(x => x.id === 'pe_rope').target, def + 20);
  assert.strictEqual(ui.toasts.pop(), '已保存 ✓');
  p.onEdit(tap({ id: 'pe_rope' }));
  p.onEditReset();
  assert.strictEqual(T.generateDailyTasks(2, today()).find(x => x.id === 'pe_rope').target, def);
  p.onEdit(tap({ id: 'habit_sleep' }));
  assert.strictEqual(ui.toasts.pop(), '该任务完成即可，无需调整');
}));
t('添加自定义任务：今天起出现在清单里，不追溯到过去的完成率；可以删除', () => withOverrides(() => {
  child(2);
  const p = load('pages/tasks-manage/tasks-manage');
  p.onLoad();
  p.onToggleForm();
  p.onFormSubmit();
  assert.strictEqual(ui.toasts.pop(), '先给任务起个名字');
  p.onFormName(input('练钢琴'));
  p.onFormType(tap({ key: 'duration' }));
  p.onFormSubmit();
  assert.strictEqual(ui.toasts.pop(), '已添加，今天起出现在清单里 ✓');
  const custom = store.getTaskOverrides().customs[0];
  assert.strictEqual(custom.from, today(), '记录生效日期');
  assert(T.generateDailyTasks(2, today()).some(x => x.id === custom.id), '今天的清单里有');
  assert(!T.generateDailyTasks(2, D.addDays(today(), -1)).some(x => x.id === custom.id), '昨天的清单里没有');
  const REPORT = require('../utils/report');
  const rate = REPORT.taskRates([], 2, 30, today()).find(a => a.id === custom.id);
  assert.strictEqual(rate.appeared, 1, '近 30 天只出现了今天这 1 次，不会显示 0/30');
  p.onDelCustom(tap({ id: custom.id }));
  assert.strictEqual(store.getTaskOverrides().customs.length, 0);
  assert(!T.generateDailyTasks(2, today()).some(x => x.id === custom.id));
}));

console.log('— 古诗与跟读 —');
t('古诗：同一天背两首后重新进入页面，两首都显示已背，不能重复计数', () => {
  child(1);
  let p = load('pages/poems/poems');
  p.onLoad();
  const [a, b] = p.data.poems;
  p.onRecite(tap({ id: a.id }));
  p.onRecite(tap({ id: b.id }));
  assert.strictEqual(store.getRecords().find(r => r.taskId === 'chinese_poem').value.n, 2);
  p = load('pages/poems/poems'); // 重新进入
  p.onLoad();
  assert.strictEqual(p.data.poems.find(x => x.id === a.id).doneToday, true, '第一首仍显示已背');
  assert.strictEqual(p.data.poems.find(x => x.id === b.id).doneToday, true, '第二首仍显示已背');
  p.onRecite(tap({ id: a.id }));
  assert.strictEqual(ui.toasts.pop(), '今天这首已经背过啦');
  assert.strictEqual(store.getRecords().find(r => r.taskId === 'chinese_poem').value.n, 2, '没有重复计数');
});
t('古诗页显示「已会背 N/12 首」：按历史打卡累计，同一首背多次只算一次；会背过的显示 📖', () => {
  child(1);
  C.upsertRecord(D.addDays(today(), -9), 'chinese_poem', 1, 3, '会背《咏鹅》');
  C.upsertRecord(D.addDays(today(), -2), 'chinese_poem', 1, 3, '会背《咏鹅》、会背《静夜思》');
  const p = load('pages/poems/poems');
  p.onLoad();
  assert.strictEqual(p.data.masteredCount, 2);
  assert.strictEqual(p.data.poems.length, 12);
  const by = t2 => p.data.poems.find(x => x.title === t2);
  assert.deepStrictEqual([by('咏鹅').mastered, by('静夜思').mastered, by('春晓').mastered], [true, true, false]);
  p.onRecite(tap({ id: by('春晓').id }));
  assert.strictEqual(p.data.masteredCount, 3, '今天背完立即计入');
});
t('古诗页推荐「今天背这首」：当前学期里第一首还没会背的，默认展开；全会背了不推荐', () => {
  child(1);
  H.setToday('2026-11-18'); // 一上学期
  C.upsertRecord('2026-11-10', 'chinese_poem', 1, 3, '会背《咏鹅》');
  let p = load('pages/poems/poems');
  p.onLoad();
  assert.strictEqual(p.data.pickId, 'poem-jiang-nan', '一上第一首没会背的');
  assert.strictEqual(p.data.expandedId, 'poem-jiang-nan');
  H.setToday('2027-03-02'); // 一下学期
  p = load('pages/poems/poems');
  p.onLoad();
  assert.strictEqual(p.data.pickId, 'poem-chun-xiao');
  const POEMS = require('../utils/poems');
  C.upsertRecord('2027-03-01', 'chinese_poem', POEMS.poems.length, 3, POEMS.poems.map(x => '会背《' + x.title + '》').join('、'));
  p = load('pages/poems/poems');
  p.onLoad();
  assert.strictEqual(p.data.pickId, '');
  assert.strictEqual(p.data.expandedId, '');
});
t('古诗页按学期分段：一上、一下各有分段标题', () => {
  child(1);
  const p = load('pages/poems/poems');
  p.onLoad();
  const heads = p.data.poems.filter(x => x.termHead).map(x => x.termHead);
  assert.deepStrictEqual(heads, ['一年级上册', '一年级下册']);
  assert.strictEqual(p.data.poems.length, 12);
});
t('跟读教室：录一句 → 保存录音 → 回放 → 完成打卡', () => {
  child(1);
  const p = load('pages/read-aloud/read-aloud');
  p.onLoad();
  assert.strictEqual(p.data.canFinish, false);
  const first = p.data.cards[0];
  p.onRecord(tap({ id: first.id }));
  assert.strictEqual(ui.recorder.starts, 1);
  p.onRecord(tap({ id: p.data.cards[1].id }));
  assert.strictEqual(ui.toasts.pop(), '先完成当前录音哦');
  p.onStop();
  ui.recorder.fireStop({ tempFilePath: 'tmp://a.mp3', duration: 3200 });
  assert.strictEqual(p.data.recordingId, '');
  assert.strictEqual(p.data.recordedCount, 1);
  assert.strictEqual(p.data.canFinish, true);
  p.onPlay(tap({ id: first.id }));
  assert(/readaloud\/.*\.mp3$/.test(ui.played), '播放保存到用户目录的录音：' + ui.played);
  p.onFinish();
  const rec = store.getRecords().find(r => r.taskId === 'english_listen');
  assert(rec, '完成跟读打卡');
  assert(/跟读教室 1\//.test(rec.note));
  assert(ui.navs.includes('back'));
});
t('跟读教室：切到 Unit 3 录音打卡，下次进来默认还是 Unit 3', () => {
  child(1);
  let p = load('pages/read-aloud/read-aloud');
  p.onLoad();
  assert.strictEqual(p.data.selectedUnit, 1);
  assert.strictEqual(p.data.units.length, 6);
  p.onPickUnit(tap({ unit: 3 }));
  assert.strictEqual(p.data.title, 'Unit 3 My schoolbag');
  assert(p.data.cards.every(c => c.id.startsWith('u3-')));
  p.onRecord(tap({ id: p.data.cards[0].id }));
  p.onPickUnit(tap({ unit: 4 }));
  assert.strictEqual(ui.toasts.pop(), '先完成当前录音哦', '录音中不能切单元');
  p.onStop();
  ui.recorder.fireStop({ tempFilePath: 'tmp://u3.mp3', duration: 2000 });
  p.onFinish();
  assert(/跟读教室 1\/10 句 · Unit 3/.test(store.getRecords().find(r => r.taskId === 'english_listen').note));
  p = load('pages/read-aloud/read-aloud');
  p.onLoad();
  assert.strictEqual(p.data.selectedUnit, 3, '接着上次的单元');
});
t('口算挑战：级别里有进位加和不退位减，一年级按学期进度推荐', () => {
  child(1);
  const AR = require('../utils/arithmetic');
  const p = load('pages/math-drill/math-drill');
  p.onLoad();
  const keys = p.data.levels.map(l => l.key);
  assert(keys.includes('add20carry') && keys.includes('sub20nb'));
  assert.strictEqual(p.data.level, AR.recommendByGrade(1, today()));
});
t('跟读教室：听力原文是加练，录了不计入打卡句数', () => {
  child(1);
  const p = load('pages/read-aloud/read-aloud');
  p.onLoad();
  p.onPickUnit(tap({ unit: 3 }));
  assert.strictEqual(p.data.listenCards.length, 7);
  assert.strictEqual(p.data.listenCards[0].text, 'Pencil.');
  const id = p.data.listenCards[0].id;
  assert.strictEqual(id, 'u3-l1');
  p.onRecord(tap({ id }));
  p.onStop();
  ui.recorder.fireStop({ tempFilePath: 'tmp://l.mp3', duration: 1500 });
  assert.deepStrictEqual([p.data.recordedCount, p.data.listenRecorded, p.data.canFinish], [0, 1, false]);
  assert.strictEqual(p.data.listenCards[0].status, 'recorded');
  p.onPlay(tap({ id }));
  assert(/u3-l1\.mp3$/.test(ui.played), ui.played);
});
t('跟读教室：麦克风权限被拒时引导去设置', () => {
  child(1);
  const p = load('pages/read-aloud/read-aloud');
  p.onLoad();
  p.onRecord(tap({ id: p.data.cards[0].id }));
  ui.recorder.fireError({ errMsg: 'operateRecorder:fail auth deny' });
  assert.strictEqual(ui.modals.pop(), '无法录音');
  assert.strictEqual(ui.openedSetting, 1);
  assert.strictEqual(p.data.recordingId, '', '录音状态复位');
});

console.log('— 我的：资料、备份、身份 —');
t('改年级后今日清单跟着变', () => {
  child(1);
  const p = load('pages/profile/profile');
  p.onShow();
  p.pickGrade(tap({ grade: 5 }));
  p.save();
  assert.strictEqual(store.getProfile().grade, 5);
  const rope = T.generateDailyTasks(5, today()).find(x => x.id === 'pe_rope');
  const home = load('pages/index/index');
  home.onShow();
  const tasks = home.data.sections.reduce((a, s) => a.concat(s.tasks), []);
  assert.strictEqual(tasks.find(x => x.id === 'pe_rope').targetLabel.indexOf(String(rope.target)) > -1, true);
});
t('导出到剪贴板 → 清空 → 从剪贴板导入，数据恢复；坏数据给出原因', () => {
  child(2);
  C.upsertRecord(today(), 'pe_rope', 100, 3, '');
  const p = load('pages/profile/profile');
  p.onShow();
  p.exportData();
  const text = ui.clipboard;
  assert.strictEqual(JSON.parse(text).app, 'tiantian-daka');
  store.clearAll();
  child(2);
  const p2 = load('pages/profile/profile');
  p2.onShow();
  p2.importData();
  assert.strictEqual(ui.modals.pop(), '确认导入');
  assert.strictEqual(store.getRecords().length, 1, '记录恢复');
  assert.strictEqual(ui.toasts.pop(), '恢复完成 ✓');
  ui.clipboard = '不是备份';
  p2.importData();
  assert.strictEqual(ui.modals.pop(), '导入失败');
});
t('导入备份：弹出确认框时本机数据还没动，点取消就什么都不变，点确定才覆盖', () => {
  const BACKUP = require('../utils/backup');
  child(2);
  C.upsertRecord(D.addDays(today(), -5), 'math_calc', 20, 3, '旧备份里的一条');
  const oldBackup = JSON.stringify(BACKUP.serialize());
  store.clearAll();
  child(2);
  C.upsertRecord(today(), 'pe_rope', 100, 2, '');
  C.upsertRecord(D.addDays(today(), -1), 'pe_rope', 100, 2, '');
  ui.clipboard = oldBackup; // 剪贴板里是只有 1 条记录的旧备份
  const p = load('pages/profile/profile');
  p.onShow();
  ui.modalAnswer = false; // 在确认框里点"取消"
  p.importData();
  assert.strictEqual(ui.modals.pop(), '确认导入');
  assert.strictEqual(store.getRecords().length, 2, '取消后本机数据原样保留');
  ui.modalAnswer = true;
  p.importData();
  assert.strictEqual(store.getRecords().length, 1, '确定后才覆盖');
});
t('切换到家长模式再切回来，孩子的年级不变', () => {
  child(1);
  let p = load('pages/profile/profile');
  p.onShow();
  p.switchRole();
  assert.strictEqual(store.getProfile().role, 'parent');
  p = load('pages/profile/profile');
  p.onShow();
  p.switchRole();
  assert.strictEqual(store.getProfile().role, 'child');
  assert.strictEqual(store.getProfile().grade, 1, '年级应恢复为 1，而不是默认的 3');
});

console.log('— 存储读取与写入失败 —');
t('每个页面刷新时，每个打卡记录年分片最多从存储读一次（一年数据）', () => {
  // 计数后端：包一层内存存储，统计每个键被读的次数
  const mem = {};
  const reads = {};
  const counting = {
    get(k) { reads[k] = (reads[k] || 0) + 1; return mem[k]; },
    set(k, v) { mem[k] = JSON.parse(JSON.stringify(v)); },
    remove(k) { delete mem[k]; },
  };
  store.init(counting);
  try {
    store.saveProfile({ role: 'child', grade: 3, nickname: '小豆', onboarded: true });
    require('./perf-fixture').seedYear(today(), 365, 3);
    const R = require('../utils/report');
    const pages = {
      index: () => load('pages/index/index').refreshChild(store.getProfile()),
      calendar: () => load('pages/calendar/calendar').onShow(),
      growth: () => load('pages/growth/growth').onShow(),
      report: () => { const p = load('pages/report/report'); p.setData({ weekMonday: R.lastWeekMonday(today()) }); p.refresh(); },
      term: () => load('pages/term/term').onLoad(),
      profile: () => load('pages/profile/profile').onShow(),
    };
    Object.keys(pages).forEach(name => {
      store.init(counting); // 冷缓存：模拟刚打开小程序
      Object.keys(reads).forEach(k => delete reads[k]);
      pages[name]();
      const shards = Object.keys(reads).filter(k => /^records_\d{4}$/.test(k));
      assert(shards.length >= 1, name + ' 应读到记录分片');
      shards.forEach(k => assert.strictEqual(reads[k], 1, name + ' 读了 ' + k + ' ' + reads[k] + ' 次'));
    });
  } finally {
    store.init();
  }
});
t('存储写入失败时「我的」页提示导出备份', () => {
  const mem = {};
  store.init({
    get(k) { return mem[k]; },
    set(k, v) { if (/^records_/.test(k)) throw new Error('setStorageSync:fail exceed max size'); mem[k] = v; },
    remove(k) { delete mem[k]; },
  });
  try {
    child(2);
    C.upsertRecord(today(), 'pe_rope', 100, 2, '');
    const p = load('pages/profile/profile');
    p.onShow();
    assert(/存储空间不足/.test(p.data.backupHint), p.data.backupHint);
    assert.strictEqual(store.getRecords().length, 1, '当前会话数据还在');
  } finally {
    store.init();
  }
});

console.log('— 报告 —');
t('周报：默认上周，可翻到本周、不能翻到未来', () => {
  child(2);
  const p = load('pages/report/report');
  p.onLoad();
  assert.strictEqual(p.data.week.title, '上周周报');
  p.onNextWeek();
  assert.strictEqual(p.data.week.title, '本周（进行中）');
  assert.strictEqual(p.data.canNextWeek, false);
  p.onNextWeek();
  assert.strictEqual(p.data.week.title, '本周（进行中）');
  p.onPrevWeek(); p.onPrevWeek();
  assert.strictEqual(p.data.week.title, '周报');
});

console.log('— 页面渲染 —');
t('预览场景：真实页面数据 + WXML 能渲染出关键内容（模板写错字段 / 标签没配对在这里就能发现）', () => {
  const { pageHtml } = require('../scripts/preview-pages');
  const scenes = require('../scripts/preview-scenes');
  const expected = {
    '首页-期末复习+明天预告': ['今日目标达成', '今天复习这些单元', '明天周三', '距离寒假还有 18 天'],
    '首页-放假回顾': ['2026 学年第一学期结束啦'],
    '日历': ['cell-badge', '这天获得的勋章', '当天练习'],
    '成长': ['离「', '0/30 小时', '心愿「买一本新书」'],
    '小铺-心愿': ['★ 我的心愿', 'sp-bar-fill'],
    '古诗': ['今天背这首', '天前背过'],
    '家长-首页': ['今日目标已达成', '小豆', '期末复习', '已过 1/22 个单元'],
    '家长-留言': ['给孩子留言', '发送给孩子'],
    '引导': ['你在读几年级'],
    '错题本': ['口算错题（1）', '小卷错题（3）', '只练这组'],
    '错题复习': ['第 1/4 题'],
    '记忆卡-牌组': ['已掌握 0/26'],
    '记忆卡-翻卡': ['点卡片看答案'],
    '口算': ['第 1/20 题'],
    '跟读': ['Good morning.', 'Unit 6'],
    '小卷-答题': ['第 1/10 题'],
    '家长-报告': ['家长报告'],
    '学期报告': ['2026 学年第一学期'],
    '打卡详情': ['课外阅读', '保存打卡'],
    '我的': ['小豆', '孩子资料'],
    '任务管理': ['课文朗读'],
    '小卷完成-新勋章': ['获得新勋章 💯 满分小卷'],
  };
  assert.deepStrictEqual(Object.keys(scenes).sort(), Object.keys(expected).sort(), '新场景要写上期望内容');
  Object.keys(scenes).forEach(name => {
    const { route, data } = scenes[name]();
    const body = pageHtml(route, data).split('<page>')[1];
    expected[name].forEach(s => assert(body.indexOf(s) > -1, name + ' 应包含「' + s + '」'));
    assert(!/undefined|NaN|\[object Object\]/.test(body), name + ' 出现 undefined / NaN：' + (body.match(/.{30}(undefined|NaN|\[object Object\]).{20}/) || [''])[0]);
  });
});

chain.then(() => {
  console.log('\n页面流程全部通过：' + passed + ' 项 ✓');
}).catch(e => {
  console.error('\n✗ 页面流程测试失败：' + ((e && e.message) || e));
  console.error(e && e.stack);
  process.exit(1);
});
