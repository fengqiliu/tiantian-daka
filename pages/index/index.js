const store = require('../../utils/store');
const T = require('../../utils/tasks');
const C = require('../../utils/checkin');
const D = require('../../utils/date');
const POEMS = require('../../utils/poems');
const CTX = require('../../utils/context');
const cloud = require('../../utils/cloud');
const CAL = require('../../utils/calendar-config');
const RV = require('../../utils/review');
const REPORT = require('../../utils/report');
const CHEER = require('../../utils/cheer');
const GOALS = require('../../utils/goals');
const TM = require('../../utils/timer');
const GD = require('../../utils/guide');
const DAILY = require('../../utils/daily');
const UI = require('../../utils/display');
const TMR = require('../../utils/tomorrow');
const TERM = require('../../utils/term');
const EXAM = require('../../utils/exam-plan');
const SUBJ = require('../../utils/subjects');

Page({
  data: {
    // 公共
    isParent: false,
    // 孩子模式
    dateLabel: '',
    dayTag: '',
    tomorrow: '', // 今天必做完成后显示明天预告
    recap: null,  // 学期 / 假期刚结束一周内：去看上一时段的成长报告
    greeting: '',
    nickname: '',
    gradeLabel: '',
    sections: [],
    done: 0,
    total: 0,
    pct: 0,
    starsToday: 0,
    totalStars: 0,
    streak: 0,
    reviewDue: 0,
    exam: null, // 期末倒计时卡
    guide: null, // 首次使用引导卡片
    daily: null, // 今日一练卡片
    childDaily: '', // 家长首页：孩子今日一练
    childExam: null, // 家长首页：期末倒计时期间孩子的复习进度
    assignment: null, // 家长布置的练习（孩子首页）
    reviewDone: false,
    cheer: null, // { cheer, unread }：家长留言横幅
    reactions: CHEER.REACTIONS,
    childReply: null, // 家长端：孩子最近一次回复 { text, reaction }
    goal: null,  // 本周小目标 { label, emoji, current, target, pct, done }；null = 还没定
    timing: null, // 进行中的计时 { taskId, date, name, emoji, minutes, reached, paused }
    // 家长端同字段 childGoal
    // 家长模式
    bound: false,
    bindCode: '',
    childName: '',
    childGradeLabel: '',
    childStars: 0,
    childStreak: 0,
    childSections: [],
    childDone: 0,
    childTotal: 0,
    childPct: 0,
    weekStrip: [],
    weekly: null,
    childGoal: null,
    cloudOff: false,
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 0 });
    }
    const profile = store.getProfile();
    if (!profile || !profile.onboarded) {
      wx.reLaunch({ url: '/pages/onboarding/onboarding' });
      return;
    }
    // 引导停在第几步：切到后台再回来时接着看（页面实例还在），首次进入从第 1 步开始
    this.guideStep = this.guideStep || 0;
    this.setData({ guide: GD.view(profile, this.guideStep), big: UI.bigFont() });
    const s = CTX.scope();
    if (s.role === 'parent') {
      this.setData({ isParent: true });
      this.refreshParent();
    } else {
      this.setData({ isParent: false });
      this.refreshChild(s.profile);
      cloud.syncAll(); // 节流 1 分钟，静默失败
      this.refreshCheers();
      this.refreshAssignments();
    }
  },

  // ── 孩子模式（本机打卡）──
  refreshChild(profile) {
    const grade = Number(profile.grade) || 3;
    const today = D.todayStr();
    const tasks = T.generateDailyTasks(grade, today);
    const records = C.getDayRecords(today);
    const comp = C.dayCompletion(tasks, records);
    const all = store.getRecords();
    // 周目标：先检查新达成（盖章 +5⭐），再算总星数
    const goalData = { records: all, grade, reviewLog: store.getReviewLog() };
    const fresh = GOALS.checkAchievements(goalData, today);
    if (fresh.length) {
      wx.showToast({ title: '🎯 周目标达成 +' + C.GOAL_BONUS + ' ⭐', icon: 'none' });
      cloud.syncAll();
    }

    this.setData({
      dateLabel: D.dateLabel(today),
      dayTag: this.dayTag(today),
      greeting: D.greeting(new Date().getHours()),
      nickname: profile.nickname,
      gradeLabel: '上海 · ' + grade + ' 年级',
      sections: this.buildSections(tasks, records, POEMS.recommend(all, today)),
      done: comp.done,
      total: comp.total,
      pct: comp.total ? Math.round((comp.done / comp.total) * 100) : 0,
      mustDone: comp.allMustDone,
      starsToday: comp.stars + (comp.allMustDone ? 1 : 0),
      tomorrow: comp.allMustDone ? TMR.line(TMR.preview(grade, today)) : '',
      recap: TERM.recap(all, today),
      totalStars: C.totalStars(all, grade, store.getBadges(), store.getGoals()),
      streak: C.streaks(all).current,
      reviewDue: RV.dueCount(today),
      reviewDone: RV.reviewedToday(today),
      cheer: CHEER.banner(store.getCheers()),
      goal: this.goalView(store.getGoals(), goalData, today),
      timing: this.timingView(),
      exam: this.examView(tasks, records, today, store.getQuizHistory()),
      daily: grade === 1 ? this.dailyView() : null,
      assignment: this.assignmentView(),
    });
  },

  // 期末倒计时卡：今日清单里有「期末冲刺」（一年级、放假前 3 周）时显示
  examView(tasks, records, today, history) {
    const cd = CAL.examCountdown(today, T.sprintDays() || undefined);
    if (!cd || !tasks.some(t => t.id === 'exam_sprint')) return null;
    return {
      subjectName: SUBJ.nameOf(EXAM.sprintSubject(history)),
      plan: EXAM.plan(history, today, cd, T.sprintDays()),
      title: '距离' + cd.name + '还有 ' + cd.daysLeft + ' 天',
      emoji: cd.emoji,
      done: records.some(r => r.taskId === 'exam_sprint'),
    };
  },

  // 引导卡片：下一步 / 最后一步「开始使用」/ 跳过（都会记住，不再弹）
  onGuideNext() {
    const profile = store.getProfile();
    const next = GD.view(profile, (this.guideStep || 0) + 1);
    if (next) {
      this.guideStep = (this.guideStep || 0) + 1;
      this.setData({ guide: next });
    } else {
      this.onGuideSkip();
    }
  },

  onGuideSkip() {
    store.saveProfile(GD.markSeen(store.getProfile()));
    this.setData({ guide: null });
  },

  // 今日一练卡片：一年级才显示（题库是一年级上册内容）
  dailyView() {
    const today = D.todayStr();
    const hist = store.getQuizHistory();
    const done = DAILY.doneOn(today, hist);
    const n = DAILY.streak(hist, today, store.getDailyLog());
    return {
      done,
      streakText: !n ? '' : done ? '已连续 ' + n + ' 天' : '已连续 ' + n + ' 天，今天接着练',
      title: '今日一练',
      desc: '3 题口算 + 5 题小卷 + 3 张记忆卡，约 4 分钟',
    };
  },

  // 家长布置的练习：首页显示最早一份还没做的（缓存，云端拉到后刷新）
  assignmentView() {
    const open = store.getAssignments().filter(a => !a.doneAt);
    if (!open.length) return null;
    const a = open[open.length - 1];
    return { id: a.id, kind: a.kind || 'unit', deckId: a.deckId || '', subject: a.subject, unit: a.unit, label: a.label, more: open.length - 1 };
  },

  refreshAssignments() {
    if (!cloud.isAvailable()) return;
    cloud.assignmentList().then(res => {
      if (res && res.ok) this.setData({ assignment: this.assignmentView() });
    });
  },

  goAssignment() {
    const a = this.data.assignment;
    if (!a) return;
    wx.navigateTo({ url: a.kind === 'deck'
      ? '/pages/flashcards/flashcards?deck=' + a.deckId + '&assign=' + a.id
      : '/pages/quiz/quiz?subject=' + a.subject + '&unit=' + a.unit + '&assign=' + a.id });
  },

  goDaily() {
    wx.navigateTo({ url: '/pages/review/review?mode=today' });
  },

  goSprint() {
    wx.navigateTo({ url: '/pages/quiz/quiz?mode=sprint' });
  },

  // 复习计划里点一个单元：直接开这个单元的小卷
  goPlanUnit(e) {
    const { subject, unit } = e.currentTarget.dataset;
    wx.navigateTo({ url: '/pages/quiz/quiz?subject=' + subject + '&unit=' + unit });
  },

  // 进行中的计时（首页只在打开时刷新，精确读秒在任务页）
  timingView() {
    const st = TM.getActive();
    if (!st) return null;
    const def = T.getTaskDef(st.taskId) || {};
    const v = TM.view(st);
    return { taskId: st.taskId, date: st.date, name: def.name || '', emoji: def.emoji || '⏱', minutes: v.minutes, reached: v.reached, paused: v.paused };
  },

  goTiming() {
    const t = this.data.timing;
    if (!t) return;
    wx.navigateTo({ url: '/pages/task-detail/task-detail?taskId=' + t.taskId + '&date=' + t.date });
  },

  // 本周目标视图（孩子 / 家长共用）；没定目标返回 null
  goalView(goals, data, today) {
    const monday = D.mondayOf(today);
    const g = goals[monday];
    if (!g) return null;
    const p = GOALS.progress(g, data, monday, today);
    return { label: g.label, emoji: g.emoji, current: p.current, target: p.target, pct: p.pct, done: p.done || !!g.achievedAt };
  },

  // 定 / 换本周目标（达成后锁定）
  onGoalTap() {
    const today = D.todayStr();
    const monday = D.mondayOf(today);
    const cur = GOALS.getGoal(monday);
    if (cur && cur.achievedAt) {
      wx.showToast({ title: '本周目标已达成，下周再定新的吧', icon: 'none' });
      return;
    }
    const profile = store.getProfile() || {};
    const list = GOALS.presets(profile.grade);
    wx.showActionSheet({
      itemList: list.map(g => g.emoji + ' ' + g.label),
      success: res => {
        const picked = list[res.tapIndex];
        if (!picked || !GOALS.setGoal(monday, picked)) return;
        cloud.syncAll();
        this.refreshChild(store.getProfile());
      },
    });
  },

  // 家长留言：先显示缓存，再静默拉最新（节流 1 分钟）
  refreshCheers() {
    if (!cloud.isAvailable() || Date.now() - (this._cheersAt || 0) < 60 * 1000) return;
    this._cheersAt = Date.now();
    cloud.cheerList().then(res => {
      if (res && res.ok) this.setData({ cheer: CHEER.banner(store.getCheers()) });
    });
  },

  // 点表情回复：本地先记回复并标已读（横幅换下一条），云端 cheerReact 异步跟上
  onCheerReact(e) {
    const c = this.data.cheer && this.data.cheer.cheer;
    const reaction = e.currentTarget.dataset.r;
    if (!c || !CHEER.isReaction(reaction)) return;
    store.reactCheerLocal(c.id, reaction);
    cloud.cheerReact(c.id, reaction);
    wx.showToast({ title: '已回复' + c.from + ' ' + reaction, icon: 'none' });
    this.setData({ cheer: CHEER.banner(store.getCheers()) });
  },

  // 状态标签：假期 > 周末 > 上学日
  dayTag(today) {
    const hol = CAL.holidayAt(today);
    if (hol) return hol.name + '模式 ' + hol.emoji;
    return D.isWeekend(today) ? '周末模式 🎈' : '上学日 🏫';
  },

  // poemPick：孩子端没打卡的古诗任务卡显示「推荐背《…》」（家长端不传）
  buildSections(tasks, records, poemPick) {
    const map = {};
    records.forEach(r => { map[r.taskId] = r; });
    return T.SECTION_ORDER.map(key => {
      const meta = T.SECTIONS[key];
      const ts = tasks.filter(t => t.section === key).map(t => {
        const r = map[t.id];
        return {
          id: t.id,
          emoji: t.emoji,
          name: t.name,
          must: t.must,
          targetLabel: t.targetLabel + (t.parentConfirm ? ' · 需家长确认' : ''),
          done: !!r,
          stars: r ? r.stars : 0,
          hint: !r && t.id === 'chinese_poem' && poemPick ? (poemPick.review ? '温故《' : '推荐背《') + poemPick.title + '》' : '',
        };
      });
      return {
        key, color: meta.color, bg: meta.bg, name: meta.name,
        tasks: ts,
        done: ts.filter(x => x.done).length,
        total: ts.length,
      };
    }).filter(s => s.total > 0);
  },

  onTaskTap(e) {
    wx.navigateTo({
      url: '/pages/task-detail/task-detail?taskId=' + e.currentTarget.dataset.id + '&date=' + D.todayStr(),
    });
  },

  goReview() {
    wx.navigateTo({ url: '/pages/review/review' });
  },

  goRecap() {
    wx.navigateTo({ url: '/pages/term/term?prev=1' });
  },

  goGrowth() {
    wx.switchTab({ url: '/pages/growth/growth' });
  },

  // ── 家长模式（云端只读）──
  refreshParent() {
    if (!cloud.isAvailable()) {
      this.setData({ cloudOff: true, bound: false });
      return;
    }
    const child = store.getChildProfile();
    if (!child) {
      this.setData({ bound: false });
      return;
    }
    const s = CTX.scope();
    const grade = s.grade;
    const today = D.todayStr();
    const tasks = T.generateDailyTasks(grade, today);
    const records = s.records;
    const comp = C.dayCompletion(tasks, records.filter(r => r.date === today));

    const weekStrip = [];
    for (let i = 6; i >= 0; i--) {
      const date = D.addDays(today, -i);
      const recs = records.filter(r => r.date === date);
      let state = 'none';
      if (recs.length) {
        const c = C.dayCompletion(T.generateDailyTasks(grade, date), recs);
        state = c.allMustDone ? 'ok' : 'part';
      }
      weekStrip.push({ label: '周' + D.WEEK_CN[D.dayOfWeek(date)], state });
    }

    const todayRecords = records.filter(r => r.date === today);
    const exam = this.examView(tasks, todayRecords, today, s.quizHistory);

    this.setData({
      bound: true,
      cloudOff: false,
      childName: (child.avatar || '🦊') + ' ' + (child.nickname || '小达人'),
      childGradeLabel: '上海 · ' + grade + ' 年级',
      childSections: this.buildSections(tasks, records.filter(r => r.date === today)),
      childDone: comp.done,
      childMustDone: comp.allMustDone,
      childTotal: comp.total,
      childPct: comp.total ? Math.round((comp.done / comp.total) * 100) : 0,
      childStars: C.totalStars(records, grade, s.badges, s.goals),
      childStreak: C.streaks(records, today).current,
      weekStrip,
      weekly: this.buildWeekly(s, today),
      childGoal: this.goalView(s.goals, { records, grade, reviewLog: s.reviewLog }, today),
      childDaily: grade === 1 ? this.childDailyLine(s.quizHistory, today, s.dailyLog) : '',
      childExam: exam ? {
        title: exam.emoji + ' ' + exam.title,
        reviewed: exam.plan.reviewed,
        total: exam.plan.total,
        pct: Math.round((exam.plan.reviewed / exam.plan.total) * 100),
        line: exam.plan.today.length
          ? '今天：' + exam.plan.today.map(u => u.name + (u.done ? ' ✓' : '（还没练）')).join('、')
          : '全部单元都过了一遍 🎉',
        sprintDone: exam.done,
      } : null,
    });

    // 孩子最近一次回复（家长发出的留言列表；节流 1 分钟，失败保持原样）
    if (Date.now() - (this._repliesAt || 0) > 60 * 1000) {
      this._repliesAt = Date.now();
      cloud.cheerList().then(res => {
        if (!res || !res.ok) return;
        const c = CHEER.latestReaction(res.cheers);
        this.setData({ childReply: c ? { text: c.text, reaction: c.reaction } : null });
      });
    }

    // 后台刷新最新数据（节流由 syncAt 控制）
    if (!this._refreshing && Date.now() - (this._lastRefresh || 0) > 60 * 1000) {
      this._refreshing = true;
      cloud.familyRefresh().then(res => {
        this._refreshing = false;
        this._lastRefresh = Date.now();
        if (res && res.ok) this.refreshParent();
      }).catch(() => { this._refreshing = false; });
    }
  },

  // 家长首页：孩子今天做没做今日一练 + 连续天数（读孩子同步过来的小卷历史）
  childDailyLine(quizHistory, today, log) {
    const n = DAILY.streak(quizHistory, today, log);
    return '🎯 今日一练：' + (DAILY.doneOn(today, quizHistory) || (log || []).indexOf(today) > -1 ? '今天已练' : '今天还没练') + (n ? ' · 连续 ' + n + ' 天' : '');
  },

  // 上周周报摘要卡（家长端）：一句话 + 首条亮点/需关注
  buildWeekly(s, today) {
    const g = REPORT.weeklyDigest(s, REPORT.lastWeekMonday(today));
    return {
      label: g.label,
      line: '打卡 ' + g.checkinDays + '/7 天 · 达成 ' + g.achievedDays + ' 天 · ⭐ ' + g.stars,
      highlight: g.highlights[0] || '',
      attention: g.attention[0] || '',
    };
  },

  goReport() {
    wx.navigateTo({ url: '/pages/report/report' });
  },

  // 家长订阅周报推送（一次授权推送一次，可多次授权累计，上限 3）
  onSubscribeWeekly() {
    cloud.subscribeAndGrant('weekly').then(res => {
      if (res && res.ok) wx.showToast({ title: '已订阅，下周一早上推送', icon: 'none' });
      else wx.showToast({ title: (res && res.error) || '订阅失败', icon: 'none' });
    });
  },

  onBindInput(e) { this.setData({ bindCode: e.detail.value }); },

  onBind() {
    const code = this.data.bindCode;
    if (!code) { wx.showToast({ title: '请输入邀请码', icon: 'none' }); return; }
    wx.showLoading({ title: '绑定中…' });
    cloud.familyJoin(code).then(res => {
      if (!res || res.ok === false) {
        wx.hideLoading();
        wx.showToast({ title: (res && res.error) || '绑定失败', icon: 'none' });
        return;
      }
      return cloud.familyRefresh().then(r2 => {
        wx.hideLoading();
        if (r2 && r2.ok) {
          wx.showToast({ title: '绑定成功 🎉', icon: 'none' });
          this.setData({ bindCode: '' });
          this.refreshParent();
        } else {
          wx.showToast({ title: '已绑定，拉取数据失败，稍后自动重试', icon: 'none' });
        }
      });
    }).catch(() => {
      wx.hideLoading();
      wx.showToast({ title: '网络异常，请重试', icon: 'none' });
    });
  },

  // 家长端：点已完成的任务 → 给这次打卡点赞留言；未完成的仍提示只读
  onParentTaskTap(e) {
    const { id, done, name } = e.currentTarget.dataset;
    if (!done) {
      wx.showToast({ title: '家长端只读，去孩子手机上打卡吧', icon: 'none' });
      return;
    }
    const recordId = D.todayStr() + '#' + id;
    wx.navigateTo({
      url: '/pages/cheer/cheer?recordId=' + encodeURIComponent(recordId) + '&label=' + encodeURIComponent(name),
    });
  },

  goCheer() {
    wx.navigateTo({ url: '/pages/cheer/cheer' });
  },
});
