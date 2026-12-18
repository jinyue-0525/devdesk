// 当前项目里能预览的文件
import { get } from '../core/api.js';
import { set, state } from '../core/store.js';

export const KINDS = [
  { value: 'spec', label: '规格' }, { value: 'md', label: '文档' }, { value: 'image', label: '图片' }, { value: 'pdf', label: 'PDF' }, { value: 'html', label: 'HTML' },
];
export const FILE_ICON = { spec: 'scroll-text', md: 'file-text', image: 'image', pdf: 'file-type', html: 'file-code-2' };
export const GIT = { mod: { mark: 'M', tip: '有未提交的修改' }, new: { mark: 'N', tip: '新文件，还没提交' }, del: { mark: 'D', tip: '已删除' } };

const EXT_KIND = { md: 'md', pdf: 'pdf', html: 'html', htm: 'html', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image' };
// 按扩展名判断文件类型；不能预览的返回 undefined
export const kindOf = (path) => EXT_KIND[path.slice(path.lastIndexOf('.') + 1).toLowerCase()];
// 列表里把规格文档单独算一类
export const typeOf = (file) => (file.spec ? 'spec' : file.kind);
export const fileOf = (path) => state.files.find((f) => f.path === path);
export const isDrawio = (path) => /\.drawio\.(svg|png)$/i.test(path);

export const fetchFiles = (project) => get('/api/files', { project });

export async function loadFiles() {
  set({ files: state.project ? await fetchFiles(state.project) : [] });
}

// 工作台推来的单个文件变化。切分支时会一下来很多，攒一小会儿一起更新。entry 为 null 表示文件没了
const pending = new Map();
let timer = null;
export function patchFile(path, entry) {
  pending.set(path, entry);
  timer ||= setTimeout(() => {
    timer = null;
    const fresh = [...pending.values()].filter(Boolean);
    const files = [...fresh, ...state.files.filter((f) => !pending.has(f.path))].sort((a, b) => b.mtime - a.mtime);
    pending.clear();
    set({ files });
  }, 60);
}
