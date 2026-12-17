use serde_json::{Value, json};
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::sleep;
use std::time::{Duration, Instant};

const NOT_FOUND: &str = "Nessun dissipatore NZXT trovato (controlla cavo USB e permessi)";
const TIMEOUT: Duration = Duration::from_secs(10);
// shortcut: un'immagine/gif grande (ridimensionamento + USB bulk) può superare i 10 s; ucciderla a metà lascia il display a metà, alzare se i trasferimenti scadono
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(180);
const LCD_MAX_BYTES: u64 = 100 * 1024 * 1024;
static USB: Mutex<()> = Mutex::new(());
// true mentre uno status è in corso o in attesa del mutex USB
static STATUS_BUSY: AtomicBool = AtomicBool::new(false);

fn validate(channel: Option<&Value>, duty: Option<&Value>) -> Result<(&'static str, i64), String> {
    let channel = match channel.and_then(Value::as_str) {
        Some("fan") => "fan",
        Some("pump") => "pump",
        _ => return Err("canale non valido: usa fan o pump".into()),
    };
    let low = if channel == "pump" { 20 } else { 0 };
    match duty.and_then(Value::as_i64) {
        Some(d) if (low..=100).contains(&d) => Ok((channel, d)),
        _ => Err(format!("duty di {channel} deve essere un intero tra {low} e 100")),
    }
}

fn liquidctl(args: &[&str], timeout: Duration) -> Result<String, String> {
    if !cfg!(target_os = "linux") {
        return Err("OpenNZXT è compatibile solo con Linux".into());
    }
    let _usb = USB.lock().unwrap_or_else(|e| e.into_inner());
    let mut child = Command::new("liquidctl")
        // shortcut: con più dispositivi NZXT liquidctl rifiuta il set ("too many devices"); aggiungere --match o --device quando serve
        .args(["--vendor", "1e71"])
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| match e.kind() {
            io::ErrorKind::NotFound => "liquidctl non è presente: installalo e verifica che sia nel PATH (OpenNZXT è compatibile solo con Linux)".to_string(),
            _ => format!("impossibile avviare liquidctl: {e}"),
        })?;
    // shortcut: l'output resta nella pipe finché liquidctl non termina (oltre ~64 KB scatterebbe il timeout); leggerlo in un thread se l'output cresce
    let deadline = Instant::now() + timeout;
    while child.try_wait().map_err(|e| e.to_string())?.is_none() {
        if Instant::now() > deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("liquidctl non risponde dopo {} s", timeout.as_secs()));
        }
        sleep(Duration::from_millis(20));
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    let err = String::from_utf8_lossy(&out.stderr);
    if err.contains("no device matches") {
        return Err(NOT_FOUND.into());
    }
    // il limite vero è la memoria del display (~24 MB), controllato da liquidctl dopo il ridimensionamento
    if err.contains("Max file size after resize") {
        return Err("GIF troppo pesante per la memoria del display (24 MB dopo il ridimensionamento): riduci i fotogrammi".into());
    }
    let err = err.trim();
    Err(if err.is_empty() { format!("liquidctl terminato con {}", out.status) } else { err.to_string() })
}

fn status() -> Result<Value, String> {
    // un solo status alla volta: con liquidctl appeso i poll successivi rispondono subito invece di accodarsi sul mutex USB
    if STATUS_BUSY.swap(true, Ordering::SeqCst) {
        return Err("dispositivo occupato: lettura precedente ancora in corso".into());
    }
    let out = liquidctl(&["--json", "status"], TIMEOUT);
    STATUS_BUSY.store(false, Ordering::SeqCst);
    serde_json::from_str(&out?).map_err(|e| format!("output di liquidctl non valido: {e}"))
}

fn set(channel: Option<&Value>, duty: Option<&Value>) -> Result<Value, String> {
    let (channel, duty) = validate(channel, duty)?;
    // il driver kernel nzxt_kraken3 blocca la scrittura via hwmon: serve l'accesso diretto
    liquidctl(&["set", channel, "speed", &duty.to_string(), "--direct-access"], TIMEOUT)?;
    Ok(json!({"channel": channel, "duty": duty}))
}

fn parse_millideg(s: &str) -> Option<f64> {
    s.trim().parse::<i64>().ok().map(|m| m as f64 / 1000.0)
}

fn cpu_temp() -> Option<f64> {
    for dir in fs::read_dir("/sys/class/hwmon").ok()?.flatten().map(|e| e.path()) {
        let name = fs::read_to_string(dir.join("name")).unwrap_or_default();
        if matches!(name.trim(), "k10temp" | "coretemp") {
            // shortcut: temp1 è Tctl su AMD e Package su Intel; scegliere per tempN_label se serve Tdie o i singoli CCD
            return parse_millideg(&fs::read_to_string(dir.join("temp1_input")).ok()?);
        }
    }
    None
}

type Curve = &'static [(f64, f64)];
const PROFILES: [(&str, Curve, Curve); 3] = [
    ("silenzioso", &[(30.0, 20.0), (50.0, 30.0), (70.0, 55.0), (85.0, 100.0)], &[(30.0, 30.0), (60.0, 50.0), (80.0, 80.0), (90.0, 100.0)]),
    ("bilanciato", &[(30.0, 30.0), (50.0, 45.0), (70.0, 70.0), (80.0, 100.0)], &[(30.0, 50.0), (60.0, 70.0), (75.0, 100.0)]),
    ("prestazioni", &[(30.0, 50.0), (50.0, 65.0), (65.0, 85.0), (75.0, 100.0)], &[(30.0, 70.0), (55.0, 85.0), (70.0, 100.0)]),
];
const HYSTERESIS: f64 = 2.0;
const AUTO_TICK: Duration = Duration::from_secs(2);

struct Auto {
    enabled: bool,
    profile: &'static str,
    temp: Option<f64>,
    duty: Option<(i64, i64)>,
    applied: Option<(Option<f64>, &'static str)>,
    generation: u64,
}

static AUTO: Mutex<Auto> = Mutex::new(Auto { enabled: false, profile: "bilanciato", temp: None, duty: None, applied: None, generation: 0 });

fn auto_state() -> std::sync::MutexGuard<'static, Auto> {
    AUTO.lock().unwrap_or_else(|e| e.into_inner())
}

fn parse_profile(profile: Option<&Value>) -> Result<&'static str, String> {
    match profile {
        None | Some(Value::Null) => Ok("bilanciato"),
        Some(p) => PROFILES
            .iter()
            .find(|(name, ..)| Some(*name) == p.as_str())
            .map(|(name, ..)| *name)
            .ok_or_else(|| "profilo non valido: usa silenzioso, bilanciato o prestazioni".into()),
    }
}

fn curve_duty(points: &[(f64, f64)], temp: f64, low: i64) -> i64 {
    let (first, last) = (points[0], points[points.len() - 1]);
    let value = if temp <= first.0 {
        first.1
    } else if temp >= last.0 {
        last.1
    } else {
        let i = points.iter().position(|p| p.0 >= temp).unwrap();
        let ((t0, d0), (t1, d1)) = (points[i - 1], points[i]);
        d0 + (d1 - d0) * (temp - t0) / (t1 - t0)
    };
    (value.round() as i64).clamp(low, 100)
}

fn auto_duty(profile: &str, temp: Option<f64>) -> (i64, i64) {
    let Some(temp) = temp else { return (100, 100) };
    let (_, fan, pump) = PROFILES.iter().find(|p| p.0 == profile).unwrap_or(&PROFILES[1]);
    (curve_duty(fan, temp, 0), curve_duty(pump, temp, 20))
}

fn needs_write(applied: Option<(Option<f64>, &str)>, temp: Option<f64>, profile: &str) -> bool {
    match (applied, temp) {
        (None, _) => true,
        (Some((_, p)), _) if p != profile => true,
        (Some((Some(last), _)), Some(t)) => (t - last).abs() >= HYSTERESIS,
        (Some((None, _)), None) => false,
        _ => true,
    }
}

fn control(generation: u64) {
    // AUTO si tiene solo per letture brevi, mai durante liquidctl: auto e set rispondono anche se è appeso
    let live = || Some(auto_state()).filter(|a| a.enabled && a.generation == generation);
    loop {
        let (temp, profile, due) = {
            let Some(mut a) = live() else { return };
            let temp = cpu_temp();
            a.temp = temp;
            (temp, a.profile, needs_write(a.applied, temp, a.profile))
        };
        if due {
            let (fan, pump) = auto_duty(profile, temp);
            'write: {
                for (channel, duty) in [("fan", fan), ("pump", pump)] {
                    // ricontrollo prima di ogni scrittura: uno spegnimento o un set manuale arrivati nel frattempo vincono
                    // shortcut: una scrittura già in coda sul mutex USB parte anche se intanto arriva un set manuale o auto viene riavviato, e può sovrascriverli; se capita, rifare questo controllo dopo aver preso USB
                    if live().is_none() {
                        return;
                    }
                    if let Err(e) = set(Some(&json!(channel)), Some(&json!(duty))) {
                        eprintln!("auto: scrittura fallita, riprovo: {e}");
                        break 'write;
                    }
                }
                if let Some(mut a) = live() {
                    a.applied = Some((temp, profile));
                    a.duty = Some((fan, pump));
                }
            }
        }
        sleep(AUTO_TICK);
    }
}

fn auto(enabled: Option<&Value>, profile: Option<&Value>) -> Result<Value, String> {
    let mut a = auto_state();
    if let Some(enabled) = enabled {
        let enabled = enabled.as_bool().ok_or("enabled deve essere true o false")?;
        let profile = parse_profile(profile)?;
        a.profile = profile;
        if enabled && !a.enabled {
            a.generation += 1;
            a.applied = None;
            let generation = a.generation;
            std::thread::spawn(move || control(generation));
        }
        if !enabled {
            a.temp = None;
            a.duty = None;
        }
        a.enabled = enabled;
    }
    Ok(json!({
        "enabled": a.enabled,
        "profile": a.profile,
        "temp": a.temp,
        "duty": a.duty.map(|(fan, pump)| json!({"fan": fan, "pump": pump})),
    }))
}

fn lcd_file(mode: &str, path: Option<&str>) -> Result<String, String> {
    let exts: &[&str] = if mode == "gif" { &["gif"] } else { &["png", "jpg", "jpeg", "bmp"] };
    let path = Path::new(path.ok_or("percorso del file mancante")?);
    if !path.is_absolute() {
        return Err("il percorso del file deve essere assoluto".into());
    }
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !exts.contains(&ext.as_str()) {
        return Err(format!("estensione non valida per {mode}: usa {}", exts.join(", ")));
    }
    let meta = fs::metadata(path).map_err(|e| format!("file non accessibile: {e}"))?;
    if !meta.is_file() {
        return Err("il percorso non è un file regolare".into());
    }
    if meta.len() > LCD_MAX_BYTES {
        return Err("file troppo grande: massimo 100 MB".into());
    }
    path.to_str().map(String::from).ok_or_else(|| "percorso del file non valido (non UTF-8)".into())
}

fn lcd_args(mode: Option<&Value>, value: Option<&Value>) -> Result<Vec<String>, String> {
    let mode = mode.and_then(Value::as_str).unwrap_or("");
    let value = match mode {
        "liquid" => None,
        "brightness" => match value.and_then(Value::as_i64) {
            Some(b) if (0..=100).contains(&b) => Some(b.to_string()),
            _ => return Err("luminosità deve essere un intero tra 0 e 100".into()),
        },
        "orientation" => match value.and_then(Value::as_i64) {
            Some(o @ (0 | 90 | 180 | 270)) => Some(o.to_string()),
            _ => return Err("orientamento deve essere 0, 90, 180 o 270".into()),
        },
        "static" | "gif" => Some(lcd_file(mode, value.and_then(Value::as_str))?),
        _ => return Err("modalità LCD non valida: usa liquid, brightness, orientation, static o gif".into()),
    };
    let mut args: Vec<String> = ["set", "lcd", "screen", mode].map(String::from).into();
    args.extend(value);
    args.push("--direct-access".into());
    Ok(args)
}

fn lcd(mode: Option<&Value>, value: Option<&Value>) -> Result<Value, String> {
    let args = lcd_args(mode, value)?;
    let upload = matches!(args[3].as_str(), "static" | "gif");
    liquidctl(&args.iter().map(String::as_str).collect::<Vec<_>>(), if upload { UPLOAD_TIMEOUT } else { TIMEOUT })?;
    Ok(json!({"mode": args[3]}))
}

fn handle(line: &str) -> Value {
    let req: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(e) => return json!({"id": null, "ok": false, "error": format!("JSON non valido: {e}")}),
    };
    let id = req.get("id").cloned().unwrap_or(Value::Null);
    let result = match req.get("cmd").and_then(Value::as_str) {
        Some("status") => status(),
        Some("set") => validate(req.get("channel"), req.get("duty")).and_then(|_| {
            let mut a = auto_state();
            (a.enabled, a.temp, a.duty) = (false, None, None);
            drop(a);
            set(req.get("channel"), req.get("duty"))
        }),
        Some("cpu") => Ok(json!({"temp": cpu_temp()})),
        Some("auto") => auto(req.get("enabled"), req.get("profile")),
        Some("lcd") => lcd(req.get("mode"), req.get("value")),
        Some(cmd) => Err(format!("comando sconosciuto: {cmd}")),
        None => Err("campo cmd mancante".into()),
    };
    match result {
        Ok(data) => json!({"id": id, "ok": true, "data": data}),
        Err(error) => json!({"id": id, "ok": false, "error": error}),
    }
}

fn main() {
    for line in io::stdin().lock().split(b'\n') {
        let Ok(line) = line else { break };
        let line = String::from_utf8_lossy(&line).into_owned();
        if line.trim().is_empty() {
            continue;
        }
        // un thread per richiesta: un liquidctl appeso non blocca cpu e auto; le risposte escono fuori ordine, la GUI le abbina per id
        std::thread::spawn(move || {
            let reply = handle(&line);
            let mut out = io::stdout().lock();
            // errore di scrittura = GUI chiusa: il loop esce comunque su EOF di stdin
            let _ = writeln!(out, "{reply}").and_then(|_| out.flush());
        });
    }
    // EOF: aspetto la chiamata liquidctl in corso (ha già il suo timeout) invece di lasciarla orfana all'uscita
    let _usb = USB.lock().unwrap_or_else(|e| e.into_inner());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(channel: Value, duty: Value) -> Result<(&'static str, i64), String> {
        validate(Some(&channel), Some(&duty))
    }

    #[test]
    fn pompa_sotto_il_minimo_rifiutata() {
        assert_eq!(check(json!("pump"), json!(10)), Err("duty di pump deve essere un intero tra 20 e 100".into()));
        assert_eq!(check(json!("pump"), json!(19)), Err("duty di pump deve essere un intero tra 20 e 100".into()));
    }

    #[test]
    fn limiti_ammessi() {
        assert_eq!(check(json!("pump"), json!(20)), Ok(("pump", 20)));
        assert_eq!(check(json!("pump"), json!(100)), Ok(("pump", 100)));
        assert_eq!(check(json!("fan"), json!(0)), Ok(("fan", 0)));
        assert_eq!(check(json!("fan"), json!(100)), Ok(("fan", 100)));
        assert_eq!(check(json!("fan"), json!(101)), Err("duty di fan deve essere un intero tra 0 e 100".into()));
        assert!(check(json!("fan"), json!(-1)).is_err());
    }

    #[test]
    fn canale_non_valido() {
        assert_eq!(check(json!("led"), json!(50)), Err("canale non valido: usa fan o pump".into()));
        assert_eq!(validate(None, Some(&json!(50))), Err("canale non valido: usa fan o pump".into()));
    }

    #[test]
    fn duty_non_intero() {
        for duty in [json!(50.5), json!(50.0), json!("50"), json!(true), json!(null)] {
            assert!(check(json!("fan"), duty.clone()).is_err(), "{duty} accettato");
        }
        assert!(validate(Some(&json!("fan")), None).is_err());
    }

    #[test]
    fn protocollo_senza_hardware() {
        assert_eq!(handle("{").get("id"), Some(&Value::Null));
        assert_eq!(handle("{").get("ok"), Some(&json!(false)));
        assert_eq!(
            handle(r#"{"id":2,"cmd":"set","channel":"pump","duty":10}"#),
            json!({"id": 2, "ok": false, "error": "duty di pump deve essere un intero tra 20 e 100"})
        );
        assert_eq!(handle(r#"{"id":"a","cmd":"reboot"}"#)["error"], json!("comando sconosciuto: reboot"));
        assert_eq!(
            handle(r#"{"id":3,"cmd":"lcd","mode":"brightness","value":101}"#),
            json!({"id": 3, "ok": false, "error": "luminosità deve essere un intero tra 0 e 100"})
        );
    }

    #[test]
    fn status_non_si_accoda() {
        // simula uno status già in attesa del dispositivo: il secondo risponde subito, senza lanciare liquidctl
        STATUS_BUSY.store(true, Ordering::SeqCst);
        let r = handle(r#"{"id":5,"cmd":"status"}"#);
        STATUS_BUSY.store(false, Ordering::SeqCst);
        assert_eq!(r, json!({"id": 5, "ok": false, "error": "dispositivo occupato: lettura precedente ancora in corso"}));
    }

    #[test]
    fn millesimi_di_grado() {
        assert_eq!(parse_millideg("42000\n"), Some(42.0));
        assert_eq!(parse_millideg("42500"), Some(42.5));
        assert_eq!(parse_millideg("caldo"), None);
        assert_eq!(parse_millideg(""), None);
    }

    #[test]
    fn curva_interpolata_e_clampata() {
        let pts = [(30.0, 20.0), (50.0, 40.0), (80.0, 100.0)];
        assert_eq!(curve_duty(&pts, 10.0, 0), 20);
        assert_eq!(curve_duty(&pts, 30.0, 0), 20);
        assert_eq!(curve_duty(&pts, 40.0, 0), 30);
        assert_eq!(curve_duty(&pts, 50.0, 0), 40);
        assert_eq!(curve_duty(&pts, 65.0, 0), 70);
        assert_eq!(curve_duty(&pts, 80.0, 0), 100);
        assert_eq!(curve_duty(&pts, 120.0, 0), 100);
        let fuori = [(30.0, -10.0), (80.0, 150.0)];
        assert_eq!(curve_duty(&fuori, 0.0, 0), 0);
        assert_eq!(curve_duty(&fuori, 0.0, 20), 20);
        assert_eq!(curve_duty(&fuori, 100.0, 20), 100);
    }

    #[test]
    fn preset_e_fallback() {
        for (name, ..) in PROFILES {
            for t in [0.0, 30.0, 45.0, 60.0, 75.0, 90.0, 110.0] {
                let (fan, pump) = auto_duty(name, Some(t));
                assert!((0..=100).contains(&fan) && (20..=100).contains(&pump), "{name} {t}");
            }
        }
        assert!(auto_duty("silenzioso", Some(55.0)).0 < auto_duty("bilanciato", Some(55.0)).0);
        assert!(auto_duty("bilanciato", Some(55.0)).0 < auto_duty("prestazioni", Some(55.0)).0);
        assert_eq!(auto_duty("bilanciato", None), (100, 100));
    }

    #[test]
    fn isteresi() {
        assert!(needs_write(None, Some(40.0), "bilanciato"));
        assert!(!needs_write(Some((Some(40.0), "bilanciato")), Some(41.9), "bilanciato"));
        assert!(!needs_write(Some((Some(40.0), "bilanciato")), Some(38.1), "bilanciato"));
        assert!(needs_write(Some((Some(40.0), "bilanciato")), Some(42.0), "bilanciato"));
        assert!(needs_write(Some((Some(40.0), "bilanciato")), Some(37.5), "bilanciato"));
        assert!(needs_write(Some((Some(40.0), "bilanciato")), Some(40.0), "silenzioso"));
        assert!(needs_write(Some((Some(40.0), "bilanciato")), None, "bilanciato"));
        assert!(needs_write(Some((None, "bilanciato")), Some(40.0), "bilanciato"));
        assert!(!needs_write(Some((None, "bilanciato")), None, "bilanciato"));
    }

    #[test]
    fn profilo_e_comando_auto() {
        assert_eq!(parse_profile(None), Ok("bilanciato"));
        assert_eq!(parse_profile(Some(&json!("prestazioni"))), Ok("prestazioni"));
        let err = Err("profilo non valido: usa silenzioso, bilanciato o prestazioni".into());
        assert_eq!(parse_profile(Some(&json!("turbo"))), err);
        assert_eq!(parse_profile(Some(&json!(1))), err);
        // mai enabled:true nei test: avvierebbe il thread che scrive sul dispositivo
        let stato = handle(r#"{"id":1,"cmd":"auto"}"#);
        assert_eq!(stato["data"]["enabled"], json!(false));
        assert_eq!(stato["data"]["duty"], Value::Null);
        assert_eq!(handle(r#"{"id":2,"cmd":"auto","enabled":true,"profile":"turbo"}"#)["error"], json!("profilo non valido: usa silenzioso, bilanciato o prestazioni"));
        assert_eq!(handle(r#"{"id":3,"cmd":"auto","enabled":"si"}"#)["error"], json!("enabled deve essere true o false"));
        assert_eq!(handle(r#"{"id":4,"cmd":"auto","enabled":false,"profile":"silenzioso"}"#)["data"]["profile"], json!("silenzioso"));
        assert_eq!(handle(r#"{"cmd":"auto"}"#)["data"]["enabled"], json!(false));
    }

    fn lcd_try(mode: &str, value: Value) -> Result<Vec<String>, String> {
        lcd_args(Some(&json!(mode)), Some(&value))
    }

    #[test]
    fn lcd_luminosita_e_orientamento() {
        assert_eq!(lcd_try("liquid", Value::Null), Ok(vec!["set".into(), "lcd".into(), "screen".into(), "liquid".into(), "--direct-access".into()]));
        assert_eq!(lcd_try("brightness", json!(0)).unwrap()[4], "0");
        assert_eq!(lcd_try("brightness", json!(100)).unwrap()[4], "100");
        assert!(lcd_try("brightness", json!(101)).is_err());
        assert!(lcd_try("brightness", json!(-1)).is_err());
        assert!(lcd_try("brightness", json!("50")).is_err());
        for o in [0, 90, 180, 270] {
            assert_eq!(lcd_try("orientation", json!(o)).unwrap()[4], o.to_string());
        }
        assert_eq!(lcd_try("orientation", json!(45)), Err("orientamento deve essere 0, 90, 180 o 270".into()));
        assert!(lcd_try("blink", json!(1)).is_err());
        assert!(lcd_args(None, None).is_err());
    }

    #[test]
    fn lcd_file_validati() {
        let dir = std::env::temp_dir().join(format!("nzxtd-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let png = dir.join("logo.PNG");
        let big = dir.join("grande.gif");
        fs::write(&png, b"x").unwrap();
        fs::File::create(&big).unwrap().set_len(LCD_MAX_BYTES + 1).unwrap();
        let s = |p: &Path| json!(p.to_str().unwrap());

        assert_eq!(lcd_try("static", s(&png)).unwrap()[4], png.to_str().unwrap());
        assert_eq!(lcd_try("static", json!("logo.png")), Err("il percorso del file deve essere assoluto".into()));
        assert!(lcd_try("gif", s(&png)).unwrap_err().starts_with("estensione non valida"));
        assert!(lcd_try("static", json!("/etc/passwd")).unwrap_err().starts_with("estensione non valida"));
        assert!(lcd_try("static", s(&dir.join("manca.png"))).unwrap_err().starts_with("file non accessibile"));
        assert_eq!(lcd_try("gif", s(&big)), Err("file troppo grande: massimo 100 MB".into()));
        assert!(lcd_try("static", Value::Null).is_err());

        let cartella = dir.join("cartella.png");
        fs::create_dir_all(&cartella).unwrap();
        assert_eq!(lcd_try("static", s(&cartella)), Err("il percorso non è un file regolare".into()));
        fs::remove_dir_all(&dir).unwrap();
    }
}
