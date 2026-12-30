# `wtg1000-nxi-enhancements` Modular Source Architecture

`scripts/build.ps1` assembles all `*.js` modules in this directory in numeric order into the single zero-dependency Community package file:
`package/wtg1000-nxi-enhancements/html_ui/WTG1000NxiEnhancements/wtg1000-nxi-enhancements.js`

## Module Map

| File | Scope | Upstream-Yielding Guard |
| :--- | :--- | :--- |
| `00-header.js` | Plugin header, SDK/BasePlugin resolution, singleton guard | Prevents duplicate installation across reloads |
| `01-missed-approach-fms.js` | **Core G1000 / `garminsdk`**: Missed-approach `Load?` continuity & hold preservation *(see `docs/upstream/packet-2-garminsdk-missed-approach-load.md`)* | Yields automatically if `origCanApproachLoad()` natively returns `true` |
| `02-waypoint-submenu.js` | **Core G1000**: CCW Small FMS Knob 4-tab Waypoint Submenu (`Flight Plan` / `Nearest` / `Recent` / `User`) | Delegates to stock input when not opened via CCW |
| `03-usability-batch1.js` | **Core G1000**: `ACT Leg`, FPL Section Headers, WPT Info shortcuts, Hold at PPOS, 2s `121.50` COM hold | Non-destructive softkey/menu wrappers |
| `04-usability-batch2-aux-pages.js` | **Core G1000**: MFD `Wide`/`Narrow` FPL + `CUM`, Persistent `FPL – Flight Plan Catalog` (`DataStorage`), User WPTs, Nearest Freqs/WPTs, `Aux – GPS Status` (with auto-`MAPt` RAIM), `Aux – System Status` | Responsive layout for single- & double-column EIS; delegates `Engine` softkey to host aircraft |
| `05-alt-knob-approach-snap.js` | **Core G1000**: Approach `ALT` outer-knob stepdown & minimums snapping | Activates only on loaded approach with published constraints/minimums |
| `06-ils-nav-to-nav.js` | **Core G1000**: Automatic ILS/LOC `GPS → LOC` Nav-to-Nav transition & GS capture | Respects manual pilot CDI switches |
| `07-avionics-failure-engine.js` | **Training Add-On**: Garmin `190-02177-00` 36-component cascading LRU failure engine & manual `DISPLAY BACKUP` native PFD-on-MFD reversionary mode | Inert when failure mask is `0` |
| `08-navcom-green-display.js` | **Core G1000**: Exclusive pilot COM TX green highlight & separate COMM Station ID box | Auto-yields if host aircraft renders its own custom COM station ID (`hasNativeCustomComIdent`) |
| `09-aircraft-baron-g58.js` | **Aircraft Patch (MSFS 2024)**: Restores missing Beechcraft Baron G58 EIS `<LeanPage>` & `<SystemPage>` + `136/194 GAL` presets *(see `docs/upstream/packet-1-baron-g58-msfs2024-eis.md`)* | Strictly gated to Baron G58 AND yields immediately if `gc.leanPage && gc.systemPage` already exist |
| `10-aircraft-carenado-ct182t.js` | **Aircraft Patch (3rd-Party)**: Carenado CT182T POH V-speed defaults (`76/55/58/80`) & C172 copy-paste EIS fixes (`2400 RPM`, `43.5 GAL`, `200–500°F CHT`, `64/87 GAL`) | Strictly gated to Carenado CT182T AND yields automatically if Carenado updates stock speeds or EIS gauges |
| `12-display-power.js` | **G36 / G58**: PFD on with the battery, MFD with the avionics master | Yields to any `<Electric>` rule in the aircraft's `panel.xml`; falls back to stock if the circuit names aren't found |
| `12-taws-dont-sink-takeoff-only.js` | **All aircraft**: TAWS "DON'T SINK" only during the departure climb | Only where the aircraft's `panel.xml` has the alert |
| `13-cas-g36-g58.js` | **G36 / G58 CAS**: gear warning from the horn rule (replaces Asobo's `CHECK GEAR`), `FUEL IMBAL` advisory, gear horn trigger | Strictly gated to G36 / G58; skipped if the panel already has `FUEL IMBAL` |
| `14-voice-alert-once.js` | **All aircraft**: `<Once>` voice alerts (e.g. "TAWS system test OK") are heard, once | Other alerts unchanged |
| `15-lean-assist-cylinders.js` | **All aircraft**: lean assist peak is the true peak (`ΔPEAK` never positive); G58 twin cylinder layout | Wraps WT's `CylinderSet` |
| `16-fuel-totalizer-ground-sync.js` | **All aircraft**: `GAL REM` re-syncs to the tanks on the ground with the engines off | Untouched in the air or with an engine running |
| `17-pfd-reversionary-eis.js` | PFD reversionary mode: starts on the Engine page with root softkeys, so page and softkeys agree. The G36 and G58 Lean and System pages (`09`, `11`) are now added on the PFD too | PFD only; other softkey levels are left alone |
| `99-plugin-bootstrap.js` | `WTG1000NxiEnhancementsPlugin` lifecycle hooks & `sdk.registerPlugin(...)` | — |
