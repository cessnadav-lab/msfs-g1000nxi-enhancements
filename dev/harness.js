/*
 * Harness UI: aircraft picker, SimVar sliders, and the EIS pages rendered through the plugin's
 * real code (window.__WTE_DEV__ = every top-level function/const of the dev bundle).
 */
(function () {
    'use strict';
    const H = window.HARNESS;
    const D = window.__WTE_DEV__;
    const $ = (id) => document.getElementById(id);
    const errors = $('errors');
    function logError(msg) { const li = document.createElement('li'); li.textContent = msg; errors.appendChild(li); errors.parentElement.hidden = false; }
    window.addEventListener('error', (e) => logError(e.message + ' (' + (e.filename || '').split('/').pop() + ':' + e.lineno + ')'));
    const origErr = console.error.bind(console);
    console.error = function () { origErr.apply(null, arguments); logError([].map.call(arguments, a => (a && a.stack) || String(a)).join(' ')); };

    if (!D) { logError('window.__WTE_DEV__ missing: the dev bundle did not load (see console).'); return; }

    // ---- sliders (SimVar name -> range); per-engine ":2" mirrors ":1" unless "split" is on ----
    const SLIDERS = [
        ['Engine', 'PROP RPM:1', 'RPM', 0, 3200, 10, 2300],
        ['Engine', 'RECIP ENG MANIFOLD PRESSURE:1', 'MAP inHg', 5, 35, 0.1, 23],
        ['Engine', 'ENG FUEL FLOW GPH:1', 'Fuel flow GPH', 0, 30, 0.1, 14.5],
        ['Engine', 'PRESSURE ALTITUDE', 'Pressure alt ft', 0, 18000, 100, 0],
        ['Engine', 'GENERAL ENG EXHAUST GAS TEMPERATURE:1', 'EGT °C', 300, 900, 1, 620],
        ['Engine', 'ENG CYLINDER HEAD TEMPERATURE:1', 'CHT °C', 0, 260, 1, 180],
        ['Engine', 'GENERAL ENG OIL TEMPERATURE:1', 'Oil temp °C', 0, 130, 1, 80],
        ['Engine', 'GENERAL ENG OIL PRESSURE:1', 'Oil press psi', 0, 110, 0.5, 50],
        ['Electrical', 'ELECTRICAL BATTERY VOLTAGE:1', 'Bus 1 V', 0, 33, 0.1, 28],
        ['Electrical', 'ELECTRICAL BATTERY VOLTAGE:2', 'Bus 2 V', 0, 33, 0.1, 27.5],
        ['Electrical', 'ELECTRICAL BUS AMPS:1', 'Amps 1', 0, 120, 1, 40],
        ['Electrical', 'ELECTRICAL BUS AMPS:2', 'Amps 2', 0, 30, 0.5, 8],
        ['Fuel', 'FUEL LEFT QUANTITY', 'Left gal', 0, 40, 0.5, 30],
        ['Fuel', 'FUEL RIGHT QUANTITY', 'Right gal', 0, 40, 0.5, 28],
        ['Fuel', 'L:WT1000_Fuel_GalRemaining', 'GAL REM (fuel computer)', 0, 200, 0.5, 74],
        ['Fuel', 'L:WT1000_Fuel_GalBurned', 'GAL USED', 0, 200, 0.5, 0],
        ['Fuel', 'GROUND VELOCITY', 'Ground speed kt', 0, 220, 1, 160]
    ];
    const ENGINE_KEYS = ['PROP RPM', 'RECIP ENG MANIFOLD PRESSURE', 'ENG FUEL FLOW GPH', 'GENERAL ENG EXHAUST GAS TEMPERATURE',
        'ENG CYLINDER HEAD TEMPERATURE', 'GENERAL ENG OIL TEMPERATURE', 'GENERAL ENG OIL PRESSURE'];

    const saved = (() => { try { return JSON.parse(localStorage.getItem('wteHarness') || '{}'); } catch (e) { return {}; } })();
    const save = () => { try { localStorage.setItem('wteHarness', JSON.stringify({ state: H.state, aircraft: $('aircraft').value, split: $('split').checked, r2: H.state['PROP RPM:2'] })); } catch (e) {} };

    function mirrorEngine2() {
        if ($('split').checked) return;
        for (const k of ENGINE_KEYS) H.state[k + ':2'] = H.state[k + ':1'];
    }

    function buildSliders() {
        const box = $('sliders');
        let group = null;
        for (const [grp, key, label, min, max, step, def] of SLIDERS) {
            if (grp !== group) { group = grp; const h = document.createElement('h3'); h.textContent = grp; box.appendChild(h); }
            const v = (saved.state && key in saved.state) ? saved.state[key] : def;
            H.state[key] = v;
            const row = document.createElement('label');
            row.innerHTML = '<span>' + label + '</span><input type="range"><output></output>';
            const inp = row.querySelector('input'), out = row.querySelector('output');
            Object.assign(inp, { min, max, step, value: v });
            out.textContent = v;
            inp.addEventListener('input', () => { H.state[key] = Number(inp.value); out.textContent = inp.value; mirrorEngine2(); tick(); save(); });
            box.appendChild(row);
        }
        // Baron engine 2 RPM (prop sync), only used when "split" is on
        const r2 = document.createElement('label');
        r2.innerHTML = '<span>RPM engine 2 (split)</span><input type="range" min="0" max="3200" step="10"><output></output>';
        const i2 = r2.querySelector('input'), o2 = r2.querySelector('output');
        i2.value = saved.r2 || 2300; o2.textContent = i2.value;
        i2.addEventListener('input', () => { if ($('split').checked) { H.state['PROP RPM:2'] = Number(i2.value); } o2.textContent = i2.value; tick(); save(); });
        box.appendChild(r2);
        H.r2Input = i2;
    }

    // ---- a tiny stand-in for WT's panel-XML parser (gaugeFactory._parseConfig) ----
    // Enough for the pages the plugin builds itself (G36 Lean/System, Baron Lean/System).
    function logicFrom(node) {
        if (!node) return H.str('');
        const kids = [...node.children];
        if (kids.length === 0) {
            const t = node.textContent;
            return isNaN(Number(t)) || t.trim() === '' ? H.str(t) : H.num(Number(t));
        }
        return expr(kids[0]);
    }
    function expr(n) {
        const kids = [...n.children].map(expr);
        const asNum = (x) => x.getValueAsNumber();
        const mk = (fn, s) => ({ getValueAsNumber: fn, getValueAsString: s || (() => String(fn())) });
        switch (n.tagName) {
            case 'Simvar': return H.sv(n.getAttribute('name'));
            case 'Constant': { const t = n.textContent; return isNaN(Number(t)) ? H.str(t) : H.num(Number(t)); }
            case 'ToFixed': { const p = Number(n.getAttribute('precision') || 0); return mk(() => asNum(kids[0]), () => asNum(kids[0]).toFixed(p)); }
            case 'Multiply': return mk(() => kids.reduce((a, k) => a * asNum(k), 1));
            case 'Add': return mk(() => kids.reduce((a, k) => a + asNum(k), 0), () => kids.map(k => k.getValueAsString()).join(''));
            case 'Divide': return mk(() => asNum(kids[0]) / asNum(kids[1]));
            case 'Substract': return mk(() => asNum(kids[0]) - asNum(kids[1]));
            case 'Greater': return mk(() => (asNum(kids[0]) > asNum(kids[1]) ? 1 : 0));
            case 'Lower': return mk(() => (asNum(kids[0]) < asNum(kids[1]) ? 1 : 0));
            case 'If': {
                const c = n.querySelector(':scope > Condition'), t = n.querySelector(':scope > Then'), e = n.querySelector(':scope > Else');
                const C = logicFrom(c), T = logicFrom(t), E = logicFrom(e);
                return mk(() => (C.getValueAsNumber() ? T : E).getValueAsNumber(), () => (C.getValueAsNumber() ? T : E).getValueAsString());
            }
            default: return mk(() => 0, () => '<' + n.tagName + '>');
        }
    }
    const child = (n, tag) => [...n.children].find(c => c.tagName === tag);
    function parseConfig(pageEl) {
        const out = [];
        for (const n of pageEl.children) {
            if (n.tagName === 'Text') {
                const cfg = { class: n.getAttribute('id') || undefined };
                for (const side of ['Left', 'Center', 'Right']) { const s = child(n, side); if (s) cfg[side.toLowerCase()] = { content: logicFrom(s) }; }
                out.push({ gaugeType: 'Text', configuration: cfg });
            } else if (n.tagName === 'Gauge') {
                const txt = (t) => { const c = child(n, t); return c ? c.textContent : undefined; };
                const cfg = { id: txt('ID'), title: txt('Title'), unit: txt('Unit'), style: {} };
                if (child(n, 'Minimum')) cfg.minimum = logicFrom(child(n, 'Minimum'));
                if (child(n, 'Maximum')) cfg.maximum = logicFrom(child(n, 'Maximum'));
                if (child(n, 'Value')) cfg.value1 = logicFrom(child(n, 'Value'));
                if (child(n, 'Value2')) cfg.value2 = logicFrom(child(n, 'Value2'));
                cfg.colorZones = [...n.children].filter(c => c.tagName === 'ColorZone').map(z =>
                    ({ color: child(z, 'Color').textContent, begin: logicFrom(child(z, 'Begin')), end: logicFrom(child(z, 'End')) }));
                const st = child(n, 'Style'); if (st && child(st, 'TextIncrement')) cfg.style.textIncrement = Number(child(st, 'TextIncrement').textContent);
                out.push({ gaugeType: txt('Type'), configuration: cfg });
            }
        }
        return out;
    }

    // ---- render ----
    let host = null;
    function tick() { if (host) host.tick(); }

    function render() {
        const key = $('aircraft').value;
        const fx = H.fixtures[key];
        Object.assign(H.state, fx.simvars);
        if ($('split').checked) H.state['PROP RPM:2'] = Number(H.r2Input.value);
        mirrorEngine2();
        host = new H.HarnessLogicHost();
        const inst = { airframeOptions: { gaugeConfig: { enginePage: fx.enginePage() } }, gaugeFactory: { _parseConfig: parseConfig } };
        const gc = inst.airframeOptions.gaugeConfig;
        const notes = [];
        try {
            if (key === 'g36') {
                notes.push('ensure Lean/System: ' + D.ensureBonanzaG36EisLeanAndSystemPages(inst));
                notes.push('apply G36 fixes: ' + D.applyBonanzaG36EisFixes(inst));
            } else {
                // The Baron Lean/System builder targets the MFD instance in the page; give it ours.
                notes.push('ensure Lean/System: ' + D.ensureBaronG58EisLeanAndSystemPages(inst));
                notes.push('apply Baron dials: ' + D.applyBaronG58TwinDials(inst));
            }
        } catch (e) { logError('apply: ' + (e.stack || e)); }
        $('notes').textContent = notes.join(' · ');
        for (const [page, id] of [['enginePage', 'engine'], ['leanPage', 'lean'], ['systemPage', 'system']]) {
            const col = $(id);
            col.innerHTML = '';
            if (!Array.isArray(gc[page])) { col.innerHTML = '<div class="harness_placeholder">(no ' + page + ')</div>'; continue; }
            const ref = { instance: col };
            new window.g1000nximfd.XMLGaugeColumn({ gaugeConfig: gc[page], logicHandler: host, ref }).onAfterRender();
        }
        tick();
        save();
    }

    buildSliders();
    if (saved.aircraft) $('aircraft').value = saved.aircraft;
    $('split').checked = !!saved.split;
    $('aircraft').addEventListener('change', render);
    $('split').addEventListener('change', () => { if (!$('split').checked) mirrorEngine2(); else H.state['PROP RPM:2'] = Number(H.r2Input.value); render(); });
    $('rerender').addEventListener('click', render);
    render();

    // live reload from dev/serve.mjs
    try { new EventSource('/events').onmessage = (e) => { if (e.data === 'reload') location.reload(); }; } catch (e) {}
})();
