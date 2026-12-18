// 服务日志：写到哪、太长时截短、实时推给页面
import { appendFileSync, closeSync, openSync, readSync, statSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOG_DIR } from './config.mjs';
import { sse } from './http.mjs';

const MAX = 20 * 1024 * 1024;   // 超过这么大就截短
const KEEP = 2 * 1024 * 1024;   // 截短后保留最后这么多
const TAIL = 300_000;           // 打开日志时先发最后这么多
const viewers = new Map();      // 服务 id → 正在看这份日志的连接（各自的“从头再发”函数）

export const logFile = (id) => join(LOG_DIR, `${id}.log`);
const sizeOf = (path) => statSync(path, { throwIfNoEntry: false })?.size || 0;

function read(path, from, to) {
  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(to - from);
  readSync(fd, buf, 0, buf.length, from);
  closeSync(fd);
  return buf;
}

// 去掉颜色等控制符；单独的回车（进度条刷新）当作换行
const clean = (buf) => buf.toString('utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r(?!\n)/g, '\n');

// 整个换掉日志内容，并让正在看的页面从头再读
function rewrite(id, content) {
  writeFileSync(logFile(id), content);
  viewers.get(id)?.forEach((restart) => restart());
}

// 每次启动服务前清空
export const clearLog = (id) => rewrite(id, '');
// 给进程写日志用的文件描述符。用追加模式：日志被截短后，进程会接着往末尾写
export const openLog = (id) => openSync(logFile(id), 'a');
// 工作台自己往日志里加一行（比如接下来运行的命令）
export const logNote = (id, text) => appendFileSync(logFile(id), `${text}\n`);

export function rotate(id) {
  const path = logFile(id);
  const size = sizeOf(path);
  if (size <= MAX) return;
  const tail = read(path, size - KEEP, size);
  rewrite(id, tail.subarray(tail.indexOf(10) + 1));
}

// 实时推送：先发最后一段，之后文件每变长一次就发新增的完整行
export function streamLog(req, res, id) {
  const path = logFile(id);
  closeSync(openSync(path, 'a'));   // 还没启动过的服务没有日志文件，先建一个空的才能监听
  const send = sse(req, res);
  let pos = 0;
  const restart = () => {
    const size = sizeOf(path);
    let buf = read(path, Math.max(0, size - TAIL), size);
    if (size > TAIL) buf = buf.subarray(buf.indexOf(10) + 1);
    const end = buf.lastIndexOf(10) + 1;
    pos = size - (buf.length - end);
    send({ reset: true, text: clean(buf.subarray(0, end)) });
  };
  const more = () => {
    const size = sizeOf(path);
    if (size < pos) return restart();
    if (size === pos) return;
    const buf = read(path, pos, size);
    // 只发完整的行；一行特别长时不等换行，先发出去
    const end = buf.lastIndexOf(10) + 1 || (buf.length > 65536 ? buf.length : 0);
    if (!end) return;
    pos += end;
    send({ text: clean(buf.subarray(0, end)) });
  };
  restart();
  if (!viewers.has(id)) viewers.set(id, new Set());
  viewers.get(id).add(restart);
  // 日志刷得很快时，50 毫秒内的写入合并成一次推送
  let timer = null;
  const watcher = watch(path, () => (timer ||= setTimeout(() => {
    timer = null;
    more();
  }, 50)));
  req.on('close', () => {
    watcher.close();
    clearTimeout(timer);
    viewers.get(id).delete(restart);
  });
}
