#!/usr/bin/env node
// 本地工作台的命令行：通过工作台启动、停止服务和看日志，和网页里看到的是同一份
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { CONFIG, within } from '../src/config.mjs';

const HELP = `用法：devdesk <命令> [参数]

  ls                      列出当前项目的服务（不在项目目录里时列出全部）
  start <服务>            启动并等它就绪（配了构建命令的先构建）
  stop <服务>             停止
  restart <服务>          重启并等它就绪（配了构建命令的先构建）
  up                      当前项目的服务按顺序全部启动，等全部就绪
  down                    当前项目的服务全部停止
  logs <服务> [-n 行数] [--errors] [-f]
                          看日志；--errors 只看错误，-f 持续输出
  add <名称> --cmd <启动命令> [--build 构建命令] [--port 端口] [--cwd 目录]
                          添加服务，目录默认是当前目录；构建命令在每次启动前先运行
  project [目录]          把目录添加为项目，默认是当前目录
  open [文件]             在浏览器里打开工作台；带文件时直接打开它的预览

<服务> 可以写名称、名称的一部分或 id。`;

const ORIGIN = `http://localhost:${CONFIG.port}`;
const ERROR_LINE = /\b(ERROR|FATAL|Caused by|failed)\b|Exception\b|Error:|^\s+at\s/;
const LABEL = { running: '运行中', building: '构建中', starting: '启动中', queued: '排队中', stopping: '正在停止', stopped: '已停止', failed: '异常退出' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fail(message) {
  console.error(message);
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

const [cmd, ...args] = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

// 当前目录所在的项目；在项目里时只看这个项目的服务
const cwd = process.cwd();
const project = (await call('/api/projects')).map((p) => p.path).filter((p) => within(p, cwd)).sort((a, b) => b.length - a.length)[0];
const services = async () => (await call('/api/services')).filter((s) => !project || within(project, s.cwd));

async function pick(query) {
  if (!query) fail('要写服务名，例如 devdesk start 后端');
  const all = await services();
  const exact = all.filter((s) => s.id === query || s.name === query);
  const hit = exact.length ? exact : all.filter((s) => s.name.toLowerCase().includes(query.toLowerCase()));
  if (hit.length === 1) return hit[0];
  if (!hit.length) fail(`没有叫「${query}」的服务。现有：${all.map((s) => s.name).join('、') || '无'}`);
  fail(`「${query}」对应多个服务：${hit.map((s) => s.name).join('、')}，写全一点`);
}

function line(s) {
  const st = s.status;
  const extra = [
    s.port && `:${s.port}`,
    st.pid && `进程 ${st.pid}${st.owned ? '' : '（外部启动）'}`,
    st.state === 'failed' && `${st.buildFailed ? '构建失败，' : ''}退出码 ${s.exit}`,
    st.wrongPort && `注意：实际在 ${st.ports.join('、')} 端口`,
  ].filter(Boolean).join('  ');
  return `${LABEL[st.state].padEnd(5, '　')}  ${s.name}  ${extra}`;
}

// 读日志：先打出最后 n 行；follow 时接着输出新增的行
async function readLog(s, { n = 40, errors = false, follow = false } = {}) {
  const res = await fetch(`${ORIGIN}/api/services/log?id=${s.id}`);
  const decoder = new TextDecoder();
  let buf = '';
  let first = true;
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = buf.indexOf('\n\n')) >= 0) {
      const message = buf.slice(0, end);
      buf = buf.slice(end + 2);
      if (!message.startsWith('data: ')) continue;
      let lines = JSON.parse(message.slice(6)).text.replace(/\n$/, '').split('\n').filter((l) => l && (!errors || ERROR_LINE.test(l)));
      if (first) lines = lines.slice(-n);
      if (lines.length) console.log(lines.join('\n'));
      else if (first) console.log(s.status.pid && !s.status.owned ? '（这个服务不是从工作台启动的，看不到输出；restart 后由工作台接管）' : '（没有输出）');
      first = false;
      if (!follow) return;
    }
  }
}

// 等服务就绪：有端口的等端口通，没有端口的等进程起来
async function waitReady(ids, timeout = 180_000) {
  let deadline = Date.now() + timeout;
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
    // 构建花多久不好说，不算在等待时间里
    if (all.some((s) => s.status.state === 'building')) deadline = Date.now() + timeout;
    if (Date.now() > deadline) fail(`等了 ${timeout / 1000} 秒还没就绪，用 devdesk logs 看看`);
    await sleep(1000);
  }
}

// 启动或重启一个服务，等它就绪后打出访问地址
async function launch(s, action) {
  await call(`/api/services/${action}?id=${s.id}`, 'POST');
  const [ready] = await waitReady([s.id]);
  if (ready.url) console.log(ready.url);
}

const commands = {
  async ls() {
    const all = await services();
    if (project) console.log(`项目 ${project}\n`);
    console.log(all.map(line).join('\n') || '没有服务，用 devdesk add 添加');
  },
  async start() {
    const s = await pick(args[0]);
    if (['running', 'building', 'starting'].includes(s.status.state)) return console.log(line(s));
    await launch(s, 'start');
  },
  async restart() {
    await launch(await pick(args[0]), 'restart');
  },
  async stop() {
    const s = await pick(args[0]);
    await call(`/api/services/stop?id=${s.id}`, 'POST');
    console.log(`已停止 ${s.name}`);
  },
  async up() {
    const all = await group();
    await call(`/api/services/start-all?project=${encodeURIComponent(project)}`, 'POST');
    await waitReady(all.map((s) => s.id), 600_000);
  },
  async down() {
    const all = await group();
    await call(`/api/services/stop-all?project=${encodeURIComponent(project)}`, 'POST');
    console.log(`已全部停止：${all.map((s) => s.name).join('、')}`);
  },
  async logs() {
    const s = await pick(args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '-n'));
    await readLog(s, { n: Number(option('-n')) || 40, errors: args.includes('--errors'), follow: args.includes('-f') });
  },
  async add() {
    const name = args[0];
    const command = option('--cmd');
    if (!name || name.startsWith('-') || !command) fail('用法：devdesk add <名称> --cmd <启动命令> [--build 构建命令] [--port 端口] [--cwd 目录]');
    const dir = resolve(option('--cwd') || cwd);
    await call('/api/services', 'POST', { name, cmd: command, build: option('--build'), port: option('--port'), cwd: dir });
    console.log(`已添加 ${name}（${dir}）`);
  },
  async project() {
    const dir = resolve(args[0] || cwd);
    await call('/api/projects', 'POST', { path: dir });
    console.log(`已添加项目 ${dir}`);
  },
  open() {
    execFileSync('open', [args[0] ? `${ORIGIN}/#/doc/${encodeURIComponent(resolve(args[0]))}` : ORIGIN]);
  },
};

// up 和 down 针对整个项目的服务
async function group() {
  if (!project) fail('要在某个项目目录里运行（工作台里添加过的项目）');
  const all = await services();
  if (!all.length) fail('这个项目还没有服务，用 devdesk add 添加');
  return all;
}

if (!cmd || ['help', '-h', '--help'].includes(cmd)) console.log(HELP);
else if (commands[cmd]) await commands[cmd]();
else fail(`不认识的命令：${cmd}\n\n${HELP}`);
process.exit(0);
