// 把文件和服务的变化实时推给打开着的页面
import { sse } from './http.mjs';

const clients = new Set();

export function push(event) {
  for (const send of clients) send(event);
}

export function subscribe(req, res) {
  const send = sse(req, res);
  clients.add(send);
  req.on('close', () => clients.delete(send));
}

export const watching = () => clients.size > 0;
