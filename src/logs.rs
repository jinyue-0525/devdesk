// 服务日志：分成一条条记录，认出每条的时间和是不是报错。从末尾往前读，够用就停
use crate::{clock::{level_end, Clock}, store::log_file, Result};
use std::{collections::HashMap, fs::{self, File}, io::{self, Write}, os::unix::fs::FileExt, thread, time::Duration};

const MAX: u64 = 20 * 1024 * 1024; // 超过这么大就截短
const KEEP: u64 = 2 * 1024 * 1024; // 截短后保留最后这么多
const FIRST: u64 = 128 * 1024; // 先读最后这么多，不够再往前读

struct Record<'a> {
    at: Option<i64>,
    /// 行首的时间和级别在哪结束
    head: usize,
    error: bool,
    text: &'a [u8],
}

/// 合并在一起的相同报错。时间是秒，日志没写时间的是 None
pub struct Group {
    pub first: Option<i64>,
    pub last: Option<i64>,
    pub count: usize,
    pub text: String,
}

/// 去掉颜色等控制符；单独的回车（进度条刷新）当作换行
fn clean(raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        // 一段普通文字整段复制
        let plain = raw[i..].iter().position(|b| matches!(b, 0x1b | b'\r')).unwrap_or(raw.len() - i);
        out.extend_from_slice(&raw[i..i + plain]);
        i += plain;
        match raw.get(i) {
            Some(b'\r') => {
                if raw.get(i + 1) != Some(&b'\n') {
                    out.push(b'\n');
                }
                i += 1;
            }
            Some(_) if raw.get(i + 1) == Some(&b'[') => {
                let end = raw[i + 2..].iter().position(|b| !matches!(b, b'0'..=b'9' | b';' | b'?'));
                i += 3 + end.unwrap_or(raw.len() - i);
            }
            Some(_) => i += 1,
            None => {}
        }
    }
    out
}

fn is_error(line: &[u8]) -> bool {
    let word = |b: Option<&u8>| b.is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_');
    let text = line.trim_ascii_start();
    if text.len() < line.len() && text.starts_with(b"at ") {
        return true;
    }
    line.iter().enumerate().any(|(i, b)| {
        let whole = |w: &[u8]| line[i..].starts_with(w) && !word(line.get(i + w.len())) && (i == 0 || !word(line.get(i - 1)));
        match b {
            b'E' => whole(b"ERROR") || line[i..].starts_with(b"Error:") || (line[i..].starts_with(b"Exception") && !word(line.get(i + 9))),
            b'F' => whole(b"FATAL"),
            b'C' => whole(b"Caused by"),
            b'f' => whole(b"failed"),
            _ => false,
        }
    })
}

// 带时间或级别的行开始新的一条，后面的消息、栈帧都归它，直到下一个这样的行；
// 都不带的日志一行一条，缩进的行和 Caused by 跟着上一条
fn records(text: &[u8]) -> Vec<Record<'_>> {
    let mut all: Vec<Record> = Vec::new();
    let mut clock = Clock::new();
    let (mut start, mut pos, mut marked, mut at) = (0, 0, false, None);
    for line in text.split_inclusive(|b| *b == b'\n') {
        let time = clock.stamp(line);
        let head = time.map_or(0, |(_, end)| end);
        let level = level_end(&line[head..]);
        let mark = time.is_some() || level.is_some();
        let follows = line[0].is_ascii_whitespace() || line.starts_with(b"Caused by:");
        at = time.map(|(at, _)| at).or(at);
        if all.is_empty() || mark || line.starts_with(b"$ ") || (!marked && !follows) {
            all.push(Record { at, head: head + level.unwrap_or(0), error: false, text: &[] });
            (start, marked) = (pos, mark);
        }
        pos += line.len();
        let last = all.last_mut().unwrap();
        last.text = &text[start..pos];
        // $ 开头的是 devdesk 记下的命令，不算报错
        last.error = last.error || (!line.starts_with(b"$ ") && is_error(line));
    }
    all
}

// 读日志的最后 size 字节（从完整的一行开始）。返回内容、文件有多大、是不是整个文件
fn tail(id: &str, size: u64) -> Result<(Vec<u8>, u64, bool)> {
    let path = log_file(id);
    if !path.exists() {
        return Ok((Vec::new(), 0, true));
    }
    let file = File::open(path)?;
    let len = file.metadata()?.len();
    let from = len.saturating_sub(size);
    let mut raw = vec![0; (len - from) as usize];
    file.read_exact_at(&mut raw, from)?;
    let start = if from == 0 { 0 } else { raw.iter().position(|b| *b == b'\n').map_or(raw.len(), |i| i + 1) };
    Ok((clean(&raw[start..]), len, from == 0))
}

// 异常去掉包名：org.a.b.SomeException: x → SomeException: x
fn unqualified(text: &str) -> &str {
    let text = text.trim();
    let name = text.split(':').next().unwrap();
    match name.rfind('.') {
        Some(dot) if name.bytes().all(|b| b.is_ascii_alphanumeric() || b"._$".contains(&b)) && name[dot + 1..].starts_with(|c: char| c.is_ascii_uppercase()) => &text[dot + 1..],
        _ => text,
    }
}

// 用来判断是不是同一种错：只看开头一段，忽略 token 这类长串和长数字（编号、时间戳）；短数字可能是端口、状态码，要分开
fn pattern(text: &str) -> String {
    let word = |c: char| c.is_ascii_alphanumeric() || "-_%".contains(c);
    let mut out = String::new();
    for part in text.split_inclusive(|c| !word(c)) {
        let len = part.trim_end_matches(|c| !word(c)).len();
        if len >= 32 && part.contains(|c: char| c.is_ascii_digit()) {
            out.push('#');
            out += &part[len..];
            continue;
        }
        for run in part.split_inclusive(|c: char| !c.is_ascii_digit()) {
            let digits = run.bytes().take_while(u8::is_ascii_digit).count();
            out += if digits >= 5 { "#" } else { &run[..digits] };
            out += &run[digits..];
        }
    }
    out.chars().take(120).collect()
}

fn clip(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.into(),
    }
}

// 一句话说出是什么错（最多 100 字左右），以及用来合并的特征。有异常的是异常和最里层的 Caused by，没有的是日志消息
fn summary(record: &Record) -> (String, String) {
    let text = String::from_utf8_lossy(record.text);
    let mut lines = text.lines();
    let first = lines.next().unwrap_or("");
    let rest: Vec<&str> = lines.collect();
    let thrown = rest.iter().find(|l| !l.starts_with(char::is_whitespace) && !l.starts_with("Caused by:") && is_error(l.as_bytes()));
    let main = if let Some(thrown) = thrown {
        thrown
    } else if let Some(message) = rest.first().and_then(|l| l.trim_start().strip_prefix("- ")) {
        // 有的日志格式把消息写在第二行
        message
    } else {
        let message = first.get(record.head..).unwrap_or(first).trim_start_matches([' ', ']', ':']);
        // 前面的线程名和类名不要
        let split = if record.head > 0 { message.split_once(" - ").or(message.split_once(" : ")) } else { None };
        split.map_or(message, |(_, message)| message)
    };
    let main = unqualified(main);
    match rest.iter().rev().find_map(|l| l.strip_prefix("Caused by:")).map(unqualified) {
        Some(cause) => {
            let room = 100 - cause.chars().count().min(40);
            let head = clip(main, room);
            let cause_text = clip(cause, 100 - main.chars().count().min(room));
            (format!("{head}，根源 {cause_text}"), pattern(main) + &pattern(cause))
        }
        None => (clip(main, 100), pattern(main)),
    }
}

/// 报错合并成几种，按第一次出现的先后排；since 是从什么时候看起（秒），0 是全部
pub fn errors(id: &str, since: i64) -> Result<Vec<Group>> {
    scan(id, since, |all| {
        let mut groups: Vec<Group> = Vec::new();
        let mut index = HashMap::new();
        for record in all.iter().filter(|r| r.error && (since == 0 || r.at.is_some_and(|at| at >= since))) {
            let (text, key) = summary(record);
            let i = *index.entry(key).or_insert_with(|| {
                groups.push(Group { first: record.at, last: None, count: 0, text: String::new() });
                groups.len() - 1
            });
            let group = &mut groups[i];
            group.last = record.at;
            group.count += 1;
            group.text = text;
        }
        groups
    })
}

/// 从 since（秒）到现在有几条报错。没写时间的不算
pub fn count_errors(id: &str, since: i64) -> Result<usize> {
    scan(id, since, |all| all.iter().filter(|r| r.error && r.at.is_some_and(|at| at >= since)).count())
}

// 读出的记录至少从 since 开始，交给 f；0 是整个文件
fn scan<T>(id: &str, since: i64, f: impl FnOnce(&[Record]) -> T) -> Result<T> {
    let mut size = if since == 0 { u64::MAX } else { FIRST };
    loop {
        let (text, _, whole) = tail(id, size)?;
        let all = records(&text);
        if whole || all.iter().find_map(|r| r.at).is_some_and(|at| at < since) {
            return Ok(f(&all));
        }
        size *= 4;
    }
}

/// 打出最后 n 行；给了 since 就是从这个时间起的前 n 行。errors：只要报错的记录。返回读到了文件的哪里
pub fn print(id: &str, n: usize, errors: bool, since: i64) -> Result<u64> {
    let mut size = FIRST;
    loop {
        let (text, len, whole) = tail(id, size)?;
        let filled = |lines: &[u8]| lines.split(|b| *b == b'\n').filter(|l| !l.trim_ascii().is_empty()).count();
        let picked: Vec<&[u8]> = if errors || since > 0 {
            let all = records(&text);
            if since > 0 && !whole && !all.iter().find_map(|r| r.at).is_some_and(|at| at < since) {
                size *= 4;
                continue;
            }
            all.iter().filter(|r| (!errors || r.error) && (since == 0 || r.at.is_some_and(|at| at >= since))).map(|r| r.text).collect()
        } else {
            vec![&text]
        };
        let total: usize = picked.iter().map(|part| filled(part)).sum();
        if since == 0 && !whole && total < n {
            size *= 4;
            continue;
        }
        let lines = picked.iter().flat_map(|part| part.split(|b| *b == b'\n')).filter(|l| !l.trim_ascii().is_empty());
        let mut out = io::BufWriter::new(io::stdout().lock());
        for line in lines.skip(if since > 0 { 0 } else { total.saturating_sub(n) }).take(n) {
            out.write_all(line)?;
            out.write_all(b"\n")?;
        }
        if total == 0 {
            writeln!(out, "（没有{}）", if errors { "报错" } else { "输出" })?;
        } else if since > 0 && total > n {
            writeln!(out, "（后面还有 {} 行，用 -n 多看一些）", total - n)?;
        }
        out.flush()?;
        return Ok(len);
    }
}

/// 从 pos 开始持续输出新增的完整行
pub fn follow(id: &str, mut pos: u64, errors: bool) -> Result<()> {
    let path = log_file(id);
    loop {
        thread::sleep(Duration::from_millis(100));
        let len = fs::metadata(&path).map_or(0, |m| m.len());
        // 重新启动或截短过，从头再读
        if len < pos {
            pos = 0;
        }
        if len == pos {
            continue;
        }
        let mut raw = vec![0; (len - pos) as usize];
        File::open(&path)?.read_exact_at(&mut raw, pos)?;
        let Some(end) = raw.iter().rposition(|b| *b == b'\n') else { continue };
        pos += end as u64 + 1;
        let text = clean(&raw[..=end]);
        let mut out = io::stdout().lock();
        for record in records(&text).iter().filter(|r| !errors || r.error) {
            out.write_all(record.text)?;
        }
        out.flush()?;
    }
}

/// 日志太大时只留最后一段。服务用追加模式写，截短后会接着往末尾写
pub fn rotate(id: &str) -> Result<()> {
    let path = log_file(id);
    let file = File::open(&path)?;
    let len = file.metadata()?.len();
    if len <= MAX {
        return Ok(());
    }
    let mut raw = vec![0; KEEP as usize];
    file.read_exact_at(&mut raw, len - KEEP)?;
    let line = raw.iter().position(|b| *b == b'\n').map_or(0, |i| i + 1);
    Ok(fs::write(path, &raw[line..])?)
}
