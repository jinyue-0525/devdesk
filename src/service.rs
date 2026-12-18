// 服务的状态、启动和停止
use crate::{bail, clock::now_ms, logs, store::{log_file, previous, run_file, Config, Run, Service}, system, Result};
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::process::{Command, Stdio};
use std::{env, fs, io, thread, time::Duration};

#[derive(Clone, Copy, PartialEq)]
pub enum State {
    Building,
    Starting,
    Running,
    Stopped,
    Failed,
    BuildFailed,
}

pub struct Status {
    pub state: State,
    /// 监听端口的进程，还没监听时是看着服务的进程；0 是没有或看不到
    pub pid: i32,
    /// 是不是用 devdesk 启动的
    pub owned: bool,
    /// 实际在监听的端口
    pub ports: Vec<u16>,
    pub exit: i32,
}

// 这次运行的进程组，已经结束的返回 None
fn group(run: &Run) -> Option<i32> {
    (run.pid > 0 && run.started_at >= system::booted_at() && system::alive(-run.pid)).then_some(run.pid)
}

pub fn status(s: &Service) -> Result<Status> {
    let run = Run::load(&s.id)?;
    let mut st = Status { state: State::Stopped, pid: 0, owned: false, ports: vec![], exit: run.exit };
    if let Some(group) = group(&run) {
        st.owned = true;
        st.pid = group;
        for pid in system::family(group) {
            for port in system::listening(pid) {
                if st.ports.is_empty() || Some(port) == s.port {
                    st.pid = pid;
                }
                st.ports.push(port);
            }
        }
        st.ports.sort();
        st.ports.dedup();
        // 配了端口的等到有端口通了才算就绪，没配端口的撑过 2 秒才算
        let ready = match s.port {
            Some(port) => !st.ports.is_empty() || system::port_open(port),
            None => now_ms() - run.started_at > 2000,
        };
        st.state = if run.building { State::Building } else if ready { State::Running } else { State::Starting };
    } else if let Some(port) = s.port.filter(|port| system::port_open(*port)) {
        // 不是用 devdesk 启动的，但配置的端口上有进程在监听
        st.state = State::Running;
        st.pid = system::port_owner(port).unwrap_or(0);
    } else if ![0, 130, 137, 143].contains(&run.exit) {
        st.state = if run.building { State::BuildFailed } else { State::Failed };
    }
    Ok(st)
}

/// 起一个独立的进程看着这个服务，不等它就绪
pub fn start(s: &Service) -> Result<()> {
    if !s.cwd.is_dir() {
        bail!("目录不存在：{}", s.cwd.display());
    }
    let path = log_file(&s.id);
    fs::create_dir_all(path.parent().unwrap())?;
    // 上一次的日志留一份，重启后还能查之前为什么出错
    if path.exists() {
        fs::rename(&path, log_file(&previous(&s.id)))?;
    }
    fs::write(&path, "")?;
    let record = run_file(&s.id);
    if record.exists() {
        fs::remove_file(&record)?;
    }
    let log = fs::OpenOptions::new().append(true).open(&path)?;
    // 不带上当前终端的环境变量，从哪里启动结果都一样；PATH 等由登录 shell 设置
    let keep = ["HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "SSH_AUTH_SOCK"];
    let mut command = Command::new(env::current_exe()?);
    command.args(["__run", &s.id]).current_dir(&s.cwd).env_clear().envs(keep.iter().filter_map(|key| Some((key, env::var_os(key)?))));
    command.env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin").stdin(Stdio::null()).stdout(log.try_clone()?).stderr(log);
    // 先 fork 一次再自成会话：和当前终端、和调用它的程序都没有关系了，它们退出不影响服务
    unsafe {
        command.pre_exec(|| match libc::fork() {
            -1 => Err(io::Error::last_os_error()),
            0 => {
                libc::setsid();
                Ok(())
            }
            _ => libc::_exit(0),
        });
    }
    command.spawn()?.wait()?;
    while !record.exists() {
        thread::sleep(Duration::from_millis(2));
    }
    Ok(())
}

/// 看着服务的进程做的事：先构建再启动，记下退出码，日志太大时截短
pub fn supervise(id: &str) -> Result<()> {
    let config = Config::load()?;
    let Some(s) = config.services.iter().find(|s| s.id == id) else { bail!("没有这个服务：{id}") };
    let log = id.to_string();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(60));
        logs::rotate(&log).ok();
    });
    let pid = std::process::id() as i32;
    for (command, building) in [(&s.build, true), (&s.cmd, false)] {
        if command.is_empty() {
            continue;
        }
        Run { pid, started_at: now_ms(), building, exit: 0 }.save(id)?;
        println!("$ {command}");
        // 登录交互 shell 会带上终端里的 PATH（node、java、mvn 等）
        let result = Command::new("/bin/zsh").args(["-ilc", command]).env("FORCE_COLOR", "0").status()?;
        let exit = result.code().unwrap_or_else(|| 128 + result.signal().unwrap_or(0));
        if !building || exit != 0 {
            Run { pid: 0, started_at: 0, building, exit }.save(id)?;
            break;
        }
    }
    Ok(())
}

/// 停止并等它完全退出：先正常结束，8 秒还没退出就强制结束
pub fn stop(s: &Service) -> Result<()> {
    let st = status(s)?;
    // 自己启动的连同子进程一起结束（整个进程组），外部启动的只结束它自己
    let target = match group(&Run::load(&s.id)?) {
        Some(group) => -group,
        None if st.state == State::Running && st.pid > 0 => st.pid,
        None if st.state == State::Running => bail!("{} 的端口被别的用户的进程占着，停不了", s.name),
        None => return Ok(()),
    };
    let family = if target < 0 { system::family(-target) } else { vec![] };
    system::kill(target, libc::SIGTERM)?;
    for i in 0..1000 {
        if !system::alive(target) {
            // 自己另开了进程组的子进程不会收到上面的信号，单独结束
            family.iter().filter(|pid| system::alive(**pid)).for_each(|pid| drop(system::kill(*pid, libc::SIGTERM)));
            return Run::default().save(&s.id);
        }
        if i == 800 {
            system::kill(target, libc::SIGKILL)?;
        }
        thread::sleep(Duration::from_millis(10));
    }
    bail!("{} 没能停下来，进程 {}", s.name, st.pid)
}
