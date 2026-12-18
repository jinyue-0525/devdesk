// 本地工作台：预览项目里的文档、图片、PDF、HTML，管理开发服务。
// 用法：node server.mjs，然后打开 http://localhost:5899
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, watch, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { Marked } from './node_modules/marked/lib/marked.esm.js';

const run = promisify(execFile);
const HOME = homedir();
const BASE = dirname(new URL(import.meta.url).pathname);
const CONFIG_FILE = join(BASE, 'config.json');
const CONFIG = existsSync(CONFIG_FILE) ? JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) : { port: 5899, projects: [] };
const PORT = CONFIG.port;
const saveConfig = () => writeFileSync(CONFIG_FILE, JSON.stringify(CONFIG, null, 2));
const ORIGINS = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]);
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const SERVICES_FILE = join(BASE, 'services.json');
const LOG_DIR = join(BASE, 'logs');
const SKIP = new Set(['node_modules', 'target', 'dist', 'build', 'out', 'coverage']);
const MIME = {
  '.md': 'text/markdown; charset=utf-8', '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const KIND = { '.md': 'md', '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.gif': 'image', '.webp': 'image', '.svg': 'image', '.pdf': 'pdf', '.html': 'html', '.htm': 'html' };
const page = () => readFileSync(join(BASE, 'index.html'));
mkdirSync(LOG_DIR, { recursive: true });

// ---------- 事件推送 ----------
const clients = new Set();
function push(event) {
  const msg = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(msg);
}

// ---------- 文件预览 ----------
const files = new Map();

function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (kv && kv[2]) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return { meta, body: text.slice(m[0].length) };
}

function projectOf(path) {
  return CONFIG.projects.find((p) => path.startsWith(p + sep));
}

function index(project, path) {
  const kind = KIND[extname(path).toLowerCase()];
  let st;
  try {
    st = statSync(path);
  } catch {
    files.delete(path);
    return;
  }
  if (!kind || !st.isFile()) return;
  const rel = relative(project, path).split(sep);
  const entry = { path, kind, project, dir: rel.slice(0, -1).join('/') || '.', title: basename(path), mtime: st.mtimeMs };
  if (kind === 'md') {
    const fd = openSync(path, 'r');
    const buf = Buffer.alloc(2048);
    const n = readSync(fd, buf, 0, 2048, 0);
    closeSync(fd);
    const head = buf.subarray(0, n).toString('utf8');
    const { meta, body } = frontmatter(head);
    entry.spec = basename(path) === 'SPEC.md' || Boolean(meta.type);
    entry.title = meta.title || body.match(/^#\s+(.+)$/m)?.[1] || basename(path);
  }
  files.set(path, entry);
}

function scan(project, dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    if (e.isDirectory()) {
      if (!SKIP.has(e.name)) scan(project, join(dir, e.name));
    } else {
      index(project, join(dir, e.name));
    }
  }
}

const watchers = new Map();

function openProject(project) {
  scan(project, project);
  const pending = new Map();
  watchers.set(project, watch(project, { recursive: true }, (_event, name) => {
    if (!name || name.split(sep).some((p) => SKIP.has(p) || p.startsWith('.'))) return;
    const path = join(project, name);
    if (!KIND[extname(path).toLowerCase()]) return;
    clearTimeout(pending.get(path));
    pending.set(path, setTimeout(() => {
      pending.delete(path);
      index(project, path);
      push({ type: 'file', path, project, exists: files.has(path) });
    }, 250));
  }));
}

function closeProject(project) {
  watchers.get(project).close();
  watchers.delete(project);
  for (const [path, f] of files) if (f.project === project) files.delete(path);
}

CONFIG.projects.forEach(openProject);

function projectList() {
  return CONFIG.projects.map((path) => {
    let latest = 0;
    for (const f of files.values()) if (f.project === path && f.mtime > latest) latest = f.mtime;
    return { path, name: basename(path), latest };
  });
}

function render(path) {
  const base = dirname(path);
  const { meta, body } = frontmatter(readFileSync(path, 'utf8'));
  const marked = new Marked({
    gfm: true,
    walkTokens(token) {
      if ((token.type !== 'link' && token.type !== 'image') || /^([a-z]+:|#)/i.test(token.href)) return;
      const [file, hash] = token.href.split('#');
      const abs = resolve(base, decodeURI(file));
      if (token.type === 'image') token.href = `/f${abs}`;
      else if (KIND[extname(abs).toLowerCase()]) token.href = `#d:${encodeURIComponent(abs)}${hash ? `::${hash}` : ''}`;
      else token.href = `/f${abs}`;
    },
  });
  const html = marked
    .parse(body)
    .replace(/(<img[^>]*\ssrc=")(?![a-z]+:|\/)([^"]+)"/gi, (_m, pre, src) => `${pre}/f${resolve(base, src)}"`);
  return { meta, html };
}

// ---------- 开发服务 ----------
let services = existsSync(SERVICES_FILE) ? JSON.parse(readFileSync(SERVICES_FILE, 'utf8')) : [];
const saveServices = () => writeFileSync(SERVICES_FILE, JSON.stringify(services, null, 2));
const stopping = new Set();

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function portPid(port) {
  if (!port) return null;
  const { stdout } = await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).catch(() => ({ stdout: '' }));
  return Number(stdout.split('\n')[0]) || null;
}

async function serviceStatus(s) {
  if (alive(s.pid)) return { state: stopping.has(s.id) ? 'stopping' : 'running', pid: s.pid, owned: true };
  const pid = await portPid(s.port);
  if (pid) return { state: 'running', pid, owned: false };
  return { state: 'stopped', exit: s.exit };
}

function startService(s) {
  const log = join(LOG_DIR, `${s.id}.log`);
  const fd = openSync(log, 'w');
  // 用登录交互 shell 启动，带上你终端里的 PATH（node、java、mvn 等）
  const child = spawn('/bin/zsh', ['-ilc', s.cmd], { cwd: s.cwd, detached: true, stdio: ['ignore', fd, fd], env: { ...process.env, FORCE_COLOR: '0' } });
  closeSync(fd);
  s.pid = child.pid;
  s.exit = null;
  child.on('exit', (code, signal) => {
    if (s.pid !== child.pid) return;
    s.pid = null;
    s.exit = signal || code;
    stopping.delete(s.id);
    saveServices();
    push({ type: 'service', id: s.id });
  });
  child.unref();
  saveServices();
}

async function stopService(s) {
  const { pid, owned } = await serviceStatus(s);
  if (!pid) return;
  stopping.add(s.id);
  const target = owned ? -pid : pid;
  process.kill(target, 'SIGTERM');
  setTimeout(() => {
    if (alive(pid)) process.kill(target, 'SIGKILL');
  }, 8000);
  for (let i = 0; i < 90 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100));
  if (!owned) stopping.delete(s.id);
}

async function listening() {
  const { stdout } = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']).catch(() => ({ stdout: '' }));
  const byPid = new Map();
  let pid;
  for (const line of stdout.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n') {
      const port = Number(line.split(':').pop());
      if (!byPid.has(pid)) byPid.set(pid, new Set());
      byPid.get(pid).add(port);
    }
  }
  const out = [];
  for (const [p, ports] of byPid) {
    const [{ stdout: cmd }, { stdout: cwd }] = await Promise.all([
      run('ps', ['-o', 'command=', '-p', String(p)]).catch(() => ({ stdout: '' })),
      run('lsof', ['-a', '-p', String(p), '-d', 'cwd', '-Fn']).catch(() => ({ stdout: '' })),
    ]);
    const dir = cwd.split('\n').find((l) => l[0] === 'n')?.slice(1) || '';
    if (!dir.startsWith(HOME + sep) || dir.startsWith(join(HOME, 'Library')) || /^(\S*\/)?claude(\s|$)/.test(cmd.trim())) continue;
    out.push({ pid: p, ports: [...ports].sort((a, b) => a - b), cmd: cmd.trim(), cwd: dir });
  }
  return out;
}

function tail(path, from) {
  if (!path || !existsSync(path)) return { text: '', size: 0 };
  const size = statSync(path).size;
  const start = from == null || from > size ? Math.max(0, size - 200_000) : from;
  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(size - start);
  readSync(fd, buf, 0, buf.length, start);
  closeSync(fd);
  return { text: buf.toString('utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''), size };
}

// ---------- HTTP ----------
function json(res, data, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

async function body(req) {
  let s = '';
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : {};
}

createServer(async (req, res) => {
  // 只接受本机地址访问；会改动东西的请求必须来自本页面，防止其他网页借你的浏览器调用
  if (!HOSTS.has(req.headers.host)) return res.writeHead(403).end();
  if (req.method !== 'GET' && (!ORIGINS.has(req.headers.origin) || req.headers['x-devdesk'] !== '1')) return res.writeHead(403).end();
  const url = new URL(req.url, `http://${req.headers.host}`);
  const q = Object.fromEntries(url.searchParams);
  const path = url.pathname;
  try {
    if (path === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page());
    if (path === '/icons.svg') return res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=86400' }).end(readFileSync(join(BASE, 'node_modules/lucide-static/sprite.svg')));
    if (path.startsWith('/f/')) {
      const file = decodeURIComponent(path.slice(2));
      if (!projectOf(file) || !existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end();
      return res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(readFileSync(file));
    }
    if (path === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': ok\n\n');
      clients.add(res);
      return req.on('close', () => clients.delete(res));
    }
    if (path === '/api/projects' && req.method === 'GET') return json(res, projectList());
    if (path === '/api/projects/pick') {
      // 弹出 macOS 自带的选文件夹窗口
      const { stdout } = await run('osascript', ['-e', 'tell me to activate', '-e', 'POSIX path of (choose folder with prompt "选择项目文件夹")']).catch(() => ({ stdout: '' }));
      const dir = stdout.trim().replace(/\/$/, '');
      if (dir && !CONFIG.projects.includes(dir)) {
        CONFIG.projects.push(dir);
        saveConfig();
        openProject(dir);
      }
      return json(res, { path: dir || null });
    }
    if (path === '/api/projects' && req.method === 'DELETE') {
      CONFIG.projects = CONFIG.projects.filter((p) => p !== q.path);
      saveConfig();
      closeProject(q.path);
      return json(res, { ok: true });
    }
    if (path === '/api/files') return json(res, [...files.values()].filter((f) => f.project === q.project).sort((a, b) => b.mtime - a.mtime));
    if (path === '/api/doc') {
      if (!projectOf(q.p)) return res.writeHead(404).end();
      return json(res, render(q.p));
    }
    if (path === '/api/services' && req.method === 'GET') {
      return json(res, await Promise.all(services.map(async (s) => ({ ...s, status: await serviceStatus(s) }))));
    }
    if (path === '/api/services' && req.method === 'POST') {
      const b = await body(req);
      const s = services.find((x) => x.id === b.id);
      const fields = { name: b.name, cwd: b.cwd.replace(/^~/, HOME), cmd: b.cmd, port: Number(b.port) || null, url: b.url || (b.port ? `http://localhost:${b.port}` : '') };
      if (s) Object.assign(s, fields);
      else services.push({ id: Date.now().toString(36), ...fields, pid: null, exit: null });
      saveServices();
      return json(res, { ok: true });
    }
    const svc = services.find((x) => x.id === q.id);
    if (path === '/api/services' && req.method === 'DELETE') {
      await stopService(svc);
      services = services.filter((x) => x !== svc);
      saveServices();
      return json(res, { ok: true });
    }
    if (path === '/api/services/start') {
      startService(svc);
      push({ type: 'service', id: svc.id });
      return json(res, { ok: true });
    }
    if (path === '/api/services/stop') {
      await stopService(svc);
      push({ type: 'service', id: svc.id });
      return json(res, { ok: true });
    }
    if (path === '/api/services/restart') {
      await stopService(svc);
      startService(svc);
      push({ type: 'service', id: svc.id });
      return json(res, { ok: true });
    }
    if (path === '/api/services/log') return json(res, tail(join(LOG_DIR, `${svc.id}.log`), q.from == null ? null : Number(q.from)));
    if (path === '/api/listening') return json(res, await listening());
    res.writeHead(404).end();
  } catch (e) {
    json(res, { error: e.message }, 500);
  }
}).listen(PORT, '127.0.0.1', () => console.log(`本地工作台已启动：http://localhost:${PORT}（${CONFIG.projects.length} 个项目，${files.size} 个文件）`));
