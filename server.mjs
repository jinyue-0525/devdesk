// 本地工作台：预览项目里的文档、图片、PDF、HTML，管理开发服务。
// 用法：node server.mjs，然后打开 http://localhost:5899
import { createServer } from 'node:http';
import { CONFIG } from './src/config.mjs';
import { HttpError, json, readBody } from './src/http.mjs';
import { fileCount, openProject } from './src/library.mjs';
import { match } from './src/routes.mjs';

const PORT = CONFIG.port;
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const ORIGINS = new Set([...HOSTS].map((host) => `http://${host}`));

CONFIG.projects.forEach(openProject);

createServer(async (req, res) => {
  // 只接受本机地址访问；会改动东西的请求必须来自本页面，防止其他网页借浏览器调用
  if (!HOSTS.has(req.headers.host)) return res.writeHead(403).end();
  if (req.method !== 'GET' && (!ORIGINS.has(req.headers.origin) || req.headers['x-devdesk'] !== '1')) return res.writeHead(403).end();
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    const path = decodeURIComponent(url.pathname);
    const handler = match(req.method, path);
    if (!handler) throw new HttpError(404, '没有这个地址');
    const out = await handler({ req, res, path, q: Object.fromEntries(url.searchParams), body: req.method === 'GET' ? {} : await readBody(req) });
    // 处理函数没有自己写响应的，把返回值作为 JSON 发出去
    if (!res.headersSent) json(res, out === undefined ? {} : out);
  } catch (e) {
    // 已经开始输出（文件、日志流）时只能直接结束
    if (res.headersSent) res.end();
    else json(res, { error: e.message }, e.status || 500);
  }
}).listen(PORT, '127.0.0.1', () => console.log(`本地工作台已启动：http://localhost:${PORT}（${CONFIG.projects.length} 个项目，${fileCount()} 个文件）`));
