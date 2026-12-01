# OpenNZXT: design system

Riferimento unico per la UI di OpenNZXT, l'app desktop (Electron) che controlla un dissipatore
NZXT Kraken Z73: ventole, pompa, display LCD e temperature.
Le pagine in `design-system/opennzxt/pages/<pagina>.md`, se presenti, prevalgono su questo file.

Implementazione: token in `ui/src/index.css`, componenti in `ui/src/components/ui`, app in `ui/src/App.tsx`.

---

## Identità

- **Carattere:** dashboard industriale scura e densa (riferimento "Nefty"): fondo quasi nero, card piatte con bordo sottile, numeri grandi in mono, badge arrotondati, tabelle compatte.
- **Un solo accento (lime):** indica ciò che è attivo, i valori chiave e il bottone primario. Se tutto è colorato, niente risalta.
- **I numeri sono il contenuto:** cifre monospazio e tabulari, così i valori che cambiano ogni 2 s non fanno ballare il layout.
- **Superfici, non decorazione:** la gerarchia nasce da sfondo `--background`, card `--card` e riquadri icona tinti di accento al 10%. Niente gradienti, ombre o glow.

## Colori

Tema unico scuro (`<html class="dark">`). Contrasti calcolati sulla card `#1C1C1C` salvo dove indicato.

| Ruolo | Hex | Variabile CSS | Contrasto / motivo |
|---|---|---|---|
| Sfondo | `#141414` | `--background` | quasi nero, fa risaltare le card |
| Card | `#1C1C1C` | `--card`, `--popover` | un gradino sopra lo sfondo, separa senza ombre |
| Testo | `#F2F2F2` | `--foreground` | 15,2:1 |
| Testo secondario | `#A1A1A1` | `--muted-foreground` | 6,6:1 su card, 7,1:1 su sfondo, 5,9:1 su `--muted`, 5,2:1 su lime al 10% |
| Bordo | `#2E2E2E` | `--border` | divide senza competere con i dati |
| Bordo dei controlli | `#6B6B6B` | `--input` | 3,2:1 (non testuale, basta 3:1) |
| Superficie attiva | `#262626` | `--muted`, `--secondary`, `--accent` | hover, tracce di slider e VU-meter spenti |
| Accento | `#B6F23A` | `--primary` | 12,8:1 su card, 8,7:1 su lime al 15% (badge) |
| Testo su accento | `#141414` | `--primary-foreground` | 13,8:1 su lime, 10,3:1 su lime all'85% (hover) |
| Distruttivo / errore | `#F87171` | `--destructive` | 6,2:1 su card, 4,9:1 su rosso al 15% (badge) |
| Anello di focus | `#E5E5E5` | `--ring` | al 50% 4,4:1 sulla card |

I grafici usano gli stessi token (`--chart-1` ... `--chart-5` = accento, griglia = bordo, etichette = testo secondario).
I colori "In diretta" ed "Errore" si possono personalizzare dalle Impostazioni (salvati in localStorage).

**Regola:** nessun colore fuori da questa tabella. Eccezioni ammesse: i default hex dei colori
personalizzabili in `App.tsx` (`<input type="color">` accetta solo hex), il logo SVG e `backgroundColor`
della finestra in `electron/main.js` (ancora `#0F172A`: lampo all'avvio, da allineare a `#141414`).

## Tipografia

- **Testo:** `system-ui, "Segoe UI", "Noto Sans", sans-serif`.
- **Numeri:** `ui-monospace, "Cascadia Mono", "Noto Sans Mono", monospace` con `tabular-nums`.
- **Perché font di sistema:** la CSP di `ui/index.html` blocca le risorse remote e l'app deve funzionare offline.
  Niente Google Fonts né altri font scaricati.
- Scala: titolo pagina `text-xl font-semibold` con icona lime, titolo card `text-base font-semibold` con riquadro icona, KPI `text-3xl font-semibold` mono (`text-xl` in modalità compatta), duty `text-4xl` mono lime, etichette `text-sm`, tabelle e badge `text-xs`/`text-sm`.

## Spaziatura

| Token | Valore | Uso |
|---|---|---|
| `--space-xs` | `4px` / `0.25rem` | spazi stretti, segmenti del VU-meter |
| `--space-sm` | `8px` / `0.5rem` | icona e testo, spazi in linea |
| `--space-md` | `16px` / `1rem` | padding card, gap tra card |
| `--space-lg` | `24px` / `1.5rem` | padding di sezione |
| `--space-xl` | `32px` / `2rem` | margini laterali da `md` |
| `--space-2xl` | `48px` / `3rem` | margini di sezione |
| `--space-3xl` | `64px` / `4rem` | stati vuoti |

In Tailwind corrispondono a `1`, `2`, `4`, `6`, `8`, `12`, `16`. Densità alta: card `p-4 sm:p-5`, gap 16px.

## Raggi

`--radius: 0.5rem` (8px). Derivati: `sm` ~5px, `md` ~6px, `lg` 8px (bottoni, input), `xl` ~11px (card), `2xl` ~14px.

## Layout

- **Sidebar** da 768px in su (`md`), larga 240px, superficie `--card` con bordo destro: logo in riquadro, nome app, etichetta "Menu", voci con icona. Voce attiva: pillola lime al 10%, testo e icona lime, barretta lime a sinistra, `aria-current="page"`. In fondo la card "Dissipatore rilevato" con modello, badge di stato e firmware o seriale solo se `status` li espone.
- **Sotto 768px** la navigazione è una barra fissa in basso a 5 voci (icona + etichetta breve, riga lime in alto sulla voce attiva); il contenuto ha padding in basso per non finirci sotto.
- **Barra superiore** (sticky da `md`): a sinistra "Ultimo aggiornamento:" con data e ora in mono; a destra chip `rounded-full border bg-card` con stato (punto colorato + "In diretta"/"Dati non aggiornati" + orario), CPU °C e liquido °C.
- Contenuto massimo 1152px (`max-w-6xl`). Verificare 375, 768, 1024, 1440px senza scroll orizzontale.
- Sezioni: Panoramica, Ventole e pompa, Regolazione automatica, Display LCD, Impostazioni.
- **Panoramica:**
  1. Fascia in alto (`sm` 2 colonne, `2xl` 6: sotto i 1536px i KPI non stanno in una riga): card con render del dissipatore (`AioCooler`), modello, badge Collegato, USB; poi 4 KPI (CPU, Liquido, Pompa, Ventole) con numero grande, etichetta, dettaglio, VU-meter verticale a 10 segmenti (lime, rosso se in allarme) e avviso con icona ("Temperatura alta" oltre 85 °C, "Pompa ferma" a 0 rpm).
  2. Sotto: grafico live del liquido e card "Componenti" con accordion (Ventole, Pompa, Tutte le letture).
- **Display LCD:** in alto "Sul display ora" e "Calibrazione posizione"; sotto la card del display a schede (Liquido, Immagine, GIF, Luminosità) e la tabella "Cronologia modifiche".

## Componenti

- **Card:** `rounded-xl border bg-card p-4 sm:p-5`. Riquadri interni (selettori, letture) `rounded-xl border` su `--background`. Avvisi come card centrata con icona in riquadro.
- **Badge:** `rounded-full` con punto `bg-current` e testo sempre presente: `on` = lime al 15% con testo lime (Collegato, Attivo, Inviato), `off` = `--muted` con testo secondario (Ferme, Disattivata, Da applicare), `alert` = rosso al 15% (Dati non aggiornati, Ferma).
- **VU-meter:** 10 segmenti verticali dal basso, accesi `--primary` (o `--destructive` in allarme), spenti `--muted`; decorativo (`aria-hidden`), il valore è nel numero accanto.
- **Accordion:** `<details>`/`<summary>` nativi (tastiera e stato aperto/chiuso gratis), riga alta 48px con riquadro icona, badge, valore mono e chevron che ruota.
- **Tabelle:** `<dl>` per coppie etichetta/valore (righe divise, valore mono a destra); `<table class="table-fixed">` con `<th scope="col">` per la cronologia, testi lunghi con `break-all`.
- **Scelte (profili):** tessere `rounded-xl border` con `aria-pressed`, nome + descrizione, spunta; la tessera scelta ha bordo `--primary` e fondo accento al 10%.
- **Bottone primario:** accento pieno, testo `--primary-foreground`, altezza 44px, sempre con icona lucide (Play per Applica; durante l'invio la sostituisce lo spinner).
- **Bottone outline / ghost:** trasparente, hover su `--muted`, con icona (Upload per Carica, RotateCcw per Riprova e Ripristina). Schede e segmenti sono bottoni in un contenitore `--background`: attivo = pieno, altri ghost, con `aria-pressed`.
- **Slider:** traccia `--input`, riempimento accento, area di presa 44x44.
- **Switch:** `role="switch"` + `aria-checked`; acceso = accento con pomello scuro, spento = grigio con pomello chiaro.
- **Errori:** testo rosso con icona e `role="alert"`; esiti e caricamenti con `role="status"`.
- **Icone che girano:** `SpinIcon` (motion, `useAnimationFrame`) ruota l'icona ventola/pompa in proporzione agli rpm letti (giro = 300/rpm s, minimo 0,25 s). Ferma a 0 rpm, con lettura assente e con riduzione del movimento.
- **Sul display ora:** ultimo contenuto (liquido/immagine/GIF, nome del file), luminosità, orientamento e data dell'invio, ricavati da `lcdHistory()`; anteprima solo se il file è stato scelto in questa sessione. Stato vuoto "Nessuna impostazione registrata da OpenNZXT". Nota: è l'ultimo valore inviato da questa app, può non coincidere se il display è stato cambiato altrove.
- **Calibrazione posizione:** `AioCooler` (`ui/src/aio-cooler.tsx`, SVG inline: blocco tondo con display, due tubi con raccordi, freccia "Su" fissa, etichetta "Tubi") ruota con l'angolo scelto in 300 ms. Segmenti 0/90/180/270 con `aria-pressed` cambiano solo l'anteprima; "Applica orientamento" è l'unica scrittura. Preselezione: ultimo orientamento dello storico.
- **Cronologia LCD:** tabella Data, Modo, Valore, Prima con le ultime 20 impostazioni (SQLite `opennzxt.db` in `userData`, tabella `lcd_history`).

## Regole di accessibilità e interazione

- Focus sempre visibile: anello `ring-3 ring-ring/50` su ogni elemento interattivo.
- Target minimo 44x44 px (bottoni `h-11`/`size-11`, voci di navigazione, select, color picker, slider).
- `cursor: pointer` su tutto ciò che è cliccabile.
- Transizioni 150-300 ms (standard 200 ms) su colore, pomello, chevron e rotazione del disegno di calibrazione (300 ms); eccezione: la rotazione continua delle icone ventola/pompa. Nessun hover che sposta il layout.
- `prefers-reduced-motion`: animazioni e transizioni azzerate (anche la rotazione di calibrazione); il grafico non scorre e si ridisegna a ogni campione; le icone ventola/pompa restano ferme.
- Ogni cliccabile è un `button` o un link con testo o `aria-label`; `aria-current="page"` sulla sezione attiva, `aria-pressed` sui toggle di modalità.
- Il colore non è mai l'unico segnale: stato, errori e selezione hanno sempre anche testo, icona o forma.
- Niente bottoni `disabled` durante un invio (perderebbero il focus da tastiera): si usa `aria-busy` e si ignora il doppio clic.
- Niente emoji: icone SVG (lucide-react), con `aria-hidden` se decorative.
- Testi in italiano con accenti corretti.

## Logo

`ui/public/logo.svg`: arco di temperatura a 270 gradi aperto in basso attorno a una ventola a tre pale,
accento lime `#B6F23A` su trasparente, leggibile a 16px. Usato come favicon e nella sidebar.

## Da non fare

- Font remoti o qualsiasi risorsa esterna (bloccati dalla CSP).
- Un secondo colore d'accento, gradienti, glow, ombre profonde.
- Card cliccabili o hover che sollevano gli elementi.
- Testo secondario sotto 4.5:1 di contrasto.
- Cambiare lo stato del dissipatore al caricamento: ogni scrittura parte da un'azione dell'utente.

## Checklist prima della consegna

- [ ] Nessuna emoji, icone solo SVG
- [ ] Nessun colore fuori dai token (eccezioni sopra)
- [ ] `cursor-pointer` e target 44x44 su tutti i cliccabili
- [ ] Focus visibile da tastiera
- [ ] `prefers-reduced-motion` rispettato
- [ ] 375, 768, 1024, 1440px senza scroll orizzontale
- [ ] Nessun contenuto nascosto dietro la barra di navigazione in basso
- [ ] `npx tsc --noEmit` e `npx vite build` passano
