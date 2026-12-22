    // =========================================================================
    // 13. G36 / G58 display power: PFD on with the battery, MFD with the avionics master
    // =========================================================================
    // Real G36 and G58 (Garmin G1000 System Maintenance Manual 190-02128-05, sec. 2.8): the
    // BAT masters power the PFD (with GIA 1, ADC, AHRS, GTX); the AVIONICS master powers the MFD
    // (with GIA 2, audio, servos). In MSFS 2024 both displays come on only with the avionics
    // master: the G1000 v2 instruments identify as AS1000_PFD_1 / AS1000_MFD_3 (from the
    // attachment's ?Index=), the stock panel.xml names them AS1000_PFD / AS1000_MFD, so their
    // <Electric> rules never apply (electricalLogic undefined) and both fall back to
    // CIRCUIT AVIONICS ON.
    // Fix, only where panel.xml gave the instrument no rule: power the PFD from the circuit named
    // "PFD", the MFD from CIRCUIT AVIONICS ON (the avionics master; circuit names exist in the stock G36 and G58;
    // read by name, so no encrypted circuit indices are needed). If an aircraft doesn't use those
    // names, fall back to the stock behaviour. A rule from panel.xml always wins.
    const WTE_DISPLAY_POWER_TAG = '__wteDisplayPower';

    function wteCircuitOnByName(name) {
        try {
            return !!SimVar.GetSimVarValue("CIRCUIT ON:'" + name + "'_n", 'bool');
        } catch (e) {
            return false;
        }
    }

    /** Power logic for 'pfd' or 'mfd' (getValue / getValueAsNumber / getValueAsString, like panel.xml logic). */
    function wteDisplayPowerLogic(role) {
        const logic = {
            getValue: function () {
                let fallback = false;
                try { fallback = !!SimVar.GetSimVarValue('CIRCUIT AVIONICS ON', 'bool'); } catch (e) {}
                const avionics = wteCircuitOnByName('Avionics');
                const pfd = wteCircuitOnByName('PFD');
                // Avionics master on but neither named circuit reads on: these names aren't used here.
                if (fallback && !avionics && !pfd) return 1;
                if (role === 'pfd') return pfd ? 1 : 0;
                // MFD: the avionics master. The stock fallback (CIRCUIT AVIONICS ON) already follows it;
                // the circuit named "Avionics" does not in the Baron (live with the battery alone).
                return fallback ? 1 : 0;
            },
            getValueAsNumber: function () { return logic.getValue(); },
            getValueAsString: function () { return String(logic.getValue()); }
        };
        logic[WTE_DISPLAY_POWER_TAG] = role;
        return logic;
    }

    /** Applies the rule to one instrument element unless panel.xml already gave it one. */
    function applyDisplayPowerRule(el, role) {
        if (!el || (role !== 'pfd' && role !== 'mfd')) return false;
        const cur = el.electricalLogic;
        if (cur && cur[WTE_DISPLAY_POWER_TAG]) return true;
        if (cur) return false;                       // panel.xml rule matched this instrument: respect it
        el.electricalLogic = wteDisplayPowerLogic(role);
        return true;
    }

    function isDisplayPowerAirframe() {
        try {
            return isBaronG58Airframe() || isBonanzaG36Airframe();
        } catch (e) {
            return false;
        }
    }

    function installG36G58DisplayPower() {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
        let tries = 0;
        const tick = function () {
            tries++;
            if (!isDisplayPowerAirframe()) return tries < 30;  // title may not be set yet
            const pfd = document.querySelector('wtg1000-pfd');
            const mfd = document.querySelector('wtg1000-mfd');
            if (pfd) applyDisplayPowerRule(pfd, 'pfd');
            if (mfd) applyDisplayPowerRule(mfd, 'mfd');
            return tries < 30;                         // keep re-asserting ~30 s in case init resets it
        };
        if (!tick() || typeof setInterval !== 'function') return;
        const h = setInterval(function () {
            try {
                if (!tick()) clearInterval(h);
            } catch (e) {
                clearInterval(h);
            }
        }, 1000);
    }

    try {
        window.__WTG1000_DISPLAY_POWER__ = { logic: wteDisplayPowerLogic, apply: applyDisplayPowerRule, tag: WTE_DISPLAY_POWER_TAG };
    } catch (e) {}
