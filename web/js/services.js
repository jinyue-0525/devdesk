// 服务：列表、详情、实时日志、添加编辑
import { show } from './main.js';
import { S, inProject, svcHash } from './state.js';
import { $, api, confirmBox, duration, esc, escRe, home, ic, post, toast } from './ui.js';

const STATE = {
  running: ['运行中', 'ok'], starting: ['启动中', 'info'], queued: ['排队中', ''], stopping: ['正在停止', 'warn'], stopped: ['已停止', ''], failed: ['异常退出', 'bad'],
};
const busy = (st) => ['running', 'starting', 'stopping'].includes(st);

export async function loadServices(draw = true) {
  S.services = (await api('/api/services')).filter((s) => inProject(s.cwd));
  if (!draw) return;
  drawServices();
  if (S.view?.type === 'svc') drawServiceHead();
}

export function drawServices() {
  $('svc-count').textContent = S.services.length;
  const anyUp = S.services.some((s) => busy(s.status.state));
  $('start-all').style.display = S.services.length > 1 ? '' : 'none';
  $('stop-all').style.display = S.services.length > 1 && anyUp ? '' : 'none';
  $('svc-list').innerHTML =
    S.services.map((s) => {
      const st = s.status.state;
      const on = S.view?.type === 'svc' && S.view.id === s.id;
      const sub = s.status.wrongPort ? `实际端口 ${s.status.ports.join('、')}` : st === 'starting' ? `启动中 ${duration(Date.now() - s.status.since)}` : st === 'queued' ? '排队等待启动' : st === 'failed' ? `异常退出 ${s.exit}` : s.port ? `localhost:${s.port}` : '';
      return `<a class="row svc-row${on ? ' on' : ''}" href="${svcHash(s.id)}">
        <span class="status ${st}"></span>
        <span class="n"><b class="ell">${esc(s.name)}</b>${sub ? `<span class="port mono">${esc(sub)}</span>` : ''}</span>
        <button class="ibtn ${busy(st) ? 'halt' : 'go'}" data-a="${busy(st) ? 'stop' : 'start'}" data-id="${s.id}" title="${busy(st) ? '停止' : '启动'}">${ic(busy(st) ? 'square' : 'play')}</button>
      </a>`;
    }).join('') || `<a class="none" href="#new">${ic('plus')}添加这个项目的服务</a>`;
}

// 启动中的服务每秒刷新一下计时
setInterval(() => {
  if (!S.services.some((s) => s.status.state === 'starting')) return;
  drawServices();
  if (S.view?.type === 'svc') drawServiceHead();
}, 1000);

$('start-all').addEventListener('click', async () => {
  await post(`/api/services/start-all?project=${encodeURIComponent(S.project)}`);
  toast('按顺序启动中，前一个就绪后再启动下一个');
  loadServices();
});
$('stop-all').addEventListener('click', async () => {
  if (S.services.some((s) => busy(s.status.state) && !s.status.owned)
    && !(await confirmBox('全部停止？', '其中有不是从工作台启动的进程，也会一起结束。', '全部停止'))) return;
  await post(`/api/services/stop-all?project=${encodeURIComponent(S.project)}`);
  toast('已全部停止');
  loadServices();
});

// ---------------- 详情 ----------------
let logSource = null;
let lines = [];
let errorsOnly = false;
let filter = '';
let autoScroll = true;
const MAX_LINES = 5000;
const LIB = /^(java|javax|jdk|sun|com\.sun|org\.springframework|org\.apache|org\.hibernate|com\.zaxxer|io\.netty|reactor|kotlin|org\.mybatis|com\.baomidou|cn\.dev33|com\.alibaba|io\.undertow|org\.junit)\./;

export function stopLog() {
  logSource?.close();
  logSource = null;
}

export function showService(id) {
  const s = S.services.find((x) => x.id === id);
  if (!s) {
    history.replaceState(null, '', location.pathname);
    return show();
  }
  document.title = `${s.name} · 本地工作台`;
  $('content').innerHTML = `<div class="svc enter"><div class="cards" id="svc-cards"></div>
    <div class="term"><header><span class="lights"><i></i><i></i><i></i></span>${ic('square-terminal')}<span>输出</span><span class="meta" id="log-meta"></span><span class="grow"></span>
      <label class="filter">${ic('search', 'xs')}<input id="log-q" placeholder="过滤日志" value="${esc(filter)}"></label>
      <button class="tg${errorsOnly ? ' on' : ''}" id="log-err">只看错误</button>
      <button class="ibtn${autoScroll ? ' on' : ''}" id="log-follow" title="自动滚到底部">${ic('arrow-down-to-line')}</button>
      <button class="ibtn" id="log-clear" title="清屏">${ic('eraser')}</button></header><pre id="svc-log"></pre></div></div>`;
  drawServiceHead();
  const pre = $('svc-log');
  $('log-q').addEventListener('input', (e) => {
    filter = e.target.value.trim();
    drawLog();
  });
  $('log-err').addEventListener('click', (e) => {
    errorsOnly = !errorsOnly;
    e.currentTarget.classList.toggle('on', errorsOnly);
    drawLog();
  });
  $('log-follow').addEventListener('click', (e) => {
    autoScroll = !autoScroll;
    e.currentTarget.classList.toggle('on', autoScroll);
    if (autoScroll) pre.scrollTop = pre.scrollHeight;
  });
  $('log-clear').addEventListener('click', () => {
    lines = [];
    drawLog();
  });
  pre.addEventListener('click', openSource);

  lines = [];
  logSource = new EventSource(`/api/services/log?id=${id}`);
  logSource.onmessage = (e) => {
    const d = JSON.parse(e.data);
    const add = d.text ? d.text.replace(/\n$/, '').split('\n') : [];
    if (d.reset) {
      lines = add;
      if (!d.exists) {
        const cur = S.services.find((x) => x.id === id);
        pre.innerHTML = `<span class="hint">${cur?.status.pid && !cur.status.owned ? '这个服务不是从工作台启动的，看不到它的输出。点「重启」由工作台接管后就有日志了。' : '还没有输出。'}</span>`;
        return;
      }
      return drawLog();
    }
    lines.push(...add);
    const over = lines.length - MAX_LINES;
    if (over > 0) lines.splice(0, over);
    if (filter || errorsOnly) return drawLog();
    // 没有过滤时只追加新行，超出上限就从顶部删掉旧行
    pre.querySelector('.hint')?.remove();
    pre.insertAdjacentHTML('beforeend', add.map(lineHtml).join(''));
    for (let k = pre.childElementCount - MAX_LINES; k > 0; k--) pre.firstElementChild.remove();
    meta();
    if (autoScroll) pre.scrollTop = pre.scrollHeight;
  };
}

const isErr = (t) => /\b(ERROR|FATAL|Caused by|failed)\b|Exception\b|Error:|^\s+at\s/.test(t);
const isWarn = (t) => /\b(WARN|Warning)\b/.test(t);

function lineHtml(text) {
  let h = esc(text);
  // Java 栈帧，点了在编辑器里打开对应源码
  h = h.replace(/\bat ((?:[\w$]+\.)+)((?:[\w$]|&lt;|&gt;)+)\(([\w$]+\.(?:java|kt|groovy|scala)):(\d+)\)/g, (m, pkg, method, file, line) => {
    const cls = pkg.slice(0, -1);
    if (LIB.test(cls)) return m;
    return `at ${pkg}${method}(<span class="src" data-cls="${cls}" data-file="${file}" data-line="${line}">${file}:${line}</span>)`;
  });
  // 文件路径加行号，例如 /src/views/qc/index.vue:12:5
  h = h.replace(/((?:\/|\.{1,2}\/|src\/)[\w@.\/-]+\.(?:vue|tsx?|jsx?|mjs|java|kt|xml|ya?ml|json|css|scss|less|sql|properties)):(\d+)(?::\d+)?/g,
    (m, file, line) => `<span class="src" data-file="${file}" data-line="${line}">${m}</span>`);
  if (filter) h = h.replace(new RegExp(`(${escRe(esc(filter))})(?![^<]*>)`, 'gi'), '<mark>$1</mark>');
  const cls = isErr(text) ? 'err' : isWarn(text) ? 'warn' : '';
  return `<div${cls ? ` class="${cls}"` : ''}>${h || ' '}</div>`;
}

function meta() {
  const errs = lines.filter(isErr).length;
  $('log-meta').textContent = `${lines.length} 行${errs ? ` · ${errs} 行错误` : ''}`;
}

function drawLog() {
  const pre = $('svc-log');
  if (!pre) return;
  const q = filter.toLowerCase();
  const shown = lines.filter((t) => (!errorsOnly || isErr(t)) && (!q || t.toLowerCase().includes(q)));
  pre.innerHTML = shown.slice(-MAX_LINES).map(lineHtml).join('') || `<span class="hint">${lines.length ? '没有匹配的行' : '还没有输出。'}</span>`;
  meta();
  if (autoScroll) pre.scrollTop = pre.scrollHeight;
}

async function openSource(e) {
  const el = e.target.closest('.src');
  if (!el) return;
  const s = S.services.find((x) => x.id === S.view.id);
  const { cls, file, line } = el.dataset;
  try {
    const r = await post('/api/open-source', { project: S.project, cwd: s.cwd, cls, file, line: Number(line) });
    toast(`已在编辑器打开 ${r.path.split('/').pop()}:${line}`);
  } catch (err) {
    toast(err.message, 'bad');
  }
}

export function drawServiceHead() {
  const s = S.services.find((x) => x.id === S.view.id);
  if (!s || !$('svc-cards')) return;
  const st = s.status.state;
  const [label, pill] = STATE[st];
  $('bar').innerHTML = `<div class="crumb">${ic('server')}<b class="ell">${esc(s.name)}</b></div>
    <span class="pill ${pill}"><span class="status ${st}"></span>${label}${st === 'failed' ? ` ${esc(s.exit)}` : ''}${s.status.pid && !s.status.owned ? ' · 外部启动' : ''}</span>
    ${s.status.wrongPort ? `<span class="pill warn" title="配置的端口是 ${s.port}">${ic('triangle-alert', 'xs')}实际在 ${s.status.ports.join('、')} 端口</span>` : ''}
    ${busy(st)
      ? `<button class="btn" data-a="restart" data-id="${s.id}">${ic('rotate-cw')}重启</button><button class="btn danger" data-a="stop" data-id="${s.id}">${ic('square')}停止</button>`
      : `<button class="btn primary" data-a="start" data-id="${s.id}">${ic('play')}启动</button>`}
    <a class="ibtn" href="#e:${s.id}" title="编辑">${ic('pencil')}</a>`;
  const up = s.status.since ? (st === 'starting' ? `启动中 ${duration(Date.now() - s.status.since)}` : `${duration(Date.now() - s.status.since)}${s.status.ready ? `（启动用时 ${duration(s.status.ready - s.status.since)}）` : ''}`) : '—';
  $('svc-cards').innerHTML = `
    ${s.url ? `<div class="card"><div class="k">${ic('globe', 'xs')}地址</div><div class="v"><a href="${esc(s.url)}" target="_blank">${esc(s.url.replace(/^https?:\/\//, ''))} ${ic('arrow-up-right', 'xs')}</a></div></div>` : ''}
    <div class="card"><div class="k">${ic('activity', 'xs')}进程</div><div class="v mono">${s.status.pid || '—'}</div></div>
    <div class="card"><div class="k">${ic('timer', 'xs')}运行时长</div><div class="v">${up}</div></div>
    <div class="card wide"><div class="k">${ic('folder', 'xs')}目录</div><div class="v mono" title="${esc(s.cwd)}">${esc(home(s.cwd))}</div></div>
    <div class="card wide"><div class="k">${ic('terminal', 'xs')}启动命令</div><div class="v mono">${esc(s.cmd)}</div></div>`;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  e.preventDefault();
  const s = S.services.find((x) => x.id === b.dataset.id);
  const a = b.dataset.a;
  if ((a === 'stop' || a === 'restart') && s.status.pid && !s.status.owned
    && !(await confirmBox(`结束「${s.name}」？`, `这个进程（${s.status.pid}）不是从工作台启动的，确定要结束它吗？`, a === 'stop' ? '停止' : '重启'))) return;
  b.disabled = true;
  b.innerHTML = ic('loader-circle', 'sm spin') + (b.classList.contains('btn') ? b.textContent : '');
  try {
    await post(`/api/services/${a}?id=${s.id}`);
    toast({ start: `正在启动 ${s.name}`, stop: `已停止 ${s.name}`, restart: `正在重启 ${s.name}` }[a]);
  } catch (err) {
    toast(`${s.name}：${err.message}`, 'bad');
  }
  await loadServices();
  if (a !== 'stop' && location.hash !== svcHash(s.id)) location.hash = svcHash(s.id);
});

// ---------------- 添加和编辑 ----------------
export async function showEdit(id) {
  const s = S.services.find((x) => x.id === id) || { name: '', cwd: S.project, cmd: '', port: '' };
  document.title = `${id ? '编辑服务' : '添加服务'} · 本地工作台`;
  $('bar').innerHTML = `<div class="crumb">${ic(id ? 'pencil' : 'plus')}<b>${id ? `编辑 ${esc(s.name)}` : '添加服务'}</b></div>${id ? `<button class="btn danger" id="del-svc">${ic('trash-2')}删除</button>` : ''}`;
  $('content').innerHTML = `<div class="formwrap enter"><form class="formcard" id="svc-form">
      <div class="grid2">
        <div class="field"><label>${ic('server', 'xs')}名称</label><input name="name" value="${esc(s.name)}" placeholder="前端" required></div>
        <div class="field"><label>${ic('hash', 'xs')}端口</label><input name="port" class="mono" value="${esc(s.port || '')}" placeholder="5666"></div>
      </div>
      <div class="field"><label>${ic('folder', 'xs')}目录</label><input name="cwd" class="mono" value="${esc(s.cwd)}" required></div>
      <div class="field"><label>${ic('terminal', 'xs')}启动命令</label><input name="cmd" class="mono" value="${esc(s.cmd)}" placeholder="pnpm dev" required></div>
      <div class="ops"><button class="btn primary">${ic('check')}保存</button><a class="btn" href="${id ? svcHash(id) : '#'}">取消</a></div>
    </form><div class="procs" id="procs"></div></div>`;
  $('svc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const before = new Set(S.services.map((x) => x.id));
    await post('/api/services', { id: id || undefined, ...Object.fromEntries(new FormData(e.target)) });
    await loadServices();
    toast(id ? '已保存' : '已添加服务');
    location.hash = svcHash(id || S.services.find((x) => !before.has(x.id)).id);
  });
  $('del-svc')?.addEventListener('click', async () => {
    if (!(await confirmBox(`删除服务「${s.name}」？`, '正在运行的会先停止，删除后需要重新添加。', '删除'))) return;
    await api(`/api/services?id=${id}`, { method: 'DELETE' });
    await loadServices();
    toast(`已删除 ${s.name}`);
    history.replaceState(null, '', location.pathname);
    show();
  });
  if (id) return;
  const taken = new Set(S.services.map((x) => Number(x.port)));
  const procs = (await api('/api/listening')).filter((p) => inProject(p.cwd) && !p.ports.some((x) => taken.has(x)));
  if (!procs.length || !$('procs')) return;
  $('procs').innerHTML = `<div class="sub">${ic('zap', 'xs')}项目里正在运行的进程，点一下填入</div>${procs.map((p, i) => `<div class="proc" data-fill="${i}">
    <span class="status running"></span><span class="n"><span class="mono">:${p.ports.join(' :')}</span><small class="ell mono" title="${esc(p.cmd)}">${esc(p.cmd)}</small></span>${ic('corner-down-left')}</div>`).join('')}`;
  $('procs').addEventListener('click', (e) => {
    const card = e.target.closest('[data-fill]');
    if (!card) return;
    const p = procs[card.dataset.fill];
    const form = $('svc-form').elements;
    form.name.value = p.cwd.split('/').pop();
    form.cwd.value = p.cwd;
    form.cmd.value = p.cmd;
    form.port.value = p.ports[0];
    form.name.focus();
    form.name.select();
  });
}
