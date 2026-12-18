// 服务所在项目的源码文件表：判断日志里的一个代码位置是不是项目里的文件，是的话给出它的路径
import { get } from '../core/api.js';

// 把相对路径接到目录后面，消掉 . 和 ..
function join(dir, rel) {
  const parts = dir.split('/');
  for (const part of rel.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

export async function loadSources(service) {
  const { root, files } = await get('/api/sources', { service: service.id });
  const paths = new Set();
  const byName = new Map();   // 文件名 → 叫这个名字的文件
  for (const file of files) {
    const path = `${root}/${file}`;
    const name = path.slice(path.lastIndexOf('/') + 1);
    paths.add(path);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(path);
  }
  return {
    // Java 栈帧：cls 是带包名的类名，按包名推出目录，找那个目录下的源文件
    java(cls, file) {
      const suffix = `/${[...cls.split('.').slice(0, -1), file].join('/')}`;
      return byName.get(file)?.find((path) => path.endsWith(suffix));
    },
    // 日志里写的文件路径：绝对路径，或相对服务目录的路径。vite 等工具会把项目内的文件写成 /src/... 这种以服务目录为根的路径
    file(ref) {
      return [ref.startsWith('/') ? ref : join(service.cwd, ref), join(service.cwd, ref)].find((path) => paths.has(path));
    },
  };
}
