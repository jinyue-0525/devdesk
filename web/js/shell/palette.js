// ⌘K 命令面板：找文档（标题和正文）、找服务、执行操作、切换项目
import { get } from '../core/api.js';
import { register, run } from '../core/actions.js';
import { $, html, icon, on, render } from '../core/dom.js';
import { tilde } from '../core/format.js';
import { go, href } from '../core/router.js';
import { state } from '../core/store.js';
import { FILE_ICON, typeOf } from '../data/files.js';
import { isUp } from '../data/services.js';
import { dot, empty } from '../ui/controls.js';
import { dialog } from '../ui/layer.js';

const [DOCS_MAX, DOCS_IDLE] = [12, 7];
let closePalette = null;

// 模糊匹配：整段出现的排最前，否则要求字符按顺序都出现（连着出现的得分高）。返回 { score, at: 命中的字符位置 }，没匹配上返回 null
function match(text, query) {
  const [t, q] = [text.toLowerCase(), query.toLowerCase()];
  const whole = t.indexOf(q);
  if (whole >= 0) return { score: 1000 - whole, at: [...q].map((_, i) => whole + i) };
  const at = [];
  let score = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, at.length ? at.at(-1) + 1 : 0);
    if (found < 0) return null;
    score += found === at.at(-1) + 1 ? 3 : 1;
    at.push(found);
  }
  return { score, at };
}

// 把命中的字符标出来
const marked = (text, at = []) => [...text].map((ch, i) => (at.includes(i) ? html`<mark>${ch}</mark>` : ch));

// 给一个词，从候选里挑出匹配的，按得分排好；没有词就原样返回
function pick(list, query, textOf) {
  if (!query) return list.map((item) => ({ item }));
  return list.map((item) => ({ item, hit: match(textOf(item), query) })).filter((x) => x.hit).sort((a, b) => b.hit.score - a.hit.score);
}

function commands() {
  const perService = state.services.flatMap((s) => (isUp(s)
    ? [{ icon: 'rotate-cw', label: `重启 ${s.name}`, run: () => run('service.restart', { id: s.id }) }, { icon: 'square', label: `停止 ${s.name}`, run: () => run('service.stop', { id: s.id }) }]
    : [{ icon: 'play', label: `启动 ${s.name}`, run: () => run('service.start', { id: s.id }) }]));
  return [
    ...perService,
    ...(state.services.length > 1 ? [{ icon: 'play', label: '全部启动', run: () => run('services.start') }, { icon: 'square', label: '全部停止', run: () => run('services.stop') }] : []),
    { icon: 'plus', label: '添加服务', run: () => run('service.new') },
    { icon: 'folder-plus', label: '添加项目', run: () => run('project.add') },
    { icon: 'sun', label: '切换深色 / 浅色', run: () => run('theme.toggle') },
    { icon: 'eye', label: state.follow ? '关闭跟随' : '开启跟随', run: () => run('follow.toggle') },
    { icon: 'panel-left', label: '收起 / 展开侧栏', hint: '⌘B', run: () => run('side.toggle') },
  ];
}

// 当前这个词下的全部结果。body 是工作台搜回来的正文命中
function results(query, body) {
  const docs = pick(state.files, query, (f) => `${f.title} ${f.name}`).slice(0, query ? DOCS_MAX : DOCS_IDLE);
  const shown = new Set(docs.map(({ item }) => item.path));
  return [
    ...docs.map(({ item: f, hit }) => ({
      group: query ? '文件' : '最近改动', icon: FILE_ICON[typeOf(f)], tone: typeOf(f), title: marked(f.title, hit?.at.filter((i) => i < f.title.length)), sub: f.dir,
      run: () => go(href.doc(f.path)),
    })),
    ...body.filter((r) => r.count && !shown.has(r.path)).map((r) => ({
      group: '正文', icon: r.spec ? 'scroll-text' : 'file-text', tone: r.spec ? 'spec' : 'md', title: r.title, sub: r.text, hint: `${r.count} 处`,
      run: () => go(href.doc(r.path, { q: query })),
    })),
    ...pick(state.services, query, (s) => s.name).map(({ item: s, hit }) => ({
      group: '服务', lead: dot(s.status.state), title: marked(s.name, hit?.at), sub: s.port && `localhost:${s.port}`, run: () => go(href.svc(s.id)),
    })),
    ...pick(commands(), query, (c) => c.label).map(({ item: c, hit }) => ({ group: '操作', icon: c.icon, title: marked(c.label, hit?.at), hint: c.hint, run: c.run })),
    ...pick(state.projects.filter((p) => p.path !== state.project), query, (p) => p.name).map(({ item: p, hit }) => ({
      group: '切换项目', icon: 'folder', title: marked(p.name, hit?.at), sub: tilde(p.path), run: () => run('project.select', { path: p.path }),
    })),
  ];
}

function openPalette() {
  if (closePalette) return;
  const { el, close } = dialog(html`
    <label class="palette-input">${icon('search')}<input placeholder="搜索文档、服务，或输入要做的事" autocomplete="off" spellcheck="false"></label>
    <div class="palette-list"></div>
    <footer class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd>选择</span><span><kbd>↵</kbd>打开</span><span><kbd>esc</kbd>关闭</span></footer>`,
  { kind: 'palette', onClose: () => (closePalette = null) });
  closePalette = close;
  const input = $('input', el);
  const list = $('.palette-list', el);
  let items = [];
  let active = 0;
  let body = [];    // 正文搜索的结果
  let timer = null;

  const draw = () => {
    items = results(input.value.trim(), body);
    active = Math.min(active, Math.max(items.length - 1, 0));
    render(list, items.length ? html`${items.map((it, i) => html`
      ${it.group !== items[i - 1]?.group && html`<div class="group">${it.group}</div>`}
      <button class="palette-item ${i === active && 'on'}" data-i="${i}">
        ${it.lead || html`<span class="file-icon ${it.tone}">${icon(it.icon)}</span>`}
        <span class="name"><span class="ell">${it.title}</span>${it.sub && html`<small class="ell">${it.sub}</small>`}</span>
        ${it.hint && html`<span class="note">${it.hint}</span>`}
      </button>`)}` : empty('file-search', '没有结果'));
  };
  const choose = (i) => {
    close();
    items[i].run();
  };

  input.addEventListener('input', () => {
    active = 0;
    body = [];
    draw();
    clearTimeout(timer);
    const query = input.value.trim();
    if (query.length < 2) return;
    // 正文在工作台那边搜，停止输入一小会儿再查；回来时词已经变了就不用了
    timer = setTimeout(async () => {
      const found = await get('/api/search', { project: state.project, q: query });
      if (input.value.trim() !== query) return;
      body = found;
      draw();
    }, 140);
  });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) active = (active + step + items.length) % items.length;
    else if (e.key === 'Enter' && items[active]) return choose(active);
    else return;
    e.preventDefault();
    draw();
    $('.palette-item.on', list).scrollIntoView({ block: 'nearest' });
  });
  on(list, 'click', '.palette-item', (_e, item) => choose(Number(item.dataset.i)));
  on(list, 'mousemove', '.palette-item', (_e, item) => {
    if (active === Number(item.dataset.i)) return;
    active = Number(item.dataset.i);
    draw();
  });
  draw();
  input.focus();
}

register({ 'palette.open': openPalette });

document.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return;
  e.preventDefault();
  if (closePalette) closePalette();
  else openPalette();
});
