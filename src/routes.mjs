// 路由表：一条路由一个处理函数，返回值作为 JSON 发给页面（文件和事件流由处理函数自己写响应）
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { BASE, CONFIG, MIME, WEB_DIR, saveConfig } from './config.mjs';
import { renderDoc, search } from './docs.mjs';
import { subscribe } from './events.mjs';
import { fileDiff, fileVersions, versionBlob } from './git.mjs';
import { HttpError, sendFile, sendFrom } from './http.mjs';
import { addProject, fileList, projectList, projectOf, removeProject } from './library.mjs';
import { streamLog } from './logs.mjs';
import { sendPage } from './page.mjs';
import * as services from './services.mjs';
import { sourceFiles } from './sources.mjs';
import { editors, listening, openInEditor, openWith, pickFolder } from './system.mjs';

const MERMAID_DIR = join(BASE, 'node_modules/mermaid/dist');
// 项目里的网页和 SVG 按“沙箱”提供：即使单独在标签页里打开，里面的脚本也碰不到工作台
const SANDBOX = { '.html': 'sandbox allow-scripts allow-forms allow-popups', '.htm': 'sandbox allow-scripts allow-forms allow-popups', '.svg': 'sandbox' };

const exact = new Map();
const prefixed = [];
function on(route, handler) {
  if (route.endsWith('*')) prefixed.push([route.slice(0, -1), handler]);
  else exact.set(route, handler);
}
export const match = (method, path) => exact.get(`${method} ${path}`) || prefixed.find(([prefix]) => `${method} ${path}`.startsWith(prefix))?.[1];

// 只能碰已添加项目里的文件
function inProject(path) {
  if (!path || !projectOf(path)) throw new HttpError(404, '文件不在已添加的项目里');
  return path;
}

function service(id) {
  const s = services.find(id);
  if (!s) throw new HttpError(404, '没有这个服务');
  return s;
}

// ---------- 页面和文件 ----------
on('GET /', ({ req, res }) => sendPage(req, res));
on('GET /web/*', ({ req, res, path }) => sendFrom(req, res, WEB_DIR, path.slice(4)));
on('GET /vendor/mermaid/*', ({ req, res, path }) => sendFrom(req, res, MERMAID_DIR, path.slice(15), 'max-age=604800'));
on('GET /f/*', ({ req, res, path }) => {
  const policy = SANDBOX[extname(path).toLowerCase()];
  return sendFile(req, res, inProject(path.slice(2)), 'no-cache', policy && { 'Content-Security-Policy': policy });
});
on('GET /api/events', ({ req, res }) => subscribe(req, res));

// ---------- 项目和文档 ----------
on('GET /api/projects', () => projectList());
on('POST /api/projects', ({ body }) => {
  if (!existsSync(body.path)) throw new HttpError(400, `目录不存在：${body.path}`);
  addProject(body.path);
});
on('POST /api/projects/pick', async () => {
  const path = await pickFolder();
  if (path) addProject(path);
  return { path };
});
on('DELETE /api/projects', ({ q }) => removeProject(q.path));
on('GET /api/files', ({ q }) => fileList(q.project));
on('GET /api/doc', ({ q }) => renderDoc(inProject(q.path)));
on('GET /api/diff', ({ q }) => fileDiff(inProject(q.path), q.rev));
// 图片的前后两版：versions 说对比的是哪两版，blob 给出其中一版的内容
on('GET /api/versions', ({ q }) => fileVersions(inProject(q.path), q.rev));
on('GET /api/blob', async ({ res, q }) => {
  const ext = extname(inProject(q.path)).toLowerCase();
  const headers = { 'Content-Type': MIME[ext], 'Cache-Control': 'no-cache', ...(SANDBOX[ext] && { 'Content-Security-Policy': SANDBOX[ext] }) };
  res.writeHead(200, headers).end(await versionBlob(q.path, q.rev, q.side));
});
on('GET /api/search', ({ q }) => search(q.project, q.q));

// ---------- 用其他应用打开 ----------
on('GET /api/settings', () => ({ editor: CONFIG.editor, editors: editors() }));
on('POST /api/settings', ({ body }) => {
  CONFIG.editor = body.editor;
  saveConfig();
});
on('POST /api/open', ({ body }) => {
  inProject(body.path);
  if (body.how === 'editor') openInEditor(body.path, body.line);
  else openWith(body.path, body.how);
});

// ---------- 服务 ----------
on('GET /api/services', () => services.list());
on('POST /api/services', async ({ body }) => ({ id: (await services.upsert(body)).id }));
on('DELETE /api/services', ({ q }) => services.remove(service(q.id)));
on('POST /api/services/order', ({ body }) => services.reorder(body.ids));
for (const action of ['start', 'stop', 'restart']) {
  on(`POST /api/services/${action}`, ({ q }) => services[action](service(q.id)));
}
on('POST /api/services/start-all', ({ q }) => services.startAll(q.project));
on('POST /api/services/stop-all', ({ q }) => services.stopAll(q.project));
on('GET /api/services/log', ({ req, res, q }) => streamLog(req, res, service(q.id).id));
on('GET /api/sources', ({ q }) => sourceFiles(projectOf(service(q.service).cwd)));
on('GET /api/listening', () => listening());
