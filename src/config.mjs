// 路径、配置和常量
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOME = homedir();
export const BASE = dirname(dirname(fileURLToPath(import.meta.url)));
export const WEB_DIR = join(BASE, 'web');
export const LOG_DIR = join(BASE, 'logs');
export const SERVICES_FILE = join(BASE, 'services.json');
const CONFIG_FILE = join(BASE, 'config.json');

export const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback);
export const writeJson = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2));

export const CONFIG = { port: 5899, projects: [], editor: 'CotEditor', ...readJson(CONFIG_FILE, {}) };
export const saveConfig = () => writeJson(CONFIG_FILE, CONFIG);

export const expandHome = (path) => path.replace(/^~(?=\/|$)/, HOME);
// path 是 dir 本身或在它里面
export const within = (dir, path) => path === dir || path.startsWith(dir + sep);

// 扫描项目时跳过的目录（另外还跳过所有以 . 开头的）
export const SKIP = new Set(['node_modules', 'target', 'dist', 'build', 'out', 'coverage']);
// 能预览的文件类型
export const KIND = {
  '.md': 'md', '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.gif': 'image', '.webp': 'image', '.svg': 'image',
  '.pdf': 'pdf', '.html': 'html', '.htm': 'html',
};
export const MIME = {
  '.md': 'text/markdown; charset=utf-8', '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

mkdirSync(LOG_DIR, { recursive: true });
