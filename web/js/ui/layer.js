// 浮层：对话框、弹出面板、菜单共用一套开合逻辑。Esc 关最上面的一层
import { $, $$, html, icon, leave, on } from '../core/dom.js';

const stack = [];
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !stack.length) return;
  e.preventDefault();
  stack.at(-1)();
});

// 把元素作为新的一层显示出来，返回关闭它的函数
function open(el, onClose) {
  $('#layers').append(el);
  const close = () => {
    if (!stack.includes(close)) return;
    stack.splice(stack.indexOf(close), 1);
    leave(el);
    onClose?.();
  };
  stack.push(close);
  return close;
}

// ---------- 对话框 ----------
// 居中的对话框，点四周的遮罩关闭。返回 { el, close }
export function dialog(content, { onClose, kind = '' } = {}) {
  const overlay = document.createElement('div');
  overlay.className = `overlay ${kind}`;
  overlay.innerHTML = `<div class="dialog" role="dialog" aria-modal="true">${content}</div>`;
  const close = open(overlay, onClose);
  overlay.addEventListener('mousedown', (e) => e.target === overlay && close());
  return { el: overlay.firstElementChild, close };
}

// 要用户确认的操作，返回是否确认
export function confirm({ title, text, ok = '确定' }) {
  return new Promise((resolve) => {
    let answer = false;
    const { el, close } = dialog(html`
      <div class="confirm">
        <div class="confirm-icon">${icon('triangle-alert', 'lg')}</div>
        <h3>${title}</h3>
        <p>${text}</p>
        <div class="dialog-actions"><button class="btn" data-answer="">取消</button><button class="btn danger solid" data-answer="yes">${ok}</button></div>
      </div>`, { onClose: () => resolve(answer) });
    on(el, 'click', '[data-answer]', (_e, button) => {
      answer = Boolean(button.dataset.answer);
      close();
    });
    $('[data-answer=yes]', el).focus();
  });
}

// ---------- 弹出面板 ----------
const anchored = new WeakMap();   // 锚点元素 → 关闭它那个面板的函数

// 贴着锚点元素弹出一个面板，点外面或按 Esc 关闭；面板已经开着时再调一次是关掉它（返回 null）。
// side：出现在锚点的下面（bottom）、上面（top）还是右边（right）；align：和锚点的哪一边对齐（start / end）
export function popover(anchor, content, { side = 'bottom', align = 'start', onClose } = {}) {
  if (anchored.has(anchor)) return anchored.get(anchor)() ?? null;
  const el = document.createElement('div');
  el.className = 'popover';
  el.innerHTML = String(content);
  const outside = (e) => !el.contains(e.target) && !anchor.contains(e.target) && close();
  const close = open(el, () => {
    anchored.delete(anchor);
    anchor.classList.remove('open');
    document.removeEventListener('mousedown', outside, true);
    onClose?.();
  });
  anchored.set(anchor, close);
  anchor.classList.add('open');
  document.addEventListener('mousedown', outside, true);

  // 放不下就翻到另一边，并且不超出窗口
  const a = anchor.getBoundingClientRect();
  const [w, h, gap, edge] = [el.offsetWidth, el.offsetHeight, 6, 8];
  const flip = side === 'bottom' && a.bottom + gap + h > innerHeight - edge && a.top - gap - h > edge;
  const above = side === 'top' || flip || (side === 'right' && align === 'end');
  const x = side === 'right' ? a.right + gap : align === 'end' ? a.right - w : a.left;
  const y = side === 'right' ? (align === 'end' ? a.bottom - h : a.top) : above ? a.top - gap - h : a.bottom + gap;
  el.style.left = `${Math.max(edge, Math.min(x, innerWidth - w - edge))}px`;
  el.style.top = `${Math.max(edge, Math.min(y, innerHeight - h - edge))}px`;
  el.style.transformOrigin = `${align === 'end' && side !== 'right' ? 'right' : 'left'} ${above ? 'bottom' : 'top'}`;
  return { el, close };
}

// 菜单。每一项：{ icon, label, hint, checked, danger, run }，{ heading } 是小标题，null 是分隔线
export function menu(anchor, items, options) {
  const pop = popover(anchor, html`<div class="menu" role="menu">${items.map((item, i) => (!item ? html`<hr>`
    : item.heading ? html`<div class="menu-head">${item.heading}</div>`
    : html`<button class="menu-item ${item.danger && 'danger'} ${item.checked && 'on'}" data-i="${i}" role="menuitem">
        ${item.icon && icon(item.icon)}<span class="grow ell">${item.label}</span>${item.hint && html`<small>${item.hint}</small>`}${item.checked && icon('check')}
      </button>`))}</div>`, options);
  if (!pop) return;
  on(pop.el, 'click', '.menu-item', (_e, button) => {
    pop.close();
    items[button.dataset.i].run();
  });
  // 上下键在菜单项之间移动
  pop.el.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = $$('.menu-item', pop.el);
    list.at((list.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length).focus();
  });
  $('.menu-item', pop.el)?.focus({ focusVisible: false });
  return pop;
}
