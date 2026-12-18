# devdesk 本地工作台

在浏览器里实时预览项目文档、管理本地开发服务的小工具。适合配合 Claude Code、Codex 这类命令行 AI 助手使用：它们改了文档，这里立刻能看到改了哪里；要起的服务都放在一个地方启停和看日志。

只在 macOS 上可用（用到了 launchd、osascript、lsof）。

## 功能

**项目**
- 按项目管理：最左边一列是项目，添加项目文件夹后只看这个项目里的文档和服务；别的项目有改动时图标上亮一个点
- 概览页：服务的状态、未提交的文档、最近改动的文件
- ⌘K 命令面板：搜文件名和正文、打开服务、启停服务、切换项目和主题
- 浅色 / 深色 / 跟随系统；侧栏可以拖宽，⌘B 收起

**文档预览**
- Markdown、图片（含 `.drawio.svg`）、PDF 和 HTML
- 文件一改就自动刷新，内容原地更新不闪；开启「跟随」时自动打开刚改的文档
- 未提交的改动在段落左侧标绿条，右下角可以逐处跳转
- 「对比」看逐行差异：未提交的改动，或者提交历史里任意一次改了什么，改动的字单独标出
- 代码高亮、Mermaid 图、页内目录、阅读进度
- 图片和图表可以缩放、拖动、全屏看
- 根据 frontmatter 的 `id` / `parent` 和文档间的链接，显示上级、下级、引用和被引用的文档
- 一键用编辑器打开并跳到正在看的那一段（按住 ⌘ 点正文也行），或用 draw.io、访达打开

**开发服务**
- 启动、停止、重启，实时看日志；工作台自己重启不影响已启动的服务
- 按顺序一键全部启动：有端口的服务等端口通了再启动下一个；拖动服务可以调整顺序
- 识别「启动中 / 运行中」，异常退出或启动较慢的服务就绪时发系统通知
- 日志可过滤、只看错误、自动换行；Java 栈帧和 `src/xx.vue:12` 这类路径可以点开到编辑器对应行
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

1. 点最左边一列的 `+` 添加项目，选项目文件夹（或者在项目目录里运行 `devdesk project`）
2. 在服务栏点 `+` 添加服务：名称、目录、启动命令（建议用项目自己的脚本，如 `pnpm dev`、`mvn spring-boot:run`）、端口。项目里已经在跑的进程会列在下面，点一下就能填入
3. 左下角齿轮里选主题和打开文件用的编辑器

快捷键：`⌘K` 命令面板，`⌘B` 收起侧栏，`/` 筛选文档，`Esc` 关闭浮层。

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
devdesk project [目录]             把目录添加为项目，默认是当前目录
devdesk open [文件]                在浏览器里打开工作台；带文件时直接打开它的预览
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
- 只提供已添加项目里的文件；项目里的 HTML 和 SVG 按沙箱提供，里面的脚本碰不到工作台
- 页面带内容安全策略，只运行工作台自己的脚本，文档里夹带的脚本不会执行

## 目录结构

没有构建步骤，后端是 Node 原生模块，前端是浏览器原生 ES 模块。

```
server.mjs            入口：请求校验，交给路由表
src/
  routes.mjs          路由表，一条路由一个处理函数
  library.mjs         项目的文件索引和监听
  docs.mjs            文档渲染（带缓存）、改动标记、文档关系、全文搜索
  markdown.mjs        Markdown 转 HTML
  git.mjs  diff.mjs   未提交状态、提交历史、逐行对比
  services.mjs        服务的启停和状态
  logs.mjs            服务日志的写入、截断和实时推送
  system.mjs          进程、端口、编辑器、通知等系统调用
  page.mjs            页面外壳：内联用到的图标，预加载前端模块
web/
  css/                设计变量、基础控件、外壳、浮层、文档、各页面
  js/core/            模板与就地更新、状态、路由、请求、实时连接、操作注册
  js/ui/              浮层、提示、主题、缩放画布等通用界面部件
  js/data/            项目、文件、服务的数据和实时同步
  js/shell/           项目栏、侧栏、命令面板、设置
  js/views/           概览、文档、对比、图片、服务
bin/devdesk.mjs       命令行
scripts/agent.mjs     开机自启
```
