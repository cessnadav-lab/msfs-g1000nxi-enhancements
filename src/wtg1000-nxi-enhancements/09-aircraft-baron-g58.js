    // =========================================================================
    // 10. Beechcraft Baron G58 (MSFS 2024) Missing EIS Lean & System Pages Fix
    // =========================================================================
    let baronG58EisPatched = false;

    function isBaronG58Airframe() {
        try {
            if (typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') return false;
            const title = String(SimVar.GetSimVarValue('TITLE', 'string') || '');
            const model = String(SimVar.GetSimVarValue('ATC MODEL', 'string') || '');
            const combined = title + ' ' + model;
            if (!(/(?:^|[^A-Z0-9])(?:BE58|G58)(?:[^A-Z0-9]|$)|BARON\s*G?58/i.test(combined))) return false;
            const engCnt = Number(SimVar.GetSimVarValue('NUMBER OF ENGINES', 'number') || 0);
            if (engCnt > 0 && engCnt !== 2) return false;
            return true;
        } catch (e) {
            return false;
        }
    }

    function buildBaronG58LeanAndSystemXml() {
        const manGaugeXml = [
            '<Gauge>',
            '  <Type>DoubleVertical</Type>',
            '  <Style><Height>70</Height></Style>',
            '  <ID>Piston_ManifoldGauge</ID>',
            '  <Title>MAN</Title>',
            '  <Unit/>',
            '  <Minimum>10</Minimum>',
            '  <Maximum>35</Maximum>',
            '  <Value><Simvar name="ENG MANIFOLD PRESSURE:1" unit="inHg"/></Value>',
            '  <Value2><Simvar name="ENG MANIFOLD PRESSURE:2" unit="inHg"/></Value2>',
            '  <ColorZone><Color>white</Color><Begin>10</Begin><End>15</End></ColorZone>',
            '  <ColorZone><Color>green</Color><Begin>15</Begin><End>29.6</End></ColorZone>',
            '  <ColorZone><Color>white</Color><Begin>29.6</Begin><End>35</End></ColorZone>',
            '  <GraduationLength text="False">5</GraduationLength>',
            '</Gauge>'
        ].join('\n');

        const rpmGaugeXml = [
            '<Gauge>',
            '  <Type>DoubleVertical</Type>',
            '  <Style><Height>70</Height><TextIncrement>10</TextIncrement></Style>',
            '  <ID>Piston_RPMGauge</ID>',
            '  <Title/>',
            '  <Unit>RPM</Unit>',
            '  <Minimum>0</Minimum>',
            '  <Maximum>3000</Maximum>',
            '  <Value><Simvar name="PROP RPM:1" unit="rpm"/></Value>',
            '  <Value2><Simvar name="PROP RPM:2" unit="rpm"/></Value2>',
            '  <ColorZone><Color>white</Color><Begin>0</Begin><End>1800</End></ColorZone>',
            '  <ColorZone><Color>green</Color><Begin>1800</Begin><End>2700</End></ColorZone>',
            '  <ColorZone><Color>red</Color><Begin>2700</Begin><End>3000</End></ColorZone>',
            '  <GraduationLength text="False">500</GraduationLength>',
            '</Gauge>'
        ].join('\n');

        const leanXml = [
            '<LeanPage>',
            manGaugeXml,
            rpmGaugeXml,
            '<Gauge>',
            '  <Type>DoubleHorizontal</Type>',
            '  <ID>Piston_FuelFlow</ID>',
            '  <Title>FFLOW GPH</Title>',
            '  <Unit/>',
            '  <CursorText>L</CursorText>',
            '  <CursorText2>R</CursorText2>',
            '  <Minimum>0</Minimum>',
            '  <Maximum>30</Maximum>',
            '  <Value><Simvar name="ENG FUEL FLOW GPH:1" unit="gallons per hour"/></Value>',
            '  <Value2><Simvar name="ENG FUEL FLOW GPH:2" unit="gallons per hour"/></Value2>',
            '  <ColorZone><Color>green</Color><Begin>3</Begin><End>27.4</End></ColorZone>',
            '  <ColorZone><Color>red</Color><Begin>27.4</Begin><End>30</End></ColorZone>',
            '  <GraduationLength text="False">5</GraduationLength>',
            '</Gauge>',
            '<Gauge>',
            '  <Type>TwinCylinder</Type>',
            '  <ID>G58_Twin_EGT</ID>',
            '  <Title>EGT</Title>',
            '  <Unit>\u00B0F</Unit>',
            '  <Rows>13</Rows>',
            '  <Columns>6</Columns>',
            '  <Minimum>1000</Minimum>',
            '  <Maximum>1600</Maximum>',
            '  <TempOrder>1,4,2,5,3,6</TempOrder>',
            '  <Value><Simvar name="GENERAL ENG EXHAUST GAS TEMPERATURE:1" unit="farenheit"/></Value>',
            '  <Value2><Simvar name="GENERAL ENG EXHAUST GAS TEMPERATURE:2" unit="farenheit"/></Value2>',
            '  <Style><ShowPeak>True</ShowPeak><TextIncrement>5</TextIncrement></Style>',
            '</Gauge>',
            '<Gauge>',
            '  <Type>TwinCylinder</Type>',
            '  <ID>G58_Twin_CHT</ID>',
            '  <Title>CHT</Title>',
            '  <Unit>\u00B0F</Unit>',
            '  <Rows>13</Rows>',
            '  <Columns>6</Columns>',
            '  <Minimum>200</Minimum>',
            // WT draws the CHT redline at the top of the scale: Maximum = the IO-550 limit, 460 F.
            '  <Maximum>460</Maximum>',
            '  <TempOrder>1,4,2,5,3,6</TempOrder>',
            '  <Value><Simvar name="ENG CYLINDER HEAD TEMPERATURE:1" unit="farenheit"/></Value>',
            '  <Value2><Simvar name="ENG CYLINDER HEAD TEMPERATURE:2" unit="farenheit"/></Value2>',
            '  <Style><ShowRedline>True</ShowRedline><TextIncrement>5</TextIncrement></Style>',
            '</Gauge>',
            '</LeanPage>'
        ].join('\n');

        const galRemExpr = '<Simvar name="L:WT1000_Fuel_GalRemaining" unit="gallon"/>';
        const sysXml = [
            '<SystemPage>',
            manGaugeXml,
            rpmGaugeXml,
            // Layout per the Garmin G58 NXi System page (Figure 3-3): L/R columns under each heading.
            '<Text><Style><Margins><Top>6</Top></Margins></Style><Left>-------</Left><Center>System</Center><Right>-------</Right></Text>',
            '<Text><Left>L</Left><Center>Oil</Center><Right>R</Right></Text>',
            '<Text><Left><ToFixed precision="0"><Simvar name="GENERAL ENG OIL TEMPERATURE:1" unit="celsius"/></ToFixed></Left><Center>\u00B0C</Center><Right><ToFixed precision="0"><Simvar name="GENERAL ENG OIL TEMPERATURE:2" unit="celsius"/></ToFixed></Right></Text>',
            '<Text><Center>PSI</Center></Text>',
            '<Text><Left><ToFixed precision="1"><Simvar name="GENERAL ENG OIL PRESSURE:1" unit="psi"/></ToFixed></Left><Right><ToFixed precision="1"><Simvar name="GENERAL ENG OIL PRESSURE:2" unit="psi"/></ToFixed></Right></Text>',
            '<Text><Style><Margins><Top>6</Top></Margins></Style><Left>-----</Left><Center>Fuel CALC</Center><Right>-----</Right></Text>',
            '<Text><Left>GAL REM</Left><Right><ToFixed precision="1">' + galRemExpr + '</ToFixed></Right></Text>',
            '<Text><Left>GAL Used</Left><Right><ToFixed precision="1"><Simvar name="L:WT1000_Fuel_GalBurned" unit="gallon"/></ToFixed></Right></Text>',
            '<Text><Style><Margins><Top>6</Top></Margins></Style><Left>-----</Left><Center>Electrical</Center><Right>-----</Right></Text>',
            '<Text><Left>L</Left><Center>ALT Load %</Center><Right>R</Right></Text>',
            '<Text><Left><ToFixed precision="0"><Simvar name="ELECTRICAL GENERATOR AMPS:1" unit="amps"/></ToFixed></Left><Right><ToFixed precision="0"><Simvar name="ELECTRICAL GENERATOR AMPS:2" unit="amps"/></ToFixed></Right></Text>',
            '<Text><Left>L</Left><Center>Bus Volts</Center><Right>R</Right></Text>',
            '<Text><Left><ToFixed precision="1"><Simvar name="ELECTRICAL BUS VOLTAGE:2" unit="volts"/></ToFixed></Left><Right><ToFixed precision="1"><Simvar name="ELECTRICAL BUS VOLTAGE:3" unit="volts"/></ToFixed></Right></Text>',
            '</SystemPage>'
        ].join('\n');

        return '<EngineDisplay>' + leanXml + sysXml + '</EngineDisplay>';
    }

    // Both displays: the PFD shows the same EIS and softkeys in reversionary mode.
    function ensureBaronG58EisLeanAndSystemPages(explicitInst) {
        try {
            if (!isBaronG58Airframe()) return false;
            const inst = explicitInst || ((typeof document !== 'undefined' && typeof document.querySelector === 'function')
                ? (document.querySelector('wtg1000-mfd') || document.querySelector('wtg1000-pfd'))
                : null);
            if (!inst || !inst.airframeOptions || !inst.airframeOptions.gaugeConfig || !inst.gaugeFactory) {
                return false;
            }
            const gc = inst.airframeOptions.gaugeConfig;
            if (gc.leanPage && gc.systemPage) {
                return false; // Aircraft already defines both Lean and System pages (e.g., MSFS 2020 Baron G58)
            }
            if (typeof inst.gaugeFactory._parseConfig !== 'function' || typeof DOMParser === 'undefined') {
                return false;
            }
            const xmlDoc = new DOMParser().parseFromString(buildBaronG58LeanAndSystemXml(), 'application/xml');
            if (!xmlDoc) return false;
            let patched = false;
            if (!gc.leanPage) {
                const leanEl = xmlDoc.getElementsByTagName('LeanPage')[0];
                if (leanEl) {
                    const parsedLean = inst.gaugeFactory._parseConfig(leanEl);
                    if (Array.isArray(parsedLean) && parsedLean.length > 0) {
                        gc.leanPage = parsedLean;
                        patched = true;
                    }
                }
            }
            if (!gc.systemPage) {
                const sysEl = xmlDoc.getElementsByTagName('SystemPage')[0];
                if (sysEl) {
                    const parsedSys = inst.gaugeFactory._parseConfig(sysEl);
                    if (Array.isArray(parsedSys) && parsedSys.length > 0) {
                        gc.systemPage = parsedSys;
                        patched = true;
                    }
                }
            }
            if (patched) {
                baronG58EisPatched = true;
            }
            return patched;
        } catch (e) {
            return false;
        }
    }

    // =========================================================================
    // 10b. Beechcraft Baron G58 Twin-Needle MAN / RPM Dials (Engine page)
    // =========================================================================
    // Replaces the stock DoubleVertical MAN and RPM gauges on the Baron G58
    // Engine page with Garmin's split twin-needle dials (left engine sweeps the
    // left half of the dial, right engine the right half) plus the propeller
    // sync arrow on the RPM dial. Strictly scoped to Baron G58 airframes; the
    // XMLGaugeColumn dispatch only acts on gauges retyped to WTE_TwinDial, so
    // it is a no-op on every other aircraft. Falls back to the stock gauge if
    // anything goes wrong while building the dial.
    const WTE_TWIN_DIAL_TYPE = 'WTE_TwinDial';
    // Custom gauge types drawn by this plugin instead of WT: gaugeType -> function (spec, logicHost, container).
    // A renderer appends one gauge element to `container` and throws on failure (the stock gauge is then used).
    // Other aircraft sections register their own types here (e.g. the G36 single-needle dial).
    const WTE_CUSTOM_GAUGE_RENDERERS = {};
    const WTE_TWIN_DIAL_IDS = { Piston_ManifoldGauge: 'man', Piston_RPMGauge: 'rpm' };
    // Other Garmin G58 EIS details the sim's config gets wrong (applied alongside the twin dials).
    // Titles as printed in the Garmin G58 NXi manual (Figure 3-2), by stock ID, else by title text.
    const WTE_BARON_EIS_TITLES = { Piston_OilPressGauge: 'Oil PRES' };
    const WTE_BARON_EIS_TITLE_TEXT = [
        { re: /^OIL PRES/, title: 'Oil PRES' },
        { re: /^OIL TEMP/, title: 'Oil TEMP' },
        { re: /^ALT LOAD/, title: 'ALT Load' },
        { re: /^FUEL QTY/, title: 'Fuel QTY GAL', clearUnit: true }
    ];
    // ALT Load (NXi Figure 3-2): green to 100 %, yellow 100-110 %; the bar ends at 110.
    const WTE_BARON_ALTLOAD = {
        min: 0, max: 110,
        zones: [{ color: 'green', begin: 0, end: 100 }, { color: 'yellow', begin: 100, end: 110 }]
    };
    // ALT Load = each alternator's own output as % of its rating. The stock gauge reads ELECTRICAL BUS
    // AMPS:1/2, which are bus loads (bus 1 is a main bus that barely moves; the alternator buses are 2
    // and 3, and an off alternator's bus still reads its own ~13 A load fed from the other side).
    // v2 electrical: ELECTRICAL GENERATOR AMPS:n is the alternator's output (GENALT simvars read 0).
    // Textron G58 S&D 9.3: two 100-amp alternators, so amps = percent.
    const WTE_BARON_ALT_RATED_AMPS = 100;
    const WTE_BARON_ALT_GEN_INDEX = [1, 2];         // L, R
    const WTE_BARON_BUS_VOLT_INDEX = [2, 3];        // L, R alternator buses (probe: follow the ALT switches)
    // Display lag (seconds) on the ALT Load pointers: the sim's electrical solver steps instantly when an
    // alternator switches. Same first-order filter as the G36 (wteSmoothedLogic), faster: ~95 % in 1.2 s.
    const WTE_BARON_ALTLOAD_TAU = 0.4;

    function wteBaronAltLoadLogic(genIndex) {
        const logic = {
            getValue: function () {
                try {
                    const a = Number(SimVar.GetSimVarValue('ELECTRICAL GENERATOR AMPS:' + genIndex, 'amps')) || 0;
                    return Math.max(0, a) * 100 / WTE_BARON_ALT_RATED_AMPS;
                } catch (e) { return 0; }
            },
            getValueAsNumber: function () { return logic.getValue(); },
            getValueAsString: function () { return String(logic.getValue()); }
        };
        return logic;
    }

    /** Sets a stock Engine-page gauge's title to the Garmin text; ALT Load also gets its 0-110 scale. */
    function wteApplyBaronEisTitle(cfg) {
        if (!cfg || typeof cfg.title !== 'string') return;
        if (typeof WTE_BARON_EIS_TITLES[cfg.id] === 'string') { cfg.title = WTE_BARON_EIS_TITLES[cfg.id]; return; }
        const text = cfg.title.toUpperCase().replace(/\s+/g, ' ').trim();
        for (let i = 0; i < WTE_BARON_EIS_TITLE_TEXT.length; i++) {
            const m = WTE_BARON_EIS_TITLE_TEXT[i];
            if (!m.re.test(text)) continue;
            cfg.title = m.title;
            if (m.clearUnit) cfg.unit = '';
            if (m.title === 'ALT Load') {
                cfg.value1 = wteSmoothedLogic(wteBaronAltLoadLogic(WTE_BARON_ALT_GEN_INDEX[0]), WTE_BARON_ALTLOAD_TAU);
                cfg.value2 = wteSmoothedLogic(wteBaronAltLoadLogic(WTE_BARON_ALT_GEN_INDEX[1]), WTE_BARON_ALTLOAD_TAU);
                cfg.minimum = wteConstLogic(WTE_BARON_ALTLOAD.min);
                cfg.maximum = wteConstLogic(WTE_BARON_ALTLOAD.max);
                cfg.colorZones = WTE_BARON_ALTLOAD.zones.map(function (z) { return { color: z.color, begin: wteConstLogic(z.begin), end: wteConstLogic(z.end) }; });
            }
            return;
        }
    }
    // Fuel flow: Garmin shows "FFLOW" over "GPH", with a numeric readout (one decimal) for each engine.
    const WTE_FFLOW_NUMERIC_IDS = { Piston_FuelFlow: true };
    // Fuel quantity: Garmin labels the scale "0" and ">75", clear of the L/R pointers.
    const WTE_FUEL_QTY_IDS = { Piston_FuelGauge: true };
    // Fuel flow scale per the Garmin G58 graphic & IO-550-C POH: 0-30 GPH with nine evenly spaced ticks
    // (every 3 GPH), no bar below 3, green 3-27.4, red 27.4-30. Applied only when the gauge's range is 0-30.
    const WTE_BARON_FFLOW_SCALE = {
        min: 0, max: 30, graduation: 3,
        zones: [{ color: 'green', begin: 3, end: 27.4 }, { color: 'red', begin: 27.4, end: 30 }]
    };

    // A constant stand-in for a CompositeLogicXMLElement (WT reads zone limits with getValueAsNumber).
    function wteConstLogic(v) {
        return {
            getValueAsNumber: function () { return v; },
            getValueAsString: function () { return String(v); }
        };
    }

    function wteApplyBaronFuelFlowScale(cfg) {
        const sc = WTE_BARON_FFLOW_SCALE;
        if (wteLogicNumber(cfg.minimum, NaN) !== sc.min || wteLogicNumber(cfg.maximum, NaN) !== sc.max) return false;
        cfg.graduationLength = sc.graduation;
        const zones = [];
        for (let i = 0; i < sc.zones.length; i++) {
            const z = sc.zones[i];
            zones.push({ color: z.color, begin: wteConstLogic(z.begin), end: wteConstLogic(z.end) });
        }
        cfg.colorZones = zones;
        return true;
    }
    // Prop sync arrow: full deflection is 90 deg (horizontal), reached at this RPM split.
    const WTE_SYNC_MAX_DEFLECTION_DEG = 90;
    const WTE_SYNC_FULL_SCALE_RPM = 200;
    const WTE_SYNC_SMOOTHING = 0.35;
    const WTE_SYNC_MIN_RUNNING_RPM = 100;
    // Baron G58 RPM scale, measured from the Garmin G58 pilot's guide graphic.
    // [rpm, degrees from straight up]. The scale is not linear: 0 to 1700 RPM is
    // compressed into the bottom of the arc and ticks are 200 RPM apart above that.
    // The red arc (2700-3000) occupies the last tick interval.
    const WTE_BARON_RPM_SCALE = [[0, 143], [1700, 118], [1900, 102], [2100, 90], [2300, 76], [2500, 63], [2700, 50], [3000, 41]];
    const WTE_BARON_RPM_TICKS = [0, 1700, 1900, 2100, 2300, 2500, 2700, 3000];
    // Garmin's RPM bands (green from 2000, halfway between the 1900 and 2100 ticks),
    // used instead of the sim's (which start green at 1800).
    const WTE_BARON_RPM_ZONES = [
        { color: 'white', begin: 0, end: 2000 },
        { color: 'green', begin: 2000, end: 2700 },
        { color: 'red', begin: 2700, end: 3000 }
    ];
    let baronG58TwinDialsPatched = false;

    function wteSvg(tag, attrs, parent) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
        if (attrs) {
            for (let k in attrs) {
                if (Object.prototype.hasOwnProperty.call(attrs, k)) el.setAttribute(k, String(attrs[k]));
            }
        }
        if (parent) parent.appendChild(el);
        return el;
    }

    // Azimuth in degrees: 0 = straight up, positive = clockwise.
    function wtePolar(cx, cy, r, az) {
        const rad = az * Math.PI / 180;
        return { x: cx + r * Math.sin(rad), y: cy - r * Math.cos(rad) };
    }

    function wteArcPath(cx, cy, r, az1, az2) {
        const p1 = wtePolar(cx, cy, r, az1);
        const p2 = wtePolar(cx, cy, r, az2);
        const sweep = az2 > az1 ? 1 : 0;
        const large = Math.abs(az2 - az1) > 180 ? 1 : 0;
        return 'M ' + p1.x.toFixed(2) + ' ' + p1.y.toFixed(2)
            + ' A ' + r + ' ' + r + ' 0 ' + large + ' ' + sweep + ' ' + p2.x.toFixed(2) + ' ' + p2.y.toFixed(2);
    }

    /**
     * Draws a Garmin-style split twin-needle dial into `container` (pure DOM, no SDK).
     * opts: { kind: 'man'|'rpm', min, max, zones: [{color, begin, end}], quantum,
     *         title, unit, graduation, showSync }
     * Returns { setLeft(v), setRight(v), setAlert(bool) }.
     */
    function wteBuildTwinDial(container, opts) {
        // Height trimmed 144 -> 132 (hub raised 6, readouts tucked under the scale labels) so the
        // Baron's full EIS column, with both dials and the FFLOW row, fits above the softkeys.
        const W = 148, H = 132;
        const cx = 74, cy = 56, R = 54;
        const BAND_W = 7;
        // Left engine sweeps -143 deg (min, bottom) .. -41 deg (max, top); right engine mirrors.
        // Sweep measured from the Garmin G58 graphic.
        const A_MIN = 143, A_MAX = 41;
        const min = opts.min, max = opts.max;
        const span = (max - min) || 1;
        // Optional non-linear scale: [[value, degreesFromUp], ...] in increasing value order.
        const scale = Array.isArray(opts.scale) && opts.scale.length >= 2 ? opts.scale : null;
        const azMag = function (v) {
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
            return A_MIN - (A_MIN - A_MAX) * ((v - min) / span);
        };
        const azLeft = function (v) { return -azMag(v); };
        const azRight = function (v) { return azMag(v); };
        const aBottom = azMag(min), aTop = azMag(max);

        const root = document.createElement('div');
        root.className = 'wte_twin_dial_container';
        root.style.position = 'relative';
        root.style.width = '100%';
        container.appendChild(root);

        const svg = wteSvg('svg', { viewBox: '0 0 ' + W + ' ' + H, width: '100%' }, root);
        svg.style.display = 'block';

        // Color bands, mirrored on both halves.
        const zones = opts.zones || [];
        for (let i = 0; i < zones.length; i++) {
            const z = zones[i];
            const b = Math.max(min, Math.min(max, z.begin));
            const e = Math.max(min, Math.min(max, z.end));
            if (!(e > b)) continue;
            const rBand = R - BAND_W / 2;
            wteSvg('path', { d: wteArcPath(cx, cy, rBand, azLeft(b), azLeft(e)), fill: 'none', stroke: z.color, 'stroke-width': BAND_W }, svg);
            wteSvg('path', { d: wteArcPath(cx, cy, rBand, azRight(e), azRight(b)), fill: 'none', stroke: z.color, 'stroke-width': BAND_W }, svg);
        }

        // Outer white scale arcs and graduation ticks.
        wteSvg('path', { d: wteArcPath(cx, cy, R, -aBottom, -aTop), fill: 'none', stroke: 'white', 'stroke-width': 1 }, svg);
        wteSvg('path', { d: wteArcPath(cx, cy, R, aTop, aBottom), fill: 'none', stroke: 'white', 'stroke-width': 1 }, svg);
        let tickVals = [];
        if (Array.isArray(opts.ticks) && opts.ticks.length >= 2) {
            tickVals = opts.ticks.slice();
        } else {
            const grad = opts.graduation > 0 ? opts.graduation : span / 5;
            for (let v = min; v <= max + 1e-6; v += grad) tickVals.push(v);
            if (tickVals[tickVals.length - 1] < max - 1e-6) tickVals.push(max);
        }
        for (let i = 0; i < tickVals.length; i++) {
            const isEnd = i === 0 || i === tickVals.length - 1;
            const len = isEnd ? 12 : 9;
            const azs = [azLeft(tickVals[i]), azRight(tickVals[i])];
            for (let j = 0; j < 2; j++) {
                const p1 = wtePolar(cx, cy, R - len, azs[j]);
                const p2 = wtePolar(cx, cy, R, azs[j]);
                wteSvg('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: 'white', 'stroke-width': isEnd ? 1.5 : 1 }, svg);
            }
        }

        // Scale labels: max at top, min at the bottom ends.
        const fmtLabel = function (v) { return String(Math.round(v * 10) / 10); };
        const maxText = fmtLabel(max), minText = fmtLabel(min);
        const label = function (text, x, y, anchor) {
            const t = wteSvg('text', { x: x, y: y, fill: 'white', 'font-size': 15, 'text-anchor': anchor || 'middle' }, svg);
            t.textContent = text;
            return t;
        };
        if (maxText.length <= 2) {
            const pl = wtePolar(cx, cy, R + 2, -aTop), pr = wtePolar(cx, cy, R + 2, aTop);
            label(maxText, pl.x - 2, pl.y - 1, 'end');
            label(maxText, pr.x + 2, pr.y - 1, 'start');
        } else {
            // Single wide label (e.g. "3000"): centered between the arc tops, level with their ends.
            const pt = wtePolar(cx, cy, R, aTop);
            label(maxText, cx, pt.y + 3, 'middle');
        }
        const bl = wtePolar(cx, cy, R, -aBottom), br = wtePolar(cx, cy, R, aBottom);
        label(minText, bl.x + 3, bl.y + 11, 'start');
        label(minText, br.x - 3, br.y + 11, 'end');

        // Title above the hub, unit below (MAN / IN HG; RPM).
        if (opts.title) {
            const t = wteSvg('text', { x: cx, y: cy - 16, fill: 'white', 'font-size': 16, 'text-anchor': 'middle' }, svg);
            t.textContent = opts.title;
        }
        if (opts.unit) {
            const u = wteSvg('text', { x: cx, y: cy + 26, fill: 'white', 'font-size': 14, 'text-anchor': 'middle' }, svg);
            u.textContent = opts.unit;
        }

        // Propeller sync arrow (RPM only): points up when synced, tip swings toward the slower prop.
        let syncGroup = null;
        const pivot = { x: cx, y: cy + 30 };
        if (opts.showSync) {
            // Reference ticks at half (45 deg) and full (90 deg) deflection on each side.
            const tickAz = [-WTE_SYNC_MAX_DEFLECTION_DEG, -WTE_SYNC_MAX_DEFLECTION_DEG / 2, WTE_SYNC_MAX_DEFLECTION_DEG / 2, WTE_SYNC_MAX_DEFLECTION_DEG];
            for (let t = 0; t < tickAz.length; t++) {
                const p1 = wtePolar(pivot.x, pivot.y, 20, tickAz[t]);
                const p2 = wtePolar(pivot.x, pivot.y, 25, tickAz[t]);
                wteSvg('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: 'white', 'stroke-width': 1.5 }, svg);
            }
            syncGroup = wteSvg('g', null, svg);
            wteSvg('path', {
                d: 'M ' + pivot.x + ' ' + (pivot.y - 18) + ' l -4 6 l 3 0 l 0 12 l 2 0 l 0 -12 l 3 0 z',
                fill: 'white', stroke: 'black', 'stroke-width': 0.4
            }, syncGroup);
        }

        // Needles (drawn pointing up, rotated about the hub): one connected outline,
        // thin shaft into an arrowhead that is long and steep toward the point and
        // short and shallow at the root, where it joins the shaft.
        const makeNeedle = function () {
            const g = wteSvg('g', null, svg);
            const tipY = cy - (R - 2);
            const wideY = tipY + 11;   // widest point of the head
            const rootY = tipY + 16;   // head joins the shaft
            const hubY = cy - 5;
            const HW = 5.5, SW = 0.95;  // head and shaft half-widths
            wteSvg('path', {
                d: 'M ' + cx + ' ' + tipY
                    + ' L ' + (cx - HW) + ' ' + wideY + ' L ' + (cx - SW) + ' ' + rootY + ' L ' + (cx - SW) + ' ' + hubY
                    + ' L ' + (cx + SW) + ' ' + hubY + ' L ' + (cx + SW) + ' ' + rootY + ' L ' + (cx + HW) + ' ' + wideY + ' Z',
                fill: 'white', stroke: 'black', 'stroke-width': 0.4, 'stroke-linejoin': 'round'
            }, g);
            return g;
        };
        const needleL = makeNeedle();
        const needleR = makeNeedle();
        wteSvg('circle', { cx: cx, cy: cy, r: 6.5, fill: 'rgb(40,40,40)', stroke: 'rgb(90,90,90)', 'stroke-width': 0.8 }, svg);

        // Digital readouts.
        const q = opts.quantum > 0 ? opts.quantum : 1;
        const decimals = q < 1 ? (String(q).split('.')[1] || '').length : 0;
        const readL = wteSvg('text', { x: 4, y: H - 2, fill: 'white', 'font-size': 22, 'text-anchor': 'start' }, svg);
        const readR = wteSvg('text', { x: W - 4, y: H - 2, fill: 'white', 'font-size': 22, 'text-anchor': 'end' }, svg);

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
        const fmt = function (v) {
            const r = Math.round(v / q) * q;
            return decimals > 0 ? r.toFixed(decimals) : String(Math.round(r));
        };

        let lastL = min, lastR = min, syncDeg = 0;
        let hasL = false, hasR = false, syncInitialized = false;
        let syncTimer = null;
        const computeSyncTarget = function () {
            if (lastL < WTE_SYNC_MIN_RUNNING_RPM && lastR < WTE_SYNC_MIN_RUNNING_RPM) return 0;
            // Left slower (L < R) -> negative -> tip deflects left, toward the slower prop.
            let target = (lastL - lastR) / WTE_SYNC_FULL_SCALE_RPM * WTE_SYNC_MAX_DEFLECTION_DEG;
            if (target > WTE_SYNC_MAX_DEFLECTION_DEG) target = WTE_SYNC_MAX_DEFLECTION_DEG;
            if (target < -WTE_SYNC_MAX_DEFLECTION_DEG) target = -WTE_SYNC_MAX_DEFLECTION_DEG;
            return target;
        };
        const stepSync = function () {
            syncTimer = null;
            if (!syncGroup || !hasL || !hasR) return;
            const target = computeSyncTarget();
            if (!syncInitialized) {
                syncInitialized = true;
                syncDeg = target;
            } else {
                syncDeg += (target - syncDeg) * WTE_SYNC_SMOOTHING;
                if (Math.abs(target - syncDeg) < 0.25) syncDeg = target;
            }
            syncGroup.setAttribute('transform', 'rotate(' + syncDeg.toFixed(2) + ' ' + pivot.x + ' ' + pivot.y + ')');
            if (Math.abs(target - syncDeg) >= 0.25 && typeof setTimeout === 'function' && root.isConnected !== false) {
                syncTimer = setTimeout(stepSync, 50);
            }
        };
        const updateSync = function () {
            if (!syncGroup || !hasL || !hasR) return;
            if (syncTimer !== null && typeof clearTimeout === 'function') {
                clearTimeout(syncTimer);
                syncTimer = null;
            }
            stepSync();
        };
        const setOne = function (needle, readout, az, v) {
            if (typeof v !== 'number' || !isFinite(v)) return;
            needle.setAttribute('transform', 'rotate(' + az.toFixed(2) + ' ' + cx + ' ' + cy + ')');
            const txt = fmt(v);
            if (readout.textContent !== txt) readout.textContent = txt;
            readout.setAttribute('fill', colorFor(v));
        };

        const api = {
            setLeft: function (v) {
                if (typeof v !== 'number' || !isFinite(v)) return;
                lastL = v;
                hasL = true;
                setOne(needleL, readL, azLeft(v), v);
                updateSync();
            },
            setRight: function (v) {
                if (typeof v !== 'number' || !isFinite(v)) return;
                lastR = v;
                hasR = true;
                setOne(needleR, readR, azRight(v), v);
                updateSync();
            },
            setAlert: function (on) {
                const anim = on ? 'AlertBlink 1s infinite' : '';
                readL.style.animation = anim;
                readR.style.animation = anim;
            }
        };
        setOne(needleL, readL, azLeft(min), min);
        setOne(needleR, readR, azRight(min), min);
        return api;
    }

    function wteLogicNumber(el, fallback) {
        try {
            if (el && typeof el.getValueAsNumber === 'function') {
                const v = el.getValueAsNumber();
                if (typeof v === 'number' && !isNaN(v)) return v;
            }
        } catch (e) {}
        return fallback;
    }

    function wteTwinDialOptions(cfg) {
        const kind = cfg.__wteKind || 'man';
        const min = wteLogicNumber(cfg.minimum, 0);
        const max = wteLogicNumber(cfg.maximum, kind === 'rpm' ? 3000 : 35);
        const zones = [];
        const cz = cfg.colorZones || [];
        for (let i = 0; i < cz.length; i++) {
            const z = cz[i];
            zones.push({ color: z.color || 'white', begin: wteLogicNumber(z.begin, min), end: wteLogicNumber(z.end, max) });
        }
        const garminRpm = kind === 'rpm' && min === 0 && max === 3000;
        if (garminRpm) {
            zones.length = 0;
            for (let i = 0; i < WTE_BARON_RPM_ZONES.length; i++) zones.push(WTE_BARON_RPM_ZONES[i]);
        }
        const style = cfg.style || {};
        let quantum = style.textIncrement;
        if (!(quantum > 0)) quantum = kind === 'rpm' ? 10 : 0.1;
        let title, unit;
        if (kind === 'rpm') {
            title = cfg.title || cfg.unit || 'RPM';
            unit = cfg.title ? (cfg.unit || '') : '';
        } else {
            title = cfg.title || 'MAN';
            unit = cfg.unit || 'IN HG';
        }
        return {
            kind: kind, min: min, max: max, zones: zones, quantum: quantum,
            title: title, unit: unit,
            graduation: cfg.graduationLength > 0 ? cfg.graduationLength : (kind === 'rpm' ? 500 : 5),
            // Garmin's Baron RPM scale and bands, used only when the gauge range matches (0-3000).
            scale: garminRpm ? WTE_BARON_RPM_SCALE : null,
            ticks: garminRpm ? WTE_BARON_RPM_TICKS : null,
            showSync: kind === 'rpm'
        };
    }

    /** Renders a twin dial for `spec` into `container`. Throws on failure (caller falls back). */
    function wteRenderTwinDial(spec, logicHost, container) {
        const cfg = spec.configuration;
        if (!cfg || !cfg.value1 || !cfg.value2 || !logicHost || typeof logicHost.addLogicAsNumber !== 'function') {
            throw new Error('twin dial: missing values or logic host');
        }
        const wrap = document.createElement('div');
        wrap.className = 'abstract_gauge_container' + (cfg.id ? ' ' + cfg.id : '');
        if (cfg.id) wrap.setAttribute('data-checklist', cfg.id);
        const dial = wteBuildTwinDial(wrap, wteTwinDialOptions(cfg));
        const l = logicHost.addLogicAsNumber(cfg.value1, function (v) { dial.setLeft(v); }, 2);
        const r = logicHost.addLogicAsNumber(cfg.value2, function (v) { dial.setRight(v); }, 2);
        dial.setLeft(l);
        dial.setRight(r);
        if (cfg.redBlink) {
            dial.setAlert(logicHost.addLogicAsNumber(cfg.redBlink, function (v) { dial.setAlert(v !== 0); }, 0) !== 0);
        }
        container.appendChild(wrap);
    }
    WTE_CUSTOM_GAUGE_RENDERERS[WTE_TWIN_DIAL_TYPE] = wteRenderTwinDial;

    /**
     * Adds Garmin's fuel flow numeric readout to a stock DoubleHorizontal fuel flow gauge that WT has
     * already rendered: "FFLOW" on its own row above the gauge, the stock title changed to "GPH", and
     * L/R values (one decimal, slightly larger than "GPH" and set a little higher, as in the Garmin graphic) at either end of that row.
     * The stock bar and pointers are left untouched. Throws if the gauge isn't laid out as expected.
     */
    function wteDecorateFuelFlow(gaugeEl, spec, logicHost) {
        const cfg = spec && spec.configuration;
        if (!gaugeEl || gaugeEl.__wteFflowDone) return;
        if (!cfg || !cfg.value1 || !cfg.value2 || !logicHost || typeof logicHost.addLogicAsNumber !== 'function') {
            throw new Error('fuel flow numeric: missing values or logic host');
        }
        const cont = gaugeEl.querySelector('.double_horiz_container');
        const svg = cont && cont.querySelector('svg');
        if (!svg) throw new Error('fuel flow numeric: gauge layout not found');
        // WT's gauge title is the <text> at y=15 (GaugeTitle in HorizontalBarGauge.tsx).
        let title = null;
        const texts = svg.getElementsByTagName('text');
        for (let i = 0; i < texts.length; i++) {
            if (texts[i].getAttribute('y') === '15') { title = texts[i]; break; }
        }
        if (!title) throw new Error('fuel flow numeric: title not found');

        const header = document.createElement('div');
        header.className = 'wte_fflow_header';
        const hsvg = wteSvg('svg', { viewBox: '0 0 142 14', width: '100%' }, header);
        hsvg.style.display = 'block';
        const htxt = wteSvg('text', { x: 74, y: 13, fill: 'white', 'font-size': 15, 'text-anchor': 'middle' }, hsvg);
        htxt.textContent = 'FFLOW';
        cont.parentNode.insertBefore(header, cont);

        title.textContent = 'GPH';
        const readL = wteSvg('text', { x: 3, y: 13, fill: 'white', 'font-size': 17, 'text-anchor': 'start' }, svg);
        const readR = wteSvg('text', { x: 139, y: 13, fill: 'white', 'font-size': 17, 'text-anchor': 'end' }, svg);
        const redline = WTE_BARON_FFLOW_SCALE.zones[1].begin;
        const paint = function (el, v) {
            if (typeof v === 'number' && isFinite(v)) {
                el.textContent = Math.max(0, v).toFixed(1);
                el.setAttribute('fill', v > redline ? 'red' : 'white');
            } else {
                el.textContent = '';
                el.setAttribute('fill', 'white');
            }
        };
        const l = logicHost.addLogicAsNumber(cfg.value1, function (v) { paint(readL, v); }, 1);
        const r = logicHost.addLogicAsNumber(cfg.value2, function (v) { paint(readR, v); }, 1);
        paint(readL, l);
        paint(readR, r);
        gaugeEl.__wteFflowDone = true;
    }

    /**
     * Fuel quantity: drops the "0" / ">75" scale labels below the L/R pointers (which otherwise cover
     * the end label when the tanks are near full) by extending WT's svg downward. Only the bottom edge
     * moves, so the horizontal scale and the absolutely positioned pointers stay aligned.
     */
    function wteDecorateFuelQty(gaugeEl) {
        if (!gaugeEl || gaugeEl.__wteFuelQtyDone) return;
        const svg = gaugeEl.querySelector('.double_horiz_container svg');
        const labels = svg && svg.querySelector('.ticklabels');
        if (!labels) throw new Error('fuel qty labels: gauge layout not found');
        svg.setAttribute('viewBox', '0 0 142 62');
        const texts = labels.getElementsByTagName('text');
        for (let i = 0; i < texts.length; i++) texts[i].setAttribute('y', '61');
        // End label (">75") is wider than the stock centred slot; right-align it to the scale end.
        if (texts.length > 1) {
            const last = texts[texts.length - 1];
            last.setAttribute('text-anchor', 'end');
            last.setAttribute('x', '142');
        }
        gaugeEl.__wteFuelQtyDone = true;
    }

    /**
     * Applies whichever post-render decorations a stock gauge spec is tagged for. `__wteDecorate` is an
     * optional per-spec function (gaugeEl, spec, logicHost) that other aircraft sections can attach.
     */
    function wteDecorateGauge(gaugeEl, spec, logicHost) {
        if (spec.__wteFflowNumeric) wteDecorateFuelFlow(gaugeEl, spec, logicHost);
        if (spec.__wteFuelQty) wteDecorateFuelQty(gaugeEl);
        if (typeof spec.__wteDecorate === 'function') spec.__wteDecorate(gaugeEl, spec, logicHost);
    }

    function wteNeedsDecoration(spec) {
        return !!(spec && (spec.__wteFflowNumeric || spec.__wteFuelQty || typeof spec.__wteDecorate === 'function'));
    }

    function installTwinDialColumnDispatch() {
        const mod = window.g1000nximfd || window.g1000nxipfd;
        const Col = mod && mod.XMLGaugeColumn;
        if (!Col || !Col.prototype || typeof Col.prototype.onAfterRender !== 'function') return false;
        if (Col.prototype.__wteTwinDialPatched) return true;
        const orig = Col.prototype.onAfterRender;
        Col.prototype.onAfterRender = function () {
            const props = this.props;
            const list = props && props.gaugeConfig;
            let has = false;
            if (Array.isArray(list)) {
                for (let i = 0; i < list.length; i++) {
                    if (list[i] && (WTE_CUSTOM_GAUGE_RENDERERS[list[i].gaugeType] || wteNeedsDecoration(list[i]))) { has = true; break; }
                }
            }
            if (!has) return orig.apply(this, arguments);
            const container = props.ref && props.ref.instance;
            try {
                for (let i = 0; i < list.length; i++) {
                    const g = list[i];
                    const render = g && WTE_CUSTOM_GAUGE_RENDERERS[g.gaugeType];
                    if (render) {
                        let ok = false;
                        try {
                            render(g, props.logicHandler, container);
                            ok = true;
                        } catch (e) {
                            console.error('WTG1000NxiEnhancements: custom gauge failed, using stock gauge', e);
                        }
                        if (!ok) {
                            g.gaugeType = g.__wteOrigType;
                            props.gaugeConfig = [g];
                            orig.call(this);
                        }
                    } else {
                        props.gaugeConfig = [g];
                        orig.call(this);
                        if (wteNeedsDecoration(g) && container) {
                            try {
                                wteDecorateGauge(container.lastElementChild, g, props.logicHandler);
                            } catch (e) {
                                console.error('WTG1000NxiEnhancements: EIS gauge decoration failed, keeping stock gauge', e);
                            }
                        }
                    }
                }
            } finally {
                props.gaugeConfig = list;
            }
        };
        Col.prototype.__wteTwinDialPatched = true;
        return true;
    }

    function wteFindLogicHost(inst) {
        if (!inst) return null;
        const named = [inst.eisXmlLogicHost, inst.xmlLogicHost];
        for (let i = 0; i < named.length; i++) {
            if (named[i] && typeof named[i].addLogicAsNumber === 'function') return named[i];
        }
        return null;
    }

    // Resolves the DOM containers for Engine (0), Lean (1), and System (2) EIS pages.
    // Supports explicit .XMLLeanDisplay/.XMLSystemDisplay classes as well as WT G1000 v1's
    // unclassed sibling <div>s rendered inside the same parent wrapper as .XMLEngineDisplay.
    function wteFindEisPageContainers(inst, eis) {
        const engineEl = eis && eis.querySelector('.XMLEngineDisplay');
        if (!engineEl) return null;
        let leanEl = eis.querySelector('.XMLLeanDisplay');
        let sysEl = eis.querySelector('.XMLSystemDisplay');
        const gc = inst && inst.airframeOptions && inst.airframeOptions.gaugeConfig;
        const parent = engineEl.parentElement;
        if (parent && parent.children && gc) {
            let engIdx = -1;
            for (let i = 0; i < parent.children.length; i++) {
                if (parent.children[i] === engineEl) { engIdx = i; break; }
            }
            if (engIdx >= 0) {
                let nextIdx = engIdx + 1;
                if (gc.leanPage) {
                    if (!leanEl && parent.children[nextIdx]) leanEl = parent.children[nextIdx];
                    nextIdx++;
                }
                if (gc.systemPage) {
                    if (!sysEl && parent.children[nextIdx]) sysEl = parent.children[nextIdx];
                }
            }
        }
        return [engineEl, leanEl || null, sysEl || null];
    }

    // The PFD bundle (g1000nxipfd) renders the same EIS but does not export
    // XMLGaugeColumn, so the column dispatch can't be installed there. Instead,
    // let WT draw the stock gauges, then insert our custom dials across Engine,
    // Lean, and System pages and hide the stock MAN/RPM containers (kept in place
    // so WT's own references stay valid).
    function wteTrySwapTwinDialsInDom(inst, targets, fflowSpecs) {
        const host = wteFindLogicHost(inst);
        const eis = document.getElementsByClassName('eis')[0];
        const pageEls = wteFindEisPageContainers(inst, eis);
        if (!host || !pageEls || !pageEls[0]) return false;

        const findStock = function (pageEl, id) {
            if (!pageEl || !id) return null;
            const list = pageEl.querySelectorAll('.abstract_gauge_container.' + id);
            for (let j = 0; j < list.length; j++) {
                if (!list[j].__wteSwapped) return list[j];
            }
            return null;
        };

        const found = [];
        for (let i = 0; i < targets.length; i++) {
            const t = targets[i];
            const pIdx = typeof t.pageIdx === 'number' ? t.pageIdx : 0;
            const pageEl = pageEls[pIdx];
            if (!pageEl) {
                if (pIdx === 0) return false;
                found.push(null);
                continue;
            }
            const id = t.g && t.g.configuration && t.g.configuration.id;
            const stock = findStock(pageEl, id);
            if (!stock) {
                if (pIdx === 0) return false;
                found.push(null);
                continue;
            }
            found.push(stock);
        }

        const fl = fflowSpecs || [];
        const fflowFound = [];
        for (let i = 0; i < fl.length; i++) {
            const entry = fl[i];
            const spec = entry && entry.g ? entry.g : entry;
            const pIdx = entry && typeof entry.pageIdx === 'number' ? entry.pageIdx : 0;
            const pageEl = pageEls[pIdx];
            if (!pageEl) {
                if (pIdx === 0) return false;
                fflowFound.push(null);
                continue;
            }
            const id = spec && spec.configuration && spec.configuration.id;
            const el = id ? pageEl.querySelector('.abstract_gauge_container.' + id) : null;
            if (!el) {
                if (pIdx === 0) return false;
                fflowFound.push(null);
                continue;
            }
            fflowFound.push({ el: el, spec: spec });
        }

        for (let i = 0; i < fflowFound.length; i++) {
            if (!fflowFound[i]) continue;
            try {
                wteDecorateGauge(fflowFound[i].el, fflowFound[i].spec, host);
            } catch (e) {
                console.error('WTG1000NxiEnhancements: EIS gauge decoration failed, keeping stock gauge', e);
            }
        }
        for (let i = 0; i < targets.length; i++) {
            const stock = found[i];
            if (!stock || stock.__wteSwapped) continue;
            const tmp = document.createElement('div');
            try {
                (targets[i].render || wteRenderTwinDial)(targets[i].g, host, tmp);
                const dial = tmp.firstChild;
                if (dial) {
                    dial.__wteSwapped = true;
                    stock.parentNode.insertBefore(dial, stock);
                    stock.style.display = 'none';
                    stock.__wteSwapped = true;
                }
            } catch (e) {
                console.error('WTG1000NxiEnhancements: twin dial failed, keeping stock gauge', e);
                stock.__wteSwapped = true;
            }
        }
        return true;
    }

    function wteScheduleTwinDialDomSwap(inst, targets, fflowSpecs) {
        let tries = 0;
        const tick = function () {
            tries++;
            let done = false;
            try { done = wteTrySwapTwinDialsInDom(inst, targets, fflowSpecs); } catch (e) { done = true; }
            if (!done && tries < 120) setTimeout(tick, 250);
        };
        setTimeout(tick, 0);
    }

    function applyBaronG58TwinDials(explicitInst) {
        try {
            if (!isBaronG58Airframe()) return false;
            if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false;
            const insts = explicitInst ? [explicitInst] : [document.querySelector('wtg1000-mfd'), document.querySelector('wtg1000-pfd')];
            let any = false;
            let canDispatch = null;
            for (let k = 0; k < insts.length; k++) {
                const inst = insts[k];
                const gc = inst && inst.airframeOptions && inst.airframeOptions.gaugeConfig;
                if (!gc) continue;
                // Engine page, plus the Lean and System pages (which also carry the MAN/RPM gauges).
                const targets = [];      // all pages (MFD column dispatch & PFD DOM swap)
                const decorSpecs = [];   // gauges to decorate after render (PFD DOM path)
                const pages = [gc.enginePage, gc.leanPage, gc.systemPage];
                for (let p = 0; p < pages.length; p++) {
                    const page = pages[p];
                    if (!Array.isArray(page)) continue;
                    for (let i = 0; i < page.length; i++) {
                        const g = page[i];
                        const cfg = g && g.configuration;
                        if (cfg && p === 0) wteApplyBaronEisTitle(cfg);
                        if (cfg && WTE_FFLOW_NUMERIC_IDS[cfg.id]) {
                            try { wteApplyBaronFuelFlowScale(cfg); } catch (e) {}
                        }
                        if (cfg && WTE_FFLOW_NUMERIC_IDS[cfg.id] && cfg.value1 && cfg.value2) {
                            g.__wteFflowNumeric = true;
                            decorSpecs.push({ g: g, pageIdx: p });
                        }
                        if (cfg && WTE_FUEL_QTY_IDS[cfg.id]) {
                            if (wteLogicNumber(cfg.maximum, NaN) === 75) cfg.endText = '>75';
                            g.__wteFuelQty = true;
                            decorSpecs.push({ g: g, pageIdx: p });
                        }
                        const kind = cfg && WTE_TWIN_DIAL_IDS[cfg.id];
                        if (kind && g.gaugeType !== WTE_TWIN_DIAL_TYPE && cfg.value1 && cfg.value2) {
                            targets.push({ g: g, kind: kind, pageIdx: p });
                        }
                    }
                }
                if (targets.length === 0) continue;
                if (canDispatch === null) canDispatch = installTwinDialColumnDispatch();
                for (let i = 0; i < targets.length; i++) targets[i].g.configuration.__wteKind = targets[i].kind;
                if (canDispatch) {
                    // MFD: WT's column renders our dial in place of the stock gauge.
                    for (let i = 0; i < targets.length; i++) {
                        targets[i].g.__wteOrigType = targets[i].g.gaugeType;
                        targets[i].g.gaugeType = WTE_TWIN_DIAL_TYPE;
                    }
                } else {
                    // PFD (reversionary): swap in the DOM after WT renders the EIS (Engine, Lean & System pages).
                    if (targets.length > 0 || decorSpecs.length > 0) wteScheduleTwinDialDomSwap(inst, targets, decorSpecs);
                }
                any = true;
            }
            if (any) baronG58TwinDialsPatched = true;
            return any;
        } catch (e) {
            return false;
        }
    }