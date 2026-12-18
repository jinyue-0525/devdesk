// 开机自启：node scripts/agent.mjs install | uninstall
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LABEL = 'local.devdesk';
const PLIST = join(homedir(), 'Library/LaunchAgents', `${LABEL}.plist`);
const SERVER = join(dirname(dirname(fileURLToPath(import.meta.url))), 'server.mjs');
const LOG = join(homedir(), 'Library/Logs/devdesk.log');
const domain = `gui/${process.getuid()}`;
const launchctl = (...args) => execFileSync('launchctl', args, { stdio: 'ignore' });
// 用终端里的 node（通常是一个稳定的链接），升级 Node 后不用重装
const NODE = execFileSync('/bin/zsh', ['-lc', 'command -v node'], { encoding: 'utf8' }).trim() || process.execPath;

const loaded = () => {
  try {
    launchctl('print', `${domain}/${LABEL}`);
    return true;
  } catch {
    return false;
  }
};

// 先卸载旧的，等它完全退出（bootout 是异步的，马上 bootstrap 会报错 5）
if (loaded()) {
  launchctl('bootout', `${domain}/${LABEL}`);
  for (let i = 0; i < 50 && loaded(); i++) execFileSync('sleep', ['0.1']);
}

if (process.argv[2] === 'uninstall') {
  rmSync(PLIST, { force: true });
  console.log('已取消开机自启');
} else {
  writeFileSync(PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE}</string>
    <string>${SERVER}</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${LOG}</string>
  <key>StandardErrorPath</key><string>${LOG}</string>
</dict>
</plist>
`);
  launchctl('bootstrap', domain, PLIST);
  console.log(`已设置开机自启，日志在 ${LOG}`);
}
