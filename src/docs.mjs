// 文档内容：渲染好的正文（带未提交改动的标记）、关联文档、全文搜索
import { readFileSync, statSync } from 'node:fs';
import { diffLines } from './diff.mjs';
import { gitCode, gitStamp, headText } from './git.mjs';
import { entriesOf, entryOf, projectOf, readHead } from './library.mjs';
import { frontmatter, render } from './markdown.mjs';

const CACHE_MAX = 80;
const cache = new Map();   // 路径 → { key, doc }，文件和 git 状态都没变就直接用

export async function renderDoc(path) {
  const project = projectOf(path);
  const mtime = statSync(path).mtimeMs;
  const key = `${mtime}:${gitStamp(project)}`;
  let hit = cache.get(path);
  if (hit?.key !== key) {
    const text = readFileSync(path, 'utf8');
    const { meta, body, lines } = frontmatter(text);
    const head = await headText(path);
    const changed = new Set();
    const changes = { added: 0, removed: 0 };
    for (const op of head == null ? [] : diffLines(head, text)) {
      if (op.t === ' ') continue;
      // 只有空白变化的行不标；删掉的内容标在它前面那一行上
      if (op.text.trim()) changed.add(op.t === '+' ? op.n : op.n - 1);
      changes[op.t === '+' ? 'added' : 'removed']++;
    }
    hit = { key, doc: { meta, changes, html: render({ path, project, body, offset: lines, changed }) } };
    cache.delete(path);
    cache.set(path, hit);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }
  return { ...hit.doc, mtime, git: gitCode(project, path) || null, relations: relations(path) };
}

// 和这份文档有关的文档：上级、下级（按文件头的 id / parent），引用了谁、被谁引用（按链接）
function relations(path) {
  const me = entryOf(path);
  const others = entriesOf(projectOf(path)).filter((f) => f.kind === 'md' && f.path !== path);
  const up = me.parent ? others.filter((f) => f.id === me.parent) : [];
  const down = me.id ? others.filter((f) => f.parent === me.id) : [];
  const near = new Set([...up, ...down]);
  const out = others.filter((f) => me.links.includes(f.path) && !near.has(f));
  const back = others.filter((f) => f.links.includes(path) && !near.has(f));
  const pick = (list) => list.map((f) => ({ path: f.path, title: f.title, spec: f.spec }));
  return { up: pick(up), down: pick(down), out: pick(out), in: pick(back) };
}

// ---------- 全文搜索 ----------
const texts = new Map();   // 路径 → { mtime, lines, lower }，文件没变就不重新读
function textOf(f) {
  let hit = texts.get(f.path);
  if (hit?.mtime !== f.mtime) {
    const lines = readHead(f.path).split('\n');
    texts.set(f.path, hit = { mtime: f.mtime, lines, lower: lines.map((line) => line.toLowerCase()) });
  }
  return hit;
}

export function search(project, query) {
  const needle = query.toLowerCase();
  const out = [];
  for (const f of entriesOf(project)) {
    if (f.kind !== 'md') continue;
    const { lines, lower } = textOf(f);
    let count = 0;
    let first = -1;
    lower.forEach((text, i) => {
      if (!text.includes(needle)) return;
      count++;
      if (first < 0) first = i;
    });
    const inTitle = f.title.toLowerCase().includes(needle);
    if (count || inTitle) out.push({ path: f.path, title: f.title, dir: f.dir, spec: f.spec, count, text: count ? lines[first].trim().slice(0, 200) : '', inTitle });
  }
  return out.sort((a, b) => b.inTitle - a.inTitle || b.count - a.count).slice(0, 40);
}
