// 页面基础：查找元素、带自动转义的 HTML 模板、就地更新的渲染、事件委托
export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// ---------- 模板 ----------
class Html {
  constructor(text) {
    this.text = text;
  }

  toString() {
    return this.text;
  }
}

const ENTITY = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ENTITY[c]);

// 模板里的值：html`` 和 raw() 的结果原样放入，数组逐项拼接，空值和 false 不输出，其余一律转义
const fill = (value) => (value instanceof Html ? value.text
  : Array.isArray(value) ? value.map(fill).join('')
  : value == null || value === false ? ''
  : escape(value));

export const html = (strings, ...values) => new Html(strings.reduce((out, s, i) => out + fill(values[i - 1]) + s));
export const raw = (text) => new Html(text);
export const icon = (name, size = '') => raw(`<svg class="i ${size}" aria-hidden="true"><use href="#i-${name}"/></svg>`);

// ---------- 渲染 ----------
// 把 from 的子节点改成和 to 一样：对得上的节点就地改属性和文字，对不上的才增删。
// 节点不换，CSS 过渡自然生效，输入焦点、滚动位置、图片都不受重画影响。带 data-key 的节点按 key 对应（列表换顺序时用）
export function morph(from, to) {
  const keyed = new Map();
  for (const child of from.children) if (child.dataset.key) keyed.set(child.dataset.key, child);
  let cursor = from.firstChild;
  for (const next of [...to.childNodes]) {
    const key = next.dataset?.key;
    const match = key ? keyed.get(key) : cursor && !cursor.dataset?.key && cursor.nodeName === next.nodeName ? cursor : null;
    if (!match) {
      from.insertBefore(next, cursor);
      continue;
    }
    if (match === cursor) cursor = cursor.nextSibling;
    else from.insertBefore(match, cursor);
    keyed.delete(key);
    if (match.nodeType !== Node.ELEMENT_NODE) {
      if (match.data !== next.data) match.data = next.data;
      continue;
    }
    for (const { name, value } of next.attributes) if (match.getAttribute(name) !== value) match.setAttribute(name, value);
    for (const { name } of [...match.attributes]) if (!next.hasAttribute(name)) match.removeAttribute(name);
    morph(match, next);
  }
  while (cursor) {
    const dead = cursor;
    cursor = cursor.nextSibling;
    dead.remove();
  }
}

export function fragment(template) {
  const holder = document.createElement('template');
  holder.innerHTML = String(template);
  return holder.content;
}

const rendered = new WeakMap();
// 把模板渲染进元素（给空值就是清空）；内容和上次一样就什么都不做
export function render(el, template) {
  const text = template ? String(template) : '';
  if (rendered.get(el) === text) return;
  rendered.set(el, text);
  morph(el, fragment(text));
}

// ---------- 事件和动画 ----------
// 事件委托：root 里匹配 selector 的元素上发生事件时调用 handler(事件, 那个元素)
export function on(root, type, selector, handler, options) {
  root.addEventListener(type, (e) => {
    const el = e.target.closest?.(selector);
    if (el && root.contains(el)) handler(e, el);
  }, options);
}

// 播完离场动画再移除
export function leave(el) {
  el.classList.add('out');
  return Promise.allSettled(el.getAnimations().map((a) => a.finished)).then(() => el.remove());
}
