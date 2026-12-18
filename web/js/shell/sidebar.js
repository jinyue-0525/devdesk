// 侧栏的框架：项目标题和菜单、筛选框、拖动调宽、收起，以及断线提示
import { register, run } from '../core/actions.js';
import { $, html, icon, render } from '../core/dom.js';
import { tilde } from '../core/format.js';
import { go, href } from '../core/router.js';
import { set, state, watch } from '../core/store.js';
import { currentProject } from '../data/projects.js';
import { menu } from '../ui/layer.js';

const [MIN, MAX, DEFAULT] = [240, 520, 300];
const app = $('#app');
const filter = $('#filter');

function drawHead() {
  const p = currentProject();
  render($('#project-head'), p && html`
    <h1 class="ell" data-tip="${tilde(p.path)}">${p.name}</h1>
    ${p.branch && html`<span class="branch" data-tip="当前分支">${icon('git-branch', 'xs')}<span class="ell">${p.branch}</span></span>`}
    <span class="grow"></span>
    <button class="icon-btn" data-act="project.menu" data-tip="项目操作">${icon('ellipsis')}</button>`);
}

function layout() {
  app.style.setProperty('--side-w', `${state.sideWidth}px`);
  app.classList.toggle('side-hidden', state.sideHidden || !state.projects.length);
  app.classList.toggle('offline', !state.online);
}

register({
  'project.menu': (_data, el) => menu(el, [
    { icon: 'house', label: '概览', run: () => go(href.home()) },
    { icon: 'folder-search', label: '在访达中显示', run: () => run('file.open', { path: state.project, how: 'reveal' }) },
    { icon: 'copy', label: '复制路径', run: () => run('copy', { text: state.project }) },
    null,
    { icon: 'folder-x', label: '从工作台移除', danger: true, run: () => run('project.remove') },
  ], { align: 'end' }),
  'side.toggle': () => set({ sideHidden: !state.sideHidden }),
});

// 筛选框：输入即筛选，Esc 清空
filter.addEventListener('input', () => set({ query: filter.value }));
filter.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  filter.value = '';
  set({ query: '' });
  filter.blur();
});
watch(['query'], () => {
  if (filter.value !== state.query) filter.value = state.query;
});

// 拖动分隔条调宽：拖的时候直接改宽度（跟手，不带过渡），松手才记下来；双击恢复默认宽度
const resizer = $('#resizer');
resizer.addEventListener('pointerdown', (e) => {
  const offset = e.clientX - state.sideWidth;
  const width = (m) => Math.max(MIN, Math.min(m.clientX - offset, MAX));
  const move = (m) => app.style.setProperty('--side-w', `${width(m)}px`);
  resizer.setPointerCapture(e.pointerId);
  app.classList.add('resizing');
  resizer.addEventListener('pointermove', move);
  resizer.addEventListener('pointerup', (up) => {
    resizer.removeEventListener('pointermove', move);
    app.classList.remove('resizing');
    set({ sideWidth: width(up) });
  }, { once: true });
});
resizer.addEventListener('dblclick', () => set({ sideWidth: DEFAULT }));

// ⌘B 收起或展开侧栏，/ 跳到筛选框
document.addEventListener('keydown', (e) => {
  const typing = e.target.matches('input, textarea, select');
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    run('side.toggle');
  } else if (e.key === '/' && !typing && !state.sideHidden) {
    e.preventDefault();
    filter.focus();
  }
});

watch(['projects', 'project'], drawHead);
watch(['sideWidth', 'sideHidden', 'online', 'projects'], layout);
layout();
