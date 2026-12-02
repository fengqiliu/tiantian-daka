// 单元掌握度：小卷历史按「科目 · 单元」累计答题数，判定掌握 / 再练练 / 题少，挑最薄弱的单元
// 唯一实现——单元星图、家长报告各单元掌握、周报「需关注」、今日一练薄弱单元、学期报告、周报推送都用这里。
// 纯逻辑、只依赖 subjects.js：weeklyReport 云函数 lib 里有副本（scripts/sync-cloud-libs.js 复制，勿直接改副本）
const SUBJ = require('./subjects');

// 答题少于 MIN 题不下结论（'few'）；正确率（四舍五入）≥ PCT 为掌握，否则需要再练
const MIN = 3;
const PCT = 80;

// history：小卷历史 [{ subject, units: [{ unit, total, correct }] }] → { 'math#3': { subject, unit, total, correct, wrongOpen } }
function tally(history) {
  const by = {};
  (history || []).forEach(h => (h.units || []).forEach(u => {
    const key = h.subject + '#' + u.unit;
    const row = by[key] || (by[key] = { subject: h.subject, unit: u.unit, total: 0, correct: 0, wrongOpen: 0 });
    row.total += u.total || 0;
    row.correct += u.correct || 0;
  }));
  return by;
}

function classify(row) {
  const rate = row.total ? Math.round((row.correct / row.total) * 100) : null;
  const status = row.total < MIN ? 'few' : rate >= PCT ? 'mastered' : 'practice';
  return { ...row, subjectName: SUBJ.nameOf(row.subject), label: SUBJ.unitLabel(row.unit), rate, status };
}

// 各单元掌握情况（按科目、单元排序）；quizWrong（可选）把错题本里没销账的题数记到 wrongOpen
function unitMastery(history, quizWrong) {
  const by = tally(history);
  (quizWrong || []).forEach(w => {
    const unit = (w.question || {}).unit;
    if (!unit) return;
    const key = w.subject + '#' + unit;
    const row = by[key] || (by[key] = { subject: w.subject, unit, total: 0, correct: 0, wrongOpen: 0 });
    row.wrongOpen++;
  });
  return Object.values(by).sort(SUBJ.compareUnits).map(classify);
}

// 最薄弱的单元：需要再练的单元里正确率最低的一个；没有返回 null
function weakest(history) {
  return unitMastery(history).filter(u => u.status === 'practice').sort((a, b) => a.rate - b.rate)[0] || null;
}

module.exports = { MIN, PCT, tally, classify, unitMastery, weakest };
