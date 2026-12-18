# devdesk-cli

管理本地开发服务的命令行工具，给 Claude Code、Codex 这类 AI 助手用，人用也一样。启动、停止、重启、看日志都是一条命令，命令返回时结果已经确定，不用再轮询端口。

- 一个几百 KB 的可执行文件，没有后台服务，不占端口，依赖只有 `libc`
- 服务和启动它的终端没有关系：终端或 AI 会话退出，服务照常运行
- 只在 macOS 上可用（进程和端口直接用系统接口查）

## 安装

需要 Rust。

```bash
git clone https://github.com/jinyue-0525/devdesk.git
cd devdesk
cargo build --release
install -m 755 target/release/devdesk ~/.local/bin/devdesk   # 或者其他在 PATH 里的目录
```

## 用法

```
devdesk ls                         列出服务，运行中的最近 15 分钟有报错会标出来
devdesk show <服务>                看服务的状态和配置
devdesk start <服务>               启动并等它就绪，失败时打出最后的日志，退出码为 1
devdesk stop <服务>
devdesk restart <服务>             重启并等它就绪
devdesk up                         当前项目的服务按顺序全部启动
devdesk down                       当前项目的服务全部停止
devdesk logs <服务> [-n 行数] [--errors] [--since 16:30] [--prev] [-f]
devdesk errors <服务> [--since 16:30] [--prev]
                                   有哪几种报错：相同的合并成一行，写明从几点开始、几条、最近一次
devdesk add <名称> --cmd <启动命令> [--build 构建命令] [--port 端口] [--cwd 目录]
devdesk set <服务> [--name 名称] [--cmd 启动命令] [--build 构建命令] [--port 端口] [--cwd 目录]
devdesk rm <服务>                  停止并删除服务
devdesk project [目录]             把目录添加为项目，默认是当前目录
```

`<服务>` 可以写名称、名称的一部分或 id。在项目目录里运行时只针对这个项目的服务。

- **构建命令**：每次启动、重启前先运行，如 `mvn package -DskipTests`。构建失败就不启动。
- **就绪**：配了端口的等端口通了才算，没配端口的撑过 2 秒才算。
- **报错**：一个异常连同栈帧和 Caused by 算一条。`errors` 按异常内容合并，没有异常的按日志消息合并；只有 token、长编号不同的算同一种，显示的是最近一条，最多 100 字左右，全文用 `logs --errors` 看。
- **时间**：按日志行首写的算，只写了时分秒的按今天算。不带时间的日志用不了 `--since`，`ls` 也不会提示报错。
- **日志**：每次启动从头记，上一次运行的留一份，`logs` 和 `errors` 加 `--prev` 看。超过 20MB 时只留最后 2MB。
- **运行环境**：服务用 `zsh -ilc` 启动，用的是登录 shell 里配置的 PATH，不带当前终端的其他环境变量。

## 文件

都在 `~/.devdesk/`：

| 文件 | 内容 |
| --- | --- |
| `config` | 项目和服务，可以直接编辑；服务的先后就是 `up` 的启动顺序 |
| `run/` | 每个服务的运行记录 |
| `logs/` | 每个服务这一次和上一次运行的日志 |

## 代码

```
src/main.rs      命令行入口
src/service.rs   服务的状态、启动、停止
src/logs.rs      日志的读取、报错统计、截短
src/clock.rs     认日志里的时间
src/system.rs    查进程和端口
src/store.rs     读写 ~/.devdesk
```
