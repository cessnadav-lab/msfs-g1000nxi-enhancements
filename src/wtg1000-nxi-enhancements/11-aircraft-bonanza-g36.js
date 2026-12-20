    // =========================================================================
    // 12. Beechcraft Bonanza G36 EIS Engine Page (Garmin G36 pilot's guide)
    // =========================================================================
    // Brings the stock G36 Engine page in line with the Garmin G1000 EIS graphic for the A36/G36:
    //   - MAN and RPM drawn as Garmin single-needle dials (WT's dial positions its needle as if the
    //     scale started at 0, so a 10-35 MAN scale can't be drawn correctly by the stock gauge).
    //   - FFLOW GPH: ticks every 3 GPH, green 3-27 / red 27-30, digital readout on the title row.
    //   - CHT: no ticks, cylinder number in the pointer. OIL PRESS -> OIL PRES. BUS VOLTS: Garmin's
    //     narrower green band. FUEL QTY: 0-37 scale, eighth ticks (quarters long), "0" / "37" only.
    // Also adds the Lean and System pages (the stock G36 panel.xml defines only the Engine page;
    // WT implements both pages and their softkeys once the config declares them), written to the
    // Garmin G36 graphics. Gauges are recognised by the stock panel.xml IDs (title as a fallback),
    // and every change is applied to the gauge configuration before WT renders it, using the shared
    // helpers and the custom-gauge dispatch in section 10b. Strictly scoped to the G36.
    let bonanzaG36EisPatched = false;

    function isBonanzaG36Airframe() {
        try {
            if (typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') return false;
            const title = String(SimVar.GetSimVarValue('TITLE', 'string') || '');
            const model = String(SimVar.GetSimVarValue('ATC MODEL', 'string') || '');
            const combined = title + ' ' + model;
            if (/(?:^|[^A-Z0-9])(?:G58|BE58)(?:[^A-Z0-9]|$)|BARON/i.test(combined)) return false;
            if (/(?:^|[^A-Z0-9])(?:V35[A-Z]?|F33[A-Z]?|[ABG]36T[CP]|TC|TP|TURBO|TURBINE)(?:[^A-Z0-9]|$)|TURBO\s*BONANZA|BONANZA\s*(?:V35|F33|T[CP])/i.test(combined)) return false;
            if (!(/(?:^|[^A-Z0-9])(?:G36|BE36)(?:[^A-Z0-9]|$)|BONANZA\s*G36/i.test(combined))) return false;
            const engCnt = Number(SimVar.GetSimVarValue('NUMBER OF ENGINES', 'number') || 0);
            if (engCnt > 1) return false;
            return true;
        } catch (e) {
            return false;
        }
    }

    const WTE_SINGLE_DIAL_TYPE = 'WTE_SingleDial';

    // Dial sweep measured from the Garmin G36 graphic, in degrees from straight up (clockwise positive):
    // the scale starts low on the left and ends just below horizontal on the right.
    const WTE_G36_DIAL_BEGIN = -122;
    const WTE_G36_DIAL_END = 106;

    // Manifold pressure: linear 10-35 in. Hg, ticks every 5, A36/G36 POH green arc 15.0-29.6.
    const WTE_G36_MAN = {
        min: 10, max: 35,
        scale: null,
        ticks: [10, 15, 20, 25, 30, 35],
        zones: [
            { color: 'white', begin: 10, end: 15 },
            { color: 'green', begin: 15, end: 29.6 },
            { color: 'white', begin: 29.6, end: 35 }
        ],
        quantum: 0.1,
        title: 'MAN IN HG'
    };

    // RPM: non-linear, measured from the Garmin graphic ([rpm, degrees from up]). 0-1700 is compressed
    // into the lower-left of the arc; above 1700 ticks are 200-400 RPM apart. Green 1800-2700 per the
    // A36/G36 POH (the green starts just past the 1700 tick in the graphic); red 2700-3000.
    const WTE_G36_RPM = {
        min: 0, max: 3000,
        scale: [[0, -122], [1000, -47.6], [1700, 4.8], [2100, 35.6], [2300, 52.9], [2500, 68.5], [2700, 83], [3000, 106]],
        ticks: [0, 1000, 1700, 2100, 2300, 2500, 2700, 3000],
        zones: [
            { color: 'white', begin: 0, end: 1800 },
            { color: 'green', begin: 1800, end: 2700 },
            { color: 'red', begin: 2700, end: 3000 }
        ],
        quantum: 10,
        title: 'RPM'
    };

    // Fuel flow: 0-30 GPH, ticks every 3 (10 divisions), no bar below 3, green 3-27.4, red 27.4-30
    // (the red starts just past the 27 tick in the Garmin graphic; 27.4 is also the stock limit).
    const WTE_G36_FFLOW = {
        min: 0, max: 30, graduation: 3,
        zones: [{ color: 'green', begin: 3, end: 27.4 }, { color: 'red', begin: 27.4, end: 30 }]
    };

    // FFLOW digital readout size: Garmin's digits are ~1.2x the title (15). "25.5" at 18 still clears
    // "FFLOW GPH" on the title row.
    const WTE_G36_FFLOW_VALUE_FONT = 18;

    // Bus volts: green 24-30 V (the Garmin EIS guide's BUS VOLTS reversion limits are < 24 and > 30),
    // on a 0-33 V scale: with that scale the band edges land exactly where the Garmin graphic draws
    // them (yellow from 10 V at 0.31 of the bar, green 0.73-0.91, yellow to the end). The stock gauge
    // is 0-24 V with bands at 5/12/20/24.
    // ALT LOAD % (NXi manual Figure 3-2): green to 100 %, yellow 100-110 %; the bar ends at 110.
    const WTE_G36_ALTLOAD = {
        min: 0, max: 110,
        zones: [
            { color: 'green', begin: 0, end: 100 },
            { color: 'yellow', begin: 100, end: 110 }
        ]
    };

    const WTE_G36_VOLTS = {
        min: 0, max: 33,
        zones: [
            { color: 'yellow', begin: 10, end: 24 },
            { color: 'green', begin: 24, end: 30 },
            { color: 'yellow', begin: 30, end: 33 }
        ]
    };

    // Fuel quantity: 0-37 gal per tank (usable), red radial at 0, yellow below 13 gal (the
    // EIS reversion threshold), green above. Ticks at every eighth of the scale.
    const WTE_G36_FUEL = {
        min: 0, max: 37, caution: 13
    };

    // Fuel flow leaning pointer (Garmin G1000 EIS guide for the A36/G36, table 7.2.1 "Fuel Flow Leaning"):
    // a leaning reference for Max Power Climb (MPC) and Cruise Climb, by altitude in 2000 ft steps.
    // [altitude ft, MPC GPH, Cruise Climb GPH]. Altitude is pressure altitude (the guide only says
    // "altitude"); it is clamped to the table's range.
    const WTE_G36_LEAN_TABLE = [
        [0, 25.7, 23.7], [2000, 25.7, 23.7], [4000, 25.1, 23.1], [6000, 24.0, 22.0], [8000, 22.4, 20.4],
        [10000, 20.9, 18.9], [12000, 19.6, 17.6], [14000, 18.8, 16.8], [16000, 17.9, 15.9]
    ];
    // Shown above 2530 RPM (MPC column), or while fuel flow is above the Cruise Climb value (Cruise
    // Climb column). Once shown, it stays up until RPM is clearly below the threshold and fuel flow is
    // clearly below the Cruise Climb value, so leaning to the pointer in a cruise climb doesn't hide it.
    const WTE_G36_LEAN_MPC_RPM = 2530;
    const WTE_G36_LEAN_RPM_HYST = 20;
    const WTE_G36_LEAN_FF_HYST = 1.5;

    /**
     * Leaning pointer target. Pure function (testable): returns { show, target, mpc }.
     * `wasShown` is the previous `show` and `wasMpc` is the previous `mpc`, for separate hysteresis.
     */
    function wteG36LeaningTarget(altFt, rpm, ffGph, wasShown, wasMpc) {
        const t = WTE_G36_LEAN_TABLE;
        let alt = Number(altFt) || 0;
        if (alt < t[0][0]) alt = t[0][0];
        if (alt > t[t.length - 1][0]) alt = t[t.length - 1][0];
        let mpcVal = t[t.length - 1][1], ccVal = t[t.length - 1][2];
        for (let i = 1; i < t.length; i++) {
            if (alt <= t[i][0]) {
                const a = t[i - 1], b = t[i];
                const f = (alt - a[0]) / ((b[0] - a[0]) || 1);
                mpcVal = a[1] + (b[1] - a[1]) * f;
                ccVal = a[2] + (b[2] - a[2]) * f;
                break;
            }
        }
        const prevMpc = !!wasMpc;
        const prevCc = !!(wasShown && !prevMpc);
        const mpc = rpm > WTE_G36_LEAN_MPC_RPM - (prevMpc ? WTE_G36_LEAN_RPM_HYST : 0);
        const climb = ffGph > ccVal - (prevCc ? WTE_G36_LEAN_FF_HYST : 0);
        const show = rpm > 500 && (mpc || climb);
        return { show: show, target: mpc ? mpcVal : ccVal, mpc: mpc };
    }

    // CHT pointer label. The real EIS shows the hottest cylinder's number; the sim models one CHT,
    // so this is fixed.
    const WTE_G36_CHT_CYLINDER = '1';

    // Stock G36 (MSFS 2024) panel.xml Engine-page gauge IDs.
    const WTE_G36_GAUGE_IDS = {
        MANIN_Gauge: 'man', Piston_RPMGauge: 'rpm', Piston_FFlowGauge: 'fflow', Piston_ChtGauge: 'cht',
        Piston_OilPressGauge: 'oilp', Piston_VoltsGauge: 'volts', Piston_FuelGauge: 'fuel',
        Piston_AltLoad: 'altload', Piston_OilTempGauge: 'oiltemp'
    };

    // Display smoothing (time constants, seconds) for the electrical bars. The sim's electrical
    // solver switches a bus between sources instantly (alternator cut-in/out, ALT switch), so the
    // pointers jumped. The Garmin EIS filters its readouts; ease each pointer toward the true value
    // with a first-order lag on real elapsed time (~95 % of a step in 3 tau). Display-only: the
    // simvars and alerts are unchanged.
    const WTE_G36_SMOOTH_TAU = { altload: 0.8, volts: 0.5 };

    /** Wraps a gauge value logic (getValueAsNumber) in a first-order lag with time constant tau. */
    function wteSmoothedLogic(inner, tau) {
        if (!inner || typeof inner.getValueAsNumber !== 'function' || inner.__wteSmoothed) return inner;
        var y = NaN, t = 0;
        var out = {
            __wteSmoothed: true,
            getValueAsNumber: function () {
                var x = Number(inner.getValueAsNumber());
                var now = Date.now();
                if (!isFinite(x)) return x;
                if (!isFinite(y)) { y = x; t = now; return y; }
                var dt = (now - t) / 1000;
                t = now;
                if (!(dt > 0)) return y;
                if (dt > 2) { y = x; return y; }          // paused / long gap: snap, don't crawl
                y += (x - y) * (1 - Math.exp(-dt / tau));
                if (Math.abs(x - y) < 0.01) y = x;
                return y;
            },
            getValueAsString: function () { return String(out.getValueAsNumber()); }
        };
        return out;
    }

    function wteSmoothG36Values(cfg, tau) {
        if (!cfg || !(tau > 0)) return;
        if (cfg.value1) cfg.value1 = wteSmoothedLogic(cfg.value1, tau);
        if (cfg.value2) cfg.value2 = wteSmoothedLogic(cfg.value2, tau);
        if (cfg.value) cfg.value = wteSmoothedLogic(cfg.value, tau);
    }

    /** Classifies a stock G36 gauge spec: by stock ID, else by title/unit text (and gauge type). */
    function wteG36GaugeRole(g) {
        const cfg = g && g.configuration;
        if (!cfg) return null;
        if (cfg.id && WTE_G36_GAUGE_IDS[cfg.id]) return WTE_G36_GAUGE_IDS[cfg.id];
        const type = String(g.gaugeType || '');
        if (type === 'Cylinder' || type === 'TwinCylinder' || type === 'Text') return null;
        const text = (String(cfg.title || '') + ' ' + String(cfg.unit || '')).toUpperCase().replace(/\s+/g, ' ');
        if (type === 'Circular' && /\bMAN\b/.test(text)) return 'man';
        if (type === 'Circular' && /\bRPM\b/.test(text)) return 'rpm';
        if (/FFLOW|FUEL FLOW/.test(text)) return 'fflow';
        if (/\bCHT\b/.test(text)) return 'cht';
        if (/OIL PRES/.test(text)) return 'oilp';
        if (/OIL TEMP/.test(text)) return 'oiltemp';
        if (/BUS VOLT|\bVOLTS\b/.test(text)) return 'volts';
        if (/ALT LOAD/.test(text)) return 'altload';
        if (/FUEL QTY|FUEL QUANTITY/.test(text)) return 'fuel';
        return null;
    }

    /**
     * Draws a Garmin-style single-needle dial (pure DOM/SVG; shares wteSvg / wtePolar / wteArcPath
     * with the twin dial). opts: { min, max, scale, ticks, zones, quantum, title }.
     * `scale` is an optional [[value, degreesFromUp], ...] table; without it the scale is linear over
     * the G36 sweep. Returns { setValue(v), setAlert(bool) }.
     */
    function wteBuildSingleDial(container, opts) {
        const W = 148, H = 116;
        const cx = 74, cy = 56, R = 54;
        const BAND_W = 6;
        const min = opts.min, max = opts.max;
        const span = (max - min) || 1;
        const scale = Array.isArray(opts.scale) && opts.scale.length >= 2 ? opts.scale : null;
        const az = function (v) {
            if (v < min) v = min;
            if (v > max) v = max;
            if (scale) {
                if (v <= scale[0][0]) return scale[0][1];
                for (let i = 1; i < scale.length; i++) {
                    if (v <= scale[i][0]) {
                        const a = scale[i - 1], b = scale[i];
                        return a[1] + (b[1] - a[1]) * (v - a[0]) / ((b[0] - a[0]) || 1);
                    }
                }
                return scale[scale.length - 1][1];
            }
            return WTE_G36_DIAL_BEGIN + (WTE_G36_DIAL_END - WTE_G36_DIAL_BEGIN) * ((v - min) / span);
        };
        const aMin = az(min), aMax = az(max);

        const root = document.createElement('div');
        root.className = 'wte_single_dial_container';
        root.style.position = 'relative';
        root.style.width = '100%';
        container.appendChild(root);
        const svg = wteSvg('svg', { viewBox: '0 0 ' + W + ' ' + H, width: '100%' }, root);
        svg.style.display = 'block';

        // Color bands just inside the white scale arc.
        const zones = opts.zones || [];
        for (let i = 0; i < zones.length; i++) {
            const z = zones[i];
            const b = Math.max(min, Math.min(max, z.begin));
            const e = Math.max(min, Math.min(max, z.end));
            if (!(e > b)) continue;
            wteSvg('path', { d: wteArcPath(cx, cy, R - BAND_W / 2 - 0.5, az(b), az(e)), fill: 'none', stroke: z.color, 'stroke-width': BAND_W }, svg);
        }
        wteSvg('path', { d: wteArcPath(cx, cy, R, aMin, aMax), fill: 'none', stroke: 'white', 'stroke-width': 1 }, svg);

        // Ticks run inward past the color band (so they show on white bands too); longer at the ends.
        const ticks = Array.isArray(opts.ticks) && opts.ticks.length >= 2 ? opts.ticks : [min, max];
        for (let i = 0; i < ticks.length; i++) {
            const isEnd = i === 0 || i === ticks.length - 1;
            const len = isEnd ? 13 : 11;
            const p1 = wtePolar(cx, cy, R - len, az(ticks[i]));
            const p2 = wtePolar(cx, cy, R, az(ticks[i]));
            wteSvg('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: 'white', 'stroke-width': isEnd ? 1.5 : 1 }, svg);
        }

        // Scale labels at the arc ends: min just left of the lower-left end, max under the right end.
        const fmtLabel = function (v) { return String(Math.round(v * 10) / 10); };
        const pMin = wtePolar(cx, cy, R, aMin), pMax = wtePolar(cx, cy, R, aMax);
        const tMin = wteSvg('text', { x: pMin.x - 1, y: pMin.y + 11, fill: 'white', 'font-size': 12, 'text-anchor': 'end' }, svg);
        tMin.textContent = fmtLabel(min);
        const tMax = wteSvg('text', { x: Math.min(pMax.x, W - 16), y: pMax.y + 13, fill: 'white', 'font-size': 12, 'text-anchor': 'middle' }, svg);
        tMax.textContent = fmtLabel(max);

        // Title under the hub, digital readout below it.
        const title = wteSvg('text', { x: cx, y: cy + 33, fill: 'white', 'font-size': 13, 'text-anchor': 'middle' }, svg);
        title.textContent = opts.title || '';

        // Needle: thin shaft from the hub into a diamond head that stops just short of the scale arc.
        const needle = wteSvg('g', null, svg);
        const tipY = cy - (R - 3);
        const wideY = cy - (R - 10);
        const rootY = cy - (R - 17);
        const HW = 4.5, SW = 0.9;
        wteSvg('path', {
            d: 'M ' + cx + ' ' + tipY
                + ' L ' + (cx - HW) + ' ' + wideY + ' L ' + (cx - SW) + ' ' + rootY + ' L ' + (cx - SW) + ' ' + (cy - 5)
                + ' L ' + (cx + SW) + ' ' + (cy - 5) + ' L ' + (cx + SW) + ' ' + rootY + ' L ' + (cx + HW) + ' ' + wideY + ' Z',
            fill: 'white', stroke: 'black', 'stroke-width': 0.4, 'stroke-linejoin': 'round'
        }, needle);
        wteSvg('circle', { cx: cx, cy: cy, r: 6.5, fill: 'rgb(40,40,40)', stroke: 'rgb(90,90,90)', 'stroke-width': 0.8 }, svg);

        const q = opts.quantum > 0 ? opts.quantum : 1;
        const decimals = q < 1 ? (String(q).split('.')[1] || '').length : 0;
        const readout = wteSvg('text', { x: cx, y: H - 3, fill: 'white', 'font-size': 24, 'text-anchor': 'middle' }, svg);
        const colorFor = function (v) {
            // Clamp like the needle, so an overspeed past the scale end stays red (not white).
            // Iterate in reverse to match painter's order (narrow red/yellow zones declared after a base zone win).
            const cv = Math.max(min, Math.min(max, v));
            for (let i = zones.length - 1; i >= 0; i--) {
                const z = zones[i];
                if (cv >= z.begin && cv <= z.end) {
                    const c = String(z.color).toLowerCase();
                    return (c === 'red' || c === 'yellow') ? c : 'white';
                }
            }
            return 'white';
        };

        const api = {
            setValue: function (v) {
                if (typeof v !== 'number' || isNaN(v)) return;
                needle.setAttribute('transform', 'rotate(' + az(v).toFixed(2) + ' ' + cx + ' ' + cy + ')');
                const r = Math.round(v / q) * q;
                const txt = decimals > 0 ? r.toFixed(decimals) : String(Math.round(r));
                if (readout.textContent !== txt) readout.textContent = txt;
                readout.setAttribute('fill', colorFor(v));
            },
            setAlert: function (on) {
                readout.style.animation = on ? 'AlertBlink 1s infinite' : '';
            }
        };
        api.setValue(min);
        return api;
    }

    /** Renders a single dial for a spec tagged with `__wteDialOpts`. Throws on failure (caller falls back). */
    function wteRenderSingleDial(spec, logicHost, container) {
        const cfg = spec.configuration;
        const opts = spec.__wteDialOpts;
        if (!cfg || !cfg.value1 || !opts || !logicHost || typeof logicHost.addLogicAsNumber !== 'function') {
            throw new Error('single dial: missing value, options or logic host');
        }
        const wrap = document.createElement('div');
        wrap.className = 'abstract_gauge_container' + (cfg.id ? ' ' + cfg.id : '');
        if (cfg.id) wrap.setAttribute('data-checklist', cfg.id);
        const dial = wteBuildSingleDial(wrap, opts);
        dial.setValue(logicHost.addLogicAsNumber(cfg.value1, function (v) { dial.setValue(v); }, 2));
        if (cfg.redBlink) {
            dial.setAlert(logicHost.addLogicAsNumber(cfg.redBlink, function (v) { dial.setAlert(v !== 0); }, 0) !== 0);
        }
        container.appendChild(wrap);
    }
    WTE_CUSTOM_GAUGE_RENDERERS[WTE_SINGLE_DIAL_TYPE] = wteRenderSingleDial;

    function wteConstZones(list) {
        const zones = [];
        for (let i = 0; i < list.length; i++) {
            zones.push({ color: list[i].color, begin: wteConstLogic(list[i].begin), end: wteConstLogic(list[i].end) });
        }
        return zones;
    }

    /** WT clips a single horizontal gauge's end labels (its svg is 40 tall, labels sit at y=55). */
    function wteShowSingleHorizEndLabels(gaugeEl) {
        const svg = gaugeEl.querySelector('.single_horiz_container svg');
        const labels = svg && svg.querySelector('.ticklabels');
        if (!labels) throw new Error('single horizontal labels: gauge layout not found');
        svg.setAttribute('viewBox', '0 0 142 50');
        const texts = labels.getElementsByTagName('text');
        for (let i = 0; i < texts.length; i++) texts[i].setAttribute('y', '48');
    }

    /** FFLOW: show the "0" / "30" labels; readout Garmin-sized and white unless it's in the red. */
    function wteDecorateG36FuelFlow(gaugeEl, spec, logicHost) {
        if (gaugeEl.__wteG36FflowDone) return;
        wteShowSingleHorizEndLabels(gaugeEl);
        const svg = gaugeEl.querySelector('.single_horiz_container svg');
        // WT's value text is the end-anchored <text> at x=134 on the title row.
        let value = null;
        const texts = svg.getElementsByTagName('text');
        for (let i = 0; i < texts.length; i++) {
            if (texts[i].getAttribute('x') === '134' && texts[i].getAttribute('text-anchor') === 'end') { value = texts[i]; break; }
        }
        wteAddG36LeaningPointer(svg, spec, logicHost);
        if (value) {
            value.setAttribute('font-size', String(WTE_G36_FFLOW_VALUE_FONT));
            const cfg = spec.configuration;
            // Inline style wins over the fill attribute WT keeps setting from the color zones.
            const paint = function (v) { value.style.fill = (v > WTE_G36_FFLOW.zones[1].begin) ? 'red' : 'white'; };
            if (cfg && cfg.value1 && logicHost && typeof logicHost.addLogicAsNumber === 'function') {
                paint(logicHost.addLogicAsNumber(cfg.value1, paint, 1));
            } else {
                value.style.fill = 'white';
            }
        }
        gaugeEl.__wteG36FflowDone = true;
    }

    /**
     * Cyan leaning pointer under the FFLOW bar. Its position comes from a computed logic element
     * registered with WT's logic host, so WT evaluates it in its own update loop and calls back only
     * when the (rounded) target changes. The element returns -1 while the pointer should be hidden.
     */
    function wteAddG36LeaningPointer(svg, spec, logicHost) {
        if (!logicHost || typeof logicHost.addLogicAsNumber !== 'function') return;
        const cfg = spec.configuration || {};
        const gMin = wteLogicNumber(cfg.minimum, WTE_G36_FFLOW.min);
        const gMax = wteLogicNumber(cfg.maximum, WTE_G36_FFLOW.max);
        const width = 123; // WT's single horizontal bar: x 11 .. 134 (value shown on the title row)
        const g = wteSvg('g', { class: 'wte_lean_pointer' }, svg);
        // Points up at the bar's baseline (y=35), body above the end labels.
        wteSvg('path', { d: 'M 0 36 l 4 4 l 0 6 l -8 0 l 0 -6 z', fill: 'rgb(0,220,230)', stroke: 'black', 'stroke-width': 0.5 }, g);
        g.style.display = 'none';
        let shown = false;
        let wasMpc = false;
        const lean = {
            getValueAsNumber: function () {
                try {
                    const alt = SimVar.GetSimVarValue('PRESSURE ALTITUDE', 'feet');
                    const rpm = SimVar.GetSimVarValue('PROP RPM:1', 'rpm');
                    let ff = wteLogicNumber(cfg.value1, NaN);
                    if (isNaN(ff)) ff = SimVar.GetSimVarValue('ENG FUEL FLOW GPH:1', 'gallons per hour');
                    const r = wteG36LeaningTarget(alt, rpm, ff, shown, wasMpc);
                    shown = r.show;
                    wasMpc = r.show && r.mpc;
                    return r.show ? r.target : -1;
                } catch (e) {
                    return -1;
                }
            },
            getValueAsString: function () { return String(this.getValueAsNumber()); }
        };
        const place = function (v) {
            if (!(v >= 0)) { g.style.display = 'none'; return; }
            let f = (v - gMin) / ((gMax - gMin) || 1);
            if (f < 0) f = 0;
            if (f > 1) f = 1;
            g.setAttribute('transform', 'translate(' + (11 + f * width).toFixed(2) + ' 0)');
            g.style.display = '';
        };
        place(logicHost.addLogicAsNumber(lean, place, 1));
    }

    /** FUEL QTY: quarter ticks long, eighth ticks short (WT draws them all one length). */
    function wteDecorateG36FuelTicks(gaugeEl) {
        if (gaugeEl.__wteG36FuelTicksDone) return;
        const svg = gaugeEl.querySelector('.double_horiz_container svg');
        const ticks = svg && svg.querySelector('.tickmarks');
        if (!ticks) throw new Error('fuel qty ticks: gauge layout not found');
        const lines = ticks.getElementsByTagName('line');
        for (let i = 0; i < lines.length; i++) {
            const quarter = (i + 1) % 2 === 0; // interior ticks are the 1/8 .. 7/8 marks
            lines[i].setAttribute('y1', quarter ? '27' : '30.5');
            lines[i].setAttribute('y2', quarter ? '43' : '39.5');
        }
        gaugeEl.__wteG36FuelTicksDone = true;
    }

    /** Edits one stock G36 gauge spec in place. Returns the role it handled, or null. */
    function wteApplyG36GaugeFixes(g) {
        const role = wteG36GaugeRole(g);
        if (!role) return null;
        const cfg = g.configuration;
        if (!cfg.style) cfg.style = {};
        if (!cfg.id) cfg.id = 'WTE_G36_' + role.toUpperCase();
        switch (role) {
            case 'man':
            case 'rpm': {
                if (!cfg.value1) return null;
                g.__wteDialOpts = role === 'man' ? WTE_G36_MAN : WTE_G36_RPM;
                break;
            }
            case 'fflow': {
                cfg.minimum = wteConstLogic(WTE_G36_FFLOW.min);
                cfg.maximum = wteConstLogic(WTE_G36_FFLOW.max);
                cfg.graduationLength = WTE_G36_FFLOW.graduation;
                cfg.graduationHasText = false;
                cfg.beginText = String(WTE_G36_FFLOW.min);
                cfg.endText = String(WTE_G36_FFLOW.max);
                cfg.colorZones = wteConstZones(WTE_G36_FFLOW.zones);
                // MSFS 2024: the gauge's own title is "FFLOW GPH", so the readout goes on that row.
                // MSFS 2020: the gauge has an empty title and the panel has a separate "FFlow GPH" text
                // row above it, so adding a readout would duplicate it (scale, labels and the leaning
                // pointer still apply).
                if (String(cfg.title || '').trim() !== '') {
                    cfg.style.valuePos = 1;      // XMLHorizontalGaugeValuePos.End: title left, value right
                    cfg.style.textIncrement = 0.1;
                    cfg.style.valuePrecision = 1;
                }
                g.__wteDecorate = wteDecorateG36FuelFlow;
                break;
            }
            case 'cht': {
                delete cfg.graduationLength;     // no ticks (and no end labels)
                cfg.graduationHasText = false;
                cfg.cursorText1 = WTE_G36_CHT_CYLINDER;
                break;
            }
            case 'oilp': {
                cfg.title = 'Oil PRES';
                if (cfg.unit) cfg.unit = '';
                break;
            }
            case 'oiltemp': {
                cfg.title = 'Oil Temp';
                break;
            }
            case 'volts': {
                cfg.title = 'Bus Volts';
                cfg.minimum = wteConstLogic(WTE_G36_VOLTS.min);
                cfg.maximum = wteConstLogic(WTE_G36_VOLTS.max);
                cfg.colorZones = wteConstZones(WTE_G36_VOLTS.zones);
                wteSmoothG36Values(cfg, WTE_G36_SMOOTH_TAU.volts);
                break;
            }
            case 'altload': {
                cfg.title = 'ALT Load';
                cfg.minimum = wteConstLogic(WTE_G36_ALTLOAD.min);
                cfg.maximum = wteConstLogic(WTE_G36_ALTLOAD.max);
                cfg.colorZones = wteConstZones(WTE_G36_ALTLOAD.zones);
                wteSmoothG36Values(cfg, WTE_G36_SMOOTH_TAU.altload);
                break;
            }
            case 'fuel': {
                const f = WTE_G36_FUEL;
                cfg.title = 'Fuel QTY GAL';
                cfg.unit = '';                   // stock unit 'GAL' would print twice
                // Garmin draws L above the bar and R below; the stock config has R as pointer 1 (top).
                if (String(cfg.cursorText1).toUpperCase() === 'R' && String(cfg.cursorText2).toUpperCase() === 'L') {
                    const v = cfg.value1; cfg.value1 = cfg.value2; cfg.value2 = v;
                    cfg.cursorText1 = 'L'; cfg.cursorText2 = 'R';
                }
                cfg.minimum = wteConstLogic(f.min);
                cfg.maximum = wteConstLogic(f.max);
                cfg.graduationLength = (f.max - f.min) / 8;
                cfg.graduationHasText = false;
                cfg.beginText = String(f.min);
                cfg.endText = String(f.max);
                cfg.colorZones = wteConstZones([
                    { color: 'yellow', begin: f.min, end: f.caution },
                    { color: 'green', begin: f.caution, end: f.max }
                ]);
                cfg.colorLines = [{ color: 'red', position: wteConstLogic(f.min) }];
                g.__wteFuelQty = true;           // labels below the L/R pointers (section 10b)
                g.__wteDecorate = function (el) { wteDecorateG36FuelTicks(el); };
                break;
            }
        }
        return role;
    }

    // -------------------------------------------------------------------------
    // Lean and System pages (Garmin G36 graphics). Built as panel XML and run through WT's own parser,
    // like the Baron pages in section 10. MAN/RPM use the stock IDs so they become Garmin dials too.
    // -------------------------------------------------------------------------
    let bonanzaG36PagesAdded = false;

    // EGT and CHT bar graphs in deg C, as in the Garmin G36 Lean page graphic (IO-550-B CHT redline: 238 °C / 460 °F).
    const WTE_G36_EGT_C = { min: 540, max: 870 };
    const WTE_G36_CHT_C = { min: 90, max: 238 };

    function buildBonanzaG36LeanAndSystemXml() {
        const ff = '<Simvar name="ENG FUEL FLOW GPH:1" unit="gallons per hour"/>';
        const rem = '<Simvar name="L:WT1000_Fuel_GalRemaining" unit="gallon"/>';
        const fix = function (p, inner) { return '<ToFixed precision="' + p + '">' + inner + '</ToFixed>'; };
        const header = function (label) {
            return '<Text><Style><Margins><Top>4</Top></Margins></Style><Left>------</Left><Center>' + label + '</Center><Right>------</Right></Text>';
        };
        const row = function (label, valueXml) { return '<Text><Left>' + label + '</Left><Right>' + valueXml + '</Right></Text>'; };
        const dials = [
            '<Gauge><Type>Circular</Type><ID>MANIN_Gauge</ID><Title>MAN IN HG</Title>',
            '<Minimum>10</Minimum><Maximum>35</Maximum>',
            '<Value><Simvar name="RECIP ENG MANIFOLD PRESSURE:1" unit="inHG"/></Value>',
            '<ColorZone><Color>green</Color><Begin>15</Begin><End>29.6</End></ColorZone></Gauge>',
            '<Gauge><Type>Circular</Type><ID>Piston_RPMGauge</ID><Title/><Unit>RPM</Unit>',
            '<Minimum>0</Minimum><Maximum>3000</Maximum><Style><TextIncrement>10</TextIncrement></Style>',
            '<Value><Simvar name="PROP RPM:1" unit="rpm"/></Value>',
            '<ColorZone><Color>green</Color><Begin>1800</Begin><End>2700</End></ColorZone>',
            '<ColorZone><Color>red</Color><Begin>2700</Begin><End>3000</End></ColorZone></Gauge>'
        ].join('');
        const cylinder = function (id, title, simvar, range, style) {
            return '<Gauge><Type>Cylinder</Type><ID>' + id + '</ID><Title>' + title + '</Title><Unit>\u00B0C</Unit>'
                + '<Rows>13</Rows><Columns>6</Columns><Minimum>' + range.min + '</Minimum><Maximum>' + range.max + '</Maximum>'
                + '<TempOrder>1,4,2,5,3,6</TempOrder><Value><Simvar name="' + simvar + '" unit="celsius"/></Value>'
                + '<Style>' + style + '<TextIncrement>1</TextIncrement></Style></Gauge>';
        };
        const leanXml = '<LeanPage>' + dials
            + row('FFLOW GPH', fix(1, ff))
            + cylinder('WTE_G36_EGT', 'EGT', 'GENERAL ENG EXHAUST GAS TEMPERATURE:1', WTE_G36_EGT_C, '<ShowPeak>True</ShowPeak>')
            + cylinder('WTE_G36_CHT', 'CHT', 'ENG CYLINDER HEAD TEMPERATURE:1', WTE_G36_CHT_C, '<ShowRedline>True</ShowRedline>')
            + '</LeanPage>';
        const rangeValid = '<And><Greater>' + ff + '<Constant>0.2</Constant></Greater><Greater>' + rem + '<Constant>0</Constant></Greater></And>';
        const sysXml = '<SystemPage>' + dials
            + header('System')
            + row('Oil \u00B0C', fix(0, '<Simvar name="GENERAL ENG OIL TEMPERATURE:1" unit="celsius"/>'))
            + row('Oil PSI', fix(1, '<Simvar name="GENERAL ENG OIL PRESSURE:1" unit="psi"/>'))
            + header('Fuel CALC')
            + row('FFLOW GPH', fix(1, ff))
            + row('GAL REM', fix(1, rem))
            + row('GAL Used', fix(1, '<Simvar name="L:WT1000_Fuel_GalBurned" unit="gallon"/>'))
            // ENDUR is H:MM; its value is replaced after parsing by wteG36EnduranceLogic.
            + '<Text id="wte_g36_endur"><Left>ENDUR</Left><Right><Constant>--:--</Constant></Right></Text>'
            + row('Range NM', '<If><Condition>' + rangeValid + '</Condition><Then>' + fix(0, '<Multiply><Simvar name="GROUND VELOCITY" unit="knots"/><Divide>' + rem + ff + '</Divide></Multiply>') + '</Then><Else><Constant>---</Constant></Else></If>')
            + header('Electrical')
            // ALT LOAD in percent of rating. Current G36 (Textron S&D, June 2022): two 100 A
            // alternators, so amps = percent. Read each alternator's own output (v2 electrical:
            // ELECTRICAL GENERATOR AMPS, index 1/2); the bus-amps simvars include current fed
            // across the bus tie, so "ALT 2" rose when ALT 2 was switched off.
            + '<Text><Left>1</Left><Center>ALT Load %</Center><Right>2</Right></Text>'
            + '<Text><Left>' + fix(0, '<Simvar name="ELECTRICAL GENERATOR AMPS:1" unit="amps"/>') + '</Left><Right>' + fix(0, '<Simvar name="ELECTRICAL GENERATOR AMPS:2" unit="amps"/>') + '</Right></Text>'
            // BUS VOLTS: the left (2) and right (3) bus voltages. ELECTRICAL BATTERY VOLTAGE is
            // the battery's internal voltage (it stays ~24.5 V with the alternators at 28 V).
            + '<Text><Left>1</Left><Center>Bus Volts</Center><Right>2</Right></Text>'
            + '<Text><Left>' + fix(1, '<Simvar name="ELECTRICAL BUS VOLTAGE:2" unit="volts"/>') + '</Left><Right>' + fix(1, '<Simvar name="ELECTRICAL BUS VOLTAGE:3" unit="volts"/>') + '</Right></Text>'
            + '</SystemPage>';
        return '<EngineDisplay>' + leanXml + sysXml + '</EngineDisplay>';
    }

    /** "H:MM" endurance from the WT fuel computer's gallons remaining and the current fuel flow. */
    function wteG36FormatEndurance(galRem, gph) {
        if (!(gph > 0.2) || !(galRem >= 0)) return '--:--';
        // Minutes truncated, as Garmin does (74.0 GAL at 13.5 GPH = 5.48 h -> "5:28" in the G36 graphic).
        const totalMin = Math.floor((galRem / gph) * 60 + 1e-9);
        const h = Math.floor(totalMin / 60), m = totalMin % 60;
        return h + ':' + (m < 10 ? '0' : '') + m;
    }

    const wteG36EnduranceLogic = {
        getValueAsString: function () {
            try {
                return wteG36FormatEndurance(
                    SimVar.GetSimVarValue('L:WT1000_Fuel_GalRemaining', 'gallon'),
                    SimVar.GetSimVarValue('ENG FUEL FLOW GPH:1', 'gallons per hour'));
            } catch (e) {
                return '--:--';
            }
        },
        getValueAsNumber: function () { return 0; }
    };

    /** MFD only (the reversionary PFD shows just the Engine page). Adds whichever page is missing. */
    function ensureBonanzaG36EisLeanAndSystemPages(explicitInst) {
        try {
            if (!isMfdContext && !explicitInst) return false;
            if (!isBonanzaG36Airframe()) return false;
            const inst = explicitInst || ((typeof document !== 'undefined' && typeof document.querySelector === 'function')
                ? document.querySelector('wtg1000-mfd') : null);
            if (!inst || !inst.airframeOptions || !inst.airframeOptions.gaugeConfig || !inst.gaugeFactory) return false;
            const gc = inst.airframeOptions.gaugeConfig;
            if (gc.leanPage && gc.systemPage) return false;
            if (typeof inst.gaugeFactory._parseConfig !== 'function' || typeof DOMParser === 'undefined') return false;
            const xmlDoc = new DOMParser().parseFromString(buildBonanzaG36LeanAndSystemXml(), 'application/xml');
            if (!xmlDoc) return false;
            let patched = false;
            const pages = [['leanPage', 'LeanPage'], ['systemPage', 'SystemPage']];
            for (let i = 0; i < pages.length; i++) {
                if (gc[pages[i][0]]) continue;
                const el = xmlDoc.getElementsByTagName(pages[i][1])[0];
                const parsed = el ? inst.gaugeFactory._parseConfig(el) : null;
                if (Array.isArray(parsed) && parsed.length > 0) {
                    for (let j = 0; j < parsed.length; j++) {
                        const c = parsed[j] && parsed[j].configuration;
                        if (c && c.class === 'wte_g36_endur' && c.right) c.right.content = wteG36EnduranceLogic;
                    }
                    gc[pages[i][0]] = parsed;
                    patched = true;
                }
            }
            if (patched) bonanzaG36PagesAdded = true;
            return patched;
        } catch (e) {
            return false;
        }
    }

    function applyBonanzaG36EisFixes(explicitInst) {
        try {
            if (!isBonanzaG36Airframe()) return false;
            if (!explicitInst && (typeof document === 'undefined' || typeof document.querySelector !== 'function')) return false;
            const insts = explicitInst ? [explicitInst] : [document.querySelector('wtg1000-mfd'), document.querySelector('wtg1000-pfd')];
            let any = false;
            let canDispatch = null;
            for (let k = 0; k < insts.length; k++) {
                const inst = insts[k];
                const gc = inst && inst.airframeOptions && inst.airframeOptions.gaugeConfig;
                if (!gc || !Array.isArray(gc.enginePage)) continue;
                const dials = [];        // MAN / RPM specs (all pages)
                const decorated = [];    // stock Engine-page gauges to touch up after WT renders them
                const pageNames = ['enginePage', 'leanPage', 'systemPage'];
                for (let p = 0; p < pageNames.length; p++) {
                    const list = gc[pageNames[p]];
                    if (!Array.isArray(list)) continue;
                    for (let i = 0; i < list.length; i++) {
                        const g = list[i];
                        if (!g || g.__wteG36Done) continue;
                        const r = wteG36GaugeRole(g);
                        if (!r || (p > 0 && r !== 'man' && r !== 'rpm')) continue;
                        const role = wteApplyG36GaugeFixes(g);
                        if (!role) continue;
                        g.__wteG36Done = true;
                        any = true;
                        if (role === 'man' || role === 'rpm') {
                            dials.push({ g: g, pageIdx: p });
                        } else if (wteNeedsDecoration(g)) {
                            decorated.push({ g: g, pageIdx: p });
                        }
                    }
                }
                if (dials.length === 0 && decorated.length === 0) continue;
                if (canDispatch === null) canDispatch = installTwinDialColumnDispatch();
                if (canDispatch) {
                    // MFD: WT's column renders our dials in place of the stock gauges and decorates the rest.
                    for (let i = 0; i < dials.length; i++) {
                        dials[i].g.__wteOrigType = dials[i].g.gaugeType;
                        dials[i].g.gaugeType = WTE_SINGLE_DIAL_TYPE;
                    }
                } else {
                    // PFD (reversionary): swap the dials in after WT draws the stock EIS (Engine, Lean & System pages).
                    const targets = [];
                    for (let i = 0; i < dials.length; i++) targets.push({ g: dials[i].g, render: wteRenderSingleDial, pageIdx: dials[i].pageIdx });
                    wteScheduleTwinDialDomSwap(inst, targets, decorated);
                }
            }
            if (any) bonanzaG36EisPatched = true;
            return any;
        } catch (e) {
            console.error('WTG1000NxiEnhancements: G36 EIS fixes failed', e);
            return false;
        }
    }

    try {
        window.__WTG1000_G36_HELPER__ = {
            isBonanzaG36Airframe: isBonanzaG36Airframe,
            wteG36GaugeRole: wteG36GaugeRole,
            wteG36LeaningTarget: wteG36LeaningTarget,
            applyBonanzaG36EisFixes: applyBonanzaG36EisFixes,
            buildBonanzaG36LeanAndSystemXml: buildBonanzaG36LeanAndSystemXml,
            ensureBonanzaG36EisLeanAndSystemPages: ensureBonanzaG36EisLeanAndSystemPages,
            wteG36FormatEndurance: wteG36FormatEndurance,
            wteBuildSingleDial: wteBuildSingleDial,
            singleDialType: WTE_SINGLE_DIAL_TYPE,
            isBonanzaG36Patched: function () { return bonanzaG36EisPatched; }
        };
    } catch (e) {}
