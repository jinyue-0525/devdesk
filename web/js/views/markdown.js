// Markdown 文档：预览（标出未提交的改动）、页内目录和关联文档、图表，以及和历史版本对比
import { fileUrl, get, post } from '../core/api.js';
import { register } from '../core/actions.js';
import { $, $$, fragment, html, icon, morph, on, render } from '../core/dom.js';
import { agoTag, baseName } from '../core/format.js';
import { onLive } from '../core/live.js';
import { go, href, replace } from '../core/router.js';
import { state, watch } from '../core/store.js';
import { fileOf, kindOf } from '../data/files.js';
import { segmented } from '../ui/controls.js';
import { track } from '../ui/progress.js';
import { currentTheme } from '../ui/theme.js';
import { toast } from '../ui/toast.js';
import { lightbox } from '../ui/viewer.js';
import { showDiff } from './diff.js';
import { crumbs, fileActions } from './file-bar.js';
import { notice } from './missing.js';

const MODES = [{ value: 'read', label: '预览', icon: 'book-open' }, { value: 'diff', label: '对比', icon: 'git-compare' }];
const RELATIONS = [['up', '上级'], ['down', '下级'], ['out', '引用了'], ['in', '被引用']];
const TOC_MIN = 3;   // 标题少于这么多就不显示目录

// ---------- 文档内容的缓存 ----------
const CACHE_MAX = 40;
const cache = new Map();     // 路径 → 取文档的请求；文件或 git 状态一变就作废
const scrolls = new Map();   // 路径 → 上次读到的位置

function loadDoc(path) {
  if (!cache.has(path)) {
    cache.set(path, get('/api/doc', { path }));
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }
  return cache.get(path);
}

// 鼠标移到文档上时先取回来；取不到也不用报，真正打开时会再取
export const prefetch = (path) => loadDoc(path).catch(() => cache.delete(path));

onLive('file', ({ path }) => cache.delete(path));
onLive('git', () => cache.clear());
onLive('reconnect', () => cache.clear());

// ---------- Mermaid 图表 ----------
const diagrams = new Map();   // “主题 + 图的源码” → 画好的 SVG；画不出来的记为 null
const diagramKey = (source) => `${currentTheme()}\n${source}`;

// 图表库很大，文档里真有图表时才加载；配色跟着当前主题走
async function drawDiagrams(sources) {
  const { default: mermaid } = await import('/vendor/mermaid/mermaid.esm.min.mjs');
  const css = getComputedStyle(document.documentElement);
  const color = (name) => css.getPropertyValue(name).trim();
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: 'base',
    themeVariables: {
      darkMode: currentTheme() === 'dark', fontFamily: color('--font'), fontSize: '14px',
      background: color('--panel'), primaryColor: color('--diagram-fill'), primaryBorderColor: color('--diagram-line'), primaryTextColor: color('--text'),
      secondaryColor: color('--sunken'), tertiaryColor: color('--sunken'), lineColor: color('--text-3'), textColor: color('--text'),
    },
  });
  for (const source of sources) {
    const svg = await mermaid.render(`diagram-${diagrams.size}`, source).then((r) => r.svg, () => null);
    diagrams.set(diagramKey(source), svg);
  }
}

// ---------- 顶栏上的操作 ----------
register({
  'doc.mode': ({ value }) => replace(href.doc(state.route.arg, { mode: value === 'diff' && 'diff' })),
  // 在编辑器里打开，并跳到页面上正在看的那一段
  'doc.edit'() {
    const top = $('#view').getBoundingClientRect().top;
    const reading = $$('#view .prose [data-line]').find((el) => el.getBoundingClientRect().bottom > top + 8);
    return post('/api/open', { path: state.route.arg, how: 'editor', line: Number(reading?.dataset.line) || 1 });
  },
});

export function mount(route, { bar, body }) {
  const path = route.arg;
  let params = route.params;
  let doc = null;
  let article = null;   // 预览时放正文的元素；对比时为 null

  const drawBar = () => {
    const { added, removed } = doc.changes;
    render(bar, html`
      ${crumbs(path)}
      ${[doc.meta.type, doc.meta.status].filter(Boolean).map((tag) => html`<span class="tag ${tag === 'draft' && 'warn'}">${tag}</span>`)}
      ${doc.git === 'new' ? html`<span class="tag ok">新文件</span>` : added + removed > 0 && html`<span class="delta" data-tip="未提交的改动"><b class="add">+${added}</b><b class="del">−${removed}</b></span>`}
      <span class="bar-note">${agoTag(doc.mtime)}</span>
      <span class="grow"></span>
      ${segmented('doc.mode', MODES, params.mode === 'diff' ? 'diff' : 'read')}
      ${fileActions(path)}`);
  };

  // ----- 预览 -----
  // 把正文放进页面。新内容先在页面外准备好（复制按钮、图表、图片地址），再就地更新到页面上，所以实时刷新时不闪也不跳
  const paint = () => {
    const content = fragment(doc.html);
    for (const block of $$('.code', content)) block.append(fragment(html`<button class="icon-btn copy" data-tip="复制">${icon('copy')}</button>`));
    // 图片带上文件的修改时间，图一改页面上马上换新的
    for (const img of $$('img[src^="/f/"]', content)) {
      const file = fileOf(decodeURIComponent(img.getAttribute('src').slice(2)));
      if (!file) continue;
      img.setAttribute('src', fileUrl(file.path, file.mtime));
      if (file.adaptive) img.className = 'adaptive';
    }
    const missing = [];
    for (const pre of $$('pre.mermaid', content)) {
      const svg = diagrams.get(diagramKey(pre.textContent));
      if (svg === undefined) missing.push(pre.textContent);
      if (svg === null) pre.classList.add('failed');
      if (!svg) continue;
      const figure = document.createElement('figure');
      figure.className = 'diagram';
      figure.dataset.line = pre.dataset.line;
      figure.innerHTML = svg;
      pre.replaceWith(figure);
    }
    morph(article, content);
    drawAside();
    drawChanges();
    // 还没画过的图表画好之后再更新一次
    return missing.length > 0 && drawDiagrams(missing).then(() => article?.isConnected && paint());
  };

  const drawAside = () => {
    const heads = $$('h2[id], h3[id]', article);
    const groups = RELATIONS.filter(([key]) => doc.relations[key].length);
    render($('.doc-aside', body), html`
      ${heads.length >= TOC_MIN && html`
        <h4>本页目录</h4>
        <nav class="toc">${heads.map((h) => html`<button class="${h.tagName === 'H3' && 'sub'}" data-jump="${h.id}">${h.textContent}</button>`)}</nav>`}
      ${groups.length > 0 && html`
        <h4>关联文档</h4>
        ${groups.map(([key, label]) => html`
          <div class="relation">${label}</div>
          ${doc.relations[key].map((f) => html`<a class="row file" href="${href.doc(f.path)}"><span class="file-icon ${f.spec ? 'spec' : 'md'}">${icon(f.spec ? 'scroll-text' : 'file-text')}</span><span class="name ell">${f.title}</span></a>`)}`)}`}`);
    spy();
  };

  // 目录里标出正在读的那一节
  const spy = () => {
    const line = body.getBoundingClientRect().top + 96;
    const reading = $$('h2[id], h3[id]', article).findLast((h) => h.getBoundingClientRect().top <= line);
    for (const item of $$('.toc button', body)) item.classList.toggle('on', item.dataset.jump === reading?.id);
  };

  // 有未提交改动时，右下角给一个在各处改动之间跳转的小条
  const drawChanges = () => {
    const count = $$('.chg', article).length;
    render($('.changes', body), count > 0 && html`
      <span>${count} 处改动</span>
      <button class="icon-btn" data-step="-1" data-tip="上一处">${icon('chevron-up')}</button>
      <button class="icon-btn" data-step="1" data-tip="下一处">${icon('chevron-down')}</button>`);
  };

  const jump = (id) => $(`#${CSS.escape(id)}`, article)?.scrollIntoView({ behavior: 'smooth' });

  // 从搜索结果点进来时，标出所有命中的地方并滚到第一处
  const highlight = (term) => {
    const ranges = [];
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.data.toLowerCase();
      for (let at = text.indexOf(term.toLowerCase()); at >= 0; at = text.indexOf(term.toLowerCase(), at + term.length)) {
        const range = new Range();
        range.setStart(walker.currentNode, at);
        range.setEnd(walker.currentNode, at + term.length);
        ranges.push(range);
      }
    }
    CSS.highlights.set('search', new Highlight(...ranges));
    ranges[0]?.startContainer.parentElement.scrollIntoView({ block: 'center' });
  };

  const openReader = () => {
    body.innerHTML = '<div class="reading-progress"></div><div class="doc"><article class="prose"></article><aside class="doc-aside"></aside></div><div class="changes"></div>';
    article = $('.prose', body);
    on(article, 'click', '.copy', async (_e, button) => {
      await navigator.clipboard.writeText($('code', button.parentElement).textContent);
      toast('已复制');
    });
    on(article, 'click', 'img', (e, img) => !e.target.closest('a') && lightbox(Object.assign(new Image(), { src: img.src, className: img.className }), img.naturalWidth, img.naturalHeight));
    on(article, 'click', '.diagram', (_e, figure) => {
      const svg = $('svg', figure);
      const { width, height } = svg.viewBox.baseVal;
      lightbox(svg.cloneNode(true), width, height);
    });
    on(article, 'click', 'a[href]', (e, a) => {
      const url = a.getAttribute('href');
      // 页内的锚点直接滚过去，项目外的链接开新标签页，项目里的文件在工作台里打开
      if (url.startsWith('#')) {
        e.preventDefault();
        return jump(decodeURIComponent(url.slice(1)));
      }
      if (!url.startsWith('/f/') || e.metaKey) return a.setAttribute('target', '_blank');
      e.preventDefault();
      const [file, hash = ''] = url.split('#');
      const target = decodeURIComponent(file.slice(2));
      // 链到代码之类不能预览的文件：用编辑器打开，#L12 这样的锚点当作行号
      if (kindOf(target)) go(href.doc(target, { h: decodeURIComponent(hash) }));
      else post('/api/open', { path: target, how: 'editor', line: Number(hash.match(/^L(\d+)/)?.[1]) || 1 });
    });
    // 按住 ⌘ 点一段正文：在编辑器里打开这一行
    on(article, 'click', '[data-line]', (e, block) => e.metaKey && !e.target.closest('a') && post('/api/open', { path, how: 'editor', line: Number(block.dataset.line) }));
    on(body, 'click', '[data-jump]', (_e, item) => jump(item.dataset.jump));
    on(body, 'click', '[data-step]', (_e, button) => {
      const blocks = $$('.chg', article);
      const middle = body.getBoundingClientRect().top + body.clientHeight / 2;
      const next = button.dataset.step > 0
        ? blocks.find((el) => el.getBoundingClientRect().top > middle + 4) || blocks[0]
        : blocks.findLast((el) => el.getBoundingClientRect().bottom < middle - 4) || blocks.at(-1);
      next.scrollIntoView({ behavior: 'smooth', block: 'center' });
      next.animate({ opacity: [1, 0.35, 1] }, { duration: 700 });
    });
  };

  // ----- 显示 -----
  // 打开时：从搜索或链接来的滚到指定位置，否则回到上次读到的地方；第一次看、有未提交改动的滚到第一处改动
  const settle = (lastRead) => {
    if (params.q) return highlight(params.q);
    if (params.h) return $(`#${CSS.escape(params.h)}`, article)?.scrollIntoView();
    if (lastRead !== undefined) body.scrollTop = lastRead;
    else $('.chg', article)?.scrollIntoView({ block: 'center' });
  };

  // settled：只更新内容，不动滚动位置（文件改了、git 状态变了）
  const show = async (settled) => {
    doc = await track(loadDoc(path));
    if (!body.isConnected) return;
    document.title = `${fileOf(path)?.title || baseName(path)} · 本地工作台`;
    drawBar();
    if (params.mode === 'diff') {
      article = null;
      const pane = document.createElement('div');
      body.replaceChildren(pane);
      return showDiff(pane, path, params.rev);
    }
    if (!article) openReader();
    const lastRead = scrolls.get(path);
    const diagramsDrawn = paint();
    if (settled) return;
    settle(lastRead);
    // 图表画出来会把下面的内容往下推，画完再定位一次
    if (diagramsDrawn) diagramsDrawn.then(() => article?.isConnected && settle(lastRead));
  };

  body.addEventListener('scroll', () => {
    if (!article) return;
    scrolls.set(path, body.scrollTop);
    spy();
  }, { passive: true });

  // 正在看的文件被删掉或移走了
  const gone = () => {
    article = null;
    render(bar, crumbs(path));
    body.replaceChildren(fragment(notice));
  };

  const stops = [
    onLive('file', (e) => e.path === path && (e.entry ? show(true) : gone())),
    onLive('git', () => show(true)),
    // 换了主题图表要重画；文件列表变了可能是正文里的图片改了
    watch(['theme', 'files'], () => article && paint()),
  ];
  show();

  return {
    update(next) {
      const sameMode = (next.params.mode === 'diff') === (params.mode === 'diff');
      params = next.params;
      show(sameMode && !params.h && !params.q && params.mode !== 'diff');
    },
    unmount() {
      stops.forEach((stop) => stop());
      CSS.highlights.delete('search');
    },
  };
}
