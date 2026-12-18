// 开发服务：增删改、构建和启动、停止、判断状态
import { spawn } from 'node:child_process';
import { closeSync, existsSync, rmSync } from 'node:fs';
import { uptime } from 'node:os';
import { SERVICES_FILE, expandHome, readJson, within, writeJson } from './config.mjs';
import { push, watching } from './events.mjs';
import { clearLog, logFile, logNote, openLog, rotate } from './logs.mjs';
import { listenMap, notify, processTree } from './system.mjs';

// 被信号结束时，shell 会以 128+信号值退出（130 INT、137 KILL、143 TERM）
const CLEAN_EXIT = [0, 'SIGTERM', 'SIGKILL', 'SIGINT', 'SIGHUP', 130, 137, 143];
const READY_TIMEOUT = 180_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let services = readJson(SERVICES_FILE, []);
const save = () => writeJson(SERVICES_FILE, services);
// 电脑重启后进程号会被别的进程用上，开机之前记下的一律作废
const bootedAt = Date.now() - uptime() * 1000;
for (const s of services) if (s.pid && s.startedAt < bootedAt) s.pid = null;

const marks = new Map();   // 服务 id → 只在内存里的标记 { queued, stopping, stoppedAt }
const mark = (id) => marks.get(id) || marks.set(id, {}).get(id);
let statuses = new Map();  // 服务 id → 最近一次算出的状态
let checkedAt = 0;

export const find = (id) => services.find((s) => s.id === id);
const stateOf = (s) => statuses.get(s.id)?.state;
const inProject = (project) => services.filter((s) => within(project, s.cwd));

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// 服务进程连同它的子进程实际在监听的端口
function ownPorts(pid, ports, tree) {
  const mine = new Set([pid]);
  for (const p of mine) for (const child of tree.get(p) || []) mine.add(child);
  return [...ports].filter(([, owner]) => mine.has(owner)).map(([port]) => port).sort((a, b) => a - b);
}

function compute(s, ports, tree) {
  const m = mark(s.id);
  if (alive(s.pid)) {
    if (m.stopping) return { state: 'stopping', pid: s.pid, owned: true };
    if (s.building) return { state: 'building', pid: s.pid, owned: true, since: s.startedAt };
    const own = ownPorts(s.pid, ports, tree);
    const base = { pid: s.pid, owned: true, since: s.startedAt, ports: own };
    // 配了端口的服务，要等到开始监听才算就绪
    if (s.port && !own.length && !ports.has(s.port)) return { state: 'starting', ...base };
    // 在监听但不是配置的那个端口：算就绪，同时提示端口不对
    return { state: 'running', ...base, ready: s.readyAt, wrongPort: Boolean(s.port && own.length && !own.includes(s.port)) };
  }
  // 不是从工作台启动的，但配置的端口上有进程在监听
  const outsider = s.port && ports.get(s.port);
  if (outsider) return { state: 'running', pid: outsider, owned: false };
  if (m.queued) return { state: 'queued' };
  if (s.exit == null || CLEAN_EXIT.includes(s.exit)) return { state: 'stopped' };
  return { state: 'failed', buildFailed: s.buildFailed };
}

// 查一次端口和进程，算出所有服务的状态，有变化就推给页面
async function check() {
  const [ports, tree] = await Promise.all([listenMap(), processTree()]);
  const next = new Map();
  for (const s of services) {
    const st = compute(s, ports, tree);
    if (stateOf(s) === 'starting' && st.state === 'running' && st.owned) {
      s.readyAt = st.ready = Date.now();
      const seconds = Math.round((s.readyAt - s.startedAt) / 1000);
      if (seconds >= 8) notify(`${s.name} 已就绪`, `用时 ${seconds} 秒`);
      save();
    }
    next.set(s.id, st);
    if (st.owned) rotate(s.id);
  }
  const changed = JSON.stringify([...next]) !== JSON.stringify([...statuses]);
  statuses = next;
  checkedAt = Date.now();
  if (changed) push({ type: 'services' });
}

// 一次只跑一个检查，排着队来：每次调用拿到的都是调用之后的最新状态
let queue = Promise.resolve();
export const refresh = () => (queue = queue.then(check, check));

// 页面开着、或者有服务正在启动时，每 3 秒查一次
setInterval(() => {
  const busy = services.some((s) => ['building', 'starting', 'queued'].includes(stateOf(s)));
  if (services.length && (watching() || busy)) refresh();
}, 3000);

export async function list() {
  if (Date.now() - checkedAt > 1500) await refresh();
  return services.map((s) => ({ ...s, url: s.port ? `http://localhost:${s.port}` : '', status: statuses.get(s.id) || { state: 'stopped' } }));
}

// build：可选的构建命令，每次启动前先运行
export async function upsert({ id, name, cwd, cmd, build, port }) {
  const fields = { name, cwd: expandHome(cwd), cmd, build, port: Number(port) || null };
  const s = find(id) || { id: Date.now().toString(36), pid: null, exit: null };
  if (!find(id)) services.push(s);
  Object.assign(s, fields);
  save();
  await refresh();
  return s;
}

export async function remove(s) {
  await stop(s);
  services = services.filter((x) => x !== s);
  save();
  rmSync(logFile(s.id), { force: true });
  await refresh();
}

// 调整顺序（也就是“全部启动”的先后）：ids 是一个项目里的服务按新顺序排好的 id
export function reorder(ids) {
  const moved = ids.map(find);
  const slots = services.map((s, i) => (ids.includes(s.id) ? i : -1)).filter((i) => i >= 0);
  slots.forEach((slot, i) => (services[slot] = moved[i]));
  save();
  push({ type: 'services' });
}

// 起一个进程跑构建命令或启动命令，输出接在日志后面。构建成功接着启动，失败就停在这里
function spawnPhase(s, cwd, building) {
  const command = building ? s.build : s.cmd;
  if (s.build) logNote(s.id, `$ ${command}`);
  const fd = openLog(s.id);
  // 用登录交互 shell 启动，带上终端里的 PATH（node、java、mvn 等）；detached 让它自成一个进程组，停止时连子进程一起结束
  const child = spawn('/bin/zsh', ['-ilc', command], { cwd, detached: true, stdio: ['ignore', fd, fd], env: { ...process.env, FORCE_COLOR: '0' } });
  closeSync(fd);
  Object.assign(s, { pid: child.pid, exit: null, startedAt: Date.now(), readyAt: null, building, buildFailed: false });
  child.on('exit', (code, signal) => {
    if (s.pid !== child.pid) return;   // 已经被新的一次启动取代
    const m = mark(s.id);
    Object.assign(s, { pid: null, exit: signal || code, building: false });
    if (building && code === 0 && !m.stopping) spawnPhase(s, cwd, false);
    else {
      const expected = m.stopping || Date.now() - (m.stoppedAt || 0) < 15_000 || CLEAN_EXIT.includes(s.exit);
      s.buildFailed = building && !expected;
      if (!expected) notify(`${s.name} ${building ? '构建失败' : '异常退出'}`, `退出码 ${s.exit}，点开工作台看日志`);
    }
    save();
    refresh();
  });
  child.unref();
}

export async function start(s) {
  if (alive(s.pid)) return;
  const cwd = expandHome(s.cwd);
  if (!existsSync(cwd)) throw new Error(`目录不存在：${cwd}`);
  const ports = await listenMap();
  if (s.port && ports.has(s.port)) throw new Error(`端口 ${s.port} 已被进程 ${ports.get(s.port)} 占用`);
  clearLog(s.id);
  mark(s.id).queued = false;
  spawnPhase(s, cwd, Boolean(s.build));
  save();
  await refresh();
}

export async function stop(s) {
  const m = mark(s.id);
  m.queued = false;
  await refresh();
  const { pid, owned } = statuses.get(s.id);
  if (!pid) return;
  m.stopping = true;
  await refresh();
  // 自己启动的连同子进程一起结束（整个进程组），外部启动的只结束它自己
  const target = owned ? -pid : pid;
  process.kill(target, 'SIGTERM');
  // 最多等 10 秒，8 秒还没退出就强制结束
  for (let i = 0; i < 100 && alive(pid); i++) {
    if (i === 80) process.kill(target, 'SIGKILL');
    await sleep(100);
  }
  // 工作台重启前启动的进程收不到退出事件，标记在这里清
  Object.assign(m, { stopping: false, stoppedAt: Date.now() });
  await refresh();
}

export async function restart(s) {
  await stop(s);
  await start(s);
}

// 按列表顺序依次启动：等构建完成、有端口的再等端口通了，才启动下一个。排好队就返回，进度通过状态看
export async function startAll(project) {
  await refresh();
  const todo = inProject(project).filter((s) => !['running', 'starting'].includes(stateOf(s)));
  todo.forEach((s) => (mark(s.id).queued = true));
  await refresh();
  launch(todo);
}

async function launch(todo) {
  const giveUp = (rest, title, message) => {
    notify(title, message);
    rest.forEach((s) => (mark(s.id).queued = false));
    return refresh();
  };
  for (const [i, s] of todo.entries()) {
    if (!mark(s.id).queued) return;   // 中途点了“全部停止”
    try {
      await start(s);
    } catch (e) {
      return giveUp(todo.slice(i), `${s.name} 启动失败`, e.message);
    }
    while (stateOf(s) === 'building') {
      await sleep(1000);
      await refresh();
    }
    if (stateOf(s) === 'failed') return giveUp(todo.slice(i + 1), `${s.name} 没有启动成功`, '后面的服务没有继续启动');
    if (!s.port) continue;
    const deadline = Date.now() + READY_TIMEOUT;
    while (stateOf(s) === 'starting' && Date.now() < deadline) {
      await sleep(1000);
      await refresh();
    }
    if (stateOf(s) !== 'running') return giveUp(todo.slice(i + 1), `${s.name} 没有启动成功`, '后面的服务没有继续启动');
  }
  if (todo.length > 1) notify('全部服务已就绪', todo.map((s) => s.name).join('、'));
}

export async function stopAll(project) {
  const group = inProject(project);
  group.forEach((s) => (mark(s.id).queued = false));
  await Promise.all(group.reverse().map(stop));
}
