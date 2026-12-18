// 侧栏里的文档列表：按类型分栏，未提交的和最近改动的排在前面，下面是完整的目录树
import { register } from '../core/actions.js';
import { $, html, icon, on, render } from '../core/dom.js';
import { agoTag } from '../core/format.js';
import { href } from '../core/router.js';
import { set, state, watch } from '../core/store.js';
import { FILE_ICON, GIT, KINDS, fileOf, typeOf } from '../data/files.js';
import { empty, segmented } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { prefetch } from '../views/markdown.js';

const UNCOMMITTED_MAX = 8;
const RECENT_MAX = 5;
const list = $('#docs');

// “规格”只看规格文档，“文档”看全部 Markdown，其余按文件类型
const inKind = (f) => (state.kind === 'spec' ? f.spec : f.kind === state.kind);

// where：在名字下面带上所在目录（不在树里显示的时候用）；time：右边带上改动时间
function fileRow(f, { where, time } = {}) {
  const active = state.route.name === 'doc' && state.route.arg === f.path;
  const type = typeOf(f);
  return html`
    <a class="row file ${active && 'on'}" href="${href.doc(f.path)}" data-key="${f.path}" data-path="${f.path}">
      <span class="file-icon ${type}">${icon(FILE_ICON[type])}</span>
      <span class="name"><span class="ell">${f.title}</span>${where && f.dir && html`<small class="ell">${f.dir}</small>`}</span>
      ${f.git && html`<span class="git ${f.git}" data-tip="${GIT[f.git].tip}">${GIT[f.git].mark}</span>`}
      ${time && html`<span class="note">${agoTag(f.mtime)}</span>`}
    </a>`;
}

// ---------- 目录树 ----------
function toTree(files) {
  const root = { dirs: new Map(), files: [] };
  for (const f of files) {
    let node = root;
    for (const part of f.dir ? f.dir.split('/') : []) {
      if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] });
      node = node.dirs.get(part);
    }
    node.files.push(f);
  }
  return root;
}

const countFiles = (node) => node.files.length + [...node.dirs.values()].reduce((n, child) => n + countFiles(child), 0);

function branch(node, prefix) {
  const dirs = [...node.dirs].sort(([a], [b]) => a.localeCompare(b)).map(([name, child]) => {
    // 只有一个子目录、自己没有文件的目录并成一行，例如 src/main/java
    let [label, cur] = [name, child];
    while (!cur.files.length && cur.dirs.size === 1) {
      const [[next, only]] = cur.dirs;
      label += `/${next}`;
      cur = only;
    }
    const path = prefix + label;
    const key = `${state.project}:${path}`;
    return html`
      <div class="dir ${state.closed.includes(key) && 'closed'}" data-key="${path}">
        <button class="row" data-act="dir.toggle" data-dir="${key}">
          ${icon('chevron-right', 'chevron')}${icon('folder')}<span class="name ell">${label}</span><span class="note">${countFiles(cur)}</span>
        </button>
        <div class="kids"><div>${branch(cur, `${path}/`)}</div></div>
      </div>`;
  });
  return [dirs, node.files.sort((a, b) => a.title.localeCompare(b.title)).map((f) => fileRow(f))];
}

// ---------- 整个列表 ----------
function draw() {
  const query = state.query.trim().toLowerCase();
  const files = state.files.filter((f) => inKind(f) && `${f.title} ${f.dir}/${f.name}`.toLowerCase().includes(query));
  render($('#doc-head'), html`
    <span>文档</span><span class="count">${files.length}</span><span class="grow"></span>
    <button class="switch ${state.follow && 'on'}" data-act="follow.toggle" data-tip="文档一改动就自动打开">跟随<i></i></button>`);
  render($('#kinds'), segmented('kind.select', KINDS, state.kind));
  if (!files.length) return render(list, empty('file-search', query ? '没有匹配的文件' : '这个项目里还没有这类文件'));
  if (query) return render(list, html`${files.map((f) => fileRow(f, { where: true }))}`);
  const uncommitted = files.filter((f) => f.git);
  render(list, html`
    ${uncommitted.length > 0 && html`<div class="group">未提交<span class="count">${uncommitted.length}</span></div><div>${uncommitted.slice(0, UNCOMMITTED_MAX).map((f) => fileRow(f, { where: true }))}</div>`}
    ${files.length > RECENT_MAX && html`<div class="group">最近改动</div><div>${files.slice(0, RECENT_MAX).map((f) => fileRow(f, { where: true, time: true }))}</div>`}
    <div class="group">全部</div><div class="tree">${branch(toTree(files), '')}</div>`);
}

register({
  'kind.select': ({ value }) => set({ kind: value }),
  'dir.toggle': ({ dir }) => set({ closed: state.closed.includes(dir) ? state.closed.filter((d) => d !== dir) : [...state.closed, dir] }),
  'follow.toggle'() {
    set({ follow: !state.follow });
    toast(state.follow ? '已开启跟随：文档一改动就自动打开' : '已关闭跟随');
  },
});

// 鼠标移到文档上就先把内容取回来，点下去时直接显示
on(list, 'mouseover', '.file', (_e, el) => el.dataset.path.endsWith('.md') && prefetch(el.dataset.path));

watch(['files', 'kind', 'query', 'route', 'closed', 'follow', 'project'], draw);
// 从别处（搜索、链接）打开文件时，切到它所在的分类，让列表里对应的那一行露出来
watch(['route'], () => {
  const file = state.route.name === 'doc' && fileOf(state.route.arg);
  if (file && !inKind(file)) {
    set({ kind: typeOf(file) });
    draw();
  }
  $('.row.on', list)?.scrollIntoView({ block: 'nearest' });
});
