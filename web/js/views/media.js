// 图片、PDF、HTML 的预览。图片可以缩放和拖动，还能和历史版本并排对比；PDF 和 HTML 放在框架里，HTML 运行在沙箱中
import { fileUrl, get } from '../core/api.js';
import { html, on, render } from '../core/dom.js';
import { baseName } from '../core/format.js';
import { onLive } from '../core/live.js';
import { replace } from '../core/router.js';
import { watch } from '../core/store.js';
import { fileOf, kindOf } from '../data/files.js';
import { empty } from '../ui/controls.js';
import { track } from '../ui/progress.js';
import { viewer, zoomControls } from '../ui/viewer.js';
import { pickVersion, versionHead } from './diff.js';
import { crumbs, fileActions, modeSwitch } from './file-bar.js';

const GAP = 56;   // 并排对比时两张图之间的空，按图片的像素算

// 图片的前后两版并排放在同一块画布里，一起缩放和拖动。rev：看哪次提交，空着是未提交的改动（没有时是最近一次提交）
async function compare(body, bar, path, rev) {
  const file = fileOf(path);
  const data = await track(get('/api/versions', { path, ...(rev && { rev }) }));
  if (!body.isConnected) return;
  if (!data) return render(body, html`<div class="notice">${empty('git-compare', '这个文件不在 git 仓库里，没有可对比的版本')}</div>`);
  const labels = data.commit ? { before: '这次提交之前', after: '这次提交之后' } : { before: '上次提交', after: '现在' };
  if (!data.before) labels.after += '（新增的文件）';
  const sides = ['before', 'after'].filter((side) => data[side]);
  const images = await Promise.all(sides.map(async (side) => {
    // 地址带上文件的修改时间，文件一改就取新的
    const img = Object.assign(new Image(), { src: `/api/blob?${new URLSearchParams({ path, side, v: file.mtime, ...(rev && { rev }) })}` });
    img.classList.toggle('adaptive', Boolean(file.adaptive));
    await img.decode();
    return img;
  }));
  if (!body.isConnected) return;

  body.classList.add('compare');
  render(body, html`${versionHead(data)}<div class="stage"></div>`);
  on(body, 'click', '[data-versions]', (_e, button) => pickVersion(button, path, data));
  // 每张图占的宽度和它的原始宽度成比例，两张图就保持着同一个缩放倍数
  const width = images.reduce((sum, img) => sum + img.naturalWidth, 0) + GAP * (images.length - 1);
  const pair = document.createElement('div');
  pair.className = 'pair';
  pair.style.gridTemplateColumns = images.map((img) => `minmax(0, ${img.naturalWidth}fr)`).join(' ');
  pair.style.columnGap = `${(GAP / width) * 100}%`;
  images.forEach((img, i) => {
    const figure = document.createElement('figure');
    figure.append(Object.assign(document.createElement('figcaption'), { textContent: labels[sides[i]] }), img);
    pair.append(figure);
  });
  viewer(body.lastElementChild, pair, bar).setSize(width, Math.max(...images.map((img) => img.naturalHeight)));
}

export function mount(route, { bar, body }) {
  const path = route.arg;
  const image = kindOf(path) === 'image';
  const mtime = () => fileOf(path)?.mtime;
  document.title = `${baseName(path)} · 本地工作台`;
  render(bar, html`${crumbs(path)}<span class="grow"></span>${image && html`${modeSwitch(route.params)}${zoomControls}`}${fileActions(path)}`);

  if (image && route.params.mode === 'diff') {
    const shown = mtime();
    compare(body, bar, path, route.params.rev);
    // 文件改了、提交了：对比的两版可能都变了，整个重来
    const reload = () => replace(location.hash);
    const stops = [watch(['files'], () => mtime() !== shown && reload()), onLive('git', reload)];
    return { unmount: () => stops.forEach((stop) => stop()) };
  }

  // 地址里带着文件的修改时间：文件一改地址就变，下面据此换上新内容
  const url = () => fileUrl(path, mtime());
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
