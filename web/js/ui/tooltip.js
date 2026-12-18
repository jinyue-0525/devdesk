// 提示气泡：元素上写 data-tip="文字" 就有，data-tip-side="right" 让它出现在右边（默认在下面）。
// 被省略号截断的文字（.ell）不用写，鼠标移上去自动显示全文
import { $ } from '../core/dom.js';

const DELAY = 450;
let target = null;   // 鼠标正停在哪个带提示的元素上
let bubble = null;
let timer = null;
let warmUntil = 0;   // 刚看过一个提示，紧接着移到下一个时不用再等

function show() {
  const text = target.dataset.tip || target.textContent;
  bubble = document.createElement('div');
  bubble.className = 'tip';
  bubble.textContent = text;
  $('#layers').append(bubble);
  const a = target.getBoundingClientRect();
  const [w, h] = [bubble.offsetWidth, bubble.offsetHeight];
  const right = target.dataset.tipSide === 'right';
  const below = a.bottom + 8 + h < innerHeight;
  const x = right ? a.right + 8 : a.left + a.width / 2 - w / 2;
  const y = right ? a.top + a.height / 2 - h / 2 : below ? a.bottom + 8 : a.top - 8 - h;
  bubble.style.left = `${Math.max(6, Math.min(x, innerWidth - w - 6))}px`;
  bubble.style.top = `${y}px`;
}

function hide() {
  clearTimeout(timer);
  if (bubble) warmUntil = Date.now() + 300;
  bubble?.remove();
  bubble = target = null;
}

document.addEventListener('mouseover', (e) => {
  const clipped = e.target.closest?.('.ell');
  const next = clipped?.scrollWidth > clipped?.clientWidth ? clipped : e.target.closest?.('[data-tip]');
  if (next === target) return;
  hide();
  if (!next) return;
  target = next;
  timer = setTimeout(show, Date.now() < warmUntil ? 0 : DELAY);
});
document.addEventListener('mousedown', hide, true);
document.addEventListener('wheel', hide, { capture: true, passive: true });
document.addEventListener('keydown', hide, true);
