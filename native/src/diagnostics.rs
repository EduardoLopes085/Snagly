// Never retain or forward raw tool diagnostics: they may contain signed URLs,
// cookies or local paths. Keep one bounded line and a known error category only.
#[derive(Default)]
pub struct Diagnostics {
    line: Vec<u8>,
}
impl Diagnostics {
    pub fn feed(&mut self, bytes: &[u8]) -> Option<&'static str> {
        let mut code = None;
        for &byte in bytes {
            if byte == b'\n' || byte == b'\r' {
                code = classify(&self.line).or(code);
                self.line.clear();
            } else if self.line.len() < 4096 {
                self.line.push(byte);
            }
        }
        code
    }
    pub fn finish(&self) -> Option<&'static str> {
        classify(&self.line)
    }
}
fn classify(bytes: &[u8]) -> Option<&'static str> {
    let line = String::from_utf8_lossy(bytes).to_ascii_lowercase();
    if line.contains("certificate verify failed")
        || line.contains("certificate verification failed")
    {
        Some("tls")
    } else if line.contains("http error 429")
        || line.contains("server returned 429")
        || line.contains("too many requests")
        || line.contains("rate limit")
    {
        Some("rate_limit")
    } else if line.contains("sign in")
        || line.contains("confirm your age")
        || line.contains("private video")
        || line.contains("members-only")
        || line.contains("http error 403")
    {
        Some("restricted")
    } else if line.contains("video unavailable")
        || line.contains("video has been removed")
        || line.contains("not available in your country")
    {
        Some("unavailable")
    } else if line.contains("no space left") || line.contains("not enough space") {
        Some("disk_full")
    } else if line.contains("larger than max-filesize") {
        Some("limit")
    } else if line.contains("requested format is not available")
        || line.contains("no video formats found")
    {
        Some("format_unavailable")
    } else if line.contains("ffmpeg not found")
        || line.contains("ffprobe not found")
        || line.contains("ffprobe and ffmpeg not found")
        || line.contains("no supported javascript runtime")
    {
        Some("tools_missing")
    } else if line.contains("conversion failed")
        || line.contains("error opening output")
        || line.contains("could not write header")
        || line.contains("error initializing output stream")
    {
        Some("processing")
    } else if line.contains("timed out")
        || line.contains("connection reset")
        || line.contains("unable to download")
        || line.contains("temporary failure in name resolution")
        || line.contains("getaddrinfo failed")
        || line.contains("network is unreachable")
    {
        Some("network")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn diagnostics_are_bounded_and_only_emit_known_codes() {
        let mut d = Diagnostics::default();
        assert_eq!(
            d.feed(b"ERROR: https://secret/token?session=private Connection re"),
            None
        );
        assert_eq!(d.feed(b"set\n"), Some("network"));
        assert!(d.line.is_empty());
        d.feed(&vec![b'x'; 1024 * 1024]);
        assert_eq!(d.line.len(), 4096);
        d.feed(b"\nERROR: Requested format is not available\n");
        assert_eq!(d.finish(), None);
        assert_eq!(
            d.feed(b"ERROR: Sign in to confirm your age\n"),
            Some("restricted")
        );
        assert_eq!(d.feed(b"ERROR: HTTP Error 429\n"), Some("rate_limit"));
        assert_eq!(d.feed(b"ERROR: certificate verify failed\n"), Some("tls"));
        assert_eq!(d.feed(b"ERROR: Video unavailable\n"), Some("unavailable"));
        assert_eq!(d.feed(b"ERROR: unknown https://private/secret\n"), None);
        assert_eq!(
            d.feed(b"ERROR: ffprobe and ffmpeg not found\n"),
            Some("tools_missing")
        );
        assert_eq!(
            d.feed(b"ERROR: Postprocessing: Conversion failed!\n"),
            Some("processing")
        );
        assert_eq!(
            d.feed(b"Could not write header: https://private/token\n"),
            Some("processing")
        );
    }
}
