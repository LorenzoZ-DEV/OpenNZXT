import { type Key, useI18n } from "@/i18n"
import { cn } from "@/lib/utils"

// lato dei tubi visto dall'alto con il contenuto del display dritto
// shortcut: si assume che liquidctl ruoti il contenuto in senso orario e che a 0° i tubi escano a destra; da verificare sul Kraken montato
export const TUBE_SIDE: Record<number, Key> = { 0: "tube.right", 90: "tube.top", 180: "tube.left", 270: "tube.bottom" }

// Dissipatore AIO visto dall'alto: la freccia "Su" (alto del contenuto) resta ferma, blocco e tubi ruotano di -deg.
// Rotazione CSS 300 ms; con prefers-reduced-motion la regola globale di index.css la azzera.
export function AioCooler({ deg, className }: { deg: number; className?: string }) {
  const { t } = useI18n()
  return (
    <svg
      viewBox="0 0 200 200"
      role="img"
      aria-label={t("aio.aria", { deg, side: TUBE_SIDE[deg] ? t(TUBE_SIDE[deg]) : "" })}
      className={cn("block", className)}
    >
      <g
        className="transition-transform duration-300 ease-out"
        style={{ transform: `rotate(${-deg}deg)`, transformOrigin: "100px 100px", transformBox: "view-box" }}
      >
        {/* tubi e raccordi su un lato */}
        <rect x="150" y="80" width="46" height="14" rx="7" className="fill-muted stroke-input" strokeWidth="1.5" />
        <rect x="150" y="106" width="46" height="14" rx="7" className="fill-muted stroke-input" strokeWidth="1.5" />
        <rect x="156" y="76" width="18" height="22" rx="4" className="fill-card stroke-input" strokeWidth="1.5" />
        <rect x="156" y="102" width="18" height="22" rx="4" className="fill-card stroke-input" strokeWidth="1.5" />
        {/* blocco pompa con anello e display tondo */}
        <circle cx="100" cy="100" r="62" className="fill-card stroke-input" strokeWidth="2" />
        <circle cx="100" cy="100" r="54" className="fill-none stroke-border" strokeWidth="6" />
        <circle cx="100" cy="100" r="44" className="fill-background stroke-border" strokeWidth="1.5" />
        {/* l'etichetta ruota al contrario con la stessa transizione, così resta leggibile */}
        <text
          x="180"
          y="66"
          textAnchor="middle"
          fontSize="12"
          className="fill-muted-foreground transition-transform duration-300 ease-out"
          style={{ transform: `rotate(${deg}deg)`, transformOrigin: "center", transformBox: "fill-box" }}
        >
          {t("aio.tubes")}
        </text>
      </g>
      {/* alto del contenuto del display: fisso */}
      <path d="M100 64 L111 79 H104.5 V94 H95.5 V79 H89 Z" className="fill-primary" />
      <text x="100" y="114" textAnchor="middle" fontSize="12" fontWeight="600" className="fill-primary">
        {t("aio.up")}
      </text>
    </svg>
  )
}
