// 期末复习计划：倒计时期间把全册单元摊到每天，弱的先复习（纯逻辑，不落盘，每次由小卷历史推出）
// - 「复习过」= 倒计时窗口内这个单元答满 REVIEWED_MIN 题（单元小卷 / 冲刺卷 / 今日一练都算）
// - 全部过完一遍后，每天再练一个仍然薄弱的单元（都掌握了就没有）
// - 当天清单只看今天之前的历史来排，做完一个打勾，不会边做边换；没做完的第二天自动重排
const QZ = require('./quiz');
const MASTERY = require('./mastery');
const SUBJ = require('./subjects');
const D = require('./date');

const REVIEWED_MIN = 5;
const BUFFER_DAYS = 7; // 期末考试一般早于放假，争取放假前一周过完一遍
const MAX_PER_DAY = 3; // 每天最多 3 个单元，不加太多负担

const keyOf = u => u.subject + '#' + u.unit;
const RANK = { practice: 0, few: 1, mastered: 2 };

// 复习顺序：再练练（正确率低的在前）→ 没练过 / 题少 → 已掌握；同一档各科轮流，期末综合放最后
function _ordered(history) {
  const tally = MASTERY.tally(history);
  const rows = [];
  QZ.starMap([]).forEach(s => s.units.forEach((u, i) => {
    const t = tally[s.subject + '#' + u.unit] || { subject: s.subject, unit: u.unit, total: 0, correct: 0 };
    rows.push({ ...MASTERY.classify(t), pos: i });
  }));
  const rank = r => (r.unit === SUBJ.FINAL_UNIT ? 9 : RANK[r.status]);
  return rows.sort((a, b) => rank(a) - rank(b)
    || (a.status === 'practice' && b.status === 'practice' ? a.rate - b.rate : 0)
    || a.pos - b.pos
    || SUBJ.compareUnits(a, b));
}

// countdown：calendar-config.examCountdown 的结果；windowDays：倒计时窗口天数
// → { today: [{ subject, unit, name, status, done }], reviewed, total }
function plan(history, today, countdown, windowDays) {
  const from = D.addDays(countdown.start, -windowDays);
  const inWindow = (history || []).filter(h => { const d = D.dateOfTs(h.at); return d >= from && d <= today; });
  const reviewedIn = list => {
    const t = MASTERY.tally(list);
    return u => (t[keyOf(u)] || { total: 0 }).total >= REVIEWED_MIN;
  };
  const doneNow = reviewedIn(inWindow);
  const doneBefore = reviewedIn(inWindow.filter(h => D.dateOfTs(h.at) < today));
  const units = _ordered((history || []).filter(h => D.dateOfTs(h.at) < today));
  const left = units.filter(u => !doneBefore(u));
  const days = Math.max(1, countdown.daysLeft - BUFFER_DAYS);
  const quota = Math.min(MAX_PER_DAY, Math.ceil(left.length / days));
  const again = !left.length;
  const doneToday = reviewedIn(inWindow.filter(h => D.dateOfTs(h.at) === today));
  const list = again ? units.filter(u => u.status === 'practice').sort((a, b) => a.rate - b.rate).slice(0, 1) : left.slice(0, quota);
  return {
    today: list.map(u => ({ subject: u.subject, unit: u.unit, name: u.subjectName + u.label, status: u.status, done: (again ? doneToday : doneNow)(u) })),
    reviewed: units.filter(doneNow).length,
    total: units.length,
  };
}

// 冲刺卷今天做哪科：最久没做冲刺卷的一科（都没做过按 数学 → 语文 → 英语）
function sprintSubject(history) {
  const last = {};
  (history || []).filter(h => h.sprint).forEach(h => { last[h.subject] = Math.max(last[h.subject] || 0, h.at || 0); });
  return SUBJ.ORDER.slice().sort((a, b) => (last[a] || 0) - (last[b] || 0))[0];
}

module.exports = { REVIEWED_MIN, BUFFER_DAYS, MAX_PER_DAY, plan, sprintSubject };
