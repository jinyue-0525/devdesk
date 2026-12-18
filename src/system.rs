// 直接用系统接口查进程和端口，不起 ps、lsof
use std::{io, mem, net::TcpStream, ptr};

const PROC_ALL_PIDS: u32 = 1;
const PROC_PGRP_ONLY: u32 = 2;
const PROC_PPID_ONLY: u32 = 6;
// <sys/proc_info.h> 里 struct socket_fdinfo 的大小和要用到的字段位置，libc 库没有定义它
const SOCKET_INFO: i32 = 3;
const SOCKET_INFO_SIZE: usize = 792;
const KIND: usize = 256;
const LOCAL_PORT: usize = 268;
const TCP_STATE: usize = 344;
const KIND_TCP: i32 = 2;
const STATE_LISTEN: i32 = 1;

fn pids(kind: u32, info: i32) -> Vec<i32> {
    unsafe {
        // 先问要多大，再多留一点给这期间新起的进程
        let size = libc::proc_listpids(kind, info as u32, ptr::null_mut(), 0).max(0) as usize / 4 + 32;
        let mut list = vec![0i32; size];
        let used = libc::proc_listpids(kind, info as u32, list.as_mut_ptr().cast(), (size * 4) as i32).max(0) as usize;
        list.truncate(used / 4);
        list.retain(|pid| *pid > 0);
        list
    }
}

/// 一个进程组的成员连同它们的子孙进程
pub fn family(group: i32) -> Vec<i32> {
    let mut all = pids(PROC_PGRP_ONLY, group);
    let mut i = 0;
    while i < all.len() {
        for child in pids(PROC_PPID_ONLY, all[i]) {
            if !all.contains(&child) {
                all.push(child);
            }
        }
        i += 1;
    }
    all
}

/// 一个进程在监听的 TCP 端口
pub fn listening(pid: i32) -> Vec<u16> {
    const FD: usize = mem::size_of::<libc::proc_fdinfo>();
    let mut ports = Vec::new();
    unsafe {
        let size = libc::proc_pidinfo(pid, libc::PROC_PIDLISTFDS, 0, ptr::null_mut(), 0).max(0) as usize / FD;
        let mut fds: Vec<libc::proc_fdinfo> = Vec::with_capacity(size);
        let used = libc::proc_pidinfo(pid, libc::PROC_PIDLISTFDS, 0, fds.as_mut_ptr().cast(), (size * FD) as i32);
        fds.set_len(used.max(0) as usize / FD);
        for fd in fds.iter().filter(|fd| fd.proc_fdtype == libc::PROX_FDTYPE_SOCKET as u32) {
            let mut info = [0u8; SOCKET_INFO_SIZE];
            if libc::proc_pidfdinfo(pid, fd.proc_fd, SOCKET_INFO, info.as_mut_ptr().cast(), SOCKET_INFO_SIZE as i32) != SOCKET_INFO_SIZE as i32 {
                continue;
            }
            let int = |at: usize| i32::from_ne_bytes(info[at..at + 4].try_into().unwrap());
            if int(KIND) == KIND_TCP && int(TCP_STATE) == STATE_LISTEN {
                ports.push(u16::from_be(int(LOCAL_PORT) as u16));
            }
        }
    }
    ports
}

/// 本机这个端口能连上
pub fn port_open(port: u16) -> bool {
    TcpStream::connect(("127.0.0.1", port)).is_ok() || TcpStream::connect(("::1", port)).is_ok()
}

/// 在监听这个端口的进程；别的用户的进程看不到
pub fn port_owner(port: u16) -> Option<i32> {
    pids(PROC_ALL_PIDS, 0).into_iter().find(|pid| listening(*pid).contains(&port))
}

/// 给进程发信号；负数是整个进程组
pub fn kill(pid: i32, signal: i32) -> io::Result<()> {
    if unsafe { libc::kill(pid, signal) } == 0 { Ok(()) } else { Err(io::Error::last_os_error()) }
}

pub fn alive(pid: i32) -> bool {
    kill(pid, 0).is_ok()
}

/// 开机时间（毫秒）。电脑重启后进程号会被别的进程用上，开机之前的运行记录要作废
pub fn booted_at() -> i64 {
    let mut time = libc::timeval { tv_sec: 0, tv_usec: 0 };
    let mut size = mem::size_of::<libc::timeval>();
    unsafe { libc::sysctlbyname(c"kern.boottime".as_ptr(), (&raw mut time).cast(), &mut size, ptr::null_mut(), 0) };
    time.tv_sec * 1000
}
