/*
 * Minimal stand-ins for the sim and Working Title pieces the plugin touches, so the plugin's real
 * code runs in a normal browser.
 *
 *   SimVar.GetSimVarValue / SetSimVarValue  -> read/write window.HARNESS.state (driven by the sliders)
 *   window.msfssdk / garminsdk / g1000nximfd -> just enough for the bundle to load and register
 *   g1000nximfd.XMLGaugeColumn               -> a WT-like column renderer (the plugin patches it,
 *                                               exactly as it does WT's real class)
 *   HarnessLogicHost                         -> WT's CompositeLogicXMLHost: addLogicAsNumber/String,
 *                                               re-evaluated on every tick, callbacks on change
 *
 * The bar gauges are drawn from WT's HorizontalBarGauge.tsx geometry (same class names, viewBoxes,
 * tick/label/pointer positions), so the plugin's decorators find the markup they expect. Stock WT
 * round dials and vertical bars are drawn as labelled placeholders (in the G36/Baron the plugin
 * replaces them with its own dials anyway).
 */
(function () {
    'use strict';
    const H = window.HARNESS = window.HARNESS || {};
    H.state = H.state || {};

    // ---- SimVar ----------------------------------------------------------
    // Different names for the same quantity, so one slider drives both.
    const ALIASES = { 'ENG MANIFOLD PRESSURE': 'RECIP ENG MANIFOLD PRESSURE' };
    window.SimVar = {
        GetSimVarValue: function (name) {
            const s = H.state;
            const parts = String(name).split(':');
            if (ALIASES[parts[0]]) name = ALIASES[parts[0]] + (parts[1] ? ':' + parts[1] : '');
            if (Object.prototype.hasOwnProperty.call(s, name)) return s[name];
            const base = String(name).split(':')[0];
            if (Object.prototype.hasOwnProperty.call(s, base)) return s[base];
            return 0;
        },
        SetSimVarValue: function (name, _unit, value) { H.state[name] = value; return Promise.resolve(); }
    };

    // ---- SDK stubs (enough for the bundle to load and register) ----------
    window.msfssdk = {
        AvionicsPlugin: class { constructor(binder) { this.binder = binder; } },
        registerPlugin: function (cls) { H.pluginClass = cls; }
    };
    window.garminsdk = window.garminsdk || {};

    // ---- Logic host (WT CompositeLogicXMLHost stand-in) -------------------
    class HarnessLogicHost {
        constructor() { this.entries = []; }
        _round(v, p) { if (typeof v !== 'number' || !isFinite(v)) return v; const f = Math.pow(10, p || 0); return Math.round(v * f) / f; }
        addLogicAsNumber(logic, cb, precision) {
            const v = this._round(logic.getValueAsNumber(), precision);
            this.entries.push({ logic, cb, precision, last: v, str: false });
            return v;
        }
        addLogicAsString(logic, cb) {
            const v = logic.getValueAsString();
            this.entries.push({ logic, cb, last: v, str: true });
            return v;
        }
        tick() {
            for (const e of this.entries) {
                let v;
                try { v = e.str ? e.logic.getValueAsString() : this._round(e.logic.getValueAsNumber(), e.precision); } catch (err) { continue; }
                if (v !== e.last) { e.last = v; try { e.cb(v); } catch (err) { console.error(err); } }
            }
        }
    }
    H.HarnessLogicHost = HarnessLogicHost;

    // ---- Logic element helpers for fixtures ------------------------------
    H.sv = function (name) {
        return { getValueAsNumber: () => Number(SimVar.GetSimVarValue(name)) || 0, getValueAsString: () => String(SimVar.GetSimVarValue(name)) };
    };
    H.num = function (v) { return { getValueAsNumber: () => v, getValueAsString: () => String(v) }; };
    H.str = function (s) { return { getValueAsNumber: () => 0, getValueAsString: () => s }; };
    H.zone = function (color, b, e) { return { color, begin: H.num(b), end: H.num(e) }; };

    // ---- WT-like gauge drawing --------------------------------------------
    const NS = 'http://www.w3.org/2000/svg';
    function el(tag, attrs, parent) {
        const e = document.createElementNS(NS, tag);
        if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
        if (parent) parent.appendChild(e);
        return e;
    }
    const N = (x) => (x && typeof x.getValueAsNumber === 'function') ? x.getValueAsNumber() : x;

    function pointer(cls, label, down) {
        const d = document.createElement('div');
        d.className = cls;
        const s = el('svg', {}, d);
        el('path', {
            d: down ? 'M 0 0 m 15 35 l 5 5 l 0 10 l -10 0 l 0 -10 l 5 -5 z' : 'M 0 0 m 15 35 l 5 -5 l 0 -10 l -10 0 l 0 10 l 5 5 z',
            fill: 'white', stroke: 'black', 'stroke-width': '.5px'
        }, s);
        const t = el('text', { x: 12, y: down ? 48 : 30, class: 'gauge_pointer_text' }, s);
        t.textContent = label || '';
        return d;
    }

    function horizontal(spec, host, dbl) {
        const cfg = spec.configuration, st = cfg.style || {};
        const outer = document.createElement('div');
        outer.className = 'abstract_gauge_container' + (cfg.id ? ' ' + cfg.id : '');
        const c = document.createElement('div');
        c.className = dbl ? 'double_horiz_container' : 'single_horiz_container';
        outer.appendChild(c);
        const width = (!dbl && st.valuePos == 2) ? 90 : 123;
        const svg = el('svg', { viewBox: dbl ? '0 0 142 55' : '0 0 142 40' }, c);
        const left = !dbl && st.valuePos == 1;
        const title = el('text', { x: left ? 11 : 74, y: 15, fill: 'white', 'text-anchor': left ? 'start' : 'middle', 'font-size': 15 }, svg);
        title.textContent = (cfg.title || '') + (cfg.unit ? ' ' + cfg.unit : '');
        const min = N(cfg.minimum), max = N(cfg.maximum);
        const frac = (v) => Math.max(0, Math.min(1, (v - min) / ((max - min) || 1)));
        let valueText = null;
        if (left) {
            valueText = el('text', { x: 134, y: 15, fill: 'white', 'text-anchor': 'end', 'font-size': 15 }, svg);
        }
        const ax = el('g', { class: 'gaugeAxis' }, svg);
        el('line', { x1: 11, y1: 35, x2: 11 + width, y2: 35, stroke: 'white', 'stroke-width': '1.2px' }, ax);
        const zg = el('g', { class: 'colorZones' }, svg);
        (cfg.colorZones || []).forEach(z => {
            const b = N(z.begin), e = N(z.end);
            el('rect', { x: 11 + frac(b) * width, y: dbl ? 32 : 27, width: Math.max(0, (frac(e) - frac(b)) * width), height: 6, fill: z.color }, zg);
        });
        const lg = el('g', { class: 'colorLines' }, svg);
        (cfg.colorLines || []).forEach(l => {
            const x = 11 + frac(N(l.position)) * width;
            el('line', { x1: x, y1: dbl ? 45 : 35, x2: x, y2: dbl ? 25 : 20, stroke: l.color, 'stroke-width': 2 }, lg);
        });
        const rise = 35 - (dbl ? 6.5 : 11), fall = 35 + (dbl ? 6.5 : 0);
        const gb = el('g', { class: 'graduatedBar' }, svg);
        const sl = el('g', { class: 'staticLineElements' }, gb);
        el('line', { x1: 11, y1: rise - 5, x2: 11, y2: fall, stroke: 'white', 'stroke-width': '1.2px' }, sl);
        el('line', { x1: 11 + width, y1: rise - 5, x2: 11 + width, y2: fall, stroke: 'white', 'stroke-width': '1.2px' }, sl);
        const tk = el('g', { class: 'tickmarks' }, gb), tl = el('g', { class: 'ticklabels' }, gb);
        if (cfg.graduationLength !== undefined) {
            const n = Math.trunc((max - min) / cfg.graduationLength) + 1, sp = width / (n - 1);
            for (let i = 0; i < n; i++) {
                const x = 11 + sp * i;
                if (i > 0 && i < n - 1) el('line', { x1: x, y1: rise, x2: x, y2: fall, stroke: 'white', 'stroke-width': '1px' }, tk);
                let lab;
                if (cfg.graduationHasText) lab = '' + cfg.graduationLength * i;
                if (i === 0) lab = cfg.beginText !== undefined ? cfg.beginText : '' + min;
                else if (i === n - 1) lab = cfg.endText !== undefined ? cfg.endText : '' + max;
                if (lab !== undefined) {
                    const g = el('g', {}, tl);
                    el('text', { x: x, y: 55, fill: 'white', 'text-anchor': 'middle', 'font-size': 12 }, g).textContent = lab;
                }
            }
        }
        const move = (d, v) => { d.style.transform = 'translate3d(' + (frac(v) * width) + 'px,0,0)'; };
        if (dbl) {
            const pp = document.createElement('div');
            pp.className = 'gauge_pointers';
            const p1 = pointer('gauge_pointer_top', cfg.cursorText1), p2 = pointer('gauge_pointer_bottom', cfg.cursorText2, true);
            pp.appendChild(p1); pp.appendChild(p2); c.appendChild(pp);
            if (cfg.value1) move(p1, host.addLogicAsNumber(cfg.value1, v => move(p1, v), 2));
            if (cfg.value2) move(p2, host.addLogicAsNumber(cfg.value2, v => move(p2, v), 2));
        } else {
            const p = pointer('gauge_pointer', cfg.cursorText1);
            c.appendChild(p);
            if (cfg.value1) {
                const q = st.textIncrement || 1, prec = st.valuePrecision || 0;
                const upd = (v) => { move(p, v); if (valueText) valueText.textContent = (Math.round(v / q) * q).toFixed(prec); };
                upd(host.addLogicAsNumber(cfg.value1, upd, 2));
            }
        }
        return outer;
    }

    function placeholder(spec, host) {
        const cfg = spec.configuration || {};
        const d = document.createElement('div');
        d.className = 'abstract_gauge_container harness_placeholder' + (cfg.id ? ' ' + cfg.id : '');
        const name = (cfg.title || '') + ' ' + (cfg.unit || '');
        const vals = [];
        const render = () => { d.textContent = '[stock WT ' + spec.gaugeType + '] ' + name.trim() + '  ' + vals.map(v => (Math.round(v * 10) / 10)).join(' / '); };
        ['value1', 'value2'].forEach((k, i) => { if (cfg[k]) vals[i] = host.addLogicAsNumber(cfg[k], v => { vals[i] = v; render(); }, 1); });
        render();
        return d;
    }

    function textRow(spec, host) {
        const cfg = spec.configuration || {};
        const row = document.createElement('div');
        row.className = 'harness_text_row' + (cfg.class ? ' ' + cfg.class : '');
        ['left', 'center', 'right'].forEach(k => {
            const cell = document.createElement('span');
            cell.className = k;
            const c = cfg[k];
            if (c && c.content) {
                if (typeof c.content.getValueAsString === 'function') {
                    cell.textContent = host.addLogicAsString(c.content, v => { cell.textContent = v; });
                } else {
                    cell.textContent = String(c.content);
                }
            }
            row.appendChild(cell);
        });
        return row;
    }

    // WT's XMLGaugeColumn: onAfterRender() draws props.gaugeConfig into props.ref.instance.
    class XMLGaugeColumn {
        constructor(props) { this.props = props; }
        onAfterRender() {
            const list = this.props.gaugeConfig || [];
            const container = this.props.ref.instance;
            const host = this.props.logicHandler;
            for (const g of list) {
                let node;
                switch (g.gaugeType) {
                    case 'Horizontal': node = horizontal(g, host, false); break;
                    case 'DoubleHorizontal': node = horizontal(g, host, true); break;
                    case 'Text': node = textRow(g, host); break;
                    default: node = placeholder(g, host);
                }
                container.appendChild(node);
            }
        }
    }
    window.g1000nximfd = {
        G1000AvionicsPlugin: class { constructor(binder) { this.binder = binder; } },
        XMLGaugeColumn: XMLGaugeColumn
    };
})();
