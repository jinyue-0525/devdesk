// ⌘K 搜索面板：文档标题、文档正文、服务、项目
import { selectProject } from './projects.js';
import { S, FILE_ICON, fileHash, fileType, svcHash } from './state.js';
import { $, api, esc, escRe, home, ic } from './ui.js';

export function openPalette() {
  if (document.querySelector('.palette')) return;
  const o = document.createElement('div');
  o.className = 'overlay';
  o.innerHTML = `<div class="palette"><div class="in">${ic('search', '')}<input placeholder="搜索文档标题和正文、服务、项目…"></div><div class="list"></div>
    <footer><span><span class="kbd">↑</span><span class="kbd">↓</span>选择</span><span><span class="kbd">↵</span>打开</span><span><span class="kbd">esc</span>关闭</span></footer></div>`;
  document.body.append(o);
  const input = o.querySelector('input');
  const listEl = o.querySelector('.list');
  let items = [];
  let idx = 0;
  let content = [];
  let timer = null;
  let seq = 0;
  const close = () => o.remove();
  const mark = (text, q) => (q ? esc(text).replace(new RegExp(`(${escRe(esc(q))})`, 'gi'), '<mark>$1</mark>') : esc(text));

  const render = () => {
    const q = input.value.trim();
    const lq = q.toLowerCase();
    const hit = (t) => !lq || t.toLowerCase().includes(lq);
    const docs = S.files.filter((f) => f.kind === 'md' && hit(`${f.title} ${f.dir} ${f.path.split('/').pop()}`))
      .sort((a, b) => b.spec - a.spec || b.mtime - a.mtime).slice(0, q ? 12 : 30);
    const seen = new Set(docs.map((f) => f.path));
    const body = content.filter((r) => !seen.has(r.path) && r.count);
    items = [
      ...docs.map((f) => ({ group: '文档', icon: FILE_ICON[fileType(f)], cls: fileType(f), title: mark(f.title, q), sub: esc(f.dir === '.' ? '' : f.dir), go: () => (location.hash = fileHash(f.path)) })),
      ...body.map((r) => ({
        group: '正文', icon: r.spec ? 'scroll-text' : 'file-text', cls: r.spec ? 'spec' : 'md', title: esc(r.title), sub: mark(r.hits[0].text, q), cnt: `${r.count} 处`,
        go: () => (location.hash = fileHash(r.path, `q=${q}`)),
      })),
      ...S.services.filter((s) => hit(s.name)).map((s) => ({ group: '服务', icon: 'server', cls: 'md', title: mark(s.name, q), sub: s.port ? `localhost:${s.port}` : '', go: () => (location.hash = svcHash(s.id)) })),
      ...S.projects.filter((p) => hit(p.name)).map((p) => ({ group: '项目', icon: 'folder-git-2', cls: 'spec', title: mark(p.name, q), sub: esc(home(p.path)), go: () => selectProject(p.path) })),
    ];
    idx = Math.min(idx, Math.max(items.length - 1, 0));
    let last = '';
    listEl.innerHTML = items.map((it, i) => {
      const g = it.group !== last ? `<div class="group">${it.group}</div>` : '';
      last = it.group;
      return `${g}<div class="item${i === idx ? ' on' : ''}" data-i="${i}"><span class="ft ${it.cls}">${ic(it.icon, 'xs')}</span><span class="n"><span class="ell" style="display:block">${it.title}</span>${it.sub ? `<small class="ell">${it.sub}</small>` : ''}</span>${it.cnt ? `<span class="cnt">${it.cnt}</span>` : ''}</div>`;
    }).join('') || `<div class="none" style="margin:8px">${ic('file-search')}没有结果</div>`;
    listEl.querySelector('.item.on')?.scrollIntoView({ block: 'nearest' });
  };

  input.addEventListener('input', () => {
    idx = 0;
    content = [];
    render();
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) return;
    // 正文搜索走服务端，停止输入 150 毫秒后再查
    const my = ++seq;
    timer = setTimeout(async () => {
      const r = await api(`/api/search?project=${encodeURIComponent(S.project)}&q=${encodeURIComponent(q)}`);
      if (my !== seq || !document.contains(o)) return;
      content = r;
      render();
    }, 150);
  });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') idx = Math.min(idx + 1, items.length - 1);
    else if (e.key === 'ArrowUp') idx = Math.max(idx - 1, 0);
    else if (e.key === 'Enter' && items[idx]) {
      close();
      return items[idx].go();
    } else if (e.key === 'Escape') return close();
    else return;
    e.preventDefault();
    render();
  });
  listEl.addEventListener('click', (e) => {
    const it = e.target.closest('.item');
    if (!it) return;
    close();
    items[it.dataset.i].go();
  });
  o.addEventListener('mousedown', (e) => e.target === o && close());
  render();
  input.focus();
}

$('open-cmd').addEventListener('click', openPalette);
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openPalette();
  }
});
