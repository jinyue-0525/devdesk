// 命令行入口：读参数，执行命令，打印结果
mod clock;
mod logs;
mod service;
mod store;
mod system;

use service::{start, status, stop, State, Status};
use std::{collections::HashMap, env, fs, path::PathBuf, process::exit, thread, time::{Duration, Instant}};
use store::{log_file, previous, run_file, Config, Service};

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[macro_export]
macro_rules! bail {
    ($($arg:tt)*) => { return Err(format!($($arg)*).into()) };
}

const HELP: &str = r#"devdesk：管理本机的开发服务（前端、后端等要一直开着的进程），给 AI 助手和人用。

用它代替在终端后台直接起进程（nohup、&）：
  - 服务在后台独立运行，终端或 AI 会话退出后照常运行
  - start、restart 等服务就绪才返回，接着就能测，不用自己轮询端口；失败时打出日志，退出码为 1
  - 所有会话看到的是同一份服务状态和日志，不会重复启动

常见用法：
  devdesk ls                                      先看有哪些服务、是不是在跑
  devdesk add 后端 --cmd "java -jar target/app.jar" --build "mvn package -DskipTests" --port 8080
                                                  还没有这个服务时，在它的目录里添加
  devdesk restart 后端                            改完代码，重新构建并重启
  devdesk errors 后端                             看有哪几种报错、从几点开始
  devdesk logs 后端 --errors --since 16:30        看那之后的报错内容
  devdesk errors 后端 --prev                      重启之后，看上一次运行报过什么错

用法：devdesk <命令> [参数]

  ls                      列出当前项目的服务（不在项目目录里时列出全部），运行中的最近 15 分钟有报错会标出来
  show <服务>             看服务的状态和配置：目录、构建命令、启动命令、端口、日志文件
  start <服务>            启动并等它就绪（配了构建命令的先构建），失败时打出最后的日志
  stop <服务>             停止
  restart <服务>          重启并等它就绪（配了构建命令的先构建）
  up                      当前项目的服务按顺序全部启动，等全部就绪
  down                    当前项目的服务全部停止
  logs <服务> [-n 行数] [--errors] [--since 时间] [--prev] [-f]
                          看最后 40 行日志；--errors 只看报错，-f 持续输出
                          --since 16:30 从这个时间往后看 200 行，也可以写 "2026-12-18 16:30"
  errors <服务> [--since 时间] [--prev]
                          有哪几种报错：相同的合并成一行，写明从几点开始、几条、最近一次；全文用 logs --errors 看
                          启动时日志从头记，logs 和 errors 加 --prev 看上一次运行的
  add <名称> --cmd <启动命令> [--build 构建命令] [--port 端口] [--cwd 目录]
                          添加服务，目录默认是当前目录；构建命令在每次启动前先运行
  set <服务> [--name 名称] [--cmd 启动命令] [--build 构建命令] [--port 端口] [--cwd 目录]
                          改服务的配置，只改写了的几项，下次启动生效；--build "" 去掉构建命令
  rm <服务>               停止并删除服务
  project [目录]          把目录添加为项目，默认是当前目录

<服务> 可以写名称、名称的一部分或 id。
ls 的报错提示和 --since 按日志行首写的时间算，不带时间的日志用不了。"#;

/// 命令后面的参数：普通的词、带值的选项、开关
struct Args {
    words: Vec<String>,
    options: HashMap<String, String>,
    flags: Vec<String>,
}

impl Args {
    fn parse(args: &[String], options: &[&str], flags: &[&str]) -> Result<Self> {
        let mut out = Self { words: vec![], options: HashMap::new(), flags: vec![] };
        let mut args = args.iter();
        while let Some(arg) = args.next() {
            if options.contains(&arg.as_str()) {
                let Some(value) = args.next() else { bail!("{arg} 后面要写值") };
                out.options.insert(arg.clone(), value.clone());
            } else if flags.contains(&arg.as_str()) {
                out.flags.push(arg.clone());
            } else if arg.starts_with('-') {
                bail!("不认识的选项：{arg}，用 devdesk --help 看用法");
            } else {
                out.words.push(arg.clone());
            }
        }
        Ok(out)
    }

    fn word(&self) -> &str {
        self.words.first().map_or("", |w| w)
    }

    fn has(&self, flag: &str) -> bool {
        self.flags.iter().any(|f| f == flag)
    }

    fn since(&self) -> Result<i64> {
        let Some(text) = self.options.get("--since") else { return Ok(0) };
        clock::parse(text).ok_or_else(|| "--since 要写成 16:30 或 \"2026-12-18 16:30\" 这样的时间".into())
    }

    // 要看的日志：带 --prev 是上一次运行的
    fn log(&self, s: &Service) -> Result<String> {
        if !self.has("--prev") {
            return Ok(s.id.clone());
        }
        let id = previous(&s.id);
        if !log_file(&id).exists() {
            bail!("{} 没有上一次运行的日志", s.name);
        }
        Ok(id)
    }

    // 把写了的配置项改到服务上
    fn apply(&self, s: &mut Service) -> Result<()> {
        for (key, value) in &self.options {
            match key.as_str() {
                "--name" => s.name = value.clone(),
                "--cmd" => s.cmd = value.clone(),
                "--build" => s.build = value.clone(),
                "--port" if value.is_empty() => s.port = None,
                "--port" => s.port = Some(value.parse().map_err(|_| format!("端口不对：{value}"))?),
                _ => s.cwd = directory(value)?,
            }
        }
        Ok(())
    }
}

fn directory(path: &str) -> Result<PathBuf> {
    fs::canonicalize(path).map_err(|e| format!("目录不对：{path}（{e}）").into())
}

struct App {
    config: Config,
    /// 当前目录所在的项目；在项目里时只看这个项目的服务
    project: Option<PathBuf>,
}

impl App {
    fn services(&self) -> Vec<&Service> {
        self.config.services.iter().filter(|s| self.project.as_ref().is_none_or(|p| s.cwd.starts_with(p))).collect()
    }

    fn pick(&self, query: &str) -> Result<&Service> {
        if query.is_empty() {
            bail!("要写服务名，用 devdesk ls 看有哪些");
        }
        let all = self.services();
        let mut hit: Vec<_> = all.iter().filter(|s| s.id == query || s.name == query).collect();
        if hit.is_empty() {
            hit = all.iter().filter(|s| s.name.to_lowercase().contains(&query.to_lowercase())).collect();
        }
        let names = |list: &mut dyn Iterator<Item = &str>| list.collect::<Vec<_>>().join("、");
        match hit.len() {
            1 => Ok(hit[0]),
            0 => bail!("没有叫「{query}」的服务。现有：{}", names(&mut all.iter().map(|s| s.name.as_str()))),
            _ => bail!("「{query}」对应多个服务：{}，写全一点", names(&mut hit.iter().map(|s| s.name.as_str()))),
        }
    }

    // up 和 down 针对整个项目的服务
    fn group(&self) -> Result<Vec<&Service>> {
        if self.project.is_none() {
            bail!("要在某个项目目录里运行，用 devdesk project 把目录添加为项目");
        }
        let all = self.services();
        if all.is_empty() {
            bail!("这个项目还没有服务，用 devdesk add 添加");
        }
        Ok(all)
    }
}

fn line(s: &Service, st: &Status) -> Result<String> {
    let label = match st.state {
        State::Building => "构建中",
        State::Starting => "启动中",
        State::Running => "运行中",
        State::Stopped => "已停止",
        State::Failed => "异常退出",
        State::BuildFailed => "构建失败",
    };
    let mut out = format!("{label:　<4}  {}", s.name);
    if let Some(port) = s.port {
        out += &format!("  :{port}");
    }
    if st.pid > 0 {
        out += &format!("  进程 {}", st.pid);
    }
    if st.state == State::Running && !st.owned {
        out += "（外部启动）";
    }
    if matches!(st.state, State::Failed | State::BuildFailed) {
        out += &format!("  退出码 {}", st.exit);
    }
    if s.port.is_some_and(|port| !st.ports.is_empty() && !st.ports.contains(&port)) {
        let ports: Vec<_> = st.ports.iter().map(u16::to_string).collect();
        out += &format!("  注意：实际在 {} 端口", ports.join("、"));
    }
    if st.state == State::Running && st.owned {
        let errors = logs::count_errors(&s.id, clock::now_ms() / 1000 - 900)?;
        if errors > 0 {
            out += &format!("  注意：最近 15 分钟 {errors} 条报错");
        }
    }
    Ok(out)
}

fn describe(s: &Service) -> Result<()> {
    let none = |text: String| if text.is_empty() { "（没有）".into() } else { text };
    println!("{}", line(s, &status(s)?)?);
    println!("id        {}", s.id);
    println!("目录      {}", s.cwd.display());
    println!("构建命令  {}", none(s.build.clone()));
    println!("启动命令  {}", s.cmd);
    println!("端口      {}", none(s.port.map(|p| p.to_string()).unwrap_or_default()));
    println!("日志文件  {}", log_file(&s.id).display());
    Ok(())
}

// 等服务就绪，状态变了就打一行；没启动成功时打出最后的日志。构建花多久不好说，不算在等待时间里
fn wait_ready(s: &Service) -> Result<()> {
    let mut shown = None;
    let mut since = Instant::now();
    loop {
        let st = status(s)?;
        if shown != Some(st.state) {
            println!("{}", line(s, &st)?);
            shown = Some(st.state);
        }
        match st.state {
            State::Running => {
                if let Some(port) = s.port {
                    println!("http://localhost:{}", if st.ports.contains(&port) { port } else { *st.ports.first().unwrap_or(&port) });
                }
                return Ok(());
            }
            State::Building => since = Instant::now(),
            State::Starting if since.elapsed().as_secs() > 180 => bail!("等了 180 秒还没就绪，用 devdesk logs 看看"),
            State::Starting => {}
            _ => {
                println!("\n{} 没有启动成功，最后的日志：", s.name);
                logs::print(&s.id, 30, false, 0)?;
                exit(1);
            }
        }
        thread::sleep(Duration::from_millis(50));
    }
}

// 启动并等它就绪；已经在跑的不动，正在启动的接着等
fn launch(s: &Service) -> Result<()> {
    if matches!(status(s)?.state, State::Stopped | State::Failed | State::BuildFailed) {
        start(s)?;
    }
    wait_ready(s)
}

fn run(cmd: &str, args: &[String]) -> Result<()> {
    const FIELDS: [&str; 5] = ["--name", "--cmd", "--build", "--port", "--cwd"];
    if cmd == "__run" {
        return service::supervise(&args[0]);
    }
    let config = Config::load()?;
    let cwd = env::current_dir()?;
    let project = config.projects.iter().filter(|p| cwd.starts_with(p)).max_by_key(|p| p.as_os_str().len()).cloned();
    let mut app = App { config, project };
    let plain = || Args::parse(args, &[], &[]);

    match cmd {
        "ls" => {
            plain()?;
            if let Some(project) = &app.project {
                println!("项目 {}\n", project.display());
            }
            for s in app.services() {
                println!("{}", line(s, &status(s)?)?);
            }
            if app.services().is_empty() {
                println!("没有服务，用 devdesk add 添加");
            }
        }
        "show" => describe(app.pick(plain()?.word())?)?,
        "start" => launch(app.pick(plain()?.word())?)?,
        "restart" => {
            let args = plain()?;
            let s = app.pick(args.word())?;
            stop(s)?;
            launch(s)?;
        }
        "stop" => {
            let args = plain()?;
            let s = app.pick(args.word())?;
            stop(s)?;
            println!("已停止 {}", s.name);
        }
        "up" => {
            plain()?;
            for s in app.group()? {
                launch(s)?;
            }
        }
        "down" => {
            plain()?;
            for s in app.group()?.into_iter().rev() {
                stop(s)?;
                println!("已停止 {}", s.name);
            }
        }
        "logs" => {
            let args = Args::parse(args, &["-n", "--since"], &["--errors", "--prev", "-f"])?;
            let s = app.pick(args.word())?;
            let log = args.log(s)?;
            let (since, errors) = (args.since()?, args.has("--errors"));
            let n = match args.options.get("-n") {
                Some(n) => n.parse().map_err(|_| format!("行数不对：{n}"))?,
                None if since > 0 => 200,
                None => 40,
            };
            let st = status(s)?;
            if st.state == State::Running && !st.owned && !args.has("--prev") {
                println!("（这个服务不是用 devdesk 启动的，看不到它现在的输出；restart 后就有了）");
            }
            let pos = logs::print(&log, n, errors, since)?;
            if args.has("-f") && !args.has("--prev") {
                logs::follow(&s.id, pos, errors)?;
            }
        }
        "errors" => {
            let args = Args::parse(args, &["--since"], &["--prev"])?;
            let s = app.pick(args.word())?;
            let groups = logs::errors(&args.log(s)?, args.since()?)?;
            let time = |at: i64| {
                let tm = clock::local(at);
                format!("{:02}-{:02} {:02}:{:02}", tm.tm_mon + 1, tm.tm_mday, tm.tm_hour, tm.tm_min)
            };
            for g in &groups {
                match (g.first, g.last) {
                    (Some(first), Some(last)) if g.count > 1 => println!("{} 起  {} 条  {}（最近 {}）", time(first), g.count, g.text, time(last)),
                    (Some(at), _) => println!("{}  1 条  {}", time(at), g.text),
                    _ => println!("{} 条  {}", g.count, g.text),
                }
            }
            println!("共 {} 条报错", groups.iter().map(|g| g.count).sum::<usize>());
            if groups.is_empty() && !args.has("--prev") && log_file(&previous(&s.id)).exists() {
                println!("上一次运行的用 --prev 看");
            }
        }
        "add" => {
            let args = Args::parse(args, &FIELDS[1..], &[])?;
            if args.word().is_empty() || !args.options.contains_key("--cmd") {
                bail!("用法：devdesk add <名称> --cmd <启动命令> [--build 构建命令] [--port 端口] [--cwd 目录]");
            }
            let mut s = Service { id: format!("{:x}", clock::now_ms()), name: args.word().into(), cwd, ..Default::default() };
            args.apply(&mut s)?;
            app.config.services.push(s.clone());
            app.config.save()?;
            describe(&s)?;
        }
        "set" => {
            let args = Args::parse(args, &FIELDS, &[])?;
            let id = app.pick(args.word())?.id.clone();
            if args.options.is_empty() {
                bail!("用法：devdesk set <服务> [--name 名称] [--cmd 启动命令] [--build 构建命令] [--port 端口] [--cwd 目录]");
            }
            let s = app.config.services.iter_mut().find(|s| s.id == id).unwrap();
            args.apply(s)?;
            let s = s.clone();
            app.config.save()?;
            describe(&s)?;
        }
        "rm" => {
            let args = plain()?;
            let s = app.pick(args.word())?.clone();
            if status(&s)?.owned {
                stop(&s)?;
            }
            app.config.services.retain(|x| x.id != s.id);
            app.config.save()?;
            for path in [log_file(&s.id), log_file(&previous(&s.id)), run_file(&s.id)] {
                if path.exists() {
                    fs::remove_file(path)?;
                }
            }
            println!("已删除 {}", s.name);
        }
        "project" => {
            let args = plain()?;
            let dir = directory(if args.word().is_empty() { "." } else { args.word() })?;
            if !app.config.projects.contains(&dir) {
                app.config.projects.push(dir.clone());
                app.config.save()?;
            }
            println!("已添加项目 {}", dir.display());
        }
        _ => bail!("不认识的命令：{cmd}\n\n{HELP}"),
    }
    Ok(())
}

fn main() {
    // 输出接到 head 之类提前关掉的管道时安静退出
    unsafe { libc::signal(libc::SIGPIPE, libc::SIG_DFL) };
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() || args.iter().any(|a| a == "-h" || a == "--help") || args[0] == "help" {
        return println!("{HELP}");
    }
    if let Err(e) = run(&args[0], &args[1..]) {
        eprintln!("{e}");
        exit(1);
    }
}
