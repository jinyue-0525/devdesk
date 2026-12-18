// 与 macOS 打交道：执行命令、通知、选文件夹、用其他应用打开、查端口
import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { CONFIG, HOME, within } from './config.mjs';

const exec = promisify(execFile);
export const run = (cmd, args) => exec(cmd, args, { maxBuffer: 64 * 1024 * 1024 }).then((r) => r.stdout);
// 输出不当文字解码，原样拿到（图片这类二进制内容）
export const runRaw = (cmd, args) => exec(cmd, args, { maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' }).then((r) => r.stdout);
// 命令失败时当作没有输出
export const tryRun = (cmd, args) => run(cmd, args).catch(() => '');

function detached(cmd, args) {
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
}

export function notify(title, message) {
  tryRun('osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', title, message]);
}

export async function pickFolder() {
  const out = await tryRun('osascript', ['-e', 'tell me to activate', '-e', 'POSIX path of (choose folder with prompt "选择项目文件夹")']);
  return out.trim().replace(/\/$/, '') || null;
}

// ---------- 编辑器 ----------
const EDITORS = ['CotEditor', 'IntelliJ IDEA', 'IntelliJ IDEA CE', 'WebStorm', 'Visual Studio Code', 'Cursor', 'Zed', 'Sublime Text', 'Typora', 'Obsidian', 'Kimi Code', 'TextEdit'];

function appPath(name) {
  return ['/Applications', join(HOME, 'Applications'), '/System/Applications'].map((dir) => join(dir, `${name}.app`)).find((app) => existsSync(join(app, 'Contents')));
}

export function editors() {
  return EDITORS.filter(appPath).map((name) => ({ name, current: name === CONFIG.editor }));
}

// 打开文件并跳到指定行；各家编辑器传行号的方式不一样
export function openInEditor(path, line = 1) {
  const app = appPath(CONFIG.editor);
  if (!app) return detached('open', [path]);
  const cot = join(app, 'Contents/SharedSupport/bin/cot');
  const code = join(app, 'Contents/Resources/app/bin/code');
  const bin = join(app, 'Contents/MacOS');
  if (existsSync(cot)) return detached(cot, ['--goto', `${path}:${line}`]);
  if (existsSync(code)) return detached(code, ['-g', `${path}:${line}`]);
  if (readdirSync(bin).some((f) => /^(idea|webstorm|pycharm|goland)$/.test(f))) return detached('open', ['-na', app, '--args', '--line', String(line), path]);
  detached('open', ['-a', app, path]);
}

export function openWith(path, how) {
  if (how === 'drawio') return detached('open', ['-a', 'draw.io', path]);
  if (how === 'reveal') return detached('open', ['-R', path]);
  detached('open', [path]);
}

// ---------- 进程和端口 ----------
// lsof -F 的输出：p 开头是进程号，n 开头是它的一条记录
function* lsofRecords(out) {
  let pid;
  for (const line of out.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n') yield [pid, line.slice(1)];
  }
}

// 所有在监听的 TCP 端口：端口 → 进程号
export async function listenMap() {
  const map = new Map();
  for (const [pid, addr] of lsofRecords(await tryRun('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']))) map.set(Number(addr.split(':').pop()), pid);
  return map;
}

// 进程树：父进程号 → 子进程号列表
export async function processTree() {
  const tree = new Map();
  for (const line of (await tryRun('ps', ['-A', '-o', 'pid=,ppid='])).split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (!pid) continue;
    if (!tree.has(ppid)) tree.set(ppid, []);
    tree.get(ppid).push(pid);
  }
  return tree;
}

// 正在监听端口、工作目录在用户目录下的进程（添加服务时用来一键填入）
export async function listening() {
  const byPid = new Map();
  for (const [port, pid] of await listenMap()) {
    if (!byPid.has(pid)) byPid.set(pid, []);
    byPid.get(pid).push(port);
  }
  if (!byPid.size) return [];
  const pids = [...byPid.keys()].join(',');
  const [ps, cwds] = await Promise.all([tryRun('ps', ['-o', 'pid=,command=', '-p', pids]), tryRun('lsof', ['-a', '-p', pids, '-d', 'cwd', '-Fpn'])]);
  const cmds = new Map(ps.split('\n').map((line) => line.match(/^\s*(\d+)\s+(.*)$/)).filter(Boolean).map((m) => [Number(m[1]), m[2].trim()]));
  const dirs = new Map(lsofRecords(cwds));
  return [...byPid]
    .map(([pid, ports]) => ({ pid, ports: ports.sort((a, b) => a - b), cmd: cmds.get(pid) || '', cwd: dirs.get(pid) || '' }))
    .filter((p) => within(HOME, p.cwd) && !within(join(HOME, 'Library'), p.cwd) && !/^(\S*\/)?claude(\s|$)/.test(p.cmd));
}
