// 预览场景（scripts/preview-pages.js 用）：每个场景准备一份模拟数据，加载真实页面，返回 { route, data }
const H = require('../test/page-harness');
const store = require('../utils/store');
const C = require('../utils/checkin');
const D = require('../utils/date');
const T = require('../utils/tasks');
const SHOP = require('../utils/shop');
const cloud = require('../utils/cloud');
const AWARD = require('../utils/award');
const AR = require('../utils/arithmetic');
const QZ = require('../utils/quiz');
const FC = require('../utils/flashcards');

const tap = dataset => ({ currentTarget: { dataset } });

// 一年级孩子，用了 20 天：每天必做，隔天一首诗，几张小卷
function seed(today) {
  store.clearAll();
  H.resetUI();
  H.restoreNow();
  cloud.init('');
  store.saveProfile({ role: 'child', grade: 1, nickname: '小豆', avatar: '🦊', onboarded: true, guideSeen: true });
  const poems = ['咏鹅', '江南', '画', '悯农（其二）'];
  for (let i = 20; i >= 0; i--) {
    const date = D.addDays(today, -i);
    H.setToday(date);
    if (i % 6 !== 5) T.mustTaskIds(1, date).forEach(id => C.upsertRecord(date, id, 20, 3, ''));
    if (i % 5 === 0 && poems.length) C.upsertRecord(date, 'chinese_poem', 1, 3, '会背《' + poems.shift() + '》');
    if (i % 7 === 0) QZ.saveHistory({ subject: 'math', total: 10, correct: 6 + (i % 3), label: '良好', units: [{ unit: 3 + (i % 4), total: 10, correct: 6 + (i % 3) }] });
    if (i % 3 === 0) AR.saveSession({ date, level: 'add20carry', total: 20, correct: 18 });
    AWARD.award(date);
  }
  H.setToday(today);
}
// 几道口算、小卷错题
function seedWrong() {
  AR.buildSession('add20carry', 1, () => 0.3).forEach(p => AR.markResult(p, false, 'add20carry'));
  ['math', 'chinese', 'english'].forEach(s => QZ.markResult(QZ.poolFor(s)[3], false));
}

// 换成家长手机：孩子的数据作为同步缓存
function asParent() {
  const s = { records: store.getRecordsRaw(), badges: store.getBadges(), quiz: store.getQuizHistory(), drill: store.getDrillHistory() };
  store.clearAll();
  cloud.init('preview');
  store.saveProfile({ role: 'parent', grade: 0, nickname: '妈妈', avatar: '👩', onboarded: true, guideSeen: true });
  store.saveChildData({ role: 'child', grade: 1, nickname: '小豆', avatar: '🦊' }, s.records, s.badges, { drill: s.drill, quiz: s.quiz }, null, null);
}
const open = (route, fn) => { const p = H.load(route); if (fn) fn(p); return { route, data: p.data }; };
const show = p => p.onShow();

module.exports = {
  '首页-期末复习+明天预告': () => { seed('2027-01-05'); return open('pages/index/index', show); },
  '首页-放假回顾': () => { seed('2027-01-24'); return open('pages/index/index', show); },
  '日历': () => { seed('2027-01-05'); return open('pages/calendar/calendar', show); },
  '成长': () => { seed('2027-01-05'); SHOP.setWish('r-book'); return open('pages/growth/growth', show); },
  '小铺-心愿': () => { seed('2027-01-05'); SHOP.setWish('r-book'); return open('pages/shop/shop', p => p.onLoad({})); },
  '古诗': () => { seed('2027-01-05'); return open('pages/poems/poems', p => p.onLoad()); },
  '家长-首页': () => { seed('2027-01-05'); asParent(); return open('pages/index/index', show); },
  '家长-报告': () => { seed('2027-01-05'); asParent(); return open('pages/report/report', p => { if (p.onLoad) p.onLoad({}); if (p.onShow) p.onShow(); }); },
  '学期报告': () => { seed('2027-01-05'); return open('pages/term/term', p => p.onLoad({})); },
  '打卡详情': () => { seed('2027-01-05'); return open('pages/task-detail/task-detail', p => p.onLoad({ taskId: 'chinese_reading_ext', date: '2027-01-05' })); },
  '我的': () => { seed('2027-01-05'); return open('pages/profile/profile', show); },
  '任务管理': () => { seed('2027-01-05'); return open('pages/tasks-manage/tasks-manage', p => p.onLoad()); },
  '引导': () => { store.clearAll(); H.resetUI(); return open('pages/onboarding/onboarding', p => p.pickRole(tap({ role: 'child' }))); },
  '错题本': () => { seed('2027-01-05'); seedWrong(); return open('pages/wrong-book/wrong-book', p => { if (p.onLoad) p.onLoad({}); p.onShow(); }); },
  '错题复习': () => { seed('2027-01-05'); seedWrong(); H.setToday('2027-01-08'); return open('pages/review/review', p => { p.onLoad({}); p.start(); }); },
  '记忆卡-牌组': () => { seed('2027-01-05'); return open('pages/flashcards/flashcards', p => { p.onLoad({}); p.onShow(); }); },
  '记忆卡-翻卡': () => { seed('2027-01-05'); return open('pages/flashcards/flashcards', p => { p.onLoad({}); p.onStart(tap({ id: FC.DECKS[0].id })); }); },
  '口算': () => { seed('2027-01-05'); return open('pages/math-drill/math-drill', p => p.onLoad()); },
  '跟读': () => { seed('2027-01-05'); return open('pages/read-aloud/read-aloud', p => p.onLoad()); },
  '小卷-答题': () => { seed('2027-01-05'); return open('pages/quiz/quiz', p => p.onLoad({ subject: 'chinese', unit: '3' })); },
  '家长-留言': () => { seed('2027-01-05'); asParent(); return open('pages/cheer/cheer', p => p.onLoad({})); },
  '小卷完成-新勋章': () => {
    seed('2027-01-05');
    return open('pages/quiz/quiz', p => {
      p.onLoad({ mode: 'sprint' });
      while (p.data.phase === 'play') {
        const c = p.data.cards[p.data.idx];
        if (c.type === 'multi') { c.answerSet.forEach(i => p.onOption(tap({ index: i }))); p.onMultiSubmit(); } else p.onOption(tap({ index: c.answerIndex }));
      }
    });
  },
};
