// 日历单日明细「当天练习」：从口算会话、小卷历史、错题复习日志、今日一练日志汇总某一天做过的练习
// 只读 scope() 里的数据，孩子端 / 家长端（读孩子同步过来的缓存）通用
const D = require('./date');
const SUBJ = require('./subjects');

const sumOf = list => list.reduce((a, x) => ({ total: a.total + (x.total || 0), correct: a.correct + (x.correct || 0) }), { total: 0, correct: 0 });
const score = s => '答对 ' + s.correct + '/' + s.total;
// 小卷历史只有今日一练的条目带 date，其余按完成时间换算成本地日期
const quizDate = q => q.date || (typeof q.at === 'number' ? D.formatDate(new Date(q.at)) : '');

function dayPractice(data, date) {
  if (!date) return [];
  const d = data || {};
  const out = [];
  const daily = (d.quizHistory || []).filter(q => q.daily && quizDate(q) === date);
  if (daily.length || (d.dailyLog || []).indexOf(date) > -1) {
    out.push({ key: 'daily', emoji: '🎯', name: '今日一练', detail: daily.length ? '小卷部分' + score(sumOf(daily)) : '做完了' });
  }
  const drills = (d.drillSessions || []).filter(s => s && s.date === date && s.total > 0);
  if (drills.length) out.push({ key: 'drill', emoji: '🧮', name: '口算', detail: drills.length + ' 次 · ' + score(sumOf(drills)) });
  (d.quizHistory || [])
    .filter(q => q && !q.daily && q.total > 0 && quizDate(q) === date)
    .sort((a, b) => (a.at || 0) - (b.at || 0))
    .forEach((q, i) => out.push({
      key: 'quiz' + i,
      emoji: '📝',
      name: q.sprint ? '期末冲刺卷' : SUBJ.nameOf(q.subject) + '小卷',
      detail: (q.label ? q.label + ' · ' : '') + score(q),
    }));
  const rv = (d.reviewLog || []).filter(r => r && r.date === date && r.total > 0);
  if (rv.length) out.push({ key: 'review', emoji: '🔁', name: '错题复习', detail: score(sumOf(rv)) });
  return out;
}

module.exports = { dayPractice };
