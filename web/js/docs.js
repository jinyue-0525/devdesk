// 文档：列表、目录树、预览、改动对比、目录和关系
import { S, FILE_ICON, GIT_MARK, KINDS, fileHash, fileType, matchKind, projectOf } from './state.js';
import { $, ago, api, esc, escRe, home, ic, post, toast } from './ui.js';

export async function loadFiles(draw = true) {
  S.files = S.project ? await api(`/api/files?project=${encodeURIComponent(S.project)}`) : [];
  if (draw) drawDocs();
}

// 切分支时会一下来很多文件事件，合并成一次刷新
let reloadTimer = null;
export function reloadFiles() {
  clearTimeout(reloadTimer);
  return new Promise((r) => (reloadTimer = setTimeout(() => loadFiles().then(r), 150)));
}

// ---------------- 列表 ----------------
function buildTree(list) {
  const root = { dirs: new Map(), files: [] };
  for (const f of list) {
    let node = root;
    if (f.dir !== '.') {
      for (const part of f.dir.split('/')) {
        if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] });
        node = node.dirs.get(part);
      }
    }
    node.files.push(f);
  }
  return root;
}

function countFiles(node) {
  let n = node.files.length;
  for (const c of node.dirs.values()) n += countFiles(c);
  return n;
}

function drawNode(node, prefix, depth) {
  const pad = `padding-left:${8 + depth * 14}px`;
  let html = '';
  for (const [name, child] of [...node.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
    // 只有一个子目录、自身没有文件的目录合并成一行，例如 src/main/java/org
    let label = name;
    let cur = child;
    while (cur.files.length === 0 && cur.dirs.size === 1) {
      const [n, c] = [...cur.dirs][0];
      label += `/${n}`;
      cur = c;
    }
    const key = `${S.project}/${prefix}${label}`;
    const closed = S.closed.has(key);
    html += `<div class="row dir${closed ? ' closed' : ''}" data-key="${esc(key)}" style="${pad}">
      ${ic('chevron-right', 'xs chev')}${ic(closed ? 'folder' : 'folder-open', 'sm fold')}
      <span class="n ell rtl" title="${esc(label)}"><bdi>${esc(label)}</bdi></span><span class="t">${countFiles(cur)}</span></div>`;
    if (!closed) html += `<div class="kids">${drawNode(cur, `${prefix}${label}/`, depth + 1)}</div>`;
  }
  for (const f of [...node.files].sort((a, b) => a.title.localeCompare(b.title))) html += fileRow(f, pad);
  return html;
}

function fileRow(f, style, recent) {
  const on = S.view?.type === 'doc' && S.view.path === f.path;
  const fresh = Date.now() - f.mtime < 600000;
  const t = fileType(f);
  const file = f.path.split('/').pop();
  const g = GIT_MARK[f.git];
  return `<a class="row${on ? ' on' : ''}" href="${fileHash(f.path)}" style="${style || ''}" title="${esc(f.dir === '.' ? file : `${f.dir}/${file}`)}">
    <span class="ft ${t}">${ic(FILE_ICON[t], 'xs')}</span>
    <span class="n"><span class="ell" style="display:block">${esc(f.title)}</span>${recent && f.dir !== '.' ? `<span class="d ell rtl"><bdi>${esc(f.dir)}</bdi></span>` : ''}</span>
    ${fresh ? '<i class="fresh"></i>' : ''}
    ${g ? `<span class="gm ${f.git}" title="${g[1]}">${g[0]}</span>` : ''}
    ${recent ? `<span class="t">${ago(f.mtime)}</span>` : ''}
  </a>`;
}

function moveThumb() {
  const seg = $('kinds');
  seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === S.kind));
  const on = seg.querySelector('button.on');
  const thumb = seg.querySelector('.thumb');
  thumb.style.left = `${on.offsetLeft}px`;
  thumb.style.width = `${on.offsetWidth}px`;
}

export function drawKinds() {
  $('kinds').innerHTML = '<span class="thumb"></span>' + KINDS.map(([k, n]) => `<button data-k="${k}">${n}</button>`).join('');
  requestAnimationFrame(moveThumb);
}

export function drawDocs() {
  $('follow').classList.toggle('on', S.follow);
  const q = $('q').value.trim().toLowerCase();
  const list = S.files.filter((f) => matchKind(f) && (!q || `${f.title} ${f.dir} ${f.path.split('/').pop()}`.toLowerCase().includes(q)));
  $('doc-count').textContent = list.length;
  if (!list.length) {
    $('docs').innerHTML = `<div class="none">${ic('file-search')}没有匹配的文件</div>`;
    return;
  }
  if (q) {
    $('docs').innerHTML = list.map((f) => fileRow(f, '', true)).join('');
    return;
  }
  const dirty = list.filter((f) => f.git);
  const recent = [...list].sort((a, b) => b.mtime - a.mtime).slice(0, 5);
  $('docs').innerHTML = `${dirty.length ? `<div class="sub">${ic('git-branch', 'xs')}未提交 ${dirty.length}</div>${dirty.slice(0, 8).map((f) => fileRow(f, '', true)).join('')}` : ''}
    <div class="sub">${ic('clock', 'xs')}最近改动</div>${recent.map((f) => fileRow(f, '', true)).join('')}
    <div class="sub">${ic('list-tree', 'xs')}全部</div>${drawNode(buildTree(list), '', 0)}`;
}

$('q').addEventListener('input', drawDocs);
$('kinds').addEventListener('click', (e) => {
  if (!e.target.dataset.k) return;
  S.kind = e.target.dataset.k;
  localStorage.setItem('dd-kind', S.kind);
  moveThumb();
  drawDocs();
});
$('follow').addEventListener('click', () => {
  S.follow = !S.follow;
  localStorage.setItem('dd-follow', S.follow ? '1' : '0');
  $('follow').classList.toggle('on', S.follow);
  toast(S.follow ? '已开启跟随：文件一改就自动打开' : '已关闭跟随');
});
$('docs').addEventListener('click', (e) => {
  const dir = e.target.closest('.dir');
  if (!dir) return;
  const key = dir.dataset.key;
  if (S.closed.has(key)) S.closed.delete(key);
  else S.closed.add(key);
  localStorage.setItem('dd-closed', JSON.stringify([...S.closed]));
  drawDocs();
});

// ---------------- 预览 ----------------
const kindOf = (path) => (/\.md$/i.test(path) ? 'md' : /\.pdf$/i.test(path) ? 'pdf' : /\.html?$/i.test(path) ? 'html' : 'image');

function crumb(path, kind) {
  const owner = projectOf(path);
  const parts = (owner ? path.slice(owner.path.length + 1) : home(path)).split('/');
  const spec = S.files.find((f) => f.path === path)?.spec;
  return `<div class="crumb">${ic(FILE_ICON[kind === 'md' && spec ? 'spec' : kind])}
    ${parts.length > 1 ? `<span class="hide"><bdi>${esc(parts.slice(0, -1).join(' / '))}</bdi></span>${ic('chevron-right', 'xs chev')}` : ''}<b class="ell">${esc(parts.at(-1))}</b></div>`;
}

function barActions(path, kind) {
  const drawio = /\.drawio(\.svg|\.png)?$/i.test(path);
  return `${drawio ? `<button class="btn" data-open="drawio">${ic('pen-tool')}在 draw.io 中打开</button>` : ''}
    ${kind === 'md' ? `<button class="ibtn" data-open="editor" title="在编辑器中打开">${ic('square-pen')}</button>` : ''}
    <button class="ibtn" data-open="reveal" title="在访达中显示">${ic('folder-search')}</button>
    <a class="ibtn" href="/f${esc(path)}" target="_blank" title="在新标签页打开原文件">${ic('external-link')}</a>`;
}

export async function showDoc(path, extra, keepScroll) {
  const content = $('content');
  const top = content.scrollTop;
  const name = path.split('/').pop();
  const kind = kindOf(path);
  if (!keepScroll) {
    $('bar').innerHTML = crumb(path, kind);
    content.innerHTML = '<div class="skeleton"><i></i><i style="width:92%"></i><i style="width:86%"></i><i style="width:70%"></i><i style="width:88%"></i><i style="width:60%"></i></div>';
  }
  if (kind !== 'md') {
    const src = esc(`/f${path}?t=${Date.now()}`);
    content.innerHTML = kind === 'image' ? `<div class="imgview enter"><img src="${src}"></div>`
      : kind === 'pdf' ? `<iframe src="${src}"></iframe>`
      : `<iframe sandbox="allow-scripts allow-forms allow-popups" src="${src}"></iframe>`;
    $('bar').innerHTML = crumb(path, kind) + barActions(path, kind);
    document.title = `${name} · 本地工作台`;
    return;
  }

  const d = await api(`/api/doc?p=${encodeURIComponent(path)}`);
  if (S.view?.type !== 'doc' || S.view.path !== path) return;
  document.title = `${d.meta.title || name} · 本地工作台`;
  const tags = [d.meta.type, d.meta.status].filter(Boolean).map((t) => `<span class="pill${t === 'draft' ? ' warn' : ''}">${esc(t)}</span>`).join('');
  const stat = d.git?.code === 'mod' ? `<span class="stat" title="未提交的改动"><span class="a">+${d.git.added}</span><span class="r">−${d.git.removed}</span></span>`
    : d.git?.code === 'new' ? '<span class="pill ok">新文件</span>' : '';
  $('bar').innerHTML = `${crumb(path, 'md')}${tags}${stat}
    <div class="mini-seg" id="doc-mode"><button data-m="read" class="${S.docMode === 'read' ? 'on' : ''}">${ic('book-open', 'xs')}预览</button><button data-m="diff" class="${S.docMode === 'diff' ? 'on' : ''}">${ic('git-compare', 'xs')}对比</button></div>
    ${barActions(path, 'md')}`;

  if (S.docMode === 'diff') return showDiff(path);
  content.innerHTML = `<div class="docwrap"><article class="doc">${d.html}</article><div class="aside" id="aside"></div></div>`;
  if (!keepScroll) content.firstElementChild.classList.add('enter');
  content.scrollTop = keepScroll ? top : 0;
  decorate();
  drawAside(d.relations);
  if (extra?.startsWith('q=')) highlight(extra.slice(2));
  else if (extra) document.getElementById(extra)?.scrollIntoView();
  else if (!keepScroll && d.git?.code === 'mod') content.querySelector('.doc .chg')?.scrollIntoView({ block: 'center' });
}

// 代码块加复制按钮，Mermaid 图渲染成图
async function decorate() {
  const doc = $('content').querySelector('.doc');
  for (const pre of doc.querySelectorAll('pre')) {
    if (pre.querySelector('.language-mermaid')) continue;
    pre.insertAdjacentHTML('beforeend', `<button class="ibtn copy" title="复制">${ic('copy')}</button>`);
  }
  doc.addEventListener('click', (e) => {
    const b = e.target.closest('.copy');
    if (!b) return;
    navigator.clipboard.writeText(b.parentElement.querySelector('code').textContent);
    toast('已复制');
  });
  const blocks = doc.querySelectorAll('code.language-mermaid');
  if (!blocks.length) return;
  const { default: mermaid } = await import('/vendor/mermaid/mermaid.esm.min.mjs');
  mermaid.initialize({ startOnLoad: false, theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default', securityLevel: 'strict' });
  for (const [i, code] of [...blocks].entries()) {
    try {
      const { svg } = await mermaid.render(`mmd-${Date.now()}-${i}`, code.textContent);
      code.parentElement.outerHTML = `<div class="mermaid-box">${svg}</div>`;
    } catch {
      // 图有语法错误时保留原文
    }
  }
}

// 搜索结果打开后，定位并高亮第一处命中
function highlight(term) {
  const doc = $('content').querySelector('.doc');
  const re = new RegExp(escRe(term), 'i');
  const walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const m = node.data.match(re);
    if (!m) continue;
    const range = document.createRange();
    range.setStart(node, m.index);
    range.setEnd(node, m.index + m[0].length);
    const mark = document.createElement('mark');
    mark.className = 'hl';
    range.surroundContents(mark);
    mark.scrollIntoView({ block: 'center' });
    return;
  }
}

let tocObserver = null;
function drawAside(rel) {
  const aside = $('aside');
  const heads = [...$('content').querySelectorAll('.doc h2, .doc h3')];
  heads.forEach((h, i) => (h.id ||= `h-${i}`));
  const groups = [['up', '上级'], ['down', '下级'], ['out', '引用了'], ['in', '被引用']].filter(([k]) => rel[k]?.length);
  let html = '';
  if (heads.length >= 3) {
    html += `<div class="block"><nav class="toc" id="toc"><div class="sub">${ic('list', 'xs')}本页目录</div>${heads
      .map((h) => `<a href="#" data-id="${h.id}" class="${h.tagName.toLowerCase()}">${esc(h.textContent)}</a>`).join('')}</nav></div>`;
  }
  if (groups.length) {
    html += `<div class="block rel"><div class="sub">${ic('git-fork', 'xs')}关联文档</div>${groups
      .map(([k, label]) => `<div class="lab">${label}</div>${rel[k].map((f) => `<a href="${fileHash(f.path)}"><span class="ft ${f.spec ? 'spec' : 'md'}">${ic(f.spec ? 'scroll-text' : 'file-text', 'xs')}</span><span class="ell">${esc(f.title)}</span></a>`).join('')}`)
      .join('')}</div>`;
  }
  if (!html) return aside.remove();
  aside.innerHTML = html;
  const toc = $('toc');
  if (!toc) return;
  toc.addEventListener('click', (e) => {
    if (!e.target.dataset.id) return;
    e.preventDefault();
    document.getElementById(e.target.dataset.id).scrollIntoView({ behavior: 'smooth' });
  });
  tocObserver?.disconnect();
  tocObserver = new IntersectionObserver((entries) => {
    const vis = entries.filter((x) => x.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
    if (!vis) return;
    toc.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.dataset.id === vis.target.id));
  }, { root: $('content'), rootMargin: '0px 0px -70% 0px' });
  heads.forEach((h) => tocObserver.observe(h));
}

// ---------------- 源码对比 ----------------
async function showDiff(path) {
  const d = await api(`/api/diff?p=${encodeURIComponent(path)}`);
  const content = $('content');
  if (!d) {
    content.innerHTML = `<div class="welcome enter"><div class="logo">${ic('git-compare', 'lg')}</div><h2>没有可对比的版本</h2><p>这个文件不在 git 仓库里，或者还没有提交过。</p></div>`;
    return;
  }
  const head = d.base === 'worktree'
    ? `<span class="pill warn">${ic('git-branch', 'xs')}未提交的改动</span><span>和最近一次提交相比</span>`
    : `<span class="pill">${ic('git-commit-horizontal', 'xs')}${esc(d.hash)}</span><b class="ell">${esc(d.label)}</b><span>${ago(d.time)}</span>`;
  const added = d.ops.filter((o) => o.t === '+').length;
  const removed = d.ops.filter((o) => o.t === '-').length;
  content.innerHTML = `<div class="diffview enter"><div class="diffhead">${head}<span class="grow" style="flex:1"></span><span class="stat"><span class="a">+${added}</span><span class="r">−${removed}</span></span></div><div class="diffbox" id="diffbox"></div></div>`;
  drawDiff(d.ops, new Set());
}

// 只显示改动附近 3 行，其余未改动的折起来
function drawDiff(ops, opened) {
  const keep = new Array(ops.length).fill(false);
  ops.forEach((o, i) => {
    if (o.t === ' ') return;
    for (let k = Math.max(0, i - 3); k <= Math.min(ops.length - 1, i + 3); k++) keep[k] = true;
  });
  let html = '';
  let i = 0;
  while (i < ops.length) {
    if (keep[i] || opened.has(i)) {
      const o = ops[i];
      html += `<div class="dl ${o.t === '+' ? 'add' : o.t === '-' ? 'del' : ''}"><span>${o.t === '-' ? '' : o.n}</span><span>${o.t === ' ' ? '' : o.t === '+' ? '+' : '−'}</span><span>${esc(o.text) || ' '}</span></div>`;
      i++;
      continue;
    }
    const start = i;
    while (i < ops.length && !keep[i] && !opened.has(i)) i++;
    html += `<button class="fold" data-from="${start}" data-to="${i}">${ic('chevrons-up-down', 'xs')}展开 ${i - start} 行未改动的内容</button>`;
  }
  const box = $('diffbox');
  box.innerHTML = html || '<div class="none" style="margin:12px">两个版本内容相同</div>';
  box.onclick = (e) => {
    const b = e.target.closest('.fold');
    if (!b) return;
    for (let k = Number(b.dataset.from); k < Number(b.dataset.to); k++) opened.add(k);
    drawDiff(ops, opened);
  };
}

// 顶栏按钮：切换预览和对比、用其他应用打开
document.addEventListener('click', async (e) => {
  const mode = e.target.closest('#doc-mode [data-m]');
  if (mode && S.view?.type === 'doc') {
    S.docMode = mode.dataset.m;
    return showDoc(S.view.path, null, false);
  }
  const open = e.target.closest('[data-open]');
  if (open && S.view?.type === 'doc') {
    await post('/api/open', { path: S.view.path, how: open.dataset.open });
  }
});
