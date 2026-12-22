    // =========================================================================
    // 13. Asobo C172 (G1000) EIS: match the Garmin 172S graphics (Engine, Lean, System)
    // =========================================================================
    // Stock panel (asobo_c172sp_g1000 attachments/asobo/function_interior_avionics/panel/panel.xml) is
    // already close. Differences from the G1000 NXi CRG 172S Engine / Engine System displays:
    //  1. Engine page fuel title "FUEL QTY" -> "Fuel QTY" (Lean and System pages already have it).
    //  2. Fuel pointers: Garmin draws L above the bar and R below; stock has R as pointer 1 (top).
    //  3. System page "OIL PSI" / "OIL °F" -> "Oil PSI" / "Oil °F".
    //  4. FFLOW "0" / "20" end labels: defined by the stock gauge (GraduationTextLength 20) but clipped
    //     by WT's single-bar viewBox (same fix as the G36).
    //  5. ENG HRS shown as Garmin's "0001.0" (four digits, one decimal).
    //  6. Battery amps signed ("+110").
    function isAsoboC172G1000Airframe() {
        try {
            if (typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') return false;
            const title = String(SimVar.GetSimVarValue('TITLE', 'string') || '');
            const model = String(SimVar.GetSimVarValue('ATC MODEL', 'string') || '');
            const combined = title + ' ' + model;
            if (/CARENADO|182|T182|STATIONAIR|206|208|CARAVAN/i.test(combined)) return false;
            if (!(/(?:^|[^A-Z0-9])C?172(?:SP?|S)?(?:[^A-Z0-9]|$)|SKYHAWK/i.test(combined))) return false;
            const engCnt = Number(SimVar.GetSimVarValue('NUMBER OF ENGINES', 'number') || 0);
            return engCnt <= 1;
        } catch (e) {
            return false;
        }
    }

    let c172EisPatched = false;

    function wteTextOf(col) {
        try { return col && col.content ? String(col.content.getValueAsString()).trim() : ''; } catch (e) { return ''; }
    }

    /** Replaces a text column's displayed string with f(stock string); idempotent. */
    function wteWrapTextColumn(col, f) {
        if (!col || !col.content || col.content.__wteWrapped) return false;
        const c = col.content;
        const orig = typeof c.getValueAsString === 'function' ? c.getValueAsString.bind(c) : function () { return ''; };
        c.getValueAsString = function () { return f(String(orig())); };
        c.__wteWrapped = true;
        return true;
    }

    /** "0.1" -> "0001.0" (Garmin ENG HRS format). */
    function wteFormatEngineHours(s) {
        const v = Number(s);
        if (!isFinite(v)) return s;
        const t = Math.max(0, v).toFixed(1);
        const dot = t.indexOf('.');
        return ('0000' + t.slice(0, dot)).slice(-Math.max(4, dot)) + t.slice(dot);
    }

    /** "110" -> "+110"; zero and negatives unchanged. */
    function wteFormatSignedAmps(s) {
        const v = Number(s);
        return (isFinite(v) && v > 0 && String(s).charAt(0) !== '+') ? '+' + s : s;
    }

    function wteFixC172FuelGauge(cfg, isEnginePage) {
        if (!cfg) return;
        if (isEnginePage && typeof cfg.title === 'string' && cfg.title.trim().toUpperCase() === 'FUEL QTY') cfg.title = 'Fuel QTY';
        if (String(cfg.cursorText1).toUpperCase() === 'R' && String(cfg.cursorText2).toUpperCase() === 'L') {
            const v = cfg.value1; cfg.value1 = cfg.value2; cfg.value2 = v;
            cfg.cursorText1 = 'L'; cfg.cursorText2 = 'R';
        }
    }

    /** Edits one instrument's parsed EIS config. Returns { changed, decorated: [{ g, pageIdx }] }. */
    function wteApplyC172FixesToConfig(gc) {
        const res = { changed: 0, decorated: [] };
        const pageNames = ['enginePage', 'leanPage', 'systemPage'];
        for (let p = 0; p < pageNames.length; p++) {
            const list = gc && gc[pageNames[p]];
            if (!Array.isArray(list)) continue;
            for (let i = 0; i < list.length; i++) {
                const g = list[i];
                if (!g || g.__wteC172Done) continue;
                const cfg = g.configuration || {};
                const id = String(cfg.id || '');
                const type = String(g.gaugeType || '');
                if (id === 'Piston_FuelGauge' || (type === 'DoubleHorizontal' && /FUEL/i.test(String(cfg.title || '')))) {
                    wteFixC172FuelGauge(cfg, p === 0);
                } else if (id === 'Piston_FFlowGauge' && p === 0) {
                    g.__wteDecorate = function (gaugeEl) { wteShowSingleHorizEndLabels(gaugeEl); };
                    res.decorated.push({ g: g, pageIdx: p });
                } else if (type === 'Text') {
                    const left = wteTextOf(cfg.left), center = wteTextOf(cfg.center);
                    if (left === 'ENG HRS') wteWrapTextColumn(cfg.right, wteFormatEngineHours);
                    else if (center === 'Amps') { wteWrapTextColumn(cfg.left, wteFormatSignedAmps); wteWrapTextColumn(cfg.right, wteFormatSignedAmps); }
                    else if (left === 'OIL PSI') wteWrapTextColumn(cfg.left, function () { return 'Oil PSI'; });
                    else if (left === 'OIL \u00B0F') wteWrapTextColumn(cfg.left, function () { return 'Oil \u00B0F'; });
                    else continue;
                } else {
                    continue;
                }
                g.__wteC172Done = true;
                res.changed++;
            }
        }
        return res;
    }

    function applyC172EisFixes(explicitInst) {
        try {
            if (!isAsoboC172G1000Airframe()) return false;
            if (!explicitInst && (typeof document === 'undefined' || typeof document.querySelector !== 'function')) return false;
            const insts = explicitInst ? [explicitInst] : [document.querySelector('wtg1000-mfd'), document.querySelector('wtg1000-pfd')];
            let any = false, canDispatch = null;
            for (let k = 0; k < insts.length; k++) {
                const inst = insts[k];
                const gc = inst && inst.airframeOptions && inst.airframeOptions.gaugeConfig;
                if (!gc || !Array.isArray(gc.enginePage)) continue;
                const r = wteApplyC172FixesToConfig(gc);
                if (r.changed) any = true;
                if (r.decorated.length === 0 || explicitInst) continue;
                if (canDispatch === null) canDispatch = installTwinDialColumnDispatch();
                if (!canDispatch) wteScheduleTwinDialDomSwap(inst, [], r.decorated);   // PFD (reversionary)
            }
            if (any) c172EisPatched = true;
            return any;
        } catch (e) {
            console.error('WTG1000NxiEnhancements: C172 EIS fixes failed', e);
            return false;
        }
    }

    try {
        window.__WTG1000_C172_HELPER__ = {
            isAsoboC172G1000Airframe: isAsoboC172G1000Airframe,
            wteApplyC172FixesToConfig: wteApplyC172FixesToConfig,
            wteFormatEngineHours: wteFormatEngineHours,
            wteFormatSignedAmps: wteFormatSignedAmps,
            applyC172EisFixes: applyC172EisFixes,
            isC172Patched: function () { return c172EisPatched; }
        };
    } catch (e) {}
