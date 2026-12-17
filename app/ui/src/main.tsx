import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { invoke } from "@tauri-apps/api/core"
import App from "./App"
import "./index.css"

// stessa interfaccia del vecchio preload Electron: i comandi Tauri rispondono {ok, data|error}
const call = async (cmd: string, args?: Record<string, unknown>): Promise<any> => {
  const reply = await invoke<{ ok: boolean; data?: unknown; error?: string }>(cmd, args)
  if (!reply.ok) throw new Error(reply.error)
  return reply.data
}

window.nzxt = {
  status: () => call("status"),
  set: (channel, duty) => call("set", { channel, duty }),
  cpu: () => call("cpu"),
  auto: (enabled, profile) => call("auto", { enabled, profile }),
  lcd: (mode, value) => call("lcd", { mode, value }),
  pickLcdFile: (kind) => call("pick_lcd_file", { kind }),
  lcdHistory: () => call("lcd_history"),
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
