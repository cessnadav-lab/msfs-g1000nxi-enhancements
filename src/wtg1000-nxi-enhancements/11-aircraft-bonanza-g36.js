    // =========================================================================
    // 12. Beechcraft Bonanza G36 EIS Engine Page (Garmin G36 pilot's guide)
    // =========================================================================
    // Brings the stock G36 Engine page in line with the Garmin G1000 EIS graphic for the A36/G36:
    //   - MAN and RPM drawn as Garmin single-needle dials (WT's dial positions its needle as if the
    //     scale started at 0, so a 10-35 MAN scale can't be drawn correctly by the stock gauge).
    //   - FFLOW GPH: ticks every 3 GPH, green 3-27 / red 27-30, digital readout on the title row.
    //   - CHT: no ticks, cylinder number in the pointer. OIL PRESS -> OIL PRES. BUS VOLTS: Garmin's
    //     narrower green band. FUEL QTY: 0-37 scale, eighth ticks (quarters long), "0" / "37" only.
    // Gauges are recognised by title (the G36's gauge IDs aren't known yet), and every change is
    // applied to the gauge configuration before WT renders it, using the shared helpers and the
    // custom-gauge dispatch in section 10b. Strictly scoped to the G36.
    let bonanzaG36EisPatched = false;

    function isBonanzaG36Airframe() {
        try {
            if (typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') return false;
            const title = String(SimVar.GetSimVarValue('TITLE', 'string') || '');
            const model = String(SimVar.GetSimVarValue('ATC MODEL', 'string') || '');
            const combined = title + ' ' + model;
            if (/BARON|\bG58\b|\bBE58\b/i.test(combined)) return false;
            if (!(/\bG36\b|\bBE36\b|BONANZA/i.test(combined))) return false;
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

    // Fuel flow: 0-30 GPH, ticks every 3 (10 divisions), no bar below 3, green 3-27, red 27-30.
    const WTE_G36_FFLOW = {
        min: 0, max: 30, graduation: 3,
        zones: [{ color: 'green', begin: 3, end: 27 }, { color: 'red', begin: 27, end: 30 }]
    };

    // FFLOW digital readout size: Garmin's digits are ~1.2x the title (15). "25.5" at 18 still clears
    // "FFLOW GPH" on the title row.
    const WTE_G36_FFLOW_VALUE_FONT = 18;

    // Bus volts: Garmin's bands as fractions of the gauge's own range (measured from the graphic):
    // bare line, then yellow, a narrow green, and yellow at the top. Provisional until the stock
    // range is confirmed; then these can become volts.
    const WTE_G36_VOLTS_BANDS = [
        { color: 'yellow', begin: 0.306, end: 0.73 },
        { color: 'green', begin: 0.73, end: 0.91 },
        { color: 'yellow', begin: 0.91, end: 1 }
    ];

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
     * `wasShown` is the previous `show`, for the hysteresis.
     */
    function wteG36LeaningTarget(altFt, rpm, ffGph, wasShown) {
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
        const mpc = rpm > WTE_G36_LEAN_MPC_RPM - (wasShown ? WTE_G36_LEAN_RPM_HYST : 0);
        const climb = ffGph > ccVal - (wasShown ? WTE_G36_LEAN_FF_HYST : 0);
        const show = rpm > 500 && (mpc || climb);
        return { show: show, target: mpc ? mpcVal : ccVal, mpc: mpc };
    }

    // CHT pointer label. The real EIS shows the hottest cylinder's number; the sim models one CHT,
    // so this is fixed.
    const WTE_G36_CHT_CYLINDER = '2';

    /** Classifies a stock G36 Engine-page gauge spec by its title/unit text (and gauge type). */
    function wteG36GaugeRole(g) {
        const cfg = g && g.configuration;
        if (!cfg) return null;
        const text = (String(cfg.title || '') + ' ' + String(cfg.unit || '')).toUpperCase().replace(/\s+/g, ' ');
        const type = String(g.gaugeType || '');
        if (type === 'Circular' && /\bMAN\b/.test(text)) return 'man';
        if (type === 'Circular' && /\bRPM\b/.test(text)) return 'rpm';
        if (/FFLOW|FUEL FLOW/.test(text)) return 'fflow';
        if (/\bCHT\b/.test(text)) return 'cht';
        if (/OIL PRES/.test(text)) return 'oilp';
        if (/BUS VOLT|\bVOLTS\b/.test(text)) return 'volts';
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
            for (let i = 0; i < zones.length; i++) {
                const z = zones[i];
                if (v >= z.begin && v <= z.end) {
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
            const paint = function (v) { value.style.fill = (v >= WTE_G36_FFLOW.zones[1].begin) ? 'red' : 'white'; };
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
        const lean = {
            getValueAsNumber: function () {
                try {
                    const alt = SimVar.GetSimVarValue('PRESSURE ALTITUDE', 'feet');
                    const rpm = SimVar.GetSimVarValue('PROP RPM:1', 'rpm');
                    let ff = wteLogicNumber(cfg.value1, NaN);
                    if (isNaN(ff)) ff = SimVar.GetSimVarValue('ENG FUEL FLOW GPH:1', 'gallons per hour');
                    const r = wteG36LeaningTarget(alt, rpm, ff, shown);
                    shown = r.show;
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
                cfg.style.valuePos = 1;          // XMLHorizontalGaugeValuePos.End: title left, value right
                cfg.style.textIncrement = 0.1;
                cfg.style.valuePrecision = 1;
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
                cfg.title = 'OIL PRES';
                if (cfg.unit) cfg.unit = '';
                break;
            }
            case 'volts': {
                const vMin = wteLogicNumber(cfg.minimum, NaN);
                const vMax = wteLogicNumber(cfg.maximum, NaN);
                if (isNaN(vMin) || isNaN(vMax) || !(vMax > vMin)) return null;
                const bands = [];
                for (let i = 0; i < WTE_G36_VOLTS_BANDS.length; i++) {
                    const b = WTE_G36_VOLTS_BANDS[i];
                    bands.push({ color: b.color, begin: vMin + b.begin * (vMax - vMin), end: vMin + b.end * (vMax - vMin) });
                }
                cfg.colorZones = wteConstZones(bands);
                break;
            }
            case 'fuel': {
                const f = WTE_G36_FUEL;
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
                const dials = [];        // MAN / RPM specs
                const decorated = [];    // stock gauges to touch up after WT renders them
                for (let i = 0; i < gc.enginePage.length; i++) {
                    const g = gc.enginePage[i];
                    if (g && g.__wteG36Done) continue;
                    const role = wteApplyG36GaugeFixes(g);
                    if (!role) continue;
                    g.__wteG36Done = true;
                    any = true;
                    if (role === 'man' || role === 'rpm') dials.push(g);
                    else if (wteNeedsDecoration(g)) decorated.push(g);
                }
                if (dials.length === 0 && decorated.length === 0) continue;
                if (canDispatch === null) canDispatch = installTwinDialColumnDispatch();
                if (canDispatch) {
                    // MFD: WT's column renders our dials in place of the stock gauges and decorates the rest.
                    for (let i = 0; i < dials.length; i++) {
                        dials[i].__wteOrigType = dials[i].gaugeType;
                        dials[i].gaugeType = WTE_SINGLE_DIAL_TYPE;
                    }
                } else {
                    // PFD (reversionary): swap the dials in after WT draws the stock Engine page.
                    const targets = [];
                    for (let i = 0; i < dials.length; i++) targets.push({ g: dials[i], render: wteRenderSingleDial });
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
            singleDialType: WTE_SINGLE_DIAL_TYPE,
            isBonanzaG36Patched: function () { return bonanzaG36EisPatched; }
        };
    } catch (e) {}
