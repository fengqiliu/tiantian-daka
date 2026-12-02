// 古诗背诵库：统编版语文一年级上、下册必背古诗（课文 / 日积月累篇目），term 标明学期
// 内容为公版古诗原文；按学期推进在此追加。
const LIB = {
  textbook: '统编版语文（2024修订）一年级',
  poems: [
    {
      term: '一上',
      id: 'poem-yong-e',
      title: '咏鹅',
      author: '唐 · 骆宾王',
      tip: '一只大白鹅在水中游玩的样子',
      lines: ['鹅，鹅，鹅，', '曲项向天歌。', '白毛浮绿水，', '红掌拨清波。'],
    },
    {
      term: '一上',
      id: 'poem-jiang-nan',
      title: '江南',
      author: '汉乐府',
      tip: '江南采莲，鱼儿在莲叶间游来游去',
      lines: ['江南可采莲，', '莲叶何田田。', '鱼戏莲叶间。', '鱼戏莲叶东，', '鱼戏莲叶西，', '鱼戏莲叶南，', '鱼戏莲叶北。'],
    },
    {
      term: '一上',
      id: 'poem-hua',
      title: '画',
      author: '唐 · 王维（传）',
      tip: '猜一猜：这是什么的艺术品？',
      lines: ['远看山有色，', '近听水无声。', '春去花还在，', '人来鸟不惊。'],
    },
    {
      term: '一上',
      id: 'poem-min-nong',
      title: '悯农（其二）',
      author: '唐 · 李绅',
      tip: '珍惜粮食，粒粒都辛苦',
      lines: ['锄禾日当午，', '汗滴禾下土。', '谁知盘中餐，', '粒粒皆辛苦。'],
    },
    {
      term: '一上',
      id: 'poem-gu-lang-yue',
      title: '古朗月行（节选）',
      author: '唐 · 李白',
      tip: '小时候把月亮当成白玉盘',
      lines: ['小时不识月，', '呼作白玉盘。', '又疑瑶台镜，', '飞在青云端。'],
    },
    {
      term: '一上',
      id: 'poem-feng',
      title: '风',
      author: '唐 · 李峤',
      tip: '风看不见，但它什么都能做到',
      lines: ['解落三秋叶，', '能开二月花。', '过江千尺浪，', '入竹万竿斜。'],
    },

    {
      term: '一下',
      id: 'poem-chun-xiao',
      title: '春晓',
      author: '唐 · 孟浩然',
      tip: '春天的早晨，鸟儿叫醒了睡懒觉的人',
      lines: ['春眠不觉晓，', '处处闻啼鸟。', '夜来风雨声，', '花落知多少。'],
    },
    {
      term: '一下',
      id: 'poem-zeng-wang-lun',
      title: '赠汪伦',
      author: '唐 · 李白',
      tip: '好朋友踏歌来送别',
      lines: ['李白乘舟将欲行，', '忽闻岸上踏歌声。', '桃花潭水深千尺，', '不及汪伦送我情。'],
    },
    {
      term: '一下',
      id: 'poem-jing-ye-si',
      title: '静夜思',
      author: '唐 · 李白',
      tip: '看到月光，想起了家乡',
      lines: ['床前明月光，', '疑是地上霜。', '举头望明月，', '低头思故乡。'],
    },
    {
      term: '一下',
      id: 'poem-xun-yin-zhe',
      title: '寻隐者不遇',
      author: '唐 · 贾岛',
      tip: '去山里找人，只遇到了小童子',
      lines: ['松下问童子，', '言师采药去。', '只在此山中，', '云深不知处。'],
    },
    {
      term: '一下',
      id: 'poem-chi-shang',
      title: '池上',
      author: '唐 · 白居易',
      tip: '小娃偷偷采白莲，浮萍留下了小路',
      lines: ['小娃撑小艇，', '偷采白莲回。', '不解藏踪迹，', '浮萍一道开。'],
    },
    {
      term: '一下',
      id: 'poem-xiao-chi',
      title: '小池',
      author: '宋 · 杨万里',
      tip: '初夏的小池塘，蜻蜓立在荷叶尖上',
      lines: ['泉眼无声惜细流，', '树阴照水爱晴柔。', '小荷才露尖尖角，', '早有蜻蜓立上头。'],
    },
  ],
};

// ── 古诗打卡 note 格式（读写都只在这里）：同日多首累计为「会背《A》、会背《B》」──
const SEP = '、';
const itemOf = title => '会背《' + title + '》';
// 某条记录里背过的诗名（不是古诗打卡返回 []）
function titlesIn(r) {
  if (!r || r.taskId !== 'chinese_poem' || !r.note) return [];
  return r.note.split(SEP).map(s => /^会背《(.+)》$/.exec(s)).filter(Boolean).map(m => m[1]);
}
// 当天再背一首：在已有 note 后追加
function appendNote(note, title) { return note ? note + SEP + itemOf(title) : itemOf(title); }

// 背过的诗 { 标题: true }
function masteredTitles(records) {
  const out = {};
  (records || []).forEach(r => titlesIn(r).forEach(t => { out[t] = true; }));
  return out;
}

// 当前学期：2-8 月为下册（春季学期 + 暑假），其余为上册
function termOf(date) { const m = Number(String(date).slice(5, 7)); return m >= 2 && m <= 8 ? '一下' : '一上'; }

// 每首诗最近一次背的日期 { 标题: 'YYYY-MM-DD' }
function lastRecited(records) {
  const out = {};
  (records || []).forEach(r => {
    if (!r || !r.date) return;
    titlesIn(r).forEach(t => { if (!(out[t] >= r.date)) out[t] = r.date; });
  });
  return out;
}

const dayNum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000;
function daysBetween(a, b) { return Math.round(dayNum(b) - dayNum(a)); }

// 温故：会背的诗隔多少天没背就推荐再背一遍
const REVIEW_GAP = 7;

// 推荐「今天背这首」：当前学期第一首没会背的，本学期都会了从头找；
// 全会背后推荐最久没背的那首（隔 REVIEW_GAP 天以上，带 review: true）；都背得很近返回 null
function recommend(records, date) {
  const done = masteredTitles(records);
  const fresh = LIB.poems.filter(p => !done[p.title]);
  const pick = fresh.find(p => p.term === termOf(date)) || fresh[0];
  if (pick) return pick;
  const last = lastRecited(records);
  let old = null;
  LIB.poems.forEach(p => {
    const d = last[p.title];
    if (d && daysBetween(d, date) >= REVIEW_GAP && (!old || d < last[old.title])) old = p;
  });
  return old ? { ...old, review: true } : null;
}

module.exports = { ...LIB, appendNote, masteredTitles, lastRecited, daysBetween, termOf, recommend, REVIEW_GAP };
