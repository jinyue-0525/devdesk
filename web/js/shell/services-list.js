// 侧栏里的服务列表：状态、一键启停、拖动排序（顺序就是“全部启动”的先后）
import { $, $$, html, icon, on, render } from '../core/dom.js';
import { sinceTag } from '../core/format.js';
import { href } from '../core/router.js';
import { state, watch } from '../core/store.js';
import { isUp, reorderServices, stateLabel } from '../data/services.js';
import { dot } from '../ui/controls.js';

const list = $('#svc-list');

// 名字右边的小字：平时是端口，有情况时说情况
function note(s) {
  const { state: st, wrongPort, ports, since } = s.status;
  if (wrongPort) return html`<span class="note warn" data-tip="配置的端口是 ${s.port}，实际监听的不一样">:${ports.join(' :')}</span>`;
  if (st === 'building' || st === 'starting') return html`<span class="note">${sinceTag(since)}</span>`;
  if (st === 'queued') return html`<span class="note">排队中</span>`;
  if (st === 'failed') return html`<span class="note bad">${stateLabel(s)}</span>`;
  return s.port && html`<span class="note">:${s.port}</span>`;
}

function row(s) {
  const up = isUp(s);
  const active = state.route.name === 'svc' && state.route.arg === s.id;
  return html`
    <a class="row svc ${active && 'on'}" href="${href.svc(s.id)}" data-key="${s.id}" data-id="${s.id}" draggable="true" style="--vt:svc-${s.id}">
      ${dot(s.status.state)}<span class="name ell">${s.name}</span>${note(s)}
      <button class="icon-btn ${up ? 'halt' : 'go'}" data-act="service.${up ? 'stop' : 'start'}" data-id="${s.id}" data-tip="${up ? '停止' : '启动'}">${icon(up ? 'square' : 'play')}</button>
    </a>`;
}

function draw() {
  const { services } = state;
  const up = services.filter(isUp).length;
  render($('#svc-head'), html`
    <span>服务</span><span class="count">${services.length > 0 && `${up}/${services.length}`}</span><span class="grow"></span>
    ${services.length > 1 && html`<button class="icon-btn go" data-act="services.start" data-tip="按顺序全部启动">${icon('play')}</button>`}
    ${services.length > 1 && up > 0 && html`<button class="icon-btn halt" data-act="services.stop" data-tip="全部停止">${icon('square')}</button>`}
    <button class="icon-btn" data-act="service.new" data-tip="添加服务">${icon('plus')}</button>`);
  render(list, services.length ? html`${services.map(row)}` : html`<button class="row add" data-act="service.new">${icon('plus')}<span>添加这个项目的服务</span></button>`);
}

// ---------- 拖动排序 ----------
let dragging = null;   // 正在拖的服务 id
const clearDrop = () => $$('[data-drop]', list).forEach((el) => delete el.dataset.drop);

on(list, 'dragstart', '.svc', (e, el) => {
  dragging = el.dataset.id;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', el.dataset.id);
  el.classList.add('dragging');
});
on(list, 'dragend', '.svc', (_e, el) => {
  dragging = null;
  el.classList.remove('dragging');
  clearDrop();
});
on(list, 'dragover', '.svc', (e, el) => {
  if (!dragging) return;
  e.preventDefault();
  const box = el.getBoundingClientRect();
  clearDrop();
  if (el.dataset.id !== dragging) el.dataset.drop = e.clientY > box.top + box.height / 2 ? 'after' : 'before';
});
on(list, 'drop', '.svc', (e, el) => {
  e.preventDefault();
  if (el.dataset.id === dragging) return;
  const ids = state.services.map((s) => s.id).filter((id) => id !== dragging);
  ids.splice(ids.indexOf(el.dataset.id) + (el.dataset.drop === 'after' ? 1 : 0), 0, dragging);
  // 各行滑到新位置：换顺序前后各拍一张，浏览器自己补中间的动画
  list.classList.add('reordering');
  document.startViewTransition(async () => {
    reorderServices(ids);
    await null;
  }).finished.then(() => list.classList.remove('reordering'));
});

watch(['services', 'route'], draw);
