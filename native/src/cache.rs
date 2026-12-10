use std::{
    fs::{self, File, OpenOptions},
    io,
    path::PathBuf,
    time::Duration,
};

pub struct Workspace {
    pub path: PathBuf,
    lock: Option<File>,
}
fn root() -> PathBuf {
    std::env::temp_dir().join("SnaglyLocal").join("jobs")
}
fn lock_options() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.read(true).write(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(0);
    }
    options
}
fn safe(path: &std::path::Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    let Some(token) = name.strip_prefix("snagly-") else {
        return false;
    };
    token.len() == 64
        && token.bytes().all(|b| b.is_ascii_hexdigit())
        && path
            .canonicalize()
            .ok()
            .zip(root().canonicalize().ok())
            .is_some_and(|(path, root)| path.parent() == Some(root.as_path()))
}
pub fn recover() {
    let Ok(entries) = fs::read_dir(root()) else {
        return;
    };
    for entry in entries.take(64).flatten() {
        let path = entry.path();
        if !safe(&path)
            || !entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age > Duration::from_secs(86400))
        {
            continue;
        }
        // Active Windows jobs hold this file with exclusive sharing. Never
        // delete a job whose owner still holds its lease.
        if let Ok(lease) = lock_options().open(path.join(".lock")) {
            drop(lease);
            let _ = fs::remove_dir_all(path);
        }
    }
}
impl Workspace {
    pub fn create(token: &str) -> io::Result<Self> {
        fs::create_dir_all(root())?;
        let path = root().join(format!("snagly-{token}"));
        fs::create_dir(&path)?;
        let lock = lock_options().create_new(true).open(path.join(".lock"))?;
        Ok(Self {
            path,
            lock: Some(lock),
        })
    }
}
impl Drop for Workspace {
    fn drop(&mut self) {
        self.lock.take();
        // Verify the resolved directory immediately before recursive removal.
        if safe(&self.path) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}
