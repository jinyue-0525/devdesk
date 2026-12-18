// 内容区顶部的加载条：等的时间超过一小会儿才出现，免得每次点击都闪一下
import { $ } from '../core/dom.js';

let pending = 0;
let timer = null;

export async function track(promise) {
  if (!pending++) timer = setTimeout(() => $('#progress').classList.add('on'), 160);
  try {
    return await promise;
  } finally {
    if (!--pending) {
      clearTimeout(timer);
      $('#progress').classList.remove('on');
    }
  }
}
