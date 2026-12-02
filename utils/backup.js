// 数据备份：全量序列化 / 校验 / 恢复（纯逻辑）
// 覆盖用户数据的全部集合；不含设备专属数据（同步游标、家长端孩子缓存）。
const store = require('./store');
const SAN = require('./sanitize');

const BACKUP_VERSION = 1;

// 备份字段表（唯一清单）：[备份里的字段名, 对应的存储键, 读, 写（缺省值在写入时兜底）]
// 导出与恢复都按这张表走，加新集合只改这里；旧备份缺字段时按缺省值写入。
// 每个存储键要么在这里、要么在 NOT_BACKED_UP 里说明原因——测试会校验，新加存储键必须二选一。
const K = store.KEYS;
const FIELDS = [
  ['profile', K.PROFILE, store.getProfile, v => { if (v) store.saveProfileRaw(v); }],
  ['records', K.RECORDS_YEARS, store.getRecordsRaw, v => store.saveRecords(v || [])], // raw：含墓碑
  ['badges', K.BADGES, store.getBadges, v => store.saveBadges(v || [])],
  ['readings', K.READINGS, store.getReadings, v => store.saveReadings(v || [])],
  ['rewards', K.REWARDS, store.getRewards, v => store.saveRewards(v || [])],
  ['redemptions', K.REDEMPTIONS, store.getRedemptions, v => store.saveRedemptions(v || [])],
  ['taskOverrides', K.TASK_OVERRIDES, store.getTaskOverrides, v => store.saveTaskOverridesRaw(v || { targets: {}, customs: [] })],
  ['drillHistory', K.DRILL_HISTORY, store.getDrillHistory, v => store.saveDrillHistory(v || [])],
  ['mathWrong', K.MATH_WRONG, store.getMathWrong, v => store.saveMathWrong(v || [])],
  ['quizWrong', K.QUIZ_WRONG, store.getQuizWrong, v => store.saveQuizWrong(v || [])],
  ['quizHistory', K.QUIZ_HISTORY, store.getQuizHistory, v => store.saveQuizHistory(v || [])],
  ['reviewLog', K.REVIEW_LOG, store.getReviewLog, v => store.saveReviewLog(v || [])],       // 0.14.0 起
  ['goals', K.GOALS, store.getGoals, v => store.saveGoals(v || {})],                        // 0.19.1 起（含达成戳）
  ['flashcards', K.FLASHCARDS, store.getFlashcards, v => store.saveFlashcards(v || {})],    // 0.35.0 起
  ['dailyLog', K.DAILY_LOG, store.getDailyLog, v => store.saveDailyLog(v || [])],           // 0.38.0 起
  ['conquered', K.CONQUERED, store.getConquered, v => store.saveConquered(v || [])],        // 0.41.0 起
  ['settings', K.SETTINGS, store.getSettings, v => store.saveSettings(v || {})],            // 含心愿 wishId
];

// 不进备份的存储键及原因
const NOT_BACKED_UP = {
  [K.RECORDS]: '旧版单一记录键，首次读取即迁移到按年分片',
  [K.SYNC]: '同步游标，设备专属',
  [K.WRONG_STAMP]: '错题本整体时间戳，恢复时写错题本会重新盖章',
  [K.SHOP_STAMP]: '小铺整体时间戳，恢复时写奖品架会重新盖章',
  [K.CHEERS]: '家长留言缓存，以云端为准',
  [K.ASSIGNMENTS]: '布置的练习缓存，以云端为准',
  [K.TIMER]: '进行中的计时，设备专属',
  [K.CHILD_PROFILE]: '家长端孩子数据缓存（下同），来自同步',
  [K.CHILD_RECORDS]: '', [K.CHILD_BADGES]: '', [K.CHILD_DRILL]: '', [K.CHILD_QUIZ]: '', [K.CHILD_REVIEW]: '',
  [K.CHILD_MATH_WRONG]: '', [K.CHILD_QUIZ_WRONG]: '', [K.CHILD_GOALS]: '', [K.CHILD_CARDS]: '',
  [K.CHILD_OVERRIDES]: '', [K.CHILD_ASSIGN]: '', [K.CHILD_DAILY]: '',
};

// 收集导出内容
function serialize() {
  const data = {};
  FIELDS.forEach(([name, , get]) => { data[name] = get(); });
  return { app: 'tiantian-daka', version: BACKUP_VERSION, exportedAt: Date.now(), data };
}

// 校验剪贴板文本：结构合法返回 {ok:true, data}，否则 {ok:false, error}
const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

function validate(text) {
  if (typeof text === 'string' && text.length > MAX_BACKUP_BYTES) return { ok: false, error: '备份文件太大（超过 5MB）' };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: '不是有效的 JSON' };
  }
  if (!parsed || parsed.app !== 'tiantian-daka') return { ok: false, error: '不是本项目的备份文件' };
  if (parsed.version !== BACKUP_VERSION) return { ok: false, error: '备份版本不支持（v' + parsed.version + '）' };
  const d = parsed.data;
  if (!d || typeof d !== 'object') return { ok: false, error: '缺少 data 字段' };
  const arrays = ['records', 'badges', 'readings', 'rewards', 'redemptions', 'drillHistory', 'mathWrong', 'quizWrong', 'quizHistory'];
  for (const key of arrays) {
    if (!Array.isArray(d[key])) return { ok: false, error: '字段 ' + key + ' 应为数组' };
  }
  if (d.records.some(r => !r || typeof r !== 'object' || !r.id || !r.date || !r.taskId)) {
    return { ok: false, error: '打卡记录存在缺字段的条目' };
  }
  // 字段类型 / 格式：坏数据写进本机存储会让统计出 NaN 或页面异常
  const num = v => v === undefined || (typeof v === 'number' && isFinite(v));
  if (d.records.some(r => !SAN.validDate(r.date) || r.id !== r.date + '#' + r.taskId || !num(r.stars) || !num(r.updatedAt)
    || (r.value !== undefined && (!r.value || typeof r.value !== 'object' || !num(r.value.n))))) {
    return { ok: false, error: '打卡记录的日期、星级或数值格式不对' };
  }
  if (d.reviewLog !== undefined && !Array.isArray(d.reviewLog)) return { ok: false, error: '字段 reviewLog 应为数组' };
  if (d.goals !== undefined && (!d.goals || typeof d.goals !== 'object' || Array.isArray(d.goals))) {
    return { ok: false, error: '字段 goals 应为对象' };
  }
  if (d.conquered !== undefined && (!Array.isArray(d.conquered) || d.conquered.some(x => !x || typeof x !== 'object'))) {
    return { ok: false, error: '字段 conquered 应为数组' };
  }
  if (d.dailyLog !== undefined && (!Array.isArray(d.dailyLog) || d.dailyLog.some(x => !SAN.validDate(x)))) {
    return { ok: false, error: '字段 dailyLog 应为日期数组' };
  }
  if (d.flashcards !== undefined && (!d.flashcards || typeof d.flashcards !== 'object' || Array.isArray(d.flashcards))) {
    return { ok: false, error: '字段 flashcards 应为对象' };
  }
  if (d.taskOverrides && (typeof d.taskOverrides !== 'object' || !d.taskOverrides.targets)) {
    return { ok: false, error: '任务覆盖格式不正确' };
  }
  return { ok: true, data: parsed };
}

// 备份摘要（只读，不写入）：导入前给用户确认用
function summarize(parsed) {
  const d = parsed.data;
  return {
    records: (d.records || []).filter(r => !r.deleted).length,
    badges: (d.badges || []).length,
    redemptions: (d.redemptions || []).length,
    exportedAt: parsed.exportedAt,
  };
}

// 恢复：覆盖本机全部用户数据；返回写入摘要
function restore(parsed) {
  const d = parsed.data;
  FIELDS.forEach(([name, , , set]) => set(d[name]));
  return summarize(parsed);
}

// 从剪贴板文本一步导入
function restoreFromText(text) {
  const v = validate(text);
  if (!v.ok) return v;
  return { ok: true, summary: restore(v.data) };
}

module.exports = { BACKUP_VERSION, FIELDS, NOT_BACKED_UP, serialize, validate, summarize, restore, restoreFromText };
