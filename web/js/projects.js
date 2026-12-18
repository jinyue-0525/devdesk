// 左栏：项目列表、添加和移除项目、设置
import { loadFiles, drawDocs } from './docs.js';
import { show } from './main.js';
import { drawServices, loadServices } from './services.js';
import { S, fileHash, matchKind } from './state.js';
import { $, api, avatar, confirmBox, esc, home, ic, popover, post, toast, transition } from './ui.js';

export function drawProjects() {
  document.body.classList.toggle('empty', !S.projects.length);
  $('projects').innerHTML = S.projects
    .map((p) => {
      const a = avatar(p.name);
      return `<div class="proj${p.path === S.project ? ' on' : ''}" data-path="${esc(p.path)}" title="${esc(home(p.path))}">
        <span class="avatar" style="${a.style}">${esc(a.letter)}</span>
        <span class="n ell">${esc(p.name)}</span>
        ${S.changed.has(p.path) ? '<i class="fresh"></i>' : ''}
        <button class="ibtn" data-rm="${esc(p.path)}" title="从工作台移除">${ic('x')}</button>
      </div>`;
    })
    .join('');
  const cur = S.projects.find((p) => p.path === S.project);
  if (!cur) return;
  const a = avatar(cur.name);
  $('p-avatar').style = a.style;
  $('p-avatar').textContent = a.letter;
  $('p-name').textContent = cur.name;
  $('p-path').innerHTML = `<bdi>${esc(home(cur.path))}</bdi>`;
}

export async function loadProjects() {
  S.projects = await api('/api/projects');
  if (!S.projects.some((p) => p.path === S.project)) S.project = S.projects[0]?.path || '';
  localStorage.setItem('dd-project', S.project);
  drawProjects();
}

export async function selectProject(path, keepView) {
  S.project = path;
  localStorage.setItem('dd-project', path);
  S.changed.delete(path);
  $('q').value = '';
  await Promise.all([loadFiles(false), loadServices(false)]);
  transition(() => {
    drawProjects();
    drawDocs();
    drawServices();
  });
  if (keepView) return;
  const first = S.files.find(matchKind);
  if (first) location.hash = fileHash(first.path);
  else {
    history.replaceState(null, '', location.pathname);
    show();
  }
}

export async function addProject() {
  const { path } = await post('/api/projects/pick');
  if (!path) return;
  await loadProjects();
  toast(`已添加 ${path.split('/').pop()}`);
  selectProject(path);
}

$('projects').addEventListener('click', async (e) => {
  const rm = e.target.closest('[data-rm]');
  if (rm) {
    const name = rm.dataset.rm.split('/').pop();
    if (!(await confirmBox(`移除「${name}」？`, '只是从工作台移除，项目文件不会受影响，之后可以重新添加。', '移除'))) return;
    await api(`/api/projects?path=${encodeURIComponent(rm.dataset.rm)}`, { method: 'DELETE' });
    await loadProjects();
    toast(`已移除 ${name}`);
    return selectProject(S.project);
  }
  const row = e.target.closest('.proj');
  if (row && row.dataset.path !== S.project) selectProject(row.dataset.path);
});
$('add-project').addEventListener('click', addProject);

// 设置：选择打开文件用的编辑器
$('settings').addEventListener('click', async (e) => {
  const anchor = e.currentTarget;
  const { editors } = await api('/api/settings');
  const { el, close } = popover(anchor, `<h4>打开文件用的编辑器</h4>${editors
    .map((x) => `<button class="opt${x.current ? ' on' : ''}" data-ed="${esc(x.name)}"><span class="grow">${esc(x.name)}</span>${x.current ? ic('check') : ''}</button>`)
    .join('')}`);
  el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-ed]');
    if (!b) return;
    await post('/api/settings', { editor: b.dataset.ed });
    close();
    toast(`编辑器改为 ${b.dataset.ed}`);
  });
});
