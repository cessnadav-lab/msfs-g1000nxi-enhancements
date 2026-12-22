# Garmin G1000 NXi — Avionics Failure Instructor Station

Lightweight, failures-only browser Instructor Station for triggering all **36 Garmin G1000 NXi avionics failures** (`190-02177-00 Rev. A`) implemented by `wtg1000-nxi-enhancements` in **MSFS 2020** and **MSFS 2024**.

## Features
- **Quick Scenarios:** 12 one-click IFR training & checkride presets (AHRS Fail, ADC Total Fail, Insidious Pitot Icing, Static Port Blockage, Magnetometer Fault, Dual GPS Loss, WAAS Loss on LPV, RAIM LOI, GIA1 Cascade, PFD1/MFD1 Dark, AP Pitch Servo).
- **Specific System Failures:** Individual toggle controls for all 36 components across 6 categories with real-time cascade highlighting (`GIA1`/`GIA2`/`GDU1`/`GDU2`), cockpit alert preview, and live filter/active-fault view.
- **Bidirectional `DISPLAY BACKUP` Sync:** Stays synchronized with the cockpit Audio Panel's red `DISPLAY BACKUP` button.
- **iPad / Tablet LAN Access:** Opens on `http://localhost:8780/` on the sim PC and displays a one-click copyable LAN URL (`http://<PC-IP>:8780/`) so an instructor or pilot can control failures from an iPad, tablet, or phone on the same Wi-Fi network.
- **Zero Dependencies:** Compiles to a single self-contained ~69 KB Windows `.exe` with the web UI embedded inside and automatic MSFS 2020 / MSFS 2024 `SimConnect.dll` detection.

## Requirements
- `wtg1000-nxi-enhancements` installed in your MSFS 2020 and/or MSFS 2024 `Community` folder.
- Windows 10/11 (uses built-in `.NET Framework 4.x`; no extra runtime install needed).

## How to Run
1. **Download or build the executable:**
   - **Pre-built:** Download `2-G1000NXi-Failure-Instructor-Station-v1.0.0.zip` from [GitHub Releases](https://github.com/slavadon/msfs-g1000nxi-enhancements/releases) and extract `G1000NXi-Failure-Instructor-Station.exe`.
   - **Build from source:** Run from the repository root:
     ```powershell
     powershell -ExecutionPolicy Bypass -File .\scripts\build-instructor-station.ps1
     ```
     Output is written to `dist\G1000NXi-Failure-Instructor-Station.exe` and automatically verified with `--self-test`.
2. **Start the station:** Double-click `G1000NXi-Failure-Instructor-Station.exe` (or run it from PowerShell).
   - It opens **`http://localhost:8780/`** in your default browser and connects automatically to MSFS 2020 or MSFS 2024 via SimConnect (can be started before or after MSFS).
   - Once loaded into a G1000 NXi aircraft, the status badge turns green (**`MSFS LIVE · BUILD ...`**).
   - Keep the console window open while flying; press `Ctrl+C` or close it to stop the server.
3. **Connect from an iPad / Tablet / Phone over LAN:**
   - Make sure your tablet/phone is on the same Wi-Fi/LAN as your sim PC.
   - Open the **`Tablet / LAN: http://<PC-IP>:8780/`** URL printed in the console window or shown in the top bar (click the chip to copy).
   - **Firewall tip:** If the page times out on your tablet, allow `G1000NXi-Failure-Instructor-Station.exe` in Windows Defender Firewall for your active network profile (`Private` or `Public`), or open inbound TCP port `8780`.
4. **Optional command-line flags:**
   - `--port 8780` — choose a custom HTTP port (automatically tries subsequent ports if busy)
   - `--headless` / `--no-browser` — start without auto-opening a local browser tab
   - `--self-test` — run built-in C# unit assertions and exit

## Triggering Failures
- **Quick Scenarios:** Click any of the 12 presets to inject that scenario immediately (replaces current faults; click an active preset again or click **`CLEAR ALL FAILURES`** to restore everything).
- **Specific System Failures:** Toggle any of the 36 components individually; cascaded downstream faults (e.g., `GIA1 → COM1, NAV1, GS1, GPS1`) highlight automatically in amber.
- **`DISPLAY BACKUP`:** Toggle manual reversionary mode from the header bar — stays synced with the physical/virtual Audio Panel red `DISPLAY BACKUP` button.
