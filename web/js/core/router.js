// 路由：地址栏 # 后面的部分决定右边显示什么。#/ 概览，#/doc/<文件路径> 预览文件，#/svc/<服务 id> 服务
import { set } from './store.js';

const query = (params = {}) => {
  const text = new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString();
  return text && `?${text}`;
};

export const href = {
  home: () => '#/',
  doc: (path, params) => `#/doc/${encodeURIComponent(path)}${query(params)}`,
  svc: (id) => `#/svc/${id}`,
};

function sync() {
  const [head, search] = location.hash.replace(/^#\/?/, '').split('?');
  const [name, arg = ''] = head.split('/');
  set({ route: { name: name || 'home', arg: decodeURIComponent(arg), params: Object.fromEntries(new URLSearchParams(search)) } });
}

export const go = (hash) => {
  location.hash = hash;
};

// 换地址但不留历史记录（切换预览 / 对比这类不值得“后退”的变化）
export function replace(hash) {
  history.replaceState(null, '', hash);
  sync();
}

addEventListener('hashchange', sync);
export const startRouter = sync;
