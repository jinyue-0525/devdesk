// 实时同步：把工作台推来的变化合进页面状态
import { get } from '../core/api.js';
import { onLive } from '../core/live.js';
import { set, state } from '../core/store.js';
import { loadFiles, patchFile } from './files.js';
import { currentProject, loadProjects, selectProject } from './projects.js';
import { loadServices } from './services.js';

export async function loadSettings() {
  set({ settings: await get('/api/settings') });
}

onLive('file', ({ project, path, entry }) => {
  if (project === state.project) patchFile(path, entry);
  else if (!state.unseen.includes(project)) set({ unseen: [...state.unseen, project] });
});
onLive('files', ({ project }) => project === state.project && loadFiles());
// 提交、切分支之后：文件上的未提交标记和项目的分支名都可能变
onLive('git', ({ project }) => project === state.project && Promise.all([loadFiles(), loadProjects()]));
onLive('services', loadServices);
// 项目在别处（命令行、另一个标签页）添加或移除了
onLive('projects', async () => {
  await loadProjects();
  if (!currentProject()) await selectProject(state.projects[0]?.path || '');
});
onLive('reconnect', () => Promise.all([loadProjects(), loadFiles(), loadServices()]));
