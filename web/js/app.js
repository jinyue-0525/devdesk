// 入口：把各部分装起来，按地址决定右边显示哪个页面
import './ui/tooltip.js';
import './shell/operations.js';
import './shell/rail.js';
import './shell/sidebar.js';
import './shell/services-list.js';
import './shell/docs-list.js';
import './shell/palette.js';
import './shell/settings.js';
import './shell/follow.js';
import './views/service-form.js';
import { $ } from './core/dom.js';
import { connect } from './core/live.js';
import { startRouter } from './core/router.js';
import { state, watch } from './core/store.js';
import { fileOf, kindOf } from './data/files.js';
import { loadProjects, ownerOf, selectProject } from './data/projects.js';
import { loadSettings } from './data/sync.js';
import { track } from './ui/progress.js';
import { toast } from './ui/toast.js';
import * as home from './views/home.js';
import * as markdown from './views/markdown.js';
import * as media from './views/media.js';
import * as missing from './views/missing.js';
import * as service from './views/service.js';

// 地址对应的页面。每个页面的 mount(route, { bar, body }) 把自己画进顶栏和内容区，返回 { update, unmount }
const viewFor = (route) => (route.name === 'svc' ? service : route.name !== 'doc' ? home : !fileOf(route.arg) ? missing : kindOf(route.arg) === 'md' ? markdown : media);

let current = null;   // 正显示的页面：{ key, view }

async function showRoute() {
  const { route } = state;
  // 打开的是别的项目里的文件：先切到那个项目
  const owner = route.name === 'doc' && ownerOf(route.arg);
  if (owner && owner.path !== state.project) await track(selectProject(owner.path));
  const key = `${route.name}/${route.arg}`;
  // 同一个页面只是参数变了（比如切到对比）：页面自己会处理的就地更新，不会的重新装一遍
  if (current?.key === key && current.view?.update) return current.view.update(route);
  current?.view?.unmount?.();
  // 每个页面都拿到全新的顶栏和内容区，上一个页面绑的事件随旧元素一起消失
  const bar = document.createElement('div');
  const body = document.createElement('div');
  bar.className = 'bar';
  body.className = 'view';
  $('#bar').replaceChildren(bar);
  $('#view').replaceChildren(body);
  current = { key, view: viewFor(route).mount(route, { bar, body }) };
}

// 没有专门处理的出错统一提示出来；断线期间的请求失败不提示，左下角已经在显示“连接断开”
addEventListener('unhandledrejection', (e) => state.online && toast(e.reason?.message || String(e.reason), 'bad'));

await Promise.all([loadProjects(), loadSettings()]);
await selectProject(state.projects.some((p) => p.path === state.project) ? state.project : state.projects[0]?.path || '');
watch(['route'], showRoute);
startRouter();
connect();
$('#app').classList.remove('booting');
