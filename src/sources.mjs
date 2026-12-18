// 把日志里的代码位置对应到项目里的源文件
import { existsSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { projectOf, walk } from './library.mjs';

const CODE = new Set(['.java', '.kt', '.groovy', '.scala', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue', '.xml', '.yml', '.yaml', '.sql', '.properties', '.css', '.scss', '.less', '.json']);
const indexes = new Map();   // 项目 → Map<文件名, 路径列表>

function build(project) {
  const byName = new Map();
  for (const path of walk(project)) {
    if (!CODE.has(extname(path))) continue;
    const name = basename(path);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(path);
  }
  indexes.set(project, byName);
  return byName;
}

// Java 栈帧：按类名推出包路径，在项目里找对应的源文件；索引里没有就重建一次再找（可能是新加的文件）
export function findJavaSource(project, cls, file) {
  const suffix = `/${[...cls.split('.').slice(0, -1), file].join('/')}`;
  const find = (index) => index.get(file)?.find((p) => p.endsWith(suffix));
  const cached = indexes.get(project);
  return (cached && find(cached)) || find(build(project)) || null;
}

// 日志里的文件路径：绝对路径，或相对服务目录的路径。vite 等工具会把项目内的文件写成 /src/... 这种以服务目录为根的路径
export function resolveLogPath(cwd, file) {
  const path = [resolve(cwd, file), join(cwd, file)].find((p) => existsSync(p));
  return path && projectOf(path) ? path : null;
}
