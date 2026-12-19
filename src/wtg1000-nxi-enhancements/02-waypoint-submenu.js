    // =========================================================================
    // 1B. WTG1000 NXi Waypoint Selection Submenu (PFD & MFD)
    //     Real Garmin G1000 NXi behavior (190-02177-00 Rev. A, Fig. 5-46,
    //     pp. 19, 173-174, 180, 187-188, 218, 223):
    //     Turning the small FMS knob counter-clockwise on a focused Waypoint
    //     input field (or on an FPL row) opens the Waypoint Submenu with four
    //     tabs: Flight Plan -> Nearest -> Recent -> User.
    // =========================================================================

    const SUBMENU_TABS = ['Flight Plan', 'Nearest', 'Recent', 'User'];
    const SUBMENU_VISIBLE_ROWS = 7;
    const MAX_RECENT_WAYPOINTS = 25;
    const MAX_NEAREST_WAYPOINTS = 25;
    const NEAREST_RADIUS_METERS = 370400; // 200 NM
    const RECENT_STORAGE_KEY = 'WTG1000_NXI_RECENT_WAYPOINTS_V1';

    // --- Cross-Session Persistent Storage (MSFS Native DataStorage + localStorage Fallback) ---
    function hasMsfsDataStorage() {
        try {
            if (typeof GetStoredData === 'function' && typeof SetStoredData === 'function') {
                if (typeof GetDataStorage === 'function') {
                    return Boolean(GetDataStorage());
                }
                return true;
            }
        } catch (e) {}
        return false;
    }

    function persistReadRaw(key) {
        try {
            if (hasMsfsDataStorage()) {
                const val = GetStoredData(key);
                if (typeof val === 'string' && val.length > 0) {
                    return val;
                }
            }
        } catch (e) {}
        try {
            if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
                const val = localStorage.getItem(key);
                if (typeof val === 'string' && val.length > 0) {
                    return val;
                }
            }
        } catch (e) {}
        return null;
    }

    function persistWriteRaw(key, value) {
        const str = String(value == null ? '' : value);
        let wroteDataStore = false;
        try {
            if (hasMsfsDataStorage()) {
                SetStoredData(key, str);
                wroteDataStore = true;
            }
        } catch (e) {}
        try {
            if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
                localStorage.setItem(key, str);
            }
        } catch (e) {}
        return wroteDataStore;
    }

    function persistDeleteRaw(key) {
        try {
            if (hasMsfsDataStorage()) {
                if (typeof DeleteStoredData === 'function') {
                    DeleteStoredData(key);
                } else {
                    SetStoredData(key, '');
                }
            }
        } catch (e) {}
        try {
            if (typeof localStorage !== 'undefined' && typeof localStorage.removeItem === 'function') {
                localStorage.removeItem(key);
            }
        } catch (e) {}
    }

    const isMfdContext = !!window.g1000nximfd;
    const isPfdContext = !!window.g1000nxipfd && !isMfdContext;

    let submenuFms = null;
    let submenuBus = null;
    let submenuViewService = null;
    let sharedFacLoader = null;
    let autoOpenSubmenuUntil = 0;

    let planeLat = NaN;
    let planeLon = NaN;
    const nearestSessions = new Map(); // searchType -> { sessionPromise, knownIcaos, sortedItems, lastRefreshMs, lastLat, lastLon, inFlight }
    let cachedUserItems = [];
    let recentIcaos = [];

    const activeSubmenuState = {
        isOpen: false,
        inputComp: null,
        wptInput: null,
        mod: null,
        tabIndex: 0,
        items: [],
        selectedIndex: -1,
        scrollTop: 0,
        savedIcao: '',
        savedRawText: '',
        ownerViewKey: '',
        domRoot: null,
        domLeftArrow: null,
        domRightArrow: null,
        domTabBox: null,
        domList: null,
        domScrollbar: null,
        domThumb: null
    };

    function safeSetSimVar(name, unit, value) {
        try {
            if (typeof SimVar !== 'undefined' && typeof SimVar.SetSimVarValue === 'function') {
                SimVar.SetSimVarValue(name, unit, value);
            }
        } catch (e) {}
    }

    function publishSubmenuDiagnostics() {
        const prefix = isMfdContext ? 'L:CT182T_MFD_SUB_' : 'L:CT182T_PFD_SUB_';
        safeSetSimVar(prefix + 'OPEN', 'Number', activeSubmenuState.isOpen ? 1 : 0);
        safeSetSimVar(prefix + 'TAB', 'Number', activeSubmenuState.isOpen ? activeSubmenuState.tabIndex : -1);
        safeSetSimVar(prefix + 'CNT', 'Number', activeSubmenuState.isOpen ? activeSubmenuState.items.length : 0);
        safeSetSimVar(prefix + 'IDX', 'Number', activeSubmenuState.isOpen ? activeSubmenuState.selectedIndex : -1);
    }

    function publishFlightPlanDiagnostics() {
        if (!isMfdContext || !submenuFms) {
            return;
        }
        try {
            if (typeof submenuFms.hasPrimaryFlightPlan === 'function' && submenuFms.hasPrimaryFlightPlan()) {
                const plan = submenuFms.getPrimaryFlightPlan();
                safeSetSimVar('L:CT182T_DBG_FPL_LEN', 'Number', Number(plan.length || 0));
                safeSetSimVar('L:CT182T_DBG_HAS_ORIG', 'Number', plan.originAirport ? 1 : 0);
                safeSetSimVar('L:CT182T_DBG_HAS_DEST', 'Number', plan.destinationAirport ? 1 : 0);
                const apprIdx = (plan.procedureDetails && typeof plan.procedureDetails.approachIndex === 'number')
                    ? plan.procedureDetails.approachIndex
                    : -1;
                safeSetSimVar('L:CT182T_DBG_APPR_IDX', 'Number', apprIdx);
            }
        } catch (e) {}
    }

    function isSelectableWaypointIcao(icao) {
        if (!icao || typeof icao !== 'string') {
            return false;
        }
        if (!sdk || !sdk.ICAO || typeof sdk.ICAO.isFacility !== 'function' || !sdk.ICAO.isFacility(icao)) {
            return false;
        }
        const FT = sdk.FacilityType || {};
        const ft = sdk.ICAO.getFacilityType(icao);
        if (FT.RWY !== undefined && ft === FT.RWY) {
            return false;
        }
        if (FT.VIS !== undefined && ft === FT.VIS) {
            return false;
        }
        const ident = typeof sdk.ICAO.getIdent === 'function' ? sdk.ICAO.getIdent(icao).trim() : '';
        return ident.length > 0;
    }

    function matchesSearchFilter(icao, filter) {
        if (!isSelectableWaypointIcao(icao)) {
            return false;
        }
        const FST = sdk.FacilitySearchType || {};
        const FT = sdk.FacilityType || {};
        const ft = sdk.ICAO.getFacilityType(icao);
        if (filter === FST.Airport) {
            return ft === FT.Airport;
        }
        if (filter === FST.Intersection) {
            return ft === FT.Intersection;
        }
        if (filter === FST.Vor) {
            return ft === FT.VOR;
        }
        if (filter === FST.Ndb) {
            return ft === FT.NDB;
        }
        if (filter === FST.User) {
            return ft === FT.USR;
        }
        return true;
    }

    function loadRecentFromStorage() {
        try {
            const raw = persistReadRaw(RECENT_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    const merged = [];
                    const seen = new Set();
                    for (let i = 0; i < parsed.length; i++) {
                        const ic = parsed[i];
                        if (isSelectableWaypointIcao(ic) && !seen.has(ic)) {
                            seen.add(ic);
                            merged.push(ic);
                        }
                    }
                    for (let i = 0; i < recentIcaos.length; i++) {
                        const ic = recentIcaos[i];
                        if (isSelectableWaypointIcao(ic) && !seen.has(ic)) {
                            seen.add(ic);
                            merged.push(ic);
                        }
                    }
                    recentIcaos = merged.slice(0, MAX_RECENT_WAYPOINTS);
                }
            }
        } catch (e) {}
    }

    function saveRecentToStorage() {
        try {
            persistWriteRaw(RECENT_STORAGE_KEY, JSON.stringify(recentIcaos));
        } catch (e) {}
    }

    function recordRecentIcao(icao) {
        if (!isSelectableWaypointIcao(icao)) {
            return;
        }
        loadRecentFromStorage();
        if (recentIcaos.length > 0 && recentIcaos[0] === icao) {
            return;
        }
        const next = [icao];
        for (let i = 0; i < recentIcaos.length; i++) {
            if (recentIcaos[i] !== icao) {
                next.push(recentIcaos[i]);
            }
            if (next.length >= MAX_RECENT_WAYPOINTS) {
                break;
            }
        }
        recentIcaos = next;
        saveRecentToStorage();
    }

    function recordRecentFromFplEvent(icao) {
        if (!isSelectableWaypointIcao(icao)) {
            return;
        }
        // Deduplicate PFD/MFD synced FlightPlanner writes: let MFD persist immediately;
        // PFD checks after a short delay and skips writing if MFD already wrote the ICAO.
        if (isPfdContext && typeof setTimeout === 'function') {
            setTimeout(function () {
                recordRecentIcao(icao);
            }, 150);
            return;
        }
        recordRecentIcao(icao);
    }

    function seedRecentFromFlightPlan(fms) {
        try {
            if (!fms || typeof fms.hasPrimaryFlightPlan !== 'function' || !fms.hasPrimaryFlightPlan()) {
                return;
            }
            loadRecentFromStorage();
            if (isPfdContext) {
                return;
            }
            const plan = fms.getPrimaryFlightPlan();
            const FPST = sdk.FlightPlanSegmentType || {};
            const cands = [];
            if (plan.originAirport) {
                cands.push(plan.originAirport);
            }
            if (typeof plan.segments === 'function') {
                for (const seg of plan.segments()) {
                    if (!seg || !Array.isArray(seg.legs)) {
                        continue;
                    }
                    if (seg.segmentType === FPST.Departure || seg.segmentType === FPST.Arrival || seg.segmentType === FPST.Approach) {
                        continue;
                    }
                    for (let j = 0; j < seg.legs.length; j++) {
                        const legDef = seg.legs[j];
                        if (legDef && legDef.leg && legDef.leg.fixIcao) {
                            cands.push(legDef.leg.fixIcao);
                        }
                    }
                }
            } else if (typeof plan.legs === 'function') {
                for (const legDef of plan.legs()) {
                    if (legDef && legDef.leg && legDef.leg.fixIcao) {
                        cands.push(legDef.leg.fixIcao);
                    }
                }
            }
            if (plan.destinationAirport) {
                cands.push(plan.destinationAirport);
            }
            const seen = new Set(recentIcaos);
            let changed = false;
            for (let i = 0; i < cands.length; i++) {
                const ic = cands[i];
                if (isSelectableWaypointIcao(ic) && !seen.has(ic) && recentIcaos.length < MAX_RECENT_WAYPOINTS) {
                    seen.add(ic);
                    recentIcaos.push(ic);
                    changed = true;
                }
            }
            if (changed) {
                saveRecentToStorage();
            }
        } catch (e) {}
    }

    function getPlaneCoordinates() {
        if (!isNaN(planeLat) && !isNaN(planeLon) && !(planeLat === 0 && planeLon === 0)) {
            return { lat: planeLat, lon: planeLon };
        }
        try {
            if (typeof SimVar !== 'undefined' && typeof SimVar.GetSimVarValue === 'function') {
                const lat = Number(SimVar.GetSimVarValue('PLANE LATITUDE', 'degrees'));
                const lon = Number(SimVar.GetSimVarValue('PLANE LONGITUDE', 'degrees'));
                if (!isNaN(lat) && !isNaN(lon) && !(lat === 0 && lon === 0)) {
                    planeLat = lat;
                    planeLon = lon;
                    return { lat: lat, lon: lon };
                }
            }
        } catch (e) {}
        return null;
    }

    function computeDistanceRad(lat1Deg, lon1Deg, lat2Deg, lon2Deg) {
        const toRad = Math.PI / 180;
        const dLat = (lat2Deg - lat1Deg) * toRad;
        const dLon = (lon2Deg - lon1Deg) * toRad;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
            + Math.cos(lat1Deg * toRad) * Math.cos(lat2Deg * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        return 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    function getFacilityLoader(wptInput) {
        if (wptInput && wptInput.store && wptInput.store.facLoader) {
            if (!sharedFacLoader) {
                sharedFacLoader = wptInput.store.facLoader;
            }
            return wptInput.store.facLoader;
        }
        if (sharedFacLoader) {
            return sharedFacLoader;
        }
        if (submenuFms && submenuFms.facLoader) {
            sharedFacLoader = submenuFms.facLoader;
            return sharedFacLoader;
        }
        if (submenuBus && sdk.FacilityRepository && sdk.FacilityLoader) {
            try {
                sharedFacLoader = new sdk.FacilityLoader(sdk.FacilityRepository.getRepository(submenuBus));
                return sharedFacLoader;
            } catch (e) {}
        }
        return null;
    }

    function getNearestSearchTypeForFilter(filter) {
        const FST = sdk.FacilitySearchType || {};
        if (filter === FST.Intersection || filter === FST.Vor || filter === FST.Ndb || filter === FST.User) {
            return filter;
        }
        return FST.Airport !== undefined ? FST.Airport : 1;
    }

    // Real Garmin G1000 NXi Nearest Airport Criteria (AUX -> System Setup -> Nearest Airport):
    // Defaults match stock WT G1000 NXi (MFD.js / PFD.js / garminsdk.js): Hard Only + 3,000 ft,
    // excluding Closed, HeliportOnly, and Private airports.
    const DEFAULT_NEAREST_APT_MIN_LENGTH_FT = 3000;
    let nearestAptCriteriaBound = false;
    let nearestAptMinLengthFt = DEFAULT_NEAREST_APT_MIN_LENGTH_FT;
    let nearestAptSurfaceTypes = (sdk.RunwaySurfaceCategory && sdk.RunwaySurfaceCategory.Hard !== undefined)
        ? sdk.RunwaySurfaceCategory.Hard
        : 2;

    function getDefaultNearestAptSurfaceMask() {
        return (sdk.RunwaySurfaceCategory && sdk.RunwaySurfaceCategory.Hard !== undefined)
            ? sdk.RunwaySurfaceCategory.Hard
            : 2;
    }

    function invalidateNearestAirportCacheAndRefresh() {
        const FST = sdk.FacilitySearchType || {};
        const aptType = FST.Airport !== undefined ? FST.Airport : 1;
        const entry = nearestSessions.get(aptType);
        if (entry) {
            entry.knownIcaos.clear();
            entry.sortedItems = [];
            entry.lastRefreshMs = 0;
            if (entry.sessionPromise) {
                entry.sessionPromise.then(function (session) {
                    if (session) {
                        applyAirportSessionFilters(session);
                    }
                }).catch(function () {});
            }
        }
        if (activeSubmenuState.isOpen && activeSubmenuState.tabIndex === 1 && activeSubmenuState.wptInput) {
            const filter = getInputSearchFilter(activeSubmenuState.wptInput);
            if (getNearestSearchTypeForFilter(filter) === aptType) {
                refreshNearestForType(aptType, activeSubmenuState.wptInput, true, function () {
                    if (activeSubmenuState.isOpen && activeSubmenuState.tabIndex === 1) {
                        populateSubmenuItems(true);
                    }
                });
            }
        }
    }

    function initNearestAirportCriteriaWatcher() {
        if (nearestAptCriteriaBound || !submenuBus) {
            return;
        }
        try {
            const mfdMod = window.g1000nximfd;
            const pfdMod = window.g1000nxipfd;
            const garmin = window.garminsdk;
            let mgr = null;
            let lenKey = 'runwayLength';
            let surfKey = 'surfaceTypes';

            if (mfdMod && mfdMod.NearestAirportSearchSettings && typeof mfdMod.NearestAirportSearchSettings.getManager === 'function') {
                mgr = mfdMod.NearestAirportSearchSettings.getManager(submenuBus);
            } else if (pfdMod && pfdMod.NearestAirportSearchSettings && typeof pfdMod.NearestAirportSearchSettings.getManager === 'function') {
                mgr = pfdMod.NearestAirportSearchSettings.getManager(submenuBus);
            } else if (garmin && garmin.NearestAirportUserSettings && typeof garmin.NearestAirportUserSettings.getManager === 'function') {
                mgr = garmin.NearestAirportUserSettings.getManager(submenuBus);
                lenKey = 'nearestAptRunwayLength';
                surfKey = 'nearestAptRunwaySurfaceTypes';
            }
            if (!mgr || typeof mgr.getSetting !== 'function') {
                return;
            }
            nearestAptCriteriaBound = true;
            const lenSetting = mgr.getSetting(lenKey);
            const surfSetting = mgr.getSetting(surfKey);
            if (lenSetting && typeof lenSetting.sub === 'function') {
                lenSetting.sub(function (v) {
                    const num = Number(v);
                    const nextLen = (isFinite(num) && num >= 0) ? num : DEFAULT_NEAREST_APT_MIN_LENGTH_FT;
                    if (nextLen !== nearestAptMinLengthFt) {
                        nearestAptMinLengthFt = nextLen;
                        invalidateNearestAirportCacheAndRefresh();
                    }
                }, true);
            }
            if (surfSetting && typeof surfSetting.sub === 'function') {
                surfSetting.sub(function (v) {
                    const num = Number(v);
                    const nextSurf = (isFinite(num) && num > 0) ? num : getDefaultNearestAptSurfaceMask();
                    if (nextSurf !== nearestAptSurfaceTypes) {
                        nearestAptSurfaceTypes = nextSurf;
                        invalidateNearestAirportCacheAndRefresh();
                    }
                }, true);
            }
        } catch (e) {}
    }

    function getNearestAirportCriteria() {
        if (!nearestAptCriteriaBound && submenuBus) {
            initNearestAirportCriteriaWatcher();
        }
        return {
            minLengthFt: nearestAptMinLengthFt,
            surfaceTypes: nearestAptSurfaceTypes
        };
    }

    function applyAirportSessionFilters(session) {
        if (!session) {
            return;
        }
        const criteria = getNearestAirportCriteria();
        if (typeof session.setAirportFilter === 'function') {
            // Match stock WT G1000 NXi (PFD.js / MFD.js): exclude closed airports, HeliportOnly, and Private
            const ACM = sdk.AirportClassMask || {};
            const mask = (ACM.HardSurface || 2)
                | (ACM.SoftSurface || 4)
                | (ACM.AllWater || 8);
            try {
                session.setAirportFilter(false, mask);
            } catch (e) {}
        }
        if (typeof session.setExtendedAirportFilters === 'function') {
            // Pre-filter short runways natively in Coherent (1m cushion for ft->m rounding; exact check follows in JS)
            const minLenM = Math.max(0, Math.floor(criteria.minLengthFt * 0.3048) - 1);
            try {
                session.setExtendedAirportFilters(2147483647, 2147483647, 3, minLenM);
            } catch (e) {}
        }
    }

    function classifyRunwaySurfaceCategoryFallback(runway) {
        if (!runway) {
            return 1; // Unknown
        }
        if (sdk.RunwayUtils && typeof sdk.RunwayUtils.getSurfaceCategory === 'function') {
            return sdk.RunwayUtils.getSurfaceCategory(runway);
        }
        const RSC = sdk.RunwaySurfaceCategory || { Unknown: 1, Hard: 2, Soft: 4, Water: 8 };
        const RST = sdk.RunwaySurfaceType || {};
        const s = runway.surface;
        // Concrete=0, Asphalt=4, Bituminous=16, Brick=17, Macadam=18, Planks=19, SteelMats=21, Tarmac=23, Paint=26
        if (s === (RST.Concrete !== undefined ? RST.Concrete : 0)
            || s === (RST.Asphalt !== undefined ? RST.Asphalt : 4)
            || s === (RST.Bituminous !== undefined ? RST.Bituminous : 16)
            || s === (RST.Brick !== undefined ? RST.Brick : 17)
            || s === (RST.Macadam !== undefined ? RST.Macadam : 18)
            || s === (RST.SteelMats !== undefined ? RST.SteelMats : 21)
            || s === (RST.Tarmac !== undefined ? RST.Tarmac : 23)) {
            return RSC.Hard !== undefined ? RSC.Hard : 2;
        }
        if (s === (RST.WaterFSX !== undefined ? RST.WaterFSX : 2)
            || s === (RST.Water !== undefined ? RST.Water : 24)) {
            return RSC.Water !== undefined ? RSC.Water : 8;
        }
        if (typeof s === 'number') {
            return RSC.Soft !== undefined ? RSC.Soft : 4;
        }
        return RSC.Unknown !== undefined ? RSC.Unknown : 1;
    }

    function matchesNearestAirportCriteria(fac, explicitCriteria) {
        if (!fac) {
            return false;
        }
        const AC = sdk.AirportClass || {};
        if (typeof fac.airportClass === 'number') {
            const heliClass = AC.HeliportOnly !== undefined ? AC.HeliportOnly : 4;
            const privClass = AC.Private !== undefined ? AC.Private : 5;
            if (fac.airportClass === heliClass || fac.airportClass === privClass) {
                return false;
            }
        }
        if (!Array.isArray(fac.runways) || fac.runways.length === 0) {
            return false;
        }
        const criteria = explicitCriteria || getNearestAirportCriteria();
        const minLenFt = (typeof criteria.minLengthFt === 'number' && isFinite(criteria.minLengthFt) && criteria.minLengthFt >= 0)
            ? criteria.minLengthFt
            : DEFAULT_NEAREST_APT_MIN_LENGTH_FT;
        const surfMask = (typeof criteria.surfaceTypes === 'number' && isFinite(criteria.surfaceTypes) && criteria.surfaceTypes > 0)
            ? criteria.surfaceTypes
            : getDefaultNearestAptSurfaceMask();

        if (sdk.AirportUtils && typeof sdk.AirportUtils.hasMatchingRunway === 'function') {
            try {
                return Boolean(sdk.AirportUtils.hasMatchingRunway(fac, minLenFt, surfMask));
            } catch (e) {}
        }
        const minLenMeters = minLenFt * 0.3048 - 0.01;
        for (let i = 0; i < fac.runways.length; i++) {
            const rw = fac.runways[i];
            if (!rw || typeof rw.length !== 'number' || !isFinite(rw.length)) {
                continue;
            }
            if (rw.length >= minLenMeters) {
                const cat = classifyRunwaySurfaceCategoryFallback(rw);
                if ((cat & surfMask) !== 0) {
                    return true;
                }
            }
        }
        return false;
    }

    function refreshNearestForType(searchType, wptInput, force, onUpdated) {
        const facLoader = getFacilityLoader(wptInput);
        if (!facLoader || typeof facLoader.startNearestSearchSession !== 'function') {
            return;
        }
        const pos = getPlaneCoordinates();
        if (!pos) {
            return;
        }

        const FST = sdk.FacilitySearchType || {};
        const isAirportSearch = searchType === (FST.Airport !== undefined ? FST.Airport : 1);
        const criteriaSnapshot = isAirportSearch ? getNearestAirportCriteria() : null;

        let entry = nearestSessions.get(searchType);
        if (!entry) {
            entry = {
                sessionPromise: null,
                knownIcaos: new Set(),
                sortedItems: [],
                lastRefreshMs: 0,
                lastLat: NaN,
                lastLon: NaN,
                inFlight: false,
                pendingCallbacks: []
            };
            entry.sessionPromise = Promise.resolve(facLoader.startNearestSearchSession(searchType)).then(function (session) {
                if (!session) {
                    if (nearestSessions.get(searchType) === entry) {
                        nearestSessions.delete(searchType);
                    }
                    return null;
                }
                if (isAirportSearch) {
                    applyAirportSessionFilters(session);
                }
                return session;
            }).catch(function () {
                if (nearestSessions.get(searchType) === entry) {
                    nearestSessions.delete(searchType);
                }
                return null;
            });
            nearestSessions.set(searchType, entry);
        }

        if (typeof onUpdated === 'function') {
            entry.pendingCallbacks.push(onUpdated);
        }

        const flushCallbacks = function () {
            const cbs = entry.pendingCallbacks.splice(0, entry.pendingCallbacks.length);
            for (let i = 0; i < cbs.length; i++) {
                try {
                    cbs[i](entry.sortedItems);
                } catch (e) {}
            }
        };

        const now = Date.now();
        if (!force && entry.sortedItems.length > 0 && (now - entry.lastRefreshMs) < 10000) {
            if (!isNaN(entry.lastLat) && computeDistanceRad(pos.lat, pos.lon, entry.lastLat, entry.lastLon) < 0.0003) {
                flushCallbacks();
                return;
            }
        }
        if (entry.inFlight) {
            return;
        }
        entry.inFlight = true;

        entry.sessionPromise.then(function (session) {
            if (!session || typeof session.searchNearest !== 'function') {
                if (nearestSessions.get(searchType) === entry) {
                    nearestSessions.delete(searchType);
                }
                entry.inFlight = false;
                flushCallbacks();
                return;
            }
            const maxFetch = isAirportSearch ? 200 : 60;
            return Promise.resolve(session.searchNearest(pos.lat, pos.lon, NEAREST_RADIUS_METERS, maxFetch)).then(function (diff) {
                if (diff) {
                    if (Array.isArray(diff.added)) {
                        for (let i = 0; i < diff.added.length; i++) {
                            if (isSelectableWaypointIcao(diff.added[i])) {
                                entry.knownIcaos.add(diff.added[i]);
                            }
                        }
                    }
                    if (Array.isArray(diff.removed)) {
                        for (let i = 0; i < diff.removed.length; i++) {
                            entry.knownIcaos.delete(diff.removed[i]);
                        }
                    }
                }

                const icaoList = Array.from(entry.knownIcaos);
                return Promise.all(icaoList.map(function (icao) {
                    return Promise.resolve(facLoader.getFacility(sdk.ICAO.getFacilityType(icao), icao)).then(function (fac) {
                        if (!fac || typeof fac.lat !== 'number' || typeof fac.lon !== 'number') {
                            return null;
                        }
                        if (isAirportSearch && !matchesNearestAirportCriteria(fac, criteriaSnapshot)) {
                            return null;
                        }
                        return {
                            icao: icao,
                            ident: sdk.ICAO.getIdent(icao).trim(),
                            dist: computeDistanceRad(pos.lat, pos.lon, fac.lat, fac.lon)
                        };
                    }).catch(function () {
                        return null;
                    });
                }));
            }).then(function (loaded) {
                entry.inFlight = false;
                if (!Array.isArray(loaded)) {
                    flushCallbacks();
                    return;
                }
                const valid = [];
                for (let i = 0; i < loaded.length; i++) {
                    if (loaded[i] && loaded[i].ident) {
                        valid.push(loaded[i]);
                    }
                }
                valid.sort(function (a, b) {
                    return a.dist - b.dist;
                });
                entry.sortedItems = valid.slice(0, MAX_NEAREST_WAYPOINTS);
                entry.lastRefreshMs = Date.now();
                entry.lastLat = pos.lat;
                entry.lastLon = pos.lon;
                flushCallbacks();
            });
        }).catch(function () {
            entry.inFlight = false;
            flushCallbacks();
        });
    }

    function refreshUserWaypoints(wptInput, onUpdated) {
        const facLoader = getFacilityLoader(wptInput);
        const FST = sdk.FacilitySearchType || {};
        if (!facLoader || typeof facLoader.searchByIdent !== 'function' || FST.User === undefined) {
            return;
        }
        Promise.resolve(facLoader.searchByIdent(FST.User, '', 100)).then(function (icaos) {
            if (!Array.isArray(icaos)) {
                return;
            }
            const next = [];
            const seen = new Set();
            for (let i = 0; i < icaos.length; i++) {
                const ic = icaos[i];
                if (isSelectableWaypointIcao(ic) && !seen.has(ic)) {
                    seen.add(ic);
                    next.push({ icao: ic, ident: sdk.ICAO.getIdent(ic).trim() });
                }
            }
            cachedUserItems = next;
            if (typeof onUpdated === 'function') {
                onUpdated(cachedUserItems);
            }
        }).catch(function () {});
    }

    function getFlightPlanSubmenuItems(filter) {
        const out = [];
        const seen = new Set();
        const addIcao = function (icao) {
            if (icao && !seen.has(icao) && matchesSearchFilter(icao, filter)) {
                seen.add(icao);
                out.push({ icao: icao, ident: sdk.ICAO.getIdent(icao).trim() });
            }
        };
        try {
            if (submenuFms && typeof submenuFms.hasPrimaryFlightPlan === 'function' && submenuFms.hasPrimaryFlightPlan()) {
                const plan = submenuFms.getPrimaryFlightPlan();
                if (plan.originAirport) {
                    addIcao(plan.originAirport);
                }
                if (typeof plan.legs === 'function') {
                    for (const legDef of plan.legs()) {
                        if (legDef && legDef.leg && legDef.leg.fixIcao) {
                            addIcao(legDef.leg.fixIcao);
                        }
                    }
                }
                if (plan.destinationAirport) {
                    addIcao(plan.destinationAirport);
                }
            }
            if (out.length === 0 && submenuFms && submenuFms.flightPlanner && typeof submenuFms.flightPlanner.hasFlightPlan === 'function' && submenuFms.flightPlanner.hasFlightPlan(1)) {
                const dtoPlan = submenuFms.flightPlanner.getFlightPlan(1);
                if (dtoPlan && typeof dtoPlan.legs === 'function') {
                    for (const legDef of dtoPlan.legs()) {
                        if (legDef && legDef.leg && legDef.leg.fixIcao) {
                            addIcao(legDef.leg.fixIcao);
                        }
                    }
                }
            }
        } catch (e) {}
        return out;
    }

    function getTabItems(tabIndex, wptInput) {
        const filter = (wptInput && wptInput.props) ? wptInput.props.filter : undefined;
        if (tabIndex === 0) {
            return getFlightPlanSubmenuItems(filter);
        }
        if (tabIndex === 1) {
            const searchType = getNearestSearchTypeForFilter(filter);
            const entry = nearestSessions.get(searchType);
            const current = entry ? entry.sortedItems.filter(function (it) { return matchesSearchFilter(it.icao, filter); }) : [];
            refreshNearestForType(searchType, wptInput, current.length === 0, function () {
                if (activeSubmenuState.isOpen && activeSubmenuState.tabIndex === 1 && activeSubmenuState.wptInput === wptInput) {
                    const updatedEntry = nearestSessions.get(searchType);
                    const updated = updatedEntry ? updatedEntry.sortedItems.filter(function (it) { return matchesSearchFilter(it.icao, filter); }) : [];
                    const hadNone = activeSubmenuState.items.length === 0;
                    activeSubmenuState.items = updated;
                    if (updated.length === 0) {
                        activeSubmenuState.selectedIndex = -1;
                        activeSubmenuState.scrollTop = 0;
                        restoreSubmenuSavedPreview(wptInput, activeSubmenuState.inputComp, activeSubmenuState.savedIcao, activeSubmenuState.savedRawText);
                    } else if (hadNone) {
                        activeSubmenuState.selectedIndex = 0;
                        activeSubmenuState.scrollTop = 0;
                        previewIcaoInWaypointInput(wptInput, updated[0].icao, false);
                    } else if (activeSubmenuState.selectedIndex >= updated.length) {
                        activeSubmenuState.selectedIndex = updated.length - 1;
                        previewIcaoInWaypointInput(wptInput, updated[activeSubmenuState.selectedIndex].icao, false);
                    } else if (activeSubmenuState.selectedIndex >= 0 && activeSubmenuState.selectedIndex < updated.length) {
                        previewIcaoInWaypointInput(wptInput, updated[activeSubmenuState.selectedIndex].icao, false);
                    }
                    renderActiveSubmenuDom();
                    publishSubmenuDiagnostics();
                }
            });
            return current;
        }
        if (tabIndex === 2) {
            loadRecentFromStorage();
            const out = [];
            for (let i = 0; i < recentIcaos.length; i++) {
                const ic = recentIcaos[i];
                if (matchesSearchFilter(ic, filter)) {
                    out.push({ icao: ic, ident: sdk.ICAO.getIdent(ic).trim() });
                }
            }
            return out;
        }
        if (tabIndex === 3) {
            const FST = sdk.FacilitySearchType || {};
            if (filter !== undefined && filter !== FST.All && filter !== FST.AllExceptVisual && filter !== FST.User) {
                return [];
            }
            refreshUserWaypoints(wptInput, function () {
                if (activeSubmenuState.isOpen && activeSubmenuState.tabIndex === 3 && activeSubmenuState.wptInput === wptInput) {
                    const updated = cachedUserItems.filter(function (it) { return matchesSearchFilter(it.icao, filter); });
                    const hadNone = activeSubmenuState.items.length === 0;
                    activeSubmenuState.items = updated;
                    if (updated.length === 0) {
                        activeSubmenuState.selectedIndex = -1;
                        activeSubmenuState.scrollTop = 0;
                        restoreSubmenuSavedPreview(wptInput, activeSubmenuState.inputComp, activeSubmenuState.savedIcao, activeSubmenuState.savedRawText);
                    } else if (hadNone) {
                        activeSubmenuState.selectedIndex = 0;
                        activeSubmenuState.scrollTop = 0;
                        previewIcaoInWaypointInput(wptInput, updated[0].icao, false);
                    } else if (activeSubmenuState.selectedIndex >= updated.length) {
                        activeSubmenuState.selectedIndex = updated.length - 1;
                        previewIcaoInWaypointInput(wptInput, updated[activeSubmenuState.selectedIndex].icao, false);
                    } else if (activeSubmenuState.selectedIndex >= 0 && activeSubmenuState.selectedIndex < updated.length) {
                        previewIcaoInWaypointInput(wptInput, updated[activeSubmenuState.selectedIndex].icao, false);
                    }
                    renderActiveSubmenuDom();
                    publishSubmenuDiagnostics();
                }
            });
            return cachedUserItems.filter(function (it) { return matchesSearchFilter(it.icao, filter); });
        }
        return [];
    }

    function ensureSubmenuDom() {
        if (typeof document === 'undefined' || !document.createElement) {
            return null;
        }
        if (document.head && !document.getElementById('wt-g1000-wpt-submenu-styles')) {
            const styleEl = document.createElement('style');
            styleEl.id = 'wt-g1000-wpt-submenu-styles';
            styleEl.textContent = [
                '.wt-wpt-submenu {',
                '  position: absolute;',
                '  z-index: 20;',
                '  width: 162px;',
                '  background: #0a0c0f;',
                '  border: 2px solid #b8c0c8;',
                '  border-radius: 5px;',
                '  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.88);',
                '  font-family: Roboto, sans-serif;',
                '  color: whitesmoke;',
                '  pointer-events: none;',
                '  user-select: none;',
                '  box-sizing: border-box;',
                '}',
                '.wt-wpt-submenu-header {',
                '  display: flex;',
                '  align-items: center;',
                '  justify-content: space-between;',
                '  height: 24px;',
                '  padding: 2px 3px;',
                '  background: linear-gradient(to bottom, #2c313a 0%, #14171d 100%);',
                '  border-bottom: 1px solid #6e7680;',
                '  border-radius: 3px 3px 0 0;',
                '  box-sizing: border-box;',
                '}',
                '.wt-wpt-submenu-arrow {',
                '  width: 13px;',
                '  text-align: center;',
                '  color: cyan;',
                '  font-size: 12px;',
                '  line-height: 1;',
                '}',
                '.wt-wpt-submenu-tabbox {',
                '  flex: 1;',
                '  text-align: center;',
                '  color: cyan;',
                '  font-size: 15px;',
                '  line-height: 17px;',
                '  background: #000000;',
                '  border: 1px solid #8c949c;',
                '  padding: 0 3px;',
                '  white-space: nowrap;',
                '  overflow: hidden;',
                '}',
                '.wt-wpt-submenu-body {',
                '  display: flex;',
                '  flex-direction: row;',
                '  height: 140px;',
                '  padding: 2px 3px;',
                '  background: #050608;',
                '  border-radius: 0 0 3px 3px;',
                '  box-sizing: border-box;',
                '}',
                '.wt-wpt-submenu-list {',
                '  flex: 1;',
                '  display: flex;',
                '  flex-direction: column;',
                '  overflow: hidden;',
                '}',
                '.wt-wpt-submenu-row {',
                '  height: 19.4px;',
                '  line-height: 19.4px;',
                '  padding: 0 5px;',
                '  font-size: 16px;',
                '  color: whitesmoke;',
                '  white-space: nowrap;',
                '  overflow: hidden;',
                '}',
                '.wt-wpt-submenu-row.wt-selected {',
                '  background-color: cyan;',
                '  color: #000000;',
                '  font-weight: bold;',
                '}',
                '.wt-wpt-submenu-scrollbar {',
                '  width: 6px;',
                '  margin-left: 3px;',
                '  background: #1b1f26;',
                '  border-left: 1px solid #3a4048;',
                '  position: relative;',
                '}',
                '.wt-wpt-submenu-thumb {',
                '  position: absolute;',
                '  left: 1px;',
                '  right: 1px;',
                '  background: #d8dee6;',
                '  border-radius: 1px;',
                '}'
            ].join('\n');
            document.head.appendChild(styleEl);
        }

        if (!activeSubmenuState.domRoot) {
            const root = document.createElement('div');
            root.className = 'wt-wpt-submenu';
            root.style.display = 'none';

            const header = document.createElement('div');
            header.className = 'wt-wpt-submenu-header';

            const leftArrow = document.createElement('span');
            leftArrow.className = 'wt-wpt-submenu-arrow';
            leftArrow.textContent = '\u25C4';

            const tabBox = document.createElement('div');
            tabBox.className = 'wt-wpt-submenu-tabbox';

            const rightArrow = document.createElement('span');
            rightArrow.className = 'wt-wpt-submenu-arrow';
            rightArrow.textContent = '\u25BA';

            header.appendChild(leftArrow);
            header.appendChild(tabBox);
            header.appendChild(rightArrow);

            const body = document.createElement('div');
            body.className = 'wt-wpt-submenu-body';

            const list = document.createElement('div');
            list.className = 'wt-wpt-submenu-list';

            const scrollbar = document.createElement('div');
            scrollbar.className = 'wt-wpt-submenu-scrollbar';
            const thumb = document.createElement('div');
            thumb.className = 'wt-wpt-submenu-thumb';
            scrollbar.appendChild(thumb);

            body.appendChild(list);
            body.appendChild(scrollbar);

            root.appendChild(header);
            root.appendChild(body);

            activeSubmenuState.domRoot = root;
            activeSubmenuState.domLeftArrow = leftArrow;
            activeSubmenuState.domRightArrow = rightArrow;
            activeSubmenuState.domTabBox = tabBox;
            activeSubmenuState.domList = list;
            activeSubmenuState.domScrollbar = scrollbar;
            activeSubmenuState.domThumb = thumb;
        }
        return activeSubmenuState.domRoot;
    }

    function positionSubmenuDom(inputComp) {
        const root = ensureSubmenuDom();
        if (!root || !inputComp) {
            return;
        }
        try {
            const inputEl = (typeof inputComp.getHighlightElement === 'function' && inputComp.getHighlightElement())
                || (inputComp.inputValueContainerRef && inputComp.inputValueContainerRef.instance)
                || null;
            if (!inputEl || typeof inputEl.getBoundingClientRect !== 'function') {
                if (document.body && root.parentElement !== document.body) {
                    document.body.appendChild(root);
                }
                return;
            }
            const hostEl = (typeof inputEl.closest === 'function'
                && inputEl.closest('.popout-dialog, .mfd-dark-background, .mfd-page, .pfd-page, .ui-view-container'))
                || document.body;
            if (hostEl && root.parentElement !== hostEl) {
                hostEl.appendChild(root);
            }
            const elRect = inputEl.getBoundingClientRect();
            const hostRect = hostEl.getBoundingClientRect();
            let left = Math.round(elRect.left - hostRect.left);
            let top = Math.round(elRect.bottom - hostRect.top + 2);

            if (hostRect.width > 170 && (left + 162) > (hostRect.width - 4)) {
                left = Math.max(4, Math.round(hostRect.width - 166));
            }
            if (left < 2) {
                left = 2;
            }
            if (typeof window !== 'undefined' && window.innerHeight > 220 && (elRect.bottom + 168) > (window.innerHeight - 36)) {
                top -= Math.round((elRect.bottom + 168) - (window.innerHeight - 36));
            }
            root.style.left = left + 'px';
            root.style.top = top + 'px';
        } catch (e) {}
    }

    function renderActiveSubmenuDom() {
        const root = ensureSubmenuDom();
        if (!root) {
            return;
        }
        if (!activeSubmenuState.isOpen) {
            root.style.display = 'none';
            return;
        }
        root.style.display = 'block';
        activeSubmenuState.domTabBox.textContent = SUBMENU_TABS[activeSubmenuState.tabIndex] || '';
        activeSubmenuState.domLeftArrow.style.visibility = activeSubmenuState.tabIndex > 0 ? 'visible' : 'hidden';
        activeSubmenuState.domRightArrow.style.visibility = activeSubmenuState.tabIndex < (SUBMENU_TABS.length - 1) ? 'visible' : 'hidden';

        const listEl = activeSubmenuState.domList;
        while (listEl.firstChild) {
            listEl.removeChild(listEl.firstChild);
        }

        const items = activeSubmenuState.items;
        const start = activeSubmenuState.scrollTop;
        const end = Math.min(items.length, start + SUBMENU_VISIBLE_ROWS);
        for (let i = start; i < end; i++) {
            const row = document.createElement('div');
            row.className = 'wt-wpt-submenu-row' + (i === activeSubmenuState.selectedIndex ? ' wt-selected' : '');
            row.textContent = items[i].ident;
            listEl.appendChild(row);
        }

        if (items.length > SUBMENU_VISIBLE_ROWS) {
            activeSubmenuState.domScrollbar.style.display = 'block';
            const trackH = 136;
            const thumbH = Math.max(16, Math.round((SUBMENU_VISIBLE_ROWS / items.length) * trackH));
            const maxScroll = Math.max(1, items.length - SUBMENU_VISIBLE_ROWS);
            const thumbTop = Math.round((activeSubmenuState.scrollTop / maxScroll) * (trackH - thumbH));
            activeSubmenuState.domThumb.style.height = thumbH + 'px';
            activeSubmenuState.domThumb.style.top = thumbTop + 'px';
        } else {
            activeSubmenuState.domScrollbar.style.display = 'none';
        }
        try {
            if (typeof root.getBoundingClientRect === 'function') {
                const r = root.getBoundingClientRect();
                const ok = (r.width >= 150 && r.height >= 120 && r.left >= 0 && r.top >= 20 && r.right <= 1025 && r.bottom <= 740) ? 1 : 0;
                safeSetSimVar(isMfdContext ? 'L:CT182T_DBG_MFD_SUB_RECT_OK' : 'L:CT182T_DBG_PFD_SUB_RECT_OK', 'Number', ok);
            }
        } catch (e) {}
    }

    function invalidateWaypointStoreLoads(wptInput) {
        try {
            if (!wptInput) {
                return;
            }
            wptInput._wtLoadReqId = (wptInput._wtLoadReqId || 0) + 1;
            wptInput._wtPendingLoadIcao = '';
            wptInput._wtPendingLoadDone = true;
            if (wptInput.store && typeof wptInput.store.loadIcaosOpId === 'number') {
                wptInput.store.loadIcaosOpId++;
            }
        } catch (e) {}
    }

    function setWaypointInputVisualText(wptInput, inputComp, text) {
        const str = text || '';
        try {
            const comp = inputComp || (wptInput && wptInput.inputComponentRef && wptInput.inputComponentRef.instance) || null;
            if (comp && typeof comp.setText === 'function') {
                comp.setText(str, 0, false);
                return;
            }
            if (wptInput && typeof wptInput.onInputTextValueOverride === 'function') {
                wptInput.onInputTextValueOverride(str);
            }
        } catch (e) {}
    }

    function restoreSubmenuSavedPreview(wptInput, inputComp, savedIcao, savedRawText) {
        if (!wptInput) {
            return;
        }
        invalidateWaypointStoreLoads(wptInput);
        if (!wptInput._wtIsInsideWptInfo) {
            const fallbackIdent = (savedIcao && sdk.ICAO && typeof sdk.ICAO.getIdent === 'function')
                ? sdk.ICAO.getIdent(savedIcao).trim()
                : '';
            setWaypointInputVisualText(wptInput, inputComp, savedRawText || fallbackIdent);
            return;
        }
        if (savedIcao) {
            previewIcaoInWaypointInput(wptInput, savedIcao, false);
        } else {
            previewIcaoInWaypointInput(wptInput, '', false);
            if (savedRawText) {
                setWaypointInputVisualText(wptInput, inputComp, savedRawText);
            }
        }
    }

    function previewIcaoInWaypointInput(wptInput, icao, isCommit) {
        if (!wptInput || !wptInput.store) {
            return Promise.resolve();
        }
        const ident = (icao && sdk.ICAO && typeof sdk.ICAO.getIdent === 'function')
            ? sdk.ICAO.getIdent(icao).trim()
            : '';

        // Hover-only preview on non-WptInfo inputs (SelectApproach / SelectDepArr / DirectTo / WPT):
        // Update visible input text only without mutating props.selectedIcao or directToExistingData until ENT.
        if (!isCommit && !wptInput._wtIsInsideWptInfo) {
            setWaypointInputVisualText(wptInput, activeSubmenuState.inputComp, ident);
            return Promise.resolve();
        }

        try {
            setWaypointInputVisualText(wptInput, activeSubmenuState.inputComp, ident);
            if (wptInput.store.inputValue && typeof wptInput.store.inputValue.set === 'function') {
                wptInput.store.inputValue.set(ident);
            }
            if (!icao) {
                invalidateWaypointStoreLoads(wptInput);
                wptInput.store._matchedIcaos = [];
                wptInput.store._matchedWaypoints = [];
                if (typeof wptInput.store.clearWaypoint === 'function') {
                    wptInput.store.clearWaypoint();
                }
                if (isCommit && wptInput.props && wptInput.props.selectedIcao && typeof wptInput.props.selectedIcao.set === 'function') {
                    if (typeof wptInput.props.selectedIcao.get !== 'function' || wptInput.props.selectedIcao.get() !== '') {
                        wptInput.props.selectedIcao.set('');
                    }
                }
                wptInput._wtPendingLoadPromise = Promise.resolve();
                return wptInput._wtPendingLoadPromise;
            }
            const curWpt = wptInput.store.selectedWaypoint && wptInput.store.selectedWaypoint.get();
            const curFac = curWpt && curWpt.facility && curWpt.facility.get();
            if (curFac && curFac.icao === icao) {
                if (isCommit && wptInput.props && wptInput.props.selectedIcao && typeof wptInput.props.selectedIcao.set === 'function') {
                    if (typeof wptInput.props.selectedIcao.get !== 'function' || wptInput.props.selectedIcao.get() !== icao) {
                        wptInput.props.selectedIcao.set(icao);
                    }
                }
                wptInput._wtLoadReqId = (wptInput._wtLoadReqId || 0) + 1;
                wptInput._wtPendingLoadIcao = icao;
                wptInput._wtPendingLoadDone = true;
                wptInput._wtPendingLoadPromise = Promise.resolve();
                return wptInput._wtPendingLoadPromise;
            }
            if (typeof wptInput.store.loadIcaoData === 'function') {
                const reqId = (wptInput._wtLoadReqId || 0) + 1;
                wptInput._wtLoadReqId = reqId;
                wptInput._wtPendingLoadIcao = icao;
                wptInput._wtPendingLoadDone = false;
                const loadPromise = Promise.resolve(wptInput.store.loadIcaoData([icao]))
                    .then(function () {
                        if (wptInput._wtLoadReqId === reqId && isCommit) {
                            try {
                                if (wptInput.props && wptInput.props.selectedIcao && typeof wptInput.props.selectedIcao.set === 'function') {
                                    if (typeof wptInput.props.selectedIcao.get !== 'function' || wptInput.props.selectedIcao.get() !== icao) {
                                        wptInput.props.selectedIcao.set(icao);
                                    }
                                }
                            } catch (e) {}
                        }
                    })
                    .catch(function () {})
                    .then(function () {
                        if (wptInput._wtLoadReqId === reqId) {
                            wptInput._wtPendingLoadDone = true;
                        }
                    });
                wptInput._wtPendingLoadPromise = loadPromise;
                return loadPromise;
            }
            if (wptInput.props && wptInput.props.selectedIcao && typeof wptInput.props.selectedIcao.set === 'function') {
                wptInput.props.selectedIcao.set(icao);
            }
        } catch (e) {}
        wptInput._wtPendingLoadDone = true;
        wptInput._wtPendingLoadPromise = Promise.resolve();
        return wptInput._wtPendingLoadPromise;
    }

    function hideSubmenuInternal() {
        const prevInput = activeSubmenuState.inputComp;
        activeSubmenuState.isOpen = false;
        activeSubmenuState.inputComp = null;
        activeSubmenuState.wptInput = null;
        activeSubmenuState.items = [];
        activeSubmenuState.selectedIndex = -1;
        activeSubmenuState.scrollTop = 0;
        activeSubmenuState.ownerViewKey = '';
        if (prevInput) {
            prevInput._wtSubmenuOpen = false;
        }
        renderActiveSubmenuDom();
        publishSubmenuDiagnostics();
    }

    function openSubmenuForInput(inputComp, mod) {
        const wptInput = inputComp && (inputComp._wtParentWaypointInput || (inputComp.props && inputComp.props._wtParentWaypointInput));
        if (!inputComp || !wptInput) {
            return false;
        }
        if (activeSubmenuState.isOpen && activeSubmenuState.inputComp && activeSubmenuState.inputComp !== inputComp) {
            cancelSubmenuForInput(activeSubmenuState.inputComp);
        }

        const savedIcao = (wptInput.props && wptInput.props.selectedIcao && typeof wptInput.props.selectedIcao.get === 'function')
            ? (wptInput.props.selectedIcao.get() || '')
            : '';
        const savedRawText = typeof inputComp.getRawText === 'function' ? (inputComp.getRawText() || '') : '';
        const ownerViewKey = (submenuViewService && submenuViewService.activeViewKey && typeof submenuViewService.activeViewKey.get === 'function')
            ? String(submenuViewService.activeViewKey.get() || '')
            : '';

        inputComp._wtParentWaypointInput = wptInput;
        inputComp._wtSubmenuOpen = true;
        if (!inputComp.getIsActivated()) {
            inputComp.activate();
        }

        activeSubmenuState.isOpen = true;
        activeSubmenuState.inputComp = inputComp;
        activeSubmenuState.wptInput = wptInput;
        activeSubmenuState.mod = mod;
        activeSubmenuState.savedIcao = savedIcao;
        activeSubmenuState.savedRawText = savedRawText;
        activeSubmenuState.ownerViewKey = ownerViewKey;
        activeSubmenuState.tabIndex = 0;

        // Pre-warm Nearest in background right as submenu opens so switching to Tab 1 is instant
        const filter = wptInput.props ? wptInput.props.filter : undefined;
        refreshNearestForType(getNearestSearchTypeForFilter(filter), wptInput, false, null);

        const initialItems = getTabItems(0, wptInput);
        activeSubmenuState.items = initialItems;
        activeSubmenuState.scrollTop = 0;
        if (initialItems.length > 0) {
            activeSubmenuState.selectedIndex = 0;
            previewIcaoInWaypointInput(wptInput, initialItems[0].icao, false);
        } else {
            activeSubmenuState.selectedIndex = -1;
        }

        positionSubmenuDom(inputComp);
        renderActiveSubmenuDom();
        publishSubmenuDiagnostics();
        return true;
    }

    function moveSubmenuTab(delta) {
        if (!activeSubmenuState.isOpen || !activeSubmenuState.wptInput) {
            return false;
        }
        const nextTab = activeSubmenuState.tabIndex + delta;
        if (nextTab < 0 || nextTab >= SUBMENU_TABS.length) {
            return true;
        }
        activeSubmenuState.tabIndex = nextTab;
        const items = getTabItems(nextTab, activeSubmenuState.wptInput);
        activeSubmenuState.items = items;
        activeSubmenuState.scrollTop = 0;
        if (items.length > 0) {
            activeSubmenuState.selectedIndex = 0;
            previewIcaoInWaypointInput(activeSubmenuState.wptInput, items[0].icao, false);
        } else {
            activeSubmenuState.selectedIndex = -1;
            restoreSubmenuSavedPreview(activeSubmenuState.wptInput, activeSubmenuState.inputComp, activeSubmenuState.savedIcao, activeSubmenuState.savedRawText);
        }
        renderActiveSubmenuDom();
        publishSubmenuDiagnostics();
        return true;
    }

    function moveSubmenuSelection(delta) {
        if (!activeSubmenuState.isOpen || !activeSubmenuState.wptInput) {
            return false;
        }
        const items = activeSubmenuState.items;
        if (!items || items.length === 0) {
            return true;
        }
        let nextIdx = activeSubmenuState.selectedIndex + delta;
        if (nextIdx < 0) {
            nextIdx = 0;
        } else if (nextIdx >= items.length) {
            nextIdx = items.length - 1;
        }
        if (nextIdx === activeSubmenuState.selectedIndex) {
            return true;
        }
        activeSubmenuState.selectedIndex = nextIdx;
        if (nextIdx < activeSubmenuState.scrollTop) {
            activeSubmenuState.scrollTop = nextIdx;
        } else if (nextIdx >= activeSubmenuState.scrollTop + SUBMENU_VISIBLE_ROWS) {
            activeSubmenuState.scrollTop = nextIdx - SUBMENU_VISIBLE_ROWS + 1;
        }
        previewIcaoInWaypointInput(activeSubmenuState.wptInput, items[nextIdx].icao, false);
        renderActiveSubmenuDom();
        publishSubmenuDiagnostics();
        return true;
    }

    function cancelSubmenuForInput(inputComp, skipDeactivate) {
        if (!activeSubmenuState.isOpen) {
            if (inputComp) {
                inputComp._wtSubmenuOpen = false;
            }
            return true;
        }
        const targetInput = inputComp || activeSubmenuState.inputComp;
        const wptInput = activeSubmenuState.wptInput;
        const savedIcao = activeSubmenuState.savedIcao;
        const savedRawText = activeSubmenuState.savedRawText;

        hideSubmenuInternal();

        if (wptInput) {
            restoreSubmenuSavedPreview(wptInput, targetInput, savedIcao, savedRawText);
        }
        if (!skipDeactivate && targetInput && typeof targetInput.getIsActivated === 'function' && targetInput.getIsActivated()) {
            targetInput.deactivate();
        }
        return true;
    }

    function acceptSubmenuSelection(inputComp) {
        if (!activeSubmenuState.isOpen) {
            return false;
        }
        const targetInput = inputComp || activeSubmenuState.inputComp;
        const wptInput = activeSubmenuState.wptInput;
        const chosen = (activeSubmenuState.selectedIndex >= 0 && activeSubmenuState.selectedIndex < activeSubmenuState.items.length)
            ? activeSubmenuState.items[activeSubmenuState.selectedIndex]
            : null;

        if (!chosen || !wptInput) {
            return cancelSubmenuForInput(targetInput);
        }

        recordRecentIcao(chosen.icao);
        const loadPromise = previewIcaoInWaypointInput(wptInput, chosen.icao, true);
        const expectedReqId = wptInput._wtLoadReqId;
        const acceptViewKey = (submenuViewService && submenuViewService.activeViewKey && typeof submenuViewService.activeViewKey.get === 'function')
            ? String(submenuViewService.activeViewKey.get() || '')
            : '';

        hideSubmenuInternal();
        if (targetInput && typeof targetInput.getIsActivated === 'function' && targetInput.getIsActivated()) {
            targetInput.deactivate();
        }

        // In Waypoint Information Window (FPL), 1st ENT accepts identifier from submenu
        // into WptInfo ("Press ENT to accept"), and 2nd ENT accepts WptInfo into FPL.
        // In SelectApproach / SelectDepArr / DirectTo / WPT pages, ENT accepts and advances immediately.
        if (!wptInput._wtIsInsideWptInfo && typeof wptInput.onInputEnterPressed === 'function') {
            const curWpt = wptInput.store && wptInput.store.selectedWaypoint && wptInput.store.selectedWaypoint.get();
            const curFac = curWpt && curWpt.facility && curWpt.facility.get();
            if (curFac && curFac.icao === chosen.icao) {
                wptInput.onInputEnterPressed();
            } else {
                loadPromise.then(function () {
                    try {
                        if (wptInput._wtLoadReqId !== expectedReqId) {
                            return;
                        }
                        if (acceptViewKey && submenuViewService && submenuViewService.activeViewKey && typeof submenuViewService.activeViewKey.get === 'function') {
                            if (String(submenuViewService.activeViewKey.get() || '') !== acceptViewKey) {
                                return;
                            }
                        }
                        if (targetInput && typeof targetInput.getIsFocused === 'function' && !targetInput.getIsFocused()) {
                            return;
                        }
                        const loadedWpt = wptInput.store && wptInput.store.selectedWaypoint && wptInput.store.selectedWaypoint.get();
                        const loadedFac = loadedWpt && loadedWpt.facility && loadedWpt.facility.get();
                        if (!loadedFac || loadedFac.icao !== chosen.icao) {
                            return;
                        }
                        wptInput.onInputEnterPressed();
                    } catch (e) {}
                });
            }
        }
        return true;
    }

    function registerSubmenuFms(fms) {
        if (!fms || submenuFms === fms) {
            return;
        }
        submenuFms = fms;
        if (fms.facLoader && !sharedFacLoader) {
            sharedFacLoader = fms.facLoader;
        }
        seedRecentFromFlightPlan(fms);
        publishFlightPlanDiagnostics();
        try {
            if (fms.flightPlanner && typeof fms.flightPlanner.onEvent === 'function') {
                fms.flightPlanner.onEvent('fplOriginDestChanged').handle(function (evt) {
                    const ODCT = sdk.OriginDestChangeType || {};
                    const originAdded = ODCT.OriginAdded !== undefined ? ODCT.OriginAdded : 0;
                    const destAdded = ODCT.DestinationAdded !== undefined ? ODCT.DestinationAdded : 2;
                    if (evt && evt.airport && (evt.type === originAdded || evt.type === destAdded)) {
                        recordRecentFromFplEvent(evt.airport);
                    }
                    publishFlightPlanDiagnostics();
                });
                fms.flightPlanner.onEvent('fplLegChange').handle(function (evt) {
                    const LET = sdk.LegEventType || {};
                    const FPST = sdk.FlightPlanSegmentType || {};
                    if (evt && (LET.Added === undefined || evt.type === LET.Added) && evt.leg && evt.leg.leg && evt.leg.leg.fixIcao) {
                        let isProcedureSeg = false;
                        if (typeof evt.segmentIndex === 'number') {
                            const fp = (typeof evt.planIndex === 'number' && typeof fms.hasFlightPlan === 'function' && fms.hasFlightPlan(evt.planIndex))
                                ? fms.getFlightPlan(evt.planIndex)
                                : ((typeof fms.hasPrimaryFlightPlan === 'function' && fms.hasPrimaryFlightPlan()) ? fms.getPrimaryFlightPlan() : null);
                            const seg = (fp && typeof fp.tryGetSegment === 'function') ? fp.tryGetSegment(evt.segmentIndex) : null;
                            if (seg && (seg.segmentType === FPST.Departure || seg.segmentType === FPST.Arrival || seg.segmentType === FPST.Approach)) {
                                isProcedureSeg = true;
                            }
                        }
                        if (!isProcedureSeg) {
                            recordRecentFromFplEvent(evt.leg.leg.fixIcao);
                        }
                    }
                    publishFlightPlanDiagnostics();
                });
                fms.flightPlanner.onEvent('fplUserDataSet').handle(publishFlightPlanDiagnostics);
                fms.flightPlanner.onEvent('fplSegmentChange').handle(publishFlightPlanDiagnostics);
            }
        } catch (e) {}
    }

    function patchWaypointSubmenuUi() {
        try {
            const mods = [window.g1000nxipfd, window.g1000nximfd];
            for (let m = 0; m < mods.length; m++) {
                const mod = mods[m];
                if (!mod) {
                    continue;
                }

                // 1. Tag WptInfo's WaypointInput & auto-open submenu when opened via FPL UPPER_DEC
                const WptInfoCls = mod.WptInfo;
                if (WptInfoCls && WptInfoCls.prototype && !WptInfoCls.prototype._wtWptSubmenuPatched) {
                    WptInfoCls.prototype._wtWptSubmenuPatched = true;

                    if (typeof WptInfoCls.prototype.renderWaypointInput === 'function') {
                        const origRenderWptInput = WptInfoCls.prototype.renderWaypointInput;
                        WptInfoCls.prototype.renderWaypointInput = function () {
                            const vnode = origRenderWptInput.apply(this, arguments);
                            if (vnode && vnode.props) {
                                vnode.props._wtOwnerWptInfo = this;
                            }
                            return vnode;
                        };
                    }

                    if (typeof WptInfoCls.prototype.onViewOpened === 'function') {
                        const origOnViewOpened = WptInfoCls.prototype.onViewOpened;
                        WptInfoCls.prototype.onViewOpened = function () {
                            this._wtViewClosed = false;
                            this._wtDeferredEnterInFlight = false;
                            const res = origOnViewOpened.apply(this, arguments);
                            if (Date.now() < autoOpenSubmenuUntil) {
                                autoOpenSubmenuUntil = 0;
                                const self = this;
                                setTimeout(function () {
                                    try {
                                        const wptInput = self._wtWaypointInputInstance;
                                        const inputComp = wptInput && wptInput.inputComponentRef && wptInput.inputComponentRef.instance;
                                        if (inputComp && inputComp.getIsFocused() && !inputComp._wtSubmenuOpen) {
                                            openSubmenuForInput(inputComp, mod);
                                        }
                                    } catch (e) {}
                                }, 0);
                            }
                            return res;
                        };
                    }

                    if (typeof WptInfoCls.prototype.onViewClosed === 'function') {
                        const origOnViewClosed = WptInfoCls.prototype.onViewClosed;
                        WptInfoCls.prototype.onViewClosed = function () {
                            this._wtViewClosed = true;
                            this._wtDeferredEnterInFlight = false;
                            if (activeSubmenuState.isOpen && activeSubmenuState.wptInput === this._wtWaypointInputInstance) {
                                cancelSubmenuForInput(activeSubmenuState.inputComp, true);
                            }
                            return origOnViewClosed.apply(this, arguments);
                        };
                    }

                    const enterMethodName = typeof WptInfoCls.prototype.onEnterPressed === 'function'
                        ? 'onEnterPressed'
                        : (typeof WptInfoCls.prototype.onEnter === 'function' ? 'onEnter' : null);
                    if (enterMethodName) {
                        const origWptInfoEnter = WptInfoCls.prototype[enterMethodName];
                        WptInfoCls.prototype[enterMethodName] = function () {
                            const wptInput = this._wtWaypointInputInstance;
                            if (wptInput && wptInput._wtPendingLoadPromise && !wptInput._wtPendingLoadDone) {
                                if (this._wtDeferredEnterInFlight) {
                                    return true;
                                }
                                this._wtDeferredEnterInFlight = true;
                                const self = this;
                                const args = arguments;
                                const expectedIcao = wptInput._wtPendingLoadIcao;
                                const expectedReqId = wptInput._wtLoadReqId;
                                wptInput._wtPendingLoadPromise.then(function () {
                                    self._wtDeferredEnterInFlight = false;
                                    try {
                                        if (self._wtViewClosed || wptInput._wtLoadReqId !== expectedReqId) {
                                            return;
                                        }
                                        const curWpt = wptInput.store && wptInput.store.selectedWaypoint && wptInput.store.selectedWaypoint.get();
                                        const curFac = curWpt && curWpt.facility && curWpt.facility.get();
                                        if (expectedIcao && (!curFac || curFac.icao !== expectedIcao)) {
                                            return;
                                        }
                                        origWptInfoEnter.apply(self, args);
                                    } catch (e) {}
                                });
                                return true;
                            }
                            return origWptInfoEnter.apply(this, arguments);
                        };
                    }
                }

                // 2. Link WaypointInput -> child InputComponent & record manual Recent entries
                const WptInputCls = mod.WaypointInput;
                if (WptInputCls && WptInputCls.prototype && !WptInputCls.prototype._wtWptSubmenuPatched) {
                    WptInputCls.prototype._wtWptSubmenuPatched = true;

                    if (typeof WptInputCls.prototype.render === 'function') {
                        const origRender = WptInputCls.prototype.render;
                        WptInputCls.prototype.render = function () {
                            const vnode = origRender.apply(this, arguments);
                            try {
                                if (this.props && this.props._wtOwnerWptInfo) {
                                    this._wtIsInsideWptInfo = true;
                                    this.props._wtOwnerWptInfo._wtWaypointInputInstance = this;
                                }
                                if (vnode && Array.isArray(vnode.children) && vnode.children[0] && vnode.children[0].props) {
                                    vnode.children[0].props._wtParentWaypointInput = this;
                                }
                            } catch (e) {}
                            return vnode;
                        };
                    }

                    const origOnAfterRender = WptInputCls.prototype.onAfterRender;
                    WptInputCls.prototype.onAfterRender = function () {
                        if (typeof origOnAfterRender === 'function') {
                            origOnAfterRender.apply(this, arguments);
                        }
                        try {
                            if (this.props && this.props._wtOwnerWptInfo) {
                                this._wtIsInsideWptInfo = true;
                                this.props._wtOwnerWptInfo._wtWaypointInputInstance = this;
                            }
                            if (this.inputComponentRef && this.inputComponentRef.instance) {
                                this.inputComponentRef.instance._wtParentWaypointInput = this;
                            }
                        } catch (e) {}
                    };

                    if (typeof WptInputCls.prototype.onInputEnterPressed === 'function') {
                        const origEnterPressed = WptInputCls.prototype.onInputEnterPressed;
                        WptInputCls.prototype.onInputEnterPressed = function () {
                            try {
                                const fw = this.store && this.store.selectedWaypoint && this.store.selectedWaypoint.get();
                                const fac = fw && fw.facility && fw.facility.get();
                                if (fac && fac.icao) {
                                    recordRecentIcao(fac.icao);
                                }
                            } catch (e) {}
                            return origEnterPressed.apply(this, arguments);
                        };
                    }

                    const wptKbMethods = ['handleKeyboardClicked', 'activateKeyboardInput'];
                    for (let k = 0; k < wptKbMethods.length; k++) {
                        const mName = wptKbMethods[k];
                        if (typeof WptInputCls.prototype[mName] === 'function') {
                            const origKbFn = WptInputCls.prototype[mName];
                            WptInputCls.prototype[mName] = function () {
                                if (activeSubmenuState.isOpen && activeSubmenuState.wptInput === this) {
                                    cancelSubmenuForInput(activeSubmenuState.inputComp);
                                }
                                return origKbFn.apply(this, arguments);
                            };
                        }
                    }
                }

                // 3. Patch InputComponent for counter-clockwise submenu activation & controls
                const InputCls = mod.InputComponent;
                if (InputCls && InputCls.prototype && !InputCls.prototype._wtWptSubmenuPatched) {
                    InputCls.prototype._wtWptSubmenuPatched = true;

                    const origOnAfterRender = InputCls.prototype.onAfterRender;
                    InputCls.prototype.onAfterRender = function () {
                        const res = origOnAfterRender.apply(this, arguments);
                        if (this.props && this.props._wtParentWaypointInput) {
                            this._wtParentWaypointInput = this.props._wtParentWaypointInput;
                        }
                        return res;
                    };

                    const origOnActivated = InputCls.prototype.onActivated;
                    InputCls.prototype.onActivated = function () {
                        if (this._wtSubmenuOpen) {
                            this.previousValue = typeof this.getText === 'function' ? this.getText() : '';
                            const focusClass = (mod.UiControl && mod.UiControl.FOCUS_CLASS) ? mod.UiControl.FOCUS_CLASS : 'highlight-select';
                            if (this.selectedSpanRef && this.selectedSpanRef.instance && this.selectedSpanRef.instance.classList) {
                                this.selectedSpanRef.instance.classList.remove(focusClass);
                            }
                            const hl = typeof this.getHighlightElement === 'function' ? this.getHighlightElement() : null;
                            if (hl && hl.classList) {
                                hl.classList.add(focusClass);
                            }
                            return;
                        }
                        return origOnActivated.apply(this, arguments);
                    };

                    const origOnDeactivated = InputCls.prototype.onDeactivated;
                    InputCls.prototype.onDeactivated = function () {
                        if (this._wtSubmenuOpen || (activeSubmenuState.isOpen && activeSubmenuState.inputComp === this)) {
                            cancelSubmenuForInput(this, true);
                        }
                        return origOnDeactivated.apply(this, arguments);
                    };

                    const origUpperDec = InputCls.prototype.onUpperKnobDec;
                    InputCls.prototype.onUpperKnobDec = function () {
                        const wptParent = this._wtParentWaypointInput || (this.props && this.props._wtParentWaypointInput);
                        if (this._wtSubmenuOpen) {
                            return moveSubmenuTab(-1);
                        }
                        if (wptParent && !this.getIsActivated()) {
                            this._wtParentWaypointInput = wptParent;
                            return openSubmenuForInput(this, mod);
                        }
                        return origUpperDec.apply(this, arguments);
                    };

                    const origUpperInc = InputCls.prototype.onUpperKnobInc;
                    InputCls.prototype.onUpperKnobInc = function () {
                        if (this._wtSubmenuOpen) {
                            return moveSubmenuTab(1);
                        }
                        return origUpperInc.apply(this, arguments);
                    };

                    const origLowerInc = InputCls.prototype.onLowerKnobInc;
                    InputCls.prototype.onLowerKnobInc = function () {
                        if (this._wtSubmenuOpen) {
                            return moveSubmenuSelection(1);
                        }
                        return origLowerInc.apply(this, arguments);
                    };

                    const origLowerDec = InputCls.prototype.onLowerKnobDec;
                    InputCls.prototype.onLowerKnobDec = function () {
                        if (this._wtSubmenuOpen) {
                            return moveSubmenuSelection(-1);
                        }
                        return origLowerDec.apply(this, arguments);
                    };

                    const origEnter = InputCls.prototype.onEnter;
                    InputCls.prototype.onEnter = function () {
                        if (this._wtSubmenuOpen) {
                            return acceptSubmenuSelection(this);
                        }
                        return origEnter.apply(this, arguments);
                    };

                    const origClr = InputCls.prototype.onClr;
                    InputCls.prototype.onClr = function () {
                        if (this._wtSubmenuOpen) {
                            return cancelSubmenuForInput(this);
                        }
                        return origClr.apply(this, arguments);
                    };

                    const origInteraction = InputCls.prototype.onInteractionEvent;
                    InputCls.prototype.onInteractionEvent = function (evt) {
                        if (this._wtSubmenuOpen) {
                            if (mod.FmsHEvent && evt === mod.FmsHEvent.UPPER_PUSH) {
                                return cancelSubmenuForInput(this);
                            }
                            if (typeof evt === 'string' && (evt.indexOf('InsertCharacter') >= 0 || evt.indexOf('ApplyBackSpace') >= 0)) {
                                cancelSubmenuForInput(this);
                            }
                        }
                        return origInteraction.apply(this, arguments);
                    };

                    const inputKbMethods = [
                        'handleKeyboardClicked', 'activateKeyboardInput',
                        'InsertCharacter', 'insertCharacter', 'onInsertCharacter',
                        'ApplyBackSpace', 'applyBackSpace', 'onApplyBackSpace'
                    ];
                    for (let k = 0; k < inputKbMethods.length; k++) {
                        const mName = inputKbMethods[k];
                        if (typeof InputCls.prototype[mName] === 'function') {
                            const origKbFn = InputCls.prototype[mName];
                            const keepActivated = (mName === 'activateKeyboardInput');
                            InputCls.prototype[mName] = function () {
                                if (this._wtSubmenuOpen || (activeSubmenuState.isOpen && activeSubmenuState.inputComp === this)) {
                                    cancelSubmenuForInput(this, keepActivated);
                                    if (keepActivated && typeof origOnActivated === 'function') {
                                        origOnActivated.call(this);
                                    }
                                }
                                return origKbFn.apply(this, arguments);
                            };
                        }
                    }
                }

                // 3B. Close submenu cleanly on procedure sub-view switches & MFDInformationPage UPPER_PUSH
                const MfdSelAppr = mod.MFDSelectApproach;
                if (MfdSelAppr && MfdSelAppr.prototype && !MfdSelAppr.prototype._wtWptSubmenuClosePatched && typeof MfdSelAppr.prototype.deactivate === 'function') {
                    MfdSelAppr.prototype._wtWptSubmenuClosePatched = true;
                    const origMfdSelApprDeact = MfdSelAppr.prototype.deactivate;
                    MfdSelAppr.prototype.deactivate = function () {
                        if (activeSubmenuState.isOpen) {
                            cancelSubmenuForInput(activeSubmenuState.inputComp);
                        }
                        return origMfdSelApprDeact.apply(this, arguments);
                    };
                }

                const MfdSelProcPage = mod.MFDSelectProcedurePage;
                if (MfdSelProcPage && MfdSelProcPage.prototype && !MfdSelProcPage.prototype._wtWptSubmenuClosePatched && typeof MfdSelProcPage.prototype._setActiveProcedureType === 'function') {
                    MfdSelProcPage.prototype._wtWptSubmenuClosePatched = true;
                    const origSetProcType = MfdSelProcPage.prototype._setActiveProcedureType;
                    MfdSelProcPage.prototype._setActiveProcedureType = function () {
                        if (activeSubmenuState.isOpen) {
                            cancelSubmenuForInput(activeSubmenuState.inputComp);
                        }
                        return origSetProcType.apply(this, arguments);
                    };
                }

                const MfdInfoPage = mod.MFDInformationPage;
                if (MfdInfoPage && MfdInfoPage.prototype && !MfdInfoPage.prototype._wtWptSubmenuClosePatched && typeof MfdInfoPage.prototype.processHEvent === 'function') {
                    MfdInfoPage.prototype._wtWptSubmenuClosePatched = true;
                    const origInfoHEvt = MfdInfoPage.prototype.processHEvent;
                    MfdInfoPage.prototype.processHEvent = function (evt) {
                        if (activeSubmenuState.isOpen && mod.FmsHEvent && evt === mod.FmsHEvent.UPPER_PUSH) {
                            cancelSubmenuForInput(activeSubmenuState.inputComp);
                        }
                        return origInfoHEvt.apply(this, arguments);
                    };
                }

                // 4. Patch G1000UiControl so counter-clockwise small knob on FPL rows opens WptInfo + Submenu
                const G1000Ctrl = mod.G1000UiControl;
                if (G1000Ctrl && G1000Ctrl.prototype && !G1000Ctrl.prototype._wtWptSubmenuPatched) {
                    G1000Ctrl.prototype._wtWptSubmenuPatched = true;

                    const origCtrlUpperDec = G1000Ctrl.prototype.onUpperKnobDec;
                    G1000Ctrl.prototype.onUpperKnobDec = function (source) {
                        if (this.props && this.props.fms) {
                            registerSubmenuFms(this.props.fms);
                        }
                        if (this.props && this.props.onUpperKnobDec) {
                            return origCtrlUpperDec.call(this, source);
                        }
                        // Populated Origin/Destination airport rows open SetRunway, not WptInfo
                        const isDepRow = !!(mod.FPLDeparture && (this instanceof mod.FPLDeparture))
                            || !!(this.constructor && this.constructor.name === 'FPLDeparture');
                        const isDestRow = !!(mod.FPLDestination && (this instanceof mod.FPLDestination))
                            || !!(this.constructor && this.constructor.name === 'FPLDestination');
                        if (isDepRow || isDestRow) {
                            let isPopulatedOrigDest = false;
                            try {
                                const fmsRef = (this.props && this.props.fms) || submenuFms;
                                if (fmsRef && typeof fmsRef.hasPrimaryFlightPlan === 'function' && fmsRef.hasPrimaryFlightPlan()) {
                                    const fp = fmsRef.getPrimaryFlightPlan();
                                    if ((isDepRow && fp && fp.originAirport) || (isDestRow && fp && fp.destinationAirport)) {
                                        isPopulatedOrigDest = true;
                                    }
                                }
                                if (!isPopulatedOrigDest && this.fixEl && this.fixEl.instance && typeof this.fixEl.instance.textContent === 'string') {
                                    const txt = this.fixEl.instance.textContent.replace(/[_\s-]/g, '');
                                    if (txt.length > 0) {
                                        isPopulatedOrigDest = true;
                                    }
                                }
                            } catch (e) {}
                            if (isPopulatedOrigDest) {
                                return origCtrlUpperDec.call(this, source);
                            }
                        }
                        const isFplRow = !!(mod.FPLEmptyRow && (this instanceof mod.FPLEmptyRow))
                            || !!(this.fixEl && this.highlightElementRef && this.props && typeof this.props.onUpperKnobInc === 'function');
                        if (isFplRow && this.props && typeof this.props.onUpperKnobInc === 'function') {
                            autoOpenSubmenuUntil = Date.now() + 800;
                            const handled = this.props.onUpperKnobInc(source);
                            if (!handled) {
                                autoOpenSubmenuUntil = 0;
                            }
                            return handled;
                        }
                        return origCtrlUpperDec.call(this, source);
                    };
                }

                // 5. Fallback capture of FMS from SelectApproachController / SelectDepArrController
                const depArrCtrls = [mod.SelectApproachController, mod.SelectDepArrController];
                for (let c = 0; c < depArrCtrls.length; c++) {
                    const C = depArrCtrls[c];
                    if (C && C.prototype && !C.prototype._wtFmsCapturePatched && typeof C.prototype.initialize === 'function') {
                        C.prototype._wtFmsCapturePatched = true;
                        const origInit = C.prototype.initialize;
                        C.prototype.initialize = function () {
                            if (this.fms) {
                                registerSubmenuFms(this.fms);
                            }
                            return origInit.apply(this, arguments);
                        };
                    }
                }
            }
        } catch (e) {
            console.error('CT182TGfc700Plugin: patchWaypointSubmenuUi error', e);
        }
    }

    function wireSubmenuViewService(vs) {
        if (!vs || submenuViewService === vs) {
            return;
        }
        submenuViewService = vs;
        try {
            if (vs.activeViewKey && typeof vs.activeViewKey.sub === 'function') {
                const viewVar = isMfdContext ? 'L:CT182T_MFD_VIEW_CODE' : 'L:CT182T_PFD_VIEW_CODE';
                vs.activeViewKey.sub(function (key) {
                    const k = String(key || '');
                    if (activeSubmenuState.isOpen) {
                        const viewChanged = k !== activeSubmenuState.ownerViewKey;
                        const lostFocus = activeSubmenuState.inputComp
                            && typeof activeSubmenuState.inputComp.getIsFocused === 'function'
                            && !activeSubmenuState.inputComp.getIsFocused();
                        if (viewChanged || lostFocus) {
                            cancelSubmenuForInput(activeSubmenuState.inputComp);
                        }
                    }
                    let code = 0;
                    if (k === '' || k === 'NavMapPage') code = 0;
                    else if (k === 'FPLCatalogPage') code = 10;
                    else if (k === 'UserWptInfoPage') code = 11;
                    else if (k === 'NearestUserWptsPage') code = 12;
                    else if (k === 'NearestFreqsPage') code = 13;
                    else if (k === 'GPSStatusPage') code = 16;
                    else if (k === 'SystemStatusPage') code = 17;
                    else if (k.indexOf('HoldAt') >= 0) code = 8;
                    else if (k.indexOf('AirportInformation') >= 0) code = 9;
                    else if (k.indexOf('PageMenuDialog') >= 0) code = 14;
                    else if (k.indexOf('MessageDialog') >= 0) code = 15;
                    else if (k.indexOf('FPL') >= 0) code = 1;
                    else if (k === 'PROC') code = 2;
                    else if (k.indexOf('SelectApproach') >= 0 || k === 'SelectProcedurePage') code = 3;
                    else if (k.indexOf('WptInfo') >= 0) code = 4;
                    else if (k.indexOf('DirectTo') >= 0) code = 5;
                    else if (k.indexOf('SetRunway') >= 0) code = 6;
                    else code = 7;
                    safeSetSimVar(viewVar, 'Number', code);
                }, true);
            }
        } catch (e) {}
    }

    let dbgBridgeStarted = false;
    function installWaypointSubmenuSupport(binder) {
        if (shouldInstallG1000Enhancements) {
        patchWaypointSubmenuUi();
    }
        loadRecentFromStorage();
        publishSubmenuDiagnostics();
        safeSetSimVar('L:CT182T_WPT_SUB_READY', 'Number', 1);
        try {
            window.__WTG1000_SUBMENU_HELPER__ = {
                getNearestAirportCriteria: getNearestAirportCriteria,
                matchesNearestAirportCriteria: matchesNearestAirportCriteria,
                applyAirportSessionFilters: applyAirportSessionFilters
            };
        } catch (e) {}

        if (!binder) {
            return;
        }
        if (binder.fms) {
            registerSubmenuFms(binder.fms);
        }
        if (binder.viewService) {
            wireSubmenuViewService(binder.viewService);
        }
        if (binder.bus && !submenuBus) {
            submenuBus = binder.bus;
            initNearestAirportCriteriaWatcher();
            try {
                const sub = submenuBus.getSubscriber();
                sub.on('gps-position').atFrequency(0.2).handle(function (pos) {
                    if (pos && typeof pos.lat === 'number' && typeof pos.long === 'number' && !(pos.lat === 0 && pos.long === 0)) {
                        planeLat = pos.lat;
                        planeLon = pos.long;
                    }
                });
                const dismissForControlPad = function () {
                    if (activeSubmenuState.isOpen) {
                        cancelSubmenuForInput(activeSubmenuState.inputComp);
                    }
                };
                sub.on('InsertCharacter').handle(dismissForControlPad);
                sub.on('ApplyBackSpace').handle(dismissForControlPad);
                sub.on('hEvent').handle(function (evt) {
                    if (activeSubmenuState.isOpen && typeof evt === 'string'
                        && (evt.indexOf('InsertCharacter') >= 0 || evt.indexOf('ApplyBackSpace') >= 0)) {
                        cancelSubmenuForInput(activeSubmenuState.inputComp);
                    }
                });
            } catch (e) {}

            // Pre-warm Nearest Airports session shortly after boot so Nearest tab is populated immediately
            if (typeof setTimeout === 'function') {
                setTimeout(function () {
                    const FST = sdk.FacilitySearchType || {};
                    refreshNearestForType(FST.Airport !== undefined ? FST.Airport : 1, null, true, null);
                }, 1500);
            }
        }

        // Lightweight SimConnect H-Event bridge for automated PFD/MFD verification (gated in normal flight)
        if (binder.bus && !dbgBridgeStarted && typeof setTimeout === 'function' && typeof SimVar !== 'undefined') {
            dbgBridgeStarted = true;
            const cmdVar = isMfdContext ? 'L:CT182T_DBG_MFD_HEVT' : 'L:CT182T_DBG_PFD_HEVT';
            const pfx = isMfdContext ? 'AS1000_MFD_' : 'AS1000_PFD_';
            const evtSuffixes = {
                1: 'FPL_Push',
                2: 'PROC_Push',
                3: 'DIRECTTO',
                4: 'MENU_Push',
                5: 'FMS_Upper_PUSH',
                6: 'FMS_Upper_INC',
                7: 'FMS_Upper_DEC',
                8: 'FMS_Lower_INC',
                9: 'FMS_Lower_DEC',
                10: 'ENT_Push',
                11: 'CLR',
                12: 'SOFTKEYS_10', // ACT Leg (index 9)
                13: 'SOFTKEYS_9',  // ATK OFS / STAR (index 8)
                14: 'SOFTKEYS_8',  // APR / VNV D-> (index 7)
                15: 'SOFTKEYS_5',  // APT / View (index 4)
                16: 'COM_Switch_Long', // 121.500 MHz emergency COM hold
                17: 'JOYSTICK_PUSH',
                18: 'JOYSTICK_UP',
                19: 'JOYSTICK_RIGHT',
                20: 'SOFTKEYS_4',  // New WPT / GPS2 / ARFRM (index 3)
                21: 'SOFTKEYS_6',  // Narrow / RAIM (index 5)
                22: 'SOFTKEYS_11', // Back (index 10)
                23: 'SOFTKEYS_3',  // GPS1 / LRU (index 2)
                24: 'SOFTKEYS_7'   // SBAS (index 6)
            };
            if (isMfdContext) {
                const rstVars = [
                    'L:CT182T_DBG_ACT_LEG_EN', 'L:CT182T_DBG_WIDE_FPL', 'L:CT182T_DBG_CUM_FPL',
                    'L:CT182T_DBG_WIDE_PLAN_TOP', 'L:CT182T_DBG_WIDE_PLAN_W', 'L:CT182T_DBG_WIDE_MAP_TOP',
                    'L:CT182T_DBG_WIDE_MAP_H', 'L:CT182T_DBG_WIDE_VNV_LEFT', 'L:CT182T_DBG_WIDE_COLS_OK',
                    'L:CT182T_DBG_MODAL_OPEN', 'L:CT182T_DBG_MODAL_RECT_OK', 'L:CT182T_DBG_CITY_MATCHES',
                    'L:CT182T_DBG_CUSTPAGE_OK', 'L:CT182T_DBG_NRST_FREQ_CNT', 'L:CT182T_DBG_TUNED_HZ',
                    'L:CT182T_DBG_MAP_PTR_ACTIVE', 'L:CT182T_DBG_AUXPAGE_OK', 'L:CT182T_GPS_SELECTED_RX',
                    'L:CT182T_GPS_SAT_COUNT', 'L:CT182T_GPS_WAAS_ACTIVE', 'L:CT182T_GPS_RAIM_STATE',
                    'L:CT182T_SYS_LRU_OK_COUNT', 'L:CT182T_SYS_LRU_TOTAL'
                ];
                for (let r = 0; r < rstVars.length; r++) {
                    safeSetSimVar(rstVars[r], 'Number', 0);
                }
                safeSetSimVar('L:CT182T_DBG_MFD_SPLASH', 'Number', 2);
            }
            let lastHevtSeq = 0;
            let dbgFastUntil = 0;
            let splashDismissed = !isMfdContext;
            let lastSplashVal = isMfdContext ? 2 : -1;
            const dbgStartMs = Date.now();
            const pollDbgBridge = function () {
                const now = Date.now();
                try {
                    if (isMfdContext && !splashDismissed && typeof document !== 'undefined') {
                        const cfm = document.querySelector('.startup-confirm-screen');
                        const wrap = cfm && cfm.parentElement;
                        let splash = 0;
                        if (wrap && wrap.classList && !wrap.classList.contains('hidden')) {
                            splash = (cfm.classList && cfm.classList.contains('hidden')) ? 2 : 1;
                        }
                        if (splash !== lastSplashVal) {
                            lastSplashVal = splash;
                            SimVar.SetSimVarValue('L:CT182T_DBG_MFD_SPLASH', 'Number', splash);
                        }
                        if (splash === 0 && (cfm || (now - dbgStartMs) > 15000)) {
                            splashDismissed = true;
                        }
                    }
                    const seq = Math.round(Number(SimVar.GetSimVarValue('L:CT182T_DBG_HEVT_SEQ', 'Number') || 0));
                    const seqChanged = (seq !== lastHevtSeq);
                    if (seqChanged) {
                        lastHevtSeq = seq;
                        dbgFastUntil = now + 10000;
                    }
                    if (seqChanged || seq > 0 || now < dbgFastUntil) {
                        const cmd = Math.round(Number(SimVar.GetSimVarValue(cmdVar, 'Number') || 0));
                        if (cmd > 0) {
                            dbgFastUntil = now + 10000;
                            SimVar.SetSimVarValue(cmdVar, 'Number', 0);
                            const suffix = evtSuffixes[cmd];
                            if (suffix && binder.bus) {
                                binder.bus.getPublisher().pub('hEvent', pfx + suffix, false, false);
                            }
                        }
                    }
                } catch (e) {}
                setTimeout(pollDbgBridge, (now < dbgFastUntil) ? 60 : 500);
            };
            setTimeout(pollDbgBridge, 250);
        }
    }

    if (shouldInstallG1000Enhancements) {
        patchWaypointSubmenuUi();
    }
