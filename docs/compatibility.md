# NZXT cooler compatibility (OpenNZXT)

Status legend: **verified** = tested on real hardware · **supported** = recognized by liquidctl, not tested · **not verified** = not recognized or not checked.

USB IDs and drivers: taken from the liquidctl 1.16.0 source (`driver/kraken3.py`).

| Model | USB ID (vendor:product) | liquidctl driver | Min liquidctl | Read | Fans | Pump | LCD | RGB | Status |
|---|---|---|---|---|---|---|---|---|---|
| Kraken Z73 | 1e71:3008 | KrakenZ3 | 1.14.0 (README) | yes | yes | yes | yes (brightness) | not verified | **verified** (4 tests) |
| Kraken Z53 / Z63 | 1e71:3008 | KrakenZ3 | 1.14.0 (README) | not verified | not verified | not verified | not verified | not verified | supported |
| Kraken X53 / X63 / X73 | 1e71:2007, 1e71:2014 | KrakenX3 | 1.11.1 (README) | not verified | not verified | not verified | no (X series) | not verified | supported |
| Kraken 2023 Standard | 1e71:300E | KrakenZ3 | 1.14.0 (README); 1.11.0 (X3/Z3 guide) | not verified | not verified | not verified | not verified | not verified | supported, conflicting version |
| Kraken 2023 Elite | 1e71:300C | KrakenZ3 | 1.14.0 (README) | not verified | not verified | not verified | not verified | not verified | **broken** (note in the driver) |
| Kraken 2024 Elite RGB | 1e71:3012 | KrakenZ3 | 1.15.0 (README) | not verified | not verified | not verified | not verified | not verified | supported |
| Kraken 2024 Plus | 1e71:3014 | KrakenZ3 | 1.16.0 (README) | not verified | not verified | not verified | not verified | not verified | supported |
| Kraken Plus 360 RGB (2026) | not in the driver | — | — | — | — | — | — | — | not recognized |
| Kraken Core 360 / 420 (2026) | not in the driver | — | — | — | — | — | — | — | not recognized |

Sources: [liquidctl README](https://github.com/liquidctl/liquidctl), [Kraken X3/Z3 guide](https://www.github.com/liquidctl/liquidctl/blob/main/docs/kraken-x3-z3-guide.md), [NZXT catalog](https://nzxt.com/collections/cpu-coolers).

Notes:
- Z73 and Z53/Z63 share the same ID (1e71:3008): liquidctl cannot tell the models apart and reports "Kraken Z (Z53, Z63 or Z73)". The exact model is the one declared by the user.
- The 2026 Kraken models are not recognized by liquidctl 1.16.0: OpenNZXT cannot control them until liquidctl ships a new driver.
- Tests run on the Z73: `liquidctl status`, `liquidctl set fan speed` (fans), `liquidctl set pump speed 70` (pump), `liquidctl set lcd screen brightness 50` (LCD).

## Desktop app requirements

| Requirement | Version | Notes |
|---|---|---|
| liquidctl | ≥ 1.14 for the Z73 (table above), tested 1.16.0 | must be in `PATH`; the backend uses `set ... --direct-access` because the `nzxt_kraken3` kernel driver blocks writes through hwmon |
| Rust / cargo | ≥ 1.85 (edition 2024), tested 1.99.1 | builds the backend `app/backend` (`nzxtd`) |
| Node.js / npm | ≥ 22.12 (Electron 45 and Vite 8), tested Node 26.13.1, npm 12.2.3 | |
| Electron | 45.5.0 (devDependency) | the binary (~270 MB) is not fetched by `npm install`: download it with step 1 of "Running" |

USB access without root, using the rule `app/backend/udev/99-nzxt-openNZXT.rules` (group `users`):

1. `sudo install -m 0644 app/backend/udev/99-nzxt-openNZXT.rules /etc/udev/rules.d/`
2. `sudo udevadm control --reload-rules`
3. `sudo udevadm trigger --subsystem-match=hidraw --subsystem-match=usb`, or unplug and replug the USB cable
4. check that you are in the group: `id -nG | grep -w users`

If your liquidctl package already installs `/usr/lib/udev/rules.d/71-liquidctl.rules` (access for the session user via `uaccess`), rule 99 is not needed. `TAG+="uaccess"` inside rule 99 would have no effect: that tag is applied by `73-seat-late.rules`, which runs earlier.

Running:

1. `cd app && npm install && node node_modules/electron/install.js`
2. `npm run dev`: builds `nzxtd` in release mode and opens the window served by Vite
3. production build: `npm run build`, then `npm run start`
