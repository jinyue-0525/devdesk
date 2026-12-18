// 存在 ~/.devdesk 里的东西：config 是项目和服务，run/<id> 是运行记录，logs/<id>.log 是日志，logs/<id>.prev.log 是上一次运行的日志
use crate::{bail, Result};
use std::{env, fs, path::{Path, PathBuf}};

#[derive(Default)]
pub struct Config {
    pub projects: Vec<PathBuf>,
    pub services: Vec<Service>,
}

#[derive(Default, Clone)]
pub struct Service {
    pub id: String,
    pub name: String,
    pub cwd: PathBuf,
    pub cmd: String,
    /// 每次启动前先运行的构建命令，没有就是空的
    pub build: String,
    pub port: Option<u16>,
}

/// 一次运行的记录，由看着这个服务的进程写
#[derive(Default)]
pub struct Run {
    /// 进程组号，也是看着这个服务的进程号；0 是没在运行
    pub pid: i32,
    /// 毫秒
    pub started_at: i64,
    pub building: bool,
    /// 退出码，被信号结束的是 128 + 信号值
    pub exit: i32,
}

fn dir() -> PathBuf {
    PathBuf::from(env::var_os("HOME").expect("没有 HOME 环境变量")).join(".devdesk")
}

pub fn log_file(id: &str) -> PathBuf {
    dir().join("logs").join(format!("{id}.log"))
}

/// 上一次运行的日志用这个 id 读
pub fn previous(id: &str) -> String {
    format!("{id}.prev")
}

pub fn run_file(id: &str) -> PathBuf {
    dir().join("run").join(id)
}

// 先写到旁边再改名，别的进程不会读到写了一半的内容
fn write(path: &Path, text: &str) -> Result<()> {
    fs::create_dir_all(path.parent().unwrap())?;
    let temp = path.with_extension(std::process::id().to_string());
    fs::write(&temp, text)?;
    Ok(fs::rename(temp, path)?)
}

impl Config {
    // 每行一个 键=值，[service] 开始一个新的服务
    pub fn load() -> Result<Self> {
        let path = dir().join("config");
        let mut config = Self::default();
        if !path.exists() {
            return Ok(config);
        }
        for line in fs::read_to_string(path)?.lines() {
            if line == "[service]" {
                config.services.push(Service::default());
                continue;
            }
            let Some((key, value)) = line.split_once('=') else { continue };
            if key == "project" {
                config.projects.push(value.into());
                continue;
            }
            let Some(s) = config.services.last_mut() else { continue };
            match key {
                "id" => s.id = value.into(),
                "name" => s.name = value.into(),
                "cwd" => s.cwd = value.into(),
                "cmd" => s.cmd = value.into(),
                "build" => s.build = value.into(),
                "port" => s.port = value.parse().ok(),
                _ => {}
            }
        }
        Ok(config)
    }

    pub fn save(&self) -> Result<()> {
        let mut text = String::new();
        for path in &self.projects {
            text += &format!("project={}\n", path.display());
        }
        for s in &self.services {
            if [&s.name, &s.cmd, &s.build].iter().any(|x| x.contains('\n')) {
                bail!("名称和命令要写成一行，多步命令用 && 连接或放进脚本");
            }
            let port = s.port.map(|p| p.to_string()).unwrap_or_default();
            text += &format!("\n[service]\nid={}\nname={}\ncwd={}\ncmd={}\nbuild={}\nport={port}\n", s.id, s.name, s.cwd.display(), s.cmd, s.build);
        }
        write(&dir().join("config"), &text)
    }
}

impl Run {
    pub fn load(id: &str) -> Result<Self> {
        let path = run_file(id);
        if !path.exists() {
            return Ok(Self::default());
        }
        let text = fs::read_to_string(path)?;
        let mut n = text.split_whitespace().map(|x| x.parse::<i64>().unwrap_or(0));
        let mut next = || n.next().unwrap_or(0);
        Ok(Self { pid: next() as i32, started_at: next(), building: next() == 1, exit: next() as i32 })
    }

    pub fn save(&self, id: &str) -> Result<()> {
        write(&run_file(id), &format!("{} {} {} {}\n", self.pid, self.started_at, self.building as u8, self.exit))
    }
}
