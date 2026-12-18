// HTTP 的小工具：出错、JSON、发文件、事件流
import { createReadStream, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { MIME } from './config.mjs';

// 带状态码的错误，抛出后由 server.mjs 统一变成 { error } 响应
export class HttpError extends Error {
  constructor(status, message = '') {
    super(message);
    this.status = status;
  }
}

export function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(data));
}

export async function readBody(req) {
  let text = '';
  for await (const chunk of req) text += chunk;
  return text ? JSON.parse(text) : {};
}

// 内容没变时只回 304，浏览器直接用手里的那份
export function fresh(req, res, etag) {
  if (req.headers['if-none-match'] !== etag) return false;
  res.writeHead(304).end();
  return true;
}

export async function sendFile(req, res, file, cache = 'no-cache', headers = {}) {
  const st = statSync(file, { throwIfNoEntry: false });
  if (!st?.isFile()) throw new HttpError(404);
  const etag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
  if (fresh(req, res, etag)) return;
  res.writeHead(200, {
    'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size, 'Cache-Control': cache, ETag: etag, ...headers,
  });
  await pipeline(createReadStream(file), res);
}

// 发目录里的文件，sub 以 / 开头，不能跳出目录
export function sendFrom(req, res, dir, sub, cache) {
  const file = resolve(dir, `.${sub}`);
  if (!file.startsWith(dir + sep)) throw new HttpError(404);
  return sendFile(req, res, file, cache);
}

// 开始一个事件流，返回往里发数据的函数
export function sse(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write(': ok\n\n');
  return (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
}
