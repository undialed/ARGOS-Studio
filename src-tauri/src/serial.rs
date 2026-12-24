// Native USB lifecycle. No serial I/O while holding the application state lock.
// The ordinary worker owns all line writes, including heartbeat. Emergency has
// a separate file descriptor and permanently fences off this worker's backlog.
use serialport::SerialPort;
use std::{
    io::{self, Read, Write},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::SeqCst},
        mpsc::{Receiver, RecvTimeoutError, SyncSender, sync_channel},
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{State, ipc::Channel};
type Result<T> = std::result::Result<T, String>;
type Port = Box<dyn SerialPort>;
static NEXT: AtomicU32 = AtomicU32::new(0x80000000);
fn numbered(verb: &str) -> String {
    format!("{} {verb}\n", NEXT.fetch_add(1, SeqCst) | 0x80000000)
}

#[derive(Default)]
struct Gate(AtomicBool);
impl Gate {
    fn ordinary(&self, f: impl FnOnce() -> io::Result<()>) -> io::Result<()> {
        if self.0.load(SeqCst) {
            return Err(io::Error::other("Session ended"));
        }
        f()
    }
    fn stop(&self, w: &mut impl Write) -> io::Result<()> {
        self.0.store(true, SeqCst);
        write_once(w, b"!")
    }
}
// A partial frame is a link fault. Never retry its suffix after Stop.
fn write_once(w: &mut impl Write, bytes: &[u8]) -> io::Result<()> {
    if w.write(bytes)? != bytes.len() {
        return Err(io::Error::other("Incomplete serial write"));
    }
    Ok(())
}
struct Lease {
    last: u64,
    renewed: u64,
}
impl Lease {
    fn new() -> Self {
        Self {
            last: 0,
            renewed: 0,
        }
    }
    fn due(&mut self, now: u64) -> Result<bool> {
        if now.saturating_sub(self.renewed) > 1500 {
            return Err("UI or telemetry stalled".into());
        }
        if now.saturating_sub(self.last) < 200 {
            return Ok(false);
        }
        self.last = now;
        Ok(true)
    }
}
#[derive(Clone, serde::Serialize)]
pub struct Packet {
    line: String,
    stamp: u64,
    time: u64,
    error: bool,
    interrupted: bool,
}
struct Session {
    id: u32,
    gate: Gate,
    emergency: Mutex<Port>,
    shutdown: Mutex<Port>,
    closed: AtomicBool,
    handshake: AtomicBool,
    started: Instant,
    seen: AtomicU64,
    heartbeats: Mutex<Vec<(u32, u64)>>,
    tx: SyncSender<String>,
    ui: Channel<Packet>,
}
impl Session {
    fn ms(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }
    fn deliver(&self, line: String, error: bool) -> bool {
        let time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        self.ui
            .send(Packet {
                line,
                stamp: self.ms(),
                time,
                error,
                interrupted: self.gate.0.load(SeqCst) && !self.closed.load(SeqCst),
            })
            .is_ok()
    }
    fn finish(&self, issue: Option<String>) -> Result<()> {
        if self.closed.swap(true, SeqCst) {
            return Ok(());
        }
        self.gate.0.store(true, SeqCst);
        let _ = self.tx.try_send(String::new()); // wake the fenced worker
        // x is allowed even outside a session. Never request IDLE on window
        // closure. If delivery fails, absence of HB invokes the same firmware path.
        let mut result = Ok(());
        if self.handshake.load(SeqCst) {
            result = write_once(
                &mut *self.shutdown.lock().unwrap(),
                numbered("x").as_bytes(),
            )
            .map_err(|e| format!("Graceful stop unconfirmed: {e}"));
        }
        if let Some(msg) = issue {
            self.deliver(msg, true);
        }
        result
    }
    fn writer(&self, mut port: Port, rx: Receiver<String>) -> Result<()> {
        let mut lease = None::<Lease>;
        while !self.gate.0.load(SeqCst) {
            let now = self.ms();
            let mut timeout = 200;
            if let Some(l) = &mut lease {
                l.renewed = self.seen.load(SeqCst);
                if self
                    .heartbeats
                    .lock()
                    .unwrap()
                    .iter()
                    .any(|(_, sent)| now.saturating_sub(*sent) > 950)
                {
                    return Err("Heartbeat reply missing".into());
                }
                if l.due(now)? {
                    let line = numbered("HB");
                    let seq = line.split_whitespace().next().unwrap().parse().unwrap();
                    self.heartbeats.lock().unwrap().push((seq, now));
                    self.gate
                        .ordinary(|| write_once(&mut port, line.as_bytes()))
                        .map_err(|e| e.to_string())?;
                }
                timeout = (l.last + 200).saturating_sub(now);
            }
            match rx.recv_timeout(Duration::from_millis(timeout)) {
                Ok(line) => {
                    if self.gate.0.load(SeqCst) {
                        return Ok(());
                    }
                    if line.ends_with(" HELLO\n") {
                        self.handshake.store(true, SeqCst)
                    }
                    if line.ends_with(" HB\n") {
                        let mut l = Lease::new();
                        l.last = self.ms();
                        self.seen.store(l.last, SeqCst);

                        lease = Some(l);
                    }
                    self.gate
                        .ordinary(|| write_once(&mut port, line.as_bytes()))
                        .map_err(|e| e.to_string())?;
                }
                Err(RecvTimeoutError::Timeout) => continue,
                Err(_) => return Ok(()),
            }
        }
        Ok(())
    }
    fn reader(&self, mut port: Port) -> Result<()> {
        let mut buf = [0; 1024];
        let mut line = String::new();
        while !self.closed.load(SeqCst) {
            let count = match port.read(&mut buf) {
                Ok(0) => return Err("Serial port disconnected".into()),
                Ok(n) => n,
                Err(e)
                    if matches!(
                        e.kind(),
                        io::ErrorKind::TimedOut
                            | io::ErrorKind::WouldBlock
                            | io::ErrorKind::Interrupted
                    ) =>
                {
                    continue;
                }
                Err(e) => return Err(format!("Serial read failed: {e}")),
            };
            for &c in &buf[..count] {
                if c == b'\n' {
                    if line.is_empty() {
                        continue;
                    }
                    if let Some(seq) = line
                        .strip_prefix("OK ")
                        .and_then(|s| s.parse::<u32>().ok())
                        .filter(|n| *n >= 0x80000000)
                    {
                        self.heartbeats.lock().unwrap().retain(|(n, _)| *n != seq)
                    }
                    if !self.deliver(std::mem::take(&mut line), false) {
                        return Err("Webview closed".into());
                    }
                } else if (32..=126).contains(&c) && line.len() < 382 {
                    line.push(c as char)
                } else {
                    return Err("Invalid serial data".into());
                }
            }
        }
        Ok(())
    }
}
#[derive(Default)]
pub struct Serial(Mutex<Option<Arc<Session>>>);
impl Serial {
    fn get(&self, id: u32) -> Result<Arc<Session>> {
        self.0
            .lock()
            .unwrap()
            .as_ref()
            .filter(|s| s.id == id)
            .cloned()
            .ok_or_else(|| "Port closed".into())
    }
    pub fn shutdown(&self) {
        let session = self.0.lock().unwrap().take();
        if let Some(s) = session {
            if let Err(e) = s.finish(None) {
                eprintln!("{e}")
            }
        }
    }
}
#[tauri::command]
pub async fn ports() -> Result<Vec<String>> {
    serialport::available_ports()
        .map(usb_ports)
        .map_err(|e| e.to_string())
}
// The Teensy is always USB. macOS lists each device twice; cu.* is the
// call-out side, which never waits for carrier detect.
fn usb_ports(found: Vec<serialport::SerialPortInfo>) -> Vec<String> {
    found
        .into_iter()
        .filter(|p| matches!(p.port_type, serialport::SerialPortType::UsbPort(_)))
        .map(|p| p.port_name)
        .filter(|n| !n.starts_with("/dev/tty."))
        .collect()
}
fn open(name: &str) -> Result<Port> {
    let builder = serialport::new(name, 115200).timeout(Duration::from_millis(15));
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        let p = builder.open_native().map_err(|e| e.to_string())?;
        // serialport polls with timeout but normally clears O_NONBLOCK. Keep
        // the subsequent write syscall bounded even if output fills after poll.
        let fd = p.as_raw_fd();
        // SAFETY: fd is borrowed from p for both calls and is still open.
        unsafe {
            let flags = libc::fcntl(fd, libc::F_GETFL);
            if flags < 0 || libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) < 0 {
                return Err(io::Error::last_os_error().to_string());
            }
        }
        Ok(Box::new(p))
    }
    #[cfg(not(unix))]
    {
        builder.open().map_err(|e| e.to_string())
    }
}
#[tauri::command]
pub async fn serial_open(
    state: State<'_, Serial>,
    id: u32,
    name: String,
    ui: Channel<Packet>,
) -> Result<()> {
    if !ports().await?.contains(&name) {
        return Err("Port unavailable".into());
    }
    let port = open(&name)?;
    let clone = || port.try_clone().map_err(|e| e.to_string());
    let writer = clone()?;
    let (tx, rx) = sync_channel(4);
    let s = Arc::new(Session {
        id,
        gate: Gate::default(),
        closed: false.into(),
        handshake: false.into(),
        emergency: Mutex::new(clone()?),
        shutdown: Mutex::new(clone()?),
        started: Instant::now(),
        seen: 0.into(),
        heartbeats: Mutex::default(),
        tx,
        ui,
    });
    {
        let mut guard = state.0.lock().unwrap();
        if guard.as_ref().is_some_and(|s| !s.closed.load(SeqCst)) {
            return Err("Port already open".into());
        }
        *guard = Some(s.clone());
    }
    let w = s.clone();
    thread::spawn(move || {
        if let Err(e) = w.writer(writer, rx) {
            if !w.gate.0.load(SeqCst) {
                let _ = w.finish(Some(e));
            }
        }
    });
    thread::spawn(move || {
        if let Err(e) = s.reader(port) {
            let _ = s.finish(Some(e));
        }
    });
    Ok(())
}
#[tauri::command]
pub fn serial_seen(state: State<'_, Serial>, id: u32, stamp: u64) -> Result<()> {
    let s = state.get(id)?;
    s.seen.fetch_max(stamp.min(s.ms()), SeqCst);
    Ok(())
}
#[tauri::command]
pub fn serial_write(state: State<'_, Serial>, id: u32, line: String) -> Result<()> {
    let s = state.get(id)?;
    if s.gate.0.load(SeqCst)
        || line.len() > 255
        || line.is_empty()
        || !line.bytes().all(|c| (32..=126).contains(&c) && c != b'!')
    {
        return Err("Session closed or invalid line".into());
    }
    s.tx.try_send(line + "\n").map_err(|e| e.to_string())
}
#[tauri::command]
pub fn serial_stop(state: State<'_, Serial>, id: u32) -> Result<()> {
    let s = state.get(id)?;
    s.gate
        .stop(&mut *s.emergency.lock().unwrap())
        .map_err(|e| format!("Stop delivery failed. Cut motor power. {e}"))
}
#[tauri::command]
pub fn serial_close(state: State<'_, Serial>, id: u32) -> Result<()> {
    let session = {
        let mut guard = state.0.lock().unwrap();
        if !guard.as_ref().is_some_and(|s| s.id == id) {
            return Ok(());
        }
        guard.take().unwrap()
    };
    session.finish(None)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lists_each_usb_device_once_and_nothing_else() {
        use serialport::{SerialPortInfo, SerialPortType::*, UsbPortInfo};
        let usb = || {
            UsbPort(UsbPortInfo {
                vid: 0x16c0,
                pid: 0x0483,
                serial_number: None,
                manufacturer: None,
                product: None,
            })
        };
        let port = |name: &str, port_type| SerialPortInfo {
            port_name: name.into(),
            port_type,
        };
        assert_eq!(
            usb_ports(vec![
                port("/dev/cu.Bluetooth-Incoming-Port", BluetoothPort),
                port("/dev/tty.usbmodem1", usb()),
                port("/dev/cu.usbmodem1", usb()),
                port("/dev/ttyACM0", usb()),
            ]),
            ["/dev/cu.usbmodem1", "/dev/ttyACM0"]
        );
    }
    #[cfg(unix)]
    #[test]
    fn native_worker_sends_numbered_heartbeats_and_closes_with_x() {
        // This creates two virtual terminals in memory. No device discovery or USB.
        let (mut peer, mut port) = serialport::TTYPort::pair().unwrap();
        peer.set_timeout(Duration::from_millis(700)).unwrap();
        port.set_timeout(Duration::from_millis(15)).unwrap();
        let (tx, rx) = sync_channel(4);
        let s = Arc::new(Session {
            id: 17,
            gate: Gate::default(),
            closed: false.into(),
            handshake: false.into(),
            emergency: Mutex::new(port.try_clone().unwrap()),
            shutdown: Mutex::new(port.try_clone().unwrap()),
            started: Instant::now(),
            seen: 0.into(),
            heartbeats: Mutex::default(),
            tx,
            ui: Channel::new(|_| Ok(())),
        });
        let worker = s.clone();
        let handle = thread::spawn(move || worker.writer(Box::new(port), rx));
        s.tx.send("1 HELLO\n".into()).unwrap();
        s.tx.send("2 HB\n".into()).unwrap();
        use std::io::BufRead;
        let mut lines = io::BufReader::new(peer).lines();
        let mut next = || lines.next().unwrap().unwrap();
        assert_eq!(next(), "1 HELLO");
        assert_eq!(next(), "2 HB");
        let first = next();
        let second = next();
        assert!(first.ends_with(" HB") && second.ends_with(" HB"));
        assert_ne!(first, second);
        s.finish(None).unwrap();
        assert!(next().ends_with(" x"));
        handle.join().unwrap().unwrap();
    }
    #[test]
    fn emergency_bypasses_blocked_write_and_discards_backlog() {
        let gate = Arc::new(Gate::default());
        let worker = gate.clone();
        let (started, wait) = std::sync::mpsc::channel();
        let (resume, blocked) = std::sync::mpsc::channel();
        let writer = std::thread::spawn(move || {
            worker
                .ordinary(|| {
                    started.send(()).unwrap();
                    blocked.recv_timeout(Duration::from_secs(2)).unwrap();
                    Ok(())
                })
                .unwrap();
            assert!(worker.ordinary(|| panic!("queued motion sent")).is_err());
        });
        wait.recv().unwrap();
        let mut sink = Vec::new();
        gate.stop(&mut sink).unwrap();
        assert_eq!(sink, b"!");
        resume.send(()).unwrap();
        writer.join().unwrap();
    }
    #[test]
    fn heartbeat_bridges_short_ui_stalls_and_expires() {
        let mut lease = Lease::new();
        assert!(!lease.due(199).unwrap());
        assert!(lease.due(200).unwrap());
        assert!(lease.due(1200).unwrap());
        assert!(lease.due(1600).is_err());
        // Only an acknowledgement of a recently delivered frame extends it.
        lease.renewed = 180;
        assert!(lease.due(1600).unwrap());
        assert!(lease.due(1800).is_err());
    }
}

// A webview key listener cannot see key events in a native save/open panel.
// Install one application-local monitor, never a system-wide hotkey.
#[cfg(target_os = "macos")]
pub fn monitor(app: tauri::AppHandle) {
    use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags as Mod};
    use std::ptr::NonNull;
    use tauri::Manager;
    let handler = block2::RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        // SAFETY: AppKit passes a borrowed, non-null keyDown event for this callback.
        let key = unsafe { event.as_ref() };
        if key.keyCode() == 47 && key.modifierFlags().contains(Mod::Control | Mod::Shift) {
            let session = app.state::<Serial>().0.lock().unwrap().clone();
            if let Some(s) = session {
                if !key.isARepeat() {
                    let result = s.gate.stop(&mut *s.emergency.lock().unwrap());
                    match result {
                        Ok(()) => {
                            s.deliver(String::new(), false);
                        }
                        Err(e) => {
                            s.deliver(format!("Stop delivery failed. Cut motor power. {e}"), true);
                        }
                    }
                }
                return std::ptr::null_mut();
            }
        }
        event.as_ptr()
    });
    // SAFETY: the copied block returns the original event or consumes it with null.
    // The monitor is installed once and lives for the application's lifetime.
    unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::KeyDown, &handler);
    }
}
