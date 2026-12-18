// 在预览里选中一段文字时冒出“复制引用”：复制的是“文件路径:行号”加选中的原文，粘给 AI 就能说清要改哪里
import { $, fragment, html, icon } from '../core/dom.js';
import { toast } from '../ui/toast.js';

// article：放正文的元素，里面每一块都带着 data-line（它在源文件里的行号）。返回停用的函数
export function quoting(article, path) {
  const button = fragment(html`<button class="quote">${icon('text-quote')}复制引用</button>`).firstElementChild;
  const lineOf = (node) => (node.nodeType === Node.TEXT_NODE ? node.parentElement : node).closest('[data-line]')?.dataset.line;
  const hide = () => button.remove();

  // 按钮出现在选区上方正中，上面放不下就放到下方
  const show = () => {
    const selection = getSelection();
    if (selection.isCollapsed || !article.contains(selection.anchorNode) || !article.contains(selection.focusNode)) return hide();
    const box = selection.getRangeAt(0).getBoundingClientRect();
    $('#layers').append(button);
    const [w, h] = [button.offsetWidth, button.offsetHeight];
    button.style.left = `${Math.max(8, Math.min(box.left + box.width / 2 - w / 2, innerWidth - w - 8))}px`;
    button.style.top = `${box.top - h - 8 > 8 ? box.top - h - 8 : box.bottom + 8}px`;
  };

  button.addEventListener('mousedown', (e) => e.preventDefault());   // 按在按钮上不能让选区丢掉
  button.addEventListener('click', async () => {
    const selection = getSelection();
    const range = selection.getRangeAt(0);
    // 选区跨了几块时写成“起始行-结束行”
    const lines = [...new Set([lineOf(range.startContainer), lineOf(range.endContainer)].filter(Boolean))];
    const quote = selection.toString().split('\n').filter((line) => line.trim()).map((line) => `> ${line}`).join('\n');
    await navigator.clipboard.writeText(`${[path, lines.join('-')].filter(Boolean).join(':')}\n${quote}\n`);
    hide();
    toast('已复制引用，粘贴给 AI 即可');
  });

  const settled = () => setTimeout(show);   // 松开鼠标后等浏览器把选区定下来
  const collapsed = () => getSelection().isCollapsed && hide();
  article.addEventListener('mouseup', settled);
  document.addEventListener('selectionchange', collapsed);
  document.addEventListener('scroll', hide, true);
  return () => {
    hide();
    article.removeEventListener('mouseup', settled);
    document.removeEventListener('selectionchange', collapsed);
    document.removeEventListener('scroll', hide, true);
  };
}
