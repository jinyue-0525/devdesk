// 跟随：开着的时候，项目里哪份文档被改了就自动打开它（正在看服务日志时不打断）
import { baseName } from '../core/format.js';
import { onLive } from '../core/live.js';
import { go, href } from '../core/router.js';
import { state } from '../core/store.js';
import { toast } from '../ui/toast.js';

let timer = null;

onLive('file', ({ project, path, entry }) => {
  if (!state.follow || project !== state.project || entry?.kind !== 'md') return;
  // 一下改了好几份（比如切分支）时，只打开最后那份
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (state.route.name === 'svc' || state.route.arg === path) return;
    go(href.doc(path));
    toast(`已打开刚改动的 ${baseName(path)}`);
  }, 300);
});
