use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use tauri::{WebviewUrl, WebviewWindowBuilder};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let url = match spawn_sidecar_and_wait() {
        Ok(u) => u,
        Err(e) => {
            eprintln!("ccsw sidecar failed: {}", e);
            // Show an inline error page if node sidecar failed to start.
            format!(
                "data:text/html;charset=utf-8,<html><body style='background:#0e1014;color:#e6e8ec;font-family:sans-serif;padding:40px'><h1>ccsw sidecar failed to start</h1><pre>{}</pre><p>Likely cause: node.exe not in PATH, or ccsw.mjs not found.</p></body></html>",
                e
            )
        }
    };

    tauri::Builder::default()
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            let _ = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::External(url.parse().expect("invalid url")),
            )
            .title("ccsw — Claude Code session switcher")
            .inner_size(1100.0, 720.0)
            .min_inner_size(640.0, 480.0)
            .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

fn spawn_sidecar_and_wait() -> Result<String, String> {
    let bin_path = find_bin_path();
    if !bin_path.exists() {
        return Err(format!("ccsw.mjs not found at {:?}", bin_path));
    }

    let mut cmd = Command::new("node");
    cmd.arg(&bin_path)
        .arg("--no-window")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let mut child = cmd.spawn().map_err(|e| format!("spawn node failed: {}", e))?;
    let stdout = child.stdout.take().ok_or_else(|| "no stdout".to_string())?;
    // Leak the child handle so it stays alive; Tauri exit will reap it.
    Box::leak(Box::new(child));

    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        let mut sent = false;
        for line in reader.lines().flatten() {
            eprintln!("sidecar: {}", line);
            if !sent {
                if let Some(p) = parse_port(&line) {
                    let _ = tx.send(p);
                    sent = true;
                }
            }
        }
    });

    let port = rx
        .recv_timeout(Duration::from_secs(15))
        .map_err(|_| "node sidecar did not print port in 15s".to_string())?;
    Ok(format!("http://127.0.0.1:{}/", port))
}

fn parse_port(line: &str) -> Option<u16> {
    let needle = "listening on http://127.0.0.1:";
    let idx = line.find(needle)?;
    let rest = &line[idx + needle.len()..];
    let end = rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len());
    rest[..end].parse().ok()
}

fn find_bin_path() -> std::path::PathBuf {
    // Bundled exe: resources are at <exe_dir>/resources/<...>.
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = dir.join("resources").join("bin").join("ccsw.mjs");
            if candidate.exists() {
                return candidate;
            }
        }
    }
    // Dev fallback: parent of src-tauri/.
    if let Ok(manifest) = std::env::var("CARGO_MANIFEST_DIR") {
        let p = std::path::Path::new(&manifest)
            .parent()
            .unwrap_or_else(|| std::path::Path::new("."))
            .join("bin")
            .join("ccsw.mjs");
        if p.exists() {
            return p;
        }
    }
    std::path::PathBuf::from(r"D:\lll\ccsw\bin\ccsw.mjs")
}
