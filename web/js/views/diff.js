// 文档的改动对比：未提交的改动，或者某一次提交改了什么
import { get } from '../core/api.js';
import { $, html, icon, on, render } from '../core/dom.js';
import { ago } from '../core/format.js';
import { href, replace } from '../core/router.js';
import { empty } from '../ui/controls.js';
import { menu } from '../ui/layer.js';
import { track } from '../ui/progress.js';

const CONTEXT = 3;   // 改动前后各显示几行没变的

// 相邻的“删一行、加一行”多半是同一行改了几个字：找出两行开头和结尾相同的部分，中间不同的那段单独标出来
function pairUp(ops) {
  for (let i = 0; i < ops.length; i++) {
    if (ops[i].t !== '-') continue;
    let end = i;
    while (ops[end]?.t === '-') end++;
    const removed = end - i;
    for (let k = 0; k < removed && ops[end + k]?.t === '+'; k++) {
      const [a, b] = [ops[i + k].text, ops[end + k].text];
      let head = 0;
      while (head < Math.min(a.length, b.length) && a[head] === b[head]) head++;
      let tail = 0;
      while (tail < Math.min(a.length, b.length) - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
      if (head + tail) ops[i + k].mark = ops[end + k].mark = [head, tail];
    }
    i = end;
  }
}

function lineText({ text, mark }) {
  if (!mark) return text || ' ';
  const [head, tail] = mark;
  return html`${text.slice(0, head)}<em>${text.slice(head, text.length - tail)}</em>${text.slice(text.length - tail)}`;
}

// 一行一行画出来：没改动的大段折起来，点一下展开
function lines(ops, opened) {
  const near = ops.map(() => false);
  ops.forEach((op, i) => {
    if (op.t !== ' ') for (let k = Math.max(0, i - CONTEXT); k <= Math.min(ops.length - 1, i + CONTEXT); k++) near[k] = true;
  });
  const out = [];
  let [before, after] = [0, 0];   // 旧文件和新文件各自数到第几行
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (near[i] || opened.has(i)) {
      out.push(html`<div class="line ${op.t === '+' ? 'add' : op.t === '-' ? 'del' : ''}"><i>${op.t !== '+' && ++before}</i><i>${op.t !== '-' && ++after}</i><b>${op.t === ' ' ? '' : op.t === '+' ? '+' : '−'}</b><span>${lineText(op)}</span></div>`);
      continue;
    }
    const from = i;
    while (i + 1 < ops.length && !near[i + 1] && !opened.has(i + 1)) i++;
    before += i - from + 1;
    after += i - from + 1;
    out.push(html`<button class="fold" data-from="${from}" data-to="${i}">${icon('chevrons-up-down', 'xs')}${i - from + 1} 行没有改动</button>`);
  }
  return out;
}

// 对比页顶上那一条：现在看的是哪一版（点开可以换），extra 放在最右边
export const versionHead = ({ commit }, extra) => html`
  <header class="diff-head">
    <button class="btn" data-versions>${icon(commit ? 'git-commit-horizontal' : 'pencil')}<span class="ell">${commit ? commit.subject : '未提交的改动'}</span>${icon('chevron-down', 'xs')}</button>
    <span class="diff-meta ell">${commit ? `${commit.hash.slice(0, 7)} · ${commit.author} · ${ago(commit.time)}` : '和最近一次提交相比'}</span>
    <span class="grow"></span>
    ${extra}
  </header>`;

// 点版本按钮弹出的菜单：未提交的改动，和改过这个文件的各次提交
export const pickVersion = (button, path, { commits, dirty, commit }) => menu(button, [
  dirty && { icon: 'pencil', label: '未提交的改动', checked: !commit, run: () => replace(href.doc(path, { mode: 'diff' })) },
  { heading: '提交历史' },
  ...commits.map((c) => ({
    icon: 'git-commit-horizontal', label: c.subject, hint: ago(c.time), checked: c.hash === commit?.hash,
    run: () => replace(href.doc(path, { mode: 'diff', rev: c.hash })),
  })),
].filter((item) => item !== false));

// 在 body 里显示 path 的对比。rev：看哪次提交，空着就是未提交的改动（没有未提交改动时是最近一次提交）
export async function showDiff(body, path, rev) {
  const data = await track(get('/api/diff', { path, ...(rev && { rev }) }));
  if (!body.isConnected) return;
  if (!data) return render(body, html`<div class="notice">${empty('git-compare', '这个文件不在 git 仓库里，没有可对比的版本')}</div>`);
  const { ops } = data;
  pairUp(ops);
  const opened = new Set();
  const count = (t) => ops.filter((op) => op.t === t).length;

  const draw = () => render(body, html`
    <div class="diff">
      ${versionHead(data, html`<span class="delta"><b class="add">+${count('+')}</b><b class="del">−${count('-')}</b></span>`)}
      <div class="diff-lines">${ops.some((op) => op.t !== ' ') ? lines(ops, opened) : empty('circle-check', '两个版本内容相同')}</div>
    </div>`);
  draw();

  on(body, 'click', '.fold', (_e, button) => {
    for (let i = Number(button.dataset.from); i <= Number(button.dataset.to); i++) opened.add(i);
    draw();
  });
  on(body, 'click', '[data-versions]', (_e, button) => pickVersion(button, path, data));
}
