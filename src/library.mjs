// 项目文件库：扫描出能预览的文件，监听改动，随时知道每个项目里有什么
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync, watch } from 'node:fs';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { CONFIG, KIND, SKIP, saveConfig, within } from './config.mjs';
import { push } from './events.mjs';
import { branchOf, gitCode, refreshStatus, repoOf } from './git.mjs';
import { frontmatter, links } from './markdown.mjs';

const HEAD_BYTES = 1024 * 1024;   // 建索引和搜索时，每个文件最多读这么多
const libraries = new Map();      // 项目 → Map<绝对路径, 文件信息>
const watchers = new Map();       // 项目 → 监听器列表

// 文件属于哪个项目；项目互相嵌套时取最里面的
export const projectOf = (path) => CONFIG.projects.filter((p) => within(p, path)).sort((a, b) => b.length - a.length)[0];
export const entriesOf = (project) => [...(libraries.get(project)?.values() || [])];
export const entryOf = (path) => libraries.get(projectOf(path))?.get(path);

export function readHead(path) {
  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(HEAD_BYTES);
  const n = readSync(fd, buf, 0, HEAD_BYTES, 0);
  closeSync(fd);
  return buf.toString('utf8', 0, n);
}

// 目录下所有要处理的文件，跳过隐藏文件和构建产物目录；读不了的目录当作空的
export function* walk(dir) {
  let list = [];
  try {
    list = readdirSync(dir, { withFileTypes: true });
  } catch {}
  for (const e of list) {
    if (e.name.startsWith('.')) continue;
    const path = join(dir, e.name);
    if (!e.isDirectory()) yield path;
    else if (!SKIP.has(e.name)) yield* walk(path);
  }
}

// 一个文件的信息；不是能预览的文件、或者文件已经不在了，返回 null
function describe(project, path) {
  const kind = KIND[extname(path).toLowerCase()];
  const st = kind && statSync(path, { throwIfNoEntry: false });
  if (!st?.isFile()) return null;
  const name = basename(path);
  const entry = { path, kind, name, dir: relative(project, dirname(path)), title: name, mtime: st.mtimeMs };
  // draw.io 新版导出的 SVG 自己会跟随深浅色，页面上不用再给它垫白底
  if (extname(path).toLowerCase() === '.svg') entry.adaptive = /color-scheme:\s*light dark/.test(readHead(path));
  if (kind === 'md') {
    const { meta, body } = frontmatter(readHead(path));
    Object.assign(entry, {
      spec: name === 'SPEC.md' || Boolean(meta.type),
      title: meta.title || body.match(/^#\s+(.+)$/m)?.[1].trim() || name,
      id: meta.id,
      parent: meta.parent,
      links: links(path, project, body),
    });
  }
  return entry;
}

function scan(project, dir) {
  const lib = libraries.get(project);
  for (const path of walk(dir)) {
    const entry = describe(project, path);
    if (entry) lib.set(path, entry);
  }
}

// 发给页面的文件信息：去掉只在后端用的链接表，带上 git 状态
const view = (project, { links: _links, ...entry }) => ({ ...entry, git: gitCode(project, entry.path) });

// 监听到某个路径变了：文件就更新它自己，文件夹就重新扫描或整个移除
function update(project, path) {
  const lib = libraries.get(project);
  if (!lib) return;
  if (KIND[extname(path).toLowerCase()]) {
    const entry = describe(project, path);
    if (entry) lib.set(path, entry);
    else if (!lib.delete(path)) return;
    return push({ type: 'file', project, path, entry: entry && view(project, entry) });
  }
  const before = lib.size;
  if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) scan(project, path);
  else for (const p of lib.keys()) if (within(path, p)) lib.delete(p);
  if (lib.size !== before) push({ type: 'files', project });
}

// 文件一变 git 状态多半也变了；连续的改动合并成一次查询
const gitTimers = new Map();
const gitTouched = new Set();
function scheduleGit(project, touched) {
  if (touched) gitTouched.add(project);
  clearTimeout(gitTimers.get(project));
  gitTimers.set(project, setTimeout(async () => {
    if (await refreshStatus(project, gitTouched.delete(project))) push({ type: 'git', project });
  }, 400));
}

export function openProject(project) {
  if (!existsSync(project)) return;
  libraries.set(project, new Map());
  scan(project, project);
  const pending = new Map();
  const onChange = (_event, name) => {
    if (!name || name.split(sep).some((part) => part.startsWith('.') || SKIP.has(part))) return;
    scheduleGit(project);
    const path = join(project, name);
    clearTimeout(pending.get(path));
    pending.set(path, setTimeout(() => {
      pending.delete(path);
      update(project, path);
    }, 250));
  };
  watchers.set(project, [watch(project, { recursive: true }, onChange)]);
  // git 目录不一定在项目文件夹里（项目是仓库的子目录，或者是 worktree），单独监听提交、暂存和切分支
  repoOf(project).then((repo) => {
    if (!repo || !watchers.has(project)) return;
    watchers.get(project).push(watch(repo.gitDir, (_event, name) => (name === 'index' || name === 'HEAD') && scheduleGit(project, true)));
  });
  scheduleGit(project, true);
}

export function addProject(path) {
  if (CONFIG.projects.includes(path)) return;
  CONFIG.projects.push(path);
  saveConfig();
  openProject(path);
  push({ type: 'projects' });
}

export function removeProject(path) {
  CONFIG.projects = CONFIG.projects.filter((p) => p !== path);
  saveConfig();
  watchers.get(path)?.forEach((w) => w.close());
  watchers.delete(path);
  libraries.delete(path);
  push({ type: 'projects' });
}

export const projectList = () => CONFIG.projects.map((path) => ({ path, name: basename(path), branch: branchOf(path) }));
export const fileList = (project) => entriesOf(project).map((f) => view(project, f)).sort((a, b) => b.mtime - a.mtime);
export const fileCount = () => [...libraries.values()].reduce((n, lib) => n + lib.size, 0);
