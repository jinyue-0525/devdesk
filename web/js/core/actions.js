// 操作表：界面上写 data-act="名字" 的元素被点击时，执行登记在这个名字下的函数。
// 模板只管声明“点了做什么”，不用各自绑事件；命令面板也从这里执行同样的操作
const actions = new Map();

export const register = (map) => Object.entries(map).forEach(([name, fn]) => actions.set(name, fn));

// data 是元素上的 data-* 属性（或调用方给的参数），el 是被点的元素
export const run = (name, data = {}, el) => actions.get(name)(data, el);

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  e.preventDefault();
  const result = run(el.dataset.act, el.dataset, el);
  if (!result?.finally) return;
  // 操作要等一会儿的，期间按钮显示成“进行中”
  el.classList.add('busy');
  result.finally(() => el.classList.remove('busy'));
});
