// git：未提交的文件、当前分支、文件对比和提交历史
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { diffLines } from './diff.mjs';
import { run, tryRun } from './system.mjs';

const repos = new Map();    // 目录 → Promise<{ root, gitDir } | null>
const states = new Map();   // 项目 → { files: Map<绝对路径, new | mod | del>, branch, stamp }

// 中文文件名原样输出，不转成 \346\226\207 这种
const git = (dir, ...args) => ['-C', dir, '-c', 'core.quotepath=false', ...args];

// 目录所在的仓库；不在仓库里时为 null
export function repoOf(dir) {
  if (!repos.has(dir)) {
    repos.set(dir, tryRun('git', git(dir, 'rev-parse', '--show-toplevel', '--absolute-git-dir')).then((out) => {
      const [root, gitDir] = out.trim().split('\n');
      return gitDir ? { root, gitDir } : null;
    }));
  }
  return repos.get(dir);
}

const stateOf = (project) => states.get(project) || states.set(project, { files: new Map(), branch: '', stamp: 0 }).get(project);
export const gitCode = (project, path) => stateOf(project).files.get(path);
export const branchOf = (project) => stateOf(project).branch;
// git 状态每变一次就加一，用来判断依赖它的缓存是否过期
export const gitStamp = (project) => stateOf(project).stamp;

// 重新读取未提交的文件和当前分支，返回是否有变化。touched：git 目录自己变过（提交、暂存、切分支），一律算有变化
export async function refreshStatus(project, touched) {
  if (!(await repoOf(project))) return false;
  const [status, branch] = await Promise.all([
    tryRun('git', git(project, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.')),
    tryRun('git', git(project, 'branch', '--show-current')),
  ]);
  const { root } = await repoOf(project);
  const files = new Map();
  const parts = status.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    files.set(join(root, entry.slice(3)), xy === '??' || xy.includes('A') ? 'new' : xy.includes('D') ? 'del' : 'mod');
    // 重命名和复制后面还跟着一项原路径
    if (xy[0] === 'R' || xy[0] === 'C') i++;
  }
  const state = stateOf(project);
  const before = JSON.stringify([...state.files, state.branch]);
  Object.assign(state, { files, branch: branch.trim() });
  const changed = touched || before !== JSON.stringify([...files, state.branch]);
  if (changed) state.stamp++;
  return changed;
}

// 某个版本里的文件内容；那个版本里没有这个文件时为 null
const show = (root, ref, rel) => run('git', git(root, 'show', `${ref}:${rel}`)).catch(() => null);

// 文件在最近一次提交里的内容；不在仓库里或还没提交过时为 null
export async function headText(path) {
  const repo = await repoOf(dirname(path));
  return repo && show(repo.root, 'HEAD', relative(repo.root, path));
}

// 改过这个文件的提交，新的在前；path 和 from 是文件在那次提交之后、之前的路径（改名时不同）
async function history(root, rel) {
  const out = await tryRun('git', git(root, 'log', '--follow', '--no-merges', '-n', '50', '--name-status', '--format=%x01%H%x00%s%x00%ct%x00%an', '--', rel));
  return out.split('\x01').slice(1).map((chunk) => {
    const [head, ...rest] = chunk.split('\n');
    const [hash, subject, time, author] = head.split('\0');
    const names = rest.find(Boolean).split('\t').slice(1);
    return { hash, subject, author, time: Number(time) * 1000, path: names.at(-1), from: names[0] };
  });
}

// 文件的改动对比。不指定 rev：有未提交改动时和最近一次提交比，否则看最近一次提交改了什么；指定 rev：看那次提交改了什么
export async function fileDiff(path, rev) {
  const repo = await repoOf(dirname(path));
  if (!repo) return null;
  const rel = relative(repo.root, path);
  const [commits, head] = await Promise.all([history(repo.root, rel), show(repo.root, 'HEAD', rel)]);
  const text = readFileSync(path, 'utf8');
  const dirty = head !== text;
  if (!rev && dirty) return { commits, dirty, commit: null, ops: diffLines(head ?? '', text) };
  const commit = rev ? commits.find((c) => c.hash === rev) : commits[0];
  const [before, after] = await Promise.all([show(repo.root, `${commit.hash}^`, commit.from), show(repo.root, commit.hash, commit.path)]);
  return { commits, dirty, commit, ops: diffLines(before ?? '', after ?? '') };
}
