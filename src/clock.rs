// 时间：当前时间、认日志行首写的时间
use std::{mem, time::{SystemTime, UNIX_EPOCH}};

const LEVELS: [&[u8]; 6] = [b"ERROR", b"FATAL", b"WARN", b"INFO", b"DEBUG", b"TRACE"];
const DAY: i64 = 86_400;

/// 当前时间（毫秒）
pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64
}

pub fn local(at: i64) -> libc::tm {
    unsafe {
        let mut tm = mem::zeroed();
        libc::localtime_r(&at, &mut tm);
        tm
    }
}

// 从 1970-01-01 到这一天的天数
fn days(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

fn number(text: &[u8], at: usize, len: usize) -> Option<i64> {
    text.get(at..at + len)?.iter().try_fold(0, |n, b| b.is_ascii_digit().then(|| n * 10 + (b - b'0') as i64))
}

fn skip(line: &[u8], mut i: usize, set: &[u8]) -> usize {
    while line.get(i).is_some_and(|b| set.contains(b)) {
        i += 1;
    }
    i
}

/// 行首的日志级别在哪结束；不是以级别开头的返回 None
pub fn level_end(line: &[u8]) -> Option<usize> {
    let i = skip(line, 0, b" \t[(");
    let level = LEVELS.iter().find(|level| line[i..].starts_with(level))?;
    let end = i + level.len();
    (!line.get(end).is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_')).then_some(end)
}

/// 认时间用的。换算本地时间较慢，同一个小时的只算一次
pub struct Clock {
    now: i64,
    today: (i64, i64, i64),
    hour: ((i64, i64, i64, i64), i64),
}

impl Clock {
    pub fn new() -> Self {
        let now = now_ms() / 1000;
        let tm = local(now);
        Self { now, today: (tm.tm_year as i64 + 1900, tm.tm_mon as i64 + 1, tm.tm_mday as i64), hour: ((0, 0, 0, 0), 0) }
    }

    fn local_hour(&mut self, key: (i64, i64, i64, i64)) -> i64 {
        if self.hour.0 != key {
            let at = unsafe {
                let mut tm: libc::tm = mem::zeroed();
                (tm.tm_year, tm.tm_mon, tm.tm_mday, tm.tm_hour, tm.tm_isdst) = (key.0 as i32 - 1900, key.1 as i32 - 1, key.2 as i32, key.3 as i32, -1);
                libc::mktime(&mut tm)
            };
            self.hour = (key, at);
        }
        self.hour.1
    }

    /// 行首写的时间（秒）和它在哪结束，前面可以有级别。认这几种：
    /// 2026-12-18 17:20:24、2026-12-18T09:20:24.123Z、17:20:24、3:20:12 PM
    pub fn stamp(&mut self, line: &[u8]) -> Option<(i64, usize)> {
        let mut i = skip(line, level_end(line).unwrap_or(0), b" \t[(]:");
        let mut date = None;
        if matches!(line.get(i + 4), Some(b'-' | b'/')) {
            date = Some((number(line, i, 4)?, number(line, i + 5, 2)?, number(line, i + 8, 2)?));
            i += 11;
        }
        let width = if line.get(i + 1) == Some(&b':') { 1 } else { 2 };
        let mut hour = number(line, i, width)?;
        i += width;
        if line.get(i) != Some(&b':') || line.get(i + 3) != Some(&b':') {
            return None;
        }
        let rest = number(line, i + 1, 2)? * 60 + number(line, i + 4, 2)?;
        i += 6;
        if matches!(line.get(i), Some(b'.' | b',')) {
            i = skip(line, i + 1, b"0123456789");
        }
        let tail = &line[i..];
        match (date, tail.first()) {
            (Some((y, m, d)), Some(b'Z')) => return Some((days(y, m, d) * DAY + hour * 3600 + rest, i + 1)),
            (Some((y, m, d)), Some(sign @ (b'+' | b'-'))) => {
                let minute = if tail.get(3) == Some(&b':') { 4 } else { 3 };
                if let (Some(h), Some(min)) = (number(tail, 1, 2), number(tail, minute, 2)) {
                    let offset = (h * 60 + min) * if *sign == b'-' { -60 } else { 60 };
                    return Some((days(y, m, d) * DAY + hour * 3600 + rest - offset, i + minute + 2));
                }
            }
            _ => {}
        }
        let half = tail.strip_prefix(b" ").unwrap_or(tail);
        if half.starts_with(b"AM") || half.starts_with(b"PM") {
            hour = hour % 12 + if half[0] == b'P' { 12 } else { 0 };
            i = line.len() - half.len() + 2;
        }
        let (y, m, d) = date.unwrap_or(self.today);
        let at = self.local_hour((y, m, d, hour)) + rest;
        // 只写了时分秒的按今天算，比现在还晚就是昨天的
        Some((if date.is_none() && at > self.now + 60 { at - DAY } else { at }, i))
    }
}

/// 命令行里写的时间：16:30、16:30:05、2026-12-18 16:30
pub fn parse(text: &str) -> Option<i64> {
    let full = if text.matches(':').count() == 1 { format!("{text}:00") } else { text.into() };
    Clock::new().stamp(full.as_bytes()).map(|(at, _)| at)
}
