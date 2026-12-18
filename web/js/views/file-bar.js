// 预览文件时顶栏上共用的两块：文件位置，和“用别的应用打开”的按钮
import { fileUrl } from '../core/api.js';
import { html, icon } from '../core/dom.js';
import { baseName } from '../core/format.js';
import { state } from '../core/store.js';
import { FILE_ICON, fileOf, isDrawio, kindOf } from '../data/files.js';

// 文件在项目里的位置：目录是淡的，文件名是深的
export function crumbs(path) {
  const dir = path.slice(state.project.length + 1, -baseName(path).length - 1);
  const type = fileOf(path)?.spec ? 'spec' : kindOf(path);
  return html`
    <div class="crumbs">
      <span class="file-icon ${type}">${icon(FILE_ICON[type])}</span>
      ${dir && html`<span class="crumb-dir ell"><bdi>${dir.replaceAll('/', ' / ')}</bdi></span>${icon('chevron-right', 'xs')}`}
      <b class="ell">${baseName(path)}</b>
    </div>`;
}

export const fileActions = (path) => html`
  ${isDrawio(path) && html`<button class="btn" data-act="file.open" data-how="drawio" data-path="${path}">${icon('pen-tool')}在 draw.io 中编辑</button>`}
  ${kindOf(path) === 'md' && html`<button class="icon-btn" data-act="doc.edit" data-tip="在编辑器中打开，跳到正在看的位置">${icon('square-pen')}</button>`}
  <button class="icon-btn" data-act="file.open" data-how="reveal" data-path="${path}" data-tip="在访达中显示">${icon('folder-search')}</button>
  <a class="icon-btn" href="${fileUrl(path)}" target="_blank" data-tip="在新标签页打开原文件">${icon('external-link')}</a>`;
