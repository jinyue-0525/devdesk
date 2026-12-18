// 和工作台保持一条实时连接：文件、git、服务一有变化就通知订阅的地方
import { set } from './store.js';

const listeners = new Map();   // 事件类型 → 处理函数

const emit = (type, event) => listeners.get(type)?.forEach((fn) => fn(event));

// 订阅一类事件（file、files、git、services，以及断线重连后的 reconnect），返回取消订阅的函数
export function onLive(type, fn) {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
  return () => listeners.get(type).delete(fn);
}

export function connect() {
  const source = new EventSource('/api/events');
  let opened = false;
  source.onopen = () => {
    set({ online: true });
    // 工作台重启过，期间的变化都没收到，让各处整体刷新一遍
    if (opened) emit('reconnect');
    opened = true;
  };
  source.onerror = () => set({ online: false });
  source.onmessage = (e) => {
    const event = JSON.parse(e.data);
    emit(event.type, event);
  };
}
