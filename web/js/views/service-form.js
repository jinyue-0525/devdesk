// 添加和编辑服务的对话框
import { register } from '../core/actions.js';
import { $, html, icon, on, render } from '../core/dom.js';
import { baseName, within } from '../core/format.js';
import { go, href } from '../core/router.js';
import { state } from '../core/store.js';
import { listening, removeService, saveService, serviceOf } from '../data/services.js';
import { dot } from '../ui/controls.js';
import { confirm, dialog } from '../ui/layer.js';
import { toast } from '../ui/toast.js';

async function openForm(id) {
  const s = serviceOf(id) || { name: '', cwd: state.project, cmd: '', build: '', port: '' };
  const { el, close } = dialog(html`
    <form class="form">
      <h3>${id ? '编辑服务' : '添加服务'}</h3>
      <div class="form-row">
        <label class="grow">名称<input name="name" value="${s.name}" placeholder="前端" required autocomplete="off"></label>
        <label class="narrow">端口<input name="port" class="mono" value="${s.port || ''}" placeholder="5666" inputmode="numeric" autocomplete="off"></label>
      </div>
      <label>目录<input name="cwd" class="mono" value="${s.cwd}" required spellcheck="false" autocomplete="off"></label>
      <label>启动命令<input name="cmd" class="mono" value="${s.cmd}" placeholder="pnpm dev" required spellcheck="false" autocomplete="off"></label>
      <label>构建命令<input name="build" class="mono" value="${s.build}" placeholder="可不填，每次启动前先运行" spellcheck="false" autocomplete="off"></label>
      <div class="running"></div>
      <div class="dialog-actions">
        ${id && html`<button type="button" class="btn danger" data-delete>${icon('trash-2')}删除</button>`}
        <span class="grow"></span>
        <button type="button" class="btn" data-cancel>取消</button>
        <button class="btn primary">${icon('check')}保存</button>
      </div>
    </form>`);
  const form = $('form', el);
  const fields = form.elements;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const saved = await saveService({ id, ...Object.fromEntries(new FormData(form)) });
    close();
    toast(id ? '已保存' : '已添加服务');
    go(href.svc(saved.id));
  });
  $('[data-cancel]', el).addEventListener('click', close);
  $('[data-delete]', el)?.addEventListener('click', async () => {
    if (!(await confirm({ title: `删除服务「${s.name}」？`, text: '正在运行的会先停止。删除后需要重新添加。', ok: '删除' }))) return;
    await removeService(id);
    close();
    toast(`已删除 ${s.name}`);
  });
  fields.name.focus();
  if (id) return;

  // 添加时列出项目里已经在监听端口、还没登记成服务的进程，点一下把它的信息填进表单
  const taken = new Set(state.services.map((x) => x.port));
  const found = (await listening()).filter((p) => within(state.project, p.cwd) && !p.ports.some((port) => taken.has(port)));
  if (!found.length || !el.isConnected) return;
  render($('.running', el), html`
    <h4>项目里正在运行的进程，点一下填入</h4>
    ${found.map((p, i) => html`
      <button type="button" class="row" data-fill="${i}">${dot('running')}<span class="note">:${p.ports.join(' :')}</span><span class="name ell mono">${p.cmd}</span></button>`)}`);
  on(el, 'click', '[data-fill]', (_e, button) => {
    const p = found[button.dataset.fill];
    Object.assign(fields.name, { value: baseName(p.cwd) });
    Object.assign(fields.cwd, { value: p.cwd });
    Object.assign(fields.cmd, { value: p.cmd });
    Object.assign(fields.port, { value: p.ports[0] });
    fields.name.select();
  });
}

register({
  'service.new': () => openForm(),
  'service.edit': ({ id }) => openForm(id),
});
