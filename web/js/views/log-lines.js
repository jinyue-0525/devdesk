// 读懂一行日志：是不是错误、是不是栈帧、哪些代码位置在项目里（做成可点的）
import { escape } from '../core/dom.js';

const FRAME = /^\s+(at\s|\.{3} \d+ )/;                   // 栈帧，以及 “... 12 more” 这种省略行
const CAUSE = /^\s*(Caused by|Suppressed):/;
const SEVERE = /\b(ERROR|FATAL)\b/;
const LEVEL = /\b(ERROR|FATAL|WARN|INFO|DEBUG|TRACE)\b/;
const JAVA_FRAME = /\bat ((?:[\w$]+\.)+)((?:[\w$]|&lt;|&gt;)+)\(([\w$]+\.(?:java|kt|groovy|scala)):(\d+)\)/g;
const FILE_PATH = /((?:\/|\.{1,2}\/|src\/)[\w@.\/-]+\.(?:vue|tsx?|jsx?|mjs|java|kt|xml|ya?ml|json|css|scss|less|sql|properties)):(\d+)(?::\d+)?/g;

const isError = (text) => /\b(ERROR|FATAL|Caused by|failed)\b|Exception\b|Error:/.test(text) || FRAME.test(text);
const isWarn = (text) => /\b(WARN|Warning)\b/.test(text);
const link = (path, line, label) => `<a data-path="${escape(path)}" data-line="${line}">${label}</a>`;

// previous 是上一行读出来的结果，sources 是项目的源码文件表。返回：
//   text   原文
//   body   转成 HTML 的内容，项目里的代码位置是链接
//   error / warn
//   head   一条错误的第一行。带 ERROR 级别的日志算一条，前面不是错误的异常也算一条；跟在后面的栈帧和 Caused by 都属于它
//   lib    框架里的栈帧（位置不在项目里），显示时折起来
export function readLine(text, previous, sources) {
  let own = false;
  const body = escape(text)
    .replace(JAVA_FRAME, (all, pkg, method, file, line) => {
      const path = sources.java(pkg.slice(0, -1), file);
      if (!path) return all;
      own = true;
      return `at ${pkg}${method}(${link(path, line, `${file}:${line}`)})`;
    })
    .replace(FILE_PATH, (all, file, line) => {
      const path = sources.file(file);
      if (!path) return all;
      own = true;
      return link(path, line, all);
    })
    .replace(LEVEL, '<b class="$1">$1</b>');
  const frame = FRAME.test(text);
  const error = isError(text);
  return {
    text,
    body,
    error,
    warn: !error && isWarn(text),
    head: error && !frame && !CAUSE.test(text) && (SEVERE.test(text) || !previous?.error),
    lib: frame && !own,
  };
}

// 一行的 HTML。filter：过滤词，只在文字里标出来，不碰标签里的属性
export function lineHtml(line, filter) {
  const marked = filter ? line.body.replace(new RegExp(`(${escape(filter).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![^<]*>)`, 'gi'), '<mark>$1</mark>') : line.body;
  return `<div class="${line.error ? 'error' : line.warn ? 'warn' : ''}">${marked || ' '}</div>`;
}
