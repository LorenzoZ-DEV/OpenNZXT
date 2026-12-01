#!/usr/bin/env python3
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from liquidctl import find_liquidctl_devices

NZXT_VENDOR_ID = 0x1E71
CHANNELS = ("fan", "pump")
PUMP_MIN_DUTY = 20
GUI_HOST = "127.0.0.1"
GUI_PORT = 8765
lock = threading.Lock()

PAGE = """<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OpenNZXT</title>
<style>
body{font-family:system-ui,sans-serif;max-width:520px;margin:2rem auto;padding:0 1rem;background:#111;color:#eee}
h1{font-size:1.4rem}
pre{background:#1b1b1b;padding:1rem;border-radius:8px;white-space:pre-wrap}
.ctl{margin:1rem 0}
label{display:block;margin-bottom:.3rem}
input[type=range]{width:100%}
button{padding:.5rem 1rem;margin-top:.4rem}
</style></head><body>
<h1>OpenNZXT</h1>
<pre id="status">Caricamento...</pre>
<div class="ctl">
  <label for="fan">Ventola: <span id="fanv">50</span>%</label>
  <input id="fan" type="range" min="0" max="100" value="50">
  <button id="apply-fan">Applica ventola</button>
</div>
<div class="ctl">
  <label for="pump">Pompa: <span id="pumpv">50</span>%</label>
  <input id="pump" type="range" min="0" max="100" value="50">
  <button id="apply-pump">Applica pompa</button>
</div>
<p id="msg" role="status"></p>
<script>
const msg = document.getElementById("msg");
const statusEl = document.getElementById("status");
async function refresh() {
  try {
    const r = await fetch("/api/status");
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    statusEl.textContent = data.map(d => [d.name, ...d.status.map(s => "  " + s.name.padEnd(20) + " " + s.value + " " + s.unit)].join("\n")).join("\n\n") || "Nessun dissipatore trovato";
  } catch (e) {
    statusEl.textContent = "Errore: " + e.message;
  }
}
for (const ch of ["fan", "pump"]) {
  const input = document.getElementById(ch);
  const out = document.getElementById(ch + "v");
  input.addEventListener("input", () => out.textContent = input.value);
  document.getElementById("apply-" + ch).addEventListener("click", async () => {
    const r = await fetch("/api/speed", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({channel: ch, duty: Number(input.value)})
    });
    const data = await r.json();
    msg.textContent = r.ok ? ch + " impostata a " + input.value + "%" : "Errore: " + data.error;
    refresh();
  });
}
refresh();
setInterval(refresh, 2000);
</script></body></html>
"""


def nzxt_devices():
    return [d for d in find_liquidctl_devices() if d.vendor_id == NZXT_VENDOR_ID]


def read_status():
    with lock:
        result = []
        for dev in nzxt_devices():
            dev.connect()
            try:
                status = [{"name": n, "value": v, "unit": u} for n, v, u in dev.get_status()]
                result.append({"name": dev.description, "status": status})
            finally:
                dev.disconnect()
    return result


def set_speed(channel, duty):
    if channel not in CHANNELS:
        raise ValueError("canale non valido: usa fan o pump")
    low = PUMP_MIN_DUTY if channel == "pump" else 0
    if not isinstance(duty, int) or not low <= duty <= 100:
        raise ValueError(f"duty di {channel} deve essere un intero tra {low} e 100")
    with lock:
        devices = nzxt_devices()
        if not devices:
            raise RuntimeError("Nessun dissipatore NZXT trovato")
        for dev in devices:
            dev.connect()
            try:
                dev.set_fixed_speed(channel, duty, direct_access=True)
            finally:
                dev.disconnect()


def print_status():
    try:
        devices = read_status()
    except OSError as e:
        print(e, file=sys.stderr)
        return 1
    if not devices:
        print("Nessun dissipatore NZXT trovato (controlla cavo USB e permessi).")
        return 1
    for d in devices:
        print(d["name"])
        for s in d["status"]:
            print(f"  {s['name']:<20} {s['value']} {s['unit']}")
    return 0


def cli_set(channel, duty_text):
    try:
        duty = int(duty_text)
        set_speed(channel, duty)
    except (ValueError, RuntimeError, OSError) as e:
        print(e, file=sys.stderr)
        return 1
    print(f"{channel} impostato a {duty}%")
    return 0


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/":
            self._send(200, "text/html; charset=utf-8", PAGE.encode())
        elif self.path == "/api/status":
            try:
                self._json(200, read_status())
            except OSError as e:
                self._json(500, {"error": str(e)})
        else:
            self._json(404, {"error": "non trovato"})

    def do_POST(self):
        if self.path != "/api/speed":
            return self._json(404, {"error": "non trovato"})
        try:
            length = min(int(self.headers.get("Content-Length", 0)), 1024)
            body = json.loads(self.rfile.read(length) or b"{}")
            set_speed(body.get("channel"), body.get("duty"))
        except (ValueError, RuntimeError, OSError) as e:
            return self._json(400, {"error": str(e)})
        self._json(200, {"ok": True})

    def _json(self, code, data):
        self._send(code, "application/json", json.dumps(data).encode())

    def _send(self, code, ctype, payload):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *args):
        pass


def run_gui():
    server = ThreadingHTTPServer((GUI_HOST, GUI_PORT), Handler)
    print(f"OpenNZXT GUI su http://{GUI_HOST}:{GUI_PORT} (Ctrl+C per chiudere)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


def main(argv):
    args = argv[1:]
    if args == ["status"]:
        return print_status()
    if len(args) == 2 and args[0] in CHANNELS:
        return cli_set(args[0], args[1])
    if args == ["gui"]:
        return run_gui()
    print("Uso: opennzxt.py status | fan <0-100> | pump <0-100> | gui", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
