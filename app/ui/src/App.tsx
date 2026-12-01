import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from "react"
import { MotionConfig, motion, useAnimationFrame, useMotionValue, useReducedMotion } from "motion/react"
import {
  Activity,
  Check,
  ChevronDown,
  Clock,
  Cog,
  Cpu,
  Crosshair,
  Droplets,
  Fan,
  Film,
  Gauge,
  History,
  ImageIcon,
  Languages,
  LayoutDashboard,
  ListTree,
  LoaderCircle,
  type LucideIcon,
  Monitor,
  MonitorCheck,
  Palette,
  Play,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sun,
  TriangleAlert,
  Unplug,
  Upload,
  Usb,
  WandSparkles,
} from "lucide-react"
import { LiveLine } from "@/components/charts/live-line"
import { LiveLineChart } from "@/components/charts/live-line-chart"
import { LiveXAxis } from "@/components/charts/live-x-axis"
import { LiveYAxis } from "@/components/charts/live-y-axis"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { AioCooler, TUBE_SIDE } from "@/aio-cooler"
import { cn } from "@/lib/utils"
import { type I18n, I18nContext, LANGS, type Lang, isLang, makeI18n, useI18n } from "@/i18n"

type Channel = "fan" | "pump"
type Device = { description: string; status: { key: string; value: unknown; unit: string }[] }
type LcdMode = "liquid" | "brightness" | "orientation" | "static" | "gif"
type LcdFile = { path: string; name: string; preview: string }
type LcdFiles = { static?: LcdFile; gif?: LcdFile }
type LcdEntry = { id: number; ts: string; mode: LcdMode; value: string | null; prev_mode: LcdMode | null; prev_value: string | null }

declare global {
  interface Window {
    nzxt: {
      status(): Promise<Device[]>
      set(channel: Channel, duty: number): Promise<unknown>
      cpu(): Promise<{ temp: number | null }>
      lcd(mode: LcdMode, value?: number | string): Promise<unknown>
      pickLcdFile(kind: "static" | "gif"): Promise<LcdFile | null>
      lcdHistory(): Promise<LcdEntry[]>
      auto(
        enabled?: boolean,
        profile?: "silenzioso" | "bilanciato" | "prestazioni",
      ): Promise<{ enabled: boolean; profile: string; temp: number | null; duty: { fan: number; pump: number } | null }>
    }
  }
}

const POLL_MS = 2000
const WINDOW_S = 120
const MAX_POINTS = 90
const whole = (v?: number) => (v === undefined ? "–" : String(Math.round(v)))
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
// valori di --primary e --destructive: <input type="color"> accetta solo hex
const LIVE_COLOR = "#B6F23A"
const ERROR_COLOR = "#F87171"
const isHex = (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)
const focusRing = "outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
const mono = "font-mono tabular-nums"

const SECTIONS = [
  { id: "panoramica", label: "sec.overview", short: "sec.overview.short", icon: LayoutDashboard },
  { id: "ventole", label: "sec.fans", short: "sec.fans.short", icon: Fan },
  { id: "auto", label: "sec.auto", short: "sec.auto.short", icon: Activity },
  { id: "lcd", label: "sec.lcd", short: "sec.lcd.short", icon: Monitor },
  { id: "impostazioni", label: "sec.settings", short: "sec.settings.short", icon: Settings },
] as const
type Section = (typeof SECTIONS)[number]["id"]

function useStored<T>(key: string, initial: T, valid: (v: unknown) => boolean = (v) => typeof v === typeof initial) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null")
      return valid(saved) ? saved : initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // storage pieno o bloccato: il valore resta valido per la sessione
    }
  }, [key, value])
  return [value, setValue] as const
}

function read(device: Device | undefined, key: string) {
  const value = device?.status.find((s) => s.key === key)?.value
  return typeof value === "number" ? value : undefined
}

export default function App() {
  const reduced = useReducedMotion() ?? false
  const [section, setSection] = useState<Section>("panoramica")
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [updated, setUpdated] = useState<Date | null>(null)
  const [history, setHistory] = useState<{ time: number; value: number }[]>([])
  const [cpu, setCpu] = useState<number | null>(null)
  const [liveColor, setLiveColor] = useStored("opennzxt.colore.diretta", LIVE_COLOR, isHex)
  const [errorColor, setErrorColor] = useStored("opennzxt.colore.errore", ERROR_COLOR, isHex)
  const [liquidCompact, setLiquidCompact] = useStored("opennzxt.compatto.liquido", false)
  const [cpuCompact, setCpuCompact] = useStored("opennzxt.compatto.cpu", false)
  // null = mai scelta: si apre la finestra di scelta in inglese
  const [lang, setLang] = useStored<Lang | null>("opennzxt.lang", null, isLang)
  const i18n = useMemo(() => makeI18n(lang ?? "en"), [lang])
  const { t, clock, stamp, deg1, err } = i18n
  useEffect(() => {
    document.documentElement.lang = lang ?? "en"
  }, [lang])
  // file scelti per il display: qui e non in LcdPanel, così l'anteprima resta per tutta la sessione
  const [files, setFiles] = useState<LcdFiles>({})
  // min/max di sessione qui e non in Overview: cambiando sezione Overview si smonta
  const [cpuRange, setCpuRange] = useState<{ min: number; max: number } | null>(null)
  useEffect(() => {
    if (cpu !== null) setCpuRange((r) => (r ? { min: Math.min(r.min, cpu), max: Math.max(r.max, cpu) } : { min: cpu, max: cpu }))
  }, [cpu])

  useEffect(() => {
    let stop = false
    let timer: number | undefined
    const poll = async () => {
      window.nzxt.cpu().then(
        (c) => stop || setCpu(c.temp),
        () => stop || setCpu(null),
      )
      try {
        const list = await window.nzxt.status()
        if (stop) return
        setDevices(list)
        setError(null)
        setUpdated(new Date())
        const temp = read(list[0], "Liquid temperature")
        if (temp !== undefined) setHistory((h) => [...h, { time: Date.now() / 1000, value: temp }].slice(-MAX_POINTS))
      } catch (e) {
        if (stop) return
        setError(errorText(e))
      }
      timer = window.setTimeout(poll, POLL_MS)
    }
    poll()
    return () => {
      stop = true
      window.clearTimeout(timer)
    }
  }, [])

  const device = devices?.[0]
  const missing = devices?.length === 0 || !!error?.startsWith("Nessun dissipatore")

  // le sezioni che parlano col dissipatore mostrano questo avviso finché non c'è un dispositivo
  let notice: ReactNode = null
  if (missing) {
    notice = (
      <Notice icon={Unplug} title={t("notice.missing")}>
        {t("notice.missingBody")}
      </Notice>
    )
  } else if (!device && error) {
    notice = (
      <Notice alert icon={TriangleAlert} title={t("notice.error")}>
        {err(error)}
        <br />
        {t("notice.retry")}
      </Notice>
    )
  } else if (!device) {
    notice = (
      <p role="status" className="flex items-center justify-center gap-2 py-24 text-muted-foreground">
        <LoaderCircle aria-hidden="true" className="size-5 animate-spin" />
        {t("notice.connecting")}
      </p>
    )
  }

  let content: ReactNode
  if (section === "auto") {
    content = <AutoPanel />
  } else if (section === "impostazioni") {
    content = (
      <SettingsPanel
        liveColor={liveColor}
        setLiveColor={setLiveColor}
        errorColor={errorColor}
        setErrorColor={setErrorColor}
        liquidCompact={liquidCompact}
        setLiquidCompact={setLiquidCompact}
        cpuCompact={cpuCompact}
        setCpuCompact={setCpuCompact}
      />
    )
  } else if (notice || !device) {
    content = notice
  } else if (section === "panoramica") {
    content = (
      <Overview device={device} cpu={cpu} cpuRange={cpuRange} stale={!!error} history={history} reduced={reduced} liquidCompact={liquidCompact} cpuCompact={cpuCompact} />
    )
  } else if (section === "ventole") {
    content = <FanPumpPanel device={device} />
  } else {
    content = <LcdPanel files={files} setFiles={setFiles} />
  }

  const current = SECTIONS.find((s) => s.id === section)!
  const liquid = read(device, "Liquid temperature")

  return (
    <I18nContext.Provider value={i18n}>
    <MotionConfig reducedMotion="user">
      {/* inert finché la lingua non è scelta: il focus resta nella finestra */}
      <div className="min-h-dvh md:flex" inert={lang === null}>
        <aside className="border-b bg-card md:sticky md:top-0 md:flex md:h-dvh md:w-60 md:shrink-0 md:flex-col md:border-r md:border-b-0">
          <div className="flex items-center gap-3 px-4 py-3 md:px-5 md:pt-6 md:pb-6">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background">
              <img src="./logo.svg" alt="" className="size-5.5" />
            </span>
            <div className="min-w-0">
              <p className="font-semibold tracking-tight">OpenNZXT</p>
              <p className="truncate text-xs text-muted-foreground">{t("app.subtitle")}</p>
            </div>
          </div>
          <p className="hidden px-5 pb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase md:block">{t("nav.menu")}</p>
          <nav aria-label={t("nav.sections")} className="fixed inset-x-0 bottom-0 z-20 border-t bg-card pb-[env(safe-area-inset-bottom)] md:static md:border-t-0 md:px-3 md:pb-0">
            <ul className="grid grid-cols-5 md:flex md:flex-col md:gap-1">
              {SECTIONS.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-current={section === s.id ? "page" : undefined}
                    onClick={() => setSection(s.id)}
                    className={cn(
                      "group relative flex min-h-14 w-full cursor-pointer flex-col items-center justify-center gap-0.5 px-1 text-xs text-muted-foreground transition-colors duration-200 hover:text-foreground focus-visible:ring-inset aria-[current=page]:font-medium aria-[current=page]:text-foreground md:min-h-11 md:flex-row md:justify-start md:gap-3 md:rounded-lg md:px-3 md:text-sm md:hover:bg-muted md:aria-[current=page]:bg-primary/10 md:aria-[current=page]:text-primary",
                      focusRing,
                    )}
                  >
                    {/* riga lime della voce attiva: in alto sulla barra mobile, a sinistra nella sidebar */}
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-4 top-0 hidden h-0.5 rounded-full bg-primary group-aria-[current=page]:block md:inset-x-auto md:inset-y-2.5 md:left-0 md:h-auto md:w-1"
                    />
                    <s.icon aria-hidden="true" className="size-5 group-aria-[current=page]:text-primary md:size-4.5" />
                    {/* display:none toglie il testo nascosto anche dal nome accessibile */}
                    <span className="md:hidden">{t(s.short)}</span>
                    <span className="hidden md:inline">{t(s.label)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <div className="px-4 pb-3 md:mt-auto md:px-3 md:pb-0">
            <label htmlFor="lang" className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Languages aria-hidden="true" className="size-3.5" />
              {t("lang.label")}
            </label>
            <select
              id="lang"
              value={lang ?? "en"}
              onChange={(e) => setLang(e.target.value as Lang)}
              className={cn("h-9 w-full cursor-pointer rounded-lg border border-input bg-background px-2 text-sm", focusRing)}
            >
              {LANGS.map((l) => (
                <option key={l.id} value={l.id} lang={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          <DeviceBadge device={device} missing={missing} error={error} />
        </aside>
        <main className="min-w-0 flex-1 pb-28 md:pb-12">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3 md:sticky md:top-0 md:z-10 md:bg-background md:px-8">
            <p className="text-sm text-muted-foreground">
              {t("top.updated")} <span className={cn(mono, "text-foreground")}>{updated ? stamp.format(updated) : "–"}</span>
            </p>
            <ul aria-label={t("top.quick")} className="flex flex-wrap gap-2">
              {device && updated && !missing && (
                <TopChip>
                  <span aria-hidden="true" style={{ "--state": error ? errorColor : liveColor } as CSSProperties} className="size-2 rounded-full bg-(--state)" />
                  {error ? t("state.stale") : t("state.live")} · <Clock aria-hidden="true" className="size-3.5" />
                  <span className={mono}>{clock.format(updated)}</span>
                </TopChip>
              )}
              <TopChip>
                <Cpu aria-hidden="true" className="size-3.5 text-primary" />
                CPU <span className={cn(mono, "text-foreground")}>{deg1(cpu)}</span> °C
              </TopChip>
              {device && (
                <TopChip>
                  <Droplets aria-hidden="true" className="size-3.5 text-primary" />
                  {t("liquid")} <span className={cn(mono, "text-foreground")}>{deg1(liquid)}</span> °C
                </TopChip>
              )}
            </ul>
          </div>
          <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 pt-6 md:px-8">
            <h1 className="flex items-center gap-3 text-xl font-semibold tracking-tight">
              <current.icon aria-hidden="true" className="size-5 text-primary" />
              {t(current.label)}
            </h1>
            {device && error && !missing && (
              <p role="alert" style={{ "--state": errorColor } as CSSProperties} className="flex items-center gap-2 text-sm text-(--state)">
                <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
                {err(error)}
              </p>
            )}
            {content}
          </div>
        </main>
      </div>
      {lang === null && <LanguageDialog onPick={setLang} />}
    </MotionConfig>
    </I18nContext.Provider>
  )
}

// prima apertura: sempre in inglese, ogni lingua scritta nella propria lingua
function LanguageDialog({ onPick }: { onPick: (lang: Lang) => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="lang-title" lang="en" className="w-full max-w-sm rounded-xl border bg-card p-5 text-card-foreground">
        <h2 id="lang-title" className="flex items-center gap-2 text-lg font-semibold">
          <Languages aria-hidden="true" className="size-5 text-primary" />
          Select language
        </h2>
        <ul className="mt-4 grid grid-cols-2 gap-2">
          {LANGS.map((l, i) => (
            <li key={l.id}>
              <Button type="button" variant="outline" lang={l.id} autoFocus={i === 0} className="w-full" onClick={() => onPick(l.id)}>
                {l.name}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function TopChip({ children }: { children: ReactNode }) {
  return <li className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground">{children}</li>
}

function Notice({ icon: Icon, title, alert, children }: { icon: LucideIcon; title: string; alert?: boolean; children: ReactNode }) {
  return (
    <section role={alert ? "alert" : "status"} className="rounded-xl border bg-card px-6 py-20 text-center">
      <span className={cn("mx-auto grid size-14 place-items-center rounded-xl bg-muted", alert ? "text-destructive" : "text-muted-foreground")}>
        <Icon aria-hidden="true" className="size-7" />
      </span>
      <h2 className="mt-4 text-xl font-semibold">{title}</h2>
      <p className="mt-2 text-sm text-muted-foreground">{children}</p>
    </section>
  )
}

function Card({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <section aria-label={label} className={cn("min-w-0 rounded-xl border bg-card p-4 text-card-foreground sm:p-5", className)}>
      {children}
    </section>
  )
}

// giro = 300/rpm s (1/5 della velocità reale), minimo 0.25 s da 1200 rpm in su: oltre sarebbe stroboscopico.
// L'angolo avanza a ogni frame, quindi un nuovo rpm cambia solo la velocità senza scatti.
function SpinIcon({ icon: Icon, rpm, className }: { icon: LucideIcon; rpm: number; className?: string }) {
  const reduced = useReducedMotion()
  const rotate = useMotionValue(0)
  useAnimationFrame((_, delta) => {
    if (!reduced && Number.isFinite(rpm) && rpm > 0) rotate.set((rotate.get() + (Math.min(1.2 * rpm, 1440) * delta) / 1000) % 360)
  })
  return (
    <motion.span aria-hidden="true" className="inline-flex" style={{ rotate }}>
      <Icon aria-hidden="true" className={className} />
    </motion.span>
  )
}

// rpm: se presente l'icona gira (vedi SpinIcon)
function IconBox({ icon: Icon, className, rpm }: { icon: LucideIcon; className?: string; rpm?: number }) {
  return (
    <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary", className)}>
      {rpm === undefined ? <Icon aria-hidden="true" className="size-4" /> : <SpinIcon icon={Icon} rpm={rpm} className="size-4" />}
    </span>
  )
}

function Title({ icon, children, rpm }: { icon: LucideIcon; children: ReactNode; rpm?: number }) {
  return (
    <h2 className="flex items-center gap-3 text-base font-semibold">
      <IconBox icon={icon} rpm={rpm} />
      {children}
    </h2>
  )
}

// badge di stato: il testo accompagna sempre il colore
function Badge({ tone, children }: { tone: "on" | "off" | "alert"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
        tone === "on" && "bg-primary/15 text-primary",
        tone === "off" && "bg-muted text-muted-foreground",
        tone === "alert" && "bg-destructive/15 text-destructive",
      )}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  )
}

// tabella compatta: prima colonna etichetta, seconda valore mono
function Rows({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="divide-y text-sm">
      {rows.map(([k, v], i) => (
        <div key={i} className="flex min-h-9 items-center justify-between gap-3 py-1.5">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className={cn(mono, "min-w-0 text-right break-all")}>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

// accordion nativo: tastiera e aria gratis da <details>/<summary>
function Fold({ icon, rpm, title, badge, value, open, children }: { icon: LucideIcon; rpm?: number; title: string; badge?: ReactNode; value?: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group/fold border-b last:border-b-0">
      <summary className={cn("flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-lg py-2 [&::-webkit-details-marker]:hidden", focusRing)}>
        <IconBox icon={icon} rpm={rpm} />
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        {badge}
        {value !== undefined && <span className={cn(mono, "hidden text-sm sm:inline")}>{value}</span>}
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open/fold:rotate-180" />
      </summary>
      <div className="pb-3 sm:pl-11">{children}</div>
    </details>
  )
}

// liquidctl status del Kraken Z3 non espone firmware né seriale: si mostrano solo se presenti
const deviceInfo = (device?: Device) => device?.status.filter((s) => /firmware|serial/i.test(s.key)) ?? []

function DeviceBadge({ device, missing, error }: { device?: Device; missing: boolean; error: string | null }) {
  const { t } = useI18n()
  const [text, tone] = missing
    ? (["state.disconnected", "off"] as const)
    : device && error
      ? (["state.stale", "alert"] as const)
      : device
        ? (["state.connected", "on"] as const)
        : (["state.connecting", "off"] as const)
  return (
    <section aria-label={t("device.detected")} className="m-3 hidden rounded-xl border bg-background p-3 md:block">
      <div className="flex items-center gap-3">
        <IconBox icon={missing ? Unplug : Fan} className={cn(missing && "bg-muted text-muted-foreground")} />
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{missing ? t("device.label") : t("device.detected")}</p>
          <p className="truncate text-sm font-medium">{missing ? t("notice.missing") : (device?.description ?? "–")}</p>
        </div>
      </div>
      <div className="mt-3">
        <Badge tone={tone}>{t(text)}</Badge>
      </div>
      {deviceInfo(device).map((s) => (
        <p key={s.key} className="mt-1 truncate font-mono text-xs text-muted-foreground">
          {s.key}: {String(s.value)}
        </p>
      ))}
    </section>
  )
}

// livelli CPU: >70 calda, >80 molto calda, >=90 pericolo (sotto i 70 colore normale)
const cpuHeat = (t: number | null) =>
  t === null || t <= 70
    ? null
    : t >= 90
      ? { label: "heat.danger" as const, text: "text-destructive", bg: "bg-destructive" }
      : t > 80
        ? { label: "heat.veryHot" as const, text: "text-caution", bg: "bg-caution" }
        : { label: "heat.hot" as const, text: "text-warning", bg: "bg-warning" }
// shortcut: scala fissa 20–100 °C per la CPU e 20–60 °C per il liquido; renderle configurabili se servono
const pct = (v: number | undefined | null, lo: number, hi: number) => (v == null ? 0 : Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100)))

// barra segmentata verticale tipo VU-meter: 10 segmenti dal basso
function Meter({ level, color = "bg-primary" }: { level: number; color?: string }) {
  const lit = Math.round(level / 10)
  return (
    <div aria-hidden="true" className="flex h-24 w-2.5 shrink-0 flex-col-reverse gap-0.5">
      {Array.from({ length: 10 }, (_, i) => (
        <span key={i} className={cn("flex-1 rounded-xs transition-colors duration-200", i < lit ? color : "bg-muted")} />
      ))}
    </div>
  )
}

type KpiProps = { icon: LucideIcon; rpm?: number; label: string; value: string; unit: string; detail?: ReactNode; level: number; warn?: string; tone?: { text: string; bg: string } | null; note?: ReactNode; compact?: boolean }

function Kpi({ icon, rpm, label, value, unit, detail, level, warn, tone, note, compact }: KpiProps) {
  return (
    <Card label={label} className="flex gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-2 text-sm text-muted-foreground">
          <IconBox icon={icon} rpm={rpm} className="size-7" />
          {label}
        </h2>
        <p className={cn(mono, "mt-3 font-semibold tracking-tight", compact ? "text-xl" : "text-3xl")}>
          {value}
          <span className="ml-1 text-sm font-normal text-muted-foreground">{unit}</span>
        </p>
        <p className={cn(mono, "mt-1 min-h-4 text-xs text-muted-foreground")}>{detail}</p>
        {warn && (
          <p className={cn("mt-2 flex items-center gap-1.5 text-xs font-medium", tone?.text ?? "text-destructive")}>
            <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
            {warn}
          </p>
        )}
        {note}
      </div>
      <Meter level={level} color={tone?.bg ?? (warn ? "bg-destructive" : undefined)} />
    </Card>
  )
}

type OverviewProps = {
  device: Device
  cpu: number | null
  cpuRange: { min: number; max: number } | null
  stale: boolean
  history: { time: number; value: number }[]
  reduced: boolean
  liquidCompact: boolean
  cpuCompact: boolean
}

function Overview({ device, cpu, cpuRange, stale, history, reduced, liquidCompact, cpuCompact }: OverviewProps) {
  const temp = read(device, "Liquid temperature")
  const last = history.at(-1)
  const fan = read(device, "Fan speed")
  const pump = read(device, "Pump speed")
  const heat = cpuHeat(cpu)
  const { t, deg1, oneDecimal, clock } = useI18n()
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-6">
        <Card label={t("device.detected")} className="flex items-center gap-4 sm:col-span-2">
          <AioCooler deg={0} className="size-24 shrink-0 sm:size-28" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("device.label")}</p>
            <p className="mt-0.5 truncate text-lg font-semibold">{device.description}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Badge tone={stale ? "alert" : "on"}>{stale ? t("state.stale") : t("state.connected")}</Badge>
              <span className="inline-flex items-center gap-1.5">
                <Usb aria-hidden="true" className="size-4" />
                USB
              </span>
            </div>
            {deviceInfo(device).map((s) => (
              <p key={s.key} className="mt-1 truncate font-mono text-xs text-muted-foreground">
                {s.key}: {String(s.value)}
              </p>
            ))}
          </div>
        </Card>
        <Kpi
          icon={Cpu}
          label="CPU"
          value={deg1(cpu)}
          unit="°C"
          compact={cpuCompact}
          level={pct(cpu, 20, 100)}
          detail={cpuRange ? t("cpu.range", { min: deg1(cpuRange.min), max: deg1(cpuRange.max) }) : cpu === null ? t("cpu.unavailable") : undefined}
          warn={heat ? t(heat.label) : undefined}
          tone={heat}
          note={
            heat?.label === "heat.danger" ? (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {t("heat.dangerNote")}
              </p>
            ) : heat?.label === "heat.veryHot" ? (
              <p className="mt-2 text-xs text-caution">{t("heat.veryHotNote")}</p>
            ) : undefined
          }
        />
        <Kpi icon={Droplets} label={t("liquid")} value={deg1(temp)} unit="°C" compact={liquidCompact} level={pct(temp, 20, 60)} detail={t("temperature")} />
        <Kpi
          icon={Gauge}
          label={t("pump")}
          value={whole(pump)}
          unit="rpm"
          level={pct(read(device, "Pump duty"), 0, 100)}
          detail={t("duty.detail", { n: whole(read(device, "Pump duty")) })}
          // la pompa ferma è l'unica anomalia certa: le ventole a 0 rpm sono ammesse (minimo 0%)
          warn={pump === 0 ? t("pump.stoppedWarn") : undefined}
        />
        <Kpi icon={Fan} rpm={fan ?? 0} label={t("fans")} value={whole(fan)} unit="rpm" level={pct(read(device, "Fan duty"), 0, 100)} detail={t("duty.detail", { n: whole(read(device, "Fan duty")) })} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card label={t("chart.title")}>
          <Title icon={Droplets}>{t("chart.title")}</Title>
          <figure className="mt-4 min-w-0 rounded-xl border p-3">
            <figcaption className="sr-only">{t("chart.caption")}</figcaption>
            {/* con riduzione del movimento il grafico non scorre: si ridisegna a ogni campione */}
            <LiveLineChart
              key={reduced ? last?.time : "live"}
              data={history}
              value={temp ?? last?.value ?? 0}
              window={WINDOW_S}
              numXTicks={3}
              paused={reduced}
              lerpSpeed={reduced ? 1 : undefined}
              margin={{ left: 52, right: 40 }}
              style={{ height: 200 }}
            >
              <LiveLine dataKey="value" badge={false} pulse={false} />
              <LiveYAxis formatValue={(v) => `${oneDecimal.format(v)}°`} />
              <LiveXAxis numTicks={3} formatTime={clock.format} />
            </LiveLineChart>
          </figure>
        </Card>
        <Card label={t("comp.title")}>
          <Title icon={ListTree}>{t("comp.title")}</Title>
          <div className="mt-2">
            <Fold icon={Fan} rpm={fan ?? 0} title={t("fans")} badge={<Badge tone={fan ? "on" : "off"}>{fan ? t("comp.fansOn") : t("comp.fansOff")}</Badge>} value={`${whole(fan)} rpm`} open>
              <Rows rows={[[t("speed"), `${whole(fan)} rpm`], [t("duty"), `${whole(read(device, "Fan duty"))}%`]]} />
            </Fold>
            <Fold icon={Gauge} title={t("pump")} badge={pump === 0 ? <Badge tone="alert">{t("comp.pumpOff")}</Badge> : <Badge tone={pump ? "on" : "off"}>{pump ? t("comp.pumpOn") : t("comp.unreadable")}</Badge>} value={`${whole(pump)} rpm`}>
              <Rows rows={[[t("speed"), `${whole(pump)} rpm`], [t("duty"), `${whole(read(device, "Pump duty"))}%`]]} />
            </Fold>
            <Fold icon={ListTree} title={t("comp.all")}>
              <Rows rows={device.status.map((s) => [s.key, `${String(s.value)} ${s.unit}`.trim()])} />
            </Fold>
          </div>
        </Card>
      </div>
    </>
  )
}

function FanPumpPanel({ device }: { device: Device }) {
  const { t } = useI18n()
  return (
    <>
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
        {t("manual.warning")}
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <DutyControl channel="fan" label={t("fans")} icon={Fan} min={0} current={read(device, "Fan duty")} speed={read(device, "Fan speed")} />
        </Card>
        <Card>
          <DutyControl channel="pump" label={t("pump")} icon={Cog} min={20} current={read(device, "Pump duty")} speed={read(device, "Pump speed")} />
        </Card>
      </div>
    </>
  )
}

function DutyControl({ channel, label, icon, min, current, speed }: { channel: Channel; label: string; icon: LucideIcon; min: number; current?: number; speed?: number }) {
  const [picked, setPicked] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const duty = picked ?? Math.max(min, Math.round(current ?? min))
  const { t, err } = useI18n()

  // niente disabled durante l'invio: un bottone disabilitato perde il focus da tastiera
  async function apply() {
    if (busy) return
    setBusy(true)
    setResult(null)
    try {
      await window.nzxt.set(channel, duty)
      setResult({ ok: true, text: t("duty.applied", { n: duty }) })
    } catch (e) {
      setResult({ ok: false, text: err(errorText(e)) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <Title icon={icon} rpm={speed ?? 0}>
          {label}
        </Title>
        <Badge tone={speed ? "on" : "off"}>{speed ? t("duty.on") : t("duty.off")}</Badge>
      </div>
      <div className="mt-4 flex items-end justify-between gap-3">
        <span className="text-sm text-muted-foreground">{t("duty.new")}</span>
        <span className={cn(mono, "text-4xl font-semibold tracking-tight text-primary")}>{duty}%</span>
      </div>
      <Slider className="mt-4" aria-label={t("duty.aria", { label })} min={min} max={100} step={1} value={[duty]} onValueChange={([v]) => setPicked(v)} />
      <div className="mt-4">
        <Rows rows={[[t("duty.current"), `${whole(current)}%`], [t("speed"), `${whole(speed)} rpm`], ...(min > 0 ? ([[t("duty.min"), `${min}%`]] as [string, string][]) : [])]} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={apply} aria-busy={busy}>
          {busy ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Play aria-hidden="true" />}
          {busy ? t("sending") : t("apply")}
        </Button>
        <p role="status" className={cn("text-sm", result?.ok === false ? "text-destructive" : "text-muted-foreground")}>
          {result?.text}
        </p>
      </div>
    </div>
  )
}

// gli id sono i valori del backend; testi in i18n come profile.<id> e profile.<id>.hint
const PROFILES = [{ id: "silenzioso" }, { id: "bilanciato" }, { id: "prestazioni" }] as const
type Profile = (typeof PROFILES)[number]["id"]
type AutoState = Awaited<ReturnType<Window["nzxt"]["auto"]>>

function AutoPanel() {
  const [state, setState] = useState<AutoState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { t, err, oneDecimal } = useI18n()

  // senza argomenti legge soltanto lo stato: niente cambia finché l'utente non agisce
  async function call(enabled?: boolean, profile?: Profile) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      if (typeof window.nzxt.auto !== "function") throw new Error(t("auto.unsupported"))
      setState(enabled === undefined ? await window.nzxt.auto() : await window.nzxt.auto(enabled, profile))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    call() // sola lettura al montaggio
    // il primo tick del backend arriva dopo l'apertura: rileggo lo stato (sola lettura) senza toccare busy/error
    const id = setInterval(() => {
      window.nzxt.auto().then(setState, () => {})
    }, 2000)
    return () => clearInterval(id)
  }, [])

  const profile = PROFILES.find((p) => p.id === state?.profile) ?? PROFILES[1]

  return (
    <>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <IconBox icon={WandSparkles} className={cn("size-11 rounded-xl", !state?.enabled && "bg-muted text-muted-foreground")} />
            <div>
              <p className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                {t("sec.auto")}
                {state ? (
                  <Badge tone={state.enabled ? "on" : "off"}>{state.enabled ? t("auto.on") : t("auto.off")}</Badge>
                ) : (
                  <Badge tone={error ? "alert" : "off"}>{error ? t("auto.unavailable") : t("auto.reading")}</Badge>
                )}
              </p>
              <p className="mt-0.5 text-sm text-muted-foreground">{t("auto.desc")}</p>
            </div>
          </div>
          {state && <Switch checked={state.enabled} label={t("sec.auto")} onClick={() => call(!state.enabled, profile.id)} />}
        </div>
        {state?.enabled && (
          <div className="mt-4 rounded-xl border bg-background px-4 py-1">
            <Rows
              rows={[
                ["CPU", state.temp === null ? t("auto.cpuUnreadable") : `${oneDecimal.format(state.temp)} °C`],
                [t("fans"), state.duty ? `${state.duty.fan}%` : "–"],
                [t("pump"), state.duty ? `${state.duty.pump}%` : "–"],
              ]}
            />
          </div>
        )}
      </Card>
      {state && (
        <Card>
          <Title icon={SlidersHorizontal}>{t("auto.profile")}</Title>
          <div role="group" aria-label={t("auto.profileGroup")} className="mt-4 grid gap-3 lg:grid-cols-3">
            {PROFILES.map((p) => {
              const on = p.id === profile.id
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => call(state.enabled, p.id)}
                  className={cn(
                    "flex min-h-14 w-full cursor-pointer items-start gap-3 rounded-xl border bg-background p-4 text-left transition-colors duration-200 hover:bg-muted",
                    on ? "border-primary bg-primary/10 hover:bg-primary/15" : "",
                    focusRing,
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-foreground">{t(`profile.${p.id}`)}</span>
                    <span className="block text-sm text-muted-foreground">{t(`profile.${p.id}.hint`)}</span>
                  </span>
                  {on && <Check aria-hidden="true" className="size-4 shrink-0 text-primary" />}
                </button>
              )
            })}
          </div>
        </Card>
      )}
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">{t("auto.fallback")}</p>
        <p role="status" className="text-sm text-muted-foreground">
          {busy && state ? t("sending") : ""}
        </p>
        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">{err(error)}</span>
            <Button variant="outline" onClick={() => call()}>
              <RotateCcw aria-hidden="true" />
              {t("retry")}
            </Button>
          </div>
        )}
      </div>
    </>
  )
}

function Switch({ checked, label, onClick }: { checked: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onClick}
      className={cn("inline-flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 text-left text-sm", focusRing)}
    >
      <span
        aria-hidden="true"
        className={cn("relative h-6 w-11 shrink-0 rounded-full border transition-colors duration-200", checked ? "border-primary bg-primary" : "border-input bg-muted")}
      >
        <span
          className={cn(
            "absolute top-0.5 left-0.5 size-4.5 rounded-full transition-transform duration-200",
            checked ? "translate-x-5 bg-primary-foreground" : "bg-foreground",
          )}
        />
      </span>
      {label}
    </button>
  )
}

// etichette in i18n come lcd.mode.<id>
const LCD_TABS = [
  { id: "liquid", icon: Droplets },
  { id: "static", icon: ImageIcon },
  { id: "gif", icon: Film },
  { id: "brightness", icon: Sun },
] as const
const LCD_UNITS: Partial<Record<LcdMode, string>> = { brightness: "%", orientation: "°" }
const ORIENTATIONS = [0, 90, 180, 270]
// per immagine e GIF basta il nome del file, non il percorso intero
const lcdValue = (mode: LcdMode, value: string | null) => (value === null ? "–" : `${value.split(/[\\/]/).pop()}${LCD_UNITS[mode] ?? ""}`)
const describeLcd = (t: I18n["t"], mode: LcdMode, value: string | null) =>
  value === null ? t(`lcd.mode.${mode}`) : `${t(`lcd.mode.${mode}`)} ${lcdValue(mode, value)}`
// datetime('now') di SQLite è UTC senza fuso
const utc = (ts: string) => new Date(`${ts.replace(" ", "T")}Z`)

function Stamp({ ts }: { ts: string }) {
  const { stamp } = useI18n()
  return (
    <time dateTime={`${ts.replace(" ", "T")}Z`} className={cn(mono, "text-muted-foreground")}>
      {stamp.format(utc(ts))}
    </time>
  )
}

type LcdSource = "lcd" | "orient"

function LcdPanel({ files, setFiles }: { files: LcdFiles; setFiles: (f: (prev: LcdFiles) => LcdFiles) => void }) {
  const [tab, setTab] = useState<(typeof LCD_TABS)[number]["id"]>("liquid")
  const [brightness, setBrightness] = useState(100)
  // null = nessuna scelta dell'utente: si mostra l'ultimo orientamento dello storico
  const [picked, setPicked] = useState<number | null>(null)
  // da quale card parte l'invio: stato ed esito compaiono vicino al bottone premuto
  const [busy, setBusy] = useState<LcdSource | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string; src: LcdSource } | null>(null)
  const [log, setLog] = useState<LcdEntry[] | null>(null)
  const [logError, setLogError] = useState<string | null>(null)
  const { t, err } = useI18n()

  async function loadLog() {
    try {
      setLog(await window.nzxt.lcdHistory())
      setLogError(null)
    } catch (e) {
      setLogError(errorText(e))
    }
  }
  useEffect(() => void loadLog(), [])

  // niente disabled durante l'invio, come in DutyControl; ogni scrittura parte solo da un clic
  async function send(mode: LcdMode, value: number | string | undefined, done: string, src: LcdSource = "lcd") {
    if (busy) return
    setBusy(src)
    setResult(null)
    try {
      await window.nzxt.lcd(mode, value)
      setResult({ ok: true, text: done, src })
      void loadLog()
    } catch (e) {
      setResult({ ok: false, text: err(errorText(e)), src })
    } finally {
      setBusy(null)
    }
  }

  async function pick(kind: "static" | "gif") {
    setResult(null)
    try {
      const file = await window.nzxt.pickLcdFile(kind)
      if (file) setFiles((f) => ({ ...f, [kind]: file }))
    } catch (e) {
      setResult({ ok: false, text: err(errorText(e)), src: "lcd" })
    }
  }

  // shortcut: lcdHistory restituisce solo le ultime 20 righe; una voce più vecchia non compare qui, alzare il LIMIT in main.js se serve
  const lastContent = log?.find((e) => e.mode === "liquid" || e.mode === "static" || e.mode === "gif")
  const lastBrightness = log?.find((e) => e.mode === "brightness")
  const lastOrientEntry = log?.find((e) => e.mode === "orientation")
  const lastOrientation = ORIENTATIONS.find((o) => o === Number(lastOrientEntry?.value ?? NaN))
  const shown = picked ?? lastOrientation ?? 0
  const sessionFile = lastContent?.mode === "static" || lastContent?.mode === "gif" ? files[lastContent.mode] : undefined
  const preview = sessionFile?.path === lastContent?.value ? sessionFile : undefined

  const outcome = (src: LcdSource) => (
    <>
      <p role="status" className="text-sm text-muted-foreground">
        {busy === src ? t("lcd.sending") : result?.src === src && result.ok && result.text}
      </p>
      <p role="alert" className="text-sm text-destructive">
        {result?.src === src && !result.ok && result.text}
      </p>
    </>
  )
  const busyIcon = busy === "lcd" ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Play aria-hidden="true" />

  let content: ReactNode
  if (tab === "liquid") {
    content = (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted-foreground">{t("lcd.liquidDesc")}</p>
        <Button onClick={() => send("liquid", undefined, t("lcd.liquidDone"))} aria-busy={busy === "lcd"}>
          {busyIcon}
          {t("apply")}
        </Button>
      </div>
    )
  } else if (tab === "brightness") {
    content = (
      <div className="max-w-md">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-medium">{t("lcd.mode.brightness")}</span>
          <span className={cn(mono, "text-2xl font-semibold text-primary")}>{brightness}%</span>
        </div>
        <Slider className="mt-3" aria-label={t("lcd.brightnessAria")} min={0} max={100} step={1} value={[brightness]} onValueChange={([v]) => setBrightness(v)} />
        <Button className="mt-4" onClick={() => send("brightness", brightness, t("lcd.brightnessDone", { n: brightness }))} aria-busy={busy === "lcd"}>
          {busyIcon}
          {t("lcd.applyBrightness")}
        </Button>
      </div>
    )
  } else {
    const kind = tab
    const file = files[kind]
    content = (
      <div className="flex flex-wrap items-center gap-6">
        <div className="grid size-28 shrink-0 place-items-center overflow-hidden rounded-full border-4 border-muted bg-background text-muted-foreground">
          {file ? <img src={file.preview} alt={t("lcd.preview", { name: file.name })} className="size-full object-cover" /> : <ImageIcon aria-hidden="true" className="size-8" />}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => pick(kind)}>
              <Upload aria-hidden="true" />
              {t("lcd.upload")}
            </Button>
            <span className="min-w-0 text-sm break-all">{file?.name ?? t("lcd.noFile")}</span>
          </div>
          <p className="text-sm text-muted-foreground">
            {kind === "gif" ? t("lcd.gifFormats") : t("lcd.imageFormats")} · {t("lcd.maxSize")}
          </p>
          <div>
            <Button
              onClick={() => (file ? send(kind, file.path, t("lcd.fileDone", { name: file.name })) : setResult({ ok: false, text: t("lcd.pickFirst"), src: "lcd" }))}
              aria-busy={busy === "lcd"}
            >
              {busyIcon}
              {t("apply")}
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card label={t("lcd.now")}>
          <Title icon={MonitorCheck}>{t("lcd.now")}</Title>
          {log === null && !logError && (
            <p role="status" className="mt-4 text-sm text-muted-foreground">
              {t("loading")}
            </p>
          )}
          {log && !lastContent && !lastBrightness && !lastOrientEntry && (
            <div className="mt-4 flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-10 text-center">
              <Monitor aria-hidden="true" className="size-6 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">{t("lcd.none")}</p>
            </div>
          )}
          {log && (lastContent || lastBrightness || lastOrientEntry) && (
            <div className="mt-4 flex flex-wrap items-start gap-4">
              <div className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-full border-4 border-muted bg-background text-muted-foreground">
                {preview ? (
                  <img src={preview.preview} alt={t("lcd.preview", { name: preview.name })} className="size-full object-cover" />
                ) : lastContent?.mode === "liquid" ? (
                  <Droplets aria-hidden="true" className="size-7 text-primary" />
                ) : (
                  <ImageIcon aria-hidden="true" className="size-7" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <Rows
                  rows={[
                    [
                      t("lcd.content"),
                      lastContent
                        ? lastContent.mode === "liquid"
                          ? t("lcd.liquidTemp")
                          : `${t(`lcd.mode.${lastContent.mode}`)}: ${lcdValue(lastContent.mode, lastContent.value)}`
                        : t("lcd.notRecorded"),
                    ],
                    [t("lcd.mode.brightness"), lastBrightness ? lcdValue("brightness", lastBrightness.value) : t("lcd.notRecordedF")],
                    [t("lcd.mode.orientation"), lastOrientEntry ? lcdValue("orientation", lastOrientEntry.value) : t("lcd.notRecorded")],
                    [t("lcd.sent"), lastContent ? <Stamp ts={lastContent.ts} /> : "–"],
                  ]}
                />
              </div>
            </div>
          )}
          <p className="mt-4 text-xs text-muted-foreground">
            {t("lcd.disclaimer")}
          </p>
          <p role="alert" className="text-sm text-destructive">
            {logError && t("lcd.storeError", { e: err(logError) })}
          </p>
        </Card>
        <Card label={t("lcd.calibration")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Title icon={Crosshair}>{t("lcd.calibration")}</Title>
            {lastOrientation !== undefined && (
              <Badge tone={shown === lastOrientation ? "on" : "off"}>{shown === lastOrientation ? t("lcd.sent") : t("lcd.pending")}</Badge>
            )}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("lcd.calibrationDesc")}
          </p>
          <AioCooler deg={shown} className="mx-auto mt-4 size-44 sm:size-52" />
          <p className="mt-2 text-center text-sm text-muted-foreground">
            {t("lcd.rotation")} <span className={cn(mono, "text-foreground")}>{shown}°</span>
            {t("lcd.tubes", { side: t(TUBE_SIDE[shown]) })}
          </p>
          <div role="group" aria-label={t("lcd.angle")} className="mt-4 grid grid-cols-4 gap-1 rounded-xl border bg-background p-1">
            {ORIENTATIONS.map((o) => (
              <Button key={o} variant={shown === o ? "default" : "ghost"} aria-pressed={shown === o} onClick={() => setPicked(o)} className={mono}>
                {o}°
              </Button>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button onClick={() => send("orientation", shown, t("lcd.orientDone", { deg: shown }), "orient")} aria-busy={busy === "orient"}>
              {busy === "orient" ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Play aria-hidden="true" />}
              {t("lcd.applyOrientation")}
            </Button>
          </div>
          <div className="mt-2">{outcome("orient")}</div>
        </Card>
      </div>
      <Card>
        <Title icon={Monitor}>{t("lcd.display")}</Title>
        <div role="group" aria-label={t("lcd.modes")} className="mt-4 grid grid-cols-2 gap-1 rounded-xl border bg-background p-1 lg:inline-flex">
          {LCD_TABS.map((m) => (
            <Button key={m.id} variant={tab === m.id ? "default" : "ghost"} aria-pressed={tab === m.id} onClick={() => setTab(m.id)}>
              <m.icon aria-hidden="true" />
              {t(`lcd.mode.${m.id}`)}
            </Button>
          ))}
        </div>
        <div className="mt-6">{content}</div>
        <div className="mt-4">{outcome("lcd")}</div>
      </Card>
      <Card>
        <Title icon={History}>{t("lcd.history")}</Title>
        {log === null && !logError && (
          <p role="status" className="mt-4 text-sm text-muted-foreground">
            {t("loading")}
          </p>
        )}
        {log?.length === 0 && <p className="mt-4 text-sm text-muted-foreground">{t("lcd.noChanges")}</p>}
        {!!log?.length && (
          <table className="mt-4 w-full table-fixed text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th scope="col" className="w-[32%] py-2 pr-2 font-medium">{t("lcd.col.date")}</th>
                <th scope="col" className="w-[20%] py-2 pr-2 font-medium">{t("lcd.col.mode")}</th>
                <th scope="col" className="py-2 pr-2 font-medium">{t("lcd.col.value")}</th>
                <th scope="col" className="py-2 font-medium">{t("lcd.col.before")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {log.map((e) => (
                <tr key={e.id} className="align-top">
                  <td className="py-2 pr-2 text-xs sm:text-sm">
                    <Stamp ts={e.ts} />
                  </td>
                  <td className="py-2 pr-2">{t(`lcd.mode.${e.mode}`)}</td>
                  <td className={cn(mono, "py-2 pr-2 break-all")}>{lcdValue(e.mode, e.value)}</td>
                  <td className="py-2 break-all text-muted-foreground">{e.prev_mode ? describeLcd(t, e.prev_mode, e.prev_value) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p role="alert" className="text-sm text-destructive">
          {logError && t("lcd.historyError", { e: err(logError) })}
        </p>
      </Card>
    </>
  )
}

type SettingsProps = {
  liveColor: string
  setLiveColor: (v: string) => void
  errorColor: string
  setErrorColor: (v: string) => void
  liquidCompact: boolean
  setLiquidCompact: (v: boolean) => void
  cpuCompact: boolean
  setCpuCompact: (v: boolean) => void
}

function SettingsPanel(p: SettingsProps) {
  const { t } = useI18n()
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <Title icon={Palette}>{t("set.colors")}</Title>
        <p className="mt-2 text-sm text-muted-foreground">{t("set.colorsDesc")}</p>
        <div className="mt-4 flex flex-col divide-y">
          <ColorField id="colore-diretta" label={t("state.live")} value={p.liveColor} onChange={p.setLiveColor} />
          <ColorField id="colore-errore" label={t("set.error")} value={p.errorColor} onChange={p.setErrorColor} />
        </div>
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => {
            p.setLiveColor(LIVE_COLOR)
            p.setErrorColor(ERROR_COLOR)
          }}
        >
          <RotateCcw aria-hidden="true" />
          {t("set.reset")}
        </Button>
      </Card>
      <Card>
        <Title icon={LayoutDashboard}>{t("set.compact")}</Title>
        <p className="mt-2 text-sm text-muted-foreground">{t("set.compactDesc")}</p>
        <div className="mt-4 flex flex-col items-start gap-1">
          <Switch checked={p.cpuCompact} label={t("set.cpuCompact")} onClick={() => p.setCpuCompact(!p.cpuCompact)} />
          <Switch checked={p.liquidCompact} label={t("set.liquidCompact")} onClick={() => p.setLiquidCompact(!p.liquidCompact)} />
        </div>
      </Card>
    </div>
  )
}

function ColorField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 text-sm">
      <label htmlFor={id}>{label}</label>
      <span className="flex items-center gap-3">
        <span className={cn(mono, "text-xs text-muted-foreground uppercase")}>{value}</span>
        <input
          id={id}
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn("h-11 w-14 cursor-pointer rounded-md border border-input bg-transparent p-1", focusRing)}
        />
      </span>
    </div>
  )
}
