// 可缩放、可拖动的画布，用来看图片和图表。
// 触控板双指滑动是平移，捏合或按住 ⌘ 滚动是缩放；按住拖动也是平移；双击在“适应窗口”和“原始大小”之间切换
import { $, html, icon, on } from '../core/dom.js';
import { dialog } from './layer.js';

const MARGIN = 64;   // 适应窗口时四周留的空

export const zoomControls = html`
  <div class="zoom">
    <button class="icon-btn" data-zoom="out" data-tip="缩小">${icon('zoom-out')}</button>
    <button class="zoom-value" data-zoom="actual" data-tip="原始大小"></button>
    <button class="icon-btn" data-zoom="in" data-tip="放大">${icon('zoom-in')}</button>
    <button class="icon-btn" data-zoom="fit" data-tip="适应窗口">${icon('maximize')}</button>
  </div>`;

// 在 host 里显示 content（图片或 SVG）。controls 是放了 zoomControls 的元素。内容的原始尺寸用 setSize 告诉它
export function viewer(host, content, controls) {
  const size = { width: 1, height: 1 };
  let [scale, x, y, fitted] = [1, 0, 0, true];
  host.classList.add('viewer');
  host.replaceChildren(content);

  // 直接改宽高而不是用 scale 变换，矢量图放大后依然清晰
  const apply = () => {
    content.style.width = `${size.width * scale}px`;
    content.style.height = `${size.height * scale}px`;
    content.style.transform = `translate(${x}px, ${y}px)`;
    $('.zoom-value', controls).textContent = `${Math.round(scale * 100)}%`;
  };
  const fitScale = () => Math.min((host.clientWidth - MARGIN) / size.width, (host.clientHeight - MARGIN) / size.height, 1);
  const fit = () => {
    scale = fitScale();
    x = (host.clientWidth - size.width * scale) / 2;
    y = (host.clientHeight - size.height * scale) / 2;
    fitted = true;
    apply();
  };
  // 缩放到 next 倍，画面上 (cx, cy) 这一点保持不动
  const zoomTo = (next, cx = host.clientWidth / 2, cy = host.clientHeight / 2) => {
    next = Math.max(0.05, Math.min(next, 20));
    x = cx - (cx - x) * (next / scale);
    y = cy - (cy - y) * (next / scale);
    scale = next;
    fitted = false;
    apply();
  };
  // 点按钮和双击时带过渡，滚轮和拖动时要跟手所以不带
  const glide = (change) => {
    content.classList.add('gliding');
    change();
    setTimeout(() => content.classList.remove('gliding'), 240);
  };
  const point = (e) => {
    const box = host.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  const actions = {
    in: () => glide(() => zoomTo(scale * 1.25)),
    out: () => glide(() => zoomTo(scale / 1.25)),
    actual: () => glide(() => zoomTo(1)),
    fit: () => glide(fit),
  };

  host.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) return zoomTo(scale * Math.exp(-e.deltaY * 0.01), ...point(e));
    x -= e.deltaX;
    y -= e.deltaY;
    fitted = false;
    apply();
  }, { passive: false });
  host.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const [startX, startY] = [e.clientX - x, e.clientY - y];
    const move = (m) => {
      x = m.clientX - startX;
      y = m.clientY - startY;
      fitted = false;
      apply();
    };
    host.setPointerCapture(e.pointerId);
    host.classList.add('dragging');
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerup', () => {
      host.classList.remove('dragging');
      host.removeEventListener('pointermove', move);
    }, { once: true });
  });
  host.addEventListener('dblclick', (e) => glide(() => (Math.abs(scale - fitScale()) < 0.01 ? zoomTo(1, ...point(e)) : fit())));
  on(controls, 'click', '[data-zoom]', (_e, button) => actions[button.dataset.zoom]());
  // 窗口大小变了（比如收起侧栏），还处在“适应窗口”时跟着重新适应
  new ResizeObserver(() => fitted && fit()).observe(host);

  return {
    setSize(width, height) {
      Object.assign(size, { width, height });
      fit();
    },
  };
}

// 全屏看一张图或一个图表
export function lightbox(content, width, height) {
  const { el, close } = dialog(html`
    <div class="lightbox-stage"></div>
    <div class="lightbox-bar">${zoomControls}<button class="icon-btn" data-close data-tip="关闭">${icon('x')}</button></div>`, { kind: 'lightbox' });
  viewer($('.lightbox-stage', el), content, el).setSize(width, height);
  $('[data-close]', el).addEventListener('click', close);
}
