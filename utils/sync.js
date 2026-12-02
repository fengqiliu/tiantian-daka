// 数据同步引擎（纯逻辑，可用 Node 直接测试）
//
// 协议（与云函数 cloudfunctions/sync 对应）：
// - 推送 pushData：本地 updatedAt > lastPushAt 的记录（含墓碑）+ 全量 profile / badges
// - 拉取 pullData：云端 serverAt（服务器写入时间）> lastPullAt 的记录（含墓碑）+ profile + badges
// - 冲突规则：记录/资料按 updatedAt 新者胜；勋章只增不删，取并集；练习历史按 at 取并集
// - 删除：墓碑（deleted: true）双向传播
// - 游标取本次传输的最大 updatedAt，避免测试/时钟回拨下的丢包
const store = require('./store');
const HM = require('./history-merge');

const PUSH_BATCH = 200; // 单批推送的记录条数（云端单次上限 500，见 utils/sanitize.js）

// 练习类集合：同一种同步方式（整包上传、history-merge.mergePractice 按各自规则合并、不参与游标）
// [协议字段名, 读, 写]；字段名与云函数 sync、家长端 store.saveChildData 的 practice 包一致
const PRACTICE = [
  ['drill', store.getDrillHistory, store.saveDrillHistory],
  ['quiz', store.getQuizHistory, store.saveQuizHistory],
  ['review', store.getReviewLog, store.saveReviewLog],
  ['goals', store.getGoals, store.saveGoals],
  ['cards', store.getFlashcards, store.saveFlashcards],
  ['daily', store.getDailyLog, store.saveDailyLog],
];
function localPractice() {
  const out = {};
  PRACTICE.forEach(([name, get]) => { out[name] = get(); });
  return out;
}
const isEmpty = v => (Array.isArray(v) ? !v.length : !Object.keys(v || {}).length);

// 把一次拉取结果合并进本地（可独立测试的纯合并步骤）。
// 返回值是拉取游标：只取本次拉到的记录的最大 updatedAt。资料 / 勋章 / 覆盖 / 小铺每次都整体下发，
// 不能参与游标——云端拉记录有条数上限，被截断时若资料的时间戳更大，游标会越过没拉到的记录，那些记录再也拉不到。
function mergePull({ records = [], profile = null, badges = [], overrides = null, shop = null, practice = null, wrong = null }) {
  let maxPulled = 0;
  if (records.length) {
    const raw = store.getRecordsRaw();
    const index = {};
    raw.forEach((r, i) => { index[r.id] = i; });
    records.forEach(rm => {
      maxPulled = Math.max(maxPulled, rm.serverAt || rm.updatedAt || 0); // 游标用服务器写入时间（0.36.0）
      const i = index[rm.id];
      if (i === undefined) { raw.push(rm); index[rm.id] = raw.length - 1; }
      else if ((rm.updatedAt || 0) > (raw[i].updatedAt || 0)) { raw[i] = rm; }
    });
    store.saveRecords(raw);
  }
  if (profile) {
    const local = store.getProfile();
    if (!local || (profile.updatedAt || 0) > (local.updatedAt || 0)) {
      store.saveProfileRaw(profile);
    }
  }
  if (overrides && typeof overrides === 'object') {
    const local = store.getTaskOverrides();
    if (!local.updatedAt || (overrides.updatedAt || 0) > (local.updatedAt || 0)) {
      store.saveTaskOverridesRaw(overrides);
    }
  }
  if (shop && typeof shop === 'object') {
    if (!(store.getShopStamp() > 0) || (shop.updatedAt || 0) > store.getShopStamp()) {
      store.saveShopRaw(shop.rewards, shop.redemptions, shop.updatedAt || 0);
    }
  }
  // 练习类集合：按各自规则合并，不参与游标
  if (practice && typeof practice === 'object') {
    const m = HM.mergePractice(localPractice(), practice);
    PRACTICE.forEach(([name, , save]) => save(m[name]));
  }
  // 错题本（口算 + 小卷）：整体新者胜，不参与游标（本地较新时不覆盖，否则已掌握的题会复活）
  if (wrong && typeof wrong === 'object' && (wrong.updatedAt || 0) > store.getWrongStamp()) {
    store.saveWrongRaw(wrong.math, wrong.quiz, wrong.updatedAt);
  }
  if (badges.length) {
    const cur = store.getBadges();
    const have = new Set(cur.map(b => b.id));
    badges.forEach(b => {
      if (!have.has(b.id)) { cur.push(b); have.add(b.id); }
    });
    store.saveBadges(cur);
  }
  return maxPulled;
}

// 推送本地变更；api = { pushData(payload) -> {ok} }（云端不可用时 api 为降级桩）
async function push(api) {
  const st = store.getSyncState();
  const records = store.getRecordsRaw().filter(r => (r.updatedAt || 0) > (st.lastPushAt || 0));
  // 任务覆盖只在家长改过（有盖章）时上传，避免空配置覆盖云端
  const localOverrides = store.getTaskOverrides();
  const overrides = localOverrides.updatedAt ? localOverrides : null;
  // 奖励小铺：奖品架 + 兑换账本（播种后必有 stamp；余额 = 同步的星星 − 账本支出）
  const shopStamp = store.getShopStamp();
  const shop = shopStamp ? {
    rewards: store.getRewards(),
    redemptions: store.getRedemptions(),
    updatedAt: shopStamp,
  } : null;
  // 练习类集合：有任何一项非空才上传（云端并集合并，重复上传幂等）
  const local = localPractice();
  const practice = PRACTICE.every(([name]) => isEmpty(local[name])) ? null : local;
  // 错题本：有改动（盖过章）才上传；旧版数据有错题但没章时以 1 上传一次，任何真实写入都比它新
  const math = store.getMathWrong();
  const quizWrong = store.getQuizWrong();
  const wrongStamp = store.getWrongStamp() || ((math.length || quizWrong.length) ? 1 : 0);
  const wrong = wrongStamp ? { math, quiz: quizWrong, updatedAt: wrongStamp } : null;
  const payload = {
    records,
    profile: store.getProfile(),
    badges: store.getBadges(),
    overrides,
    shop,
    practice,
    wrong,
  };
  // 记录多时分批发送（每批 ≤ BATCH 条）：云函数逐条写库、单次调用有超时和条数上限，一次推一年的记录会失败；
  // 资料 / 勋章 / 小铺等只随第一批；任一批失败整体不推进游标，下次从头重发（云端按 id 幂等）
  const batches = [];
  for (let i = 0; i < Math.max(records.length, 1); i += PUSH_BATCH) batches.push(records.slice(i, i + PUSH_BATCH));
  let res = null;
  for (let i = 0; i < batches.length; i++) {
    const body = i === 0 ? { ...payload, records: batches[i] } : { records: batches[i] };
    res = await api.pushData(body);
    if (!res || res.ok === false) return false;
  }
  const maxSent = records.reduce((m, r) => Math.max(m, r.updatedAt || 0), 0);
  // 游标用服务器时间封顶：设备时钟快于真实时间时，避免游标越过"未来"时间戳
  // 导致后续正常记录永远不被推送（数据丢失）；被跳过的记录最多重发，云端幂等
  const serverTime = res.serverTime || Infinity;
  const cap = Math.min(maxSent, serverTime);
  store.saveSyncState({ ...store.getSyncState(), lastPushAt: Math.max(cap, st.lastPushAt) });
  return true;
}

// 拉取云端变更并合并；api = { pullData({since}) -> {ok, records, profile, badges, overrides?} }
// 游标是记录的服务器写入时间 serverAt（0.36.0 起）。之前的版本用客户端写的 updatedAt 当游标，
// 两者不可比：升级后第一次拉取把旧游标作废、从头拉一次（按 id 合并，幂等）
const CURSOR_VERSION = 2;
async function pull(api) {
  let st = store.getSyncState();
  if (st.cursorVersion !== CURSOR_VERSION) {
    st = { ...st, lastPullAt: 0, cursorVersion: CURSOR_VERSION };
    store.saveSyncState(st);
  }
  const res = await api.pullData({ since: st.lastPullAt || 0 });
  if (!res || res.ok === false) return false;
  const maxPulled = mergePull(res);
  // 与 push 一致：游标用服务器时间封顶，防时钟漂移导致丢包
  const cap = Math.min(maxPulled, res.serverTime || Infinity);
  store.saveSyncState({ ...store.getSyncState(), lastPullAt: Math.max(cap, st.lastPullAt) });
  return true;
}

// 先拉后推：拉取合并后，本地较新的数据立即回推（冲突收敛）
async function syncAll(api) {
  const pulled = await pull(api);
  const pushed = await push(api);
  return { pulled, pushed };
}

module.exports = { mergePull, push, pull, syncAll };
