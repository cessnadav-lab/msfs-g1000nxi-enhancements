# Garmin G1000 NXi Real-World Avionics Enhancements (`v2.2.12` / `Build 832`)

**Standalone Community Package:** `wtg1000-nxi-enhancements`  
**Release Archive:** `1-G1000NXi-Avionics-Enhancements-v2.2.12.zip`  
**Dependencies:** None (works standalone on every MSFS 2020 & MSFS 2024 G1000 NXi aircraft — Cessna 172S, Carenado CT182T, C208B, G36, G58, COWS DA40/DA42, DA62, SR22, FSReborn FSR500, etc.)  
**Simulator Compatibility:** **Microsoft Flight Simulator 2020** (SU15+ / Working Title G1000 NXi v1) **and Microsoft Flight Simulator 2024** (Working Title G1000 NXi v1 & v2) — single dual-compatible package, zero Official files modified.

---

## In-Game Panel Screenshots

### 1. Green Active COM Frequency, Separate COM Station ID Box & RAIM Auto-`MAPt` / FPL ETA (`v2.2.1`)
The active transmitting COM frequency renders in authentic Garmin green (`#00ff00`) at full stock size, with the tuned station's identifier and facility type (`KPAE TOWER`, `KAWO CTAF`, `KPAE ATIS`, `EMERGENCY`) displayed in green inside a **separate dedicated COMM Frequency Identification box** directly beneath the top-right COM header (matching real-world Garmin G1000 NXi hardware on PFD, MFD Map pages, and MFD Reversionary mode). On `Aux – GPS Status`, **RAIM Prediction** automatically populates the loaded approach's **Missed Approach Point (`RW16R`)** and live flight-plan **ETA (`00:14 UTC`)**.

![Garmin G1000 NXi Green Active COM and Separate Station ID Box on PFD](docs/screenshots/issues/v221-pfd-com-id-box.png)

![RAIM Auto MAPt and FPL ETA on Aux GPS Status](docs/screenshots/issues/v220-green-com-and-raim-mapt.png)

### 2. Missed-Approach `Load?` Continuity & Active Hold Preservation
Load a new approach (`PROC → Select Approach → Load?`) while flying inbound to or holding at the final missed-approach fix without dropping the active leg, disturbing LNAV, or triggering a course jump.

![Missed-Approach Load Continuity on MFD](docs/screenshots/g1000-mfd-missed-approach-load.png)

### 3. MFD `Wide` / `Narrow` Flight Plan View & `CUM` / `Leg-Leg` Totals
Switch between `Narrow` and `Wide` FPL display (`View` softkey) to view live `DTK`, `DIS` / `CUM DIS`, `ALT`, `FUEL REM`, `ETE` / `CUM ETE`, `ETA`, and `BRG` alongside the moving map inset.

![MFD Wide Flight Plan View](docs/screenshots/g1000-mfd-wide-fpl-view.png)

### 4. Counter-Clockwise Small FMS Knob 4-Tab Waypoint Submenu
Turning the small FMS knob counter-clockwise on any waypoint input opens the real-world 4-tab selection submenu (**Flight Plan**, **Nearest**, **Recent**, **User**).

![CCW Small FMS Knob Waypoint Submenu](docs/screenshots/g1000-mfd-ccw-waypoint-submenu.png)

### 5. `Aux – System Status` Page (21 G1000 LRUs & Dynamic Airframe Info)
Displays live operational status for all 21 G1000 LRUs (`COM1/2`, `GDC1`, `GDL69`, `GDU1/2`, `GEA1`, `GIA1/2`, `GMA1`, `GMU1`, `GPS1/2`, `GRS1`, `GS1/2`, `GSA` servos, `GTS800`, `GTX1`), dynamic airframe identification, software versions, and active navigation database cycle.

![Aux System Status Page](docs/screenshots/g1000-mfd-aux-system-status.png)

### 6. Garmin `190-02177-00` 36-Component Avionics Failure Simulation
Authentic Red-X invalidations (shown below: **AHRS1 + ADC1 Partial-Panel** with Attitude, Heading, Airspeed, Altimeter, VSI, and OAT Red-X overlays plus CAS `Alerts`), GPS LOI / Dead Reckoning (`DR`), pitot/static blockages without Red-X, and manual **`DISPLAY BACKUP`** native PFD-on-MFD reversionary display.

![PFD Partial-Panel AHRS and ADC Failures](docs/screenshots/g1000-pfd-partial-panel-failures.png)

### 7. Approach `ALT` Outer-Knob Stepdown & Minimums Snapping (`1260` FT Bug)
Turning the outer `ALT` knob counter-clockwise on an approach snaps the cyan Selected Altitude bug cleanly through published stepdowns (`2000 → 1700`) and directly onto non-100-ft minimums (**`1260`** matching `BARO MIN 1260FT`, impossible on stock WTG1000 which is locked to 100-ft increments).

![PFD Selected Altitude Bug Snapped to 1260FT Minimums](docs/screenshots/g1000-pfd-flight-director-minimums.png)

---

## Release Notes — `v2.2.12` (`Build 832`)

### What's New in `v2.2.12`
- **Out-of-Range Localizer / VOR CDI, Glideslope & NAV Ident Integrity Fix**:
  - **No False Centered LOC Needle (`NavProcessor` & `NavIndicatorController`)**: Fixes the stock Working Title bug where `switchCdiSrc` / `initCdi` treated `VorToFrom.OFF (0)` as falsy and skipped publishing it — preventing a dead-centered green `LOC1` bar + `TO` flag from displaying when switching `GPS → NAV1` outside localizer range (also fixes `obs === 0°` being skipped).
  - **Accurate Per-Radio NAV Ident Display (`NavCom`)**: Fixes the stock `NavComPublisher` bug that dropped the radio index on `set_signal_strength`, preventing an active NAV2 station (e.g. `SEA`) from un-hiding a stale out-of-range NAV1 localizer ident (e.g. `IPWT`).
  - **Live `NO GS` Flag & Clean Re-Acquisition**: Fixes stock `onLocalizerCourse` and `onGlideslopeDeviation` never publishing `{ isValid: false }` when signal drops out of range (replacing the frozen green glideslope diamond with **`NO GS`**), and ensures both live signal loss and live re-acquisition cleanly hide/restore the CDI needle, ident, and glideslope diamond across stock WT G1000 and 3rd-party G1000 aircraft (e.g. Carenado CT182T).

### Recent Fixes (`v2.2.11`)
- **Authentic RAIM Prediction `HH` / `MM` Arrival Time Fields & FPL Destination Pre-Population (`Aux – GPS Status`)**:
  - Splits **`ARV Time` (`HH:MM UTC`)** into two separate cursor-selectable fields — **Hours (`HH`, `00–23`)** and **Minutes (`MM`, `00–59`)** — matching real Garmin G1000 NXi FMS knob navigation (`Waypoint → HH → MM → ARV Date → Compute RAIM?`). Manually entered arrival times stay latched without drifting as Zulu time ticks; pressing `CLR` resets back to live FPL ETA.
  - Pre-populates the RAIM **Waypoint** field with the active flight plan's **destination airport** (including approach-loaded FPLs, enroute-only FPLs, and active Direct-To Random plans) while computing the live arrival ETA.

### Recent Fixes (`v2.2.10`)
- **Real-World G1000 NXi Nearest Airport Filtering in CCW Waypoint Submenu**:
  - The Waypoint Selection Submenu's **`Nearest`** tab (opened by turning the small FMS knob counter-clockwise on an FPL/Direct-To waypoint field) now applies the exact same **Nearest Airport Criteria** configured on **`AUX → System Setup → Nearest Airport`** (defaults: **Hard Only** + **3,000 ft**, matching stock WT G1000 NXi `NRST Airports`).
  - Excludes **closed airports**, **heliports (`HeliportOnly`)**, and **private strips (`Private`)** at both the Coherent search level and per-facility runway check, fetches up to 200 candidates before sorting to the nearest 25, and updates dynamically whenever the pilot changes Runway Surface or Minimum Length in System Setup.

### Recent Fixes (`v2.2.9`)
- **ALT Outer Knob & MFD Map Zoom Stability**: Approach stepdowns and BARO/RA minimums now act as stops **only when scrolling DOWN**; scrolling **UP** skips approach stops and snaps cleanly to 1,000-ft multiples off stepdowns/MDA while preserving non-stepdown 100-ft offsets (`2500 → 3500`), excluding missed-approach climb altitudes, and respecting deleted pre-FAF constraints. Fixed the `window.garminsdk` flight-plan focus guard so loading approaches, Wide FPL, and custom pages never clobber the pilot's MFD map range.
- **Deep Stock G1000 / GFC 700 AFCS & Altitude Alerter Fixes**: Restored `G1000Autopilot` NAV/APR mode updates (`L:WTAP_Garmin_Nav_Mode_On`), ensured **TO/GA** clears armed lateral/vertical/approach modes while preserving ALTS, guarded `APAltCapDirector` against capturing while moving away and aborted capture on Selected Alt changes, fixed `AltitudeAlertController` post-takeoff auto-arm & hand-flying ±200 ft deviation alerts, fixed Runway 36 (`000°` / `0` rad) localizer activation across MSFS 2020 & 2024, defaulted `APVSDirector` to 100 FPM, and preserved the minus sign on `-1..-99 ft` selected altitudes.
- **Bonanza G36 EIS (PR #12 — thanks `@cessnadav-lab`!) & Aircraft EIS Polish**: Added G36 Lean & System pages, fuel-flow leaning pointer with Cruise Climb hysteresis fix, Baron G58 painter's-order color zones & `NaN` resilience, CT182T exact-ID gauge replacement, COM status gating/deduplication, and CI static linting + property-based fuzz testing (`tests/ci-lint.mjs`, `tests/ci-fuzz.mjs`).

### Recent Fixes (`v2.2.8`)
- **Authentic Garmin Beechcraft Baron G58 EIS Dials & Gauge Polish (PRs #10 & #11 — thanks `@cessnadav-lab`!)**:
  - **Split Twin-Needle `MAN` & `RPM` Dials**: Replaces the stock vertical bars on the Baron G58 `Engine`, `Lean`, and `System` pages (and PFD Reversionary mode) with Garmin's split twin-needle SVG dials (left engine sweeps left half, right engine mirrors right half), authentic non-linear Baron G58 RPM scale (`0, 1700–3000`, green `2000–2700`, red `2700–3000`), and a smoothed **propeller sync arrow** deflecting toward the slower prop.
  - **`FFLOW` Gauge & Numeric Readouts**: Uses Garmin's `0–30 GPH` scale (3-GPH ticks, green `3–27`, red `27–30`), `"FFLOW"` over `"GPH"` layout, and live 1-decimal L/R numeric fuel-flow readouts.
  - **`OIL PRES` & `FUEL QTY` Polish**: Corrects the oil pressure label to `"OIL PRES"` and shifts the `"0"` / `">75"` fuel quantity scale labels cleanly below the L/R pointers so they are never obscured at full fuel.
  - Strictly scoped to Baron G58 airframes with automatic fallback to stock gauges — zero impact on any other MSFS 2020 or MSFS 2024 aircraft.

### Recent Fixes (`v2.2.7`)
- **Fix ALT Preselector Not Working on MSFS 2024 / `initOnInput` Aircraft (e.g., COWS DA42) (#9)**:
  - In MSFS 2024 (`msfs-sdk` v2), `AltitudeSelectManager` moved `alt_select_is_initialized` publication and `this.isInitialized = true` from `handleKeyEvent()` into `changeSelectedAltitude()` (and introduced multi-step accelerated `delta` inputs). Our approach-stepdown wrapper previously omitted that initialization handoff, leaving aircraft configured with `initOnInput: true` stuck uninitialized (`------`) and resetting `startValue` on every ALT knob turn.
  - `changeSelectedAltitude` now delegates directly to stock `AltitudeSelectManager` whenever no approach/minimums stop snapping is active, properly handles accelerated multi-step `delta` values and `delta === 0`, and always publishes `alt_select_is_initialized` + sets `this.isInitialized = true` when snapping is active.

### Recent Fixes (`v2.2.6`)
- **Carenado CT182T POH Airspeed Tape V-Speed Bugs & EIS Gauge Corrections**:
  - Strictly scoped to the **Carenado CT182T Skylane G1000** (100% no-op on all other MSFS 2020 and MSFS 2024 aircraft):
    - **PFD Airspeed Tape V-Speed Bug Defaults & `TMR/REF` Restore Defaults**: Fixes Carenado's incorrect stock V-speed defaults (`Vg=69`, `Vx=84`, `Vy=95`) to 182T Nav III POH values: **`Vg = 76 KIAS`** (Emergency Best Glide), **`Vr = 55 KIAS`**, **`Vx = 58 KIAS`** (Short-Field Takeoff obstacle speed), and **`Vy = 80 KIAS`** (Max Rate of Climb), while preserving any custom pilot-entered values in `TMR/REF`.
    - **Fixes C172S Copy-Paste EIS Bugs on MFD & PFD Reversionary Mode**:
      - **`System` Page RPM Gauge**: Replaces C172 `0–3000 RPM` (`2700` redline, altitude-stepped green arc) with authentic CT182T `0–2700 RPM` (`2000–2400` green, `2400–2700` red) and corrects `Engine`/`Lean` RPM redline from `2420` → **`2400 RPM`**.
      - **`Lean` & `System` Page Fuel Quantity Gauges**: Replaces C172 `0–30 GAL`/tank scale with **`0–43.5 GAL`/tank** (`87 GAL` total usable; Red `0–2.5`, Yellow `2.5–8`, Green `8–35`).
      - **`Engine` Page CHT Green Arc**: Corrects lower bound from `100 °F` → **`200–500 °F`**.
      - **`GAL REM` Fuel Totalizer Presets**: Updates `System → GAL REM` presets from C172 (`35` / `53 GAL`) to authentic 182T/T182T usable fuel (**`64 GAL`** tabs / **`87 GAL`** full).

### Recent Fixes (`v2.2.5`)
- **Restore Missing EIS `Lean` and `System` Pages on MSFS 2024 Beechcraft Baron G58**:
  - In **MSFS 2024**, the default Beechcraft Baron G58 `panel.xml` `<EngineDisplay>` omits `<LeanPage>` and `<SystemPage>` definitions, causing Working Title's `EngineMenu` to grey out and disable both the **`Lean`** and **`System`** softkeys.
  - Strictly scoped to Baron G58 airframes (`BE58` / `G58`, 2 engines) **and only when `gaugeConfig.leanPage` or `gaugeConfig.systemPage` is missing** (complete no-op on MSFS 2020 Baron G58 and all other MSFS 2020/2024 aircraft), the plugin now synthesizes authentic Baron G58 EIS pages via Working Title's native XML gauge parser during `onInstalled()`:
    - **`Lean` Page**: `MAN`, `RPM`, `FFLOW GPH`, twin 6-cylinder **`EGT °F`** (with **`Assist`** peak-detection / `ΔPEAK °F`), twin 6-cylinder **`CHT °F`** (with redline highlight), and full **`CYL SLCT`** cylinder cycling.
    - **`System` Page**: `MAN`, `RPM`, `OIL °C`, `OIL PSI`, `FUEL GAL`, **`Fuel Calc`** (`FFlow GPH`, `Gal Rem`, `Gal Used`, `Endur`, `Range NM`), and **`Electrical`** (`ALT LOAD`, `VOLTS`), plus working **`RST Fuel`** and **`GAL REM`** fuel totalizer presets updated to Baron G58 usable fuel capacities (**`136 GAL`** tabs / **`194 GAL`** full usable).

### Recent Fixes (`v2.2.4`)
- **Fix Double Colored Background on Active Highlighted Fields (#8)**:
  - Removed the static `background-color: cyan; color: black !important;` override on `.highlight-select.cyan, .highlight-select .cyan, .highlight-select > span` that painted a second non-blinking cyan box over child `<span>` elements (with a mismatched shade of cyan in MSFS 2024 vs `var(--highlight-color)`) on FPL rows, empty waypoint fields, and waypoint entry inputs.
  - Replaced with clean `.highlight-select .cyan { color: inherit; }` so stock G1000 `@keyframes pulse` highlights render cleanly as a single blinking selection box in both **MSFS 2020** and **MSFS 2024**.

### Recent Fixes (`v2.2.3`)
- **Persistent Stored Flight Plan Catalog, User Waypoints & Recent Waypoints Across MSFS Restarts (#7)**:
  - Migrated **`FPL – Flight Plan Catalog`**, **User Waypoints**, and **Recent Waypoints** from volatile CoherentGT `localStorage` (which MSFS clears on shutdown) to MSFS's native persistent profile **`DataStorage`** (`GetStoredData` / `SetStoredData` / `DeleteStoredData`) — the same built-in API Working Title's G1000 uses for persistent avionics settings in both **MSFS 2020** and **MSFS 2024**.
  - Stored flight plans (including complete SID, STAR, Instrument/Visual Approach, Runway, and Transition procedure details) are saved using a compact index key (`WTG1000_NXI_STORED_FPLS_IDX_V1`) plus **one small key per flight plan** (`WTG1000_NXI_STORED_FPL_<id>`), automatically cleaning up removed keys via `DeleteStoredData` when plans are deleted.
  - Automatically migrates any in-session legacy `localStorage` plans on first load and retains `localStorage` as a transparent fallback.
  - **Persistence Notes & Caveats**:
    - **Clean Exit Required**: MSFS buffers `DataStorage` in memory and flushes it to your local/cloud MSFS profile on clean shutdown (or when returning to the Main Menu and exiting). A hard crash (CTD) or Task Manager force-kill before MSFS flushes may lose plans added during that session.
    - **Profile-Backed Store**: Plans are stored inside MSFS's internal profile database rather than a standalone plain-text `.json` / `.pln` file on disk, so they cannot currently be hand-edited in Notepad or imported/exported as external `.pln` files (Temporary User Waypoints remain intentionally session-only, matching the real G1000 NXi).

### Recent Fixes (`v2.2.0` – `v2.2.2`)
- **Exclusive Pilot COM TX Green Highlight (#4)**:
  - Removed the stock `.transmit-selected` CSS fallback and resolved exclusive pilot TX selection via `COM TRANSMIT:1`, `COM TRANSMIT:2`, and `PILOT TRANSMITTER TYPE` (`0` = COM1, `1` = COM2) so COM2 immediately reverts to white when selecting COM1 TX only (even on audio panels where copilot TX stays on COM2).
- **Stored Flight Plan Catalog Preserves Full Procedures (#5)**:
  - `FPL – Flight Plan Catalog` now saves and restores complete flight plan procedures (**Departure SID**, **Arrival STAR**, **Instrument & Visual Approaches**, **Runways**, and **Transitions**), displays saved procedure tags (`[SID/STAR/APR]`) and procedure waypoint counts in the catalog, and cleanly inverts Origin/Enroute/Destination on `Activate Inverted`.
- **Authentic Separate COMM Frequency Identification Box (#6)**:
  - Keeps `COM1` and `COM2` frequencies at full stock `24px` size with the active transmitting COM frequency rendered in authentic **Garmin green (`#00ff00`)**.
  - Displays the tuned active COM station identifier and full facility type (e.g., **`KPAE TOWER`**, **`KAWO CTAF`**, **`KPAE ATIS`**, **`KPAE GROUND`**, **`EMERGENCY`** on `121.500`) in centered green inside a **separate dedicated dark box directly underneath the COM header** on PFD, MFD Map pages, and MFD Reversionary mode (auto-hiding on full-height MFD menu pages like FPL/AUX so it never covers page headers, and deferring to 3rd-party aircraft that draw their own COM ident).
- **RAIM Prediction Auto-Defaults to Loaded Approach `MAPt` & Live FPL ETA** (`v2.2.0`):
  - When an approach is loaded in the active flight plan, `Aux – GPS Status → RAIM Prediction` automatically populates **Waypoint** with the approach's **Missed Approach Point (`MAPt`)** (instead of the destination aerodrome) and dynamically computes **ARV Time** and **ARV Date** from the active flight plan's remaining leg distance and groundspeed (with UTC midnight rollover).
  - Manual pilot edits to Waypoint, ARV Time, or ARV Date are preserved, and `MENU → Reset to FPL MAPt / ETA` snaps back to live flight-plan values at any time.

### Recent Fixes (`v2.1.0`)
- **Aircraft `Engine` Softkey Delegation (#1)**: Custom MFD pages (`Aux – GPS Status`, `Aux – System Status`, `WPT – Airport Information`, `FPL – Flight Plan Catalog`, `WPT – User WPT Information`, and MFD Reversionary root) delegate the **`Engine`** softkey to the aircraft's live root menu `Engine` handler so aircraft with dedicated **`EIS – Engine`** pages (e.g., COWS DA40/DA42) open them properly.
- **3rd-Party & Native GPS Failure Detection (#2)**: `Aux – GPS Status` and `Aux – System Status` monitor COWS DA40/DA42 GPS circuit breakers (`L:CB_GP1` / `L:CB_GP2`), MSFS **`PARTIAL PANEL GPS`**, and Working Title **`avionicscomputer_state_1` / `avionicscomputer_state_2`** (`GIA1` / `GIA2`) bus states — showing **`NO SOLUTION`**, **`GPS1/GPS2 FAIL`**, zeroed bars, `Active GPS` failover (`GPS1 → GPS2 → NONE`), and red **`✕`** LRU status.
- **Double-Column EIS Responsive Layout (#3)**: Fluid fractional grids, dynamic container/EIS width measurement, compact typography below `800px`, and dynamically scaled SVGs so double-column EIS aircraft (e.g., FSReborn FSR500, Baron G58, DA62) fit cleanly inside `1024×768` with zero horizontal clipping.

### Core Real-World G1000 NXi Avionics Fixes Included
- **Missed-Approach `Load?` Continuity**: `PROC → Select Approach → Load?` while inbound to or holding at the final missed-approach fix preserves the active missed leg and hold with zero LNAV jump or bank transient.
- **CCW Small FMS Knob 4-Tab Waypoint Submenu**: Instant access to `Flight Plan`, `Nearest`, `Recent`, and `User` waypoints on every ident input field.
- **MFD `Wide` / `Narrow` FPL View + `CUM` / `Leg-Leg`**: Full `FUEL REM`, `ETE`, `ETA`, and `BRG` columns via the `View` softkey.
- **`Aux – GPS Status` & `Aux – System Status`**: Restores both missing MFD AUX pages with live telemetry, responsive single- & double-column EIS layout, auto-MAPt RAIM prediction, and LRU/GPS failure reporting.
- **Approach `ALT` Outer Knob Snapping** (*Garmin Pilot's Guide* p. 49): Snaps smoothly through published approach stepdown altitudes and minimums.
- **Seamless ILS/LOC Automatic `GPS → LOC` (`Nav-to-Nav`) + `GS` Capture** (*Pilot's Guide* pp. 352, 360–363): Fixes cases where stock WTG1000 failed to auto-switch CDI from GPS to LOC or missed glideslope capture on localizer intercept.
- **36-Component Avionics Failure Engine (`Garmin 190-02177-00`) & Manual `DISPLAY BACKUP` Reversionary Mode**: Full cascading LRU dependency graph, subtle non-Red-X pitot/static blockages, and authentic manual **`DISPLAY BACKUP`** native PFD-on-MFD Reversionary Display.
- **14 Pilot Usability Enhancements**: `ACT Leg` softkey, Along-Track Offset (`ATK OFS`), Direct-To VNV offset, Facility Name/City search, `Hold at Present Position (PPOS)`, Stored Flight Plan Catalog, User Waypoints synced PFD↔MFD, Nearest Frequencies, Map Pointer snap/measure, Temperature Compensation (`Temp Comp`), Closest Point of FPL, and 2-second `121.500 MHz` emergency COM hold.

---

## Manual Installation Guide (Without Using an `.exe` Installer)

You do **not** need any installer executable to install this mod. It is a standard MSFS Community add-on package.

### Step 1 — Locate Your MSFS `Community` Folder (MSFS 2020 or MSFS 2024)
Choose the path matching your simulator and edition:

- **MSFS 2020 — Steam Edition (Default):**
  ```text
  %APPDATA%\Microsoft Flight Simulator\Packages\Community
  ```
- **MSFS 2020 — Microsoft Store / Xbox Game Pass (Default):**
  ```text
  %LOCALAPPDATA%\Packages\Microsoft.FlightSimulator_8wekyb3d8bbwe\LocalCache\Packages\Community
  ```
- **MSFS 2024 — Steam Edition (Default):**
  ```text
  %APPDATA%\Microsoft Flight Simulator 2024\Packages\Community
  ```
- **MSFS 2024 — Microsoft Store / Xbox Game Pass (Default):**
  ```text
  %LOCALAPPDATA%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\Packages\Community
  ```

- **Custom Install Location (If You Moved Packages to Another Drive):**
  Open `UserCfg.opt` in Notepad (located in the parent folder of `Packages` above) and scroll to the very last line:
  ```text
  InstalledPackagesPath "D:\MSFS\Packages"
  ```
  Your `Community` folder is `<InstalledPackagesPath>\Community` (e.g., `D:\MSFS\Packages\Community`).

### Step 2 — Extract & Copy the Package Folder
1. **Close Microsoft Flight Simulator** if it is currently running.
2. Download the latest `1-G1000NXi-Avionics-Enhancements-v*.zip` from GitHub Releases and extract it.
3. Copy the **`wtg1000-nxi-enhancements`** folder directly into your `Community` folder.

> [!IMPORTANT]
> **Avoid Nested Folders!** After copying, verify that `manifest.json` sits directly inside `Community\wtg1000-nxi-enhancements\`:
> ```text
> Community\
> └── wtg1000-nxi-enhancements\
>     ├── layout.json
>     ├── manifest.json
>     └── html_ui\
>         ├── Plugins\wtg1000-nxi-enhancements.xml
>         └── WTG1000NxiEnhancements\wtg1000-nxi-enhancements.js
> ```
> If you accidentally end up with `Community\1-G1000NXi-Avionics-Enhancements-v...\wtg1000-nxi-enhancements\`, MSFS will **not** load the package. Move the inner `wtg1000-nxi-enhancements` folder up one level.

### Step 3 — Verify Inside MSFS
1. Launch MSFS 2020 or MSFS 2024 and load into any G1000 NXi aircraft (e.g., Cessna 172 Skyhawk G1000, COWS DA40/DA42, FSReborn FSR500).
2. Confirm your active transmitting COM frequency and station facility name appear in **green** in the top-right COM header on both PFD and MFD.
3. Rotate the **Large FMS Knob** to the **`AUX`** page group and rotate the **Small FMS Knob** to verify **`Aux – GPS Status`** (with auto-MAPt & FPL ETA RAIM Prediction) and **`Aux – System Status`** appear and fit cleanly beside your aircraft's EIS strip.

### Uninstalling
1. Close MSFS.
2. Delete the `Community\wtg1000-nxi-enhancements` folder.

---

## Companion Avionics Failure Instructor Station (`instructor-station/`)
A lightweight, failures-only browser console is included in [`instructor-station/`](instructor-station/README.md) for triggering all 36 Garmin `190-02177-00` G1000 NXi failures in MSFS 2020 & MSFS 2024:
- **Quick Scenarios:** 12 one-click IFR checkride failure presets (AHRS, ADC, insidious Pitot/Static blockages, Magnetometer, Dual GPS, WAAS/RAIM, GIA1 cascade, PFD/MFD dark, AP servo).
- **Specific System Failures:** Individual toggle controls for all 36 components with real-time cascade highlighting, live cockpit alert preview, bidirectional red **`DISPLAY BACKUP`** sync, and quick search/active-fault filter.
- **iPad / Tablet LAN Access:** Accessible locally at `http://localhost:8780/` and from any tablet/phone on your Wi-Fi network via the LAN URL displayed in the header.

### How to Run the Instructor Station
1. **Install the G1000 mod first:** Make sure `wtg1000-nxi-enhancements` is installed in your MSFS 2020 or MSFS 2024 `Community` folder.
2. **Get the `.exe`:**
   - **Pre-built (easiest):** Download `2-G1000NXi-Failure-Instructor-Station-v1.0.0.zip` from [GitHub Releases](https://github.com/slavadon/msfs-g1000nxi-enhancements/releases) and extract `G1000NXi-Failure-Instructor-Station.exe`.
   - **Or build from source (Windows 10/11, no SDK/NuGet required):**
     ```powershell
     powershell -ExecutionPolicy Bypass -File .\scripts\build-instructor-station.ps1
     ```
     This compiles `dist\G1000NXi-Failure-Instructor-Station.exe` (~69 KB) and runs the built-in self-tests.
3. **Launch:** Double-click `G1000NXi-Failure-Instructor-Station.exe` (or run `.\dist\G1000NXi-Failure-Instructor-Station.exe` from PowerShell).
   - It automatically connects to MSFS 2020 / MSFS 2024 via SimConnect (you can start it before or after launching MSFS) and opens **`http://localhost:8780/`** in your default browser.
   - Leave the console window open while flying; press `Ctrl+C` or close the window to stop it.
4. **Connect from an iPad / Tablet / Second Device over LAN:**
   - Copy the **`Tablet / LAN: http://<your-PC-IP>:8780/`** URL shown in the console window or top bar and open it in Safari/Chrome on any device on the same Wi-Fi/network.
   - If Windows Firewall prompts when launching, allow access for your active network profile so LAN devices can reach port `8780`.
5. **Optional flags:** `--port 8780` (custom port), `--headless` / `--no-browser` (don't auto-open local browser), `--self-test` (run built-in C# tests and exit).

Full details and troubleshooting: [`instructor-station/README.md`](instructor-station/README.md).

---

## Contributing
Want to submit a bug fix or aircraft compatibility patch? See [CONTRIBUTING.md](CONTRIBUTING.md) for the quick-start fork/PR workflow and validation steps.
