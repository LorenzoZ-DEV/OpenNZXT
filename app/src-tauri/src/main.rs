// niente console extra su Windows nella build di release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, mpsc};
use std::time::Duration;
use std::{fs, thread};

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::NewWindowResponse;
use tauri::window::Color;
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

// shortcut: percorso fisso nel sorgente come faceva Electron; per un pacchetto distribuibile passare a un sidecar
const BIN: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../backend/target/release/nzxtd");
const RESTART: Duration = Duration::from_secs(2);
// oltre questo tempo la UI riceve un errore invece di restare appesa
const REQUEST_MS: u64 = 20_000;
// upload LCD: il backend concede 180 s (UPLOAD_TIMEOUT) più l'attesa del mutex USB
const LCD_REQUEST_MS: u64 = 210_000;
// stesso limite di LCD_MAX_BYTES in backend/src/main.rs
const LCD_MAX_BYTES: u64 = 100 * 1024 * 1024;
const LCD_MODES: [&str; 5] = ["liquid", "brightness", "orientation", "static", "gif"];
const LCD_CONTENT: [&str; 3] = ["liquid", "static", "gif"];

struct Daemon {
    stdin: Option<ChildStdin>,
    last_error: Cow<'static, str>,
    pending: BTreeMap<u64, mpsc::Sender<Value>>,
    next_id: u64,
}

static DAEMON: Mutex<Daemon> = Mutex::new(Daemon {
    stdin: None,
    last_error: Cow::Borrowed("non ancora avviato"),
    pending: BTreeMap::new(),
    next_id: 1,
});
static DB: Mutex<Option<Connection>> = Mutex::new(None);
static QUITTING: AtomicBool = AtomicBool::new(false);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

// un ciclo per vita del demone: legge le risposte, alla fine fa fallire le richieste in attesa e riavvia dopo 2 s
fn supervise() {
    loop {
        let reason = match Command::new(BIN).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn() {
            Err(e) => e.to_string(),
            Ok(mut child) => {
                let stdout = child.stdout.take().expect("stdout in pipe");
                lock(&DAEMON).stdin = child.stdin.take();
                for line in BufReader::new(stdout).split(b'\n') {
                    let Ok(line) = line else { break };
                    let Ok(reply) = serde_json::from_slice::<Value>(&line) else { continue };
                    let resolve = reply["id"].as_u64().and_then(|id| lock(&DAEMON).pending.remove(&id));
                    if let Some(resolve) = resolve {
                        let _ = resolve.send(reply);
                    }
                }
                match child.wait() {
                    Ok(s) => s.code().map_or_else(|| s.to_string(), |c| format!("codice {c}")),
                    Err(e) => e.to_string(),
                }
            }
        };
        let mut d = lock(&DAEMON);
        d.stdin = None;
        for (_, resolve) in std::mem::take(&mut d.pending) {
            let _ = resolve.send(json!({"ok": false, "error": format!("backend nzxtd terminato ({reason})")}));
        }
        d.last_error = reason.into();
        drop(d);
        thread::sleep(RESTART);
    }
}

async fn request(mut msg: Value, ms: u64) -> Value {
    let (tx, rx) = mpsc::channel();
    let id = {
        let mut guard = lock(&DAEMON);
        let d = &mut *guard;
        let Some(stdin) = d.stdin.as_mut() else {
            return json!({"ok": false, "error": format!("backend nzxtd non disponibile ({})", d.last_error)});
        };
        let id = d.next_id;
        d.next_id += 1;
        msg["id"] = id.into();
        d.pending.insert(id, tx);
        // un errore di scrittura lo segnala il supervisore (demone morto) o il timeout, come in Electron
        let _ = writeln!(stdin, "{msg}");
        id
    };
    match tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_millis(ms))).await {
        Ok(Ok(reply)) => reply,
        // allo scadere l'id esce da pending: una risposta tardiva viene ignorata
        _ => {
            lock(&DAEMON).pending.remove(&id);
            json!({"ok": false, "error": "nzxtd non risponde"})
        }
    }
}

// gli argomenti assenti (undefined in JS) non finiscono nel JSON, come con JSON.stringify
fn msg<const N: usize>(cmd: &str, args: [(&str, Option<Value>); N]) -> Value {
    let mut m = json!({"cmd": cmd});
    for (k, v) in args {
        if let Some(v) = v {
            m[k] = v;
        }
    }
    m
}

// argomenti come Value: la validazione resta al backend, con i suoi messaggi
#[tauri::command]
async fn status() -> Value {
    request(json!({"cmd": "status"}), REQUEST_MS).await
}

#[tauri::command]
async fn set(channel: Option<Value>, duty: Option<Value>) -> Value {
    request(msg("set", [("channel", channel), ("duty", duty)]), REQUEST_MS).await
}

#[tauri::command]
async fn cpu() -> Value {
    request(json!({"cmd": "cpu"}), REQUEST_MS).await
}

#[tauri::command]
async fn auto(enabled: Option<Value>, profile: Option<Value>) -> Value {
    request(msg("auto", [("enabled", enabled), ("profile", profile)]), REQUEST_MS).await
}

// il db è solo uno storico: un suo errore non fa mai fallire il comando LCD
#[tauri::command]
async fn lcd(mode: Option<Value>, value: Option<Value>) -> Value {
    let reply = request(msg("lcd", [("mode", mode.clone()), ("value", value.clone())]), LCD_REQUEST_MS).await;
    let mode = mode.as_ref().and_then(Value::as_str).filter(|m| LCD_MODES.contains(m));
    if let (true, Some(mode)) = (reply["ok"] == true, mode) {
        if let Err(e) = record_lcd(mode, value) {
            eprintln!("scrittura storico LCD fallita: {e}");
        }
    }
    reply
}

fn record_lcd(mode: &str, value: Option<Value>) -> rusqlite::Result<()> {
    let db = lock(&DB);
    let Some(db) = db.as_ref() else { return Ok(()) };
    let row = |r: &rusqlite::Row| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?));
    // "prima" = ultima voce dello stesso gruppo: contenuto (liquid/static/gif), luminosità e orientamento sono indipendenti
    let prev = if LCD_CONTENT.contains(&mode) {
        db.query_row("SELECT mode, value FROM lcd_history WHERE mode IN ('liquid', 'static', 'gif') ORDER BY id DESC LIMIT 1", [], row)
    } else {
        db.query_row("SELECT mode, value FROM lcd_history WHERE mode = ?1 ORDER BY id DESC LIMIT 1", [mode], row)
    }
    .optional()?;
    // come String(value) in JS
    let value = match value {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(s),
        Some(v) => Some(v.to_string()),
    };
    let (prev_mode, prev_value) = prev.map_or((None, None), |(m, v)| (Some(m), v));
    db.execute(
        "INSERT INTO lcd_history (mode, value, prev_mode, prev_value) VALUES (?1, ?2, ?3, ?4)",
        params![mode, value, prev_mode, prev_value],
    )?;
    Ok(())
}

#[tauri::command]
async fn lcd_history() -> Value {
    let db = lock(&DB);
    let Some(db) = db.as_ref() else { return json!({"ok": false, "error": "storico LCD non disponibile"}) };
    let rows = db
        .prepare("SELECT id, ts, mode, value, prev_mode, prev_value FROM lcd_history ORDER BY id DESC LIMIT 20")
        .and_then(|mut st| {
            st.query_map([], |r| {
                Ok(json!({
                    "id": r.get::<_, i64>(0)?,
                    "ts": r.get::<_, String>(1)?,
                    "mode": r.get::<_, String>(2)?,
                    "value": r.get::<_, Option<String>>(3)?,
                    "prev_mode": r.get::<_, Option<String>>(4)?,
                    "prev_value": r.get::<_, Option<String>>(5)?,
                }))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()
        });
    match rows {
        Ok(rows) => json!({"ok": true, "data": rows}),
        Err(e) => json!({"ok": false, "error": format!("lettura storico LCD fallita: {e}")}),
    }
}

#[tauri::command]
async fn pick_lcd_file(window: WebviewWindow, kind: Option<Value>) -> Value {
    let (name, extensions): (&str, &[&str]) = match kind.as_ref().and_then(Value::as_str) {
        Some("static") => ("Immagini", &["png", "jpg", "jpeg", "bmp"]),
        Some("gif") => ("GIF", &["gif"]),
        _ => return json!({"ok": false, "error": "tipo di file non valido: usa static o gif"}),
    };
    let dialog = window.dialog().file().add_filter(name, extensions).set_parent(&window);
    // dialog e lettura (fino a 100 MB) bloccano: fuori dal runtime async
    tauri::async_runtime::spawn_blocking(move || match dialog.blocking_pick_file().and_then(|f| f.into_path().ok()) {
        None => json!({"ok": true, "data": null}),
        Some(file) => read_preview(&file),
    })
    .await
    .unwrap_or_else(|e| json!({"ok": false, "error": format!("impossibile leggere il file: {e}")}))
}

fn read_preview(file: &Path) -> Value {
    let read = || -> std::io::Result<Option<Vec<u8>>> {
        if fs::metadata(file)?.len() > LCD_MAX_BYTES {
            return Ok(None);
        }
        fs::read(file).map(Some)
    };
    match read() {
        Ok(None) => json!({"ok": false, "error": "file troppo grande: massimo 100 MB"}),
        Err(e) => json!({"ok": false, "error": format!("impossibile leggere il file: {e}")}),
        Ok(Some(bytes)) => {
            let ext = file.extension().map(|e| e.to_string_lossy().to_lowercase());
            let mime = match ext.as_deref() {
                Some("png") => "image/png",
                Some("jpg" | "jpeg") => "image/jpeg",
                Some("bmp") => "image/bmp",
                Some("gif") => "image/gif",
                _ => "application/octet-stream",
            };
            let name = file.file_name().map(|n| n.to_string_lossy()).unwrap_or_default();
            json!({"ok": true, "data": {
                "path": file.to_string_lossy(),
                "name": name,
                "preview": format!("data:{mime};base64,{}", base64(&bytes)),
            }})
        }
    }
}

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { T[(n >> (18 - 6 * i)) as usize & 63] as char } else { '=' });
        }
    }
    out
}

fn open_db(app: &AppHandle) {
    let open = || -> Result<Connection, Box<dyn std::error::Error>> {
        // stessa cartella di Electron (userData = config/opennzxt): lo storico esistente resta
        let dir = app.path().config_dir()?.join("opennzxt");
        fs::create_dir_all(&dir)?;
        let db = Connection::open(dir.join("opennzxt.db"))?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS lcd_history(
              id INTEGER PRIMARY KEY, ts TEXT NOT NULL DEFAULT (datetime('now')),
              mode TEXT NOT NULL, value TEXT, prev_mode TEXT, prev_value TEXT)",
        )?;
        Ok(db)
    };
    match open() {
        Ok(db) => *lock(&DB) = Some(db),
        Err(e) => eprintln!("storico LCD non disponibile: {e}"),
    }
}

fn show_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn create_tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Apri OpenNZXT", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Esci", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &PredefinedMenuItem::separator(app)?, &quit])?;
    TrayIconBuilder::new()
        .icon(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
        .tooltip("OpenNZXT")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_window(app),
            "quit" => {
                QUITTING.store(true, Ordering::Relaxed);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        // una sola istanza: un secondo avvio riapre la finestra nascosta
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_window(app)))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![status, set, cpu, auto, lcd, lcd_history, pick_lcd_file])
        .setup(|app| {
            thread::spawn(supervise);
            create_tray(app)?;
            open_db(app.handle());
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("OpenNZXT")
                .inner_size(960.0, 800.0)
                .min_inner_size(560.0, 600.0)
                .background_color(Color(0x14, 0x14, 0x14, 0xff))
                // solo le pagine dell'app (tauri://localhost, http://tauri.localhost, Vite in dev): niente siti esterni
                .on_navigation(|url| matches!(url.host_str(), Some("localhost" | "tauri.localhost")))
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .build()?;
            let handle = win.clone();
            // la X nasconde la finestra: l'app resta nel vassoio, si chiude solo da "Esci"
            win.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if !QUITTING.load(Ordering::Relaxed) {
                        api.prevent_close();
                        let _ = handle.hide();
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("avvio di OpenNZXT fallito")
        .run(|_, event| {
            if let RunEvent::Exit = event {
                lock(&DB).take();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_rfc4648() {
        for (raw, enc) in [("", ""), ("f", "Zg=="), ("fo", "Zm8="), ("foo", "Zm9v"), ("foob", "Zm9vYg=="), ("foobar", "Zm9vYmFy")] {
            assert_eq!(base64(raw.as_bytes()), enc);
        }
    }

    #[test]
    fn msg_omits_missing_args() {
        assert_eq!(msg("auto", [("enabled", None), ("profile", None)]), json!({"cmd": "auto"}));
        assert_eq!(msg("set", [("channel", Some(json!("fan"))), ("duty", Some(json!(40)))]), json!({"cmd": "set", "channel": "fan", "duty": 40}));
    }
}
