// 入口：路由、实时更新、初始化
import { drawDocs, drawKinds, loadFiles, reloadFiles, showDoc } from './docs.js';
import './palette.js';
import { addProject, drawProjects, loadProjects, selectProject } from './projects.js';
import { drawServices, loadServices, showEdit, showService, stopLog } from './services.js';
import { S, fileHash, matchKind, projectOf } from './state.js';
import { $, esc, ic, toast } from './ui.js';

// 路由：#d:文件[::定位]、#s:服务、#new、#e:服务
export function show() {
  stopLog();
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('d:')) {
    const [path, extra] = h.slice(2).split('::');
    const same = S.view?.type === 'doc' && S.view.path === path;
    S.view = { type: 'doc', path };
    const owner = projectOf(path);
    if (owner && owner.path !== S.project) selectProject(owner.path, true);
    if (!same || extra) showDoc(path, extra, false);
  } else if (h.startsWith('s:')) {
    S.view = { type: 'svc', id: h.slice(2) };
    showService(S.view.id);
  } else if (h === 'new' || h.startsWith('e:')) {
    S.view = { type: 'edit' };
    showEdit(h.startsWith('e:') ? h.slice(2) : null);
  } else {
    S.view = null;
    $('bar').innerHTML = '';
    document.title = '本地工作台';
    $('content').innerHTML = S.projects.length
      ? `<div class="welcome enter"><div class="logo">${ic('layers', 'lg')}</div><h2>${esc(S.projects.find((p) => p.path === S.project)?.name || '')}</h2><p>从左边选一份文档或一个服务，或者按 ⌘K 搜索。</p></div>`
      : `<div class="welcome enter"><div class="logo">${ic('layers', 'lg')}</div><h2>欢迎使用本地工作台</h2><p>添加一个项目文件夹，就能实时预览它的文档、管理它的开发服务。</p><button class="btn primary" id="welcome-add">${ic('folder-plus')}添加项目</button></div>`;
    $('welcome-add')?.addEventListener('click', addProject);
  }
  drawServices();
  drawDocs();
}
window.addEventListener('hashchange', show);

// ---------------- 实时更新 ----------------
function flash() {
  const c = $('content');
  c.classList.remove('flash');
  void c.offsetWidth;
  c.classList.add('flash');
}

async function onFile(path, project) {
  if (project !== S.project) {
    S.changed.add(project);
    return drawProjects();
  }
  await reloadFiles();
  const v = S.view;
  if (v?.type === 'doc' && (v.path === path || $('content').innerHTML.includes(path))) {
    await showDoc(v.path, null, true);
    flash();
  } else if (S.follow && path.endsWith('.md') && (!v || v.type === 'doc')) {
    location.hash = fileHash(path);
    toast(`已打开刚改动的 ${path.split('/').pop()}`);
  }
}

const events = new EventSource('/api/events');
events.onmessage = async (e) => {
  const ev = JSON.parse(e.data);
  if (ev.type === 'file') onFile(ev.path, ev.project);
  if (ev.type === 'files' && ev.project === S.project) reloadFiles();
  if (ev.type === 'git' && ev.project === S.project) {
    await reloadFiles();
    if (S.view?.type === 'doc' && S.view.path.endsWith('.md')) showDoc(S.view.path, null, true);
  }
  if (ev.type === 'services') loadServices();
};
// 工作台重启后重新连上时，把数据整体刷新一遍
let connected = false;
events.onopen = () => {
  if (connected) Promise.all([loadProjects(), loadFiles(), loadServices()]);
  connected = true;
};
setInterval(() => document.visibilityState === 'visible' && drawDocs(), 60000);

// ---------------- 初始化 ----------------
drawKinds();
loadProjects()
  .then(() => Promise.all([loadFiles(false), loadServices(false)]))
  .then(() => {
    if (location.hash) return show();
    const first = S.files.find(matchKind);
    if (first) location.hash = fileHash(first.path);
    else show();
  });
