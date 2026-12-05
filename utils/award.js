// 勋章发放的唯一入口：任何可能满足勋章条件的动作（打卡、练习、复习、兑换、记忆卡…）做完后调用一次
// 1. 按本机最新数据判定并保存新勋章（badges.evaluate）
// 2. 有新勋章时通知绑定的家长（未开通云开发时静默跳过；订阅消息字段由云函数截到 20 字）
// 返回新勋章的定义列表（最先满足的在前），页面据此决定怎么提示孩子；不负责 UI。
const store = require('./store');
const B = require('./badges');
const cloud = require('./cloud');

function award(today) {
  const profile = store.getProfile();
  const fresh = B.evaluate(store.getRecords(), profile, today).map(b => B.badgeById(b.id)).filter(Boolean);
  if (fresh.length) {
    const who = profile && profile.nickname ? profile.nickname : '孩子';
    cloud.notifyParents(who + '达成新勋章', '「' + fresh[0].name + '」' + (fresh[0].desc || ''));
  }
  return fresh;
}

// 新勋章的提示文案（各页面统一）：label 用在完成页，toast 接在页面原有的成功提示后面
function label(fresh) { return fresh && fresh.length ? fresh[0].emoji + ' ' + fresh[0].name : ''; }
function toast(fresh, base) { return fresh && fresh.length ? base + '，获得新勋章 ' + label(fresh) : base; }

module.exports = { award, label, toast };
