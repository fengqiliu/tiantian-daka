// 明天预告：今天必做完成后，告诉孩子明天和今天哪里不一样（轮换任务、周末、放假 / 开学），好提前准备
// 纯逻辑，只读任务清单与校历
const T = require('./tasks');
const D = require('./date');
const CAL = require('./calendar-config');

const MAX_NAMES = 3;

// → { date, title, extras: [{ id, emoji, name, must }] }；extras 是明天有、今天没有的任务（必做在前）
function preview(grade, today) {
  const date = D.addDays(today, 1);
  const holToday = CAL.holidayAt(today);
  const holTomorrow = CAL.holidayAt(date);
  const day = '明天' + D.weekLabel(date);
  let title;
  if (holTomorrow && !holToday) title = day + '开始放' + holTomorrow.name + ' ' + holTomorrow.emoji;
  else if (!holTomorrow && holToday) title = day + '开学啦 🎒';
  else if (!holTomorrow && D.isWeekend(date) && !D.isWeekend(today)) title = day + '是周末，户外活动变成必做 🌞';
  else if (!holTomorrow && !D.isWeekend(date) && D.isWeekend(today)) title = day + '上学，记得整理书包 🎒';
  else title = day;
  const have = {};
  T.generateDailyTasks(grade, today).forEach(t => { have[t.id] = true; });
  const extras = T.generateDailyTasks(grade, date)
    .filter(t => !have[t.id])
    .sort((a, b) => (b.must ? 1 : 0) - (a.must ? 1 : 0))
    .map(t => ({ id: t.id, emoji: t.emoji, name: t.name, must: !!t.must }));
  return { date, title, extras };
}

// 首页一行文案：标题 + 「多了 古诗、写字」（最多列 3 个）
function line(p) {
  if (!p) return '';
  if (!p.extras.length) return p.title;
  const names = p.extras.slice(0, MAX_NAMES).map(t => t.emoji + t.name).join('、');
  return p.title + ' · 多了 ' + names + (p.extras.length > MAX_NAMES ? ' 等 ' + p.extras.length + ' 项' : '');
}

module.exports = { preview, line };
