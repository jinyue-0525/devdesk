// Markdown：读文件头信息、找出文档间的链接、渲染成 HTML
import { dirname, join, resolve } from 'node:path';
import hljs from 'highlight.js/lib/common';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import groovy from 'highlight.js/lib/languages/groovy';
import http from 'highlight.js/lib/languages/http';
import nginx from 'highlight.js/lib/languages/nginx';
import properties from 'highlight.js/lib/languages/properties';
import { Marked } from 'marked';

// 只加载常用语言（启动快很多），再补上几种后端项目里常见的
Object.entries({ dockerfile, groovy, http, nginx, properties }).forEach(([name, lang]) => hljs.registerLanguage(name, lang));
hljs.registerAliases(['vue'], { languageName: 'xml' });

const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const external = (href) => /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href);
// 地址里的 % 不一定是转义（例如 50%.md），解不开就按原样用
const decode = (s) => {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
};

// 项目文件在工作台里的访问地址
export const fileUrl = (path) => `/f${path.split('/').map(encodeURIComponent).join('/')}`;

// 文件开头 --- 包着的信息。lines 是它占了几行，正文的行号要加上
export function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: text, lines: 0 };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (kv?.[2]) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return { meta, body: text.slice(m[0].length), lines: m[0].split('\n').length - 1 };
}

// 文档里的相对地址指向哪个文件：/ 开头从项目目录算，其余从文档所在目录算
const target = (file, dir, root) => (file.startsWith('/') ? join(root, decode(file)) : resolve(dir, decode(file)));

// 文档里指向其他 Markdown 的链接（绝对路径）
export function links(path, project, body) {
  const out = new Set();
  for (const m of body.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    const file = m[1].split('#')[0];
    if (!external(m[1]) && file.toLowerCase().endsWith('.md')) out.add(target(file, dirname(path), project));
  }
  return [...out];
}

// ---------- 渲染 ----------
// 渲染是同步的，同一时间只会有一份文档在渲染，所以用模块里的变量记住正在渲染的是谁
let dir = '';    // 文档所在目录
let root = '';   // 项目目录
let slugs = new Map();

// 标题的锚点：和 GitHub 的规则一致，重名的依次加 -1、-2
function slug(text) {
  const base = text.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, '').trim().replace(/ /g, '-') || 'section';
  const n = slugs.get(base) || 0;
  slugs.set(base, n + 1);
  return n ? `${base}-${n}` : base;
}

// 文档里的相对地址换成能直接访问的文件地址
function local(href) {
  const [file, hash] = href.split('#');
  return fileUrl(target(file, dir, root)) + (hash ? `#${hash}` : '');
}

const marked = new Marked({
  gfm: true,
  walkTokens(token) {
    if ((token.type === 'link' || token.type === 'image') && !external(token.href) && !token.href.startsWith('#')) token.href = local(token.href);
  },
  renderer: {
    heading({ tokens, depth, text }) {
      return `<h${depth} id="${slug(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
    code({ text, lang }) {
      const name = (lang || '').trim().split(/\s+/)[0];
      if (name === 'mermaid') return `<pre class="mermaid">${escape(text)}</pre>\n`;
      const language = hljs.getLanguage(name) ? name : 'plaintext';
      return `<div class="code" data-lang="${escape(name)}"><pre><code class="hljs">${hljs.highlight(text, { language }).value}</code></pre></div>\n`;
    },
  },
});

// 把正文渲染成 HTML。每个段落带上它在源文件里的行号（data-line）；changed 里的行所在的段落包一层 .chg
export function render({ path, project, body, offset, changed }) {
  dir = dirname(path);
  root = project;
  slugs = new Map();
  const tokens = marked.lexer(body);
  marked.walkTokens(tokens, marked.defaults.walkTokens);

  let html = '';
  let line = offset + 1;
  let carry = false;   // 空行里的改动（通常是删掉了一段），算到下一段头上
  let last = -1;       // 最后一段在 html 里的起点
  for (const token of tokens) {
    const breaks = token.raw.split('\n').length - 1;
    // 空白块以换行开头，它的第一个换行属于上一行
    const from = line + (token.raw.startsWith('\n') ? 1 : 0);
    const to = line + Math.max(breaks - (token.raw.endsWith('\n') ? 1 : 0), 0);
    let hit = false;
    for (let n = from; n <= to && !hit; n++) hit = changed.has(n);
    if (token.type === 'space') {
      carry ||= hit;
    } else {
      const out = marked.parser(Object.assign([token], { links: tokens.links }));
      last = html.length;
      html += hit || carry ? `<div class="chg" data-line="${from}">${out}</div>` : out.replace(/^<[a-z][\w-]*/, `$& data-line="${from}"`);
      carry = false;
    }
    line += breaks;
  }
  // 文件末尾被删掉的内容，标在最后一段
  if (carry && last >= 0 && !html.startsWith('<div class="chg"', last)) html = `${html.slice(0, last)}<div class="chg">${html.slice(last)}</div>`;
  // 正文里直接写的 <img src="相对路径">
  return html.replace(/(<img[^>]*\ssrc=")(?![a-z]+:|\/)([^"]+)"/gi, (_m, pre, src) => `${pre}${fileUrl(resolve(dir, src))}"`);
}
