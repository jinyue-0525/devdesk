// 用户操作：项目和服务的增删启停，带上确认和提示。登记成操作后，界面上的按钮和命令面板都走这里
import { post } from '../core/api.js';
import { register } from '../core/actions.js';
import { go, href } from '../core/router.js';
import { state } from '../core/store.js';
import { currentProject, pickProject, removeProject, selectProject } from '../data/projects.js';
import { control, isExternal, isUp, serviceOf, startAll, stopAll } from '../data/services.js';
import { confirm } from '../ui/layer.js';
import { track } from '../ui/progress.js';
import { toast } from '../ui/toast.js';

const DONE = { start: '正在启动', stop: '已停止', restart: '正在重启' };
const VERB = { stop: '停止', restart: '重启' };

async function controlService(id, action) {
  const s = serviceOf(id);
  // 不是工作台启动的进程，结束之前先问一句
  if (action !== 'start' && isExternal(s) && !(await confirm({ title: `${VERB[action]}「${s.name}」？`, text: `这个进程（${s.status.pid}）不是从工作台启动的，会被直接结束。`, ok: VERB[action] }))) return;
  await control(id, action);
  toast(`${DONE[action]} ${s.name}`);
  // 启动之后切到它的页面看日志
  if (action !== 'stop') go(href.svc(id));
}

register({
  'service.start': ({ id }) => controlService(id, 'start'),
  'service.stop': ({ id }) => controlService(id, 'stop'),
  'service.restart': ({ id }) => controlService(id, 'restart'),

  async 'services.start'() {
    await startAll();
    toast('按顺序启动中：前一个就绪后再启动下一个');
  },
  async 'services.stop'() {
    if (state.services.some((s) => isUp(s) && isExternal(s))
      && !(await confirm({ title: '全部停止？', text: '其中有不是从工作台启动的进程，也会一起结束。', ok: '全部停止' }))) return;
    await stopAll();
    toast('已全部停止');
  },

  async 'project.add'() {
    const path = await pickProject();
    if (!path) return;
    go(href.home());
    toast(`已添加 ${currentProject().name}`);
  },
  async 'project.select'({ path }) {
    if (path !== state.project) await track(selectProject(path));
    go(href.home());
  },
  async 'project.remove'() {
    const { name, path } = currentProject();
    if (!(await confirm({ title: `移除「${name}」？`, text: '只是从工作台移除，项目里的文件不受影响，之后可以重新添加。', ok: '移除' }))) return;
    await removeProject(path);
    go(href.home());
    toast(`已移除 ${name}`);
  },

  // 用其他应用打开项目里的文件。how：editor（编辑器）、drawio、reveal（在访达中显示）
  'file.open': ({ path, how, line }) => post('/api/open', { path, how, line: Number(line) || undefined }),
  async copy({ text }) {
    await navigator.clipboard.writeText(text);
    toast('已复制');
  },
});
