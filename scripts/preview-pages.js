// 页面样式预览（开发用）：node scripts/preview-pages.js [输出.html] [场景名…]
// 用页面测试桩加载真实页面 JS + 模拟数据，把 WXML / WXSS 近似转成 HTML，在浏览器里一眼看多个页面的排版。
// 只是近似：不含原生组件、真机字体与安全区；最终样式仍以微信开发者工具 / 真机为准。不进小程序代码包。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const RPX = 375 / 750; // 按 375 宽的手机换算

// ── WXML 解析（属性值里可能有 >，要按引号切）──
function parse(src) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[\w:@.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>|([^<]+)/g;
  let m;
  let last = 0;
  while ((m = re.exec(src))) {
    if (m.index !== last) throw new Error('WXML 解析失败：' + src.slice(last, last + 60));
    last = re.lastIndex;
    const top = stack[stack.length - 1];
    if (m[1]) {
      if (top.tag !== m[1]) throw new Error('标签没有配对：<' + top.tag + '> 遇到 </' + m[1] + '>');
      stack.pop();
    } else if (m[2]) {
      const attrs = {};
      for (const a of m[3].matchAll(/([\w:@.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) attrs[a[1]] = a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : 'true';
      const node = { tag: m[2], attrs, children: [] };
      top.children.push(node);
      if (!m[4]) stack.push(node);
    } else if (m[5] && m[5].trim()) top.children.push({ text: m[5] });
  }
  if (last !== src.length || stack.length > 1) throw new Error('WXML 没有正常结束：<' + stack[stack.length - 1].tag + '>');
  return root;
}

// ── {{ }} 求值：小程序里取不到的字段按空处理，不报错 ──
function evalExpr(expr, scope) {
  try {
    return new Function('scope', 'with (scope) { return (' + expr + '); }')(new Proxy(scope, { has: (t, k) => typeof k === 'string', get: (t, k) => (k === Symbol.unscopables ? undefined : t[k]) }));
  } catch (e) {
    if (e instanceof SyntaxError) throw new Error('表达式语法错误：' + expr);
    return undefined;
  }
}
function value(str, scope) {
  const whole = /^\s*\{\{([\s\S]*?)\}\}\s*$/.exec(str);
  if (whole && str.indexOf('{{', str.indexOf('{{') + 2) < 0) return evalExpr(whole[1], scope);
  return str.replace(/\{\{([\s\S]*?)\}\}/g, (_, e) => { const v = evalExpr(e, scope); return v === undefined || v === null ? '' : String(v); });
}
const esc = s => String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const px = css => css.replace(/(-?[\d.]+)rpx/g, (_, n) => +(n * RPX).toFixed(2) + 'px');

function renderList(nodes, scope) {
  let html = '';
  let chain = null; // wx:if / elif / else 链是否已有分支命中
  nodes.forEach(n => {
    if (n.text !== undefined) { html += esc(value(n.text, scope)).replace(/\\n/g, '\n'); return; }
    const a = n.attrs;
    if ('wx:elif' in a || 'wx:else' in a) {
      if (chain === null) throw new Error('wx:elif / wx:else 前面没有 wx:if');
      const hit = !chain && ('wx:else' in a || !!value(a['wx:elif'], scope));
      if (hit) { chain = true; html += renderFor(n, scope); }
      return;
    }
    chain = null;
    if ('wx:if' in a && !('wx:for' in a)) {
      chain = !!value(a['wx:if'], scope);
      if (chain) html += renderFor(n, scope);
      return;
    }
    html += renderFor(n, scope);
  });
  return html;
}
function renderFor(n, scope) {
  if (!('wx:for' in n.attrs)) return renderNode(n, scope);
  const list = value(n.attrs['wx:for'], scope);
  const item = n.attrs['wx:for-item'] || 'item';
  const index = n.attrs['wx:for-index'] || 'index';
  return (Array.isArray(list) ? list : []).map((x, i) => {
    const s = { ...scope, [item]: x, [index]: i };
    return 'wx:if' in n.attrs && !value(n.attrs['wx:if'], s) ? '' : renderNode(n, s);
  }).join('');
}
function renderNode(n, scope) {
  if (n.tag === 'block') return renderList(n.children, scope);
  const a = n.attrs;
  const attr = (k, v) => ' ' + k + '="' + esc(v) + '"';
  let out = '<' + n.tag;
  if (a.class) out += attr('class', value(a.class, scope));
  if (a.style) out += attr('style', px(String(value(a.style, scope))));
  if (n.tag === 'input') return out + attr('value', value(a.value || '', scope)) + attr('placeholder', value(a.placeholder || '', scope)) + '>';
  if (n.tag === 'switch') return '<input type="checkbox"' + (value(a.checked || '', scope) ? ' checked' : '') + '>';
  return out + '>' + renderList(n.children, scope) + '</' + n.tag + '>';
}

const BASE = 'body{margin:0}page,view,scroll-view{display:block}text{white-space:pre-wrap}:where(input:not([type])){border:0;background:none;font:inherit;display:block;width:100%;box-sizing:border-box}:where(textarea){border:0;resize:none}*{-webkit-tap-highlight-color:transparent}';
const read = rel => (fs.existsSync(path.join(ROOT, rel)) ? fs.readFileSync(path.join(ROOT, rel), 'utf8') : '');

// 一个页面 → 完整 HTML（route 如 pages/index/index）
function pageHtml(route, data) {
  const css = BASE + px(read('app.wxss') + '\n' + read(route + '.wxss'));
  return '<!doctype html><meta charset="utf-8"><style>' + css + '</style><page>' + renderList(parse(read(route + '.wxml')).children, data) + '</page>';
}

module.exports = { parse, pageHtml, renderList };

if (require.main === module) {
  const scenes = require('./preview-scenes');
  const args = process.argv.slice(2);
  const out = args[0] && args[0].endsWith('.html') ? args.shift() : path.join(require('os').tmpdir(), 'tiantian-preview.html');
  const picked = args.length ? args : Object.keys(scenes);
  const frames = picked.map(name => {
    if (!scenes[name]) throw new Error('没有这个场景：' + name + '（可选：' + Object.keys(scenes).join(' ') + '）');
    const { route, data } = scenes[name]();
    return '<figure><figcaption>' + esc(name) + '</figcaption><iframe width="375" srcdoc="' + esc(pageHtml(route, data)) + '" onload="this.height=this.contentDocument.documentElement.scrollHeight"></iframe></figure>';
  });
  fs.writeFileSync(out, '<!doctype html><meta charset="utf-8"><title>页面预览</title><style>body{display:flex;flex-wrap:wrap;gap:20px;align-items:flex-start;background:#ddd;margin:16px;font:14px sans-serif}figure{margin:0}iframe{border:0;background:#fff;display:block}figcaption{padding:4px 0}</style>' + frames.join('\n'));
  console.log('✓ 已生成 ' + out + '（' + picked.length + ' 个场景）');
}
