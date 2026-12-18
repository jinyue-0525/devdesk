// 一个服务的页面：状态、启停、实时日志
import { post } from '../core/api.js';
import { $, html, icon, on, render } from '../core/dom.js';
import { duration, sinceTag, tilde } from '../core/format.js';
import { href, replace } from '../core/router.js';
import { set, state, watch } from '../core/store.js';
import { STATE, isExternal, isUp, serviceOf, stateLabel } from '../data/services.js';
import { loadSources } from '../data/sources.js';
import { dot } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { lineHtml, readLine } from './log-lines.js';

const MAX_LINES = 5000;   // 页面上最多留这么多行，更早的丢掉
const STICK = 48;         // 离底部这么近就算“在看最新的”，来了新日志自动跟着滚
// 框架里的栈帧收在这样一个折叠块里，点开才看
const FOLD = String(html`<details class="frames"><summary>${icon('chevron-right', 'xs')}<span></span></summary></details>`);

export function mount(route, { bar, body }) {
  const id = route.arg;
  if (!serviceOf(id)) return replace(href.home());
  let lines = [];        // 收到的全部日志行（readLine 读出来的结果）
  let incoming = [];     // 收到了还没画到页面上的
  let errors = 0;        // 有几条错误（一个异常连同它的栈帧算一条）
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
      <span class="tag ${STATE[st].tone}">${dot(st)}${stateLabel(s)}${st === 'failed' && ` ${s.exit}`}</span>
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
      <div><small>${st === 'building' ? '已经构建了' : st === 'starting' ? '已经等了' : '已运行'}</small><span>${up && since ? sinceTag(since) : '—'}</span></div>
      ${ready && html`<div><small>启动用时</small><span>${duration(ready - since)}</span></div>`}
      <div class="wide"><small>目录</small><span class="mono ell">${tilde(s.cwd)}</span></div>
      ${s.build && html`<div class="wide"><small>构建命令</small><span class="mono ell">${s.build}</span></div>`}
      <div class="wide"><small>启动命令</small><span class="mono ell">${s.cmd}</span></div>`);
    drawMeta();
  };

  // ----- 日志 -----
  const visible = (line) => (!errorsOnly || line.error) && (!filter || line.text.toLowerCase().includes(filter.toLowerCase()));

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

  // 把几行接到日志末尾。连续的框架栈帧收进一个折叠块（接着上一个没收完的块）；按词过滤时要看的就是命中的行，不折
  const append = (items) => {
    for (let i = 0; i < items.length;) {
      const folded = items[i].lib && !filter;
      let end = i;
      while (end < items.length && (items[end].lib && !filter) === folded) end++;
      const rows = items.slice(i, end).map((line) => lineHtml(line, filter)).join('');
      i = end;
      if (!folded) {
        log.insertAdjacentHTML('beforeend', rows);
        continue;
      }
      if (!log.lastElementChild?.matches('.frames')) log.insertAdjacentHTML('beforeend', FOLD);
      const fold = log.lastElementChild;
      fold.insertAdjacentHTML('beforeend', rows);
      $('span', fold).textContent = `${fold.childElementCount - 1} 行框架调用`;
    }
  };

  // 过滤条件变了：整个重画
  const redraw = () => {
    log.replaceChildren();
    append(lines.filter(visible));
    drawMeta();
    toBottom();
  };

  // 新来的日志攒到下一帧一起画，刷得再快也是一帧一次
  const flush = () => {
    frame = 0;
    const fresh = incoming;
    incoming = [];
    lines.push(...fresh);
    errors += fresh.filter((line) => line.head).length;
    if (lines.length > MAX_LINES) errors -= lines.splice(0, lines.length - MAX_LINES).filter((line) => line.head).length;
    append(fresh.filter(visible));
    while (log.childElementCount > MAX_LINES) log.firstElementChild.remove();
    drawMeta();
    if (stick) toBottom();
  };

  // 先取到项目的源码文件表（用来认出哪些代码位置是项目里的），再开始接日志
  let source = null;
  let mounted = true;
  loadSources(serviceOf(id)).then((sources) => {
    if (!mounted) return;
    source = new EventSource(`/api/services/log?id=${id}`);
    source.onmessage = (e) => {
      const { reset, text } = JSON.parse(e.data);
      if (reset) {
        [lines, incoming, errors] = [[], [], 0];
        log.replaceChildren();
      }
      for (const raw of text ? text.replace(/\n$/, '').split('\n') : []) incoming.push(readLine(raw, incoming.at(-1) || lines.at(-1), sources));
      // 页面在后台时不会画，别让没画的越积越多
      if (incoming.length > MAX_LINES) incoming.splice(0, incoming.length - MAX_LINES);
      frame ||= requestAnimationFrame(flush);
    };
  });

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
  on(log, 'click', 'a[data-path]', async (_e, a) => {
    const { path, line } = a.dataset;
    await post('/api/open', { path, how: 'editor', line: Number(line) });
    toast(`已在编辑器打开 ${path.slice(path.lastIndexOf('/') + 1)}:${line}`);
  });

  drawHead();
  const unwatch = watch(['services', 'wrap'], () => (serviceOf(id) ? drawHead() : replace(href.home())));
  return {
    unmount() {
      mounted = false;
      unwatch();
      source?.close();
      cancelAnimationFrame(frame);
    },
  };
}
