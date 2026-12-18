// 配置、路径和常量
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const run = (cmd, args, opts) => promisify(execFile)(cmd, args, { maxBuffer: 64 * 1024 * 1024, ...opts });
export const HOME = homedir();
export const BASE = dirname(dirname(fileURLToPath(import.meta.url)));
export const WEB_DIR = join(BASE, 'web');
export const LOG_DIR = join(BASE, 'logs');
export const SERVICES_FILE = join(BASE, 'services.json');
const CONFIG_FILE = join(BASE, 'config.json');

export const CONFIG = { port: 5899, projects: [], editor: 'CotEditor', ...(existsSync(CONFIG_FILE) ? JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) : {}) };
export const saveConfig = () => writeFileSync(CONFIG_FILE, JSON.stringify(CONFIG, null, 2));

export const SKIP = new Set(['node_modules', 'target', 'dist', 'build', 'out', 'coverage']);
export const MIME = {
  '.md': 'text/markdown; charset=utf-8', '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
export const KIND = { '.md': 'md', '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.gif': 'image', '.webp': 'image', '.svg': 'image', '.pdf': 'pdf', '.html': 'html', '.htm': 'html' };

mkdirSync(LOG_DIR, { recursive: true });
