// 只把页面用到的图标打包给浏览器（完整图标库有 2500 多个、600KB）
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, WEB_DIR } from './config.mjs';

const SPRITE = join(BASE, 'node_modules/lucide-static/sprite.svg');
let cache = { key: '', svg: '' };

function webFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? webFiles(join(dir, e.name)) : [join(dir, e.name)]));
}

export function sprite() {
  const list = webFiles(WEB_DIR);
  const key = list.map((f) => statSync(f).mtimeMs).join();
  if (key === cache.key) return cache.svg;
  const words = new Set(list.flatMap((f) => readFileSync(f, 'utf8').match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || []));
  const symbols = [...readFileSync(SPRITE, 'utf8').matchAll(/<symbol id="([^"]+)"[\s\S]*?<\/symbol>/g)].filter((m) => words.has(m[1])).map((m) => m[0]);
  cache = { key, svg: `<svg xmlns="http://www.w3.org/2000/svg"><defs>${symbols.join('')}</defs></svg>` };
  return cache.svg;
}
