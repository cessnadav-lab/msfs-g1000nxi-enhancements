    // =========================================================================
    // 14. G36 / G58 CAS: drop Asobo's CHECK GEAR, add FUEL IMBAL
    // =========================================================================
    // The CAS list comes from the aircraft's panel.xml <Annunciations>, parsed into
    // airframeOptions.annunciationConfig before the PFD's CAS component starts (it is also the
    // source for the reversionary CAS on the MFD). Editing that array in onInstalled changes the
    // CAS without replacing the stock (encrypted, for the G58) panel.xml.
    //  - CHECK GEAR: Asobo's caution (gear in transit, or on the ground with the handle up). Neither
    //    the Garmin A36/G36 nor the G58 alert list has a gear message: the real airplanes show gear
    //    state on the lights by the gear handle, and the warning horn (panel.xml voice alert, left
    //    alone) covers gear-up landings. Removed.
    //  - FUEL IMBAL: advisory in both Garmin alert lists. Threshold not published: a guess per
    //    airframe (gallons, left vs right total), with hysteresis so it doesn't flicker.
    // Skipped when the panel already defines a FUEL IMBAL (e.g. an aircraft mod's own panel.xml).
    const WTE_CAS_REMOVE_TEXTS = ['CHECK GEAR'];
    const WTE_FUEL_IMBAL_TEXT = 'FUEL IMBAL';
    const WTE_FUEL_IMBAL_GAL = { g36: 10, g58: 15 };   // guesses; tune when a POH figure turns up
    const WTE_FUEL_IMBAL_HYST_GAL = 2;

    /** Hysteresis step for the imbalance alert. Pure (testable): returns the new active state. */
    function wteFuelImbalStep(active, diffGal, thresholdGal) {
        const d = Math.abs(Number(diffGal) || 0);
        if (active) return d > thresholdGal - WTE_FUEL_IMBAL_HYST_GAL;
        return d > thresholdGal;
    }

    /** Logic element (CompositeLogicXMLElement-like) for FUEL IMBAL. */
    function wteFuelImbalLogic(thresholdGal) {
        let active = false;
        const logic = {
            getValue: function () {
                try {
                    const l = Number(SimVar.GetSimVarValue('FUEL LEFT QUANTITY', 'gallons')) || 0;
                    const r = Number(SimVar.GetSimVarValue('FUEL RIGHT QUANTITY', 'gallons')) || 0;
                    active = wteFuelImbalStep(active, l - r, thresholdGal);
                } catch (e) {}
                return active ? 1 : 0;
            },
            getValueAsNumber: function () { return logic.getValue(); },
            getValueAsString: function () { return String(logic.getValue()); }
        };
        return logic;
    }

    function wteCasAirframeKey() {
        try {
            if (isBaronG58Airframe()) return 'g58';
            if (isBonanzaG36Airframe()) return 'g36';
        } catch (e) {}
        return null;
    }

    /**
     * Edits one parsed annunciation list in place. Returns { removed, added }.
     * annCtor / advisoryType come from msfssdk (passed in for tests).
     */
    function wteApplyCasFixesToList(list, key, annCtor, advisoryType) {
        const res = { removed: 0, added: 0 };
        if (!Array.isArray(list) || !key) return res;
        for (let i = list.length - 1; i >= 0; i--) {
            const a = list[i];
            const text = a && typeof a.text === 'string' ? a.text.trim().toUpperCase() : '';
            if (WTE_CAS_REMOVE_TEXTS.indexOf(text) >= 0) {
                list.splice(i, 1);
                res.removed++;
            }
        }
        const hasImbal = list.some(function (a) {
            return a && typeof a.text === 'string' && a.text.trim().toUpperCase() === WTE_FUEL_IMBAL_TEXT;
        });
        if (!hasImbal && typeof annCtor === 'function') {
            list.push(new annCtor(advisoryType, WTE_FUEL_IMBAL_TEXT, wteFuelImbalLogic(WTE_FUEL_IMBAL_GAL[key]), undefined, 'wte-fuel-imbal'));
            res.added++;
        }
        return res;
    }

    function applyG36G58CasFixes() {
        try {
            const key = wteCasAirframeKey();
            if (!key || typeof document === 'undefined' || typeof document.querySelector !== 'function') return false;
            const annCtor = sdk && sdk.Annunciation;
            const advisory = sdk && sdk.AnnunciationType ? sdk.AnnunciationType.Advisory : 2;
            let done = false;
            ['wtg1000-pfd', 'wtg1000-mfd'].forEach(function (sel) {
                const inst = document.querySelector(sel);
                const ao = inst && inst.airframeOptions;
                if (!ao || inst.__wteCasFixed) return;
                wteApplyCasFixesToList(ao.annunciationConfig, key, annCtor, advisory);
                inst.__wteCasFixed = true;
                done = true;
            });
            return done;
        } catch (e) {
            return false;
        }
    }

    try {
        window.__WTG1000_CAS_HELPER__ = {
            wteFuelImbalStep: wteFuelImbalStep,
            wteApplyCasFixesToList: wteApplyCasFixesToList,
            gallons: WTE_FUEL_IMBAL_GAL
        };
    } catch (e) {}
