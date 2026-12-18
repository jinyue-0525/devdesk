// 当前项目的开发服务
import { del, get, post } from '../core/api.js';
import { within } from '../core/format.js';
import { set, state } from '../core/store.js';

// 各个状态怎么显示：文字和色调
export const STATE = {
  running: { label: '运行中', tone: 'ok' },
  starting: { label: '启动中', tone: 'info' },
  queued: { label: '排队中', tone: '' },
  stopping: { label: '正在停止', tone: 'warn' },
  stopped: { label: '已停止', tone: '' },
  failed: { label: '异常退出', tone: 'bad' },
};

export const serviceOf = (id) => state.services.find((s) => s.id === id);
// 有进程在（运行中、启动中或正在停止）
export const isUp = (s) => ['running', 'starting', 'stopping'].includes(s.status.state);
// 进程不是从工作台启动的
export const isExternal = (s) => Boolean(s.status.pid && !s.status.owned);

export const fetchServices = async (project) => (await get('/api/services')).filter((s) => within(project, s.cwd));

export async function loadServices() {
  set({ services: state.project ? await fetchServices(state.project) : [] });
}

// 下面这些操作做完都重新取一次列表，界面马上反映结果
const then = (request) => request.finally(loadServices);

export const control = (id, action) => then(post(`/api/services/${action}`, null, { id }));
export const startAll = () => then(post('/api/services/start-all', null, { project: state.project }));
export const stopAll = () => then(post('/api/services/stop-all', null, { project: state.project }));
export const saveService = (fields) => then(post('/api/services', fields));
export const removeService = (id) => then(del('/api/services', { id }));

// 调整顺序：页面上先换好，再告诉工作台
export function reorderServices(ids) {
  set({ services: ids.map(serviceOf) });
  return post('/api/services/order', { ids });
}

export const listening = () => get('/api/listening');
