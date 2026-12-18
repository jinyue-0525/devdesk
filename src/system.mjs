// 与 macOS 打交道：通知、选文件夹、用其他应用打开、查端口
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { CONFIG, HOME, run } from './config.mjs';

export function notify(title, message) {
  run('osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', title, message]).catch(() => {});
}

export async function pickFolder() {
  const { stdout } = await run('osascript', ['-e', 'tell me to activate', '-e', 'POSIX path of (choose folder with prompt "选择项目文件夹")']).catch(() => ({ stdout: '' }));
  return stdout.trim().replace(/\/$/, '') || null;
}

// ---------- 编辑器 ----------
const KNOWN = ['CotEditor', 'IntelliJ IDEA', 'IntelliJ IDEA CE', 'WebStorm', 'Visual Studio Code', 'Cursor', 'Zed', 'Sublime Text', 'Typora', 'Obsidian', 'Kimi Code', 'TextEdit'];

function appPath(name) {
  return [join('/Applications', `${name}.app`), join(HOME, 'Applications', `${name}.app`), join('/System/Applications', `${name}.app`)]
    .find((p) => existsSync(join(p, 'Contents')));
}

export function editors() {
  return KNOWN.filter((name) => appPath(name)).map((name) => ({ name, current: name === CONFIG.editor }));
}

function detached(cmd, args) {
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
}

export function openInEditor(path, line) {
  const app = appPath(CONFIG.editor);
  if (!app) return detached('open', [path]);
  const cot = join(app, 'Contents/SharedSupport/bin/cot');
  const code = join(app, 'Contents/Resources/app/bin/code');
  const jetbrains = existsSync(join(app, 'Contents/MacOS')) && readdirSync(join(app, 'Contents/MacOS')).some((f) => /^(idea|webstorm|pycharm|goland)$/.test(f));
  if (existsSync(cot)) return detached(cot, ['--goto', `${path}:${line || 1}`]);
  if (existsSync(code)) return detached(code, ['-g', `${path}:${line || 1}`]);
  if (jetbrains) return detached('open', ['-na', app, '--args', '--line', String(line || 1), path]);
  detached('open', ['-a', app, path]);
}

export function openWith(path, how) {
  if (how === 'drawio') return detached('open', ['-a', appPath('draw.io') || 'draw.io', path]);
  if (how === 'reveal') return detached('open', ['-R', path]);
  detached('open', [path]);
}

// ---------- 端口 ----------
// 所有在监听的 TCP 端口：端口 → 进程号
export async function listenMap() {
  const { stdout } = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']).catch(() => ({ stdout: '' }));
  const map = new Map();
  let pid;
  for (const line of stdout.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n') map.set(Number(line.split(':').pop()), pid);
  }
  return map;
}

// 进程树：父进程号 → 子进程号列表
export async function processTree() {
  const { stdout } = await run('ps', ['-A', '-o', 'pid=,ppid=']);
  const tree = new Map();
  for (const line of stdout.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (!pid) continue;
    if (!tree.has(ppid)) tree.set(ppid, []);
    tree.get(ppid).push(pid);
  }
  return tree;
}

// 本机正在监听端口、且目录在用户目录下的进程（用来快速添加服务）
export async function listening() {
  const ports = await listenMap();
  const byPid = new Map();
  for (const [port, pid] of ports) {
    if (!byPid.has(pid)) byPid.set(pid, []);
    byPid.get(pid).push(port);
  }
  if (!byPid.size) return [];
  const pids = [...byPid.keys()].join(',');
  const [{ stdout: ps }, { stdout: cwds }] = await Promise.all([
    run('ps', ['-o', 'pid=,command=', '-p', pids]).catch(() => ({ stdout: '' })),
    run('lsof', ['-a', '-p', pids, '-d', 'cwd', '-Fpn']).catch(() => ({ stdout: '' })),
  ]);
  const cmd = new Map();
  for (const line of ps.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(.*)$/);
    if (m) cmd.set(Number(m[1]), m[2].trim());
  }
  const cwd = new Map();
  let pid;
  for (const line of cwds.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n') cwd.set(pid, line.slice(1));
  }
  const out = [];
  for (const [p, list] of byPid) {
    const dir = cwd.get(p) || '';
    const c = cmd.get(p) || '';
    if (!dir.startsWith(HOME + sep) || dir.startsWith(join(HOME, 'Library')) || /^(\S*\/)?claude(\s|$)/.test(c)) continue;
    out.push({ pid: p, ports: list.sort((a, b) => a - b), cmd: c, cwd: dir });
  }
  return out;
}
