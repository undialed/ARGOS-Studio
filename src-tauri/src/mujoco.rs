// Opens desktop MuJoCo on the files Sim writes, through uv, which fetches Python and MuJoCo by itself.
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{Manager, State};

#[derive(Default)]
pub struct Viewer(Mutex<Option<Child>>);

const NAMES: [&str; 4] = ["argos_mujoco.py", "argos.py", "argos.json", "program.py"];
const LOG: &str = "log.txt";

fn folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    Ok(home.join("ARGOS Studio").join("MuJoCo"))
}

/// An app opened from Finder does not see the shell's PATH, so look where installers put uv.
fn uv(home: &Path) -> Option<PathBuf> {
    [
        home.join(".local/bin/uv"),
        home.join(".cargo/bin/uv"),
        "/opt/homebrew/bin/uv".into(),
        "/usr/local/bin/uv".into(),
    ]
    .into_iter()
    .find(|p| p.is_file())
}

fn close(child: &mut Option<Child>) {
    if let Some(mut c) = child.take() {
        // uv starts Python as its own child, so stop the whole group.
        #[cfg(unix)]
        unsafe {
            libc::kill(-(c.id() as i32), libc::SIGTERM);
        }
        #[cfg(not(unix))]
        let _ = c.kill();
        let _ = c.wait();
    }
}

#[tauri::command(async)]
pub fn mujoco_open(
    app: tauri::AppHandle,
    viewer: State<Viewer>,
    files: Vec<(String, String)>,
) -> Result<(), String> {
    if files.iter().any(|(n, _)| !NAMES.contains(&n.as_str())) {
        return Err("Unknown file".into());
    }
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let uv = uv(&home).ok_or("MuJoCo needs uv. Install it from docs.astral.sh/uv, then try again")?;
    launch(&uv, &folder(&app)?, &mut viewer.0.lock().unwrap(), &files)
}

fn launch(
    uv: &Path,
    dir: &Path,
    child: &mut Option<Child>,
    files: &[(String, String)],
) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    if let Some(c) = child.as_mut() {
        if c.try_wait().ok().flatten().is_some() {
            *child = None;
        }
    }
    // An open window reloads new moves by itself. A new robot, floor or foot path needs a new window.
    let same = files
        .iter()
        .filter(|(n, _)| n != "program.py")
        .all(|(n, text)| fs::read_to_string(dir.join(n)).is_ok_and(|old| old == *text));
    for (name, text) in files {
        fs::write(dir.join(name), text).map_err(|e| e.to_string())?;
    }
    if child.is_some() && same {
        return Ok(());
    }
    close(child);
    let log = File::create(dir.join(LOG)).map_err(|e| e.to_string())?;
    let mut run = Command::new(uv);
    run.args(["run", "--script", NAMES[0], NAMES[3]])
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(log.try_clone().map_err(|e| e.to_string())?)
        .stderr(log);
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut run, 0);
    *child = Some(run.spawn().map_err(|e| e.to_string())?);
    Ok(())
}

#[derive(serde::Serialize)]
pub struct Status {
    running: bool,
    ready: bool,
    log: String,
}

#[tauri::command(async)]
pub fn mujoco_status(app: tauri::AppHandle, viewer: State<Viewer>) -> Result<Status, String> {
    let running = match viewer.0.lock().unwrap().as_mut() {
        Some(c) => c.try_wait().map_err(|e| e.to_string())?.is_none(),
        None => false,
    };
    let log = fs::read_to_string(folder(&app)?.join(LOG)).unwrap_or_default();
    Ok(Status { running, ready: running && log.lines().any(|l| l == "READY"), log })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    /// Opens real MuJoCo windows, so only on request: cargo test -- --ignored
    #[test]
    #[ignore]
    fn opens_reloads_and_reopens() {
        let uv = uv(Path::new(&std::env::var("HOME").unwrap())).unwrap();
        let dir = std::env::temp_dir().join(format!("argos-mujoco-{}", std::process::id()));
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../mujoco");
        let read = |n: &str| fs::read_to_string(src.join(n)).unwrap();
        let files = |setup: String, moves: &str| {
            vec![
                (NAMES[0].to_string(), read(NAMES[0])),
                (NAMES[1].to_string(), read(NAMES[1])),
                (NAMES[2].to_string(), setup),
                (NAMES[3].to_string(), moves.to_string()),
            ]
        };
        let wait = |text: &str| {
            let start = Instant::now();
            while !fs::read_to_string(dir.join(LOG)).unwrap_or_default().contains(text) {
                assert!(start.elapsed() < Duration::from_secs(60), "never said {text}");
                std::thread::sleep(Duration::from_millis(50));
            }
        };
        let mut child = None;
        launch(&uv, &dir, &mut child, &files(read(NAMES[2]), "stand(1)\n")).unwrap();
        wait("done");
        let first = child.as_ref().unwrap().id();
        // New moves: the same window starts over.
        launch(&uv, &dir, &mut child, &files(read(NAMES[2]), "body(0.3, height=-30)\n")).unwrap();
        wait("line 1  body");
        assert_eq!(first, child.as_ref().unwrap().id());
        // Another setup: a new window, and the old one is gone.
        launch(&uv, &dir, &mut child, &files(read(NAMES[2]) + "\n", "stand(0.5)\n")).unwrap();
        assert_ne!(first, child.as_ref().unwrap().id());
        wait("done");
        let last = child.as_ref().unwrap().id() as i32;
        close(&mut child);
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(unsafe { libc::kill(-last, 0) }, -1, "python outlived its window");
        fs::remove_dir_all(&dir).unwrap();
    }
}
