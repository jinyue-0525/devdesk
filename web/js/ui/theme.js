// 深色 / 浅色。偏好有三种：跟随系统（system）、浅色（light）、深色（dark）
import { set, state } from '../core/store.js';

const system = matchMedia('(prefers-color-scheme: dark)');
const root = document.documentElement;
const resolve = (pref) => (pref === 'system' ? (system.matches ? 'dark' : 'light') : pref);

export const currentTheme = () => root.dataset.theme;

// 换主题。给了 origin（被点的按钮）时，新主题从按钮的位置一圈圈铺开
export function setTheme(pref, origin) {
  const next = resolve(pref);
  const apply = () => {
    root.dataset.theme = next;
    set({ theme: pref });
  };
  if (!origin || next === currentTheme() || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply();
  const box = origin.getBoundingClientRect();
  const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.classList.add('theme-switching');
  const transition = document.startViewTransition(apply);
  transition.ready.then(() => root.animate(
    { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
    { duration: 460, easing: 'cubic-bezier(.4, 0, .2, 1)', pseudoElement: '::view-transition-new(root)' },
  ));
  transition.finished.then(() => root.classList.remove('theme-switching'));
}

// 跟随系统时，系统切换了深浅色就跟着换
system.addEventListener('change', () => state.theme === 'system' && setTheme('system'));
