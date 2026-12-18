// 开发服务：启动、停止、状态、日志
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, statSync, unwatchFile, watchFile, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOME, LOG_DIR, SERVICES_FILE } from './config.mjs';
import { push, watching } from './events.mjs';
import { listenMap, notify, processTree } from './system.mjs';

let services = existsSync(SERVICES_FILE) ? JSON.parse(readFileSync(SERVICES_FILE, 'utf8')) : [];
const save = () => writeFileSync(SERVICES_FILE, JSON.stringify(services, null, 2));
// 被信号结束时，shell 会以 128+信号值退出（130 INT、137 KILL、143 TERM）
const CLEAN_EXIT = [0, 'SIGTERM', 'SIGKILL', 'SIGINT', 'SIGHUP', 130, 137, 143];
const LOG_MAX = 20 * 1024 * 1024;
const LOG_KEEP = 2 * 1024 * 1024;
const flags = new Map();
const flag = (id) => flags.get(id) || flags.set(id, {}).get(id);
let statuses = new Map();
let checkedAt = 0;

export const find = (id) => services.find((s) => s.id === id);
export const logFile = (s) => join(LOG_DIR, `${s.id}.log`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// 服务进程及其子进程实际在监听的端口
function ownPorts(pid, ports, tree) {
  const mine = new Set([pid]);
  for (const p of mine) for (const c of tree.get(p) || []) mine.add(c);
  return [...ports].filter(([, owner]) => mine.has(owner)).map(([port]) => port).sort((a, b) => a - b);
}

function compute(s, ports, tree) {
  const f = flag(s.id);
  const listener = s.port ? ports.get(s.port) : null;
  if (alive(s.pid)) {
    if (f.stopping) return { state: 'stopping', pid: s.pid, owned: true };
    const own = ownPorts(s.pid, ports, tree);
    const base = { pid: s.pid, owned: true, since: s.startedAt, ports: own };
    // 进程已经在监听端口，但不是配置的那个：算就绪，同时提示端口不对
    if (s.port && !listener && !own.length) return { state: 'starting', ...base };
    return { state: 'running', ...base, ready: s.readyAt, wrongPort: Boolean(s.port && !own.includes(s.port)) };
  }
  if (listener) return { state: 'running', pid: listener, owned: false };
  if (f.queued) return { state: 'queued' };
  return { state: s.exit != null && !CLEAN_EXIT.includes(s.exit) ? 'failed' : 'stopped', exit: s.exit };
}

// 统一查一次端口，算出所有服务的状态；有变化就推给页面
export async function refresh() {
  const [ports, tree] = await Promise.all([listenMap(), processTree()]);
  const next = new Map();
  for (const s of services) {
    const st = compute(s, ports, tree);
    const prev = statuses.get(s.id);
    if (prev?.state === 'starting' && st.state === 'running' && st.owned) {
      s.readyAt = Date.now();
      st.ready = s.readyAt;
      const secs = Math.round((s.readyAt - s.startedAt) / 1000);
      if (secs >= 8) notify(`${s.name} 已就绪`, `用时 ${secs} 秒`);
      save();
    }
    next.set(s.id, st);
    rotate(s, st);
  }
  const changed = JSON.stringify([...next]) !== JSON.stringify([...statuses]);
  statuses = next;
  checkedAt = Date.now();
  if (changed) push({ type: 'services' });
  return changed;
}

// 页面开着、或者有服务正在启动时，每 3 秒查一次
setInterval(() => {
  const busy = [...statuses.values()].some((st) => st.state === 'starting' || st.state === 'queued');
  if (watching() || busy) refresh();
}, 3000);

export async function list() {
  if (Date.now() - checkedAt > 1500) await refresh();
  return services.map((s) => ({ ...s, status: statuses.get(s.id) || { state: 'stopped' } }));
}

export function upsert(fields, id) {
  const s = find(id);
  if (s) Object.assign(s, fields);
  else services.push({ id: Date.now().toString(36), ...fields, pid: null, exit: null });
  save();
  return refresh();
}

export async function remove(s) {
  await stop(s);
  services = services.filter((x) => x !== s);
  save();
  await refresh();
}

export async function start(s) {
  const ports = await listenMap();
  if (alive(s.pid)) return;
  if (s.port && ports.has(s.port)) throw new Error(`端口 ${s.port} 已被进程 ${ports.get(s.port)} 占用`);
  const log = logFile(s);
  writeFileSync(log, '');
  // 追加模式写日志，日志被截短后进程会接着往末尾写
  const fd = openSync(log, 'a');
  // 用登录交互 shell 启动，带上终端里的 PATH（node、java、mvn 等）
  const child = spawn('/bin/zsh', ['-ilc', s.cmd], { cwd: s.cwd.replace(/^~/, HOME), detached: true, stdio: ['ignore', fd, fd], env: { ...process.env, FORCE_COLOR: '0' } });
  closeSync(fd);
  flag(s.id).queued = false;
  Object.assign(s, { pid: child.pid, exit: null, startedAt: Date.now(), readyAt: null });
  child.on('exit', (code, signal) => {
    if (s.pid !== child.pid) return;
    const f = flag(s.id);
    s.pid = null;
    s.exit = signal || code;
    if (!f.stopping && Date.now() - (f.stoppedAt || 0) > 15000 && !CLEAN_EXIT.includes(s.exit)) notify(`${s.name} 异常退出`, `退出码 ${s.exit}，点开工作台看日志`);
    f.stopping = false;
    save();
    refresh();
  });
  child.unref();
  save();
  await refresh();
}

export async function stop(s) {
  const st = statuses.get(s.id) || compute(s, await listenMap(), await processTree());
  flag(s.id).queued = false;
  if (!st.pid) return refresh();
  const f = flag(s.id);
  f.stopping = true;
  await refresh();
  const target = st.owned ? -st.pid : st.pid;
  process.kill(target, 'SIGTERM');
  setTimeout(() => alive(st.pid) && process.kill(target, 'SIGKILL'), 8000);
  for (let i = 0; i < 90 && alive(st.pid); i++) await sleep(100);
  // 工作台重启前启动的进程收不到退出事件，这里直接清掉停止中的标记
  f.stopping = false;
  f.stoppedAt = Date.now();
  await refresh();
}

export async function restart(s) {
  await stop(s);
  await start(s);
}

// 按列表顺序依次启动：有端口的等端口通了再启动下一个
export async function startAll(group) {
  await refresh();
  const todo = group.filter((s) => !['running', 'starting'].includes(statuses.get(s.id)?.state));
  if (!todo.length) return;
  todo.forEach((s) => (flag(s.id).queued = true));
  await refresh();
  (async () => {
    for (const [i, s] of todo.entries()) {
      try {
        await start(s);
      } catch (e) {
        notify(`${s.name} 启动失败`, e.message);
        todo.slice(i).forEach((x) => (flag(x.id).queued = false));
        return refresh();
      }
      if (!s.port) continue;
      const deadline = Date.now() + 180_000;
      while (statuses.get(s.id)?.state === 'starting' && Date.now() < deadline) {
        await sleep(1000);
        await refresh();
      }
      if (statuses.get(s.id)?.state !== 'running') {
        notify(`${s.name} 没有启动成功`, '后面的服务没有继续启动');
        todo.slice(i + 1).forEach((x) => (flag(x.id).queued = false));
        return refresh();
      }
    }
    if (todo.length > 1) notify('全部服务已就绪', todo.map((s) => s.name).join('、'));
  })();
}

export async function stopAll(group) {
  group.forEach((s) => (flag(s.id).queued = false));
  await Promise.all([...group].reverse().map(stop));
}

// ---------- 日志 ----------
function readRange(path, from, to) {
  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(to - from);
  readSync(fd, buf, 0, buf.length, from);
  closeSync(fd);
  return buf;
}

const clean = (buf) => buf.toString('utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r(?!\n)/g, '\n');

// 日志超过 20MB 时只保留最后 2MB
function rotate(s, st) {
  if (!st.owned) return;
  const path = logFile(s);
  const size = existsSync(path) ? statSync(path).size : 0;
  if (size <= LOG_MAX) return;
  const buf = readRange(path, size - LOG_KEEP, size);
  writeFileSync(path, buf.subarray(buf.indexOf(10) + 1));
}

// 实时推送日志：先发最后一段，之后文件变长就发新增的完整行
export function streamLog(req, res, s) {
  const path = logFile(s);
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  let pos = 0;
  const reset = () => {
    const size = existsSync(path) ? statSync(path).size : 0;
    let buf = size ? readRange(path, Math.max(0, size - 300_000), size) : Buffer.alloc(0);
    if (size > 300_000) buf = buf.subarray(buf.indexOf(10) + 1);
    const end = buf.lastIndexOf(10) + 1;
    pos = size - (buf.length - end);
    send({ reset: true, text: clean(buf.subarray(0, end)), exists: existsSync(path) });
  };
  const onChange = (cur) => {
    if (cur.size < pos) return reset();
    if (cur.size === pos) return;
    const buf = readRange(path, pos, cur.size);
    const end = buf.lastIndexOf(10) + 1 || (buf.length > 65536 ? buf.length : 0);
    if (!end) return;
    pos += end;
    send({ text: clean(buf.subarray(0, end)) });
  };
  reset();
  watchFile(path, { interval: 300 }, onChange);
  req.on('close', () => unwatchFile(path, onChange));
}
