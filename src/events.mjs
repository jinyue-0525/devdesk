// 通过 SSE 把文件和服务的变化推给页面
const clients = new Set();

export function push(event) {
  const msg = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(msg);
}

export function subscribe(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write(': ok\n\n');
  clients.add(res);
  req.on('close', () => clients.delete(res));
}

export const watching = () => clients.size > 0;
