// 页面状态：改了哪一项，订阅那一项的界面就各自重画一次
// 会记在浏览器里、下次打开还在的几项，以及它们的默认值
const SAVED = { project: '', kind: 'spec', follow: true, closed: [], theme: 'system', sideWidth: 300, sideHidden: false, wrap: false };
const storageKey = (key) => `devdesk.${key}`;

export const state = {
  projects: [],     // [{ path, name, branch }]
  files: [],        // 当前项目里能预览的文件，新改的在前
  services: [],     // 当前项目的服务
  settings: { editor: '', editors: [] },
  route: { name: 'home', arg: '', params: {} },
  query: '',        // 侧栏的筛选词
  unseen: [],       // 有新改动、还没切过去看的项目
  online: true,     // 和工作台的实时连接是否正常
  ...Object.fromEntries(Object.keys(SAVED).map((key) => [key, JSON.parse(localStorage.getItem(storageKey(key))) ?? SAVED[key]])),
};

const watchers = new Map();   // 状态名 → 订阅它的函数
const dirty = new Set();

// 一轮里改了多少项都只通知一次；同一个函数订阅了多项也只调一次
function flush() {
  const run = new Set([...dirty].flatMap((key) => [...(watchers.get(key) || [])]));
  dirty.clear();
  for (const fn of run) fn(state);
}

export function set(patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (state[key] === value) continue;
    state[key] = value;
    if (key in SAVED) localStorage.setItem(storageKey(key), JSON.stringify(value));
    if (!dirty.size) queueMicrotask(flush);
    dirty.add(key);
  }
}

// 订阅几项状态，返回取消订阅的函数
export function watch(keys, fn) {
  for (const key of keys) {
    if (!watchers.has(key)) watchers.set(key, new Set());
    watchers.get(key).add(fn);
  }
  return () => keys.forEach((key) => watchers.get(key).delete(fn));
}
