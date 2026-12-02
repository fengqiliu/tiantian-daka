// 架构约束检查（node scripts/check-arch.js；run-all 与 CI 都会跑）
// 规则与理由见 docs/architecture.md「可执行的架构约束」。任何一条违反即退出码 1。
//   R1 分层：utils/ 不依赖 pages/ 与 cloudfunctions/；页面不互相 require；app.js / custom-tab-bar 只依赖 utils/
//   R2 无环：客户端模块之间（含函数内的延迟 require）不允许循环依赖
//   R3 状态所有权：wx 本地存储只在 utils/store.js 读写；wx.cloud 只在 utils/cloud.js 调用
//   R4 云函数边界：云函数只 require 自己目录下的文件、lib/ 副本与 npm 包；lib/ 里只放 sync-cloud-libs 登记的文件，
//      且登记的共享文件依赖闭合（共享文件 require 的同伴也必须登记在同一个云函数里）
//   R5 无死依赖：客户端模块顶层 require 进来的名字必须用到
const fs = require('fs');
const path = require('path');
const { targets } = require('./sync-cloud-libs');

const root = path.join(__dirname, '..');
const rel = p => path.relative(root, p).split(path.sep).join('/');

function listJs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    if (e.name.startsWith('.') || e.name === 'node_modules') return [];
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listJs(p) : (e.name.endsWith('.js') ? [p] : []);
  });
}

// 去掉注释后再找 require / wx 调用，避免注释里的示例触发误报
// 行注释只认行首或空白后的 //，字符串里的 'a//b'、URL 不会被截断（字符串里带「空格 + //」的写法目前没有）
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const requiresOf = src => [...stripComments(src).matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map(m => m[1]);

function resolve(from, spec) {
  if (!spec.startsWith('.')) return null; // npm 包 / 内置模块
  let p = path.join(path.dirname(from), spec);
  if (!p.endsWith('.js') && !p.endsWith('.json')) p += '.js';
  return rel(p);
}

const errors = [];
const client = ['app.js', ...['utils', 'pages', 'custom-tab-bar'].flatMap(d => listJs(path.join(root, d)).map(rel))];
const graph = {};
client.forEach(f => {
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  graph[f] = requiresOf(src).map(s => resolve(path.join(root, f), s)).filter(Boolean);

  // R1 分层
  graph[f].forEach(dep => {
    if (!fs.existsSync(path.join(root, dep))) errors.push(`R1 ${f} require 了不存在的 ${dep}`);
    const layer = dep.split('/')[0];
    if (f.startsWith('utils/') && layer !== 'utils') errors.push(`R1 utils 不能依赖 ${layer}/：${f} → ${dep}`);
    if (f.startsWith('pages/') && layer !== 'utils') errors.push(`R1 页面只能依赖 utils/：${f} → ${dep}`);
    if ((f === 'app.js' || f.startsWith('custom-tab-bar/')) && layer !== 'utils') errors.push(`R1 ${f} 只能依赖 utils/：→ ${dep}`);
  });

  // R5 无死依赖：顶层 const X = require(...) 的 X 必须在别处用到（重构后残留的 require 会让依赖图失真）
  const code = stripComments(src);
  for (const m of code.matchAll(/^const\s+(\{[^}]+\}|[\w$]+)\s*=\s*require\([^)]*\);?[^\n]*$/gm)) {
    const rest = code.slice(0, m.index) + code.slice(m.index + m[0].length);
    const names = m[1].startsWith('{') ? m[1].slice(1, -1).split(',').map(x => x.split(':').pop().trim()).filter(Boolean) : [m[1]];
    // 前面不是标识符字符或「单个点」（属性访问 a.X 不算用到；展开 ...X 算）
    names.filter(n => !new RegExp('(^|[^\\w$.]|\\.\\.\\.)' + n.replace(/\$/g, '\\$') + '(?![\\w$])').test(rest))
      .forEach(n => errors.push(`R5 ${f} require 了 ${n} 但没有用到`));
  }

  // R3 状态所有权
  if (f !== 'utils/store.js' && /\bwx\.(get|set|remove|clear)Storage(Sync|Info|InfoSync)?\b/.test(code)) {
    errors.push(`R3 本地存储只能经 utils/store.js 读写：${f}`);
  }
  if (f !== 'utils/cloud.js' && /\bwx\.cloud\b/.test(code)) errors.push(`R3 wx.cloud 只能在 utils/cloud.js 调用：${f}`);
});

// R2 无环（DFS 找回边，每个环只报一次）
const state = {};
const seenCycles = new Set();
function dfs(n, stack) {
  state[n] = 1;
  stack.push(n);
  (graph[n] || []).forEach(d => {
    if (state[d] === 1) {
      const cyc = stack.slice(stack.indexOf(d)).concat(d);
      const key = cyc.slice(0, -1).sort().join('|');
      if (!seenCycles.has(key)) { seenCycles.add(key); errors.push('R2 循环依赖：' + cyc.join(' → ')); }
    } else if (!state[d]) dfs(d, stack);
  });
  stack.pop();
  state[n] = 2;
}
Object.keys(graph).forEach(n => { if (!state[n]) dfs(n, []); });

// R4 云函数边界
const cfRoot = path.join(root, 'cloudfunctions');
const fnDirs = fs.existsSync(cfRoot) ? fs.readdirSync(cfRoot, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : [];
fnDirs.forEach(fn => {
  const dir = path.join(cfRoot, fn);
  const libRel = 'cloudfunctions/' + fn + '/lib';
  const registered = (targets[libRel] || []).map(f => path.basename(f));
  const libFiles = fs.existsSync(path.join(root, libRel)) ? fs.readdirSync(path.join(root, libRel)).filter(f => f.endsWith('.js')) : [];
  libFiles.filter(f => registered.indexOf(f) < 0).forEach(f => errors.push(`R4 ${libRel}/${f} 没有在 sync-cloud-libs 登记（手写副本会与 utils/ 漂移）`));
  listJs(dir).forEach(file => {
    requiresOf(fs.readFileSync(file, 'utf8')).forEach(spec => {
      const dep = resolve(file, spec);
      if (!dep) return;
      if (!dep.startsWith('cloudfunctions/' + fn + '/')) errors.push(`R4 云函数只能 require 自己目录下的文件：${rel(file)} → ${dep}`);
      else if (!fs.existsSync(path.join(root, dep))) errors.push(`R4 ${rel(file)} require 了不存在的 ${dep}`);
    });
  });
});
// 登记的共享文件依赖闭合：utils/x.js 里 require 的同伴也要登记到同一个云函数
Object.keys(targets).forEach(libRel => {
  const names = targets[libRel].map(f => path.basename(f));
  targets[libRel].forEach(f => {
    (graph[f] || []).forEach(dep => {
      if (names.indexOf(path.basename(dep)) < 0) errors.push(`R4 ${f} 依赖 ${dep}，但它没登记到 ${libRel}`);
    });
  });
});

if (errors.length) {
  console.error('✗ 架构约束检查失败（' + errors.length + ' 处）：\n  ' + errors.join('\n  '));
  process.exit(1);
}
const edges = Object.values(graph).reduce((a, l) => a + l.length, 0);
console.log('✓ 架构约束通过：' + client.length + ' 个模块、' + edges + ' 条依赖，无环；存储与云调用各有唯一出口；' + fnDirs.length + ' 个云函数边界闭合');
