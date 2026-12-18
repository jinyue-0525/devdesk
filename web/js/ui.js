// 通用的小工具：请求、图标、提示、确认框
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const home = (p) => p.replace(/^\/Users\/[^/]+\//, '~/');
export const ic = (name, cls = 'sm') => `<svg class="i ${cls}"><use href="/icons.svg#${name}"/></svg>`;
export const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const api = (url, opts = {}) =>
  fetch(url, { ...opts, headers: { 'X-Devdesk': '1', 'Content-Type': 'application/json' } }).then(async (r) => {
    const d = await r.json();
    if (d?.error) throw new Error(d.error);
    return d;
  });
export const post = (url, body) => api(url, { method: 'POST', body: body && JSON.stringify(body) });

export function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
  return new Date(ms).toLocaleDateString();
}

export function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
  return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
}

// 按名字生成固定的渐变色头像
export function avatar(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  const letter = name.replace(/^yx[-_]/i, '').slice(0, 1).toUpperCase();
  return { letter, style: `background:linear-gradient(135deg,hsl(${h} 70% 55%),hsl(${(h + 40) % 360} 75% 48%))` };
}

export function transition(fn) {
  if (document.startViewTransition) document.startViewTransition(fn);
  else fn();
}

export function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span class="${type}">${ic(type === 'ok' ? 'circle-check' : 'circle-alert', '')}</span><span>${esc(msg)}</span>`;
  $('toasts').append(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  }, type === 'ok' ? 2600 : 5000);
}

export function confirmBox(title, text, okText = '确定') {
  return new Promise((resolve) => {
    const o = document.createElement('div');
    o.className = 'overlay center';
    o.innerHTML = `<div class="dialog"><div class="ic">${ic('triangle-alert', 'lg')}</div><h3>${esc(title)}</h3><p>${esc(text)}</p>
      <div class="ops"><button class="btn" data-v="0">取消</button><button class="btn danger" data-v="1">${esc(okText)}</button></div></div>`;
    const done = (v) => {
      o.remove();
      document.removeEventListener('keydown', key);
      resolve(v);
    };
    const key = (e) => e.key === 'Escape' && done(false);
    o.addEventListener('click', (e) => {
      if (e.target === o) done(false);
      if (e.target.dataset.v) done(e.target.dataset.v === '1');
    });
    document.addEventListener('keydown', key);
    document.body.append(o);
    o.querySelector('[data-v="1"]').focus();
  });
}

// 在元素附近弹出一个小面板，点外面关闭
export function popover(anchor, html) {
  document.querySelector('.pop')?.remove();
  const el = document.createElement('div');
  el.className = 'pop';
  el.innerHTML = html;
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  el.style.left = `${r.left}px`;
  el.style.top = `${r.top - el.offsetHeight - 8}px`;
  const close = (e) => {
    if (e && (el.contains(e.target) || anchor.contains(e.target))) return;
    el.remove();
    document.removeEventListener('mousedown', close);
  };
  setTimeout(() => document.addEventListener('mousedown', close));
  return { el, close: () => close() };
}
