// 右下角的轻提示，过几秒自己消失
import { $, html, icon, leave } from '../core/dom.js';

export function toast(message, tone = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${tone}`;
  el.innerHTML = String(html`${icon(tone === 'bad' ? 'circle-alert' : 'circle-check')}<span>${message}</span>`);
  $('#toasts').append(el);
  setTimeout(() => leave(el), tone === 'bad' ? 5000 : 2400);
}
