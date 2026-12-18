# devdesk 本地工作台

在浏览器里实时预览项目文档、管理本地开发服务的小工具。适合配合 Claude Code、Codex 这类命令行 AI 助手使用：它们改了文档，这里立刻能看到改了哪里；要起的服务都放在一个地方启停和看日志。

只在 macOS 上可用（用到了 launchd、osascript、lsof）。

## 功能

**文档预览**
- 按项目管理：添加项目文件夹后，只看这个项目里的 Markdown、图片（含 `.drawio.svg`）、PDF 和 HTML
- 文件一改就自动刷新；开启「跟随」时自动打开刚改的文档
- 未提交的改动在段落左侧标绿条，可切到「对比」看和上一次提交的逐行差异
- 代码高亮、Mermaid 图、页内目录
- 根据 frontmatter 的 `id` / `parent` 和文档间的链接，显示上级、下级、引用和被引用的文档
- ⌘K 搜索文档标题和正文，打开后定位并高亮命中位置
- 一键用编辑器、draw.io 或访达打开

**开发服务**
- 启动、停止、重启，实时看日志；工作台自己重启不影响已启动的服务
- 按顺序一键全部启动：有端口的服务等端口通了再启动下一个
- 识别「启动中 / 运行中」，异常退出或启动较慢的服务就绪时发系统通知
- 日志可过滤、只看错误；Java 栈帧和 `src/xx.vue:12` 这类路径可以点开到编辑器对应行
- 日志超过 20MB 自动只保留最后 2MB
- 能识别不是从工作台启动、但占着端口的进程

## 安装

需要 Node.js 20 及以上。

```bash
git clone https://github.com/jinyue-0525/devdesk.git
cd devdesk
npm install
npm start                 # 打开 http://localhost:5899
```

开机自启（登录后自动在后台运行，挂掉会自动拉起）：

```bash
npm run install-agent     # 取消：npm run uninstall-agent
```

日志在 `~/Library/Logs/devdesk.log`。改了后端代码后重启：

```bash
launchctl kickstart -k gui/$(id -u)/local.devdesk
```

## 使用

1. 点左下角「添加项目」，选项目文件夹
2. 在服务栏点 `+` 添加服务：名称、目录、启动命令（建议用项目自己的脚本，如 `pnpm dev`、`mvn spring-boot:run`）、端口。项目里已经在跑的进程会列在下面，点一下就能填入
3. 左下角齿轮里选打开文件用的编辑器

服务用 `zsh -ilc` 启动，能用到终端里配置的 PATH（node、java、mvn 等）。

## 命令行

`npm link` 后可以在任意终端使用 `devdesk`，在项目目录里运行时只针对这个项目的服务：

```
devdesk ls                         列出服务和状态
devdesk start <服务>               启动并等它就绪，失败时打出最后的日志
devdesk stop <服务>
devdesk restart <服务>             重启并等它就绪
devdesk up                         当前项目的服务按顺序全部启动
devdesk down                       全部停止
devdesk logs <服务> [-n 行数] [--errors] [-f]
devdesk add <名称> --cmd <启动命令> [--port 端口] [--cwd 目录]
```

`<服务>` 可以写名称、名称的一部分或 id。也可以让 AI 助手用这个命令起服务，这样你在网页里能看到同一份状态和日志。

## 配置

都在仓库目录下，不会提交到 git：

| 文件 | 内容 |
| --- | --- |
| `config.json` | 端口（默认 5899）、项目列表、编辑器 |
| `services.json` | 服务配置和运行状态 |
| `logs/` | 从工作台启动的服务日志 |

文档扫描时跳过以 `.` 开头的目录，以及 `node_modules`、`target`、`dist`、`build`、`out`、`coverage`。

## 安全

- 只监听 `127.0.0.1`，并校验 Host，防止 DNS 重绑定
- 会改动东西的请求必须来自本页面（校验 Origin 和自定义请求头），其他网页不能借你的浏览器调用
- 只提供已添加项目里的文件；HTML 预览放在沙箱 iframe 里

## 目录结构

```
server.mjs          路由
src/                后端：配置、文件索引与渲染、git、服务、系统调用、图标
web/                页面、样式和前端模块（原生 ES 模块，无构建步骤）
bin/devdesk.mjs     命令行
scripts/agent.mjs   开机自启
```
