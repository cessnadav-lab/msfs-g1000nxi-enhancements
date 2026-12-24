    // =========================================================================
    // 16. Lean assist ΔPEAK (all aircraft) and Baron twin cylinder gauge layout
    // =========================================================================
    // (a) WT's CylinderSet.updateValue latches the EGT peak the first time a reading is lower than
    // the one before it, and never moves it again. Any momentary dip (a throttle or mixture change
    // settling, a 1-degree wobble) locks in a false peak, and the engine then reads a POSITIVE ΔPEAK
    // as it keeps warming (seen on the Baron: +181 on one engine, -53 on the other at the same
    // settings). Fix: track the running maximum since lean assist was turned on; declare the peak
    // once EGT has fallen WTE_LEAN_PEAK_DROP_F below that maximum; if EGT later rises above the
    // peak, the peak moves up with it, so ΔPEAK is never positive. WT's own code then shows
    // value - peak as before (we feed it the peak and keep it from latching on its own).
    // (b) Baron G58 only: WT's twin cylinder gauge has a fixed 150 px height, but its contents
    // (ΔPEAK title and values, 80 px columns, title and values) need ~160 px, so the EGT values spill
    // under the CHT gauge, and the CHT gauge reserves ~40 px for a ΔPEAK block it never shows.
    // Let the containers size to their content and drop the CHT gauge's empty ΔPEAK block.
    const WTE_LEAN_PEAK_DROP_F = 5;
    let leanPeakPatched = false;

    function wteLeanPeakStep(state, value) {
        const s = state ? { max: state.max, peak: state.peak } : { max: value, peak: 0 };
        if (value > s.max) s.max = value;
        if (!s.peak) {
            if (s.max - value >= WTE_LEAN_PEAK_DROP_F) s.peak = s.max;
        } else if (value > s.peak) {
            s.peak = value;
        }
        return s;
    }

    function installLeanAssistPeakFix(explicitClass) {
        try {
            const mod = window.g1000nximfd || window.g1000nxipfd;
            const cls = explicitClass || (mod && mod.CylinderSet);
            if (!cls || !cls.prototype || typeof cls.prototype.updateValue !== 'function') return false;
            const proto = cls.prototype;
            if (proto.__wteLeanPeakPatched) { leanPeakPatched = true; return true; }
            const orig = proto.updateValue;
            proto.updateValue = function (value) {
                try {
                    const style = this.props && this.props.style;
                    if (this.leanAssist && style && style.peakTemps && typeof value === 'number' && isFinite(value)) {
                        this.__wteLeanPeak = wteLeanPeakStep(this.__wteLeanPeak, value);
                        this.leaningPriorTemp = value;                 // WT's latch never fires
                        this.leaningPeak = this.__wteLeanPeak.peak || 0;
                    } else {
                        this.__wteLeanPeak = null;                     // lean assist off: start over next time
                    }
                } catch (e) {}
                return orig.apply(this, arguments);
            };
            proto.__wteLeanPeakPatched = true;
            leanPeakPatched = true;
            return true;
        } catch (e) {
            return false;
        }
    }

    function wteFixTwinCylinderContainer(el) {
        if (!el || el.__wteTwinCylFixed) return false;
        el.style.height = 'auto';
        const titles = el.querySelectorAll ? el.querySelectorAll('.twin-temp-title') : [];
        const last = titles.length ? titles[titles.length - 1] : null;
        const isCht = !!(last && /\bCHT\b/i.test(String(last.textContent || '')));
        if (isCht && el.firstElementChild) el.firstElementChild.style.display = 'none';
        el.__wteTwinCylFixed = true;
        return true;
    }

    let baronTwinCylTimer = null;
    function applyBaronTwinCylinderLayout() {
        try {
            if (!isMfdContext || typeof document === 'undefined' || !isBaronG58Airframe()) return false;
            const run = function () {
                try {
                    const els = document.querySelectorAll('.chtegt-container');
                    for (let i = 0; i < els.length; i++) wteFixTwinCylinderContainer(els[i]);
                } catch (e) {}
            };
            run();
            if (!baronTwinCylTimer && typeof setInterval === 'function') baronTwinCylTimer = setInterval(run, 2000);
            return true;
        } catch (e) {
            return false;
        }
    }

    installLeanAssistPeakFix();

    try {
        window.__WTG1000_LEAN_PEAK__ = {
            step: wteLeanPeakStep,
            install: installLeanAssistPeakFix,
            fixContainer: wteFixTwinCylinderContainer,
            dropF: WTE_LEAN_PEAK_DROP_F,
            isPatched: function () { return leanPeakPatched; }
        };
    } catch (e) {}
