// 最左边的项目栏：每个项目一个带缩写的色块，点击切换
import { $, html, render } from '../core/dom.js';
import { state, watch } from '../core/store.js';

const words = (name) => name.split(/[-_.\s]+|(?<=[a-z])(?=[A-Z])/).filter(Boolean);

// 各项目的缩写：取前两个词的首字母，只有一个词就取前两个字符。所有项目都带着同一个开头的词（比如公司前缀）时先去掉它，免得缩写都一样
export function initials(names) {
  let lists = names.map(words);
  while (lists.length > 1 && lists.every((list) => list.length > 1 && list[0].toLowerCase() === lists[0][0].toLowerCase())) lists = lists.map((list) => list.slice(1));
  return lists.map((list) => (list.length > 1 ? list[0][0] + list[1][0] : list[0].slice(0, 2)).toUpperCase());
}

// 按名字算出一个固定的色相，同一个项目每次颜色都一样
export function hue(name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}

function draw() {
  const labels = initials(state.projects.map((p) => p.name));
  render($('#projects'), html`${state.projects.map((p, i) => html`
    <button class="project ${p.path === state.project && 'on'}" data-key="${p.path}" data-act="project.select" data-path="${p.path}" data-tip="${p.name}" data-tip-side="right">
      <span class="avatar" style="--hue:${hue(p.name)}">${labels[i]}</span>
      ${state.unseen.includes(p.path) && html`<i class="badge"></i>`}
    </button>`)}`);
}

watch(['projects', 'project', 'unseen'], draw);
