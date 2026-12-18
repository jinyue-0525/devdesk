// 显示用的小函数：路径、时间、时长
import { html } from './dom.js';

export const tilde = (path) => path.replace(/^\/Users\/[^/]+(?=\/|$)/, '~');
export const baseName = (path) => path.slice(path.lastIndexOf('/') + 1);
export const within = (dir, path) => path === dir || path.startsWith(`${dir}/`);

export function ago(time) {
  const s = (Date.now() - time) / 1000;
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
  return new Date(time).toLocaleDateString();
}

export function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
  return `${Math.floor(s / 86400)} 天 ${Math.floor((s % 86400) / 3600)} 小时`;
}

// 会自己走的时间：agoTag 是“多久以前”，sinceTag 是“已经过了多久”
export const agoTag = (time) => html`<time data-ago="${time}">${ago(time)}</time>`;
export const sinceTag = (time) => html`<time data-since="${time}">${duration(Date.now() - time)}</time>`;

setInterval(() => {
  for (const el of document.querySelectorAll('time[data-since]')) el.textContent = duration(Date.now() - el.dataset.since);
}, 1000);
setInterval(() => {
  for (const el of document.querySelectorAll('time[data-ago]')) el.textContent = ago(Number(el.dataset.ago));
}, 30_000);
