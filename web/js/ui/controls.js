// 几个到处用的小控件的模板
import { html, icon } from '../core/dom.js';

// 分段选择：一排互斥的选项，选中的那块会滑过去。options: [{ value, label, icon, tip }]，点击时执行 act，值在 data-value 里
export const segmented = (act, options, value) => html`
  <div class="seg" style="--n:${options.length};--i:${options.findIndex((o) => o.value === value)}">
    <span class="seg-thumb"></span>
    ${options.map((o) => html`<button class="${o.value === value && 'on'}" data-act="${act}" data-value="${o.value}" data-tip="${o.tip}">${o.icon && icon(o.icon)}${o.label}</button>`)}
  </div>`;

// 状态小圆点。state 是服务的状态：running、building、starting、queued、stopping、stopped、failed
export const dot = (state) => html`<span class="dot ${state}"></span>`;

// 空状态：一个图标加一句话
export const empty = (name, text) => html`<div class="empty">${icon(name)}<span>${text}</span></div>`;
