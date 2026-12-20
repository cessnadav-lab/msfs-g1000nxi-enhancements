    // =========================================================================
    // 13. TAWS "DON'T SINK": departure only (all G1000 aircraft)
    // =========================================================================
    // The Negative Climb Rate alert ("TERRAIN" / "DON'T SINK") is not WT code: it is a
    // <VoicesAlerts> entry in the aircraft's panel.xml (Asobo's stock G1000 panels, e.g. the G36),
    // evaluated by WT's XMLWarningFactory with Asobo's XML logic elements. Its condition is:
    //   DistanceFromOrigin < 2 NM  AND  HeadingChangeFromDeparture < 110 deg  AND
    //   (sink rate over a height table  OR  altitude lost since the highest point since takeoff,
    //    at 50-700 ft AGL).
    // The altitude-loss branch measures from the highest altitude since leaving the ground, so on
    // any approach back to the departure airport within 110 deg of the departure heading it is true
    // all the way from 700 ft to 50 ft: a continuous false alert on a stabilized approach.
    // Garmin's NCR (G1000 NXi pilot's guide, TAWS-B) protects the climb after takeoff only. So the
    // departure phase ends, until the next time on the ground, once the aircraft has climbed above
    // 700 ft AGL or gone more than 2 NM from the origin; it never starts after an in-air start. After
    // that, DistanceFromOrigin reports "far" (it is only used by this alert), which turns the alert
    // off. During the climb-out the stock logic is unchanged.
    let tawsDontSinkPatched = false;
    const WTE_NCR_MAX_AGL_FT = 700;
    const WTE_NCR_MAX_DIST_NM = 2;
    const WTE_NCR_FAR_NM = 9999;

    /** Departure-phase state machine. Pure (testable): returns the new state. */
    function wteNcrPhaseStep(state, onGround, aglFt, distNm) {
        const s = state || { sawGround: false, done: false };
        if (onGround) return { sawGround: true, done: false };
        if (s.done) return s;
        if (!s.sawGround || aglFt > WTE_NCR_MAX_AGL_FT || distNm > WTE_NCR_MAX_DIST_NM) {
            return { sawGround: s.sawGround, done: true };
        }
        return s;
    }

    function installTawsDontSinkTakeoffOnly(explicitClass) {
        try {
            if (tawsDontSinkPatched && !explicitClass) return true;
            const cls = explicitClass
                || (typeof DistanceFromOriginXMLElement !== 'undefined' ? DistanceFromOriginXMLElement : null);
            if (!cls || !cls.prototype || typeof cls.prototype.getValue !== 'function') return false;
            const proto = cls.prototype;
            if (proto.__wteNcrPatched) { tawsDontSinkPatched = true; return true; }
            const origGetValue = proto.getValue;
            proto.getValue = function (ctx) {
                const v = origGetValue.apply(this, arguments);
                try {
                    const dist = Number(v);
                    const onGround = !!SimVar.GetSimVarValue('SIM ON GROUND', 'bool');
                    const agl = Number(SimVar.GetSimVarValue('PLANE ALT ABOVE GROUND', 'feet')) || 0;
                    this.__wteNcrPhase = wteNcrPhaseStep(this.__wteNcrPhase, onGround, agl, isFinite(dist) ? dist : 0);
                    if (this.__wteNcrPhase.done) return WTE_NCR_FAR_NM;
                } catch (e) {}
                return v;
            };
            proto.__wteNcrPatched = true;
            tawsDontSinkPatched = true;
            return true;
        } catch (e) {
            return false;
        }
    }

    try {
        window.__WTG1000_TAWS_HELPER__ = {
            wteNcrPhaseStep: wteNcrPhaseStep,
            installTawsDontSinkTakeoffOnly: installTawsDontSinkTakeoffOnly,
            isPatched: function () { return tawsDontSinkPatched; }
        };
    } catch (e) {}
