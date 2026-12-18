// 项目文件：索引、监听、渲染、搜索、文档关系
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync, watch } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import hljs from 'highlight.js';
import { markedHighlight } from 'marked-highlight';
import { Marked } from 'marked';
import { CONFIG, KIND, SKIP } from './config.mjs';
import { push } from './events.mjs';
import { fileDiff, gitCode, refreshStatus } from './git.mjs';

const files = new Map();
const watchers = new Map();
const MAX_MD = 1024 * 1024;

export const fileCount = () => files.size;
export const projectOf = (path) => CONFIG.projects.find((p) => path.startsWith(p + sep));

function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: text, lines: 0 };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (kv && kv[2]) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return { meta, body: text.slice(m[0].length), lines: (m[0].match(/\n/g) || []).length };
}

function readHead(path, size) {
  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(Math.min(size, MAX_MD));
  const n = readSync(fd, buf, 0, buf.length, 0);
  closeSync(fd);
  return buf.subarray(0, n).toString('utf8');
}

// 文档里指向其他 Markdown 的链接
function mdLinks(path, text) {
  const out = new Set();
  for (const m of text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    const href = m[1];
    if (/^([a-z]+:|#)/i.test(href)) continue;
    const file = decodeURI(href.split('#')[0]);
    if (file.toLowerCase().endsWith('.md')) out.add(resolve(dirname(path), file));
  }
  return [...out];
}

function index(project, path) {
  const kind = KIND[extname(path).toLowerCase()];
  let st;
  try {
    st = statSync(path);
  } catch {
    return files.delete(path);
  }
  if (!kind || !st.isFile()) return false;
  const rel = relative(project, path).split(sep);
  const entry = { path, kind, project, dir: rel.slice(0, -1).join('/') || '.', title: basename(path), mtime: st.mtimeMs };
  if (kind === 'md') {
    const text = readHead(path, st.size);
    const { meta, body } = frontmatter(text);
    entry.spec = basename(path) === 'SPEC.md' || Boolean(meta.type);
    entry.title = meta.title || body.match(/^#\s+(.+)$/m)?.[1].trim() || basename(path);
    entry.id = meta.id;
    entry.parent = meta.parent;
    entry.links = mdLinks(path, body);
  }
  files.set(path, entry);
  return true;
}

function scan(project, dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) scan(project, join(dir, e.name));
    } else {
      index(project, join(dir, e.name));
    }
  }
}

// 文件夹被删除或移走时，把它下面的文件一起移除
function removeUnder(dir) {
  let removed = false;
  for (const path of files.keys()) {
    if (path === dir || path.startsWith(dir + sep)) removed = files.delete(path);
  }
  return removed;
}

function refresh(project, path) {
  if (KIND[extname(path).toLowerCase()]) {
    index(project, path);
    return push({ type: 'file', path, project });
  }
  let st = null;
  try {
    st = statSync(path);
  } catch {}
  if (st?.isDirectory()) {
    scan(project, path);
    push({ type: 'files', project });
  } else if (!st && removeUnder(path)) {
    push({ type: 'files', project });
  }
}

const gitTimers = new Map();
function scheduleGit(project) {
  clearTimeout(gitTimers.get(project));
  gitTimers.set(project, setTimeout(async () => {
    if (await refreshStatus(project).catch(() => false)) push({ type: 'git', project });
  }, 400));
}

export function openProject(project) {
  scan(project, project);
  refreshStatus(project).catch(() => {});
  const pending = new Map();
  watchers.set(project, watch(project, { recursive: true }, (_event, name) => {
    if (!name) return;
    const parts = name.split(sep);
    if (parts[0] === '.git') {
      if (parts[1] === 'index' || parts[1] === 'HEAD') scheduleGit(project);
      return;
    }
    if (parts.some((p) => SKIP.has(p) || p.startsWith('.'))) return;
    scheduleGit(project);
    const path = join(project, name);
    clearTimeout(pending.get(path));
    pending.set(path, setTimeout(() => {
      pending.delete(path);
      refresh(project, path);
    }, 250));
  }));
}

export function closeProject(project) {
  watchers.get(project)?.close();
  watchers.delete(project);
  removeUnder(project);
}

export function projectList() {
  return CONFIG.projects.map((path) => ({ path, name: basename(path) }));
}

export function fileList(project) {
  const out = [];
  for (const f of files.values()) {
    if (f.project !== project) continue;
    const { links: _links, ...rest } = f;
    out.push({ ...rest, git: gitCode(project, f.path) });
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

// ---------- 渲染 ----------
function markedFor(path) {
  const base = dirname(path);
  return new Marked(
    markedHighlight({
      langPrefix: 'hljs language-',
      highlight(code, lang) {
        if (lang === 'mermaid') return code;
        return hljs.highlight(code, { language: hljs.getLanguage(lang) ? lang : 'plaintext' }).value;
      },
    }),
    {
      gfm: true,
      walkTokens(token) {
        if ((token.type !== 'link' && token.type !== 'image') || /^([a-z]+:|#)/i.test(token.href)) return;
        const [file, hash] = token.href.split('#');
        const abs = resolve(base, decodeURI(file));
        if (token.type === 'image') token.href = `/f${abs}`;
        else if (KIND[extname(abs).toLowerCase()]) token.href = `#d:${encodeURIComponent(abs)}${hash ? `::${hash}` : ''}`;
        else token.href = `/f${abs}`;
      },
    },
  );
}

export async function renderDoc(path) {
  const project = projectOf(path);
  const text = readFileSync(path, 'utf8');
  const { meta, body, lines } = frontmatter(text);
  const marked = markedFor(path);
  const tokens = marked.lexer(body);
  marked.walkTokens(tokens, marked.defaults.walkTokens);

  // 未提交的改动：标出改过的段落
  const code = gitCode(project, path);
  const diff = code === 'mod' ? await fileDiff(project, path, true) : null;
  const changed = new Set();
  let added = 0;
  let removed = 0;
  for (const op of diff?.ops || []) {
    if (op.t === ' ') continue;
    // 删除的内容标在它前面那一段上
    if (op.text.trim()) changed.add(op.t === '+' ? op.n : op.n - 1);
    if (op.t === '+') added++;
    else removed++;
  }

  let html = '';
  let line = lines + 1;
  let carry = false;
  let lastStart = -1;
  for (const tok of tokens) {
    const nl = (tok.raw.match(/\n/g) || []).length;
    // 空白块以换行开头，它的第一个换行属于上一行
    const from = line + (tok.raw.startsWith('\n') ? 1 : 0);
    const to = line + Math.max(nl - (tok.raw.endsWith('\n') ? 1 : 0), 0);
    let hit = false;
    for (let k = from; k <= to && !hit; k++) hit = changed.has(k);
    if (tok.type === 'space') {
      carry ||= hit;
    } else {
      const out = marked.parser(Object.assign([tok], { links: tokens.links }));
      lastStart = html.length;
      html += hit || carry ? `<div class="chg">${out}</div>` : out;
      carry = false;
    }
    line += nl;
  }
  // 文件末尾被删掉的内容，标在最后一段
  if (carry && lastStart >= 0 && !html.slice(lastStart).startsWith('<div class="chg">')) {
    html = `${html.slice(0, lastStart)}<div class="chg">${html.slice(lastStart)}</div>`;
  }
  html = html.replace(/(<img[^>]*\ssrc=")(?![a-z]+:|\/)([^"]+)"/gi, (_m, pre, src) => `${pre}/f${resolve(dirname(path), src)}"`);

  return { meta, html, git: code ? { code, added, removed } : null, relations: relations(path) };
}

function relations(path) {
  const me = files.get(path);
  if (!me) return {};
  const pick = (f) => ({ path: f.path, title: f.title, spec: f.spec });
  const same = [...files.values()].filter((f) => f.project === me.project && f.kind === 'md' && f.path !== path);
  const up = me.parent ? same.filter((f) => f.id === me.parent) : [];
  const down = me.id ? same.filter((f) => f.parent === me.id) : [];
  const near = new Set([...up, ...down].map((f) => f.path));
  const out = me.links.map((p) => files.get(p)).filter((f) => f && f.path !== path && !near.has(f.path));
  const inn = same.filter((f) => f.links.includes(path) && !near.has(f.path));
  return { up: up.map(pick), down: down.map(pick), out: out.map(pick), in: inn.map(pick) };
}

// ---------- 全文搜索 ----------
const textCache = new Map();
function textOf(f) {
  const hit = textCache.get(f.path);
  if (hit?.mtime === f.mtime) return hit.text;
  const text = readHead(f.path, MAX_MD);
  textCache.set(f.path, { mtime: f.mtime, text });
  return text;
}

export function search(project, q) {
  const needle = q.toLowerCase();
  const out = [];
  for (const f of files.values()) {
    if (f.project !== project || f.kind !== 'md') continue;
    const lines = textOf(f).split('\n');
    const hits = [];
    let count = 0;
    lines.forEach((text, i) => {
      if (!text.toLowerCase().includes(needle)) return;
      count++;
      if (hits.length < 3) hits.push({ line: i + 1, text: text.trim().slice(0, 200) });
    });
    const inTitle = f.title.toLowerCase().includes(needle);
    if (count || inTitle) out.push({ path: f.path, title: f.title, dir: f.dir, spec: f.spec, count, hits, inTitle });
  }
  return out.sort((a, b) => b.inTitle - a.inTitle || b.count - a.count).slice(0, 40);
}

// ---------- 日志里的代码位置 ----------
const CODE_EXT = new Set(['.java', '.kt', '.groovy', '.scala', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue', '.xml', '.yml', '.yaml', '.sql', '.properties', '.css', '.scss', '.less', '.json']);
const sources = new Map();

function sourceIndex(project, rebuild) {
  if (sources.has(project) && !rebuild) return sources.get(project);
  const byName = new Map();
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) walk(join(dir, e.name));
      } else if (CODE_EXT.has(extname(e.name))) {
        if (!byName.has(e.name)) byName.set(e.name, []);
        byName.get(e.name).push(join(dir, e.name));
      }
    }
  };
  walk(project);
  sources.set(project, byName);
  return byName;
}

// Java 栈帧：按类名推出包路径，在项目里找到对应源码
export function findJavaSource(project, cls, file) {
  const suffix = sep + [...cls.split('.').slice(0, -1), file].join(sep);
  for (const rebuild of [false, true]) {
    const hit = (sourceIndex(project, rebuild).get(file) || []).find((p) => p.endsWith(suffix));
    if (hit) return hit;
  }
  return null;
}

// 日志里的文件路径：绝对路径或相对服务目录的路径
// vite 等工具会把项目内的文件写成 /src/... 这种以服务目录为根的路径
export function resolveLogPath(cwd, p) {
  const abs = [resolve(cwd, p), join(cwd, p)].find((x) => existsSync(x));
  return abs && projectOf(abs) ? abs : null;
}
