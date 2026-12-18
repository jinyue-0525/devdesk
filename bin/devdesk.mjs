#!/usr/bin/env node
// 本地工作台的命令行：通过工作台启动、停止服务和看日志，和网页里看到的是同一份
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HELP = `用法：devdesk <命令> [参数]

  ls                      列出当前项目的服务（不在项目目录里时列出全部）
  start <服务>            启动并等它就绪
  stop <服务>             停止
  restart <服务>          重启并等它就绪
  up                      当前项目的服务按顺序全部启动，等全部就绪
  down                    当前项目的服务全部停止
  logs <服务> [-n 行数] [--errors] [-f]
                          看日志；--errors 只看错误，-f 持续输出
  add <名称> --cmd <启动命令> [--port 端口] [--cwd 目录]
                          添加服务，目录默认是当前目录

<服务> 可以写名称、名称的一部分或 id。`;

const BASE = dirname(dirname(realpathSync(fileURLToPath(import.meta.url))));
const CONFIG_FILE = join(BASE, 'config.json');
const PORT = existsSync(CONFIG_FILE) ? JSON.parse(readFileSync(CONFIG_FILE, 'utf8')).port : 5899;
const ORIGIN = `http://localhost:${PORT}`;
const ERR = /\b(ERROR|FATAL|Caused by|failed)\b|Exception\b|Error:|^\s+at\s/;
const LABEL = { running: '运行中', starting: '启动中', queued: '排队中', stopping: '正在停止', stopped: '已停止', failed: '异常退出' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

async function call(path, method = 'GET', body) {
  const res = await fetch(ORIGIN + path, {
    method,
    headers: { Origin: ORIGIN, 'X-Devdesk': '1', 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  }).catch(() => fail(`连不上本地工作台（${ORIGIN}），先运行 launchctl kickstart -k gui/$(id -u)/local.devdesk`));
  const data = await res.json();
  if (data?.error) fail(data.error);
  return data;
}

// 当前目录所在的项目
const cwd = process.cwd();
const projects = await call('/api/projects');
const project = projects.map((p) => p.path).filter((p) => cwd === p || cwd.startsWith(p + sep)).sort((a, b) => b.length - a.length)[0];
const inScope = (s) => !project || s.cwd === project || s.cwd.startsWith(project + sep);

async function services() {
  return (await call('/api/services')).filter(inScope);
}

async function pick(query) {
  if (!query) fail('要写服务名，例如 devdesk start 后端');
  const all = await services();
  const exact = all.filter((s) => s.id === query || s.name === query);
  const loose = all.filter((s) => s.name.toLowerCase().includes(query.toLowerCase()));
  const hit = exact.length ? exact : loose;
  if (hit.length === 1) return hit[0];
  if (!hit.length) fail(`没有叫「${query}」的服务。现有：${all.map((s) => s.name).join('、') || '无'}`);
  fail(`「${query}」对应多个服务：${hit.map((s) => s.name).join('、')}，写全一点`);
}

function line(s) {
  const st = s.status;
  const extra = [
    s.port && `:${s.port}`,
    st.pid && `进程 ${st.pid}${st.owned ? '' : '（外部启动）'}`,
    st.state === 'failed' && `退出码 ${s.exit}`,
    st.wrongPort && `注意：实际在 ${st.ports.join('、')} 端口`,
  ].filter(Boolean).join('  ');
  return `${(LABEL[st.state] || st.state).padEnd(5, '　')}  ${s.name}  ${extra}`;
}

// 读日志：先取最后一段；follow 时持续输出新增的行
async function readLog(s, { n = 40, errors = false, follow = false } = {}) {
  const res = await fetch(`${ORIGIN}/api/services/log?id=${s.id}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let first = true;
  const print = (text) => {
    let lines = text.replace(/\n$/, '').split('\n').filter((l) => !errors || ERR.test(l));
    if (first) lines = lines.slice(-n);
    if (lines.length && lines.some(Boolean)) console.log(lines.join('\n'));
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (!chunk.startsWith('data: ')) continue;
      const d = JSON.parse(chunk.slice(6));
      if (first && !d.exists) console.log(s.status.pid && !s.status.owned ? '（这个服务不是从工作台启动的，看不到输出；restart 后由工作台接管）' : '（还没有输出）');
      else print(d.text);
      first = false;
      if (!follow) return reader.cancel();
    }
  }
}

// 等服务就绪：有端口的等端口通，没有端口的等进程起来
async function waitReady(ids, timeout = 180_000) {
  const deadline = Date.now() + timeout;
  const shown = new Map();
  for (;;) {
    const all = (await call('/api/services')).filter((s) => ids.includes(s.id));
    for (const s of all) {
      if (shown.get(s.id) !== s.status.state) console.log(line(s));
      shown.set(s.id, s.status.state);
    }
    const bad = all.find((s) => ['failed', 'stopped'].includes(s.status.state));
    if (bad) {
      console.log(`\n${bad.name} 没有启动成功，最后的日志：`);
      await readLog(bad, { n: 30 });
      process.exit(1);
    }
    if (all.every((s) => s.status.state === 'running')) return all;
    if (Date.now() > deadline) fail(`等了 ${timeout / 1000} 秒还没就绪，用 devdesk logs 看看`);
    await sleep(1000);
  }
}

const [cmd, ...args] = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help') {
  console.log(HELP);
} else if (cmd === 'ls') {
  const all = await services();
  if (project) console.log(`项目 ${project}\n`);
  console.log(all.map(line).join('\n') || '没有服务，用 devdesk add 添加');
} else if (cmd === 'start' || cmd === 'restart') {
  const s = await pick(args[0]);
  if (cmd === 'start' && ['running', 'starting'].includes(s.status.state)) {
    console.log(line(s));
  } else {
    await call(`/api/services/${cmd}?id=${s.id}`, 'POST');
    const [ok] = await waitReady([s.id]);
    if (ok.url) console.log(ok.url);
  }
} else if (cmd === 'stop') {
  const s = await pick(args[0]);
  await call(`/api/services/stop?id=${s.id}`, 'POST');
  console.log(`已停止 ${s.name}`);
} else if (cmd === 'up' || cmd === 'down') {
  if (!project) fail('要在某个项目目录里运行（工作台里添加过的项目）');
  const all = await services();
  if (!all.length) fail('这个项目还没有服务，用 devdesk add 添加');
  await call(`/api/services/${cmd === 'up' ? 'start-all' : 'stop-all'}?project=${encodeURIComponent(project)}`, 'POST');
  if (cmd === 'down') console.log(`已全部停止：${all.map((s) => s.name).join('、')}`);
  else await waitReady(all.map((s) => s.id), 600_000);
} else if (cmd === 'logs') {
  const s = await pick(args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '-n'));
  await readLog(s, { n: Number(flag('-n')) || 40, errors: args.includes('--errors'), follow: args.includes('-f') });
} else if (cmd === 'add') {
  const name = args[0];
  const command = flag('--cmd');
  if (!name || !command) fail('用法：devdesk add <名称> --cmd <启动命令> [--port 端口] [--cwd 目录]');
  const dir = resolve(flag('--cwd') || cwd);
  await call('/api/services', 'POST', { name, cmd: command, port: flag('--port'), cwd: dir });
  console.log(`已添加 ${name}（${dir}）`);
} else {
  fail(`不认识的命令：${cmd}\n\n${HELP}`);
}
