// 本地工作台：预览项目里的文档、图片、PDF、HTML，管理开发服务。
// 用法：node server.mjs，然后打开 http://localhost:5899
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { BASE, CONFIG, HOME, MIME, WEB_DIR, saveConfig } from './src/config.mjs';
import { subscribe } from './src/events.mjs';
import { closeProject, fileCount, fileList, findJavaSource, openProject, projectList, projectOf, renderDoc, resolveLogPath, search } from './src/files.mjs';
import { fileDiff } from './src/git.mjs';
import { sprite } from './src/icons.mjs';
import * as svc from './src/services.mjs';
import { editors, listening, openInEditor, openWith, pickFolder } from './src/system.mjs';

const PORT = CONFIG.port;
const ORIGINS = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]);
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const MERMAID_DIR = join(BASE, 'node_modules/mermaid/dist');
const HLJS_DIR = join(BASE, 'node_modules/highlight.js/styles');
const hljsCss = `${readFileSync(join(HLJS_DIR, 'github.css'), 'utf8')}\n@media (prefers-color-scheme: dark) {\n${readFileSync(join(HLJS_DIR, 'github-dark.css'), 'utf8')}\n}`;

CONFIG.projects.forEach(openProject);

function json(res, data, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

async function body(req) {
  let s = '';
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : {};
}

// 只发目录里面的文件
function sendFrom(res, dir, sub, cache) {
  const file = resolve(dir, `.${sub}`);
  if (!file.startsWith(dir + sep) || !existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': cache }).end(readFileSync(file));
}

const inProject = (path) => Boolean(path && projectOf(path));
const group = (project) => svc.list().then((all) => all.filter((s) => s.cwd === project || s.cwd.startsWith(project + sep)).map((s) => svc.find(s.id)));

createServer(async (req, res) => {
  // 只接受本机地址访问；会改动东西的请求必须来自本页面，防止其他网页借浏览器调用
  if (!HOSTS.has(req.headers.host)) return res.writeHead(403).end();
  if (req.method !== 'GET' && (!ORIGINS.has(req.headers.origin) || req.headers['x-devdesk'] !== '1')) return res.writeHead(403).end();
  const url = new URL(req.url, `http://${req.headers.host}`);
  const q = Object.fromEntries(url.searchParams);
  const path = url.pathname;
  const route = `${req.method} ${path}`;
  try {
    // ---------- 页面与静态资源 ----------
    if (path === '/') return sendFrom(res, WEB_DIR, '/index.html', 'no-cache');
    if (path.startsWith('/web/')) return sendFrom(res, WEB_DIR, path.slice(4), 'no-cache');
    if (path === '/icons.svg') return res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache' }).end(sprite());
    if (path === '/vendor/hljs.css') return res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'max-age=86400' }).end(hljsCss);
    if (path.startsWith('/vendor/mermaid/')) return sendFrom(res, MERMAID_DIR, path.slice(15), 'max-age=604800');
    if (path.startsWith('/f/')) {
      const file = decodeURIComponent(path.slice(2));
      if (!inProject(file) || !existsSync(file) || !statSync(file).isFile()) return res.writeHead(404).end();
      return res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(readFileSync(file));
    }
    if (path === '/api/events') return subscribe(req, res);

    // ---------- 项目与文档 ----------
    if (route === 'GET /api/projects') return json(res, projectList());
    if (route === 'POST /api/projects/pick') {
      const dir = await pickFolder();
      if (dir && !CONFIG.projects.includes(dir)) {
        CONFIG.projects.push(dir);
        saveConfig();
        openProject(dir);
      }
      return json(res, { path: dir });
    }
    if (route === 'DELETE /api/projects') {
      CONFIG.projects = CONFIG.projects.filter((p) => p !== q.path);
      saveConfig();
      closeProject(q.path);
      return json(res, { ok: true });
    }
    if (route === 'GET /api/files') return json(res, fileList(q.project));
    if (route === 'GET /api/doc') return inProject(q.p) ? json(res, await renderDoc(q.p)) : res.writeHead(404).end();
    if (route === 'GET /api/diff') return inProject(q.p) ? json(res, await fileDiff(projectOf(q.p), q.p)) : res.writeHead(404).end();
    if (route === 'GET /api/search') return json(res, q.q ? search(q.project, q.q) : []);

    // ---------- 用其他应用打开 ----------
    if (route === 'GET /api/settings') return json(res, { editor: CONFIG.editor, editors: editors() });
    if (route === 'POST /api/settings') {
      Object.assign(CONFIG, { editor: (await body(req)).editor });
      saveConfig();
      return json(res, { ok: true });
    }
    if (route === 'POST /api/open') {
      const b = await body(req);
      if (!inProject(b.path)) return res.writeHead(404).end();
      if (b.how === 'editor') openInEditor(b.path, b.line);
      else openWith(b.path, b.how);
      return json(res, { ok: true });
    }
    if (route === 'POST /api/open-source') {
      // 日志里的代码位置：Java 栈帧或文件路径
      const b = await body(req);
      const file = b.cls ? findJavaSource(b.project, b.cls, b.file) : resolveLogPath(b.cwd.replace(/^~/, HOME), b.file);
      if (!file) return json(res, { error: `项目里没找到 ${b.file}` }, 404);
      openInEditor(file, b.line);
      return json(res, { path: file });
    }

    // ---------- 服务 ----------
    if (route === 'GET /api/services') return json(res, await svc.list());
    if (route === 'POST /api/services') {
      const b = await body(req);
      const port = Number(b.port) || null;
      await svc.upsert({ name: b.name, cwd: b.cwd.replace(/^~/, HOME), cmd: b.cmd, port, url: b.url || (port ? `http://localhost:${port}` : '') }, b.id);
      return json(res, { ok: true });
    }
    if (route === 'POST /api/services/start-all') {
      await svc.startAll(await group(q.project));
      return json(res, { ok: true });
    }
    if (route === 'POST /api/services/stop-all') {
      await svc.stopAll(await group(q.project));
      return json(res, { ok: true });
    }
    if (route === 'GET /api/listening') return json(res, await listening());
    const s = svc.find(q.id);
    if (!s && path.startsWith('/api/services')) return res.writeHead(404).end();
    if (route === 'DELETE /api/services') {
      await svc.remove(s);
      return json(res, { ok: true });
    }
    if (route === 'GET /api/services/log') return svc.streamLog(req, res, s);
    if (req.method === 'POST' && ['start', 'stop', 'restart'].includes(path.split('/')[3])) {
      await svc[path.split('/')[3]](s);
      return json(res, { ok: true });
    }
    res.writeHead(404).end();
  } catch (e) {
    // 已经开始输出（例如日志流）时只能直接结束
    if (res.headersSent) res.end();
    else json(res, { error: e.message }, 500);
  }
}).listen(PORT, '127.0.0.1', () => console.log(`本地工作台已启动：http://localhost:${PORT}（${CONFIG.projects.length} 个项目，${fileCount()} 个文件）`));
