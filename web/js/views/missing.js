// 地址指向的文件不在项目里：被删了、移走了，或者地址写错了
import { html, render } from '../core/dom.js';
import { empty } from '../ui/controls.js';
import { crumbs } from './file-bar.js';

export const notice = html`<div class="notice">${empty('file-x', '这个文件已经不在了')}</div>`;

export function mount(route, { bar, body }) {
  render(bar, crumbs(route.arg));
  render(body, notice);
}
