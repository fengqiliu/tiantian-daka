// 激励体系：称号（星星等级）+ 勋章
const store = require('./store');
const C = require('./checkin');
const D = require('./date');

// 称号门槛（按总星星）
const RANKS = [
  { min: 0, name: '见习小达人', emoji: '🌱' },
  { min: 50, name: '铜星小达人', emoji: '🥉' },
  { min: 150, name: '银星小达人', emoji: '🥈' },
  { min: 350, name: '金星小达人', emoji: '🥇' },
  { min: 700, name: '传奇小达人', emoji: '👑' },
];

function rankInfo(totalStars) {
  let idx = 0;
  for (let i = 0; i < RANKS.length; i++) if (totalStars >= RANKS[i].min) idx = i;
  const cur = RANKS[idx];
  const next = RANKS[idx + 1] || null;
  const pct = next ? Math.min(100, Math.round(((totalStars - cur.min) / (next.min - cur.min)) * 100)) : 100;
  return { ...cur, totalStars, next, pct };
}

// 勋章定义：check(ctx) 返回是否达成；累计 / 计数类写成 goal（怎么数、数到几、单位），
// 达成判定与勋章墙进度都从 goal 派生，门槛只写一处
// 奖励星（bonus）统一从 checkin.BADGE_BONUS 取，避免与 totalStars 的计算表两处失配
const BADGE_DEFS = [
  { id: 'first_checkin', name: '第一次的勇气', emoji: '🎉', desc: '完成第一次打卡', goal: { of: c => c.totalRecords, target: 1, unit: '次' } },
  { id: 'perfect_day', name: '完美一天', emoji: '💯', desc: '某天完成全部必做任务', check: c => c.hasPerfectDay },
  { id: 'streak_7', name: '一周坚持王', emoji: '🔥', desc: '连续打卡 7 天', goal: { of: c => Math.max(c.streak.current, c.streak.best), target: 7, unit: '天' } },
  { id: 'streak_30', name: '月度坚持王', emoji: '🌙', desc: '连续打卡 30 天', goal: { of: c => Math.max(c.streak.current, c.streak.best), target: 30, unit: '天' } },
  { id: 'streak_100', name: '百日挑战王', emoji: '🏆', desc: '连续打卡 100 天', goal: { of: c => Math.max(c.streak.current, c.streak.best), target: 100, unit: '天' } },
  { id: 'full_week', name: '全勤小明星', emoji: '🌟', desc: '一整周每天都达成目标', check: c => c.hasFullWeek },
  { id: 'reader_10h', name: '朗读者', emoji: '🎙️', desc: '累计朗读 10 小时', goal: { of: c => c.sum(['chinese_read']) / 60, target: 10, unit: '小时' } },
  { id: 'calc_1000', name: '口算小能手', emoji: '🧮', desc: '累计口算 1000 题', goal: { of: c => c.sum(['math_calc']), target: 1000, unit: '题' } },
  { id: 'rope_10k', name: '跳绳小飞人', emoji: '🪢', desc: '累计跳绳 10000 个', goal: { of: c => c.sum(['pe_rope']), target: 10000, unit: '个' } },
  { id: 'bookworm', name: '小书虫', emoji: '📚', desc: '累计课外阅读 30 小时', goal: { of: c => c.sum(['chinese_reading_ext']) / 60, target: 30, unit: '小时' } },
  { id: 'sunshine', name: '阳光少年', emoji: '🌞', desc: '累计户外活动 50 小时', goal: { of: c => c.sum(['pe_outdoor']) / 60, target: 50, unit: '小时' } },
  { id: 'writer', name: '小作家萌芽', emoji: '📔', desc: '累计完成 10 篇日记', goal: { of: c => c.sum(['chinese_diary']), target: 10, unit: '篇' } },
  { id: 'first_redeem', name: '兑换初体验', emoji: '🛍️', desc: '第一次用积分兑换奖品', goal: { of: c => c.redemptions, target: 1, unit: '次' } },
  { id: 'quiz_fan', name: '小卷爱好者', emoji: '📝', desc: '完成 3 次每周一卷', goal: { of: c => c.quizSessions.length, target: 3, unit: '次' } },
  { id: 'quiz_perfect', name: '满分小卷', emoji: '💯', desc: '一次 10 题小卷全对', check: c => c.quizSessions.some(x => (x.total || 0) >= 10 && x.correct === x.total) },
  { id: 'poem_6', name: '背诗小能手', emoji: '📜', desc: '累计背诵 6 首古诗', goal: { of: c => c.poemCount, target: 6, unit: '首' } },
  { id: 'drill_perfect_3', name: '口算满分王', emoji: '🎯', desc: '口算挑战满分 3 次（每次 ≥10 题）', goal: { of: c => c.drillPerfectCount, target: 3, unit: '次' } },
  { id: 'review_7', name: '错题克星', emoji: '🛡️', desc: '累计 7 天完成错题复习', goal: { of: c => c.reviewDays, target: 7, unit: '天' } },
  { id: 'daily_7', name: '天天练', emoji: '🎯', desc: '今日一练连续 7 天', goal: { of: c => c.dailyStreak(), target: 7, unit: '天' } },
  { id: 'deck_master', name: '小小字典', emoji: '📖', desc: '任意一个记忆卡牌组全部掌握', check: c => c.flashFullDecks() >= 1 },
  { id: 'units_lit', name: '单元点灯人', emoji: '🗺️', desc: '任意一科全册单元都点亮 2 颗星', check: c => c.starMap().some(s => s.units.every(u => u.stars >= 2)) },
].map(d => ({
  ...d,
  check: d.goal ? c => d.goal.of(c) >= d.goal.target : d.check,
  bonus: C.BADGE_BONUS[d.id] || 0,
}));

// 每次打卡保存后调用：评估新勋章并落盘，返回本次新获得列表
// today 参数可注入（测试用），生产环境省略
// 判定上下文只读传入的数据 data = { records, grade, quizHistory, drillSessions, reviewLog, dailyLog, flashcards, redemptions? }
// （形状同 CTX.scope()），孩子端与家长端（读孩子同步过来的缓存）都能算；redemptions 不同步，家长端没有时为 undefined
function contextOf(data, today) {
  const records = data.records || [];
  const quiz = data.quizHistory || [];
  return {
    totalRecords: records.length,
    streak: C.streaks(records, today),
    sum: ids => C.aggregateSum(records, ids),
    hasPerfectDay: C.hasPerfectDay(records, data.grade),
    hasFullWeek: C.hasFullWeek(records, data.grade, today),
    redemptions: Array.isArray(data.redemptions) ? data.redemptions.length : undefined,
    quizSessions: quiz,
    drillPerfectCount: (data.drillSessions || []).filter(s => (s.total || 0) >= 10 && s.correct === s.total).length,
    poemCount: C.aggregateSum(records, ['chinese_poem']),
    reviewDays: (data.reviewLog || []).length,
    // 单元星图按需计算（延迟 require：quiz 依赖题库，只有用到时才加载）
    starMap: () => require('./quiz').starMap(quiz),
    flashFullDecks: () => require('./flashcards').summary(data.flashcards || {}).fullDecks,
    dailyStreak: () => require('./daily').streak(quiz, today || D.todayStr(), data.dailyLog || []),
  };
}

// 本机（孩子端）判定用的数据
function localData(records, profile) {
  return {
    records, grade: (profile && Number(profile.grade)) || 3,
    quizHistory: store.getQuizHistory(), drillSessions: store.getDrillHistory(), reviewLog: store.getReviewLog(),
    dailyLog: store.getDailyLog(), flashcards: store.getFlashcards(), redemptions: store.getRedemptions(),
  };
}

function evaluate(records, profile, today) {
  const ctx = contextOf(localData(records, profile), today);
  const earned = store.getBadges();
  const have = new Set(earned.map(b => b.id));
  const fresh = [];
  BADGE_DEFS.forEach(def => {
    if (!have.has(def.id) && def.check(ctx)) {
      const b = { id: def.id, earnedAt: Date.now() };
      fresh.push(b);
      earned.push(b);
    }
  });
  if (fresh.length) store.saveBadges(earned);
  return fresh;
}

function badgeById(id) { return BADGE_DEFS.find(b => b.id === id) || null; }

// 勋章墙视图数据（badgesList 供家长端传入孩子的勋章缓存）
function badgeWall(records, profile, badgesList) {
  const grade = (profile && Number(profile.grade)) || 3;
  const earned = badgesList || store.getBadges();
  const have = {};
  earned.forEach(b => { have[b.id] = b.earnedAt; });
  return BADGE_DEFS.map(def => ({
    id: def.id, name: def.name, emoji: def.emoji, desc: def.desc, bonus: def.bonus,
    earnedAt: have[def.id] || 0,
    earned: !!have[def.id],
  }));
}

// 还没拿到的计数类勋章进度：data 同 contextOf（页面传 CTX.scope()，含 badges 已获列表；孩子端另带 redemptions）
// → { [id]: { cur, target, unit, pct } }，cur 不超过 target；算不出的（家长端的兑换次数）不给
function progress(data, today) {
  const ctx = contextOf(data, today);
  const have = new Set((data.badges || []).map(b => b.id));
  const out = {};
  BADGE_DEFS.forEach(def => {
    if (!def.goal || have.has(def.id)) return;
    const v = def.goal.of(ctx);
    if (typeof v !== 'number' || isNaN(v)) return;
    const cur = Math.min(def.goal.target, Math.max(0, Math.floor(v)));
    out[def.id] = { cur, target: def.goal.target, unit: def.goal.unit, pct: Math.floor(cur * 100 / def.goal.target) };
  });
  return out;
}

// 最接近的一枚：进度最高且没满的（满了说明下次判定就会发）；同进度取靠前定义的
function nearest(prog) {
  let best = null;
  BADGE_DEFS.forEach(def => {
    const p = prog[def.id];
    if (p && p.cur > 0 && p.cur < p.target && (!best || p.pct > best.pct)) best = { ...p, id: def.id, name: def.name, emoji: def.emoji };
  });
  return best;
}

// 按获得日期（本地日期）归组：{ 'YYYY-MM-DD': [勋章定义…] }；日历标记与单日明细用
function byDate(badgesList) {
  const out = {};
  (badgesList || []).forEach(b => {
    const def = badgeById(b && b.id);
    const date = def ? D.dateOfTs(b.earnedAt) : '';
    if (date) (out[date] = out[date] || []).push(def);
  });
  return out;
}

module.exports = { RANKS, rankInfo, BADGE_DEFS, evaluate, badgeById, badgeWall, progress, nearest, byDate };
