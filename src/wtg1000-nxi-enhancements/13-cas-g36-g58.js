    // =========================================================================
    // 14. G36 / G58 CAS: drop Asobo's CHECK GEAR, add FUEL IMBAL
    // =========================================================================
    // The CAS list comes from the aircraft's panel.xml <Annunciations>, parsed into
    // airframeOptions.annunciationConfig before the PFD's CAS component starts (it is also the
    // source for the reversionary CAS on the MFD). Editing that array in onInstalled changes the
    // CAS without replacing the stock (encrypted, for the G58) panel.xml.
    //  - Gear: Asobo's CHECK GEAR caution (gear in transit, or on the ground with the handle up) and,
    //    on the G36, Asobo's GEAR UP (throttle exactly 0 % or full flaps: practically never true) are
    //    removed. In their place one *warning* driven by the gear horn rule below, named per airframe:
    //    G36 "GEAR UP" (Garmin G1000 Cockpit Reference Guide A36/G36: "gear up with power below 12 in Hg
    //    or flaps down", audio = the airframe horn); G58 "CHECK GEAR" (no published rule found yet).
    //    The sim has no horn audio for aural_landing_gear, so the warning's repeating chime
    //    (tone_warning, continuous until acknowledged) is the stand-in for the horn.
    //  - FUEL IMBAL: advisory in both Garmin alert lists. Threshold not published: a guess per
    //    airframe (gallons, left vs right total), with hysteresis so it doesn't flicker.
    // Skipped when the panel already defines a FUEL IMBAL (e.g. an aircraft mod's own panel.xml).
    // Per airframe: alert text, texts of Asobo's gear alerts to remove, and the horn's low-power rule
    // (mapInHg: any engine's manifold pressure below it; throttlePct: any throttle below it).
    const WTE_GEAR_ALERT = {
        g36: { text: 'GEAR UP', remove: ['CHECK GEAR', 'GEAR UP'], mapInHg: 12 },
        g58: { text: 'CHECK GEAR', remove: ['CHECK GEAR'], throttlePct: 20 }
    };
    const WTE_CHECK_GEAR_UUID = 'wte-check-gear';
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
     * annCtor / advisoryType / warningType come from msfssdk (passed in for tests).
     */
    function wteApplyCasFixesToList(list, key, annCtor, advisoryType, warningType) {
        const res = { removed: 0, added: 0 };
        if (!Array.isArray(list) || !key) return res;
        for (let i = list.length - 1; i >= 0; i--) {
            const a = list[i];
            const text = a && typeof a.text === 'string' ? a.text.trim().toUpperCase() : '';
            if (WTE_GEAR_ALERT[key] && WTE_GEAR_ALERT[key].remove.indexOf(text) >= 0 && a.uuid !== WTE_CHECK_GEAR_UUID) {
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
        const hasGear = list.some(function (a) { return a && a.uuid === WTE_CHECK_GEAR_UUID; });
        if (!hasGear && typeof annCtor === 'function') {
            list.unshift(new annCtor(warningType === undefined ? 0 : warningType, WTE_GEAR_ALERT[key].text, wteGearHornLogic(key), undefined, WTE_CHECK_GEAR_UUID));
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
            const warning = sdk && sdk.AnnunciationType ? sdk.AnnunciationType.Warning : 0;
            let done = false;
            ['wtg1000-pfd', 'wtg1000-mfd'].forEach(function (sel) {
                const inst = document.querySelector(sel);
                const ao = inst && inst.airframeOptions;
                if (!ao || inst.__wteCasFixed) return;
                wteApplyCasFixesToList(ao.annunciationConfig, key, annCtor, advisory, warning);
                inst.__wteCasFixed = true;
                done = true;
            });
            return done;
        } catch (e) {
            return false;
        }
    }

    // -------------------------------------------------------------------------
    // Gear warning horn (panel.xml voice alert "aural_landing_gear")
    // -------------------------------------------------------------------------
    // Asobo's condition: gear handle up AND (flaps index > 1 OR throttle exactly 0 %). With a hardware
    // throttle 0 % is rarely reached and index 2 is full flaps, so the horn practically never sounds.
    // Rule here: in flight, gear not down and locked, and (low power OR flaps beyond approach). Low
    // power per airframe (WTE_GEAR_ALERT): G36 manifold pressure below 12 in Hg (Garmin CRG); G58 any
    // throttle below 20 % (stand-in for the horn's throttle switch). Replaces that alert's condition,
    // or adds the alert if the panel has none (silent if the aircraft has no aural_landing_gear sound).
    const WTE_GEAR_HORN_SOUND = 'aural_landing_gear';
    // Sound the horn plays. Asobo's G36/G58 panel.xml names aural_landing_gear, but the sim has no audio
    // for it (silent when played directly on either display). aural_stall is NOT a substitute: in the
    // NXi it is the "stall, stall" voice. Kept as aural_landing_gear until a real horn sound is found;
    // the trigger logic is right (verified in the sim), only the audio is missing.
    const WTE_GEAR_HORN_PLAY_SOUND = WTE_GEAR_HORN_SOUND;

    /** Pure (testable). rule: WTE_GEAR_ALERT entry; defaults to the G58 (throttle) rule. */
    function wteGearHornActive(s, rule) {
        const r = rule || WTE_GEAR_ALERT.g58;
        if (s.onGround) return false;
        const notDown = !s.handleDown || s.gear.some(function (p) { return p < 99.5; });
        if (!notDown) return false;
        const lowPower = r.mapInHg !== undefined
            ? (s.maps || []).some(function (m) { return m < r.mapInHg; })
            : s.throttles.some(function (t) { return t < r.throttlePct; });
        return lowPower || s.flapsIndex > 1;
    }

    function wteGearHornLogic(key) {
        const rule = WTE_GEAR_ALERT[key] || WTE_GEAR_ALERT.g58;
        const logic = {
            getValue: function () {
                try {
                    const n = Math.max(1, Math.min(2, Math.round(Number(SimVar.GetSimVarValue('NUMBER OF ENGINES', 'number')) || 1)));
                    const throttles = [];
                    const maps = [];
                    for (let i = 1; i <= n; i++) {
                        throttles.push(Number(SimVar.GetSimVarValue('GENERAL ENG THROTTLE LEVER POSITION:' + i, 'percent')) || 0);
                        const m = Number(SimVar.GetSimVarValue('RECIP ENG MANIFOLD PRESSURE:' + i, 'inHG'));
                        maps.push(isFinite(m) ? m : 99);
                    }
                    return wteGearHornActive({
                        onGround: !!SimVar.GetSimVarValue('SIM ON GROUND', 'bool'),
                        handleDown: !!SimVar.GetSimVarValue('GEAR HANDLE POSITION', 'bool'),
                        gear: ['CENTER', 'LEFT', 'RIGHT'].map(function (g) { return Number(SimVar.GetSimVarValue('GEAR ' + g + ' POSITION', 'percent')) || 0; }),
                        throttles: throttles,
                        maps: maps,
                        flapsIndex: Number(SimVar.GetSimVarValue('FLAPS HANDLE INDEX', 'number')) || 0
                    }, rule) ? 1 : 0;
                } catch (e) { return 0; }
            },
            getValueAsNumber: function () { return logic.getValue(); },
            getValueAsString: function () { return String(logic.getValue()); }
        };
        return logic;
    }

    /** Edits one parsed voice-alert list in place. Returns 'replaced', 'added' or ''. */
    function wteApplyGearHornToList(list, key, warnCtor, soundOnlyType) {
        if (!Array.isArray(list) || !key) return '';
        if (list.some(function (x) { return x && x.__wteGearHorn; })) return '';
        const w = list.find(function (x) { return x && x.soundId === WTE_GEAR_HORN_SOUND; });
        if (w) {
            try { Object.defineProperty(w, 'condition', { value: wteGearHornLogic(key), writable: true, configurable: true }); }
            catch (e) { w.condition = wteGearHornLogic(key); }
            try { Object.defineProperty(w, 'soundId', { value: WTE_GEAR_HORN_PLAY_SOUND, writable: true, configurable: true }); }
            catch (e) { w.soundId = WTE_GEAR_HORN_PLAY_SOUND; }
            try { if (typeof Name_Z === 'function') w._soundEventId = new Name_Z(WTE_GEAR_HORN_PLAY_SOUND); } catch (e) {}
            w.__wteGearHorn = true;
            return 'replaced';
        }
        if (typeof warnCtor !== 'function') return '';
        const nw = new warnCtor(soundOnlyType, wteGearHornLogic(key), undefined, undefined, WTE_GEAR_HORN_PLAY_SOUND, false);
        nw.__wteGearHorn = true;
        list.push(nw);
        return 'added';
    }

    function applyG36G58GearHorn() {
        try {
            const key = wteCasAirframeKey();
            if (!key || typeof document === 'undefined' || typeof document.querySelector !== 'function') return false;
            const soundOnly = sdk && sdk.WarningType ? sdk.WarningType.SoundOnly : 3;
            let done = false;
            ['wtg1000-pfd', 'wtg1000-mfd'].forEach(function (sel) {
                const inst = document.querySelector(sel);
                const ao = inst && inst.airframeOptions;
                if (!ao) return;
                if (wteApplyGearHornToList(ao.warningConfig, key, sdk && sdk.Warning, soundOnly)) done = true;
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
            gallons: WTE_FUEL_IMBAL_GAL,
            wteGearHornActive: wteGearHornActive,
            gearAlert: WTE_GEAR_ALERT,
            wteApplyGearHornToList: wteApplyGearHornToList
        };
    } catch (e) {}
