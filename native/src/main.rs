mod cache;
mod diagnostics;
mod file_download;
mod file_http;
mod planner;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    env,
    io::{self, BufWriter, Read, Write},
    net::{Shutdown, TcpListener, TcpStream},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

const MAX_MESSAGE: usize = 64 * 1024;
const MAX_OUTPUT: u64 = 16 * 1024 * 1024 * 1024;
type Shared = Arc<Mutex<io::Stdout>>;

#[derive(Clone, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
struct Request {
    #[serde(rename = "type")]
    kind: String,
    id: Option<String>,
    video_id: Option<String>,
    height: Option<u32>,
    fps: Option<u32>,
    audio: Option<Audio>,
    origin: Option<String>,
    transport: Option<String>,
}
#[derive(Clone, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
struct Audio {
    bitrate: u32,
    sample_rate: u32,
}
struct Tools {
    ytdlp: PathBuf,
    ffmpeg: PathBuf,
    runtime: Option<(String, PathBuf)>,
}
struct Job {
    id: String,
    cancel: AtomicBool,
    finished: AtomicBool,
    children: Mutex<Vec<Child>>,
    activity: Arc<Mutex<Instant>>,
    failure: Arc<Mutex<Option<&'static str>>>,
    progress: Arc<Mutex<file_download::Progress>>,
    processing: Arc<AtomicBool>,
    prepared: AtomicBool,
    cache: Mutex<Option<cache::Workspace>>,
}

fn send(output: &Shared, message: Value) {
    if let Ok(bytes) = serde_json::to_vec(&message) {
        if bytes.len() > MAX_MESSAGE {
            return;
        }
        if let Ok(mut out) = output.lock() {
            let _ = out
                .write_all(&(bytes.len() as u32).to_ne_bytes())
                .and_then(|_| out.write_all(&bytes))
                .and_then(|_| out.flush());
        }
    }
}
fn read_message(input: &mut impl Read) -> io::Result<Option<Request>> {
    let mut first = [0];
    if input.read(&mut first)? == 0 {
        return Ok(None);
    }
    let mut size = [0; 4];
    size[0] = first[0];
    input.read_exact(&mut size[1..])?;
    let length = u32::from_ne_bytes(size) as usize;
    if length == 0 || length > MAX_MESSAGE {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "Invalid frame"));
    }
    let mut bytes = vec![0; length];
    input.read_exact(&mut bytes)?;
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "Invalid message"))
}
fn valid_id(value: &str, length: usize) -> bool {
    value.len() == length
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
fn valid_origin(value: &str) -> bool {
    if let Some(id) = value
        .strip_prefix("chrome-extension://")
        .and_then(|s| s.strip_suffix('/'))
    {
        return id.len() == 32 && id.bytes().all(|b| (b'a'..=b'p').contains(&b));
    }
    value
        .strip_prefix("moz-extension://")
        .and_then(|s| s.strip_suffix('/'))
        .is_some_and(|id| id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'))
}
fn validate(request: &Request) -> bool {
    request.kind == "start"
        && request.id.as_deref().is_some_and(|id| {
            id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
        })
        && request
            .video_id
            .as_deref()
            .is_some_and(|id| valid_id(id, 11))
        && request
            .height
            .is_some_and(|h| [144, 240, 360, 480, 720, 1080, 1440, 2160].contains(&h))
        && request.fps.is_some_and(|fps| (1..=60).contains(&fps))
        && request.audio.as_ref().is_none_or(|a| {
            [128, 192, 320].contains(&a.bitrate) && [44100, 48000].contains(&a.sample_rate)
        })
        && request.origin.as_ref().is_none_or(|o| valid_origin(o))
        && request
            .transport
            .as_deref()
            .is_none_or(|t| matches!(t, "stream" | "file"))
}
fn tool(name: &str) -> Option<PathBuf> {
    let filename = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_owned()
    };
    let own = env::current_exe().ok()?.parent()?.join(&filename);
    if own.is_file() {
        return Some(own);
    }
    env::split_paths(&env::var_os("PATH")?)
        .map(|dir| dir.join(&filename))
        .find(|p| p.is_file())
}
fn tools() -> Option<Tools> {
    Some(Tools {
        ytdlp: tool("yt-dlp")?,
        ffmpeg: tool("ffmpeg")?,
        runtime: tool("deno")
            .map(|p| ("deno".into(), p))
            .or_else(|| tool("node").map(|p| ("node".into(), p))),
    })
}
fn command(path: &PathBuf) -> Command {
    let mut command = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    command
}
fn cancel(job: &Job) {
    job.cancel.store(true, Ordering::SeqCst);
    if let Ok(mut children) = job.children.lock() {
        for child in children.iter_mut() {
            if matches!(child.try_wait(), Ok(Some(_))) {
                continue;
            }
            #[cfg(windows)]
            {
                let killer = PathBuf::from(
                    env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()),
                )
                .join("System32/taskkill.exe");
                let _ = command(&killer)
                    .args(["/PID", &child.id().to_string(), "/T", "/F"])
                    .output();
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
fn spawn(
    cmd: Command,
    job: &Job,
) -> Result<(u32, std::process::ChildStdout, thread::JoinHandle<()>), String> {
    spawn_progress(cmd, job, None)
}
fn spawn_progress(
    mut cmd: Command,
    job: &Job,
    progress_output: Option<Shared>,
) -> Result<(u32, std::process::ChildStdout, thread::JoinHandle<()>), String> {
    if job.cancel.load(Ordering::SeqCst) {
        return Err("Download cancelado.".into());
    }
    let mut child = cmd.spawn().map_err(|_| "tools_missing".to_owned())?;
    let output = child.stdout.take().ok_or("Falha no fluxo local.")?;
    let mut stderr = child.stderr.take().ok_or("Falha no fluxo local.")?;
    let failure = job.failure.clone();
    let activity = job.activity.clone();
    let progress = job.progress.clone();
    let processing = job.processing.clone();
    let id = job.id.clone();
    let diagnostics = thread::spawn(move || {
        let mut parser = diagnostics::Diagnostics::default();
        let mut chunk = [0u8; 4096];
        let mut line = Vec::new();
        while let Ok(count) = stderr.read(&mut chunk) {
            if count == 0 {
                break;
            }
            if let Some(code) = parser.feed(&chunk[..count]) {
                if let Ok(mut value) = failure.lock() {
                    *value = Some(code);
                }
            }
            if let Some(output) = &progress_output {
                for &byte in &chunk[..count] {
                    if byte == b'\n' || byte == b'\r' {
                        file_download::observe_parts(
                            &line,
                            &id,
                            &activity,
                            &progress,
                            &processing,
                            output,
                        );
                        line.clear();
                    } else if line.len() < 16384 {
                        line.push(byte);
                    }
                }
            }
        }
        if let Some(code) = parser.finish() {
            if let Ok(mut value) = failure.lock() {
                *value = Some(code);
            }
        }
    });
    let pid = child.id();
    job.children
        .lock()
        .map_err(|_| "Falha no processo local.")?
        .push(child);
    if job.cancel.load(Ordering::SeqCst) {
        cancel(job);
        return Err("Download cancelado.".into());
    }
    Ok((pid, output, diagnostics))
}
fn wait(pid: u32, job: &Job) -> Result<(), String> {
    loop {
        if job.cancel.load(Ordering::SeqCst) {
            return Err("Download cancelado ou sem resposta.".into());
        }
        let state = {
            let mut children = job
                .children
                .lock()
                .map_err(|_| "Falha no processo local.")?;
            children
                .iter_mut()
                .find(|child| child.id() == pid)
                .ok_or("Processo local ausente.")?
                .try_wait()
                .map_err(|_| "Falha ao finalizar processo local.")?
        };
        if let Some(status) = state {
            return if status.success() {
                Ok(())
            } else {
                Err("A ferramenta local não conseguiu concluir este vídeo. Verifique se yt-dlp está atualizado e se o vídeo está acessível.".into())
            };
        }
        thread::sleep(Duration::from_millis(30));
    }
}
fn format_selector(request: &Request) -> String {
    if request.audio.is_some() {
        return "bestaudio/best".into();
    }
    let h = request.height.unwrap_or(720);
    let fps = request.fps.unwrap_or(60);
    format!("bestvideo[height<={h}][fps<={fps}]+bestaudio[ext=m4a]/bestvideo[height<={h}][fps<={fps}]+bestaudio/best[height<={h}][fps<={fps}]")
}
// yt-dlp owns extraction, format selection, downloading and its FFmpeg child.
// Only validated scalar settings enter this command; no URLs/options from pages.
fn download_command(request: &Request, tools: &Tools) -> Command {
    let mut cmd = command(&tools.ytdlp);
    cmd.args([
        "--ignore-config",
        "--no-plugin-dirs",
        "--no-cache-dir",
        "--no-playlist",
        "--quiet",
        "--no-progress",
        "--no-warnings",
        "--socket-timeout",
        "15",
        "--retries",
        "2",
        "--fragment-retries",
        "2",
        "--extractor-retries",
        "2",
        "--retry-sleep",
        "extractor:exp=1:4",
        "--match-filter",
        "!is_live & !was_live & duration <= 7200",
        "--downloader",
        "ffmpeg",
        "--ffmpeg-location",
    ])
    .arg(&tools.ffmpeg);
    cmd.args(["--format", &format_selector(request)]);
    if let Some((name, path)) = &tools.runtime {
        cmd.args(["--js-runtimes", &format!("{}:{}", name, path.display())]);
    }
    // Applied to every FFmpeg input. HTTPS derives the TLS hostname from its URL.
    // No file/http/crypto/data inputs, browser cookies, or shell execution.
    cmd.args([
        "--downloader-args",
        "ffmpeg_i:-tls_verify 1 -protocol_whitelist https,tls,tcp -rw_timeout 30000000 -reconnect 1 -reconnect_on_network_error 1 -reconnect_delay_max 5",
    ]);
    let output_args = if let Some(audio) = &request.audio {
        format!(
            "ffmpeg_o:-vn -c:a libmp3lame -b:a {}k -ar {} -f mp3",
            audio.bitrate, audio.sample_rate
        )
    } else {
        // Override yt-dlp's stdout MPEG-TS default; keep FFmpeg's stream copy.
        "ffmpeg_o:-movflags +frag_keyframe+empty_moov+default_base_moof -f mp4".into()
    };
    cmd.args(["--downloader-args", &output_args, "--output", "-", "--"]);
    cmd.arg(format!(
        "https://www.youtube.com/watch?v={}",
        request.video_id.as_deref().unwrap()
    ));
    cmd
}
fn stream_media(
    socket: &mut TcpStream,
    request: &Request,
    job: &Job,
    tools: &Tools,
    output: &Shared,
) -> Result<(), String> {
    let (pid, mut stdout, diagnostics) = spawn(download_command(request, tools), job)?;
    // Coalesce the chunk header, payload and CRLF into one socket write. Buffer
    // size stays fixed; backpressure propagates to yt-dlp/FFmpeg via stdout.
    let mut socket = BufWriter::with_capacity(64 * 1024 + 32, socket);
    let mut buffer = [0u8; 64 * 1024];
    let mut total = 0u64;
    let mut progress = Instant::now();
    loop {
        let count = stdout
            .read(&mut buffer)
            .map_err(|_| "O fluxo de mídia local foi interrompido.")?;
        if count == 0 {
            break;
        }
        total += count as u64;
        if total > MAX_OUTPUT {
            return Err("O vídeo excedeu o limite de 16 GB.".into());
        }
        if job.cancel.load(Ordering::SeqCst) {
            return Err("Download cancelado.".into());
        }
        // A terminating zero chunk is sent only after a successful yt-dlp exit.
        // A truncated response therefore fails in the native download manager.
        write!(socket, "{count:x}\r\n")
            .and_then(|_| socket.write_all(&buffer[..count]))
            .and_then(|_| socket.write_all(b"\r\n"))
            .and_then(|_| socket.flush())
            .map_err(|_| "O navegador encerrou o download.".to_owned())?;
        if total == count as u64 || progress.elapsed() >= Duration::from_secs(1) {
            send(
                output,
                json!({"type":"progress","id":job.id,"stage":"receiving","bytes":total}),
            );
            progress = Instant::now();
        }
        *job.activity
            .lock()
            .map_err(|_| "Falha no trabalho local.")? = Instant::now();
    }
    let _ = diagnostics.join();
    wait(pid, job)?;
    if total == 0 {
        return Err("A ferramenta local não produziu mídia.".into());
    }
    socket
        .write_all(b"0\r\n\r\n")
        .and_then(|_| socket.flush())
        .map_err(|_| "O navegador encerrou o download.".to_owned())?;
    let _ = socket.get_ref().shutdown(Shutdown::Write);
    Ok(())
}
fn read_http(socket: &mut TcpStream) -> io::Result<String> {
    // Windows may inherit the listener's nonblocking mode on accepted sockets.
    // Writes must wait for browser backpressure, rather than fail WouldBlock.
    socket.set_nonblocking(false)?;
    socket.set_nodelay(true)?;
    socket.set_read_timeout(Some(Duration::from_secs(3)))?;
    socket.set_write_timeout(Some(Duration::from_secs(30)))?;
    let mut data = Vec::new();
    let mut chunk = [0; 1024];
    while data.len() < 16384 {
        let remaining = (16384 - data.len()).min(chunk.len());
        let count = socket.read(&mut chunk[..remaining])?;
        if count == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        data.extend_from_slice(&chunk[..count]);
        if let Some(end) = data.windows(4).position(|s| s == b"\r\n\r\n") {
            data.truncate(end + 4);
            return String::from_utf8(data).map_err(|_| io::ErrorKind::InvalidData.into());
        }
    }
    Err(io::ErrorKind::InvalidData.into())
}
fn preparation_error(error: &str, diagnostic: Option<&'static str>) -> &'static str {
    // Validation and resource limits override warnings from earlier retries.
    match error {
        "limit" => "limit",
        "unsupported" => "unsupported",
        "restricted" => "restricted",
        "format_unavailable" => "format_unavailable",
        "file_access" => "file_access",
        "invalid_response" => "invalid_response",
        "tools_missing" => "tools_missing",
        _ => diagnostic.unwrap_or("processing"),
    }
}
#[test]
fn validation_errors_are_not_hidden_by_retried_network_failures() {
    for code in [
        "limit",
        "restricted",
        "invalid_response",
        "file_access",
        "tools_missing",
    ] {
        assert_eq!(preparation_error(code, Some("network")), code);
    }
    assert_eq!(
        preparation_error("child failed", Some("disk_full")),
        "disk_full"
    );
    assert_eq!(preparation_error("child failed", None), "processing");
}
fn serve(
    listener: TcpListener,
    token: String,
    request: Request,
    job: Arc<Job>,
    output: Shared,
    tools: Tools,
) {
    let filename = format!(
        "YouTube-{}.{}",
        request.video_id.as_deref().unwrap(),
        if request.audio.is_some() {
            "mp3"
        } else {
            "mp4"
        }
    );
    let endpoint = format!("/{token}/{filename}");
    let host = listener.local_addr().unwrap().to_string();
    let prepared = if request.transport.as_deref() != Some("stream") {
        match file_download::prepare(&request, &job, &tools, &output, &token) {
            Ok(file_download::Prepared::Direct(url)) => {
                job.prepared.store(true, Ordering::SeqCst);
                send(
                    &output,
                    json!({"type":"ready","id":job.id,"url":url,"filename":filename,"transport":"direct"}),
                );
                while !job.cancel.load(Ordering::SeqCst) {
                    thread::sleep(Duration::from_millis(100));
                }
                job.finished.store(true, Ordering::SeqCst);
                return;
            }
            Ok(file_download::Prepared::File(path)) => {
                send(
                    &output,
                    json!({"type":"ready","id":job.id,"url":format!("http://{host}{endpoint}"),"filename":filename,"transport":"file","size":std::fs::metadata(&path).ok().map(|m|m.len())}),
                );
                Some(path)
            }
            Err(error) => {
                let code = preparation_error(&error, job.failure.lock().ok().and_then(|v| *v));
                send(&output, json!({"type":"error","id":job.id,"code":code}));
                cancel(&job);
                job.cache.lock().ok().and_then(|mut cache| cache.take());
                job.finished.store(true, Ordering::SeqCst);
                return;
            }
        }
    } else {
        None
    };
    let started = Instant::now();
    while !job.cancel.load(Ordering::SeqCst)
        && if prepared.is_some() {
            job.activity
                .lock()
                .map(|last| last.elapsed() < Duration::from_secs(900))
                .unwrap_or(false)
        } else {
            started.elapsed() < Duration::from_secs(120)
        }
    {
        match listener.accept() {
            Ok((mut socket, address)) => {
                if !address.ip().is_loopback() {
                    continue;
                }
                let Ok(headers) = read_http(&mut socket) else {
                    continue;
                };
                let mut lines = headers.split("\r\n");
                let first = lines.next().unwrap_or("");
                let values: Vec<_> = lines
                    .filter_map(|line| line.split_once(':'))
                    .map(|(k, v)| (k.to_ascii_lowercase(), v.trim().to_string()))
                    .collect();
                let valid = (first == format!("GET {endpoint} HTTP/1.1")
                    || prepared.is_some() && first == format!("HEAD {endpoint} HTTP/1.1"))
                    && values.iter().any(|(k, v)| k == "host" && v == &host)
                    && ["host", "range", "origin", "if-range"]
                        .iter()
                        .all(|key| values.iter().filter(|(k, _)| k == key).count() <= 1)
                    && !values.iter().any(|(k, v)| {
                        k == "range" && prepared.is_none()
                            || k == "origin"
                                && request
                                    .origin
                                    .as_deref()
                                    .is_none_or(|o| o.trim_end_matches('/') != v)
                    });
                if !valid {
                    let _ = socket.write_all(
                        b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                    continue;
                }
                if let Some(path) = &prepared {
                    if let Ok(mut activity) = job.activity.lock() {
                        *activity = Instant::now();
                    }
                    // A broken connection can be followed by a Range request;
                    // retain the stable file until browser completion/disconnect.
                    let _ = file_http::respond(&mut socket, path, &filename, &headers, &job);
                    continue;
                }
                let mime = if request.audio.is_some() {
                    "audio/mpeg"
                } else {
                    "video/mp4"
                };
                let headers = format!("HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Disposition: attachment; filename=\"{filename}\"\r\nTransfer-Encoding: chunked\r\nAccept-Ranges: none\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n");
                let result = socket
                    .write_all(headers.as_bytes())
                    .map_err(|_| "O navegador encerrou o download.".to_owned())
                    .and_then(|_| stream_media(&mut socket, &request, &job, &tools, &output));
                match result {
                    Ok(()) => send(&output, json!({"type":"complete","id":job.id})),
                    Err(message) => {
                        let code = if message.contains("16 GB") {
                            "limit"
                        } else {
                            job.failure.lock().ok().and_then(|v| *v).unwrap_or(
                                if message.contains("não produziu mídia") {
                                    "unsupported"
                                } else {
                                    "processing"
                                },
                            )
                        };
                        send(&output, json!({"type":"error","id":job.id,"code":code}));
                        cancel(&job);
                    }
                }
                job.finished.store(true, Ordering::SeqCst);
                return;
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(50))
            }
            Err(_) => break,
        }
    }
    let was_cancelled = job.cancel.load(Ordering::SeqCst);
    cancel(&job);
    job.cache.lock().ok().and_then(|mut cache| cache.take());
    job.finished.store(true, Ordering::SeqCst);
    if !was_cancelled {
        send(
            &output,
            json!({"type":"error","id":job.id,"code":"timeout"}),
        );
    }
}
fn start(request: Request, output: Shared) -> Result<Arc<Job>, String> {
    if !validate(&request) {
        return Err("Pedido de download inválido.".into());
    }
    let tools = tools().ok_or("Instale yt-dlp e FFmpeg junto ao Snagly Local.")?;
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|_| "Não foi possível abrir a conexão local.")?;
    listener
        .set_nonblocking(true)
        .map_err(|_| "Falha na conexão local.")?;
    let mut random = [0; 32];
    getrandom::fill(&mut random).map_err(|_| "Não foi possível criar a chave local.")?;
    let token: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let id = request.id.clone().unwrap();
    let job = Arc::new(Job {
        id: id.clone(),
        cancel: AtomicBool::new(false),
        finished: AtomicBool::new(false),
        children: Mutex::new(vec![]),
        activity: Arc::new(Mutex::new(Instant::now())),
        failure: Arc::new(Mutex::new(None)),
        progress: Arc::new(Mutex::new(file_download::Progress::default())),
        processing: Arc::new(AtomicBool::new(false)),
        prepared: AtomicBool::new(false),
        cache: Mutex::new(None),
    });
    let filename = format!(
        "YouTube-{}.{}",
        request.video_id.as_deref().unwrap(),
        if request.audio.is_some() {
            "mp3"
        } else {
            "mp4"
        }
    );
    let url = format!(
        "http://127.0.0.1:{}/{token}/{filename}",
        listener.local_addr().unwrap().port()
    );
    if request.transport.as_deref() == Some("stream") {
        send(
            &output,
            json!({"type":"ready","id":id,"url":url,"filename":filename}),
        );
    }
    let active = job.clone();
    let monitor = job.clone();
    thread::spawn(move || serve(listener, token, request, active, output, tools));
    thread::spawn(move || {
        let began = Instant::now();
        let mut previous_disk_usage = 0;
        while !monitor.finished.load(Ordering::SeqCst) && !monitor.cancel.load(Ordering::SeqCst) {
            thread::sleep(Duration::from_secs(1));
            let disk_usage = monitor
                .cache
                .lock()
                .ok()
                .and_then(|c| c.as_ref().map(|c| c.path.clone()))
                .and_then(|p| std::fs::read_dir(p).ok())
                .map(|files| {
                    files
                        .take(64)
                        .flatten()
                        .filter_map(|f| f.metadata().ok())
                        .map(|m| m.len())
                        .fold(0u64, u64::saturating_add)
                })
                .unwrap_or(0);
            if disk_usage != previous_disk_usage {
                previous_disk_usage = disk_usage;
                if let Ok(mut activity) = monitor.activity.lock() {
                    *activity = Instant::now();
                }
            }
            if disk_usage > MAX_OUTPUT * 2 + 16 * 1024 * 1024 {
                if let Ok(mut reason) = monitor.failure.lock() {
                    *reason = Some("limit");
                }
                cancel(&monitor);
                break;
            }
            if began.elapsed() > Duration::from_secs(7200)
                || monitor
                    .activity
                    .lock()
                    .map(|t| {
                        t.elapsed()
                            > Duration::from_secs(if monitor.prepared.load(Ordering::SeqCst) {
                                900
                            } else if monitor.processing.load(Ordering::SeqCst) {
                                600
                            } else {
                                90
                            })
                    })
                    .unwrap_or(true)
            {
                if let Ok(mut reason) = monitor.failure.lock() {
                    *reason = Some("timeout");
                }
                cancel(&monitor);
                break;
            }
        }
    });
    Ok(job)
}
fn main() {
    cache::recover();
    let output = Arc::new(Mutex::new(io::stdout()));
    let mut input = io::stdin();
    let mut active: Option<Arc<Job>> = None;
    send(
        &output,
        json!({"type":"hello","version":"0.1.0","available":tools().is_some(),"transports":["file","stream","direct"]}),
    );
    while let Ok(Some(request)) = read_message(&mut input) {
        if request.kind == "cancel" {
            if let Some(job) = &active {
                if request.id.as_deref() == Some(&job.id) {
                    cancel(job);
                }
            }
            continue;
        }
        if active.as_ref().is_some_and(|job| {
            !job.finished.load(Ordering::SeqCst) && !job.cancel.load(Ordering::SeqCst)
        }) {
            send(
                &output,
                json!({"type":"error","id":request.id,"code":"busy"}),
            );
            continue;
        }
        let id = request.id.clone();
        match start(request, output.clone()) {
            Ok(job) => active = Some(job),
            Err(message) => send(&output, json!({"type":"error","id":id,"message":message})),
        }
    }
    if let Some(job) = active {
        cancel(&job);
        // Allow the bounded HTTP read/write timeouts to unwind before exiting;
        // worker cleanup must finish before its last Arc is discarded.
        for _ in 0..700 {
            if job.finished.load(Ordering::SeqCst) {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        job.cache.lock().ok().and_then(|mut cache| cache.take());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request() -> Request {
        serde_json::from_value(json!({"type":"start","id":"12345678-1234-1234-1234-123456789abc","video_id":"aqz-KE-bpKQ","height":2160,"fps":60})).unwrap()
    }
    fn args(request: &Request) -> Vec<String> {
        download_command(
            request,
            &Tools {
                ytdlp: PathBuf::from("yt-dlp"),
                ffmpeg: PathBuf::from("path with spaces/ffmpeg"),
                runtime: Some(("node".into(), PathBuf::from("path with spaces/node"))),
            },
        )
        .get_args()
        .map(|s| s.to_string_lossy().into_owned())
        .collect()
    }
    #[test]
    fn extension_origins_and_tls_are_explicitly_restricted() {
        let mut r = request();
        r.origin = Some("https://example.com/".into());
        assert!(!validate(&r));
        r.origin = Some(format!("chrome-extension://{}/", "a".repeat(32)));
        assert!(validate(&r));
        let a = args(&r);
        assert!(a
            .iter()
            .any(|s| s.contains("-tls_verify 1 -protocol_whitelist https,tls,tcp")));
        assert!(!a.iter().any(|s| s == "--no-check-certificates"));
    }
    #[test]
    fn accepted_connection_waits_for_fragmented_http_headers() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();
        let client = thread::spawn(move || {
            let mut stream = TcpStream::connect(address).unwrap();
            stream.write_all(b"GET /test HTTP/1.1\r\n").unwrap();
            thread::sleep(Duration::from_millis(40));
            stream.write_all(b"Host: 127.0.0.1\r\n\r\n").unwrap();
        });
        let mut stream = loop {
            match listener.accept() {
                Ok((stream, _)) => break stream,
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(1))
                }
                Err(error) => panic!("{error}"),
            }
        };
        assert_eq!(
            read_http(&mut stream).unwrap(),
            "GET /test HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"
        );
        client.join().unwrap();
    }
    #[test]
    fn messages_are_bounded_and_framed() {
        let bytes = serde_json::to_vec(&json!({"type":"cancel","id":"a"})).unwrap();
        let mut frame = (bytes.len() as u32).to_ne_bytes().to_vec();
        frame.extend(bytes);
        assert_eq!(
            read_message(&mut &frame[..]).unwrap().unwrap().kind,
            "cancel"
        );
        assert!(read_message(&mut &(MAX_MESSAGE as u32 + 1).to_ne_bytes()[..]).is_err());
    }
    #[test]
    fn only_video_ids_and_known_parameters_are_accepted() {
        let mut r = request();
        assert!(validate(&r));
        r.video_id = Some("https://evil.test".into());
        assert!(!validate(&r));
        r = request();
        r.height = Some(4320);
        assert!(!validate(&r));
        r = request();
        r.audio = Some(Audio {
            bitrate: 1,
            sample_rate: 1,
        });
        assert!(!validate(&r));
    }
    #[test]
    fn only_canonical_youtube_url_and_fixed_options_reach_ytdlp() {
        let a = args(&request());
        assert_eq!(
            a.last().unwrap(),
            "https://www.youtube.com/watch?v=aqz-KE-bpKQ"
        );
        assert!(a.windows(2).any(|p| p == ["--output", "-"]));
        assert!(a.windows(2).any(|p| p == ["--downloader", "ffmpeg"]));
        assert!(a
            .windows(2)
            .any(|p| p == ["--ffmpeg-location", "path with spaces/ffmpeg"]));
        assert!(a
            .windows(2)
            .any(|p| p == ["--js-runtimes", "node:path with spaces/node"]));
        assert!(a
            .windows(2)
            .any(|p| p == ["--match-filter", "!is_live & !was_live & duration <= 7200"]));
        for option in [
            "--ignore-config",
            "--no-plugin-dirs",
            "--no-cache-dir",
            "--no-playlist",
        ] {
            assert!(a.iter().any(|s| s == option));
        }
        for forbidden in [
            "--dump-single-json",
            "--skip-download",
            "--cookies-from-browser",
            "--exec",
            "--enable-file-urls",
        ] {
            assert!(!a.iter().any(|s| s == forbidden));
        }
    }
    #[test]
    fn video_is_streamed_as_fragmented_mp4_and_audio_is_converted() {
        let mut r = request();
        let a = args(&r);
        assert!(a.iter().any(|s| s.contains("[height<=2160][fps<=60]")));
        assert!(a
            .iter()
            .any(|s| s == "ffmpeg_o:-movflags +frag_keyframe+empty_moov+default_base_moof -f mp4"));
        assert!(!a.iter().any(|s| s.contains("libx264")));
        r.audio = Some(Audio {
            bitrate: 192,
            sample_rate: 48000,
        });
        let a = args(&r);
        assert!(a.windows(2).any(|p| p == ["--format", "bestaudio/best"]));
        assert!(a
            .iter()
            .any(|s| s == "ffmpeg_o:-vn -c:a libmp3lame -b:a 192k -ar 48000 -f mp3"));
    }
}
