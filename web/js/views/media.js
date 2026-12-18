// 图片、PDF、HTML 的预览。图片可以缩放和拖动；PDF 和 HTML 放在框架里，HTML 运行在沙箱中
import { fileUrl } from '../core/api.js';
import { html, render } from '../core/dom.js';
import { baseName } from '../core/format.js';
import { watch } from '../core/store.js';
import { fileOf, kindOf } from '../data/files.js';
import { viewer, zoomControls } from '../ui/viewer.js';
import { crumbs, fileActions } from './file-bar.js';

export function mount(route, { bar, body }) {
  const path = route.arg;
  const image = kindOf(path) === 'image';
  // 地址里带着文件的修改时间：文件一改地址就变，下面据此换上新内容
  const url = () => fileUrl(path, fileOf(path)?.mtime);
  document.title = `${baseName(path)} · 本地工作台`;
  render(bar, html`${crumbs(path)}<span class="grow"></span>${image && zoomControls}${fileActions(path)}`);

  const el = document.createElement(image ? 'img' : 'iframe');
  if (kindOf(path) === 'html') el.setAttribute('sandbox', 'allow-scripts allow-forms allow-popups');
  if (image) {
    el.classList.toggle('adaptive', Boolean(fileOf(path)?.adaptive));
    const view = viewer(body, el, bar);
    // 第一次加载、或者图的尺寸变了，重新适应窗口；只是内容变了就保持当前的缩放
    let size = '';
    el.addEventListener('load', () => {
      if (size === `${el.naturalWidth}x${el.naturalHeight}`) return;
      size = `${el.naturalWidth}x${el.naturalHeight}`;
      view.setSize(el.naturalWidth, el.naturalHeight);
    });
  } else {
    body.classList.add('framed');
    body.append(el);
  }
  el.src = url();

  return {
    unmount: watch(['files'], () => {
      if (!el.src.endsWith(url())) el.src = url();
    }),
  };
}
