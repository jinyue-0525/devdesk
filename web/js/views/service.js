// 一个服务的页面：状态、启停、实时日志
import { post } from '../core/api.js';
import { $, escape, html, icon, on, render } from '../core/dom.js';
import { duration, sinceTag, tilde } from '../core/format.js';
import { href, replace } from '../core/router.js';
import { set, state, watch } from '../core/store.js';
import { STATE, isExternal, isUp, serviceOf } from '../data/services.js';
import { dot } from '../ui/controls.js';
import { toast } from '../ui/toast.js';

const MAX_LINES = 5000;   // 页面上最多留这么多行，更早的丢掉
const STICK = 48;         // 离底部这么近就算“在看最新的”，来了新日志自动跟着滚

// 框架和常用库的包名：这些栈帧不在项目里，不做成可点的
const LIBRARY = /^(java|javax|jakarta|jdk|sun|com\.sun|org\.springframework|org\.apache|org\.hibernate|com\.zaxxer|io\.netty|reactor|kotlin|org\.mybatis|com\.baomidou|cn\.dev33|com\.alibaba|io\.undertow|org\.junit)\./;
const JAVA_FRAME = /\bat ((?:[\w$]+\.)+)((?:[\w$]|&lt;|&gt;)+)\(([\w$]+\.(?:java|kt|groovy|scala)):(\d+)\)/g;
const FILE_PATH = /((?:\/|\.{1,2}\/|src\/)[\w@.\/-]+\.(?:vue|tsx?|jsx?|mjs|java|kt|xml|ya?ml|json|css|scss|less|sql|properties)):(\d+)(?::\d+)?/g;
const LEVEL = /\b(ERROR|FATAL|WARN|INFO|DEBUG|TRACE)\b/;

const isError = (text) => /\b(ERROR|FATAL|Caused by|failed)\b|Exception\b|Error:|^\s+at\s/.test(text);
const isWarn = (text) => /\b(WARN|Warning)\b/.test(text);

// 一行日志的 HTML：级别上色，代码位置做成可点的（点了在编辑器里打开），过滤词标出来
function lineHtml(text, filter) {
  let out = escape(text)
    .replace(JAVA_FRAME, (all, pkg, method, file, line) => (LIBRARY.test(pkg) ? all : `at ${pkg}${method}(<a data-cls="${pkg.slice(0, -1)}" data-file="${file}" data-line="${line}">${file}:${line}</a>)`))
    .replace(FILE_PATH, (all, file, line) => `<a data-file="${file}" data-line="${line}">${all}</a>`)
    .replace(LEVEL, '<b class="$1">$1</b>');
  // 只在标签外面的文字里标，不碰上面加的属性
  if (filter) out = out.replace(new RegExp(`(${escape(filter).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![^<]*>)`, 'gi'), '<mark>$1</mark>');
  return `<div class="${isError(text) ? 'error' : isWarn(text) ? 'warn' : ''}">${out || ' '}</div>`;
}

export function mount(route, { bar, body }) {
  const id = route.arg;
  if (!serviceOf(id)) return replace(href.home());
  let lines = [];        // 收到的全部日志行
  let incoming = [];     // 收到了还没画到页面上的
  let errors = 0;
  let filter = '';
  let errorsOnly = false;
  let stick = true;      // 是否跟着最新的日志滚动
  let frame = 0;

  body.classList.add('service');
  body.innerHTML = String(html`
    <div class="facts"></div>
    <div class="terminal">
      <header>
        <label class="field">${icon('search')}<input placeholder="过滤日志" spellcheck="false"></label>
        <button class="chip" data-toggle="errors"></button>
        <span class="grow"></span>
        <span class="count"></span>
        <button class="icon-btn" data-toggle="wrap" data-tip="自动换行">${icon('wrap-text')}</button>
        <button class="icon-btn" data-clear data-tip="清空显示">${icon('eraser')}</button>
      </header>
      <div class="log" tabindex="0"></div>
      <button class="latest" data-latest>${icon('arrow-down-to-line')}最新</button>
    </div>`);
  const log = $('.log', body);
  const terminal = $('.terminal', body);

  // ----- 顶栏和状态 -----
  const drawHead = () => {
    const s = serviceOf(id);
    if (!s) return;
    const { state: st, pid, since, ready, wrongPort, ports } = s.status;
    const up = isUp(s);
    document.title = `${s.name} · 本地工作台`;
    render(bar, html`
      <div class="crumbs">${icon('server')}<b class="ell">${s.name}</b></div>
      <span class="tag ${STATE[st].tone}">${dot(st)}${STATE[st].label}${st === 'failed' && ` ${s.exit}`}</span>
      ${isExternal(s) && html`<span class="tag" data-tip="不是从工作台启动的，看不到它的输出；重启后由工作台接管">外部启动</span>`}
      ${wrongPort && html`<span class="tag warn" data-tip="配置的端口是 ${s.port}">${icon('triangle-alert', 'xs')}实际在 ${ports.join('、')} 端口</span>`}
      <span class="grow"></span>
      ${up && s.url && html`<a class="btn" href="${s.url}" target="_blank">${icon('arrow-up-right')}打开</a>`}
      ${up ? html`<button class="btn" data-act="service.restart" data-id="${id}">${icon('rotate-cw')}重启</button><button class="btn danger" data-act="service.stop" data-id="${id}">${icon('square')}停止</button>`
    : html`<button class="btn primary" data-act="service.start" data-id="${id}">${icon('play')}启动</button>`}
      <button class="icon-btn" data-act="service.edit" data-id="${id}" data-tip="编辑">${icon('pencil')}</button>`);
    render($('.facts', body), html`
      ${s.port && html`<div><small>端口</small><span class="mono">${s.port}</span></div>`}
      <div><small>进程</small><span class="mono">${pid || '—'}</span></div>
      <div><small>${st === 'starting' ? '已经等了' : '已运行'}</small><span>${up && since ? sinceTag(since) : '—'}</span></div>
      ${ready && html`<div><small>启动用时</small><span>${duration(ready - since)}</span></div>`}
      <div class="wide" data-tip="${tilde(s.cwd)}"><small>目录</small><span class="mono ell">${tilde(s.cwd)}</span></div>
      <div class="wide" data-tip="${s.cmd}"><small>启动命令</small><span class="mono ell">${s.cmd}</span></div>`);
    drawMeta();
  };

  // ----- 日志 -----
  const visible = (text) => (!errorsOnly || isError(text)) && (!filter || text.toLowerCase().includes(filter.toLowerCase()));

  const drawMeta = () => {
    const s = serviceOf(id);
    $('[data-toggle=errors]', body).innerHTML = `只看错误${errors ? `<i>${errors}</i>` : ''}`;
    $('[data-toggle=errors]', body).classList.toggle('on', errorsOnly);
    $('[data-toggle=wrap]', body).classList.toggle('on', state.wrap);
    $('.count', body).textContent = `${lines.length} 行`;
    log.classList.toggle('wrap', state.wrap);
    log.dataset.empty = lines.length ? (log.childElementCount ? '' : '没有匹配的行') : s && isExternal(s) ? '这个服务不是从工作台启动的，看不到它的输出。重启后由工作台接管，就有日志了。' : '还没有输出';
  };

  const toBottom = () => {
    log.scrollTop = log.scrollHeight;
  };

  // 过滤条件变了：整个重画
  const redraw = () => {
    log.innerHTML = lines.filter(visible).map((text) => lineHtml(text, filter)).join('');
    drawMeta();
    toBottom();
  };

  // 新来的日志攒到下一帧一起画，刷得再快也是一帧一次
  const flush = () => {
    frame = 0;
    const fresh = incoming;
    incoming = [];
    lines.push(...fresh);
    errors += fresh.filter(isError).length;
    if (lines.length > MAX_LINES) errors -= lines.splice(0, lines.length - MAX_LINES).filter(isError).length;
    log.insertAdjacentHTML('beforeend', fresh.filter(visible).map((text) => lineHtml(text, filter)).join(''));
    while (log.childElementCount > MAX_LINES) log.firstElementChild.remove();
    drawMeta();
    if (stick) toBottom();
  };

  const source = new EventSource(`/api/services/log?id=${id}`);
  source.onmessage = (e) => {
    const { reset, text } = JSON.parse(e.data);
    if (reset) {
      [lines, incoming, errors] = [[], [], 0];
      log.replaceChildren();
    }
    if (text) incoming.push(...text.replace(/\n$/, '').split('\n'));
    // 页面在后台时不会画，别让没画的越积越多
    if (incoming.length > MAX_LINES) incoming.splice(0, incoming.length - MAX_LINES);
    frame ||= requestAnimationFrame(flush);
  };

  // ----- 交互 -----
  $('input', body).addEventListener('input', (e) => {
    filter = e.target.value.trim();
    redraw();
  });
  on(body, 'click', '[data-toggle=errors]', () => {
    errorsOnly = !errorsOnly;
    redraw();
  });
  on(body, 'click', '[data-toggle=wrap]', () => set({ wrap: !state.wrap }));
  on(body, 'click', '[data-clear]', () => {
    [lines, errors] = [[], 0];
    redraw();
  });
  on(body, 'click', '[data-latest]', toBottom);
  // 往上翻着看的时候不自动滚动，回到底部再继续跟
  log.addEventListener('scroll', () => {
    stick = log.scrollHeight - log.scrollTop - log.clientHeight < STICK;
    terminal.classList.toggle('behind', !stick);
  }, { passive: true });
  // 点日志里的代码位置：在编辑器里打开
  on(log, 'click', 'a[data-file]', async (_e, a) => {
    const { cls, file, line } = a.dataset;
    const { path } = await post('/api/open-source', { service: id, cls, file, line: Number(line) });
    toast(`已在编辑器打开 ${path.slice(path.lastIndexOf('/') + 1)}:${line}`);
  });

  drawHead();
  const unwatch = watch(['services', 'wrap'], () => (serviceOf(id) ? drawHead() : replace(href.home())));
  return {
    unmount() {
      unwatch();
      source.close();
      cancelAnimationFrame(frame);
    },
  };
}
