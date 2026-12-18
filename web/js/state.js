// 页面状态
export const S = {
  projects: [],
  project: localStorage.getItem('dd-project') || '',
  files: [],
  services: [],
  kind: localStorage.getItem('dd-kind') || 'spec',
  follow: localStorage.getItem('dd-follow') !== '0',
  closed: new Set(JSON.parse(localStorage.getItem('dd-closed') || '[]')),
  changed: new Set(),
  view: null,
  docMode: 'read',
};

export const KINDS = [['spec', '规格'], ['md', '文档'], ['image', '图片'], ['pdf', 'PDF'], ['html', 'HTML']];
export const FILE_ICON = { spec: 'scroll-text', md: 'file-text', image: 'image', pdf: 'file-type', html: 'file-code-2' };
export const GIT_MARK = { mod: ['M', '未提交的修改'], new: ['N', '新文件，未提交'], del: ['D', '已删除'] };

export const inProject = (path) => Boolean(S.project) && (path === S.project || path.startsWith(`${S.project}/`));
export const projectOf = (path) => S.projects.find((p) => path.startsWith(`${p.path}/`));
export const matchKind = (f) => (S.kind === 'spec' ? f.spec : f.kind === S.kind);
export const fileHash = (path, extra) => `#d:${encodeURIComponent(path)}${extra ? `::${encodeURIComponent(extra)}` : ''}`;
export const svcHash = (id) => `#s:${id}`;
export const fileType = (f) => (f.spec ? 'spec' : f.kind);
