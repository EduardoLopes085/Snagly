use crate::Job;
use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom, Write},
    net::TcpStream,
    sync::atomic::Ordering,
    time::Instant,
};

pub fn range(value: &str, size: u64) -> Option<(u64, u64)> {
    let (a, b) = value.strip_prefix("bytes=")?.split_once('-')?;
    if size == 0 || value.contains(',') {
        return None;
    }
    if a.is_empty() {
        let suffix = b.parse::<u64>().ok()?;
        return (suffix > 0).then(|| (size.saturating_sub(suffix), size - 1));
    }
    let start = a.parse::<u64>().ok()?;
    let end = if b.is_empty() {
        size - 1
    } else {
        b.parse::<u64>().ok()?.min(size - 1)
    };
    (start <= end && start < size).then_some((start, end))
}
pub fn respond(
    socket: &mut TcpStream,
    path: &std::path::Path,
    filename: &str,
    headers: &str,
    job: &Job,
) -> io::Result<()> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let mut lines = headers.split("\r\n");
    let head = lines.next().unwrap_or("").starts_with("HEAD ");
    let values: Vec<_> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.to_ascii_lowercase(), v.trim()))
        .collect();
    let etag = format!("\"{}-{size}\"", job.id);
    let request_range = values.iter().find(|(k, _)| k == "range").map(|(_, v)| *v);
    let if_range = values
        .iter()
        .find(|(k, _)| k == "if-range")
        .map(|(_, v)| *v);
    let requested = if !head && if_range.is_none_or(|v| v == etag) {
        request_range
    } else {
        None
    };
    let (start, end) = if let Some(value) = requested {
        let Some(range) = range(value, size) else {
            return write!(socket,"HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{size}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        };
        range
    } else {
        (0, size.saturating_sub(1))
    };
    let length = if size == 0 { 0 } else { end - start + 1 };
    let status = if requested.is_some() {
        "206 Partial Content"
    } else {
        "200 OK"
    };
    let content_range = if requested.is_some() {
        format!("Content-Range: bytes {start}-{end}/{size}\r\n")
    } else {
        String::new()
    };
    let mime = if filename.ends_with(".mp3") {
        "audio/mpeg"
    } else {
        "video/mp4"
    };
    write!(socket,"HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Disposition: attachment; filename=\"{filename}\"\r\nContent-Length: {length}\r\nAccept-Ranges: bytes\r\nETag: {etag}\r\n{content_range}Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n")?;
    if head {
        return Ok(());
    }
    file.seek(SeekFrom::Start(start))?;
    let mut remaining = length;
    let mut buffer = [0u8; 64 * 1024];
    while remaining > 0 && !job.cancel.load(Ordering::SeqCst) {
        let count = file.read(&mut buffer[..remaining.min(64 * 1024) as usize])?;
        if count == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        socket.write_all(&buffer[..count])?;
        remaining -= count as u64;
        if let Ok(mut activity) = job.activity.lock() {
            *activity = Instant::now();
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn single_ranges_are_bounded_and_suffixes_are_supported() {
        assert_eq!(range("bytes=2-5", 10), Some((2, 5)));
        assert_eq!(range("bytes=8-", 10), Some((8, 9)));
        assert_eq!(range("bytes=-3", 10), Some((7, 9)));
        assert_eq!(range("bytes=0-999", 10), Some((0, 9)));
        for bad in [
            "bytes=10-",
            "bytes=5-2",
            "bytes=0-1,4-5",
            "bytes=-0",
            "bytes=x-",
            "other=0-1",
        ] {
            assert_eq!(range(bad, 10), None);
        }
    }
}
