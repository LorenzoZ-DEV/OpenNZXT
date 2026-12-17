<p align="center">
  <img src="docs/assets/banner.svg" alt="OpenNZXT: fan, pump and LCD control for NZXT Kraken coolers on Linux" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-Linux_only-B6F23A?labelColor=1C1C1C" alt="Platform: Linux only">
  <img src="https://img.shields.io/badge/Tauri-2-B6F23A?labelColor=1C1C1C&logo=tauri&logoColor=white" alt="Tauri 2">
  <img src="https://img.shields.io/badge/Rust-2024_edition-B6F23A?labelColor=1C1C1C&logo=rust&logoColor=white" alt="Rust 2024 edition">
  <img src="https://img.shields.io/badge/license-MIT-B6F23A?labelColor=1C1C1C" alt="License: MIT">
  <img src="https://img.shields.io/badge/tested_on-Kraken_Z73-B6F23A?labelColor=1C1C1C" alt="Tested on NZXT Kraken Z73">
</p>

<p align="center">
  An open-source desktop app to monitor and control NZXT Kraken AIO coolers on Linux,<br>
  built on top of <a href="https://github.com/liquidctl/liquidctl">liquidctl</a>. No NZXT CAM, no account, no telemetry.
</p>

---

> [!IMPORTANT]
> OpenNZXT has been tested on **one cooler only: the NZXT Kraken Z73 on Linux**. Other Kraken models may work through liquidctl but are untested. Read [Compatibility](#compatibility) before you install.

<p align="center"><img src="docs/assets/screenshots/overview.png" alt="OpenNZXT overview page" width="820"></p>

<details>
<summary>More screenshots</summary>

<p align="center">
  <img src="docs/assets/screenshots/fans-pump.png" alt="Fans and pump" width="400">
  <img src="docs/assets/screenshots/automatic-control.png" alt="Automatic control" width="400">
  <img src="docs/assets/screenshots/lcd-display.png" alt="LCD display" width="400">
  <img src="docs/assets/screenshots/settings.png" alt="Settings" width="400">
</p>

</details>

## Features

| | Feature | Details |
|:-:|---|---|
| <img src="docs/assets/icons/thermometer.svg" width="24" height="24" alt=""> | **Live readings** | Liquid temperature, fan and pump speed and duty, refreshed every 2 seconds, with a 2-minute liquid temperature chart. |
| <img src="docs/assets/icons/cpu.svg" width="24" height="24" alt=""> | **CPU temperature** | Read from the kernel (`k10temp` on AMD, `coretemp` on Intel) and color-coded: yellow above 70 °C, orange above 80 °C, red from 90 °C. |
| <img src="docs/assets/icons/fan.svg" width="24" height="24" alt=""> | **Manual fan control** | Set the radiator fan duty from 0 to 100 %. |
| <img src="docs/assets/icons/pump.svg" width="24" height="24" alt=""> | **Manual pump control** | Set the pump duty from 20 to 100 %. The 20 % floor is enforced by the backend. |
| <img src="docs/assets/icons/sliders.svg" width="24" height="24" alt=""> | **Automatic curves** | Fans and pump follow the CPU temperature with three profiles: Silent, Balanced and Performance. |
| <img src="docs/assets/icons/display.svg" width="24" height="24" alt=""> | **LCD control** | Liquid temperature screen, static image (PNG, JPG, BMP), GIF, brightness and orientation (0/90/180/270), with a local change history. |
| <img src="docs/assets/icons/tray.svg" width="24" height="24" alt=""> | **System tray** | Closing the window keeps OpenNZXT running in the tray, so automatic control keeps working. Quit from the tray menu. |
| <img src="docs/assets/icons/globe.svg" width="24" height="24" alt=""> | **6 languages** | English, Italiano, Français, Deutsch, 日本語, 中文. Chosen on first launch, changeable from the sidebar. |
| <img src="docs/assets/icons/shield.svg" width="24" height="24" alt=""> | **Safe by default** | Every value is validated by the backend, the pump never goes below 20 %, and auto mode runs fans and pump at 100 % if the CPU temperature cannot be read. |
| <img src="docs/assets/icons/terminal.svg" width="24" height="24" alt=""> | **Small, auditable backend** | A single Rust binary (`nzxtd`) with one dependency (`serde_json`) that only talks to liquidctl. |

## Compatibility

| Cooler | Status |
|---|---|
| **Kraken Z73** | **Tested**: readings, fans, pump and LCD brightness verified on real hardware. |
| Kraken Z53 / Z63 | Plausible, not tested. Same USB ID as the Z73 (`1e71:3008`). |
| Kraken X53 / X63 / X73 | Plausible, not tested. These models have no LCD. |
| Kraken 2023 Standard, 2024 Elite RGB, 2024 Plus | Plausible, not tested. Recognized by liquidctl's `KrakenZ3` driver. |
| Kraken 2023 Elite | Marked as broken in the liquidctl driver. |
| Kraken 2026 models (Plus 360 RGB, Core 360/420) | Not recognized by liquidctl 1.16.0. |
| Kraken X42 / X52 / X62, Kraken M22, Smart Device, Hue | **Not supported.** |

- **Linux only.** On other operating systems the backend returns an error instead of calling liquidctl.
- **liquidctl must be installed and in your `PATH`.** OpenNZXT does not talk to USB directly.

The full table with USB IDs, liquidctl drivers and minimum versions is in [docs/compatibility.md](docs/compatibility.md).

## Requirements

| Requirement | Version | Notes |
|---|---|---|
| Linux | any recent distribution | tested with the `nzxt_kraken3` kernel driver loaded |
| [liquidctl](https://github.com/liquidctl/liquidctl) | 1.14 or newer for the Z73 (tested 1.16.0) | must be in `PATH` |
| Rust / cargo | 1.85 or newer (edition 2024) | builds the `nzxtd` backend and the Tauri shell |
| Node.js / npm | 22.12 or newer | Tauri CLI and Vite 8 |
| WebKitGTK 4.1, GTK 3, libayatana-appindicator | distribution packages | webview and tray icon used by Tauri 2 |

## Installation

All commands below are run from the repository root unless stated otherwise.

### 1. Install liquidctl

Use your distribution's package if it is recent enough, or follow the [liquidctl install guide](https://github.com/liquidctl/liquidctl#installing-on-linux). Then check that it sees your cooler:

```sh
liquidctl list
```

### 2. Allow USB access without root

Many liquidctl packages already ship `/usr/lib/udev/rules.d/71-liquidctl.rules`, which gives the logged-in user access to the device. If yours does, skip this step.

Otherwise, install the bundled udev rule. It gives the `users` group access to NZXT devices (USB vendor `1e71`). These commands need root, so read the rule first and run them yourself:

```sh
cat app/backend/udev/99-nzxt-openNZXT.rules
sudo install -m 0644 app/backend/udev/99-nzxt-openNZXT.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules
sudo udevadm trigger --subsystem-match=hidraw --subsystem-match=usb
id -nG | grep -w users   # you must be in the "users" group
```

If the trigger does not apply the rule, unplug and replug the cooler's USB cable.

### 3. Build and run

```sh
cd app
npm install
npm run build   # cargo build --release for the backend, then tauri build --no-bundle (vite build + Rust shell)
npm start       # runs src-tauri/target/release/opennzxt
```

`npm run build` already builds the backend. To build only the backend:

```sh
cargo build --release --manifest-path app/backend/Cargo.toml
```

For development, `npm run dev` (inside `app/`) builds the backend and runs `tauri dev`: the window is served by Vite with hot reload.

## Usage

**Overview.** The main page shows liquid temperature, CPU temperature, fan and pump speed. CPU temperature levels:

| CPU temperature | Level | Color |
|---|---|---|
| up to 70 °C | normal | default |
| above 70 °C | hot | yellow |
| above 80 °C | very hot | orange |
| 90 °C and above | danger | red |

**Manual control.** Pick a duty for fans (0-100 %) or pump (20-100 %) and apply it. Manual control turns off automatic control.

**Automatic control.** Fans and pump follow the CPU temperature. The duty is linearly interpolated between these points and only rewritten when the temperature moves by 2 °C or more:

| Profile | Fans (CPU °C : duty %) | Pump (CPU °C : duty %) |
|---|---|---|
| Silent | 30:20, 50:30, 70:55, 85:100 | 30:30, 60:50, 80:80, 90:100 |
| Balanced (default) | 30:30, 50:45, 70:70, 80:100 | 30:50, 60:70, 75:100 |
| Performance | 30:50, 50:65, 65:85, 75:100 | 30:70, 55:85, 70:100 |

Automatic control runs in the backend, so it keeps working while the window is hidden in the tray.

**Stress testing your curve.** OpenNZXT has no built-in stress test. To check how a profile reacts under load, run an external CPU load tool such as `stress-ng --cpu 0 --timeout 120s` and watch the CPU temperature colors, fan and pump duty in the app. Stop the load if the CPU stays in the red zone.

**LCD (Z series).** Show the liquid temperature, upload a static image (PNG, JPG, BMP) or a GIF up to 100 MB (it must still fit in about 24 MB once resized to the LCD resolution), set brightness and rotate the content to match how the tubes are mounted. The cooler does not report what it is displaying, so the app shows the last value it sent and keeps a local change history (SQLite, `opennzxt.db` in the `opennzxt` folder of the user config directory, e.g. `~/.config/opennzxt/`).

**Tray.** Closing the window hides it to the system tray. Use the tray menu to reopen it or to quit (on some Linux desktops clicking the icon also reopens it). Only one instance runs at a time.

**Languages.** Pick a language on first launch. You can change it later from the selector in the sidebar.

## Architecture

```mermaid
flowchart LR
  UI["Tauri + React<br>app/src-tauri, app/ui"] <-->|"JSON, one object per line<br>stdin / stdout"| D["nzxtd (Rust)<br>app/backend"]
  D -->|subprocess| L[liquidctl]
  L -->|USB| K[NZXT Kraken]
```

- **`app/ui`**: React + Vite interface. It talks to the Tauri shell through a small `invoke` shim in `ui/src/main.tsx` (`window.nzxt`).
- **`app/src-tauri`**: Tauri 2 shell in Rust. Spawns `nzxtd`, restarts it if it exits, applies request timeouts, stores the LCD history and owns the window and tray.
- **`app/backend`**: `nzxtd`, a Rust daemon. It validates every command (`status`, `set`, `cpu`, `auto`, `lcd`), serializes USB access and runs the automatic curves. It calls `liquidctl --vendor 1e71` and uses `--direct-access` for writes, because the `nzxt_kraken3` kernel driver blocks writes through hwmon.
- **`opennzxt.py`**: legacy Python prototype (CLI plus a local web page). The desktop app does not use it.

## Known limitations / Roadmap

- **Only the Kraken Z73 has been tested.** Reports from other models are very welcome.
- **First NZXT device only.** The backend selects devices with `liquidctl --vendor 1e71` and does not pass `--match` or `--device` yet. If more than one NZXT USB device is connected (for example a second cooler, a Smart Device or a Hue controller), liquidctl refuses to write and fan, pump and LCD changes fail. Roadmap: let the user pick the device.
- **LCD controls are always shown**, even on models without a screen (X series), where they cannot work.
- **CPU temperature** comes from `temp1` of `k10temp` or `coretemp` only (Tctl on AMD, Package on Intel). Other sensors are not supported. If it cannot be read, auto mode runs fans and pump at 100 %.
- **GIF upload** does not work on LCD firmware 2.X.Y.
- **The LCD state is not read back** from the device: the app shows the last value it sent.
- **RGB lighting** is not supported.
- **Some strings are Italian only:** the tray menu, the file picker filter and several backend error messages. The main interface is translated.
- **Automatic control is not restored on launch.** Quitting OpenNZXT stops it, and the cooler keeps the last duty it received until you turn auto mode on again.
- **No packages yet** (AppImage, deb, rpm, Flatpak). You build from source.
- **Linux only.** There are no plans for Windows or macOS, where NZXT CAM exists.

## Contributing

Contributions are welcome, especially compatibility reports.

- **Compatibility report:** open an issue with your cooler model, `liquidctl --version`, the output of `liquidctl list` and `liquidctl status`, and what worked or failed in OpenNZXT.
- **Code:** keep changes small and focused. Run the backend tests before opening a pull request. They do not need hardware:

  ```sh
  cargo test --manifest-path app/backend/Cargo.toml
  ```

- **Design:** UI colors, typography and components are documented in [app/design-system/opennzxt/MASTER.md](app/design-system/opennzxt/MASTER.md) (currently in Italian, like code comments and test names).
- **Translations:** strings live in [app/ui/src/i18n.ts](app/ui/src/i18n.ts).

## License

[MIT](LICENSE) © 2026 OpenNZXT contributors.

OpenNZXT is an independent project. It is not affiliated with or endorsed by NZXT, Inc. "NZXT" and "Kraken" are trademarks of their respective owners.
