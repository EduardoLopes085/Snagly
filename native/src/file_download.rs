use crate::{
    command, format_selector, planner, send, spawn, spawn_progress, wait, Job, Request, Shared,
    Tools, MAX_OUTPUT,
};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::Stdio,
    sync::atomic::Ordering,
    thread,
    time::Instant,
};

pub enum Prepared {
    Direct(String),
    File(PathBuf),
}
pub struct Progress {
    parts: BTreeMap<String, (u64, Option<u64>, bool)>,
    last: Instant,
    stage: String,
}
impl Default for Progress {
    fn default() -> Self {
        Self {
            parts: BTreeMap::new(),
            last: Instant::now(),
            stage: String::new(),
        }
    }
}
fn part_total(
    bytes: u64,
    total: Option<u64>,
    estimate: Option<u64>,
    previous: (u64, Option<u64>, bool),
    finished: bool,
) -> (u64, Option<u64>, bool) {
    if finished {
        return (bytes, Some(bytes), false);
    }
    if let Some(total) = total.filter(|n| *n >= bytes) {
        return (bytes, Some(total), false);
    }
    if !previous.2 {
        if let Some(total) = previous.1.filter(|n| *n >= bytes) {
            return (bytes, Some(total), false);
        }
    }
    let estimate = estimate.or(previous.1).filter(|n| *n >= bytes);
    (bytes, estimate, estimate.is_some())
}
#[test]
fn transfer_estimates_refresh_and_finish_with_measured_bytes() {
    let old = (0, Some(100), true);
    assert_eq!(
        part_total(50, None, Some(200), old, false),
        (50, Some(200), true)
    );
    assert_eq!(part_total(150, None, None, old, false), (150, None, false));
    assert_eq!(
        part_total(50, Some(180), Some(200), old, false),
        (50, Some(180), false)
    );
    assert_eq!(
        part_total(190, None, Some(200), old, true),
        (190, Some(190), false)
    );
    assert_eq!(
        part_total(100, None, Some(300), (50, Some(250), false), false),
        (100, Some(250), false)
    );
}
pub fn observe(line: &[u8], job: &Job, output: &Shared) {
    observe_parts(
        line,
        &job.id,
        &job.activity,
        &job.progress,
        &job.processing,
        output,
    );
}
pub fn observe_parts(
    line: &[u8],
    id: &str,
    activity: &std::sync::Mutex<Instant>,
    progress: &std::sync::Mutex<Progress>,
    processing_state: &std::sync::atomic::AtomicBool,
    output: &Shared,
) {
    let Ok(text) = std::str::from_utf8(line) else {
        return;
    };
    let processing = text.trim().starts_with("SNAGLY_PROCESS:");
    let value = if processing {
        json!({})
    } else {
        let Some(text) = text.trim().strip_prefix("SNAGLY_PROGRESS:") else {
            return;
        };
        let Ok(v) = serde_json::from_str::<Value>(text) else {
            return;
        };
        v
    };
    let Ok(mut stats) = progress.lock() else {
        return;
    };
    let stage = if processing {
        "processing"
    } else {
        "downloading"
    };
    let mut changed = false;
    let mut finished = false;
    if !processing {
        let Some(id) = value["format"].as_str().filter(|s| {
            s.len() <= 128
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._+-".contains(&c))
        }) else {
            return;
        };
        let p = &value["progress"];
        let Some(bytes) = p["downloaded_bytes"].as_u64().filter(|n| *n <= MAX_OUTPUT) else {
            return;
        };
        let total = p["total_bytes"]
            .as_u64()
            .filter(|n| *n > 0 && *n <= MAX_OUTPUT);
        let estimate = p["total_bytes_estimate"]
            .as_u64()
            .filter(|n| *n > 0 && *n <= MAX_OUTPUT);
        if stats.parts.len() >= 8 && !stats.parts.contains_key(id) {
            return;
        }
        let old = stats.parts.get(id).copied().unwrap_or((0, None, false));
        finished = p["status"].as_str() == Some("finished");
        changed = bytes > old.0;
        stats.parts.insert(
            id.to_owned(),
            part_total(bytes, total, estimate, old, finished),
        );
    }
    if changed || stats.stage != stage {
        if let Ok(mut activity) = activity.lock() {
            *activity = Instant::now();
        }
    }
    if !finished && stats.stage == stage && stats.last.elapsed().as_millis() < 1000 {
        return;
    }
    stats.stage = stage.into();
    stats.last = Instant::now();
    processing_state.store(processing, Ordering::SeqCst);
    let bytes: u64 = stats.parts.values().map(|p| p.0).sum();
    let total = stats
        .parts
        .values()
        .try_fold(0u64, |sum, p| p.1.map(|n| sum.saturating_add(n)));
    let estimated = stats.parts.values().any(|p| p.2);
    let speed = value["progress"]["speed"]
        .as_f64()
        .filter(|s| s.is_finite() && *s >= 0.0 && *s < 1e12);
    let eta = value["progress"]["eta"]
        .as_f64()
        .filter(|s| s.is_finite() && *s >= 0.0 && *s <= 7200.0);
    send(
        output,
        json!({"type":"progress","id":id,"stage":stage,"bytes":bytes,"total":total,"estimated":estimated,"speed":speed,"eta":eta}),
    );
}
fn base(tools: &Tools, request: &Request) -> std::process::Command {
    let mut cmd = command(&tools.ytdlp);
    cmd.args([
        "--ignore-config",
        "--no-plugin-dirs",
        "--no-cache-dir",
        "--no-playlist",
        "--quiet",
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
        "--format",
        &format_selector(request),
        "--ffmpeg-location",
    ])
    .arg(&tools.ffmpeg);
    if let Some((name, path)) = &tools.runtime {
        cmd.args(["--js-runtimes", &format!("{}:{}", name, path.display())]);
    }
    cmd
}
pub fn prepare(
    request: &Request,
    job: &Job,
    tools: &Tools,
    output: &Shared,
    token: &str,
) -> Result<Prepared, String> {
    send(
        output,
        json!({"type":"progress","id":job.id,"stage":"resolving"}),
    );
    let mut extractor = base(tools, request);
    extractor.args([
        "--skip-download",
        "--dump-single-json",
        "--",
        &format!(
            "https://www.youtube.com/watch?v={}",
            request.video_id.as_deref().unwrap()
        ),
    ]);
    let (pid, stdout, diagnostics) = spawn(extractor, job)?;
    let mut metadata = Vec::new();
    stdout
        .take(8 * 1024 * 1024 + 1)
        .read_to_end(&mut metadata)
        .map_err(|_| "processing")?;
    if metadata.len() > 8 * 1024 * 1024 {
        return Err("limit".into());
    }
    let _ = diagnostics.join();
    wait(pid, job)?;
    *job.failure.lock().map_err(|_| "processing")? = None;
    let info: Value = serde_json::from_slice(&metadata).map_err(|_| "unsupported")?;
    planner::validate(&info, request).map_err(str::to_owned)?;
    let selected = planner::selected(&info);
    let total = selected.iter().try_fold(0u64, |sum, f| {
        f["filesize"]
            .as_u64()
            .or(f["filesize_approx"].as_u64())
            .map(|n| sum.saturating_add(n))
    });
    let estimated = selected.iter().any(|f| f["filesize"].as_u64().is_none());
    if let Some(video) = selected
        .iter()
        .find(|v| v["vcodec"].as_str().is_some_and(|s| s != "none"))
    {
        send(
            output,
            json!({"type":"progress","id":job.id,"stage":"selected","height":video["height"].as_u64(),"fps":video["fps"].as_f64(),"bytes":0,"total":total,"estimated":estimated}),
        );
    } else {
        send(
            output,
            json!({"type":"progress","id":job.id,"stage":"downloading","bytes":0,"total":total,"estimated":estimated}),
        );
    }
    if let Some(url) = planner::direct(&info, request) {
        return Ok(Prepared::Direct(url));
    }
    {
        let mut stats = job.progress.lock().map_err(|_| "processing")?;
        for f in &selected {
            if let Some(id) = f["format_id"].as_str().filter(|id| id.len() <= 128) {
                let total = f["filesize"].as_u64();
                let estimate = total.or(f["filesize_approx"].as_u64());
                stats
                    .parts
                    .insert(id.into(), (0, estimate, total.is_none()));
            }
        }
    }
    drop(selected);
    drop(info);
    let workspace = crate::cache::Workspace::create(token).map_err(|_| "file_access")?;
    let directory = workspace.path.clone();
    *job.cache.lock().map_err(|_| "processing")? = Some(workspace);
    let mut cmd = base(tools, request);
    cmd.stdin(Stdio::piped());
    cmd.args(["--load-info-json","-","--concurrent-fragments","3","--abort-on-unavailable-fragments","--no-write-info-json","--no-write-playlist-metafiles","--no-embed-info-json","--max-filesize","16G","--progress","--newline","--progress-delta","1","--progress-template","download:SNAGLY_PROGRESS:{\"format\":%(info.format_id)j,\"progress\":%(progress.{downloaded_bytes,total_bytes,total_bytes_estimate,speed,eta,status})j}","--progress-template","postprocess:SNAGLY_PROCESS:%(progress.status)s","--output"]).arg(directory.join("media.%(ext)s"));
    if let Some(audio) = &request.audio {
        cmd.args([
            "--extract-audio",
            "--audio-format",
            "mp3",
            "--audio-quality",
            &format!("{}K", audio.bitrate),
            "--postprocessor-args",
            &format!("ExtractAudio+ffmpeg_o:-ar {}", audio.sample_rate),
        ]);
    } else {
        cmd.args(["--merge-output-format", "mp4", "--remux-video", "mp4"]);
    }
    let (pid, stdout, diagnostics) = spawn_progress(cmd, job, Some(output.clone()))?;
    let stdin = job
        .children
        .lock()
        .map_err(|_| "processing")?
        .iter_mut()
        .find(|c| c.id() == pid)
        .and_then(|c| c.stdin.take())
        .ok_or("processing")?;
    let writer = thread::spawn(move || {
        let mut stdin = stdin;
        stdin.write_all(&metadata)
    });
    let mut reader = BufReader::new(stdout);
    let mut line = Vec::new();
    loop {
        line.clear();
        let count = reader
            .by_ref()
            .take(16385)
            .read_until(b'\n', &mut line)
            .map_err(|_| "processing")?;
        if count == 0 {
            break;
        }
        if count > 16384 {
            return Err("invalid_response".into());
        }
        observe(&line, job, output);
        if job.cancel.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
    }
    let written = writer.join().map_err(|_| "processing")?;
    let _ = diagnostics.join();
    wait(pid, job)?;
    written.map_err(|_| "invalid_response")?;
    let path = directory.join(if request.audio.is_some() {
        "media.mp3"
    } else {
        "media.mp4"
    });
    let size = fs::metadata(&path).map_err(|_| "format_unavailable")?.len();
    if size == 0 {
        return Err("processing".into());
    }
    if size > MAX_OUTPUT {
        return Err("limit".into());
    }
    job.prepared.store(true, Ordering::SeqCst);
    job.processing.store(false, Ordering::SeqCst);
    if let Ok(mut activity) = job.activity.lock() {
        *activity = Instant::now();
    }
    Ok(Prepared::File(path))
}
