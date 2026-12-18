// 项目概览：服务的状态，未提交的和最近改动的文档
import { $, html, icon, render } from '../core/dom.js';
import { agoTag, duration, sinceTag, tilde } from '../core/format.js';
import { href } from '../core/router.js';
import { state, watch } from '../core/store.js';
import { FILE_ICON, GIT, typeOf } from '../data/files.js';
import { currentProject } from '../data/projects.js';
import { STATE, isExternal, isUp, stateLabel } from '../data/services.js';
import { hue, initials } from '../shell/rail.js';
import { dot, empty } from '../ui/controls.js';

const LIST_MAX = 8;

function serviceCard(s) {
  const { state: st, since, ready, wrongPort, ports } = s.status;
  const up = isUp(s);
  const detail = st === 'building' ? html`已经构建了 ${sinceTag(since)}`
    : st === 'starting' ? html`已经等了 ${sinceTag(since)}`
    : st === 'running' && since ? html`已运行 ${sinceTag(since)}${ready && `，启动用时 ${duration(ready - since)}`}`
    : isExternal(s) ? '不是从工作台启动的'
    : st === 'failed' ? `退出码 ${s.exit}` : '';
  return html`
    <a class="card service ${st}" href="${href.svc(s.id)}" data-key="${s.id}">
      <div class="card-head">
        ${dot(st)}<b class="ell">${s.name}</b>
        <button class="icon-btn ${up ? 'halt' : 'go'}" data-act="service.${up ? 'stop' : 'start'}" data-id="${s.id}" data-tip="${up ? '停止' : '启动'}">${icon(up ? 'square' : 'play')}</button>
      </div>
      <div class="card-main">
        <span class="tone ${STATE[st].tone}">${stateLabel(s)}</span>
        ${wrongPort ? html`<span class="tone warn">实际端口 ${ports.join('、')}</span>` : s.port && html`<span class="mono">localhost:${s.port}</span>`}
      </div>
      <div class="card-foot">${detail}</div>
    </a>`;
}

const fileRow = (f) => html`
  <a class="row file" href="${href.doc(f.path)}" data-key="${f.path}">
    <span class="file-icon ${typeOf(f)}">${icon(FILE_ICON[typeOf(f)])}</span>
    <span class="name"><span class="ell">${f.title}</span>${f.dir && html`<small class="ell"><bdi>${f.dir}</bdi></small>`}</span>
    ${f.git && html`<span class="git ${f.git}" data-tip="${GIT[f.git].tip}">${GIT[f.git].mark}</span>`}
    <span class="note">${agoTag(f.mtime)}</span>
  </a>`;

const welcome = html`
  <div class="welcome">
    <div class="logo">${icon('layers')}</div>
    <h1>本地工作台</h1>
    <p>添加一个项目文件夹，实时预览里面的文档，管理它的开发服务。</p>
    <button class="btn primary" data-act="project.add">${icon('folder-plus')}添加项目</button>
  </div>`;

function page(p) {
  const { files, services } = state;
  const uncommitted = files.filter((f) => f.git);
  const [label] = initials([p.name]);
  return html`
    <div class="page">
      <header class="hero">
        <span class="avatar big" style="--hue:${hue(p.name)}">${label}</span>
        <div class="hero-text">
          <h1 class="ell">${p.name}</h1>
          <div class="hero-meta">
            <span class="mono ell">${tilde(p.path)}</span>
            ${p.branch && html`<span class="branch">${icon('git-branch', 'xs')}${p.branch}</span>`}
            <span>${files.length} 个文件</span>
          </div>
        </div>
      </header>

      <section>
        <h2 class="label">服务<span class="grow"></span>
          ${services.length > 1 && html`<button class="btn small" data-act="services.start">${icon('play')}全部启动</button>`}
          ${services.length > 1 && services.some(isUp) && html`<button class="btn small" data-act="services.stop">${icon('square')}全部停止</button>`}
        </h2>
        <div class="cards">
          ${services.map(serviceCard)}
          <button class="card add" data-act="service.new">${icon('plus')}添加服务</button>
        </div>
      </section>

      <div class="columns">
        <section>
          <h2 class="label">未提交的文档<span class="count">${uncommitted.length || ''}</span></h2>
          <div class="panel">${uncommitted.length ? uncommitted.slice(0, LIST_MAX).map(fileRow) : empty('circle-check', '没有未提交的文档')}</div>
        </section>
        <section>
          <h2 class="label">最近改动</h2>
          <div class="panel">${files.length ? files.slice(0, LIST_MAX).map(fileRow) : empty('file-search', '这个项目里还没有能预览的文件')}</div>
        </section>
      </div>
    </div>`;
}

export function mount(_route, { bar, body }) {
  const draw = () => {
    const p = currentProject();
    document.title = p ? `${p.name} · 本地工作台` : '本地工作台';
    render(bar, p && html`<div class="crumbs">${icon('house')}<b>概览</b></div>`);
    render(body, p ? page(p) : welcome);
  };
  draw();
  return { unmount: watch(['projects', 'project', 'files', 'services'], draw) };
}
