    // =========================================================================
    // 17. Fuel totalizer: re-sync GAL REM on the ground (all aircraft)
    // =========================================================================
    // WT's FuelComputer (MFD) sets GAL REM once, from FUEL TOTAL QUANTITY when the instrument
    // starts, then only subtracts burn; a rise in the tanks is treated as a refuel the pilot has to
    // enter. In the sim the fuel load is often set (or settles) after the instruments start, so GAL
    // REM can begin far from the tanks (seen on the Baron: 94 gal on board per the totalizer, 166 in
    // the tanks) and stays off by that amount for the whole flight. Fix: while on the ground with
    // no engine running, set GAL REM to the tanks once they've been steady for WTE_FUELSYNC_STEADY_S
    // and differ by more than WTE_FUELSYNC_TOL_GAL. It uses WT's own 'fuel_adjustment' event (what
    // the GAL REM softkeys send), which also zeroes GAL Used. Once an engine runs, the totalizer is
    // untouched: in flight it behaves as the Garmin's does.
    const WTE_FUELSYNC_TOL_GAL = 0.5;
    const WTE_FUELSYNC_STEADY_S = 3;
    const WTE_FUELSYNC_PERIOD_MS = 1000;
    let fuelSyncStarted = false;

    /**
     * One decision step. s: previous state or null. Returns { state, set } where set is the gallons to
     * set GAL REM to, or null.
     */
    function wteFuelSyncStep(s, onGround, engineRunning, tankGal, remGal, tSec) {
        const st = s ? { tank: s.tank, since: s.since } : { tank: tankGal, since: tSec };
        if (Math.abs(tankGal - st.tank) > 0.05) { st.tank = tankGal; st.since = tSec; }
        let set = null;
        if (onGround && !engineRunning && tSec - st.since >= WTE_FUELSYNC_STEADY_S
            && tankGal >= 0 && Math.abs(tankGal - remGal) > WTE_FUELSYNC_TOL_GAL) {
            set = Math.round(tankGal * 10) / 10;
        }
        return { state: st, set: set };
    }

    function installFuelTotalizerGroundSync(bus) {
        if (fuelSyncStarted || !window.g1000nximfd || !bus || typeof bus.getPublisher !== 'function') return false;
        if (typeof SimVar === 'undefined' || typeof setInterval !== 'function') return false;
        fuelSyncStarted = true;
        const pub = bus.getPublisher();
        let state = null;
        const t0 = Date.now();
        setInterval(function () {
            try {
                const n = Math.max(1, Math.min(4, SimVar.GetSimVarValue('NUMBER OF ENGINES', 'number') || 1));
                let running = false;
                for (let i = 1; i <= n; i++) {
                    if (SimVar.GetSimVarValue('GENERAL ENG COMBUSTION:' + i, 'bool')) running = true;
                }
                const r = wteFuelSyncStep(state, !!SimVar.GetSimVarValue('SIM ON GROUND', 'bool'), running,
                    SimVar.GetSimVarValue('FUEL TOTAL QUANTITY', 'gallons'),
                    SimVar.GetSimVarValue('L:WT1000_Fuel_GalRemaining', 'gallons'), (Date.now() - t0) / 1000);
                state = r.state;
                if (r.set !== null) pub.pub('fuel_adjustment', { direction: 'set', amount: r.set }, false, false);
            } catch (e) {}
        }, WTE_FUELSYNC_PERIOD_MS);
        return true;
    }

    try {
        window.__WTG1000_FUEL_SYNC__ = { step: wteFuelSyncStep, tol: WTE_FUELSYNC_TOL_GAL, steadyS: WTE_FUELSYNC_STEADY_S };
    } catch (e) {}
