// 设置面板：主题，以及打开文件用哪个编辑器
import { post } from '../core/api.js';
import { register } from '../core/actions.js';
import { html, icon, render } from '../core/dom.js';
import { state, watch } from '../core/store.js';
import { loadSettings } from '../data/sync.js';
import { segmented } from '../ui/controls.js';
import { popover } from '../ui/layer.js';
import { currentTheme, setTheme } from '../ui/theme.js';
import { toast } from '../ui/toast.js';

const THEMES = [{ value: 'system', label: '跟随系统', icon: 'monitor' }, { value: 'light', label: '浅色', icon: 'sun' }, { value: 'dark', label: '深色', icon: 'moon' }];

const panel = () => html`
  <div class="settings">
    <h4>主题</h4>
    ${segmented('theme.set', THEMES, state.theme)}
    <h4>打开文件用的编辑器</h4>
    <div class="menu">${state.settings.editors.map((e) => html`
      <button class="menu-item ${e.current && 'on'}" data-act="editor.set" data-value="${e.name}"><span class="grow">${e.name}</span>${e.current && icon('check')}</button>`)}
    </div>
  </div>`;

register({
  'settings.open'(_data, el) {
    const pop = popover(el, panel(), { side: 'right', align: 'end', onClose: () => unwatch() });
    // 面板开着的时候改了设置，里面的选中状态跟着变
    const unwatch = pop && watch(['theme', 'settings'], () => render(pop.el, panel()));
  },
  'theme.set': ({ value }, el) => setTheme(value, el),
  'theme.toggle': (_data, el) => setTheme(currentTheme() === 'dark' ? 'light' : 'dark', el),
  async 'editor.set'({ value }) {
    await post('/api/settings', { editor: value });
    await loadSettings();
    toast(`编辑器改为 ${value}`);
  },
});
