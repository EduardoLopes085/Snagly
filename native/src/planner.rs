use crate::{Request, MAX_OUTPUT};
use serde_json::Value;

pub fn media_url(value: &str) -> bool {
    if value.len() > 32768
        || value
            .bytes()
            .any(|c| c.is_ascii_control() || c.is_ascii_whitespace() || c == b'\\')
    {
        return false;
    }
    let Some(rest) = value.strip_prefix("https://") else {
        return false;
    };
    let host = rest.split('/').next().unwrap_or("");
    !host.contains(['@', ':', '?', '#'])
        && (host == "googlevideo.com" || host.ends_with(".googlevideo.com"))
        && host
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'.' || c == b'-')
}
pub fn validate(info: &Value, request: &Request) -> Result<(), &'static str> {
    if info["id"].as_str() != request.video_id.as_deref() {
        return Err("invalid_response");
    }
    if info["is_live"].as_bool() == Some(true)
        || info["was_live"].as_bool() == Some(true)
        || info["duration"]
            .as_f64()
            .is_none_or(|d| !d.is_finite() || d > 7200.0 || d <= 0.0)
    {
        return Err("unsupported");
    }
    let formats = selected(info);
    if formats.is_empty() || formats.len() > 4 {
        return Err("format_unavailable");
    }
    let mut estimate = 0u64;
    let mut video = false;
    let mut audio = false;
    for f in formats {
        if f["has_drm"].as_bool() == Some(true) || !f["url"].as_str().is_some_and(media_url) {
            return Err("restricted");
        }
        if f["vcodec"].as_str().is_some_and(|v| v != "none") {
            video = true;
            if f["height"]
                .as_u64()
                .is_none_or(|h| h > u64::from(request.height.unwrap_or(720)))
                || f["fps"]
                    .as_f64()
                    .is_some_and(|f| f > f64::from(request.fps.unwrap_or(60)))
            {
                return Err("format_unavailable");
            }
        }
        audio |= f["acodec"].as_str().is_some_and(|v| v != "none");
        estimate = estimate.saturating_add(
            f["filesize"]
                .as_u64()
                .or(f["filesize_approx"].as_u64())
                .unwrap_or(0),
        );
    }
    if estimate > MAX_OUTPUT {
        return Err("limit");
    }
    if !audio || request.audio.is_none() && !video {
        return Err("format_unavailable");
    }
    Ok(())
}
pub fn selected(info: &Value) -> Vec<&Value> {
    info["requested_formats"]
        .as_array()
        .map(|a| a.iter().collect())
        .unwrap_or_else(|| vec![info])
}
pub fn direct(info: &Value, request: &Request) -> Option<String> {
    if request.audio.is_some() {
        return None;
    }
    let selected = selected(info);
    let video = selected
        .iter()
        .find(|f| f["vcodec"].as_str().is_some_and(|s| s != "none"))?;
    // Prefer a complete MP4 only when it preserves the selected resolution,
    // frame rate and dynamic range. Never drop 4K/60 to a lower progressive file.
    let f = if selected.len() == 1 {
        selected[0]
    } else {
        info["formats"].as_array()?.iter().take(500).find(|f| {
            f["height"] == video["height"]
                && f["fps"] == video["fps"]
                && f["dynamic_range"] == video["dynamic_range"]
                && f["ext"] == "mp4"
                && f["protocol"] == "https"
                && f["vcodec"].as_str().is_some_and(|s| s != "none")
                && f["acodec"].as_str().is_some_and(|s| s != "none")
                && f["has_drm"].as_bool() != Some(true)
        })?
    };
    if f["ext"] != "mp4"
        || f["protocol"] != "https"
        || f["vcodec"].as_str().is_none_or(|v| v == "none")
        || f["acodec"].as_str().is_none_or(|v| v == "none")
    {
        return None;
    }
    let headers = f["http_headers"]
        .as_object()
        .or(info["http_headers"].as_object());
    if headers.is_some_and(|h| {
        h.keys().any(|k| {
            ["cookie", "authorization", "origin", "referer"]
                .contains(&k.to_ascii_lowercase().as_str())
        })
    }) {
        return None;
    }
    f["url"]
        .as_str()
        .filter(|u| {
            media_url(u)
                && u.strip_prefix("https://")
                    .and_then(|u| u.split_once('/'))
                    .is_some_and(|(_, path)| {
                        path == "videoplayback" || path.starts_with("videoplayback?")
                    })
        })
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn rejects_foreign_hosts_and_quality_substitution() {
        let r: Request = serde_json::from_value(
            json!({"type":"start","video_id":"aqz-KE-bpKQ","height":720,"fps":60}),
        )
        .unwrap();
        let mut info = json!({"id":"aqz-KE-bpKQ","duration":10,"url":"https://rr1.googlevideo.com/videoplayback","ext":"mp4","protocol":"https","height":720,"fps":60,"vcodec":"avc1","acodec":"aac"});
        assert!(validate(&info, &r).is_ok());
        assert!(direct(&info, &r).is_some());
        info["height"] = json!(2160);
        assert_eq!(validate(&info, &r), Err("format_unavailable"));
        for url in [
            "http://127.0.0.1/a",
            "file:///private",
            "https://googlevideo.com.evil/a",
            "https://user@rr1.googlevideo.com/a",
        ] {
            assert!(!media_url(url));
        }
        info["http_headers"] = json!({"Authorization":"secret"});
        assert!(direct(&info, &r).is_none());
    }
}
