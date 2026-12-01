const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage } = require('electron')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline')
const { DatabaseSync } = require('node:sqlite')

const BIN = path.join(__dirname, '..', 'backend', 'target', 'release', 'nzxtd')
const RESTART_MS = 2000
// oltre questo tempo la UI riceve un errore invece di restare appesa
const REQUEST_MS = 20000
// upload LCD: il backend concede 60 s (UPLOAD_TIMEOUT) più l'attesa del mutex USB
const LCD_REQUEST_MS = 90000
// stesso limite di LCD_MAX_BYTES in backend/src/main.rs
const LCD_MAX_BYTES = 20 * 1024 * 1024
const LCD_TYPES = {
  static: { name: 'Immagini', extensions: ['png', 'jpg', 'jpeg', 'bmp'] },
  gif: { name: 'GIF', extensions: ['gif'] },
}
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', bmp: 'image/bmp', gif: 'image/gif' }
const pending = new Map()
let nextId = 1
let daemon = null
let lastError = 'non ancora avviato'
let db = null
let win = null
let tray = null
let quitting = false
const LCD_MODES = ['liquid', 'brightness', 'orientation', 'static', 'gif']
const LCD_CONTENT = ['liquid', 'static', 'gif']

function openDb() {
  try {
    db = new DatabaseSync(path.join(app.getPath('userData'), 'opennzxt.db'))
    db.exec(`CREATE TABLE IF NOT EXISTS lcd_history(
      id INTEGER PRIMARY KEY, ts TEXT NOT NULL DEFAULT (datetime('now')),
      mode TEXT NOT NULL, value TEXT, prev_mode TEXT, prev_value TEXT)`)
  } catch (e) {
    console.error('storico LCD non disponibile:', e)
    db = null
  }
}

// il db è solo uno storico: un suo errore non fa mai fallire il comando LCD
async function setLcd(_event, mode, value) {
  const reply = await request({ cmd: 'lcd', mode, value }, LCD_REQUEST_MS)
  if (!reply.ok || !db || !LCD_MODES.includes(mode)) return reply
  try {
    // "prima" = ultima voce dello stesso gruppo: contenuto (liquid/static/gif), luminosità e orientamento sono indipendenti
    const prev = LCD_CONTENT.includes(mode)
      ? db.prepare("SELECT mode, value FROM lcd_history WHERE mode IN ('liquid', 'static', 'gif') ORDER BY id DESC LIMIT 1").get()
      : db.prepare('SELECT mode, value FROM lcd_history WHERE mode = ? ORDER BY id DESC LIMIT 1').get(mode)
    db.prepare('INSERT INTO lcd_history (mode, value, prev_mode, prev_value) VALUES (?, ?, ?, ?)').run(
      mode,
      value == null ? null : String(value),
      prev?.mode ?? null,
      prev?.value ?? null,
    )
  } catch (e) {
    console.error('scrittura storico LCD fallita:', e)
  }
  return reply
}

function lcdHistory() {
  if (!db) return { ok: false, error: 'storico LCD non disponibile' }
  try {
    const rows = db.prepare('SELECT id, ts, mode, value, prev_mode, prev_value FROM lcd_history ORDER BY id DESC LIMIT 20').all()
    return { ok: true, data: rows }
  } catch (e) {
    return { ok: false, error: `lettura storico LCD fallita: ${e.message}` }
  }
}

function startDaemon() {
  const child = spawn(BIN, [], { stdio: ['pipe', 'pipe', 'inherit'] })
  daemon = child
  child.stdin.on('error', () => {})
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let reply
    try {
      reply = JSON.parse(line)
    } catch {
      return
    }
    const resolve = pending.get(reply.id)
    if (resolve) {
      pending.delete(reply.id)
      resolve(reply)
    }
  })
  const fail = (reason) => {
    if (daemon !== child) return
    daemon = null
    lastError = reason
    for (const resolve of pending.values()) resolve({ ok: false, error: `backend nzxtd terminato (${reason})` })
    pending.clear()
    setTimeout(startDaemon, RESTART_MS)
  }
  child.on('error', (e) => fail(e.message))
  child.on('exit', (code, signal) => fail(signal ?? `codice ${code}`))
}

function request(msg, ms = REQUEST_MS) {
  if (!daemon) return Promise.resolve({ ok: false, error: `backend nzxtd non disponibile (${lastError})` })
  const id = nextId++
  return new Promise((resolve) => {
    // allo scadere l'id esce da pending: una risposta tardiva viene ignorata
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve({ ok: false, error: 'nzxtd non risponde' })
    }, ms)
    pending.set(id, (reply) => {
      clearTimeout(timer)
      resolve(reply)
    })
    daemon.stdin.write(JSON.stringify({ ...msg, id }) + '\n')
  })
}

async function pickLcdFile(event, kind) {
  const filter = Object.hasOwn(LCD_TYPES, kind) ? LCD_TYPES[kind] : null
  if (!filter) return { ok: false, error: 'tipo di file non valido: usa static o gif' }
  try {
    const win = BrowserWindow.fromWebContents(event.sender)
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [filter] })
    if (canceled || !filePaths[0]) return { ok: true, data: null }
    const file = filePaths[0]
    const { size } = await fs.promises.stat(file)
    if (size > LCD_MAX_BYTES) return { ok: false, error: 'file troppo grande: massimo 20 MB' }
    const mime = MIME[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream'
    const preview = `data:${mime};base64,${(await fs.promises.readFile(file)).toString('base64')}`
    return { ok: true, data: { path: file, name: path.basename(file), preview } }
  } catch (e) {
    return { ok: false, error: `impossibile leggere il file: ${e.message}` }
  }
}

async function createWindow() {
  win = new BrowserWindow({
    width: 960,
    height: 800,
    minWidth: 560,
    minHeight: 600,
    backgroundColor: '#141414',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  // la X nasconde la finestra: l'app resta nel vassoio, si chiude solo da "Esci"
  win.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    win.hide()
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault()
  })

  if (process.argv.includes('--dev')) {
    const { createServer } = await import('vite')
    const server = await createServer({ configFile: path.join(__dirname, '..', 'vite.config.mts') })
    await server.listen()
    await win.loadURL(server.resolvedUrls.local[0])
  } else {
    await win.loadFile(path.join(__dirname, '..', 'ui', 'dist', 'index.html'))
  }
}

function showWindow() {
  if (!win) return
  win.show()
  win.focus()
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'tray.png')))
  tray.setToolTip('OpenNZXT')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Apri OpenNZXT', click: showWindow },
    { type: 'separator' },
    { label: 'Esci', click: () => app.quit() },
  ]))
  tray.on('click', showWindow)
}

// una sola istanza: un secondo avvio riapre la finestra nascosta
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showWindow)
}

app.whenReady().then(() => {
  startDaemon()
  createTray()
  openDb()
  ipcMain.handle('status', () => request({ cmd: 'status' }))
  ipcMain.handle('set', (_event, channel, duty) => request({ cmd: 'set', channel, duty }))
  ipcMain.handle('cpu', () => request({ cmd: 'cpu' }))
  ipcMain.handle('auto', (_event, enabled, profile) => request({ cmd: 'auto', enabled, profile }))
  ipcMain.handle('lcd', setLcd)
  ipcMain.handle('lcd-history', lcdHistory)
  ipcMain.handle('pick-lcd-file', pickLcdFile)
  return createWindow()
}).catch((e) => {
  console.error(e)
  app.exit(1)
})

app.on('before-quit', () => {
  quitting = true
  db?.close()
  db = null
})
