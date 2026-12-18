// 页面外壳：在 index.html 里放进用到的图标和模块预加载表，一次请求就拿全
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { BASE, WEB_DIR } from './config.mjs';
import { fresh } from './http.mjs';

const SPRITE = join(BASE, 'node_modules/lucide-static/sprite.svg');
// 页面里的脚本只能来自工作台自己：文档里夹带的脚本和事件属性不会被执行
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http: https:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'";
let cache = { key: '' };

const filesIn = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesIn(join(dir, e.name)) : [join(dir, e.name)]));

function build() {
  const files = filesIn(WEB_DIR).filter((f) => /\.(js|html)$/.test(f));
  const key = files.map((f) => statSync(f).mtimeMs).join();
  if (key === cache.key) return cache;
  // 完整图标库有 2500 多个，只留页面代码里出现过名字的；id 加上 i- 前缀，免得和页面元素的 id 撞名
  const words = new Set(files.flatMap((f) => readFileSync(f, 'utf8').match(/[a-z0-9]+(?:-[a-z0-9]+)*/g)));
  const shapes = new Map([...readFileSync(SPRITE, 'utf8').matchAll(/<symbol id="([^"]+)"[^>]*>([\s\S]*?)<\/symbol>/g)].map((m) => [m[1], m[2].replace(/\s*\n\s*/g, '')]));
  // 有些名字只是别名，内容是指向另一个图标的 <use>：换成那个图标本身的图形
  const shapeOf = (name) => {
    const alias = shapes.get(name).match(/^<use href="#([^"]+)"/);
    return alias ? shapeOf(alias[1]) : shapes.get(name);
  };
  const symbols = [...shapes.keys()].filter((name) => words.has(name)).map((name) => `<symbol id="i-${name}" viewBox="0 0 24 24">${shapeOf(name)}</symbol>`);
  const modules = files.filter((f) => f.endsWith('.js') && !f.endsWith('boot.js')).map((f) => `<link rel="modulepreload" href="/web/${relative(WEB_DIR, f)}">`);
  const html = readFileSync(join(WEB_DIR, 'index.html'), 'utf8')
    .replace('<!--modules-->', modules.join('\n'))
    .replace('<!--icons-->', `<svg xmlns="http://www.w3.org/2000/svg" hidden>${symbols.join('')}</svg>`);
  cache = { key, html, etag: `"${createHash('sha1').update(html).digest('base64url')}"` };
  return cache;
}

export function sendPage(req, res) {
  const { html, etag } = build();
  if (fresh(req, res, etag)) return;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ETag: etag, 'Content-Security-Policy': CSP }).end(html);
}
