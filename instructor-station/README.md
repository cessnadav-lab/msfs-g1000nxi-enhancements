# Garmin G1000 NXi — Avionics Failure Instructor Station

Lightweight, failures-only browser Instructor Station for triggering all **36 Garmin G1000 NXi avionics failures** (`190-02177-00 Rev. A`) implemented by `wtg1000-nxi-enhancements` in **MSFS 2020** and **MSFS 2024**.

## Features
- **Quick Scenarios:** 12 one-click IFR training & checkride presets (AHRS Fail, ADC Total Fail, Insidious Pitot Icing, Static Port Blockage, Magnetometer Fault, Dual GPS Loss, WAAS Loss on LPV, RAIM LOI, GIA1 Cascade, PFD1/MFD1 Dark, AP Pitch Servo).
- **Specific System Failures:** Individual toggle controls for all 36 components across 6 categories with real-time cascade highlighting (`GIA1`/`GIA2`/`GDU1`/`GDU2`), cockpit alert preview, and live filter/active-fault view.
- **Bidirectional `DISPLAY BACKUP` Sync:** Stays synchronized with the cockpit Audio Panel's red `DISPLAY BACKUP` button.
- **iPad / Tablet LAN Access:** Opens on `http://localhost:8780/` on the sim PC and displays a one-click copyable LAN URL (`http://<PC-IP>:8780/`) so an instructor or pilot can control failures from an iPad, tablet, or phone on the same Wi-Fi network.
- **Zero Dependencies:** Compiles to a single self-contained ~50 KB Windows `.exe` with the web UI embedded inside and automatic MSFS 2020 / MSFS 2024 `SimConnect.dll` detection.

## Requirements
- `wtg1000-nxi-enhancements` installed in your MSFS 2020 and/or MSFS 2024 `Community` folder.
- Windows 10/11 (uses built-in `.NET Framework 4.x`).

## Usage
1. Launch `G1000NXi-Failure-Instructor-Station.exe` (opens `http://localhost:8780/` automatically).
2. Optional command-line flags:
   - `--port 8780` — choose a custom HTTP port
   - `--headless` / `--no-browser` — start without auto-opening a browser tab
   - `--self-test` — run built-in C# unit assertions and exit
3. **iPad / Tablet on Local Wi-Fi:** Open the `Tablet / LAN` URL shown in the console or top header bar. If Windows Firewall blocks incoming connections from your tablet, allow `G1000NXi-Failure-Instructor-Station.exe` on Private networks (or open TCP port `8780`).

## Building From Source
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-instructor-station.ps1
```
Output is written to `dist\G1000NXi-Failure-Instructor-Station.exe` and automatically verified with `--self-test`.
