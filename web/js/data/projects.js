// 项目：列表、当前项目、切换、添加和移除
import { del, get, post } from '../core/api.js';
import { within } from '../core/format.js';
import { set, state } from '../core/store.js';
import { fetchFiles } from './files.js';
import { fetchServices } from './services.js';

export const currentProject = () => state.projects.find((p) => p.path === state.project);
// 文件属于哪个项目；项目互相嵌套时取最里面的
export const ownerOf = (path) => state.projects.filter((p) => within(p.path, path)).sort((a, b) => b.path.length - a.path.length)[0];

export async function loadProjects() {
  set({ projects: await get('/api/projects') });
}

// 切到一个项目：文件和服务都取回来之后一起换上，界面只变一次
export async function selectProject(path) {
  const [files, services] = path ? await Promise.all([fetchFiles(path), fetchServices(path)]) : [[], []];
  set({ project: path, files, services, query: '', unseen: state.unseen.filter((p) => p !== path) });
}

// 弹出系统的文件夹选择框；选了就加进来并切过去，返回选中的路径
export async function pickProject() {
  const { path } = await post('/api/projects/pick');
  if (!path) return null;
  await loadProjects();
  await selectProject(path);
  return path;
}

export async function removeProject(path) {
  await del('/api/projects', { path });
  await loadProjects();
  if (path === state.project) await selectProject(state.projects[0]?.path || '');
}
