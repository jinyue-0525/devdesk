// git 状态和文件对比
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { run } from './config.mjs';
import { diffLines } from './diff.mjs';

const roots = new Map();
const status = new Map();

async function rootOf(dir) {
  if (!roots.has(dir)) {
    roots.set(dir, run('git', ['-C', dir, 'rev-parse', '--show-toplevel']).then((r) => r.stdout.trim(), () => null));
  }
  return roots.get(dir);
}

// 项目里未提交的文件：绝对路径 → new / mod / del
export async function refreshStatus(project) {
  const root = await rootOf(project);
  const map = new Map();
  if (root) {
    const { stdout } = await run('git', ['-C', project, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.']);
    const parts = stdout.split('\0');
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.length < 4) continue;
      const xy = p.slice(0, 2);
      map.set(join(root, p.slice(3)), xy === '??' || xy.includes('A') ? 'new' : xy.includes('D') ? 'del' : 'mod');
      if (xy[0] === 'R' || xy[0] === 'C') i++;
    }
  }
  const before = JSON.stringify([...(status.get(project) || [])]);
  status.set(project, map);
  return before !== JSON.stringify([...map]);
}

export const gitCode = (project, path) => status.get(project)?.get(path);

async function show(root, ref, rel) {
  return run('git', ['-C', root, 'show', `${ref}:${rel}`]).then((r) => r.stdout, () => '');
}

// 和哪个版本对比：有未提交改动时和 HEAD 比，否则和最近一次改动这个文件的提交之前比
export async function fileDiff(project, path, onlyUncommitted) {
  const root = await rootOf(dirname(path));
  if (!root) return null;
  const rel = relative(root, path);
  const text = readFileSync(path, 'utf8');
  if (gitCode(project, path)) {
    const old = await show(root, 'HEAD', rel);
    return { base: 'worktree', label: '未提交的改动', ops: diffLines(old, text) };
  }
  if (onlyUncommitted) return null;
  const { stdout } = await run('git', ['-C', root, 'log', '-1', '--format=%H%x00%s%x00%ct', '--', rel]);
  if (!stdout.trim()) return null;
  const [hash, subject, time] = stdout.trim().split('\0');
  const old = await show(root, `${hash}^`, rel);
  return { base: 'commit', label: subject, hash: hash.slice(0, 7), time: Number(time) * 1000, ops: diffLines(old, text) };
}
