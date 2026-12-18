// 项目里的源码文件。页面用它判断日志里的代码位置是项目自己的（能点开）还是框架里的（折起来）
import { extname, relative } from 'node:path';
import { walk } from './library.mjs';

const CODE = new Set(['.java', '.kt', '.groovy', '.scala', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue', '.xml', '.yml', '.yaml', '.sql', '.properties', '.css', '.scss', '.less', '.json']);

// files 是相对 root 的路径
export const sourceFiles = (project) => ({
  root: project,
  files: [...walk(project)].filter((path) => CODE.has(extname(path))).map((path) => relative(project, path)),
});
