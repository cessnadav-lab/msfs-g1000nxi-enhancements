    // =========================================================================
    // 1D. WTG1000 NXi Usability Fixes — Batch 2 (Medium Items):
    //     - Item #4: Along-Track Offsets ('ATK OFS' softkey & 'Create ATK Offset WPT')
    //     - Item #5: Direct-To interactive VNV Altitude & Offset (PFD & MFD)
    //     - Item #6: Waypoint lookup by Facility Name & City Name
    //     - Item #8: Map Pointer feature snap, ENT info, D->, Load WPT & Measure BRG/DIS
    //     - Item #9: MFD Wide / Narrow FPL view + CUM / Leg-Leg totals
    //     - Item #10: Store Flight Plan & Flight Plan Catalog MFD page
    //     - Item #11: Create User Waypoint ('New WPT') & User WPT Information page
    //     - Item #13: Nearest Frequencies & Nearest User WPTs MFD pages
    //     - Item #15 & #16: Cold-Weather Temperature Compensation & Closest Point of FPL
    // =========================================================================

    const USER_WPTS_STORAGE_KEY = 'WTG1000_NXI_USER_WPTS_V1';
    const USER_WPTS_CHUNK_CNT_KEY = 'WTG1000_NXI_USER_WPTS_V1_CNT';
    const USER_WPTS_CHUNK_PREFIX = 'WTG1000_NXI_USER_WPTS_V1_';
    const USER_WPTS_CHUNK_MAX_CHARS = 1800;
    const TEMP_USER_WPTS_STORAGE_KEY = 'WTG1000_NXI_TEMP_USER_WPTS_V1';
    const STORED_FPLS_STORAGE_KEY = 'WTG1000_NXI_STORED_FPLS_V1';
    const STORED_FPLS_INDEX_KEY = 'WTG1000_NXI_STORED_FPLS_IDX_V1';
    const STORED_FPL_ITEM_PREFIX = 'WTG1000_NXI_STORED_FPL_';
    let storedFplIdSeq = 0;
    let activeCatalogPage = null;
    let activeUserWptPage = null;
    let activeNearestUserWptsPage = null;
    let activeComTuningIndex = 1;
    let _wtActivatingStoredFpl = false;
    const facilityDirectory = new Map(); // icao -> { icao, ident, name, nameUpper, city, cityUpper, lat, lon, facType, frequencies, runways }

    function escapeHtmlText(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function cleanTranslatedStr(raw) {
        if (!raw || typeof raw !== 'string') {
            return '';
        }
        try {
            if (typeof Utils !== 'undefined' && typeof Utils.Translate === 'function') {
                const tr = Utils.Translate(raw);
                if (tr && typeof tr === 'string') {
                    return tr.trim();
                }
            }
        } catch (e) {}
        return raw.trim();
    }

    function indexFacilityInDirectory(fac) {
        if (!fac || !fac.icao || !isSelectableWaypointIcao(fac.icao)) {
            return;
        }
        try {
            const ident = sdk.ICAO.getIdent(fac.icao).trim();
            const name = cleanTranslatedStr(fac.name || '');
            const rawCity = String(fac.city || '');
            const cityParts = rawCity.split(', ');
            const city = cityParts.length > 1
                ? (cleanTranslatedStr(cityParts[0]) + ' ' + cleanTranslatedStr(cityParts[1]).substr(0, 2).toUpperCase()).trim()
                : cleanTranslatedStr(rawCity);
            facilityDirectory.set(fac.icao, {
                icao: fac.icao,
                ident: ident,
                name: name,
                nameUpper: name.toUpperCase(),
                city: city,
                cityUpper: city.toUpperCase(),
                lat: typeof fac.lat === 'number' ? fac.lat : NaN,
                lon: typeof fac.lon === 'number' ? fac.lon : NaN,
                facType: sdk.ICAO.getFacilityType(fac.icao),
                frequencies: Array.isArray(fac.frequencies) ? fac.frequencies : [],
                runways: Array.isArray(fac.runways) ? fac.runways : [],
                rawFacility: fac
            });
        } catch (e) {}
    }

    function hydrateMissingUserFacilityFromStorage(icao) {
        if (!icao || typeof icao !== 'string' || icao.charAt(0) !== 'U' || facilityDirectory.has(icao)) {
            return;
        }
        try {
            const pools = [loadStoredUserWaypoints(), loadTempUserWaypoints()];
            for (let p = 0; p < pools.length; p++) {
                const arr = pools[p];
                for (let i = 0; i < arr.length; i++) {
                    const u = arr[i];
                    if (u && (u.icao === icao || makeUserIcao(u.ident) === icao) && typeof u.lat === 'number' && typeof u.lon === 'number') {
                        registerUserFacilityInRepo(u.ident, u.lat, u.lon, p === 1, u.name || u.ident, true);
                        return;
                    }
                }
            }
        } catch (e) {}
    }

    function patchFacilityLoaderDirectoryHook() {
        try {
            if (sdk && sdk.FacilityLoader && sdk.FacilityLoader.prototype && !sdk.FacilityLoader.prototype.getFacility._wtDirWrapped) {
                const origGetFac = sdk.FacilityLoader.prototype.getFacility;
                const wrappedGetFac = function (type, icao) {
                    if (typeof icao === 'string' && icao.charAt(0) === 'U') {
                        hydrateMissingUserFacilityFromStorage(icao);
                    }
                    const p = origGetFac.apply(this, arguments);
                    if (p && typeof p.then === 'function') {
                        return p.then(function (fac) {
                            if (fac) {
                                indexFacilityInDirectory(fac);
                            }
                            return fac;
                        });
                    }
                    if (p) {
                        indexFacilityInDirectory(p);
                    }
                    return p;
                };
                wrappedGetFac._wtDirWrapped = true;
                sdk.FacilityLoader.prototype.getFacility = wrappedGetFac;
            }
        } catch (e) {}
    }

    function computeBearingDegTrue(lat1, lon1, lat2, lon2) {
        const toRad = Math.PI / 180;
        const toDeg = 180 / Math.PI;
        const p1 = lat1 * toRad;
        const p2 = lat2 * toRad;
        const dLon = (lon2 - lon1) * toRad;
        const y = Math.sin(dLon) * Math.cos(p2);
        const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
        return ((Math.atan2(y, x) * toDeg) + 360) % 360;
    }

    function trueBearingToMagnetic(trueDeg, lat, lon) {
        try {
            if (sdk && sdk.MagVar && typeof sdk.MagVar.trueToMagnetic === 'function' && isFinite(lat) && isFinite(lon)) {
                return ((sdk.MagVar.trueToMagnetic(trueDeg, lat, lon) % 360) + 360) % 360;
            }
            if (typeof SimVar !== 'undefined') {
                const mv = Number(SimVar.GetSimVarValue('MAGVAR', 'degrees'));
                if (isFinite(mv)) {
                    return (((trueDeg - mv) % 360) + 360) % 360;
                }
            }
        } catch (e) {}
        return ((trueDeg % 360) + 360) % 360;
    }

    function magneticBearingToTrue(magDeg, lat, lon) {
        try {
            if (sdk && sdk.MagVar && typeof sdk.MagVar.magneticToTrue === 'function' && isFinite(lat) && isFinite(lon)) {
                return ((sdk.MagVar.magneticToTrue(magDeg, lat, lon) % 360) + 360) % 360;
            }
            if (typeof SimVar !== 'undefined') {
                const mv = Number(SimVar.GetSimVarValue('MAGVAR', 'degrees'));
                if (isFinite(mv)) {
                    return (((magDeg + mv) % 360) + 360) % 360;
                }
            }
        } catch (e) {}
        return ((magDeg % 360) + 360) % 360;
    }

    function offsetLatLonByBearingDist(latDeg, lonDeg, bearingDegTrue, distNm) {
        const toRad = Math.PI / 180;
        const toDeg = 180 / Math.PI;
        const angDist = (distNm / 60) * toRad;
        const brng = bearingDegTrue * toRad;
        const lat1 = latDeg * toRad;
        const lon1 = lonDeg * toRad;
        const sinLat1 = Math.sin(lat1);
        const cosLat1 = Math.cos(lat1);
        const sinAd = Math.sin(angDist);
        const cosAd = Math.cos(angDist);
        const sinLat2 = sinLat1 * cosAd + cosLat1 * sinAd * Math.cos(brng);
        const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
        const lon2 = lon1 + Math.atan2(Math.sin(brng) * sinAd * cosLat1, cosAd - sinLat1 * sinLat2);
        let lonNorm = (lon2 * toDeg);
        while (lonNorm > 180) lonNorm -= 360;
        while (lonNorm < -180) lonNorm += 360;
        return { lat: lat2 * toDeg, lon: lonNorm };
    }

    function makeUserIcao(ident) {
        const clean = String(ident || 'USR01').toUpperCase().replace(/[^A-Z0-9+-]/g, '').substr(0, 6).padEnd(6, ' ');
        return 'U     ' + clean;
    }

    function loadTempUserWaypoints() {
        try {
            const raw = persistReadRaw(TEMP_USER_WPTS_STORAGE_KEY);
            if (!raw) return [];
            const arr = JSON.parse(raw);
            return Array.isArray(arr) ? arr : [];
        } catch (e) {
            return [];
        }
    }

    function saveTempUserWaypointEntry(ident, icao, lat, lon, name) {
        try {
            const list = loadTempUserWaypoints().filter(function (x) { return x && x.icao !== icao; });
            list.unshift({ ident: ident, icao: icao, lat: lat, lon: lon, name: name || ident });
            // Keep serialized payload within Coherent DataStorage safe limit (<= 1800 chars)
            const compact = [];
            let totalLen = 2;
            for (let i = 0; i < Math.min(list.length, 30); i++) {
                const s = JSON.stringify(list[i]);
                if (compact.length > 0 && (totalLen + s.length + 1) > USER_WPTS_CHUNK_MAX_CHARS) break;
                compact.push(list[i]);
                totalLen += s.length + (compact.length > 1 ? 1 : 0);
            }
            persistWriteRaw(TEMP_USER_WPTS_STORAGE_KEY, JSON.stringify(compact));
        } catch (e) {}
    }

    function registerUserFacilityInRepo(ident, lat, lon, isTemporary, displayName, skipBroadcast) {
        const icao = makeUserIcao(ident);
        let userFac = null;
        if (sdk.UserFacilityUtils && typeof sdk.UserFacilityUtils.createFromLatLon === 'function') {
            userFac = sdk.UserFacilityUtils.createFromLatLon(icao, lat, lon, !!isTemporary, displayName || ident);
        } else {
            userFac = {
                icao: icao,
                name: displayName || ident,
                lat: lat,
                lon: lon,
                region: '',
                city: '',
                isTemporary: !!isTemporary,
                userFacilityType: 2,
                magvar: (typeof MagVar !== 'undefined' && typeof MagVar.get === 'function') ? MagVar.get(lat, lon) : 0
            };
        }
        if (submenuBus && sdk.FacilityRepository && typeof sdk.FacilityRepository.getRepository === 'function') {
            try {
                const repo = sdk.FacilityRepository.getRepository(submenuBus);
                if (repo && typeof repo.add === 'function') {
                    repo.add(userFac);
                }
            } catch (e) {}
        }
        indexFacilityInDirectory(userFac);
        if (!skipBroadcast) {
            if (isTemporary) {
                saveTempUserWaypointEntry(String(ident || '').trim(), icao, lat, lon, displayName || ident);
            }
            if (submenuBus && typeof submenuBus.getPublisher === 'function') {
                try {
                    submenuBus.getPublisher().pub('wt_ct182t_user_fac_sync', {
                        ident: String(ident || '').trim(),
                        lat: lat,
                        lon: lon,
                        isTemporary: !!isTemporary,
                        name: displayName || ident
                    }, true, false);
                } catch (e) {}
            }
        }
        return userFac;
    }

    // --- Persisted User Waypoints (Item #11 — chunked MSFS DataStorage + localStorage fallback) ---
    function loadStoredUserWaypoints() {
        try {
            const cntRaw = persistReadRaw(USER_WPTS_CHUNK_CNT_KEY);
            if (cntRaw !== null) {
                const cnt = Math.max(0, parseInt(cntRaw, 10) || 0);
                const combined = [];
                for (let i = 0; i < cnt; i++) {
                    try {
                        const chunkRaw = persistReadRaw(USER_WPTS_CHUNK_PREFIX + i);
                        if (!chunkRaw) continue;
                        const part = JSON.parse(chunkRaw);
                        if (Array.isArray(part)) {
                            for (let j = 0; j < part.length; j++) {
                                if (part[j]) combined.push(part[j]);
                            }
                        }
                    } catch (eChunk) {}
                }
                return combined;
            }
            // Backward-compatible fallback read from legacy single key
            const raw = persistReadRaw(USER_WPTS_STORAGE_KEY);
            if (!raw) return [];
            const arr = JSON.parse(raw);
            return Array.isArray(arr) ? arr : [];
        } catch (e) {
            return [];
        }
    }

    function saveStoredUserWaypoints(list) {
        try {
            const prevCntRaw = persistReadRaw(USER_WPTS_CHUNK_CNT_KEY);
            const prevCnt = prevCntRaw !== null ? Math.max(0, parseInt(prevCntRaw, 10) || 0) : 0;
            const trimmed = Array.isArray(list) ? list.slice(0, 100) : [];
            const chunks = [];
            let curChunk = [];
            let curLen = 2; // '[]'
            for (let i = 0; i < trimmed.length; i++) {
                const item = trimmed[i];
                if (!item) continue;
                const itemJson = JSON.stringify(item);
                const addedLen = itemJson.length + (curChunk.length > 0 ? 1 : 0);
                if (curChunk.length > 0 && (curLen + addedLen) > USER_WPTS_CHUNK_MAX_CHARS) {
                    chunks.push(curChunk);
                    curChunk = [item];
                    curLen = 2 + itemJson.length;
                } else {
                    curChunk.push(item);
                    curLen += addedLen;
                }
            }
            if (curChunk.length > 0) {
                chunks.push(curChunk);
            }
            for (let i = 0; i < chunks.length; i++) {
                persistWriteRaw(USER_WPTS_CHUNK_PREFIX + i, JSON.stringify(chunks[i]));
            }
            persistWriteRaw(USER_WPTS_CHUNK_CNT_KEY, String(chunks.length));
            for (let i = chunks.length; i < prevCnt; i++) {
                persistDeleteRaw(USER_WPTS_CHUNK_PREFIX + i);
            }
            try {
                if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
                    localStorage.setItem(USER_WPTS_STORAGE_KEY, JSON.stringify(trimmed));
                }
            } catch (eLs) {}
            try {
                if (hasMsfsDataStorage() && typeof DeleteStoredData === 'function') {
                    DeleteStoredData(USER_WPTS_STORAGE_KEY);
                }
            } catch (eDel) {}
        } catch (e) {}
    }

    function restorePersistedUserWaypointsToRepo() {
        const list = loadStoredUserWaypoints();
        for (let i = 0; i < list.length; i++) {
            const u = list[i];
            if (u && u.ident && typeof u.lat === 'number' && typeof u.lon === 'number') {
                registerUserFacilityInRepo(u.ident, u.lat, u.lon, false, u.name || 'USER WAYPOINT');
            }
        }
    }

    function addPersistedUserWaypoint(ident, lat, lon, comment) {
        const cleanIdent = String(ident || '').toUpperCase().replace(/[^A-Z0-9]/g, '').substr(0, 6);
        if (!cleanIdent || isNaN(lat) || isNaN(lon)) {
            return null;
        }
        const fac = registerUserFacilityInRepo(cleanIdent, lat, lon, false, comment || 'USER WAYPOINT');
        const list = loadStoredUserWaypoints().filter(function (x) { return x && x.ident !== cleanIdent; });
        list.unshift({ ident: cleanIdent, icao: fac.icao, lat: lat, lon: lon, name: comment || 'USER WAYPOINT' });
        saveStoredUserWaypoints(list);
        refreshUserWaypoints(null, null);
        try {
            if (activeUserWptPage && typeof activeUserWptPage.refreshRows === 'function') {
                activeUserWptPage.refreshRows();
            }
            if (activeNearestUserWptsPage && typeof activeNearestUserWptsPage.refreshRows === 'function') {
                activeNearestUserWptsPage.refreshRows();
            }
        } catch (e) {}
        return fac;
    }

    function deletePersistedUserWaypoint(ident, skipBroadcast) {
        const cleanIdent = String(ident || '').trim().toUpperCase();
        if (!cleanIdent) return;
        const icao = makeUserIcao(cleanIdent);
        if (!skipBroadcast) {
            const list = loadStoredUserWaypoints().filter(function (x) { return x && x.ident !== cleanIdent; });
            saveStoredUserWaypoints(list);
        }
        try {
            if (submenuBus && sdk.FacilityRepository) {
                const repo = sdk.FacilityRepository.getRepository(submenuBus);
                if (repo && typeof repo.remove === 'function') {
                    repo.remove(icao);
                }
            }
        } catch (e) {}
        facilityDirectory.delete(icao);
        refreshUserWaypoints(null, null);
        try {
            if (activeUserWptPage && typeof activeUserWptPage.refreshRows === 'function') {
                activeUserWptPage.refreshRows();
            }
            if (activeNearestUserWptsPage && typeof activeNearestUserWptsPage.refreshRows === 'function') {
                activeNearestUserWptsPage.refreshRows();
            }
        } catch (e) {}
        if (!skipBroadcast && submenuBus && typeof submenuBus.getPublisher === 'function') {
            try {
                submenuBus.getPublisher().pub('wt_ct182t_user_fac_delete', { ident: cleanIdent, icao: icao }, true, false);
            } catch (e) {}
        }
    }

    // --- Stored Flight Plans (Item #10 — MSFS DataStorage per-plan keys + localStorage fallback) ---
    function readStoredFlightPlanIndexIds() {
        try {
            const idxRaw = persistReadRaw(STORED_FPLS_INDEX_KEY);
            if (idxRaw === null) return null;
            const parsed = JSON.parse(idxRaw);
            if (!Array.isArray(parsed)) return null;
            return parsed.filter(function (id) { return typeof id === 'string' && id.length > 0; });
        } catch (e) {
            return null;
        }
    }

    function loadStoredFlightPlans() {
        try {
            const ids = readStoredFlightPlanIndexIds();
            if (ids !== null) {
                const loaded = [];
                for (let i = 0; i < ids.length; i++) {
                    try {
                        const itemRaw = persistReadRaw(STORED_FPL_ITEM_PREFIX + ids[i]);
                        if (!itemRaw) continue;
                        const rec = JSON.parse(itemRaw);
                        if (rec && typeof rec === 'object') {
                            if (!rec.id) rec.id = ids[i];
                            loaded.push(rec);
                        }
                    } catch (eItem) {}
                }
                return loaded;
            }
            // Legacy single-key migration (pre-v2.2.3 localStorage or single-key backup)
            const legacyRaw = persistReadRaw(STORED_FPLS_STORAGE_KEY);
            if (!legacyRaw) return [];
            const arr = JSON.parse(legacyRaw);
            if (!Array.isArray(arr)) return [];
            if (arr.length > 0) {
                saveStoredFlightPlans(arr);
            }
            return arr;
        } catch (e) {
            return [];
        }
    }

    function saveStoredFlightPlans(list) {
        try {
            const prevIds = readStoredFlightPlanIndexIds() || [];
            const trimmed = Array.isArray(list) ? list.slice(0, 99) : [];
            const nextIds = [];
            const nextIdSet = new Set();
            for (let i = 0; i < trimmed.length; i++) {
                const rec = trimmed[i];
                if (!rec || typeof rec !== 'object') continue;
                if (!rec.id || typeof rec.id !== 'string' || nextIdSet.has(rec.id)) {
                    rec.id = 'FPL-' + Date.now() + '-' + (++storedFplIdSeq);
                }
                nextIdSet.add(rec.id);
                nextIds.push(rec.id);
                persistWriteRaw(STORED_FPL_ITEM_PREFIX + rec.id, JSON.stringify(rec));
            }
            persistWriteRaw(STORED_FPLS_INDEX_KEY, JSON.stringify(nextIds));
            // Clean up any removed or pruned flight plan keys so DataStorage stays compact
            for (let i = 0; i < prevIds.length; i++) {
                if (!nextIdSet.has(prevIds[i])) {
                    persistDeleteRaw(STORED_FPL_ITEM_PREFIX + prevIds[i]);
                }
            }
            // Keep localStorage legacy mirror in sync for in-session diagnostics; avoid duplicating in DataStorage
            try {
                if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
                    localStorage.setItem(STORED_FPLS_STORAGE_KEY, JSON.stringify(trimmed));
                }
            } catch (eLs) {}
            try {
                if (hasMsfsDataStorage() && typeof DeleteStoredData === 'function') {
                    DeleteStoredData(STORED_FPLS_STORAGE_KEY);
                }
            } catch (eDel) {}
        } catch (e) {}
    }

    try {
        window.__WTG1000_PERSIST_HELPER__ = {
            hasMsfsDataStorage: hasMsfsDataStorage,
            loadStoredFlightPlans: loadStoredFlightPlans,
            saveStoredFlightPlans: saveStoredFlightPlans,
            loadStoredUserWaypoints: loadStoredUserWaypoints,
            saveStoredUserWaypoints: saveStoredUserWaypoints,
            loadRecentFromStorage: loadRecentFromStorage,
            saveRecentToStorage: saveRecentToStorage,
            INDEX_KEY: STORED_FPLS_INDEX_KEY,
            ITEM_PREFIX: STORED_FPL_ITEM_PREFIX
        };
    } catch (e) {}

    function storeCurrentPrimaryFlightPlan() {
        if (!submenuFms || typeof submenuFms.hasPrimaryFlightPlan !== 'function' || !submenuFms.hasPrimaryFlightPlan()) {
            return null;
        }
        try {
            const plan = submenuFms.getPrimaryFlightPlan();
            const enrouteIcaos = [];
            for (const seg of plan.segmentsOfType(sdk.FlightPlanSegmentType.Enroute)) {
                for (let i = 0; i < seg.legs.length; i++) {
                    const legDef = seg.legs[i];
                    if (legDef && legDef.leg && isSelectableWaypointIcao(legDef.leg.fixIcao)) {
                        if (legDef.leg.fixIcao !== plan.originAirport && legDef.leg.fixIcao !== plan.destinationAirport) {
                            enrouteIcaos.push(legDef.leg.fixIcao);
                        }
                    }
                }
            }
            const orig = plan.originAirport || '';
            const dest = plan.destinationAirport || '';
            const pd = plan.procedureDetails || {};
            const visAppr = (typeof plan.getUserData === 'function' ? plan.getUserData('visual_approach') : '') || '';
            let apprDetails = null;
            try {
                if (submenuFms.approachDetails) {
                    apprDetails = typeof submenuFms.approachDetails.get === 'function'
                        ? submenuFms.approachDetails.get()
                        : submenuFms.approachDetails;
                }
            } catch (e) {}
            let hasApproachSeg = false;
            try {
                for (const s of plan.segmentsOfType(sdk.FlightPlanSegmentType.Approach)) {
                    if (s && s.legs && s.legs.length > 0) { hasApproachSeg = true; break; }
                }
            } catch (e) {}

            // Capture any temporary / user ATK/MAPWPT waypoints referenced by this plan so they survive MSFS restarts
            const tempWaypoints = [];
            try {
                const tempSeen = new Set();
                const tempPool = loadTempUserWaypoints().concat(loadStoredUserWaypoints());
                const allCheckIcaos = enrouteIcaos.slice();
                if (orig) allCheckIcaos.push(orig);
                if (dest) allCheckIcaos.push(dest);
                for (let i = 0; i < allCheckIcaos.length; i++) {
                    const ic = allCheckIcaos[i];
                    if (typeof ic !== 'string' || ic.charAt(0) !== 'U' || tempSeen.has(ic)) continue;
                    tempSeen.add(ic);
                    const dir = facilityDirectory.get(ic);
                    if (dir && isFinite(dir.lat) && isFinite(dir.lon)) {
                        tempWaypoints.push({ ident: dir.ident, icao: ic, lat: dir.lat, lon: dir.lon, name: dir.name || dir.ident });
                        continue;
                    }
                    const found = tempPool.find(function (u) { return u && (u.icao === ic || makeUserIcao(u.ident) === ic) && isFinite(u.lat) && isFinite(u.lon); });
                    if (found) {
                        tempWaypoints.push({ ident: found.ident, icao: ic, lat: found.lat, lon: found.lon, name: found.name || found.ident });
                    }
                }
            } catch (e) {}

            const depIdx = typeof pd.departureIndex === 'number' ? pd.departureIndex : -1;
            const arrIdx = typeof pd.arrivalIndex === 'number' ? pd.arrivalIndex : -1;
            const appIdx = typeof pd.approachIndex === 'number' ? pd.approachIndex : -1;
            const origRwyDesig = (pd.originRunway && pd.originRunway.designation) ? String(pd.originRunway.designation) : '';
            const destRwyDesig = (pd.destinationRunway && pd.destinationRunway.designation) ? String(pd.destinationRunway.designation) : '';
            const visualRwyDesig = String(visAppr || (appIdx < 0 && hasApproachSeg ? destRwyDesig : '') || '').trim();

            const procTags = [];
            if (depIdx >= 0) procTags.push('SID');
            if (arrIdx >= 0) procTags.push('STAR');
            if (appIdx >= 0 || visualRwyDesig) procTags.push('APR');

            const procedures = {
                origRwyDesig: origRwyDesig,
                destRwyDesig: destRwyDesig,
                depFacilityIcao: pd.departureFacilityIcao || orig,
                depIndex: depIdx,
                depRunwayIndex: typeof pd.departureRunwayIndex === 'number' ? pd.departureRunwayIndex : -1,
                depTransitionIndex: typeof pd.departureTransitionIndex === 'number' ? pd.departureTransitionIndex : -1,
                arrFacilityIcao: pd.arrivalFacilityIcao || dest,
                arrIndex: arrIdx,
                arrRunwayTransitionIndex: typeof pd.arrivalRunwayTransitionIndex === 'number' ? pd.arrivalRunwayTransitionIndex : -1,
                arrTransitionIndex: typeof pd.arrivalTransitionIndex === 'number' ? pd.arrivalTransitionIndex : -1,
                appFacilityIcao: pd.approachFacilityIcao || dest,
                appIndex: appIdx,
                appTransitionIndex: typeof pd.approachTransitionIndex === 'number' ? pd.approachTransitionIndex : -1,
                visualRunwayDesig: visualRwyDesig,
                appName: (apprDetails && apprDetails.approachName)
                    ? String(apprDetails.approachName)
                    : ((apprDetails && apprDetails.name) ? String(apprDetails.name) : ''),
                tags: procTags
            };

            const hasAnyProc = procTags.length > 0;
            if (!orig && !dest && enrouteIcaos.length === 0 && !hasAnyProc) {
                return null;
            }
            const firstIdent = orig ? sdk.ICAO.getIdent(orig).trim() : (enrouteIcaos[0] ? sdk.ICAO.getIdent(enrouteIcaos[0]).trim() : '----');
            const destForTitle = dest || procedures.appFacilityIcao || '';
            const lastIdent = destForTitle ? sdk.ICAO.getIdent(destForTitle).trim() : (enrouteIcaos.length > 0 ? sdk.ICAO.getIdent(enrouteIcaos[enrouteIcaos.length - 1]).trim() : '----');
            const record = {
                id: 'FPL-' + Date.now() + '-' + (++storedFplIdSeq),
                title: firstIdent + ' \u2192 ' + lastIdent,
                originIcao: orig,
                destIcao: dest,
                enrouteIcaos: enrouteIcaos,
                tempWaypoints: tempWaypoints,
                procedures: procedures,
                totalLegs: plan.length || 0,
                savedAt: Date.now()
            };
            const list = loadStoredFlightPlans();
            list.unshift(record);
            saveStoredFlightPlans(list);
            safeSetSimVar('L:CT182T_DBG_STORED_FPL_CNT', 'Number', list.length);
            return record;
        } catch (e) {
            return null;
        }
    }

    async function activateStoredFlightPlanRecord(record, invert) {
        if (_wtActivatingStoredFpl || !record || !submenuFms) {
            return false;
        }
        const loader = getFacilityLoader(null);
        if (!loader) {
            return false;
        }
        _wtActivatingStoredFpl = true;
        try {
            // Re-register any persisted temporary ATK/MAPWPT waypoints embedded in this stored flight plan
            if (Array.isArray(record.tempWaypoints)) {
                for (let t = 0; t < record.tempWaypoints.length; t++) {
                    const tw = record.tempWaypoints[t];
                    if (tw && tw.ident && isFinite(tw.lat) && isFinite(tw.lon)) {
                        registerUserFacilityInRepo(tw.ident, tw.lat, tw.lon, true, tw.name || tw.ident);
                    }
                }
            }
            submenuFms.emptyPrimaryFlightPlan();
            const origIcao = invert ? record.destIcao : record.originIcao;
            const destIcao = invert ? record.originIcao : record.destIcao;
            const enrList = Array.isArray(record.enrouteIcaos) ? record.enrouteIcaos.slice() : [];
            if (invert) {
                enrList.reverse();
            }
            const proc = (!invert && record.procedures && typeof record.procedures === 'object') ? record.procedures : null;
            const matchRwy = function (fac, desig) {
                try {
                    if (fac && desig && sdk.RunwayUtils && typeof sdk.RunwayUtils.matchOneWayRunwayFromDesignation === 'function') {
                        return sdk.RunwayUtils.matchOneWayRunwayFromDesignation(fac, desig);
                    }
                } catch (e) {}
                return undefined;
            };

            let origFac = null;
            if (origIcao && isSelectableWaypointIcao(origIcao)) {
                origFac = await loader.getFacility(sdk.ICAO.getFacilityType(origIcao), origIcao);
                if (origFac && ('bestApproach' in origFac || 'runways' in origFac)) {
                    const origRwy = proc ? matchRwy(origFac, proc.origRwyDesig) : undefined;
                    submenuFms.setOrigin(origFac, origRwy);
                }
            }

            // Restore Departure (SID) when not inverted
            if (proc && proc.depIndex >= 0 && typeof submenuFms.insertDeparture === 'function') {
                try {
                    const depIcao = proc.depFacilityIcao || origIcao;
                    const depFac = (origFac && origFac.icao === depIcao)
                        ? origFac
                        : (depIcao ? await loader.getFacility(sdk.FacilityType.Airport, depIcao) : null);
                    if (depFac) {
                        const depRwy = matchRwy(depFac, proc.origRwyDesig);
                        await Promise.resolve(submenuFms.insertDeparture(
                            depFac,
                            proc.depIndex,
                            proc.depRunwayIndex !== undefined ? proc.depRunwayIndex : -1,
                            proc.depTransitionIndex !== undefined ? proc.depTransitionIndex : -1,
                            depRwy
                        ));
                    }
                } catch (e) {}
            }

            const plan = submenuFms.getPrimaryFlightPlan();
            const firstEnr = plan.segmentsOfType(sdk.FlightPlanSegmentType.Enroute).next().value;
            if (firstEnr) {
                for (let i = 0; i < enrList.length; i++) {
                    const ic = enrList[i];
                    if (isSelectableWaypointIcao(ic)) {
                        try {
                            if (ic.charAt(0) === 'U') {
                                hydrateMissingUserFacilityFromStorage(ic);
                            }
                            const fac = await loader.getFacility(sdk.ICAO.getFacilityType(ic), ic);
                            if (fac) {
                                submenuFms.insertWaypoint(firstEnr.segmentIndex, fac);
                            }
                        } catch (e) {}
                    }
                }
            }

            let destFac = null;
            if (destIcao && isSelectableWaypointIcao(destIcao)) {
                destFac = await loader.getFacility(sdk.ICAO.getFacilityType(destIcao), destIcao);
                if (destFac && ('bestApproach' in destFac || 'runways' in destFac)) {
                    const destRwy = proc ? matchRwy(destFac, proc.destRwyDesig) : undefined;
                    submenuFms.setDestination(destFac, destRwy);
                }
            }

            // Restore Arrival (STAR) when not inverted
            if (proc && proc.arrIndex >= 0 && typeof submenuFms.insertArrival === 'function') {
                try {
                    const arrIcao = proc.arrFacilityIcao || destIcao;
                    const arrFac = (destFac && destFac.icao === arrIcao)
                        ? destFac
                        : (arrIcao ? await loader.getFacility(sdk.FacilityType.Airport, arrIcao) : null);
                    if (arrFac) {
                        const arrRwy = matchRwy(arrFac, proc.destRwyDesig);
                        await Promise.resolve(submenuFms.insertArrival(
                            arrFac,
                            proc.arrIndex,
                            proc.arrRunwayTransitionIndex !== undefined ? proc.arrRunwayTransitionIndex : -1,
                            proc.arrTransitionIndex !== undefined ? proc.arrTransitionIndex : -1,
                            arrRwy
                        ));
                    }
                } catch (e) {}
            }

            // Restore Approach (Instrument or Visual) when not inverted
            if (proc && (proc.appIndex >= 0 || proc.visualRunwayDesig) && typeof submenuFms.insertApproach === 'function') {
                try {
                    const appIcao = proc.appFacilityIcao || destIcao;
                    const appFac = (destFac && destFac.icao === appIcao)
                        ? destFac
                        : (appIcao ? await loader.getFacility(sdk.FacilityType.Airport, appIcao) : null);
                    if (appFac) {
                        if (proc.appIndex >= 0) {
                            await Promise.resolve(submenuFms.insertApproach(
                                appFac,
                                proc.appIndex,
                                proc.appTransitionIndex !== undefined ? proc.appTransitionIndex : -1
                            ));
                        } else if (proc.visualRunwayDesig) {
                            const visRwy = matchRwy(appFac, proc.visualRunwayDesig);
                            if (visRwy) {
                                // Preserve Straight-In (0) vs VTF (-1) transition index for Visual Approaches
                                const visTransIdx = (typeof proc.appTransitionIndex === 'number') ? proc.appTransitionIndex : 0;
                                await Promise.resolve(submenuFms.insertApproach(
                                    appFac,
                                    -1,
                                    visTransIdx,
                                    visRwy.direction,
                                    visRwy.runwayDesignator
                                ));
                            }
                        }
                    }
                } catch (e) {}
            }

            try {
                if (typeof plan.calculate === 'function') {
                    await plan.calculate();
                }
            } catch (e) {}
            publishFlightPlanDiagnostics();
            return true;
        } catch (e) {
            return false;
        } finally {
            _wtActivatingStoredFpl = false;
        }
    }

    // --- Along-Track Offset Engine (Item #4 & Item #5) ---
    function getSelectedOrDestinationTargetForAtk() {
        if (!submenuFms || typeof submenuFms.hasPrimaryFlightPlan !== 'function' || !submenuFms.hasPrimaryFlightPlan()) {
            return null;
        }
        const plan = submenuFms.getPrimaryFlightPlan();
        let legDef = null;
        const mfdSel = mfdFplSelectedElement || lastMfdFplSelectedLeg;
        const fxCtrl = focusedFplFixCtrl || lastFocusedFplFixCtrl;
        if (isMfdContext && mfdSel && typeof mfdSel === 'object' && ('leg' in mfdSel)) {
            legDef = mfdSel;
        } else if (fxCtrl && fxCtrl.props && fxCtrl.props.data) {
            const d = fxCtrl.props.data;
            const unwrapped = (typeof d.get === 'function') ? d.get() : d;
            legDef = (unwrapped && unwrapped.legDefinition) ? unwrapped.legDefinition : ((unwrapped && unwrapped.leg && unwrapped.leg.leg) ? unwrapped.leg : unwrapped);
        }
        if (legDef) {
            const loc = resolveLegIndexesInPrimaryPlan(legDef);
            if (loc && legDef.leg && isSelectableWaypointIcao(legDef.leg.fixIcao)) {
                return { plan: plan, legDef: legDef, segmentIndex: loc.segmentIndex, segmentLegIndex: loc.segmentLegIndex, globalIndex: loc.globalIndex, fixIcao: legDef.leg.fixIcao };
            }
        }
        // Fallback: last leg / destination leg in Primary Flight Plan
        for (let g = plan.length - 1; g >= 0; g--) {
            const ld = plan.tryGetLeg(g);
            if (ld && ld.leg && isSelectableWaypointIcao(ld.leg.fixIcao)) {
                const sIdx = plan.getSegmentIndex(g);
                const seg = plan.tryGetSegment(sIdx);
                if (seg) {
                    return { plan: plan, legDef: ld, segmentIndex: sIdx, segmentLegIndex: seg.legs.indexOf(ld), globalIndex: g, fixIcao: ld.leg.fixIcao };
                }
            }
        }
        return null;
    }

    async function createAndInsertAtkOffsetWaypoint(targetInfo, offsetNm, altFeet) {
        if (!targetInfo || !submenuFms || !offsetNm || Math.abs(offsetNm) < 0.1) {
            return null;
        }
        const loader = getFacilityLoader(null);
        if (!loader) {
            return null;
        }
        try {
            const refFac = await loader.getFacility(sdk.ICAO.getFacilityType(targetInfo.fixIcao), targetInfo.fixIcao);
            if (!refFac || typeof refFac.lat !== 'number' || typeof refFac.lon !== 'number') {
                return null;
            }
            const plan = targetInfo.plan;
            let refLat = NaN;
            let refLon = NaN;
            let bearingTrue = NaN;

            if (offsetNm < 0) {
                // Prior to fix: step from refFac back toward preceding fix (or aircraft PPOS)
                for (let g = targetInfo.globalIndex - 1; g >= 0; g--) {
                    const prev = plan.tryGetLeg(g);
                    if (prev && prev.calculated && typeof prev.calculated.endLat === 'number' && !isNaN(prev.calculated.endLat)) {
                        refLat = prev.calculated.endLat;
                        refLon = prev.calculated.endLon;
                        break;
                    }
                    if (prev && prev.leg && isSelectableWaypointIcao(prev.leg.fixIcao)) {
                        try {
                            const pf = await loader.getFacility(sdk.ICAO.getFacilityType(prev.leg.fixIcao), prev.leg.fixIcao);
                            if (pf) { refLat = pf.lat; refLon = pf.lon; break; }
                        } catch (e) {}
                    }
                }
                if (isNaN(refLat)) {
                    const ppos = getPlaneCoordinates();
                    if (ppos) { refLat = ppos.lat; refLon = ppos.lon; }
                }
                bearingTrue = !isNaN(refLat) ? computeBearingDegTrue(refFac.lat, refFac.lon, refLat, refLon) : 180;
            } else {
                // Past fix: step toward next fix, or extend inbound track forward
                for (let g = targetInfo.globalIndex + 1; g < plan.length; g++) {
                    const nxt = plan.tryGetLeg(g);
                    if (nxt && nxt.leg && isSelectableWaypointIcao(nxt.leg.fixIcao)) {
                        try {
                            const nf = await loader.getFacility(sdk.ICAO.getFacilityType(nxt.leg.fixIcao), nxt.leg.fixIcao);
                            if (nf) { refLat = nf.lat; refLon = nf.lon; break; }
                        } catch (e) {}
                    }
                }
                if (!isNaN(refLat)) {
                    bearingTrue = computeBearingDegTrue(refFac.lat, refFac.lon, refLat, refLon);
                } else {
                    const ppos = getPlaneCoordinates();
                    bearingTrue = ppos ? computeBearingDegTrue(ppos.lat, ppos.lon, refFac.lat, refFac.lon) : 360;
                }
            }

            const pt = offsetLatLonByBearingDist(refFac.lat, refFac.lon, bearingTrue, Math.abs(offsetNm));
            const baseIdent = sdk.ICAO.getIdent(targetInfo.fixIcao).trim();
            const signCh = offsetNm < 0 ? '-' : '+';
            const absRounded = Math.round(Math.abs(offsetNm));
            const suffix = signCh + String(absRounded);
            const atkIdent = (baseIdent.substr(0, Math.max(1, 6 - suffix.length)) + suffix).substr(0, 6);
            const atkFac = registerUserFacilityInRepo(atkIdent, pt.lat, pt.lon, true, baseIdent + ' ' + signCh + Math.abs(offsetNm).toFixed(1) + 'NM');

            let insertSegIdx = targetInfo.segmentIndex;
            let insertLegIdx = offsetNm < 0 ? targetInfo.segmentLegIndex : (targetInfo.segmentLegIndex + 1);
            const seg = plan.tryGetSegment(insertSegIdx);
            if (seg && seg.segmentType === sdk.FlightPlanSegmentType.Destination && offsetNm < 0) {
                // Insert right at end of last Enroute segment if target is Destination airport
                insertSegIdx = submenuFms.findLastEnrouteSegmentIndex(plan);
                const enrSeg = plan.tryGetSegment(insertSegIdx);
                insertLegIdx = enrSeg ? enrSeg.legs.length : 0;
            }

            const ok = submenuFms.insertWaypoint(insertSegIdx, atkFac, insertLegIdx);
            let actualIdx = -1;
            if (ok) {
                const updatedSeg = plan.tryGetSegment(insertSegIdx);
                if (updatedSeg) {
                    actualIdx = updatedSeg.legs.findIndex(function (l) { return l && l.leg && l.leg.fixIcao === atkFac.icao; });
                    if (actualIdx >= 0 && altFeet !== null && altFeet !== undefined && altFeet > 0 && typeof submenuFms.setUserConstraint === 'function') {
                        submenuFms.setUserConstraint(insertSegIdx, actualIdx, altFeet);
                    }
                }
            }
            publishFlightPlanDiagnostics();
            if (!ok) {
                return null;
            }
            return {
                fac: atkFac,
                segmentIndex: insertSegIdx,
                legIndex: actualIdx >= 0 ? actualIdx : insertLegIdx
            };
        } catch (e) {
            console.error('CT182TGfc700Plugin: createAndInsertAtkOffsetWaypoint error', e);
            return null;
        }
    }

    function updateAtkOffsetSoftkeyState(fplnMenu) {
        if (!fplnMenu || typeof fplnMenu.getItem !== 'function') {
            return;
        }
        const atkItem = fplnMenu.getItem(8);
        if (atkItem && atkItem.disabled) {
            const target = getSelectedOrDestinationTargetForAtk();
            atkItem.disabled.set(!target);
        }
    }

    // --- Shared G1000 Custom FMS Modal System (PFD & MFD) ---
    const customModalState = {
        isOpen: false,
        title: '',
        fields: [], // [{ label, getValueText, onSmallKnob, onClr }]
        focusedField: 0,
        footerText: 'Press "ENT" to accept  •  "CLR" to cancel',
        onAccept: null,
        domRoot: null
    };

    function ensureCustomModalDom() {
        if (typeof document === 'undefined' || !document.createElement) {
            return null;
        }
        if (document.head && !document.getElementById('wt-g1000-custom-modal-styles')) {
            const st = document.createElement('style');
            st.id = 'wt-g1000-custom-modal-styles';
            st.textContent = [
                '.highlight-select .cyan {',
                '  color: inherit;',
                '}',
                '.wt-fms-modal {',
                '  position: absolute; z-index: 950; right: 16px; bottom: 44px; width: 314px;',
                '  background: rgb(48, 48, 48); border: 4px solid rgb(150, 150, 150); border-radius: 10px;',
                '  box-shadow: 0 6px 20px rgba(0,0,0,0.92); font-family: Roboto, sans-serif; color: whitesmoke;',
                '  padding: 4px 6px 6px 6px; box-sizing: border-box; pointer-events: none;',
                '}',
                '.wt-fms-modal-title {',
                '  font-size: 16px; color: white; text-align: center;',
                '  border-bottom: 1px solid rgb(140, 140, 140); padding-bottom: 4px; margin-bottom: 6px;',
                '}',
                '.wt-fms-modal-box {',
                '  background: linear-gradient(to bottom, rgba(152,159,174,0.12) 0px, #000 10px);',
                '  border: 1px solid rgb(120, 120, 120); border-radius: 8px; padding: 6px 8px;',
                '}',
                '.wt-fms-modal-row {',
                '  display: flex; justify-content: space-between; align-items: center;',
                '  height: 26px; padding: 0 2px; font-size: 16px;',
                '}',
                '.wt-fms-modal-label { color: #c8cfd8; font-size: 14px; }',
                '.wt-fms-modal-val { color: cyan; padding: 1px 5px; min-width: 96px; text-align: right; }',
                '.wt-fms-modal-val.wt-focus { background: cyan; color: #000; font-weight: bold; }',
                '.wt-fms-modal-footer {',
                '  margin-top: 6px; font-size: 12px; color: #d8dee6; text-align: center;',
                '}',
                '.wt-map-ptr-banner {',
                '  position: absolute; z-index: 45; bottom: 42px; left: 308px; max-width: 560px;',
                '  background: rgba(8, 10, 14, 0.92); border: 1px solid cyan; border-radius: 4px;',
                '  padding: 3px 9px; font-family: Roboto, sans-serif; font-size: 13px; color: whitesmoke;',
                '  pointer-events: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;',
                '}',
                '.wt-cum-sup { display: none; font-size: 11px; line-height: 11px; text-align: center; }',
                '.mfd-page.wt-fpl-cum-mode #dis .wt-cum-sup,',
                '.mfd-page.wt-fpl-cum-mode #wt-hdr-ete .wt-cum-sup { display: block; }',
                '.mfd-page.wt-fpl-cum-mode #dis,',
                '.mfd-page.wt-fpl-cum-mode #wt-hdr-ete { margin-top: -11px; line-height: 11px; text-align: center; }',
                '.wt-wide-hdr-cell { display: none; position: absolute; }',
                '.wt-hdr-stacked { margin-top: -11px; line-height: 11px; text-align: center; }',
                '.wt-hdr-stacked > span { display: block; font-size: 12px; }',
                '.wt-wide-cell { display: none !important; }',
                ':not(.active-wpt).fix-container > .wt-wide-cell { color: whitesmoke; }',
                '.mfd-page.wt-fpl-wide-mode .wt-wide-hdr-cell { display: block; }',
                '.mfd-page.wt-fpl-wide-mode .wt-wide-cell {',
                '  display: inline-block !important; overflow: hidden; white-space: nowrap; height: 26px; padding-bottom: 8px;',
                '}',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl.mfd-dark-background.wide {',
                '  left: 0px; right: 0px; width: 876px; top: 48px; height: 686px; padding-top: 348px;',
                '  background: transparent; box-sizing: border-box; overflow: hidden;',
                '}',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl.mfd-dark-background.wide::before {',
                '  content: ""; position: absolute; left: 440px; top: 344px; width: 436px; height: 342px;',
                '  background: rgb(50, 50, 50); border-left: 2px solid rgb(130, 136, 146); box-sizing: border-box; z-index: 0;',
                '}',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl > div:first-child {',
                '  position: absolute; left: 0px; top: 0px; width: 876px; height: 344px;',
                '  background: rgb(50, 50, 50); border-bottom: 2px solid rgb(130, 136, 146);',
                '  padding-top: 4px; box-sizing: border-box; z-index: 2;',
                '}',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl > div:nth-child(2) {',
                '  position: relative; z-index: 2; margin-left: 446px; margin-right: 5px; margin-top: 0px; width: 425px; box-sizing: border-box;',
                '}',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl > div:nth-child(3) {',
                '  position: relative; z-index: 2; margin-left: 446px; margin-right: 5px; margin-top: 6px; width: 425px; box-sizing: border-box;',
                '}',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl-weather { height: 112px; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl-bottom-prompt {',
                '  z-index: 2; left: 440px; width: 436px; bottom: 6px;',
                '}',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl-plan-box #dtk { left: 218px; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl-plan-box #dis { left: 306px; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl-plan-box #alt { left: 405px; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl-plan-box #wt-hdr-fuel { left: 525px; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl-plan-box #wt-hdr-ete { left: 618px; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl-plan-box #wt-hdr-eta { left: 726px; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpl-plan-box #wt-hdr-brg { left: 808px; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpln-container {',
                '  width: 850px !important; height: 224px !important;',
                '}',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpln-container > .ui-control-list { height: auto !important; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpln-container > .ui-control-list > .ui-control-list-content { height: auto !important; overflow: visible !important; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fpln-container > .ui-control-list > .scroll-bar { display: none !important; }',
                '.mfd-page.wt-fpl-wide-mode .fix-container:not(.hide-element):not(.hidden-element) {',
                '  display: flex; align-items: center; width: 840px; height: 32px; line-height: 32px;',
                '}',
                '.mfd-page.wt-fpl-wide-mode .fix-container > div:first-child { width: 185px; flex: 0 0 185px; overflow: hidden; }',
                '.mfd-page.wt-fpl-wide-mode .fix-name { width: 185px; padding-left: 25px; box-sizing: border-box; overflow: hidden; white-space: nowrap; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-dtk-value { width: 62px; flex: 0 0 62px; text-align: right; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-dis-value { width: 92px; flex: 0 0 92px; text-align: right; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-alt-value {',
                '  float: none !important; position: relative; width: 112px; flex: 0 0 112px;',
                '  text-align: right; padding-left: 4px; padding-right: 16px; box-sizing: border-box; overflow: visible; height: 26px;',
                '}',
                '.mfd-page.wt-fpl-wide-mode .mfd-alt-value svg { right: -2px; top: 6px; }',
                '.mfd-page.wt-fpl-wide-mode .wt-wide-fuel { width: 112px; flex: 0 0 112px; text-align: right; }',
                '.mfd-page.wt-fpl-wide-mode .wt-wide-ete { width: 86px; flex: 0 0 86px; text-align: right; }',
                '.mfd-page.wt-fpl-wide-mode .wt-wide-eta { width: 114px; flex: 0 0 114px; text-align: right; }',
                '.mfd-page.wt-fpl-wide-mode .wt-wide-brg { width: 74px; flex: 0 0 74px; text-align: right; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fplmap {',
                '  position: absolute !important; top: 392px !important; left: 0px !important; width: 440px; height: 342px; overflow: hidden;',
                '}',
                '.mfd-page.wt-fpl-wide-mode .mfd-fplmap .map-indicator-group-top-left { top: 2px; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fplmap .map-minicompass { top: 26px; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fplmap .map-pointerinfolayer-box { top: 2px; }',
                '.mfd-page.wt-fpl-wide-mode .mfd-fplmap .map-indicator-group-center { top: 155px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl.mfd-dark-background.wide {',
                '  width: 100% !important;',
                '}',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl.mfd-dark-background.wide::before {',
                '  left: 50%; width: 50%;',
                '}',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl > div:first-child {',
                '  width: 100% !important;',
                '}',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl > div:nth-child(2),',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl > div:nth-child(3) {',
                '  margin-left: calc(50% + 6px); width: calc(50% - 12px);',
                '}',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl-bottom-prompt {',
                '  left: 50%; width: 50%;',
                '}',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fplmap {',
                '  width: 50% !important;',
                '}',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpln-container {',
                '  width: calc(100% - 16px) !important;',
                '}',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .fix-container:not(.hide-element):not(.hidden-element) {',
                '  width: 100% !important; font-size: 16px;',
                '}',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .fix-container > div:first-child,',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .fix-name { width: 150px; flex: 0 0 150px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-dtk-value { width: 52px; flex: 0 0 52px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-dis-value { width: 76px; flex: 0 0 76px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-alt-value { width: 92px; flex: 0 0 92px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .wt-wide-fuel { width: 90px; flex: 0 0 90px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .wt-wide-ete { width: 68px; flex: 0 0 68px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .wt-wide-eta { width: 92px; flex: 0 0 92px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .wt-wide-brg { width: 58px; flex: 0 0 58px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl-plan-box #dtk { left: 170px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl-plan-box #dis { left: 242px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl-plan-box #alt { left: 325px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl-plan-box #wt-hdr-fuel { left: 422px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl-plan-box #wt-hdr-ete { left: 500px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl-plan-box #wt-hdr-eta { left: 584px; }',
                '.mfd-page.wt-fpl-wide-mode.wt-fpl-wide-compact .mfd-fpl-plan-box #wt-hdr-brg { left: 652px; }',
                '.wt-custom-pane {',
                '  position: absolute; top: 48px; right: 0px; width: 436px; max-width: 56%; height: 686px;',
                '  background: rgb(50, 50, 50); color: whitesmoke; font-family: Roboto, sans-serif;',
                '  padding: 6px 5px 8px 5px; box-sizing: border-box; overflow: hidden;',
                '}',
                '.wt-custom-gbox {',
                '  position: relative; margin: 4px 2px 8px 2px; padding-top: 9px;',
                '}',
                '.wt-custom-gbox-title {',
                '  position: absolute; left: 14px; top: 0px; background: rgb(50, 50, 50);',
                '  color: white; font-size: 14px; padding: 0 4px; z-index: 5;',
                '}',
                '.wt-custom-gbox-body {',
                '  border-radius: 9px; border: 1px solid rgb(120, 120, 120);',
                '  background: linear-gradient(to bottom, rgba(152,159,174,0.1) 0px, #000 10px);',
                '  padding: 10px 8px 8px 8px; box-sizing: border-box;',
                '}',
                '.wt-custom-colhdr {',
                '  display: flex; justify-content: space-between; font-size: 13px; color: white;',
                '  border-bottom: 1px solid rgb(130, 136, 146); padding: 0 6px 3px 6px; margin-bottom: 4px;',
                '}',
                '.wt-custom-page-row {',
                '  display: flex; justify-content: space-between; align-items: center;',
                '  height: 26px; padding: 0 6px; font-size: 17px; color: cyan; white-space: nowrap; overflow: hidden;',
                '}',
                '.wt-custom-page-row > span:last-child { color: whitesmoke; }',
                '.wt-custom-page-row.wt-selected { background: cyan; color: #000 !important; font-weight: bold; }',
                '.wt-custom-page-row.wt-selected > span { color: #000 !important; }',
                '.wt-custom-info-line {',
                '  display: flex; justify-content: space-between; height: 24px; align-items: center;',
                '  font-size: 15px; padding: 0 4px; color: #c8cfd8;',
                '}',
                '.wt-custom-info-line > span:last-child { color: whitesmoke; }',
                '.wt-custom-prompt {',
                '  position: absolute; bottom: 8px; left: 0; width: 100%; text-align: center; font-size: 15px; color: white;',
                '}',
                '.wt-aux-fullpage {',
                '  position: absolute; left: 0px; top: 52px; width: 100%; max-width: 100%; height: 682px;',
                '  background: rgb(50, 50, 50); color: whitesmoke; font-family: Roboto, sans-serif;',
                '  padding: 6px 10px 6px 10px; box-sizing: border-box; overflow: hidden;',
                '}',
                '.wt-gps-top-grid {',
                '  display: grid; grid-template-columns: minmax(0, 1.0fr) minmax(0, 1.05fr) minmax(0, 1.0fr); grid-gap: 0 8px; height: 372px;',
                '}',
                '.wt-gps-right-col { display: flex; flex-direction: column; justify-content: space-between; height: 372px; min-width: 0; }',
                '.wt-aux-gbox { position: relative; padding-top: 9px; box-sizing: border-box; min-width: 0; }',
                '.wt-aux-gbox-title {',
                '  position: absolute; left: 14px; top: 0px; background: rgb(50, 50, 50);',
                '  color: white; font-size: 14px; padding: 0 4px; z-index: 5; line-height: 15px;',
                '  max-width: calc(100% - 20px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;',
                '}',
                '.wt-aux-gbox-body {',
                '  border-radius: 9px; border: 1px solid rgb(125, 125, 125);',
                '  background: linear-gradient(to bottom, rgba(152,159,174,0.08) 0px, #000 10px);',
                '  padding: 9px 10px 8px 10px; box-sizing: border-box; height: 100%; overflow: hidden; position: relative;',
                '}',
                '.wt-gps-northup {',
                '  position: absolute; right: 8px; top: 7px; border: 1px solid rgb(135, 135, 135);',
                '  border-radius: 4px; padding: 1px 6px; font-size: 13px; color: white; background: #0a0d12;',
                '}',
                '.wt-gps-kv { display: flex; justify-content: space-between; align-items: center; gap: 4px; height: 25px; font-size: 16px; }',
                '.wt-gps-kv > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
                '.wt-gps-kv > span:first-child { color: #b8c0cc; font-size: 14px; flex: 0 1 auto; }',
                '.wt-gps-kv > span:last-child { color: whitesmoke; font-weight: bold; flex: 0 0 auto; }',
                '.wt-gps-sep { border-top: 1px solid rgb(105, 110, 118); margin: 5px 0; }',
                '.wt-gps-edit { color: cyan !important; padding: 0 4px; border-radius: 2px; }',
                '.wt-gps-edit.wt-selected { background: cyan !important; color: #000 !important; }',
                '.wt-gps-time-wrap { color: cyan !important; display: inline-flex; align-items: center; }',
                '.wt-gps-edit-seg { color: cyan !important; padding: 0 2px; border-radius: 2px; display: inline-block; }',
                '.wt-gps-edit-seg.wt-selected { background: cyan !important; color: #000 !important; }',
                '.wt-gps-raim-btn-wrap { display: flex; flex-direction: column; align-items: center; margin-top: 8px; }',
                '.wt-gps-raim-btn {',
                '  border: 1px solid rgb(150, 155, 165); border-radius: 5px; padding: 3px 14px;',
                '  font-size: 16px; color: white; background: #10141b; min-width: 156px; max-width: 100%; box-sizing: border-box; text-align: center;',
                '}',
                '.wt-gps-raim-btn.wt-selected { background: cyan !important; color: #000 !important; border-color: cyan; font-weight: bold; }',
                '.wt-gps-raim-status { margin-top: 6px; font-size: 16px; font-weight: bold; height: 20px; text-align: center; }',
                '.wt-gps-sbas-row {',
                '  display: flex; align-items: center; height: 30px; padding: 0 8px; font-size: 17px; color: cyan;',
                '}',
                '.wt-gps-sbas-row.wt-selected { background: cyan; color: #000 !important; font-weight: bold; }',
                '.wt-gps-sbas-chk {',
                '  display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px;',
                '  border: 1px solid #9aa4b2; margin-right: 10px; font-size: 14px; color: #28e038; background: #05070a;',
                '}',
                '.wt-gps-sbas-row.wt-selected .wt-gps-sbas-chk { border-color: #000; background: #002226; color: #28e038; }',
                '.wt-sys-grid { display: grid; grid-template-columns: minmax(0, 1.24fr) minmax(0, 1fr); grid-gap: 0 8px; height: 668px; }',
                '.wt-sys-right-col { display: flex; flex-direction: column; justify-content: space-between; height: 668px; min-width: 0; }',
                '.wt-sys-lru-hdr {',
                '  display: grid; grid-template-columns: minmax(0, 1.12fr) 48px minmax(0, 1.22fr) minmax(0, 0.78fr); font-size: 13px; color: #cfd6e0;',
                '  border-bottom: 1px solid rgb(120, 126, 136); padding: 0 6px 4px 6px; margin-bottom: 4px;',
                '}',
                '.wt-sys-lru-hdr > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
                '.wt-sys-lru-row {',
                '  display: grid; grid-template-columns: minmax(0, 1.12fr) 48px minmax(0, 1.22fr) minmax(0, 0.78fr); align-items: center;',
                '  height: 31px; padding: 0 6px; font-size: 16px; color: whitesmoke;',
                '}',
                '.wt-sys-lru-row > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
                '.wt-sys-lru-row > span:first-child { color: #c8d0dc; font-size: 15px; }',
                '.wt-sys-lru-row.wt-selected { background: cyan; color: #000 !important; font-weight: bold; }',
                '.wt-sys-lru-row.wt-selected > span { color: #000 !important; }',
                '.wt-sys-ok { color: #28e038 !important; font-weight: bold; font-size: 18px; text-align: center; }',
                '.wt-sys-fail { color: #ff3b3b !important; font-weight: bold; font-size: 18px; text-align: center; }',
                '.wt-sys-lru-row.wt-selected .wt-sys-ok { color: #006b12 !important; }',
                '.wt-sys-db-item { padding: 4px 6px; border-bottom: 1px solid rgba(110,118,130,0.35); }',
                '.wt-sys-db-item.wt-selected { background: rgba(0, 255, 255, 0.22); outline: 1px solid cyan; }',
                '.wt-sys-db-title { font-size: 15px; color: white; font-weight: bold; margin-bottom: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
                '.wt-sys-db-sub { display: flex; justify-content: space-between; gap: 6px; font-size: 14px; color: #b8c0cc; height: 20px; align-items: center; }',
                '.wt-sys-db-sub > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
                '.wt-sys-db-sub > span:last-child { color: whitesmoke; }',
                /* Compact responsive adjustments for aircraft with double-column EIS strips (e.g. FSR500, Baron G58, DA62) */
                '.wt-aux-fullpage.wt-aux-compact { padding: 6px 6px 6px 6px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-gps-top-grid { grid-gap: 0 6px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-sys-grid { grid-gap: 0 6px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-aux-gbox-title { font-size: 12.5px; left: 10px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-aux-gbox-body { padding: 8px 7px 6px 7px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-gps-northup { font-size: 11px; padding: 1px 4px; right: 5px; top: 5px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-gps-kv { font-size: 13.5px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-gps-kv > span:first-child { font-size: 12px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-gps-raim-btn { min-width: 0; padding: 3px 10px; font-size: 13.5px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-gps-raim-status { font-size: 13.5px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-gps-sbas-row { font-size: 15px; padding: 0 4px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-sys-lru-hdr { font-size: 11.5px; padding: 0 4px 4px 4px; grid-template-columns: minmax(0, 1.10fr) 42px minmax(0, 1.22fr) minmax(0, 0.76fr); }',
                '.wt-aux-fullpage.wt-aux-compact .wt-sys-lru-row { font-size: 13.5px; padding: 0 4px; grid-template-columns: minmax(0, 1.10fr) 42px minmax(0, 1.22fr) minmax(0, 0.76fr); }',
                '.wt-aux-fullpage.wt-aux-compact .wt-sys-lru-row > span:first-child { font-size: 13px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-sys-ok, .wt-aux-fullpage.wt-aux-compact .wt-sys-fail { font-size: 16px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-sys-db-title { font-size: 13px; }',
                '.wt-aux-fullpage.wt-aux-compact .wt-sys-db-sub { font-size: 12px; }'
            ].join('\n');
            document.head.appendChild(st);
        }
        if (!customModalState.domRoot && document.body) {
            const root = document.createElement('div');
            root.className = 'wt-fms-modal';
            root.style.display = 'none';
            document.body.appendChild(root);
            customModalState.domRoot = root;
        }
        return customModalState.domRoot;
    }

    function renderCustomModalDom() {
        const root = ensureCustomModalDom();
        if (!root) return;
        if (!customModalState.isOpen) {
            root.style.display = 'none';
            return;
        }
        root.style.display = 'block';
        while (root.firstChild) root.removeChild(root.firstChild);

        const titleEl = document.createElement('div');
        titleEl.className = 'wt-fms-modal-title';
        titleEl.textContent = customModalState.title;
        root.appendChild(titleEl);

        const boxEl = document.createElement('div');
        boxEl.className = 'wt-fms-modal-box';
        for (let i = 0; i < customModalState.fields.length; i++) {
            const f = customModalState.fields[i];
            const row = document.createElement('div');
            row.className = 'wt-fms-modal-row';
            const lbl = document.createElement('span');
            lbl.className = 'wt-fms-modal-label';
            lbl.textContent = typeof f.getLabel === 'function' ? f.getLabel() : f.label;
            const val = document.createElement('span');
            val.className = 'wt-fms-modal-val' + (i === customModalState.focusedField ? ' wt-focus' : '');
            val.textContent = f.getValueText();
            row.appendChild(lbl);
            row.appendChild(val);
            boxEl.appendChild(row);
        }
        root.appendChild(boxEl);

        const ftr = document.createElement('div');
        ftr.className = 'wt-fms-modal-footer';
        ftr.textContent = customModalState.footerText;
        root.appendChild(ftr);

        try {
            if (typeof root.getBoundingClientRect === 'function') {
                const mr = root.getBoundingClientRect();
                const mok = (mr.width >= 280 && mr.top >= 40 && mr.bottom <= 740 && mr.right <= 1025) ? 1 : 0;
                safeSetSimVar('L:CT182T_DBG_MODAL_RECT_OK', 'Number', mok);
            }
        } catch (e) {}
    }

    function openCustomModal(config) {
        customModalState.isOpen = true;
        customModalState.title = config.title || '';
        customModalState.fields = config.fields || [];
        customModalState.focusedField = config.initialField || 0;
        customModalState.footerText = config.footerText || 'Press "ENT" to accept  •  "CLR" to cancel';
        customModalState.onAccept = config.onAccept || null;
        safeSetSimVar('L:CT182T_DBG_MODAL_OPEN', 'Number', 1);
        renderCustomModalDom();
    }

    function closeCustomModal() {
        customModalState.isOpen = false;
        customModalState.onAccept = null;
        safeSetSimVar('L:CT182T_DBG_MODAL_OPEN', 'Number', 0);
        renderCustomModalDom();
    }

    function handleCustomModalInteraction(evt, FmsHEvent) {
        if (!customModalState.isOpen || !FmsHEvent) {
            return false;
        }
        const fields = customModalState.fields;
        const cur = fields[customModalState.focusedField];
        if (evt === FmsHEvent.LOWER_INC) {
            if (customModalState.focusedField < fields.length - 1) {
                customModalState.focusedField++;
                renderCustomModalDom();
            }
            return true;
        }
        if (evt === FmsHEvent.LOWER_DEC) {
            if (customModalState.focusedField > 0) {
                customModalState.focusedField--;
                renderCustomModalDom();
            }
            return true;
        }
        if (evt === FmsHEvent.UPPER_INC) {
            if (cur && typeof cur.onSmallKnob === 'function') {
                cur.onSmallKnob(1);
                renderCustomModalDom();
            }
            return true;
        }
        if (evt === FmsHEvent.UPPER_DEC) {
            if (cur && typeof cur.onSmallKnob === 'function') {
                cur.onSmallKnob(-1);
                renderCustomModalDom();
            }
            return true;
        }
        if (evt === FmsHEvent.CLR) {
            if (cur && typeof cur.onClr === 'function' && cur.onClr()) {
                renderCustomModalDom();
                return true;
            }
            closeCustomModal();
            return true;
        }
        if (evt === FmsHEvent.UPPER_PUSH) {
            closeCustomModal();
            return true;
        }
        if (evt === FmsHEvent.ENT) {
            const cb = customModalState.onAccept;
            closeCustomModal();
            if (typeof cb === 'function') {
                cb();
            }
            return true;
        }
        return false;
    }

    // --- Modal Launchers for ATK Offset (#4), User WPT (#11), Temp Comp (#15), Closest Point (#16) ---
    function openAtkOffsetDialog() {
        const target = getSelectedOrDestinationTargetForAtk();
        if (!target) return;
        const refIdent = sdk.ICAO.getIdent(target.fixIcao).trim();
        let distNm = -5.0;
        let altFeet = 0; // 0 = unset
        openCustomModal({
            title: 'Create ATK Offset (' + refIdent + ')',
            fields: [
                {
                    label: 'Reference WPT',
                    getValueText: function () { return refIdent; }
                },
                {
                    label: 'Along-Track Offset',
                    getValueText: function () { return (distNm >= 0 ? '+' : '') + distNm.toFixed(1) + ' NM'; },
                    onSmallKnob: function (dir) {
                        distNm = Math.max(-99, Math.min(99, distNm + dir * 1.0));
                        if (Math.abs(distNm) < 0.5) distNm = dir > 0 ? 1.0 : -1.0;
                    }
                },
                {
                    label: 'VNV Target Alt',
                    getValueText: function () { return altFeet > 0 ? (altFeet + ' FT') : '----- FT'; },
                    onSmallKnob: function (dir) {
                        if (altFeet <= 0) {
                            let curAlt = 2000;
                            try {
                                const ia = Number(SimVar.GetSimVarValue('INDICATED ALTITUDE', 'feet'));
                                if (!isNaN(ia) && ia > 200) curAlt = Math.max(500, Math.round(ia / 500) * 500);
                            } catch (e) {}
                            altFeet = curAlt;
                        } else {
                            altFeet = Math.max(100, Math.min(45000, altFeet + dir * 100));
                        }
                    },
                    onClr: function () {
                        if (altFeet > 0) { altFeet = 0; return true; }
                        return false;
                    }
                }
            ],
            initialField: 1,
            onAccept: function () {
                createAndInsertAtkOffsetWaypoint(target, distNm, altFeet > 0 ? altFeet : undefined);
            }
        });
    }

    function openCreateUserWaypointDialog() {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        const existing = loadStoredUserWaypoints();
        const nextNum = String(existing.length + 1).padStart(2, '0');
        let identArr = ('USR' + nextNum + ' ').substr(0, 5).trim().split('');
        while (identArr.length < 5) identArr.push('0');
        let charIdx = 3;
        const ppos = getPlaneCoordinates() || { lat: 47.906, lon: -122.281 };
        let mode = 0; // 0 = PPOS / LatLon, 1 = RAD / DIS from nearest/FPL ref
        let refEntry = null;
        for (const v of facilityDirectory.values()) {
            if (v.facType === sdk.FacilityType.VOR || v.facType === sdk.FacilityType.Airport) {
                refEntry = v;
                break;
            }
        }
        let radialDeg = 360;
        let distNm = 5.0;
        let latVal = ppos.lat;
        let lonVal = ppos.lon;

        openCustomModal({
            title: 'Create User Waypoint',
            fields: [
                {
                    label: 'Ident',
                    getLabel: function () { return 'Ident (Char ' + (charIdx + 1) + ')'; },
                    getValueText: function () { return identArr.join(''); },
                    onSmallKnob: function (dir) {
                        const cur = identArr[charIdx] || 'A';
                        const nextPos = (chars.indexOf(cur) + dir + chars.length) % chars.length;
                        identArr[charIdx] = chars[nextPos];
                    },
                    onClr: function () {
                        return false; // Let CLR close/cancel the modal cleanly
                    }
                },
                {
                    label: 'Ident Char Pos',
                    getValueText: function () { return 'Char ' + (charIdx + 1) + ' (' + (identArr[charIdx] || 'A') + ')'; },
                    onSmallKnob: function (dir) {
                        charIdx = (charIdx + dir + identArr.length) % identArr.length;
                    }
                },
                {
                    label: 'Type',
                    getValueText: function () { return mode === 0 ? 'PPOS / LAT-LON' : ('RAD/DIS (' + (refEntry ? refEntry.ident : 'PPOS') + ')'); },
                    onSmallKnob: function () { mode = mode === 0 ? 1 : 0; }
                },
                {
                    label: 'Brg / Lat \u0394',
                    getValueText: function () { return mode === 0 ? latVal.toFixed(4) + '\u00B0' : (String(radialDeg).padStart(3, '0') + '\u00B0M'); },
                    onSmallKnob: function (dir) {
                        if (mode === 0) latVal = Math.max(-89.9, Math.min(89.9, latVal + dir * 0.01));
                        else { radialDeg = ((radialDeg - 1 + dir + 360) % 360) + 1; }
                    }
                },
                {
                    label: 'Dis / Lon \u0394',
                    getValueText: function () { return mode === 0 ? lonVal.toFixed(4) + '\u00B0' : (distNm.toFixed(1) + ' NM'); },
                    onSmallKnob: function (dir) {
                        if (mode === 0) lonVal = Math.max(-179.9, Math.min(179.9, lonVal + dir * 0.01));
                        else distNm = Math.max(0.5, Math.min(199.0, distNm + dir * 0.5));
                    }
                }
            ],
            initialField: 0,
            footerText: 'Small Knob: Edit \u2022 ENT: Save WPT \u2022 CLR: Cancel',
            onAccept: function () {
                let finalLat = latVal;
                let finalLon = lonVal;
                if (mode === 1 && refEntry && !isNaN(refEntry.lat)) {
                    const trueRad = magneticBearingToTrue(radialDeg, refEntry.lat, refEntry.lon);
                    const pt = offsetLatLonByBearingDist(refEntry.lat, refEntry.lon, trueRad, distNm);
                    finalLat = pt.lat;
                    finalLon = pt.lon;
                }
                addPersistedUserWaypoint(identArr.join('').trim(), finalLat, finalLon, 'USER WAYPOINT');
            }
        });
    }

    function openTempCompDialog() {
        let oatC = -10;
        try {
            const amb = Number(SimVar.GetSimVarValue('AMBIENT TEMPERATURE', 'celsius'));
            if (!isNaN(amb)) oatC = Math.round(amb);
        } catch (e) {}
        let fieldElevFt = 200;
        if (submenuFms && submenuFms.hasPrimaryFlightPlan()) {
            const plan = submenuFms.getPrimaryFlightPlan();
            if (plan.destinationAirport && facilityDirectory.has(plan.destinationAirport)) {
                const df = facilityDirectory.get(plan.destinationAirport);
                if (df && df.runways && df.runways.length > 0 && typeof df.runways[0].elevation === 'number') {
                    fieldElevFt = Math.round(df.runways[0].elevation * 3.28084);
                }
            }
        }
        const computeCompAlt = function (rawAltFt) {
            const hAbove = Math.max(0, rawAltFt - fieldElevFt);
            const isaTemp = 15 - 0.00198 * fieldElevFt;
            if (oatC >= isaTemp) return rawAltFt;
            // ICAO Doc 8168 Cold Temp Correction formula
            const delta = hAbove * ((15 - oatC) / (273 + oatC - 0.5 * 0.00198 * (rawAltFt + fieldElevFt)) - 0.00198 * hAbove / 288);
            const simpleIcao = hAbove * ((isaTemp - oatC) / (273 + oatC));
            const corr = Math.max(0, isFinite(delta) ? delta : simpleIcao);
            return Math.ceil((rawAltFt + corr) / 10) * 10;
        };

        openCustomModal({
            title: 'Temperature Compensation',
            fields: [
                {
                    label: 'Dest Airport Temp',
                    getValueText: function () { return (oatC >= 0 ? '+' : '') + oatC + ' \u00B0C'; },
                    onSmallKnob: function (dir) { oatC = Math.max(-55, Math.min(30, oatC + dir)); }
                },
                {
                    label: 'Airport Elev',
                    getValueText: function () { return fieldElevFt + ' FT'; },
                    onSmallKnob: function (dir) { fieldElevFt = Math.max(0, Math.min(14000, fieldElevFt + dir * 50)); }
                },
                {
                    label: 'FAF \u2192 Comp',
                    getLabel: function () { return Math.round(fieldElevFt + 1800) + ' FT \u2192 Comp'; },
                    getValueText: function () { return computeCompAlt(fieldElevFt + 1800) + ' FT'; }
                }
            ],
            initialField: 0,
            footerText: 'ENT: Apply Cold-Temp Comp to Approach',
            onAccept: function () {
                if (!submenuFms || !submenuFms.hasPrimaryFlightPlan()) return;
                const plan = submenuFms.getPrimaryFlightPlan();
                const unusedDesc = (sdk.AltitudeRestrictionType && sdk.AltitudeRestrictionType.Unused !== undefined)
                    ? sdk.AltitudeRestrictionType.Unused
                    : 0;
                const missedFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.MissedApproach !== undefined)
                    ? sdk.LegDefinitionFlags.MissedApproach
                    : 2;
                for (const seg of plan.segmentsOfType(sdk.FlightPlanSegmentType.Approach)) {
                    for (let i = 0; i < seg.legs.length; i++) {
                        const ld = seg.legs[i];
                        if (!ld || !ld.leg) continue;
                        if (((Number(ld.flags) || 0) & missedFlag) !== 0) continue;
                        if (ld.leg.altDesc === unusedDesc || ld.leg.altDesc === undefined) continue;
                        if (typeof ld.leg.fixIcao === 'string' && ld.leg.fixIcao.charAt(0) === 'R') continue;
                        if (ld.leg.altitude1 > 0) {
                            const rawFt = Math.round(ld.leg.altitude1 * 3.28084);
                            const compFt = computeCompAlt(rawFt);
                            if (compFt > rawFt && typeof submenuFms.setUserConstraint === 'function') {
                                submenuFms.setUserConstraint(seg.segmentIndex, i, compFt);
                            }
                        }
                    }
                }
            }
        });
    }

    function openClosestPointOfFplDialog() {
        const candidates = Array.from(facilityDirectory.values()).filter(function (f) { return !isNaN(f.lat) && !isNaN(f.lon); });
        if (candidates.length === 0) return;
        let selIdx = 0;
        const computeClosest = function () {
            const ref = candidates[selIdx];
            if (!ref || !submenuFms || !submenuFms.hasPrimaryFlightPlan()) {
                return { brg: '---', dis: '--.- NM' };
            }
            const plan = submenuFms.getPrimaryFlightPlan();
            let bestDistNm = Infinity;
            let bestBrg = 0;
            for (const ld of plan.legs()) {
                if (ld && ld.calculated && typeof ld.calculated.endLat === 'number' && !isNaN(ld.calculated.endLat)) {
                    const dNm = computeDistanceRad(ref.lat, ref.lon, ld.calculated.endLat, ld.calculated.endLon) * (180 / Math.PI) * 60;
                    if (dNm < bestDistNm) {
                        bestDistNm = dNm;
                        const trueBrg = computeBearingDegTrue(ref.lat, ref.lon, ld.calculated.endLat, ld.calculated.endLon);
                        bestBrg = Math.round(trueBearingToMagnetic(trueBrg, ref.lat, ref.lon)) % 360;
                    }
                }
            }
            if (!isFinite(bestDistNm)) return { brg: '---', dis: '--.- NM' };
            return { brg: String(bestBrg === 0 ? 360 : bestBrg).padStart(3, '0') + '\u00B0', dis: bestDistNm.toFixed(1) + ' NM' };
        };

        openCustomModal({
            title: 'Closest Point Of FPL',
            fields: [
                {
                    label: 'Reference WPT',
                    getValueText: function () { return candidates[selIdx] ? candidates[selIdx].ident : '----'; },
                    onSmallKnob: function (dir) { selIdx = (selIdx + dir + candidates.length) % candidates.length; }
                },
                {
                    label: 'Bearing To FPL',
                    getValueText: function () { return computeClosest().brg; }
                },
                {
                    label: 'Min Distance',
                    getValueText: function () { return computeClosest().dis; }
                }
            ],
            initialField: 0,
            footerText: 'Small Knob: Select Reference WPT • ENT/CLR: Close'
        });
    }

    function enhanceMediumMenuItems(it) {
        if (!it || !it.id) return;
        if (it.id === 'create-atk') {
            it.isEnabled = !!getSelectedOrDestinationTargetForAtk();
            it.action = function () { openAtkOffsetDialog(); };
        } else if (it.id === 'store-fpln') {
            it.isEnabled = !!(submenuFms && submenuFms.hasPrimaryFlightPlan && submenuFms.hasPrimaryFlightPlan() && (submenuFms.getPrimaryFlightPlan().length > 0 || submenuFms.getPrimaryFlightPlan().originAirport));
            it.action = function () {
                const rec = storeCurrentPrimaryFlightPlan();
                if (rec && submenuViewService) {
                    submenuViewService.open('MessageDialog', true).setInput({ inputString: 'Stored Flight Plan: ' + rec.title });
                }
            };
        } else if (it.id === 'usr-wpt') {
            it.isEnabled = true;
            it.action = function () { openCreateUserWaypointDialog(); };
        } else if (it.id === 'temp-comp') {
            it.isEnabled = !!(submenuFms && submenuFms.hasPrimaryFlightPlan && submenuFms.hasPrimaryFlightPlan());
            it.action = function () { openTempCompDialog(); };
        } else if (it.id === 'closest-point') {
            it.isEnabled = facilityDirectory.size > 0 || !!(submenuFms && submenuFms.hasPrimaryFlightPlan && submenuFms.hasPrimaryFlightPlan() && submenuFms.getPrimaryFlightPlan().length > 0);
            it.action = function () { openClosestPointOfFplDialog(); };
        }
    }

    // --- Item #9: MFD Wide / Narrow FPL View & CUM / Leg-Leg ---
    let mfdWideFplEnabled = false;
    let mfdWideCumMode = false;
    let mfdFplPageInstance = null;
    let mfdFplDetailsInstance = null;
    const mfdScrollBars = [];
    let wideFplTickTimer = null;

    function refreshMfdScrollBars() {
        for (let i = 0; i < mfdScrollBars.length; i++) {
            const sb = mfdScrollBars[i];
            if (sb && typeof sb.adjustScrollbarDimensions === 'function') {
                try {
                    sb.currentScrollHeight = -1;
                    sb.adjustScrollbarDimensions();
                } catch (e) {}
            }
        }
    }

    function ensureWideFplHeaders(detailsInst) {
        if (!detailsInst || !detailsInst.fplDetailsContainer || !detailsInst.fplDetailsContainer.instance) return;
        const rootEl = detailsInst.fplDetailsContainer.instance;
        const disHdr = rootEl.querySelector('#dis');
        if (!disHdr || !disHdr.parentElement) return;
        if (!disHdr.querySelector('.wt-cum-sup')) {
            const sup = document.createElement('span');
            sup.className = 'wt-cum-sup';
            sup.textContent = 'CUM';
            disHdr.insertBefore(sup, disHdr.firstChild);
        }
        const hdrRow = disHdr.parentElement;
        if (!hdrRow.querySelector('#wt-hdr-fuel')) {
            const fEl = document.createElement('span');
            fEl.id = 'wt-hdr-fuel';
            fEl.className = 'smallText white wt-wide-hdr-cell wt-hdr-stacked';
            fEl.innerHTML = '<span>FUEL</span><span>REM</span>';
            hdrRow.appendChild(fEl);

            const eteEl = document.createElement('span');
            eteEl.id = 'wt-hdr-ete';
            eteEl.className = 'smallText white wt-wide-hdr-cell';
            eteEl.innerHTML = '<span class="wt-cum-sup">CUM</span>ETE';
            hdrRow.appendChild(eteEl);

            const etaEl = document.createElement('span');
            etaEl.id = 'wt-hdr-eta';
            etaEl.className = 'smallText white wt-wide-hdr-cell';
            etaEl.textContent = 'ETA';
            hdrRow.appendChild(etaEl);

            const brgEl = document.createElement('span');
            brgEl.id = 'wt-hdr-brg';
            brgEl.className = 'smallText white wt-wide-hdr-cell';
            brgEl.textContent = 'BRG';
            hdrRow.appendChild(brgEl);
        }
    }

    function formatGarminEte(sec) {
        if (!isFinite(sec) || sec < 0 || sec >= 359940) return '__:__';
        if (sec < 3600) {
            const mm = Math.floor(sec / 60);
            const ss = Math.floor(sec % 60);
            return String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
        }
        const hh = Math.floor(sec / 3600);
        const mm = Math.floor((sec % 3600) / 60);
        return String(hh).padStart(2, '0') + '+' + String(mm).padStart(2, '0');
    }

    function formatGarminEta(cumSec) {
        if (!isFinite(cumSec) || cumSec < 0 || cumSec >= 359940) return '__:__';
        let useUtc = true;
        let is12Hr = false;
        let offsetMs = 0;
        const gsdk = window.garminsdk;
        try {
            if (gsdk && gsdk.DateTimeUserSettings && submenuBus) {
                const dtMgr = gsdk.DateTimeUserSettings.getManager(submenuBus);
                const fmt = dtMgr.getSetting('dateTimeFormat').value;
                const FMode = gsdk.DateTimeFormatSettingMode || {};
                if (fmt === FMode.Local24) {
                    useUtc = false;
                } else if (fmt === FMode.Local12) {
                    useUtc = false;
                    is12Hr = true;
                }
                offsetMs = Number(dtMgr.getSetting('dateTimeLocalOffset').value) || 0;
            }
        } catch (e) {}

        let baseSec = 0;
        try {
            if (typeof SimVar !== 'undefined') {
                if (useUtc) {
                    baseSec = Number(SimVar.GetSimVarValue('E:ZULU TIME', 'seconds')) || 0;
                } else if (offsetMs !== 0) {
                    baseSec = (Number(SimVar.GetSimVarValue('E:ZULU TIME', 'seconds')) || 0) + (offsetMs / 1000);
                } else {
                    baseSec = Number(SimVar.GetSimVarValue('E:LOCAL TIME', 'seconds')) || 0;
                }
            }
        } catch (e) {}

        let totalMin = Math.floor((((baseSec + cumSec) % 86400) + 86400) % 86400 / 60);
        let hh = Math.floor(totalMin / 60) % 24;
        const mm = totalMin % 60;
        if (is12Hr) {
            hh = hh % 12;
            if (hh === 0) hh = 12;
        }
        const suffix = useUtc ? 'UTC' : 'LCL';
        return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + '<span class="smallText">' + suffix + '</span>';
    }

    function getLegDistanceMeters(sec, legInfo) {
        if (!legInfo || !legInfo.legDefinition) return 0;
        const ld = legInfo.legDefinition;
        if (legInfo.isActive && sec && typeof sec.getActiveLegDistance === 'function') {
            const actM = Number(sec.getActiveLegDistance()) || 0;
            if (actM > 0.1) return actM;
        }
        if (legInfo.isAirwayExitFix && legInfo.isCollapsed) {
            return Number(legInfo.airwayDistance) || 0;
        }
        if (isHoldLegType(ld.leg.type)) {
            const fp = ld.calculated && ld.calculated.flightPath;
            if (fp && fp.length > 0) {
                return Number(fp[fp.length - 1].distance) || 0;
            }
            return 0;
        }
        return (ld.calculated && ld.calculated.distance) ? Number(ld.calculated.distance) : 0;
    }

    function ensureFixWideCells(fixEl) {
        if (!fixEl) return null;
        let cells = fixEl._wtWideCells;
        if (!cells) {
            const fuel = document.createElement('div');
            fuel.className = 'wt-wide-cell wt-wide-fuel';
            const ete = document.createElement('div');
            ete.className = 'wt-wide-cell wt-wide-ete';
            const eta = document.createElement('div');
            eta.className = 'wt-wide-cell wt-wide-eta';
            const brg = document.createElement('div');
            brg.className = 'wt-wide-cell wt-wide-brg';
            fixEl.appendChild(fuel);
            fixEl.appendChild(ete);
            fixEl.appendChild(eta);
            fixEl.appendChild(brg);
            cells = { fuel: fuel, ete: ete, eta: eta, brg: brg };
            fixEl._wtWideCells = cells;
        }
        return cells;
    }

    function refreshWideFplPanel() {
        if (!isMfdContext || typeof document === 'undefined') return;
        ensureCustomModalDom();

        if (mfdFplPageInstance && mfdFplPageInstance.viewContainerRef && mfdFplPageInstance.viewContainerRef.instance) {
            const pageEl = mfdFplPageInstance.viewContainerRef.instance;
            pageEl.classList.toggle('wt-fpl-wide-mode', !!mfdWideFplEnabled);
            pageEl.classList.toggle('wt-fpl-cum-mode', !!mfdWideCumMode);
            let pageWidth = 0;
            let isCompact = false;
            try {
                const pr = typeof pageEl.getBoundingClientRect === 'function' ? pageEl.getBoundingClientRect() : null;
                pageWidth = (pr && pr.width > 0) ? Math.round(pr.width) : 0;
                isCompact = !!(mfdWideFplEnabled && pageWidth >= 600 && pageWidth < 820);
                pageEl.classList.toggle('wt-fpl-wide-compact', isCompact);
            } catch (e) {}

            if (mfdFplPageInstance.compiledMap && mfdFplPageInstance.compiledMap.context) {
                let targetW = 440;
                try {
                    const mapEl = typeof pageEl.querySelector === 'function' ? pageEl.querySelector('.mfd-fplmap') : null;
                    const mr = (mapEl && typeof mapEl.getBoundingClientRect === 'function') ? mapEl.getBoundingClientRect() : null;
                    if (isCompact) {
                        targetW = (mr && mr.width >= 260) ? Math.round(mr.width) : Math.max(280, Math.round(pageWidth * 0.5));
                    } else if (mfdWideFplEnabled && mr && mr.width >= 260) {
                        targetW = Math.round(mr.width);
                    } else if (!mfdWideFplEnabled && mr && mr.width >= 260 && mr.width < 440) {
                        targetW = Math.round(mr.width);
                    }
                } catch (e) {}
                const targetH = mfdWideFplEnabled ? 342 : 734;
                const mapSizeKey = (mfdWideFplEnabled ? 'W' : 'N') + ':' + targetW + 'x' + targetH;
                if (mfdFplPageInstance._wtAppliedWideMapKey !== mapSizeKey) {
                    mfdFplPageInstance._wtAppliedWideMapKey = mapSizeKey;
                    mfdFplPageInstance._wtAppliedWideMap = mfdWideFplEnabled;
                    try {
                        const ctx = mfdFplPageInstance.compiledMap.context;
                        const targetTopDz = mfdWideFplEnabled ? 0 : 56;
                        if (ctx.deadZone && typeof ctx.deadZone.set === 'function') {
                            const curDz = typeof ctx.deadZone.get === 'function' ? ctx.deadZone.get() : null;
                            if (!curDz || curDz[0] !== 0 || curDz[1] !== targetTopDz || curDz[2] !== 0 || curDz[3] !== 0) {
                                ctx.deadZone.set(0, targetTopDz, 0, 0);
                            }
                        }
                        if (ctx.projectedSize && typeof ctx.projectedSize.set === 'function') {
                            const curSz = typeof ctx.projectedSize.get === 'function' ? ctx.projectedSize.get() : null;
                            if (!curSz || curSz[0] !== targetW || curSz[1] !== targetH) {
                                ctx.projectedSize.set(new Float64Array([targetW, targetH]));
                            }
                        }
                    } catch (e) {}
                    setTimeout(function () {
                        refreshMfdScrollBars();
                        try {
                            if (mfdFplPageInstance && mfdFplPageInstance.fplRef && mfdFplPageInstance.fplRef.instance) {
                                mfdFplPageInstance.fplRef.instance.scrollToActiveLeg(false);
                            }
                        } catch (e) {}
                    }, 30);
                }
            }
        }

        if (!mfdFplDetailsInstance) return;
        ensureWideFplHeaders(mfdFplDetailsInstance);

        if (submenuViewService && submenuViewService.openPageKey.get() !== 'FPLPage') {
            return;
        }

        const secList = mfdFplDetailsInstance.sectionListRef && mfdFplDetailsInstance.sectionListRef.instance;
        if (!secList || typeof secList.getChildInstance !== 'function') return;

        let pposLat = NaN;
        let pposLon = NaN;
        let gsKts = 0;
        let ffGph = 0;
        let fuelNowGal = 0;
        let magVarDeg = 0;
        try {
            if (typeof SimVar !== 'undefined') {
                pposLat = Number(SimVar.GetSimVarValue('PLANE LATITUDE', 'degrees'));
                pposLon = Number(SimVar.GetSimVarValue('PLANE LONGITUDE', 'degrees'));
                gsKts = Number(SimVar.GetSimVarValue('GPS GROUND SPEED', 'knots')) || 0;
                const numEngines = Math.max(1, Math.round(Number(SimVar.GetSimVarValue('NUMBER OF ENGINES', 'Number')) || 1));
                ffGph = 0;
                for (let eIdx = 1; eIdx <= numEngines; eIdx++) {
                    ffGph += Number(SimVar.GetSimVarValue('ENG FUEL FLOW GPH:' + eIdx, 'gallons per hour')) || 0;
                }
                const rawFuel = Number(SimVar.GetSimVarValue('FUEL TOTAL QUANTITY', 'gallons')) || 0;
                const wtRem = Number(SimVar.GetSimVarValue('L:WT1000_Fuel_GalRemaining', 'gallons'));
                fuelNowGal = (!isNaN(wtRem) && (wtRem > 0.05 || rawFuel <= 0.5)) ? wtRem : rawFuel;
                magVarDeg = Number(SimVar.GetSimVarValue('MAGVAR', 'degrees')) || 0;
            }
        } catch (e) {}

        let anyActive = false;
        for (let s = 0; s < secList.length; s++) {
            const sec = secList.getChildInstance(s);
            const legList = sec && sec.getListRef && sec.getListRef().instance;
            if (!legList) continue;
            for (let l = 0; l < legList.length; l++) {
                const fc = legList.getChildInstance(l);
                const li = fc && fc.props && fc.props.data && fc.props.data.get();
                if (li && li.isActive) {
                    anyActive = true;
                    break;
                }
            }
            if (anyActive) break;
        }

        let accumulating = false;
        let cumMeters = 0;
        let rowOrderIdx = 0;
        let firstActiveCells = null;
        let firstActiveFixEl = null;

        for (let s = 0; s < secList.length; s++) {
            const sec = secList.getChildInstance(s);
            const legList = sec && sec.getListRef && sec.getListRef().instance;
            if (!legList) continue;
            for (let l = 0; l < legList.length; l++) {
                const fixComp = legList.getChildInstance(l);
                if (!fixComp || !fixComp.props || !fixComp.props.data) continue;
                const legInfo = fixComp.props.data.get();
                const fixEl = fixComp.fixEl && fixComp.fixEl.instance;
                if (!legInfo || !legInfo.legDefinition || !fixEl) continue;

                const ld = legInfo.legDefinition;
                const dtoFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.DirectTo !== undefined)
                    ? sdk.LegDefinitionFlags.DirectTo
                    : 1;
                if ((legInfo.isCollapsed && !legInfo.isAirwayExitFix) || (((Number(ld.flags) || 0) & dtoFlag) !== 0)) {
                    continue;
                }
                const legMeters = getLegDistanceMeters(sec, legInfo);
                const isPassedOrOrigin = !!legInfo.legIsBehind
                    || (!legInfo.isActive && !accumulating && (anyActive || (rowOrderIdx === 0 && legMeters < 0.1)));

                if (!isPassedOrOrigin) {
                    accumulating = true;
                }

                const rowCumMeters = isPassedOrOrigin ? -1 : (cumMeters + legMeters);
                if (!isPassedOrOrigin && !isHoldLegType(ld.leg.type)) {
                    cumMeters += legMeters;
                }

                fixComp._wtCumMeters = rowCumMeters;
                if (!fixComp._wtOrigSetDistance && typeof fixComp.setDistance === 'function') {
                    fixComp._wtOrigSetDistance = fixComp.setDistance;
                    fixComp.setDistance = function (legArg) {
                        if (mfdWideCumMode && typeof this._wtCumMeters === 'number') {
                            this._distance.set(this._wtCumMeters);
                        } else {
                            this._wtOrigSetDistance.call(this, legArg);
                        }
                    };
                }
                if (mfdWideCumMode || fixComp._wtWasCumMode) {
                    fixComp._wtWasCumMode = mfdWideCumMode;
                    fixComp.setDistance(legInfo);
                }

                const cells = ensureFixWideCells(fixEl);
                if (cells) {
                    if (isPassedOrOrigin) {
                        cells.fuel.innerHTML = '';
                        cells.ete.innerHTML = '';
                        cells.eta.innerHTML = '';
                        cells.brg.innerHTML = '';
                    } else {
                        // BRG from present position to waypoint
                        let wptLat = (ld.calculated && typeof ld.calculated.endLat === 'number') ? ld.calculated.endLat : NaN;
                        let wptLon = (ld.calculated && typeof ld.calculated.endLon === 'number') ? ld.calculated.endLon : NaN;
                        if ((isNaN(wptLat) || isNaN(wptLon)) && ld.leg && ld.leg.fixIcao) {
                            const dirEntry = facilityDirectory.get(ld.leg.fixIcao);
                            if (dirEntry) {
                                wptLat = dirEntry.lat;
                                wptLon = dirEntry.lon;
                            }
                        }
                        if (!isNaN(pposLat) && !isNaN(pposLon) && !isNaN(wptLat) && !isNaN(wptLon)) {
                            const trueBrg = computeBearingDegTrue(pposLat, pposLon, wptLat, wptLon);
                            const magBrg = (sdk && sdk.MagVar && typeof sdk.MagVar.trueToMagnetic === 'function')
                                ? sdk.MagVar.trueToMagnetic(trueBrg, pposLat, pposLon)
                                : ((trueBrg - magVarDeg + 360) % 360);
                            let brgInt = Math.round(magBrg) % 360;
                            if (brgInt <= 0) brgInt = 360;
                            cells.brg.innerHTML = String(brgInt).padStart(3, '0') + '\u00B0';
                        } else {
                            cells.brg.innerHTML = '___\u00B0';
                        }

                        if (gsKts >= 30 && legMeters >= 0.1) {
                            const eteMeters = mfdWideCumMode ? rowCumMeters : legMeters;
                            const eteSec = ((eteMeters / 1852) / gsKts) * 3600;
                            const cumSec = ((rowCumMeters / 1852) / gsKts) * 3600;
                            cells.ete.innerHTML = formatGarminEte(eteSec);
                            cells.eta.innerHTML = formatGarminEta(cumSec);
                            if (ffGph > 0.1) {
                                const remGal = fuelNowGal - (cumSec / 3600) * ffGph;
                                const remStr = Math.abs(remGal) < 100 ? remGal.toFixed(1) : String(Math.round(remGal));
                                cells.fuel.innerHTML = remStr + '<span class="smallText">GAL</span>';
                            } else {
                                cells.fuel.innerHTML = '___<span class="smallText">GAL</span>';
                            }
                        } else {
                            cells.fuel.innerHTML = '___<span class="smallText">GAL</span>';
                            cells.ete.innerHTML = '__:__';
                            cells.eta.innerHTML = '__:__';
                        }

                        if (!firstActiveCells) {
                            firstActiveCells = cells;
                            firstActiveFixEl = fixEl;
                        }
                    }
                }
                rowOrderIdx++;
            }
        }

        // Publish DOM bounding-box telemetry for live SimConnect layout verification
        try {
            if (mfdWideFplEnabled && mfdFplPageInstance && mfdFplPageInstance.viewContainerRef && mfdFplPageInstance.viewContainerRef.instance) {
                const pageEl = mfdFplPageInstance.viewContainerRef.instance;
                const planBox = pageEl.querySelector('.mfd-fpl-plan-box');
                const mapEl = pageEl.querySelector('.mfd-fplmap');
                const fplEl = pageEl.querySelector('.mfd-fpl');
                const vnvBox = fplEl && fplEl.children && fplEl.children[1];
                const wxBox = fplEl && fplEl.children && fplEl.children[2];
                if (planBox && mapEl && vnvBox && typeof planBox.getBoundingClientRect === 'function') {
                    const pr = planBox.getBoundingClientRect();
                    const mr = mapEl.getBoundingClientRect();
                    const vr = vnvBox.getBoundingClientRect();
                    const wr = wxBox ? wxBox.getBoundingClientRect() : vr;
                    safeSetSimVar('L:CT182T_DBG_WIDE_PLAN_TOP', 'Number', Math.round(pr.top));
                    safeSetSimVar('L:CT182T_DBG_WIDE_PLAN_W', 'Number', Math.round(pr.width));
                    safeSetSimVar('L:CT182T_DBG_WIDE_MAP_TOP', 'Number', Math.round(mr.top));
                    safeSetSimVar('L:CT182T_DBG_WIDE_MAP_H', 'Number', Math.round(mr.height));
                    safeSetSimVar('L:CT182T_DBG_WIDE_VNV_LEFT', 'Number', Math.round(vr.left));
                    safeSetSimVar('L:CT182T_DBG_WIDE_VNV_TOP', 'Number', Math.round(vr.top));
                    safeSetSimVar('L:CT182T_DBG_WIDE_WX_BOT', 'Number', Math.round(wr.bottom));
                    if (firstActiveFixEl && firstActiveCells) {
                        const altEl = firstActiveFixEl.querySelector('.mfd-alt-value');
                        const ar = altEl ? altEl.getBoundingClientRect() : null;
                        const fr = firstActiveCells.fuel.getBoundingClientRect();
                        const br = firstActiveCells.brg.getBoundingClientRect();
                        const colsOk = (ar && fr.width > 50 && br.width > 40 && ar.right <= fr.left + 4 && br.right <= pr.right) ? 1 : 0;
                        safeSetSimVar('L:CT182T_DBG_WIDE_COLS_OK', 'Number', colsOk);
                    }
                }
            }
        } catch (e) {}
    }

    function installMediumSoftkeyHooks(menuSys) {
        if (!isMfdContext || !menuSys) return;
        const mfdMod = window.g1000nximfd;
        if (!mfdMod || !mfdMod.SoftKeyMenu) return;

        const fplnMenu = typeof menuSys.getMenu === 'function' ? menuSys.getMenu('fpln-menu') : menuSys.registeredMenus['fpln-menu'];
        if (fplnMenu && typeof fplnMenu.getItem === 'function') {
            // Item #11: Enable 'New WPT' softkey (index 3)
            const newWptItem = fplnMenu.getItem(3);
            if (newWptItem) {
                newWptItem.handler = function () { openCreateUserWaypointDialog(); };
                if (newWptItem.disabled) newWptItem.disabled.set(false);
            }

            // Item #4: Enable 'ATK OFS' softkey (index 8)
            const atkItem = fplnMenu.getItem(8);
            if (atkItem) {
                atkItem.handler = function () { openAtkOffsetDialog(); };
                updateAtkOffsetSoftkeyState(fplnMenu);
            }

            // Item #9: Enable 'View' softkey (index 4) & register 'view-opt'
            const viewMenu = new mfdMod.SoftKeyMenu(menuSys);
            const syncViewIndicators = function () {
                if (viewMenu.getItem(4) && viewMenu.getItem(4).value) viewMenu.getItem(4).value.set(mfdWideFplEnabled);
                if (viewMenu.getItem(5) && viewMenu.getItem(5).value) viewMenu.getItem(5).value.set(!mfdWideFplEnabled);
                if (viewMenu.getItem(7) && viewMenu.getItem(7).value) viewMenu.getItem(7).value.set(!mfdWideCumMode);
                if (viewMenu.getItem(8) && viewMenu.getItem(8).value) viewMenu.getItem(8).value.set(mfdWideCumMode);
                safeSetSimVar('L:CT182T_DBG_WIDE_FPL', 'Number', mfdWideFplEnabled ? 1 : 0);
                safeSetSimVar('L:CT182T_DBG_CUM_FPL', 'Number', mfdWideCumMode ? 1 : 0);
                refreshWideFplPanel();
            };
            viewMenu.addItem(4, 'Wide', function () { mfdWideFplEnabled = true; syncViewIndicators(); }, false);
            viewMenu.addItem(5, 'Narrow', function () { mfdWideFplEnabled = false; syncViewIndicators(); }, true);
            viewMenu.addItem(7, 'Leg-Leg', function () { mfdWideCumMode = false; syncViewIndicators(); }, true);
            viewMenu.addItem(8, 'CUM', function () { mfdWideCumMode = true; syncViewIndicators(); }, false);
            viewMenu.addItem(10, 'Back', function () { menuSys.back(); });
            menuSys.addMenu('view-opt', viewMenu);

            const viewSoftkey = fplnMenu.getItem(4);
            if (viewSoftkey) {
                viewSoftkey.handler = function () { menuSys.pushMenu('view-opt'); };
                if (viewSoftkey.disabled) viewSoftkey.disabled.set(false);
            }
        }
    }

    // --- Item #5 (Direct-To VNV), Item #6 (Name/City Lookup), Item #8 (Map Pointer Snap) ---
    function patchMediumUsabilityUi() {
        patchFacilityLoaderDirectoryHook();
        try {
            const mods = [window.g1000nxipfd, window.g1000nximfd];
            for (let m = 0; m < mods.length; m++) {
                const mod = mods[m];
                if (!mod) continue;

                // Intercept ViewService.routeInteractionEventToViews for custom modal dialogs
                if (mod.ViewService && mod.ViewService.prototype && !mod.ViewService.prototype._wtModalRoutePatched) {
                    mod.ViewService.prototype._wtModalRoutePatched = true;
                    const origRoute = mod.ViewService.prototype.routeInteractionEventToViews;
                    mod.ViewService.prototype.routeInteractionEventToViews = function (evt) {
                        if (customModalState.isOpen) {
                            if (handleCustomModalInteraction(evt, mod.FmsHEvent)) {
                                return true;
                            }
                            closeCustomModal();
                        }
                        return origRoute.apply(this, arguments);
                    };
                }

                // --- Item #6: Facility Name & City Search Controls on WaypointInput ---
                if (mod.UiControl && mod.WaypointInput && mod.WaypointInput.prototype && !mod.WaypointInput.prototype._wtNameCityPatched) {
                    mod.WaypointInput.prototype._wtNameCityPatched = true;
                    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ';

                    class WaypointFieldLookupControl extends mod.UiControl {
                        constructor(props) {
                            super(props);
                            this.wptInput = props.wptInput;
                            this.fieldMode = props.fieldMode; // 'city' | 'name'
                            this.targetEl = props.targetEl;
                            this.query = '';
                            this.charPos = 0;
                            this.matches = [];
                            this.savedIcao = '';
                        }
                        getHighlightElement() {
                            return this.targetEl;
                        }
                        onActivated() {
                            super.onActivated();
                            this.savedIcao = (this.wptInput.props && this.wptInput.props.selectedIcao) ? (this.wptInput.props.selectedIcao.get() || '') : '';
                            this.query = '';
                            this.charPos = 0;
                            this.matches = [];
                            if (this.targetEl) {
                                this.targetEl.classList.add(mod.UiControl.FOCUS_CLASS);
                            }
                        }
                        onDeactivated() {
                            super.onDeactivated();
                            if (this.targetEl && this.getIsFocused()) {
                                this.targetEl.classList.add(mod.UiControl.FOCUS_CLASS);
                            }
                        }
                        applyPrefixQuery() {
                            const prefix = this.query.trim();
                            const dispWpt = this.wptInput && this.wptInput.store && this.wptInput.store.displayWaypoint;
                            const dispSub = dispWpt && (this.fieldMode === 'city' ? dispWpt.city : dispWpt.name);
                            if (dispSub && typeof dispSub.set === 'function') {
                                dispSub.set(prefix.padEnd(12, '_'));
                            }
                            const filter = this.wptInput.props ? this.wptInput.props.filter : undefined;
                            const pos = getPlaneCoordinates();
                            const found = [];
                            for (const entry of facilityDirectory.values()) {
                                if (!matchesSearchFilter(entry.icao, filter)) continue;
                                const hay = this.fieldMode === 'city' ? entry.cityUpper : entry.nameUpper;
                                if (prefix.length > 0 && hay && hay.indexOf(prefix) === 0) {
                                    const d = (pos && !isNaN(entry.lat)) ? computeDistanceRad(pos.lat, pos.lon, entry.lat, entry.lon) : 0;
                                    found.push({ entry: entry, dist: d });
                                }
                            }
                            found.sort(function (a, b) { return a.dist - b.dist; });
                            this.matches = found.map(function (x) { return x.entry; });
                            safeSetSimVar('L:CT182T_DBG_CITY_MATCHES', 'Number', this.matches.length);
                            if (this.matches.length > 0) {
                                previewIcaoInWaypointInput(this.wptInput, this.matches[0].icao);
                                if (dispSub && typeof dispSub.set === 'function') {
                                    const full = this.fieldMode === 'city' ? this.matches[0].city : this.matches[0].name;
                                    dispSub.set(full || prefix);
                                }
                            } else {
                                previewIcaoInWaypointInput(this.wptInput, '');
                                if (dispSub && typeof dispSub.set === 'function') {
                                    dispSub.set(prefix.padEnd(12, '_'));
                                }
                            }
                        }
                        stepChar(dir) {
                            if (!this.getIsActivated()) {
                                this.activate();
                                this.query = dir > 0 ? 'A' : 'Z';
                                this.charPos = 0;
                                this.applyPrefixQuery();
                                return true;
                            }
                            const curCh = this.query[this.charPos] || 'A';
                            const nextIdx = (chars.indexOf(curCh) + dir + chars.length) % chars.length;
                            const before = this.query.substr(0, this.charPos);
                            this.query = before + chars[nextIdx];
                            this.applyPrefixQuery();
                            return true;
                        }
                        onUpperKnobInc() { return this.stepChar(1); }
                        onUpperKnobDec() { return this.stepChar(-1); }
                        onLowerKnobInc() {
                            if (this.getIsActivated()) {
                                if (this.charPos < 14) {
                                    this.charPos++;
                                    if (this.query.length <= this.charPos) this.query += 'A';
                                    this.applyPrefixQuery();
                                }
                                return true;
                            }
                            return false;
                        }
                        onLowerKnobDec() {
                            if (this.getIsActivated()) {
                                if (this.charPos > 0) {
                                    this.query = this.query.substr(0, this.charPos);
                                    this.charPos--;
                                    this.applyPrefixQuery();
                                }
                                return true;
                            }
                            return false;
                        }
                        onClr() {
                            if (this.getIsActivated()) {
                                this.deactivate();
                                previewIcaoInWaypointInput(this.wptInput, this.savedIcao);
                                return true;
                            }
                            return false;
                        }
                        onEnter() {
                            if (this.getIsActivated()) {
                                const matchedList = this.matches.slice();
                                this.deactivate();
                                if (matchedList.length > 1 && this.wptInput.props && this.wptInput.props.viewService && window.garminsdk) {
                                    const cache = window.garminsdk.GarminFacilityWaypointCache.getCache(this.wptInput.props.bus);
                                    const wpts = matchedList.filter(function (e) { return !!e.rawFacility; }).map(function (e) { return cache.get(e.rawFacility); });
                                    if (wpts.length > 1) {
                                        const dup = this.wptInput.props.viewService.open('WptDup', true).setInput(wpts);
                                        const wi = this.wptInput;
                                        dup.onAccept.on(function (s, fac) {
                                            if (fac && fac.icao) {
                                                recordRecentIcao(fac.icao);
                                                previewIcaoInWaypointInput(wi, fac.icao).then(function () {
                                                    if (!wi._wtIsInsideWptInfo) wi.onInputEnterPressed();
                                                });
                                            }
                                        });
                                        return true;
                                    }
                                }
                                if (matchedList.length >= 1) {
                                    recordRecentIcao(matchedList[0].icao);
                                    if (!this.wptInput._wtIsInsideWptInfo) {
                                        this.wptInput.onInputEnterPressed();
                                    }
                                }
                                return true;
                            }
                            return false;
                        }
                    }

                    const origWptAfterRender = mod.WaypointInput.prototype.onAfterRender;
                    mod.WaypointInput.prototype.onAfterRender = function (node) {
                        if (typeof origWptAfterRender === 'function') {
                            origWptAfterRender.apply(this, arguments);
                        }
                        try {
                            const rootEl = (this.inputComponentRef && this.inputComponentRef.instance && this.inputComponentRef.instance.getHighlightElement && this.inputComponentRef.instance.getHighlightElement())
                                ? this.inputComponentRef.instance.getHighlightElement().closest('.wpt-entry')
                                : null;
                            const isProcDialog = !!(rootEl && typeof rootEl.closest === 'function' && rootEl.closest('.pfd-proc, .mfd-proc'));
                            if (!isProcDialog && rootEl && typeof rootEl.querySelector === 'function' && typeof this.register === 'function') {
                                const cityEl = rootEl.querySelector('.wpt-entry-location');
                                const nameEl = rootEl.querySelector('.wpt-entry-name');
                                if (cityEl && !this._wtCityLookupCtrl) {
                                    this._wtCityLookupCtrl = new WaypointFieldLookupControl({ wptInput: this, fieldMode: 'city', targetEl: cityEl, onRegister: this.register });
                                    this.register(this._wtCityLookupCtrl);
                                }
                                if (nameEl && !this._wtNameLookupCtrl) {
                                    this._wtNameLookupCtrl = new WaypointFieldLookupControl({ wptInput: this, fieldMode: 'name', targetEl: nameEl, onRegister: this.register });
                                    this.register(this._wtNameLookupCtrl);
                                }
                            }
                        } catch (e) {}
                    };
                }

                // --- Item #5: Direct-To Interactive VNV Altitude & Offset (PFD & MFD) ---
                if (mod.UiControl && mod.DirectTo && mod.DirectTo.prototype && mod.DirectToController && mod.DirectToController.prototype && !mod.DirectTo.prototype._wtDtoVnvPatched) {
                    mod.DirectTo.prototype._wtDtoVnvPatched = true;

                    class DtoInlineValueControl extends mod.UiControl {
                        constructor(props) {
                            super(props);
                            this.targetEl = props.targetEl;
                            this.onStep = props.onStep;
                            this.onClear = props.onClear;
                        }
                        getHighlightElement() { return this.targetEl; }
                        onUpperKnobInc() { this.onStep(1); return true; }
                        onUpperKnobDec() { this.onStep(-1); return true; }
                        onClr() { return this.onClear(); }
                        onEnter() { return false; }
                    }

                    const origDtoAfterRender = mod.DirectTo.prototype.onAfterRender;
                    mod.DirectTo.prototype.onAfterRender = function (thisNode) {
                        if (typeof origDtoAfterRender === 'function') {
                            origDtoAfterRender.apply(this, arguments);
                        }
                        try {
                            const self = this;
                            self.store._wtVnvAlt = null;
                            self.store._wtVnvOffset = 0;

                            const root = self.viewContainerRef && self.viewContainerRef.instance;
                            if (!root || typeof root.querySelector !== 'function') return;

                            let altEl = null;
                            let ofsEl = null;
                            const mfdBox = root.querySelector('.mfd-dto-vnv-box');
                            const pfdBox = root.querySelector('.pfd-dto-alt-offset');
                            if (mfdBox && mfdBox.children && mfdBox.children.length >= 2) {
                                altEl = mfdBox.children[0];
                                ofsEl = mfdBox.children[1];
                            } else if (pfdBox && pfdBox.children && pfdBox.children.length >= 2) {
                                altEl = pfdBox.children[0].querySelector('span') || pfdBox.children[0];
                                ofsEl = pfdBox.children[1].querySelector('span') || pfdBox.children[1];
                            }
                            if (!altEl || !ofsEl) return;

                            const renderDtoVnv = function () {
                                const a = self.store._wtVnvAlt;
                                const o = self.store._wtVnvOffset || 0;
                                altEl.innerHTML = ((a !== null && a > 0) ? String(a) : '_ _ _ _ _') + '<span class="size12">FT</span>';
                                ofsEl.innerHTML = (o < 0 ? String(o) : '0') + '<span class="size12">NM</span>';
                                safeSetSimVar('L:CT182T_DBG_DTO_VNV_ALT', 'Number', a || 0);
                                safeSetSimVar('L:CT182T_DBG_DTO_VNV_OFS', 'Number', o);
                            };
                            self._wtRenderDtoVnv = renderDtoVnv;

                            const altCtrl = new DtoInlineValueControl({
                                targetEl: altEl,
                                onStep: function (dir) {
                                    if (self.store._wtVnvAlt === null) {
                                        let initAlt = 2000;
                                        try {
                                            const ia = Number(SimVar.GetSimVarValue('INDICATED ALTITUDE', 'feet'));
                                            if (!isNaN(ia) && ia > 200) initAlt = Math.max(500, Math.round(ia / 500) * 500);
                                        } catch (e) {}
                                        self.store._wtVnvAlt = initAlt;
                                    } else {
                                        self.store._wtVnvAlt = Math.max(100, Math.min(45000, self.store._wtVnvAlt + dir * 100));
                                    }
                                    renderDtoVnv();
                                },
                                onClear: function () {
                                    if (self.store._wtVnvAlt !== null) {
                                        self.store._wtVnvAlt = null;
                                        renderDtoVnv();
                                        return true;
                                    }
                                    return false;
                                }
                            });
                            const ofsCtrl = new DtoInlineValueControl({
                                targetEl: ofsEl,
                                onStep: function (dir) {
                                    // Garmin 190-02177-00: Direct-To VNV offset is 0 to -99 NM (prior to fix only)
                                    self.store._wtVnvOffset = Math.max(-99, Math.min(0, (self.store._wtVnvOffset || 0) + dir));
                                    renderDtoVnv();
                                },
                                onClear: function () {
                                    if (self.store._wtVnvOffset !== 0) {
                                        self.store._wtVnvOffset = 0;
                                        renderDtoVnv();
                                        return true;
                                    }
                                    return false;
                                }
                            });
                            altCtrl.onEnter = function () { self.gotoActivateButton(); return true; };
                            ofsCtrl.onEnter = function () { self.gotoActivateButton(); return true; };

                            // Insert altCtrl & ofsCtrl right after WaypointInput (index 0) in DirectTo.scrollController.controls
                            if (self.scrollController && Array.isArray(self.scrollController.controls) && !self._wtDtoCtrlsInserted) {
                                self._wtDtoCtrlsInserted = true;
                                self.scrollController.controls.splice(1, 0, altCtrl, ofsCtrl);
                                altCtrl.onAfterRender();
                                ofsCtrl.onAfterRender();
                            }
                            renderDtoVnv();
                        } catch (e) {}
                    };

                    const origGetActIdx = mod.DirectTo.prototype.getActivateScrollIndex;
                    mod.DirectTo.prototype.getActivateScrollIndex = function () {
                        if (this._wtDtoCtrlsInserted) {
                            return 4; // [0: WaypointInput, 1: VnvAlt, 2: VnvOffset, 3: Course, 4: Activate?, 5: Hold?]
                        }
                        return origGetActIdx.apply(this, arguments);
                    };

                    const origDtoOpened = mod.DirectTo.prototype.onViewOpened;
                    mod.DirectTo.prototype.onViewOpened = function () {
                        if (this.store) {
                            this.store._wtVnvAlt = null;
                            this.store._wtVnvOffset = 0;
                            if (typeof this._wtRenderDtoVnv === 'function') this._wtRenderDtoVnv();
                        }
                        return origDtoOpened.apply(this, arguments);
                    };

                    const origActivateSel = mod.DirectToController.prototype.activateSelected;
                    mod.DirectToController.prototype.activateSelected = function (holdAt) {
                        const vnvAlt = this.store ? this.store._wtVnvAlt : null;
                        const vnvOfs = this.store ? (this.store._wtVnvOffset || 0) : 0;
                        if (!holdAt && ((vnvAlt !== null && vnvAlt > 0) || vnvOfs < 0)) {
                            const selectedWaypoint = this.store.waypoint.get();
                            const facility = (selectedWaypoint && sdk.FacilityWaypointUtils && sdk.FacilityWaypointUtils.isFacilityWaypoint(selectedWaypoint))
                                ? selectedWaypoint.facility.get()
                                : null;
                            const course = this.store.course.get();
                            if (facility && this.fms) {
                                const selfCtrl = this;
                                (async function () {
                                    try {
                                        let segIdx = -1;
                                        let legIdx = -1;
                                        if (selfCtrl.directToExistingData) {
                                            segIdx = selfCtrl.directToExistingData.segmentIndex;
                                            legIdx = selfCtrl.directToExistingData.segmentLegIndex;
                                        } else {
                                            // Ensure target exists in Primary Flight Plan (0) so SmoothingPathCalculator computes VNAV!
                                            const plan = selfCtrl.fms.getPrimaryFlightPlan();
                                            const enrIdx = selfCtrl.fms.findLastEnrouteSegmentIndex(plan);
                                            const enrSeg = plan.tryGetSegment(enrIdx);
                                            if (enrSeg) {
                                                const pos = getPlaneCoordinates();
                                                if (plan.length === 0 && pos) {
                                                    const pposFac = registerUserFacilityInRepo('DTOPP', pos.lat, pos.lon, true, 'DIRECT ORIGIN');
                                                    selfCtrl.fms.insertWaypoint(enrIdx, pposFac, 0);
                                                }
                                                selfCtrl.fms.insertWaypoint(enrIdx, facility);
                                                segIdx = enrIdx;
                                                legIdx = plan.getSegment(enrIdx).legs.length - 1;
                                            }
                                        }
                                        if (segIdx >= 0 && legIdx >= 0) {
                                            const plan = selfCtrl.fms.getPrimaryFlightPlan();
                                            if (vnvOfs < 0) {
                                                const gIdx = plan.getSegment(segIdx).offset + legIdx;
                                                const ld = plan.tryGetLeg(segIdx, legIdx);
                                                const atkRes = await createAndInsertAtkOffsetWaypoint({
                                                    plan: plan, legDef: ld, segmentIndex: segIdx, segmentLegIndex: legIdx, globalIndex: gIdx, fixIcao: facility.icao
                                                }, vnvOfs, vnvAlt || undefined);
                                                if (atkRes && atkRes.segmentIndex >= 0 && atkRes.legIndex >= 0) {
                                                    selfCtrl.fms.createDirectToExisting(atkRes.segmentIndex, atkRes.legIndex, course);
                                                    return;
                                                }
                                            }
                                            if (vnvAlt !== null && vnvAlt > 0 && typeof selfCtrl.fms.setUserConstraint === 'function') {
                                                selfCtrl.fms.setUserConstraint(segIdx, legIdx, vnvAlt);
                                            }
                                            selfCtrl.fms.createDirectToExisting(segIdx, legIdx, course);
                                        }
                                    } catch (e) {}
                                })();
                                return;
                            }
                        }
                        return origActivateSel.apply(this, arguments);
                    };
                }

                // --- Item #8: Map Pointer Feature Snap, ENT Info, D->, Load WPT & Measure BRG/DIST ---
                const mapPages = [mod.MFDNavMapPage, mod.MFDFPLPage];
                for (let p = 0; p < mapPages.length; p++) {
                    const MapPageCls = mapPages[p];
                    if (!MapPageCls || !MapPageCls.prototype || MapPageCls.prototype._wtMapPtrPatched) {
                        continue;
                    }
                    MapPageCls.prototype._wtMapPtrPatched = true;

                    const getPointerState = function (pageInst) {
                        if (!pageInst.mapPointerModule || !pageInst.mapPointerModule.isActive.get() || !pageInst.compiledMap) {
                            return null;
                        }
                        try {
                            const proj = pageInst.compiledMap.context.projection;
                            const pxPos = pageInst.mapPointerModule.position.get();
                            const geo = proj.invert(pxPos, new sdk.GeoPoint(0, 0));
                            if (!geo || isNaN(geo.lat) || isNaN(geo.lon)) return null;

                            let bestEntry = null;
                            let bestPxDist = 26; // Snap within 26 pixels of crosshair
                            const tmpPx = new Float64Array(2);
                            for (const entry of facilityDirectory.values()) {
                                if (isNaN(entry.lat) || isNaN(entry.lon)) continue;
                                proj.project(entry, tmpPx);
                                const dx = tmpPx[0] - pxPos[0];
                                const dy = tmpPx[1] - pxPos[1];
                                const d = Math.sqrt(dx * dx + dy * dy);
                                if (d < bestPxDist) {
                                    bestPxDist = d;
                                    bestEntry = entry;
                                }
                            }
                            return { lat: geo.lat, lon: geo.lon, snapped: bestEntry };
                        } catch (e) {
                            return null;
                        }
                    };

                    const updatePointerBanner = function (pageInst) {
                        if (typeof document === 'undefined' || !document.body) return;
                        ensureCustomModalDom();
                        if (!pageInst._wtPtrBannerEl) {
                            const b = document.createElement('div');
                            b.className = 'wt-map-ptr-banner';
                            b.style.display = 'none';
                            document.body.appendChild(b);
                            pageInst._wtPtrBannerEl = b;
                        }
                        const st = getPointerState(pageInst);
                        if (!st) {
                            pageInst._wtPtrBannerEl.style.display = 'none';
                            safeSetSimVar('L:CT182T_DBG_MAP_PTR_ACTIVE', 'Number', 0);
                            return;
                        }
                        safeSetSimVar('L:CT182T_DBG_MAP_PTR_ACTIVE', 'Number', 1);
                        // Position banner at bottom-left inside the active map container above softkeys so it never
                        // covers stock .map-indicator-group-top-left, .map-pointerinfolayer-box, or double-column EIS.
                        try {
                            const pageEl = pageInst.viewContainerRef && pageInst.viewContainerRef.instance;
                            const mapNode = pageEl && typeof pageEl.querySelector === 'function'
                                ? (pageEl.querySelector('.mfd-fplmap') || pageEl.querySelector('.mfd-navmap') || pageEl)
                                : null;
                            const mr = (mapNode && typeof mapNode.getBoundingClientRect === 'function') ? mapNode.getBoundingClientRect() : null;
                            if (mr && mr.width > 120 && mr.height > 120) {
                                pageInst._wtPtrBannerEl.style.top = Math.round(mr.bottom - 36) + 'px';
                                pageInst._wtPtrBannerEl.style.bottom = 'auto';
                                pageInst._wtPtrBannerEl.style.left = Math.round(mr.left + 8) + 'px';
                                pageInst._wtPtrBannerEl.style.maxWidth = Math.max(180, Math.round(mr.width - 16)) + 'px';
                            } else {
                                pageInst._wtPtrBannerEl.style.top = '696px';
                                pageInst._wtPtrBannerEl.style.bottom = 'auto';
                                pageInst._wtPtrBannerEl.style.left = '308px';
                            }
                        } catch (e) {}
                        pageInst._wtPtrBannerEl.style.display = 'block';
                        let txt = '';
                        if (st.snapped) {
                            txt = st.snapped.ident + (st.snapped.name ? (' \u2014 ' + st.snapped.name.substr(0, 22)) : '') + '  [ENT: Info \u2022 D\u2192: Direct]';
                        } else {
                            txt = (st.lat >= 0 ? 'N' : 'S') + Math.abs(st.lat).toFixed(3) + '\u00B0 '
                                + (st.lon >= 0 ? 'E' : 'W') + Math.abs(st.lon).toFixed(3) + '\u00B0  [D\u2192: Direct \u2022 MENU: Load WPT]';
                        }
                        if (pageInst._wtMeasureOrigin) {
                            const mTrueBrg = computeBearingDegTrue(pageInst._wtMeasureOrigin.lat, pageInst._wtMeasureOrigin.lon, st.lat, st.lon);
                            const mBrg = Math.round(trueBearingToMagnetic(mTrueBrg, pageInst._wtMeasureOrigin.lat, pageInst._wtMeasureOrigin.lon)) % 360;
                            const mDis = computeDistanceRad(pageInst._wtMeasureOrigin.lat, pageInst._wtMeasureOrigin.lon, st.lat, st.lon) * (180 / Math.PI) * 60;
                            txt += '  |  MEAS ' + String(mBrg === 0 ? 360 : mBrg).padStart(3, '0') + '\u00B0 / ' + mDis.toFixed(1) + 'NM';
                        }
                        pageInst._wtPtrBannerEl.textContent = txt;
                    };

                    const origPtrAfterRender = MapPageCls.prototype.onAfterRender;
                    MapPageCls.prototype.onAfterRender = function () {
                        const res = typeof origPtrAfterRender === 'function' ? origPtrAfterRender.apply(this, arguments) : undefined;
                        try {
                            if (!this._wtPtrActiveSub && this.mapPointerModule && this.mapPointerModule.isActive && typeof this.mapPointerModule.isActive.sub === 'function') {
                                const pageSelf = this;
                                this._wtPtrActiveSub = this.mapPointerModule.isActive.sub(function (isActive) {
                                    if (!isActive) {
                                        pageSelf._wtMeasureOrigin = null;
                                    }
                                    updatePointerBanner(pageSelf);
                                });
                            }
                        } catch (e) {}
                        return res;
                    };

                    const origHandleMove = MapPageCls.prototype.handleMapPointerMoveEvent;
                    MapPageCls.prototype.handleMapPointerMoveEvent = function (evt) {
                        const res = origHandleMove.apply(this, arguments);
                        if (this.mapPointerModule && this.mapPointerModule.isActive.get()) {
                            updatePointerBanner(this);
                            if (evt === mod.FmsHEvent.ENT) {
                                const st = getPointerState(this);
                                if (st && st.snapped) {
                                    this.mapPointerController.setPointerActive(false);
                                    updatePointerBanner(this);
                                    const ft = st.snapped.facType;
                                    const FT = sdk.FacilityType || {};
                                    let pageKey = 'AirportInformation';
                                    if (ft === FT.VOR) pageKey = 'VorInformation';
                                    else if (ft === FT.NDB) pageKey = 'NdbInformation';
                                    else if (ft === FT.Intersection) pageKey = 'IntersectionInformation';
                                    if (ft === FT.USR) {
                                        this.props.viewService.open('DirectTo').setInput({ icao: st.snapped.icao });
                                    } else {
                                        const infoView = this.props.viewService.open(pageKey);
                                        if (infoView && typeof infoView.setInput === 'function') {
                                            infoView.setInput(st.snapped.icao);
                                        }
                                    }
                                    return true;
                                }
                            }
                            if (evt === mod.FmsHEvent.DIRECTTO) {
                                const st = getPointerState(this);
                                if (st) {
                                    this.mapPointerController.setPointerActive(false);
                                    updatePointerBanner(this);
                                    let targetIcao = st.snapped ? st.snapped.icao : '';
                                    if (!targetIcao) {
                                        const mapFac = registerUserFacilityInRepo('MAPWPT', st.lat, st.lon, true, 'MAP POINTER WPT');
                                        targetIcao = mapFac.icao;
                                    }
                                    this.props.viewService.open('DirectTo').setInput({ icao: targetIcao });
                                    return true;
                                }
                            }
                            if (evt === mod.FmsHEvent.CLR) {
                                this._wtMeasureOrigin = null;
                                this.mapPointerController.setPointerActive(false);
                                updatePointerBanner(this);
                                return true;
                            }
                        }
                        return res;
                    };

                    const origMapViewClosed = MapPageCls.prototype.onViewClosed;
                    MapPageCls.prototype.onViewClosed = function () {
                        this._wtMeasureOrigin = null;
                        if (this._wtPtrBannerEl) {
                            this._wtPtrBannerEl.style.display = 'none';
                        }
                        safeSetSimVar('L:CT182T_DBG_MAP_PTR_ACTIVE', 'Number', 0);
                        if (typeof origMapViewClosed === 'function') {
                            return origMapViewClosed.apply(this, arguments);
                        }
                    };

                    if (MapPageCls === mod.MFDFPLPage && typeof MapPageCls.prototype.processHEvent === 'function') {
                        const origFplProcHEvent = MapPageCls.prototype.processHEvent;
                        MapPageCls.prototype.processHEvent = function (evt) {
                            const res = origFplProcHEvent.apply(this, arguments);
                            if (evt === mod.FmsHEvent.JOYSTICK_PUSH) {
                                if (this.mapPointerModule && !this.mapPointerModule.isActive.get()) {
                                    this._wtMeasureOrigin = null;
                                }
                                updatePointerBanner(this);
                            }
                            return res;
                        };
                    }

                    if (MapPageCls === mod.MFDNavMapPage) {
                        const origNavInteraction = MapPageCls.prototype.onInteractionEvent;
                        MapPageCls.prototype.onInteractionEvent = function (evt) {
                            const res = origNavInteraction.apply(this, arguments);
                            if (evt === mod.FmsHEvent.JOYSTICK_PUSH) {
                                if (!this.mapPointerModule.isActive.get()) this._wtMeasureOrigin = null;
                                updatePointerBanner(this);
                            }
                            return res;
                        };

                        MapPageCls.prototype.onMenuPressed = function () {
                            const self = this;
                            if (Array.isArray(self.pageMenuItems)) {
                                for (let i = 0; i < self.pageMenuItems.length; i++) {
                                    if (self.pageMenuItems[i].id === 'measure-brg-dist') {
                                        self.pageMenuItems[i].isEnabled = true;
                                        self.pageMenuItems[i].action = function () {
                                            if (!self.mapPointerModule.isActive.get()) {
                                                self.mapPointerController.setPointerActive(true);
                                            }
                                            const st = getPointerState(self);
                                            if (st) {
                                                self._wtMeasureOrigin = { lat: st.lat, lon: st.lon };
                                                updatePointerBanner(self);
                                            }
                                        };
                                    }
                                }
                                if (!self.pageMenuItems.some(function (x) { return x.id === 'load-ptr-wpt'; })) {
                                    self.pageMenuItems.splice(2, 0, {
                                        id: 'load-ptr-wpt',
                                        renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Load Map Pointer WPT to FPL'); },
                                        isEnabled: true,
                                        action: function () {
                                            const st = getPointerState(self);
                                            if (!st || !submenuFms) return;
                                            const plan = submenuFms.getPrimaryFlightPlan();
                                            const enrIdx = submenuFms.findLastEnrouteSegmentIndex(plan);
                                            if (st.snapped && st.snapped.rawFacility) {
                                                submenuFms.insertWaypoint(enrIdx, st.snapped.rawFacility);
                                            } else {
                                                const mf = registerUserFacilityInRepo('MAPWPT', st.lat, st.lon, false, 'MAP WAYPOINT');
                                                submenuFms.insertWaypoint(enrIdx, mf);
                                            }
                                            self.mapPointerController.setPointerActive(false);
                                            updatePointerBanner(self);
                                        }
                                    });
                                }
                            }
                            self.props.menuSystem.pushMenu('empty');
                            const pageMenu = self.props.viewService.open('PageMenuDialog');
                            pageMenu.setMenuItems(self.pageMenuItems);
                            const onNavMenuClose = function () {
                                try {
                                    if (typeof pageMenu.onClose.off === 'function') pageMenu.onClose.off(onNavMenuClose);
                                    self.props.menuSystem.back();
                                } catch (e) {}
                            };
                            pageMenu.onClose.on(onNavMenuClose);
                            return true;
                        };
                    }
                }

                // --- Item #9: Hook MFDFPLPage, MFDFPLDetails, ScrollBar, and MFDPageSelect ENT ---
                if (mod === window.g1000nximfd) {
                    if (mod.MFDPageSelect && mod.MFDPageSelect.prototype && !mod.MFDPageSelect.prototype._wtEntClosePatched) {
                        mod.MFDPageSelect.prototype._wtEntClosePatched = true;
                        const origPsEvt = mod.MFDPageSelect.prototype.onInteractionEvent;
                        mod.MFDPageSelect.prototype.onInteractionEvent = function (evt) {
                            if (evt === mod.FmsHEvent.ENT) {
                                this.close();
                                return true;
                            }
                            return origPsEvt.apply(this, arguments);
                        };
                    }
                    if (mod.ScrollBar && mod.ScrollBar.prototype && !mod.ScrollBar.prototype._wtWideSbPatched) {
                        mod.ScrollBar.prototype._wtWideSbPatched = true;
                        const origSbRender = mod.ScrollBar.prototype.onAfterRender;
                        mod.ScrollBar.prototype.onAfterRender = function () {
                            if (typeof origSbRender === 'function') {
                                origSbRender.apply(this, arguments);
                            }
                            if (mfdScrollBars.indexOf(this) < 0) {
                                mfdScrollBars.push(this);
                            }
                        };
                    }
                    if (mod.MFDFPLDetails && mod.MFDFPLDetails.prototype && !mod.MFDFPLDetails.prototype._wtWideDetPatched) {
                        mod.MFDFPLDetails.prototype._wtWideDetPatched = true;
                        const origDetRender = mod.MFDFPLDetails.prototype.onAfterRender;
                        mod.MFDFPLDetails.prototype.onAfterRender = function () {
                            if (typeof origDetRender === 'function') {
                                origDetRender.apply(this, arguments);
                            }
                            mfdFplDetailsInstance = this;
                            ensureWideFplHeaders(this);
                            refreshWideFplPanel();
                        };
                        const origDetOpen = mod.MFDFPLDetails.prototype.fplViewOpened;
                        mod.MFDFPLDetails.prototype.fplViewOpened = function () {
                            if (typeof origDetOpen === 'function') {
                                origDetOpen.apply(this, arguments);
                            }
                            mfdFplDetailsInstance = this;
                            ensureWideFplHeaders(this);
                            refreshWideFplPanel();
                        };
                    }
                    if (mod.MFDFPLPage && mod.MFDFPLPage.prototype && !mod.MFDFPLPage.prototype._wtWidePagePatched) {
                        mod.MFDFPLPage.prototype._wtWidePagePatched = true;
                        const origFplPageRender = mod.MFDFPLPage.prototype.onAfterRender;
                        mod.MFDFPLPage.prototype.onAfterRender = function () {
                            if (typeof origFplPageRender === 'function') {
                                origFplPageRender.apply(this, arguments);
                            }
                            mfdFplPageInstance = this;
                            refreshWideFplPanel();
                        };
                        const origFplPageOpen = mod.MFDFPLPage.prototype.onViewOpened;
                        mod.MFDFPLPage.prototype.onViewOpened = function () {
                            if (typeof origFplPageOpen === 'function') {
                                origFplPageOpen.apply(this, arguments);
                            }
                            mfdFplPageInstance = this;
                            refreshWideFplPanel();
                            if (typeof setTimeout === 'function') {
                                setTimeout(refreshWideFplPanel, 60);
                            }
                        };
                        const origFplSetScroll = mod.MFDFPLPage.prototype.setScrollEnabled;
                        if (typeof origFplSetScroll === 'function') {
                            mod.MFDFPLPage.prototype.setScrollEnabled = function (enabled) {
                                if (!enabled) {
                                    lastMfdFplSelectedLeg = null;
                                    lastFocusedFplFixCtrl = null;
                                }
                                return origFplSetScroll.apply(this, arguments);
                            };
                        }
                        const origFplPageClose = mod.MFDFPLPage.prototype.onViewClosed;
                        mod.MFDFPLPage.prototype.onViewClosed = function () {
                            try {
                                if (typeof this.setScrollEnabled === 'function') {
                                    this.setScrollEnabled(false);
                                }
                            } catch (e) {}
                            if (typeof origFplPageClose === 'function') {
                                return origFplPageClose.apply(this, arguments);
                            }
                        };
                    }
                    installMapRangeFocusGuard();
                }
            }
        } catch (e) {
            console.error('CT182TGfc700Plugin: patchMediumUsabilityUi error', e);
        }
    }

    // --- Map Zoom Reset Guard (Fixes WTG1000 MapFlightPlanFocusRTRController clobbering mapMfdRangeIndex) ---
    // Stock garminsdk.js has 3 interlocking bugs in MapFlightPlanFocusRTRController:
    //   1. onMapProjectionChanged() calls pendRangeTargetUpdate() even when isFocusActive is false (e.g. FPLPage
    //      resize/orientation change/open after loading an approach).
    //   2. onIsFocusActiveChanged(false) clears focusDebounceTimer but leaves isRangeTargetUpdatePending = true,
    //      and onBeforeUpdated() executes updateRangeTargetFromFocus() without checking isFocusActive.get().
    //   3. updateRangeTargetFromFocus() calls Range.setRangeIndex(idx) without bypassUserSetting = true, so any
    //      auto-focus call running while useSetting === true permanently overwrites mapMfdRangeIndex (NavMap zoom).
    function installMapRangeFocusGuard() {
        try {
            // Live MSFS garminsdk.js exports window.garminsdk; CI tests may mock window.msfsGarminsdk or window.garminsdk.
            // Inspect all distinct candidates so empty stub objects never shadow a populated SDK export.
            const candidates = [];
            const primaryRef = window.garminsdk || window.msfsGarminsdk || (typeof gsdk !== 'undefined' ? gsdk : null);
            if (primaryRef) candidates.push(primaryRef);
            if (window.msfsGarminsdk && candidates.indexOf(window.msfsGarminsdk) < 0) candidates.push(window.msfsGarminsdk);
            if (typeof gsdk !== 'undefined' && gsdk && candidates.indexOf(gsdk) < 0) candidates.push(gsdk);
            if (candidates.length === 0) return false;
            let patched = false;

            for (let c = 0; c < candidates.length; c++) {
                const gsdkRef = candidates[c];
                if (!gsdkRef) continue;

                if (gsdkRef.MapRangeController && gsdkRef.MapRangeController.prototype
                    && !gsdkRef.MapRangeController.prototype.__wtFocusRangeGuardPatched) {
                    gsdkRef.MapRangeController.prototype.__wtFocusRangeGuardPatched = true;
                    const origSetRangeIndex = gsdkRef.MapRangeController.prototype.setRangeIndex;
                    if (typeof origSetRangeIndex === 'function') {
                        gsdkRef.MapRangeController.prototype.setRangeIndex = function (index, bypassUserSetting) {
                            if (this.__wtFocusAutoRangeDepth > 0) {
                                bypassUserSetting = true;
                            }
                            return origSetRangeIndex.call(this, index, bypassUserSetting);
                        };
                        patched = true;
                    }
                }

                if (gsdkRef.MapFlightPlanFocusRTRController && gsdkRef.MapFlightPlanFocusRTRController.prototype
                    && !gsdkRef.MapFlightPlanFocusRTRController.prototype.__wtFocusRangeGuardPatched) {
                    const proto = gsdkRef.MapFlightPlanFocusRTRController.prototype;
                    proto.__wtFocusRangeGuardPatched = true;

                    const origFocusActiveChanged = proto.onIsFocusActiveChanged;
                    if (typeof origFocusActiveChanged === 'function') {
                        proto.onIsFocusActiveChanged = function (isActive) {
                            if (!isActive) {
                                this.isRangeTargetUpdatePending = false;
                            }
                            return origFocusActiveChanged.apply(this, arguments);
                        };
                    }

                    const origProjChanged = proto.onMapProjectionChanged;
                    if (typeof origProjChanged === 'function') {
                        proto.onMapProjectionChanged = function () {
                            if (this.isFocusActive && typeof this.isFocusActive.get === 'function' && !this.isFocusActive.get()) {
                                return;
                            }
                            return origProjChanged.apply(this, arguments);
                        };
                    }

                    const origBeforeUpdated = proto.onBeforeUpdated;
                    if (typeof origBeforeUpdated === 'function') {
                        proto.onBeforeUpdated = function () {
                            if (this.isRangeTargetUpdatePending && this.isFocusActive && typeof this.isFocusActive.get === 'function' && !this.isFocusActive.get()) {
                                this.isRangeTargetUpdatePending = false;
                                return;
                            }
                            return origBeforeUpdated.apply(this, arguments);
                        };
                    }

                    const origUpdateRangeTarget = proto.updateRangeTargetFromFocus;
                    if (typeof origUpdateRangeTarget === 'function') {
                        proto.updateRangeTargetFromFocus = function () {
                            if (this.isFocusActive && typeof this.isFocusActive.get === 'function' && !this.isFocusActive.get()) {
                                return;
                            }
                            let rangeCtrl = null;
                            try {
                                const rangeKey = (gsdkRef.GarminMapKeys && gsdkRef.GarminMapKeys.Range) || 'range';
                                if (this.context && typeof this.context.getController === 'function') {
                                    rangeCtrl = this.context.getController(rangeKey);
                                }
                            } catch (e) {}
                            if (rangeCtrl) {
                                rangeCtrl.__wtFocusAutoRangeDepth = (rangeCtrl.__wtFocusAutoRangeDepth || 0) + 1;
                            }
                            try {
                                return origUpdateRangeTarget.apply(this, arguments);
                            } finally {
                                if (rangeCtrl) {
                                    rangeCtrl.__wtFocusAutoRangeDepth = Math.max(0, (rangeCtrl.__wtFocusAutoRangeDepth || 1) - 1);
                                }
                            }
                        };
                    }
                    patched = true;
                }
            }
            return patched;
        } catch (e) {
            return false;
        }
    }
    try {
        window.__WTG1000_MAP_ZOOM_GUARD__ = { installMapRangeFocusGuard: installMapRangeFocusGuard };
    } catch (e) {}

    // --- Items #10, #11, #13: Register Custom MFD Pages (Flight Plan Catalog, User WPT Info, Nearest Frequencies, Nearest User WPTs) ---
    let mfdCustomPagesRegistered = false;
    function registerMediumMfdPages(vs) {
        if (!isMfdContext || !vs || mfdCustomPagesRegistered || typeof vs.registerView !== 'function') {
            return;
        }
        const mfdMod = window.g1000nximfd;
        if (!mfdMod || !mfdMod.MFDUiPage || !pluginMenuSystem) {
            return;
        }
        mfdCustomPagesRegistered = true;

        try {
            vs.openPageKey.sub(function () {
                refreshWideFplPanel();
            });
        } catch (e) {}

        // Register dedicated softkey menus for Flight Plan Catalog & User WPT Information
        if (mfdMod.SoftKeyMenu && typeof pluginMenuSystem.addMenu === 'function') {
            const catMenu = new mfdMod.SoftKeyMenu(pluginMenuSystem);
            const catEngHandler = function () { triggerAircraftEngineSoftkey(pluginMenuSystem, catEngHandler); };
            catMenu.addItem(0, 'Engine', catEngHandler);
            catMenu.addItem(2, 'Map Opt', function () { pluginMenuSystem.pushMenu('map-opt'); });
            catMenu.addItem(3, 'New', function () {
                if (activeCatalogPage) {
                    storeCurrentPrimaryFlightPlan();
                    activeCatalogPage.refreshRows();
                }
            });
            catMenu.addItem(4, 'Activate', function () {
                if (activeCatalogPage && activeCatalogPage.rows[activeCatalogPage.selectedIdx]) {
                    activeCatalogPage.onRowEnter(activeCatalogPage.rows[activeCatalogPage.selectedIdx]);
                }
            }, undefined, true);
            catMenu.addItem(5, 'Invert', function () {
                if (activeCatalogPage && activeCatalogPage.rows[activeCatalogPage.selectedIdx]) {
                    const r = activeCatalogPage.rows[activeCatalogPage.selectedIdx];
                    if (r && r.rec) {
                        activateStoredFlightPlanRecord(r.rec, true).then(function (ok) {
                            if (ok) activeCatalogPage.props.viewService.open('FPLPage');
                        });
                    }
                }
            }, undefined, true);
            catMenu.addItem(7, 'Delete', function () {
                if (activeCatalogPage && activeCatalogPage.rows[activeCatalogPage.selectedIdx]) {
                    activeCatalogPage.onRowClr(activeCatalogPage.rows[activeCatalogPage.selectedIdx]);
                }
            }, undefined, true);
            pluginMenuSystem.addMenu('wt-fpl-catalog-menu', catMenu);

            const usrMenu = new mfdMod.SoftKeyMenu(pluginMenuSystem);
            const usrEngHandler = function () { triggerAircraftEngineSoftkey(pluginMenuSystem, usrEngHandler); };
            usrMenu.addItem(0, 'Engine', usrEngHandler);
            usrMenu.addItem(2, 'Map Opt', function () { pluginMenuSystem.pushMenu('map-opt'); });
            usrMenu.addItem(3, 'New', function () { openCreateUserWaypointDialog(); });
            usrMenu.addItem(7, 'Delete', function () {
                if (activeUserWptPage && activeUserWptPage.rows[activeUserWptPage.selectedIdx]) {
                    activeUserWptPage.onRowClr(activeUserWptPage.rows[activeUserWptPage.selectedIdx]);
                }
            }, undefined, true);
            pluginMenuSystem.addMenu('wt-user-wpt-menu', usrMenu);
        }

        function formatDegMinCoord(val, isLat) {
            const hem = isLat ? (val >= 0 ? 'N' : 'S') : (val >= 0 ? 'E' : 'W');
            const abs = Math.abs(val);
            const deg = Math.floor(abs);
            const min = (abs - deg) * 60;
            const degStr = String(deg).padStart(isLat ? 2 : 3, '0');
            return hem + ' ' + degStr + '\u00B0' + min.toFixed(2).padStart(5, '0') + "'";
        }

        class BaseCustomListMfdPage extends mfdMod.MFDUiPage {
            constructor(props) {
                super(props);
                this.contentRef = sdk.FSComponent.createRef();
                this.rows = [];
                this.selectedIdx = 0;
                this.compiledMap = null;
                this.mapRangeModule = null;
                this.mapRangeController = null;
                try {
                    const gsdk = window.garminsdk;
                    if (sdk.MapSystemBuilder && mfdMod.MapBuilder && mfdMod.MapUserSettings && gsdk && gsdk.UnitsUserSettings) {
                        this.compiledMap = sdk.MapSystemBuilder.create(this.props.bus)
                            .with(mfdMod.MapBuilder.navMap, Object.assign({
                                bingId: 'mfd-page-map',
                                dataUpdateFreq: 15,
                                waypointIconImageCache: mfdMod.MapWaypointIconImageCache.getCache(),
                                waypointStyleFontType: 'Roboto',
                                rangeRingOptions: { showLabel: true },
                                rangeCompassOptions: {
                                    showLabel: true, showHeadingBug: true,
                                    bearingTickMajorLength: 10, bearingTickMinorLength: 5,
                                    bearingLabelFont: 'Roboto-Bold', bearingLabelFontSize: 20
                                },
                                flightPlanner: submenuFms ? submenuFms.flightPlanner : undefined,
                                miniCompassImgSrc: mfdMod.MapBuilder.miniCompassIconSrc(),
                                settingManager: mfdMod.MapUserSettings.getMfdManager(this.props.bus),
                                unitsSettingManager: gsdk.UnitsUserSettings.getManager(this.props.bus),
                                useRangeSettingByDefault: false
                            }, mfdMod.MapBuilder.ownAirplaneIconOptions()))
                            .withProjectedSize(sdk.Vec2Math.create(440, 734))
                            .withDeadZone(sdk.VecNMath.create(4, 0, 56, 0, 0))
                            .withClockUpdate(15)
                            .build('mfd-fplmap');
                        this.mapRangeModule = this.compiledMap.context.model.getModule(gsdk.GarminMapKeys.Range);
                        this.mapRangeController = this.compiledMap.context.getController(gsdk.GarminMapKeys.Range);
                    }
                } catch (e) {
                    this.compiledMap = null;
                }
            }
            syncMapProjectedSize() {
                try {
                    if (!this.compiledMap || !this.compiledMap.context || !this.viewContainerRef || !this.viewContainerRef.instance) {
                        return;
                    }
                    const pageEl = this.viewContainerRef.instance;
                    const paneEl = this.contentRef && this.contentRef.instance;
                    const pRect = typeof pageEl.getBoundingClientRect === 'function' ? pageEl.getBoundingClientRect() : null;
                    const paneRect = (paneEl && typeof paneEl.getBoundingClientRect === 'function') ? paneEl.getBoundingClientRect() : null;
                    let targetW = 440;
                    if (pRect && pRect.width > 0 && paneRect && paneRect.width > 0) {
                        targetW = Math.max(200, Math.min(440, Math.round(pRect.width - paneRect.width)));
                    } else if (pRect && pRect.width > 0 && pRect.width < 876) {
                        const paneW = Math.min(436, Math.round(pRect.width * 0.56));
                        targetW = Math.max(200, Math.min(440, Math.round(pRect.width - paneW)));
                    }
                    const mapNode = typeof pageEl.querySelector === 'function' ? pageEl.querySelector('.mfd-fplmap') : null;
                    if (mapNode && mapNode.style) {
                        mapNode.style.width = targetW + 'px';
                    }
                    const ctx = this.compiledMap.context;
                    if (ctx.projectedSize && typeof ctx.projectedSize.set === 'function') {
                        const curSz = typeof ctx.projectedSize.get === 'function' ? ctx.projectedSize.get() : null;
                        if (!curSz || curSz[0] !== targetW || curSz[1] !== 734) {
                            ctx.projectedSize.set(new Float64Array([targetW, 734]));
                        }
                    }
                } catch (e) {}
            }
            onAfterRender(thisNode) {
                super.onAfterRender(thisNode);
                if (this.compiledMap && this.compiledMap.ref && this.compiledMap.ref.instance) {
                    this.compiledMap.ref.instance.sleep();
                }
            }
            getRootMenuName() { return 'navmap-root'; }
            getTopBoxTitle() { return null; }
            getTopBoxLines() { return []; }
            getListBoxTitle() { return this.getHeaderLeft(); }
            getColHeaders() { return null; }
            getInfoBoxTitle() { return 'Information'; }
            getInfoBoxLines() { return []; }
            getBottomPrompt() { return 'Press FMS CRSR to select  •  MENU for options'; }
            onViewOpened() {
                super.onViewOpened();
                this.props.viewService.clearPageHistory();
                this.props.menuSystem.clear();
                this.props.menuSystem.pushMenu(this.getRootMenuName());
                if (this.compiledMap && this.compiledMap.ref && this.compiledMap.ref.instance) {
                    this.compiledMap.ref.instance.wake();
                }
                this.selectedIdx = 0;
                this.refreshRows();
                this.syncMapProjectedSize();
                const self = this;
                if (typeof setTimeout === 'function') {
                    setTimeout(function () { self.syncMapProjectedSize(); }, 60);
                }
            }
            onViewClosed() {
                super.onViewClosed();
                try { this.setScrollEnabled(false); } catch (e) {}
                if (this.compiledMap && this.compiledMap.ref && this.compiledMap.ref.instance) {
                    this.compiledMap.ref.instance.sleep();
                }
            }
            processHEvent(evt) {
                if (evt === mfdMod.FmsHEvent.RANGE_DEC && this.mapRangeModule && this.mapRangeController) {
                    const idx = Math.max(0, this.mapRangeModule.nominalRangeIndex.get() - 1);
                    this.mapRangeController.setRangeIndex(idx, true);
                    return true;
                }
                if (evt === mfdMod.FmsHEvent.RANGE_INC && this.mapRangeModule && this.mapRangeController) {
                    const maxIdx = this.mapRangeModule.nominalRanges.get().length - 1;
                    const idx = Math.min(maxIdx, this.mapRangeModule.nominalRangeIndex.get() + 1);
                    this.mapRangeController.setRangeIndex(idx, true);
                    return true;
                }
                if (evt === mfdMod.FmsHEvent.UPPER_PUSH) {
                    this.toggleScroll();
                    this.renderDomRows();
                    return true;
                }
                if (this.scrollController.getIsScrollEnabled()) {
                    if (evt === mfdMod.FmsHEvent.LOWER_INC || evt === mfdMod.FmsHEvent.UPPER_INC) {
                        if (this.selectedIdx < this.rows.length - 1) {
                            this.selectedIdx++;
                            this.renderDomRows();
                        }
                        return true;
                    }
                    if (evt === mfdMod.FmsHEvent.LOWER_DEC || evt === mfdMod.FmsHEvent.UPPER_DEC) {
                        if (this.selectedIdx > 0) {
                            this.selectedIdx--;
                            this.renderDomRows();
                        }
                        return true;
                    }
                    if (evt === mfdMod.FmsHEvent.ENT) {
                        return this.onRowEnter(this.rows[this.selectedIdx]);
                    }
                    if (evt === mfdMod.FmsHEvent.CLR) {
                        return this.onRowClr(this.rows[this.selectedIdx]);
                    }
                    if (evt === mfdMod.FmsHEvent.DIRECTTO) {
                        return this.onRowDirectTo(this.rows[this.selectedIdx]);
                    }
                }
                return super.processHEvent(evt);
            }
            onRowEnter() { return false; }
            onRowClr() { return false; }
            onRowDirectTo() { return false; }
            buildGroupBoxEl(titleText, minHeightPx) {
                const wrap = document.createElement('div');
                wrap.className = 'wt-custom-gbox';
                const t = document.createElement('div');
                t.className = 'wt-custom-gbox-title';
                t.textContent = titleText;
                const b = document.createElement('div');
                b.className = 'wt-custom-gbox-body';
                if (minHeightPx) b.style.minHeight = minHeightPx + 'px';
                wrap.appendChild(t);
                wrap.appendChild(b);
                return { wrap: wrap, body: b };
            }
            renderDomRows() {
                ensureCustomModalDom();
                const el = this.contentRef.instance;
                if (!el) return;
                while (el.firstChild) el.removeChild(el.firstChild);

                const topTitle = this.getTopBoxTitle();
                if (topTitle) {
                    const topGb = this.buildGroupBoxEl(topTitle, 38);
                    const topLines = this.getTopBoxLines();
                    for (let i = 0; i < topLines.length; i++) {
                        const ln = document.createElement('div');
                        ln.className = 'wt-custom-info-line';
                        ln.innerHTML = '<span>' + escapeHtmlText(topLines[i][0]) + '</span><span>' + escapeHtmlText(topLines[i][1]) + '</span>';
                        topGb.body.appendChild(ln);
                    }
                    el.appendChild(topGb.wrap);
                }

                const maxVisible = topTitle ? 11 : 13;
                const listGb = this.buildGroupBoxEl(this.getListBoxTitle(), topTitle ? 330 : 390);
                const colHdr = this.getColHeaders();
                if (colHdr) {
                    const ch = document.createElement('div');
                    ch.className = 'wt-custom-colhdr';
                    ch.innerHTML = '<span>' + escapeHtmlText(colHdr[0]) + '</span><span>' + escapeHtmlText(colHdr[1]) + '</span>';
                    listGb.body.appendChild(ch);
                }

                const cursorOn = this.scrollController.getIsScrollEnabled();
                if (this.rows.length === 0) {
                    const empty = document.createElement('div');
                    empty.className = 'wt-custom-page-row';
                    empty.style.color = '#9ca6b2';
                    empty.textContent = this.getEmptyMessage();
                    listGb.body.appendChild(empty);
                } else {
                    const start = Math.max(0, Math.min(this.selectedIdx - Math.floor(maxVisible / 2), Math.max(0, this.rows.length - maxVisible)));
                    const end = Math.min(this.rows.length, start + maxVisible);
                    for (let i = start; i < end; i++) {
                        const r = document.createElement('div');
                        r.className = 'wt-custom-page-row' + ((cursorOn && i === this.selectedIdx) ? ' wt-selected' : '');
                        r.innerHTML = '<span>' + escapeHtmlText(this.rows[i].left) + '</span><span>' + escapeHtmlText(this.rows[i].right) + '</span>';
                        listGb.body.appendChild(r);
                    }
                }
                el.appendChild(listGb.wrap);

                const curRow = this.rows[this.selectedIdx] || null;
                const infoGb = this.buildGroupBoxEl(this.getInfoBoxTitle(), 118);
                const infoLines = this.getInfoBoxLines(curRow);
                for (let j = 0; j < infoLines.length; j++) {
                    const il = document.createElement('div');
                    il.className = 'wt-custom-info-line';
                    il.innerHTML = '<span>' + escapeHtmlText(infoLines[j][0]) + '</span><span>' + escapeHtmlText(infoLines[j][1]) + '</span>';
                    infoGb.body.appendChild(il);
                }
                el.appendChild(infoGb.wrap);

                const pr = document.createElement('div');
                pr.className = 'wt-custom-prompt';
                pr.textContent = this.getBottomPrompt();
                el.appendChild(pr);
                this.syncMapProjectedSize();

                try {
                    const pageEl = this.viewContainerRef && this.viewContainerRef.instance;
                    if (pageEl && typeof el.getBoundingClientRect === 'function') {
                        const paneRect = el.getBoundingClientRect();
                        const mapNode = pageEl.querySelector('.mfd-fplmap');
                        const mapRect = mapNode ? mapNode.getBoundingClientRect() : null;
                        const ok = (paneRect.top >= 46 && paneRect.left >= 320 && paneRect.width >= 320 && paneRect.bottom <= 736 && (!mapRect || (mapRect.width >= 200 && mapRect.right <= paneRect.left + 2))) ? 1 : 0;
                        safeSetSimVar('L:CT182T_DBG_CUSTPAGE_OK', 'Number', ok);
                    }
                } catch (e) {}
            }
            render() {
                if (this.compiledMap && this.compiledMap.map) {
                    return sdk.FSComponent.buildComponent('div', { ref: this.viewContainerRef, class: 'mfd-page' },
                        this.compiledMap.map,
                        sdk.FSComponent.buildComponent('div', { ref: this.contentRef, class: 'wt-custom-pane' }));
                }
                return sdk.FSComponent.buildComponent('div', { ref: this.viewContainerRef, class: 'mfd-page' },
                    sdk.FSComponent.buildComponent('div', { ref: this.contentRef, class: 'wt-custom-pane' }));
            }
        }

        // 1. FPL – Flight Plan Catalog (Item #10)
        class MFDStoredFplCatalogPage extends BaseCustomListMfdPage {
            constructor(props) {
                super(props);
                this._title.set('FPL \u2013 Flight Plan Catalog');
            }
            getRootMenuName() { return 'wt-fpl-catalog-menu'; }
            getTopBoxTitle() { return 'Flight Plan Catalog'; }
            getTopBoxLines() {
                const used = this.rows.length;
                return [['Used   ' + used, 'Empty   ' + Math.max(0, 99 - used)]];
            }
            getListBoxTitle() { return 'Flight Plan List'; }
            getColHeaders() { return ['#    COMMENT', 'WPTS']; }
            getInfoBoxTitle() { return 'Flight Plan Info'; }
            getInfoBoxLines(cur) {
                if (!cur || !cur.rec) {
                    return [['Departure', '______'], ['Destination', '______'], ['Procedures', 'None'], ['Total Waypoints', '0']];
                }
                const orig = cur.rec.originIcao ? sdk.ICAO.getIdent(cur.rec.originIcao).trim() : '______';
                const dst = cur.rec.destIcao ? sdk.ICAO.getIdent(cur.rec.destIcao).trim() : '______';
                const proc = cur.rec.procedures;
                const procLabel = (proc && Array.isArray(proc.tags) && proc.tags.length > 0)
                    ? (proc.appName ? (proc.tags.join('/') + ' (' + proc.appName + ')') : proc.tags.join(' / '))
                    : 'None';
                return [['Departure', orig], ['Destination', dst], ['Procedures', procLabel], ['Total Waypoints', String(cur.wptCnt)]];
            }
            getBottomPrompt() { return 'ENT: Activate  •  MENU: Catalog Options  •  CLR: Delete'; }
            getEmptyMessage() { return 'No stored flight plans (Press New or MENU to store)'; }
            syncSoftkeys() {
                try {
                    const m = pluginMenuSystem && (typeof pluginMenuSystem.getMenu === 'function'
                        ? pluginMenuSystem.getMenu('wt-fpl-catalog-menu')
                        : (pluginMenuSystem.registeredMenus && pluginMenuSystem.registeredMenus['wt-fpl-catalog-menu']));
                    if (!m || typeof m.getItem !== 'function') return;
                    const hasRow = this.rows.length > 0 && !!this.rows[this.selectedIdx];
                    if (m.getItem(4) && m.getItem(4).disabled) m.getItem(4).disabled.set(!hasRow);
                    if (m.getItem(5) && m.getItem(5).disabled) m.getItem(5).disabled.set(!hasRow);
                    if (m.getItem(7) && m.getItem(7).disabled) m.getItem(7).disabled.set(!hasRow);
                } catch (e) {}
            }
            onViewOpened() {
                activeCatalogPage = this;
                super.onViewOpened();
                this.syncSoftkeys();
            }
            refreshRows() {
                const stored = loadStoredFlightPlans();
                this.rows = stored.map(function (rec, idx) {
                    const baseCnt = (rec.originIcao ? 1 : 0) + (Array.isArray(rec.enrouteIcaos) ? rec.enrouteIcaos.length : 0) + (rec.destIcao ? 1 : 0);
                    const wptCnt = Math.max(baseCnt, Number(rec.totalLegs) || 0);
                    const tagStr = (rec.procedures && Array.isArray(rec.procedures.tags) && rec.procedures.tags.length > 0)
                        ? (' [' + rec.procedures.tags.join('/') + ']')
                        : '';
                    return { rec: rec, wptCnt: wptCnt, left: String(idx + 1).padStart(2, ' ') + '   ' + rec.title + tagStr, right: String(wptCnt) };
                });
                if (this.selectedIdx >= this.rows.length) this.selectedIdx = Math.max(0, this.rows.length - 1);
                this.syncSoftkeys();
                this.renderDomRows();
            }
            onRowEnter(row) {
                if (!row || !row.rec) return false;
                const self = this;
                this._lastActivatePromise = activateStoredFlightPlanRecord(row.rec, false).then(function (ok) {
                    if (ok) self.props.viewService.open('FPLPage');
                });
                return true;
            }
            onRowClr(row) {
                if (!row || !row.rec) return false;
                const self = this;
                const recId = row.rec.id;
                const recTitle = row.rec.title || 'Flight Plan';
                const doDelete = function () {
                    const list = loadStoredFlightPlans().filter(function (x) { return x && x.id !== recId; });
                    saveStoredFlightPlans(list);
                    self.refreshRows();
                };
                if (this.props && this.props.viewService) {
                    const msg = this.props.viewService.open('MessageDialog', true);
                    if (msg && typeof msg.setInput === 'function' && msg.onAccept) {
                        msg.setInput({
                            inputString: 'Delete ' + recTitle + '?',
                            hasRejectButton: true
                        }).onAccept.on(function (s, accept) {
                            if (accept) doDelete();
                        });
                        return true;
                    }
                }
                doDelete();
                return true;
            }
            onMenuPressed() {
                const self = this;
                const cur = self.rows[self.selectedIdx];
                let pushedEmptyMenu = false;
                if (self.props && self.props.menuSystem && typeof self.props.menuSystem.pushMenu === 'function') {
                    self.props.menuSystem.pushMenu('empty');
                    pushedEmptyMenu = true;
                }
                const dlg = self.props.viewService.open('PageMenuDialog');
                dlg.setMenuItems([
                    {
                        id: 'cat-act',
                        renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Activate Flight Plan'); },
                        isEnabled: !!cur,
                        action: function () { if (cur) self.onRowEnter(cur); }
                    },
                    {
                        id: 'cat-inv',
                        renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Activate Inverted'); },
                        isEnabled: !!cur,
                        action: function () {
                            if (cur) activateStoredFlightPlanRecord(cur.rec, true).then(function (ok) { if (ok) self.props.viewService.open('FPLPage'); });
                        }
                    },
                    {
                        id: 'cat-store',
                        renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Store Active Flight Plan'); },
                        isEnabled: true,
                        action: function () { storeCurrentPrimaryFlightPlan(); self.refreshRows(); }
                    },
                    {
                        id: 'cat-del',
                        renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Delete Flight Plan'); },
                        isEnabled: !!cur,
                        action: function () { if (cur) self.onRowClr(cur); }
                    }
                ]);
                if (pushedEmptyMenu && dlg && dlg.onClose && typeof dlg.onClose.on === 'function') {
                    const onCatDlgClose = function () {
                        try {
                            if (typeof dlg.onClose.off === 'function') dlg.onClose.off(onCatDlgClose);
                            self.props.menuSystem.back();
                        } catch (e) {}
                    };
                    dlg.onClose.on(onCatDlgClose);
                }
                return true;
            }
        }

        // 2. WPT – User WPT Information (Item #11)
        class MFDUserWptInfoPage extends BaseCustomListMfdPage {
            constructor(props) {
                super(props);
                this._title.set('WPT \u2013 User WPT Information');
            }
            getRootMenuName() { return 'wt-user-wpt-menu'; }
            getListBoxTitle() { return 'User Waypoint List (' + this.rows.length + ')'; }
            getColHeaders() { return ['IDENTIFIER', 'LAT / LON']; }
            getInfoBoxTitle() { return 'Information'; }
            getInfoBoxLines(cur) {
                if (!cur || !cur.u) {
                    return [['Identifier', '______'], ['Latitude', '__\u00B0__.__\''], ['Longitude', '___\u00B0__.__\'']];
                }
                return [
                    ['Identifier', cur.u.ident],
                    ['Latitude', formatDegMinCoord(cur.u.lat, true)],
                    ['Longitude', formatDegMinCoord(cur.u.lon, false)]
                ];
            }
            getBottomPrompt() { return 'New / ENT: Create WPT  •  D\u2192: Direct  •  CLR: Delete'; }
            getEmptyMessage() { return 'No User Waypoints defined (Press New or MENU)'; }
            syncSoftkeys() {
                try {
                    const m = pluginMenuSystem && (typeof pluginMenuSystem.getMenu === 'function'
                        ? pluginMenuSystem.getMenu('wt-user-wpt-menu')
                        : (pluginMenuSystem.registeredMenus && pluginMenuSystem.registeredMenus['wt-user-wpt-menu']));
                    if (!m || typeof m.getItem !== 'function') return;
                    const hasRow = this.rows.length > 0 && !!this.rows[this.selectedIdx];
                    if (m.getItem(7) && m.getItem(7).disabled) m.getItem(7).disabled.set(!hasRow);
                } catch (e) {}
            }
            onViewOpened() {
                activeUserWptPage = this;
                super.onViewOpened();
                this.syncSoftkeys();
            }
            refreshRows() {
                const list = loadStoredUserWaypoints();
                this.rows = list.map(function (u) {
                    return { u: u, left: u.ident, right: formatDegMinCoord(u.lat, true) + ' ' + formatDegMinCoord(u.lon, false) };
                });
                if (this.selectedIdx >= this.rows.length) this.selectedIdx = Math.max(0, this.rows.length - 1);
                this.syncSoftkeys();
                this.renderDomRows();
            }
            onRowEnter() {
                openCreateUserWaypointDialog();
                return true;
            }
            onRowClr(row) {
                if (!row || !row.u) return false;
                const self = this;
                const ident = row.u.ident;
                const doDelete = function () {
                    deletePersistedUserWaypoint(ident);
                    self.refreshRows();
                };
                if (this.props && this.props.viewService) {
                    const msg = this.props.viewService.open('MessageDialog', true);
                    if (msg && typeof msg.setInput === 'function' && msg.onAccept) {
                        msg.setInput({
                            inputString: 'Delete User WPT ' + ident + '?',
                            hasRejectButton: true
                        }).onAccept.on(function (s, accept) {
                            if (accept) doDelete();
                        });
                        return true;
                    }
                }
                doDelete();
                return true;
            }
            onRowDirectTo(row) {
                if (!row || !row.u) return false;
                this.props.viewService.open('DirectTo').setInput({ icao: makeUserIcao(row.u.ident) });
                return true;
            }
            onMenuPressed() {
                openCreateUserWaypointDialog();
                return true;
            }
        }

        // 3. NRST – Nearest User WPTs (Item #13a)
        class MFDNearestUserWptsPage extends BaseCustomListMfdPage {
            constructor(props) {
                super(props);
                this._title.set('NRST \u2013 Nearest User Waypoints');
            }
            getListBoxTitle() { return 'Nearest User'; }
            getColHeaders() { return ['IDENTIFIER', 'BRG      DIS']; }
            getInfoBoxTitle() { return 'Information'; }
            getInfoBoxLines(cur) {
                if (!cur || !cur.u) {
                    return [['Comment', 'NONE WITHIN 200NM'], ['Latitude', '__\u00B0__.__\''], ['Longitude', '___\u00B0__.__\'']];
                }
                return [
                    ['Comment', cur.u.name || 'USER WAYPOINT'],
                    ['Latitude', formatDegMinCoord(cur.u.lat, true)],
                    ['Longitude', formatDegMinCoord(cur.u.lon, false)]
                ];
            }
            getBottomPrompt() { return 'Press FMS CRSR to select  •  D\u2192 for Direct-To'; }
            getEmptyMessage() { return 'NONE WITHIN 200 NM'; }
            onViewOpened() {
                activeNearestUserWptsPage = this;
                super.onViewOpened();
            }
            refreshRows() {
                const pos = getPlaneCoordinates();
                const list = loadStoredUserWaypoints().map(function (u) {
                    const dNm = pos ? computeDistanceRad(pos.lat, pos.lon, u.lat, u.lon) * (180 / Math.PI) * 60 : 0;
                    const brg = pos ? (Math.round(trueBearingToMagnetic(computeBearingDegTrue(pos.lat, pos.lon, u.lat, u.lon), pos.lat, pos.lon)) % 360) : 360;
                    return { u: u, dNm: dNm, brg: brg === 0 ? 360 : brg };
                }).filter(function (x) { return x.dNm <= 200; });
                list.sort(function (a, b) { return a.dNm - b.dNm; });
                this.rows = list.map(function (x) {
                    return { u: x.u, left: x.u.ident, right: String(x.brg).padStart(3, '0') + '\u00B0   ' + x.dNm.toFixed(1) + 'NM' };
                });
                if (this.selectedIdx >= this.rows.length) this.selectedIdx = Math.max(0, this.rows.length - 1);
                this.renderDomRows();
            }
            onRowDirectTo(row) {
                if (!row || !row.u) return false;
                this.props.viewService.open('DirectTo').setInput({ icao: makeUserIcao(row.u.ident) });
                return true;
            }
        }

        // 4. NRST – Nearest Frequencies (ARTCC / Approach / Tower / CTAF / ATIS) (Item #13b)
        class MFDNearestFrequenciesPage extends BaseCustomListMfdPage {
            constructor(props) {
                super(props);
                this._title.set('NRST \u2013 Nearest Frequencies');
            }
            getListBoxTitle() { return 'Nearest Frequencies'; }
            getColHeaders() { return ['FACILITY / TYPE', 'FREQUENCY']; }
            getInfoBoxTitle() { return 'Selected Frequency'; }
            getInfoBoxLines(cur) {
                if (!cur || !cur.entry) {
                    return [['Facility', '______'], ['Distance', '--.- NM'], ['Action', 'Press ENT to tune COM Standby']];
                }
                return [
                    ['Facility', cur.entry.ident + (cur.entry.facName ? (' \u2014 ' + cur.entry.facName.substr(0, 18)) : '')],
                    ['Type / Dist', cur.entry.name + '  (' + cur.entry.dNm.toFixed(1) + ' NM)'],
                    ['Standby Tune', cur.entry.mhz.toFixed(3) + ' MHz  [Press ENT]']
                ];
            }
            getBottomPrompt() { return 'Press FMS CRSR & ENT to load into COM Standby'; }
            getEmptyMessage() { return 'Searching nearby frequencies...'; }
            onViewOpened() {
                const self = this;
                const FST = sdk.FacilitySearchType || {};
                if (FST.Airport !== undefined) {
                    refreshNearestForType(FST.Airport, null, false, function () {
                        self.refreshRows();
                    });
                }
                super.onViewOpened();
            }
            refreshRows() {
                const pos = getPlaneCoordinates();
                const entries = [];
                for (const fac of facilityDirectory.values()) {
                    if (!Array.isArray(fac.frequencies) || fac.frequencies.length === 0 || isNaN(fac.lat)) continue;
                    const dNm = pos ? computeDistanceRad(pos.lat, pos.lon, fac.lat, fac.lon) * (180 / Math.PI) * 60 : 0;
                    if (dNm > 100) continue;
                    for (let i = 0; i < fac.frequencies.length; i++) {
                        const fq = fac.frequencies[i];
                        if (!fq || typeof fq.freqMHz !== 'number' || fq.freqMHz < 118 || fq.freqMHz > 137) continue;
                        entries.push({
                            ident: fac.ident,
                            facName: fac.name || '',
                            name: cleanTranslatedStr(fq.name || 'COM'),
                            mhz: fq.freqMHz,
                            dNm: dNm
                        });
                    }
                }
                entries.sort(function (a, b) { return a.dNm - b.dNm; });
                safeSetSimVar('L:CT182T_DBG_NRST_FREQ_CNT', 'Number', entries.length);
                this.rows = entries.slice(0, 40).map(function (e) {
                    return {
                        mhz: e.mhz,
                        entry: e,
                        left: e.ident + '  ' + e.name.substr(0, 18),
                        right: e.mhz.toFixed(3)
                    };
                });
                if (this.selectedIdx >= this.rows.length) this.selectedIdx = Math.max(0, this.rows.length - 1);
                this.renderDomRows();
            }
            onRowEnter(row) {
                if (!row || !row.mhz) return false;
                try {
                    const hz = Math.round(row.mhz * 1000000);
                    const freqStr = row.mhz.toFixed(3);
                    let tunedViaBus = false;
                    // Route to whichever COM tuning box (COM1 or COM2) is currently selected via WTG1000's native bus event
                    if (submenuBus && typeof submenuBus.getPublisher === 'function') {
                        try {
                            submenuBus.getPublisher().pub('standby_com_freq', freqStr, true, false);
                            tunedViaBus = true;
                        } catch (eBus) {}
                    }
                    if (!tunedViaBus && typeof SimVar !== 'undefined') {
                        const kEvt = (activeComTuningIndex === 2) ? 'K:COM2_STBY_RADIO_SET_HZ' : 'K:COM_STBY_RADIO_SET_HZ';
                        SimVar.SetSimVarValue(kEvt, 'Hz', hz);
                    }
                    safeSetSimVar('L:CT182T_DBG_TUNED_HZ', 'Number', hz);
                } catch (e) {}
                return true;
            }
        }

        // 5. AUX – GPS Status (Constellation, Satellite Status, WAAS/SBAS, RAIM Prediction, Signal Strength)
        let activeGpsStatusPage = null;
        let activeSystemStatusPage = null;
        if (mfdMod.SoftKeyMenu && typeof pluginMenuSystem.addMenu === 'function') {
            const gpsMenu = new mfdMod.SoftKeyMenu(pluginMenuSystem);
            const gpsEngHandler = function () { triggerAircraftEngineSoftkey(pluginMenuSystem, gpsEngHandler); };
            gpsMenu.addItem(0, 'Engine', gpsEngHandler);
            gpsMenu.addItem(2, 'GPS1', function () {
                if (activeGpsStatusPage) activeGpsStatusPage.selectReceiver(1);
            }, true);
            gpsMenu.addItem(3, 'GPS2', function () {
                if (activeGpsStatusPage) activeGpsStatusPage.selectReceiver(2);
            }, false);
            gpsMenu.addItem(5, 'RAIM', function () {
                if (activeGpsStatusPage) activeGpsStatusPage.selectRightMode('raim');
            }, true);
            gpsMenu.addItem(6, 'SBAS', function () {
                if (activeGpsStatusPage) activeGpsStatusPage.selectRightMode('sbas');
            }, false);
            gpsMenu.addItem(11, 'Checklist', function () {}, undefined, true);
            pluginMenuSystem.addMenu('wt-gps-status-menu', gpsMenu);

            const sysMenu = new mfdMod.SoftKeyMenu(pluginMenuSystem);
            const sysEngHandler = function () { triggerAircraftEngineSoftkey(pluginMenuSystem, sysEngHandler); };
            sysMenu.addItem(0, 'Engine', sysEngHandler);
            sysMenu.addItem(2, 'LRU', function () {
                if (activeSystemStatusPage) activeSystemStatusPage.selectSection('lru');
            }, false);
            sysMenu.addItem(3, 'ARFRM', function () {
                if (activeSystemStatusPage) activeSystemStatusPage.selectSection('arfrm');
            }, false);
            sysMenu.addItem(4, 'MFD1 DB', function () {
                if (activeSystemStatusPage) activeSystemStatusPage.toggleDatabaseSoftkey();
            }, false);
            sysMenu.addItem(7, 'ANN Test', function () {
                if (activeSystemStatusPage) activeSystemStatusPage.triggerAnnTest();
            }, false);
            sysMenu.addItem(11, 'Checklist', function () {}, undefined, true);
            pluginMenuSystem.addMenu('wt-system-status-menu', sysMenu);
        }

        const BASE_GPS_SATELLITES = [
            { prn: '002', az: 354, el: 56, snr1: 84, snr2: 80, locked: true, waas: false },
            { prn: '005', az: 52,  el: 67, snr1: 91, snr2: 88, locked: true, waas: false },
            { prn: '007', az: 110, el: 39, snr1: 76, snr2: 79, locked: true, waas: false },
            { prn: '008', az: 146, el: 18, snr1: 48, snr2: 52, locked: false, waas: false },
            { prn: '010', az: 186, el: 62, snr1: 89, snr2: 85, locked: true, waas: false },
            { prn: '012', az: 224, el: 45, snr1: 80, snr2: 83, locked: true, waas: false },
            { prn: '013', az: 268, el: 74, snr1: 95, snr2: 92, locked: true, waas: false },
            { prn: '015', az: 306, el: 52, snr1: 87, snr2: 90, locked: true, waas: false },
            { prn: '018', az: 28,  el: 27, snr1: 70, snr2: 74, locked: true, waas: false },
            { prn: '020', az: 84,  el: 78, snr1: 93, snr2: 96, locked: true, waas: false },
            { prn: '024', az: 245, el: 25, snr1: 67, snr2: 70, locked: true, waas: false },
            { prn: '029', az: 328, el: 32, snr1: 77, snr2: 74, locked: true, waas: false },
            { prn: '131', az: 206, el: 33, snr1: 85, snr2: 83, locked: true, waas: true },
            { prn: '135', az: 192, el: 36, snr1: 88, snr2: 87, locked: true, waas: true },
            { prn: '138', az: 164, el: 30, snr1: 82, snr2: 84, locked: true, waas: true }
        ];

        const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

        class MFDGpsStatusPage extends mfdMod.MFDUiPage {
            constructor(props) {
                super(props);
                this._title.set('Aux \u2013 GPS Status');
                this.contentRef = sdk.FSComponent.createRef();
                this.selectedRx = 1; // 1 = GPS1, 2 = GPS2
                this.rightMode = 'raim'; // 'raim' | 'sbas'
                this.focusedField = 0; // RAIM: 0=WPT, 1=ARV Hour (HH), 2=ARV Min (MM), 3=ARV Date, 4=Compute RAIM?; SBAS: 0=EGNOS, 1=MSAS, 2=WAAS
                this.raimWptIdent = '';
                this.raimMinOffset = 15;
                this.raimDayOffset = 0;
                this.raimManualHour = null;
                this.raimManualMinute = null;
                this._lastDisplayedArvHour = 0;
                this._lastDisplayedArvMin = 15;
                this.raimUserEditedWpt = false;
                this.raimUserEditedTime = false;
                this.raimUserEditedDate = false;
                this._lastAutoPlanKey = '';
                this.raimState = 0; // 0=Compute RAIM?, 1=Computing Availability, 2=RAIM Available, 3=RAIM Not Available
                this.egnosEnabled = true;
                this.msasEnabled = true;
                this.waasEnabled = true; // Always true per training spec unless external L:CT182T_FAIL_WAAS == 1
                this._tickTimer = null;
                this._raimTimer = null;
            }
            syncSoftkeys() {
                try {
                    const m = pluginMenuSystem && (typeof pluginMenuSystem.getMenu === 'function'
                        ? pluginMenuSystem.getMenu('wt-gps-status-menu')
                        : (pluginMenuSystem.registeredMenus && pluginMenuSystem.registeredMenus['wt-gps-status-menu']));
                    if (!m || typeof m.getItem !== 'function') return;
                    if (m.getItem(2) && m.getItem(2).value) m.getItem(2).value.set(this.selectedRx === 1);
                    if (m.getItem(3) && m.getItem(3).value) m.getItem(3).value.set(this.selectedRx === 2);
                    if (m.getItem(5) && m.getItem(5).value) m.getItem(5).value.set(this.rightMode === 'raim');
                    if (m.getItem(6) && m.getItem(6).value) m.getItem(6).value.set(this.rightMode === 'sbas');
                } catch (e) {}
            }
            selectReceiver(rx) {
                this.selectedRx = rx === 2 ? 2 : 1;
                this.syncSoftkeys();
                this.renderGpsDom();
            }
            selectRightMode(mode) {
                this.rightMode = mode === 'sbas' ? 'sbas' : 'raim';
                this.focusedField = 0;
                this.syncSoftkeys();
                this.renderGpsDom();
            }
            resolveDefaultRaimTarget(zuluSec, gsKts) {
                let targetIdent = '';
                let targetGlobalIdx = -1;
                let hasPlan = false;
                let planLen = 0;
                try {
                    let fms = submenuFms || failureRuntime.fms || (this.props && this.props.fms) || null;
                    if (!fms && typeof document !== 'undefined' && typeof document.querySelector === 'function') {
                        const mfdEl = document.querySelector('wtg1000-mfd');
                        if (mfdEl && mfdEl.fms) fms = mfdEl.fms;
                    }
                    const extractLegIdent = function (ld) {
                        if (!ld) return '';
                        if (ld.leg && ld.leg.fixIcao) {
                            const id = sdk.ICAO.getIdent(ld.leg.fixIcao).trim();
                            if (id) return id;
                        }
                        if (ld.name) return String(ld.name).trim();
                        return '';
                    };
                    const isRunwayLeg = function (ld) {
                        if (!ld) return false;
                        const fixIcao = (ld.leg && ld.leg.fixIcao) ? String(ld.leg.fixIcao) : '';
                        if (fixIcao.charAt(0) === 'R') return true;
                        const nm = extractLegIdent(ld);
                        return /^RW\d{1,2}[LCRW]?$/i.test(nm);
                    };

                    if (fms && typeof fms.hasPrimaryFlightPlan === 'function' && fms.hasPrimaryFlightPlan()) {
                        const plan = fms.getPrimaryFlightPlan();
                        const destIcao = plan && plan.destinationAirport ? String(plan.destinationAirport) : '';
                        const destAirportIdent = destIcao ? sdk.ICAO.getIdent(destIcao).trim() : '';

                        if (plan && (plan.length > 0 || destAirportIdent)) {
                            hasPlan = true;
                            planLen = Number(plan.length) || 0;
                            const FST = sdk.FlightPlanSegmentType || {};
                            const FTF = sdk.FixTypeFlags || {};
                            const LDF = sdk.LegDefinitionFlags || {};
                            const mapFlag = FTF.MAP || 4;
                            const missedFlag = LDF.MissedApproach || 2;
                            const apprSegType = FST.Approach !== undefined ? FST.Approach : 5;

                            // 1) Find ETA target leg index (loaded approach MAPt if present, else final non-missed leg in FPL)
                            let fallbackLegIdent = '';
                            const segIter = (typeof plan.segments === 'function') ? Array.from(plan.segments()) : [];
                            for (let s = 0; s < segIter.length; s++) {
                                const seg = segIter[s];
                                if (!seg || seg.segmentType !== apprSegType || !seg.legs || seg.legs.length === 0) continue;
                                let mapIdx = -1;
                                let lastNonMissedIdx = -1;
                                for (let l = 0; l < seg.legs.length; l++) {
                                    const ld = seg.legs[l];
                                    if (!ld) continue;
                                    const isMissed = ((Number(ld.flags) || 0) & missedFlag) !== 0;
                                    if (isMissed) continue;
                                    const id = extractLegIdent(ld);
                                    if (!id) continue;
                                    lastNonMissedIdx = seg.offset + l;
                                    if (ld.leg && ((Number(ld.leg.fixTypeFlags) || 0) & mapFlag) !== 0) {
                                        mapIdx = seg.offset + l;
                                    }
                                }
                                const chosen = mapIdx >= 0 ? mapIdx : lastNonMissedIdx;
                                if (chosen >= 0) {
                                    targetGlobalIdx = chosen;
                                    const chosenLd = plan.tryGetLeg(chosen);
                                    if (chosenLd && !isRunwayLeg(chosenLd)) {
                                        fallbackLegIdent = extractLegIdent(chosenLd);
                                    }
                                    break;
                                }
                            }

                            // Scan backwards for final non-missed leg (also handles enroute-only FPLs without destinationAirport set)
                            let lastEnrIdent = '';
                            let lastEnrAirportIdent = '';
                            for (let g = planLen - 1; g >= 0; g--) {
                                const ld = plan.tryGetLeg(g);
                                if (!ld || (((Number(ld.flags) || 0) & missedFlag) !== 0)) continue;
                                const id = extractLegIdent(ld);
                                if (!id) continue;
                                if (targetGlobalIdx < 0) targetGlobalIdx = g;
                                const fixIcao = (ld.leg && ld.leg.fixIcao) ? String(ld.leg.fixIcao) : '';
                                if (!lastEnrAirportIdent && fixIcao.charAt(0) === 'A') {
                                    lastEnrAirportIdent = id;
                                }
                                if (!lastEnrIdent && !isRunwayLeg(ld)) {
                                    lastEnrIdent = id;
                                }
                            }

                            // Destination ident priority:
                            //   1) Explicit FPL destination airport (plan.destinationAirport, e.g. KPAE)
                            //   2) Last airport leg in FPL (e.g. enroute-only FPL KAWO -> KPAE)
                            //   3) Final non-runway waypoint / approach MAPt in FPL
                            targetIdent = destAirportIdent || lastEnrAirportIdent || lastEnrIdent || fallbackLegIdent;

                            // Compute live FPL ETE / ETA to targetGlobalIdx
                            if (targetIdent && targetGlobalIdx >= 0 && planLen > 0) {
                                const actIdx = Math.max(0, Math.min(planLen - 1, Number(plan.activeLateralLeg) || 0));
                                let totalMeters = 0;
                                if (targetGlobalIdx >= actIdx) {
                                    const isPrimaryPlanActive = !(fms.flightPlanner && typeof fms.flightPlanner.activePlanIndex === 'number' && fms.flightPlanner.activePlanIndex !== 0);
                                    let activeRemMeters = -1;
                                    if (isPrimaryPlanActive) {
                                        try {
                                            if (typeof SimVar !== 'undefined') {
                                                const wpDist = Number(SimVar.GetSimVarValue('GPS WP DISTANCE', 'meters'));
                                                if (isFinite(wpDist) && wpDist > 10) activeRemMeters = wpDist;
                                            }
                                        } catch (e) {}
                                    }
                                    for (let g = actIdx; g <= targetGlobalIdx; g++) {
                                        const ld = plan.tryGetLeg(g);
                                        if (!ld) continue;
                                        if (g === actIdx && activeRemMeters >= 0) {
                                            totalMeters += activeRemMeters;
                                        } else {
                                            const dLeg = (ld.calculated && isFinite(ld.calculated.distance)) ? Number(ld.calculated.distance) : 0;
                                            totalMeters += Math.max(0, dLeg);
                                        }
                                    }
                                }
                                let speedKts = (isFinite(gsKts) && gsKts >= 25) ? gsKts : 0;
                                if (speedKts < 25) {
                                    try {
                                        const tas = typeof SimVar !== 'undefined' ? Number(SimVar.GetSimVarValue('AIRSPEED TRUE', 'knots')) : 0;
                                        speedKts = (isFinite(tas) && tas >= 35) ? tas : 110;
                                    } catch (e) { speedKts = 110; }
                                }
                                const distNm = totalMeters / 1852;
                                const eteMin = (targetGlobalIdx < actIdx || distNm < 0.1)
                                    ? 0
                                    : Math.max(1, Math.round((distNm / speedKts) * 60));
                                const curTotalMin = Math.floor((Number(zuluSec) || 0) / 60);
                                const dayRoll = Math.floor((curTotalMin + eteMin) / 1440);
                                return {
                                    ident: targetIdent,
                                    minOffset: eteMin,
                                    dayOffset: dayRoll,
                                    planKey: targetIdent + '@' + planLen + ':' + targetGlobalIdx,
                                    hasFplEta: true
                                };
                            } else if (targetIdent) {
                                return {
                                    ident: targetIdent,
                                    minOffset: 15,
                                    dayOffset: 0,
                                    planKey: targetIdent + '@' + planLen,
                                    hasFplEta: false
                                };
                            }
                        }
                    }

                    // Fallback: Active Direct-To Random flight plan (activePlanIndex === 1) when primary FPL is empty
                    if (!targetIdent && fms && fms.flightPlanner && typeof fms.flightPlanner.hasActiveFlightPlan === 'function' && fms.flightPlanner.hasActiveFlightPlan()) {
                        const activePlan = fms.flightPlanner.getActiveFlightPlan();
                        if (activePlan && activePlan.length > 0) {
                            for (let g = activePlan.length - 1; g >= 0; g--) {
                                const ld = activePlan.tryGetLeg(g);
                                if (!ld || isRunwayLeg(ld)) continue;
                                const id = extractLegIdent(ld);
                                if (id) {
                                    targetIdent = id;
                                    hasPlan = true;
                                    planLen = activePlan.length;
                                    let wpDist = 0;
                                    try {
                                        if (typeof SimVar !== 'undefined') {
                                            wpDist = Number(SimVar.GetSimVarValue('GPS WP DISTANCE', 'meters')) || 0;
                                        }
                                    } catch (e) {}
                                    if (wpDist > 10) {
                                        let speedKts = (isFinite(gsKts) && gsKts >= 25) ? gsKts : 110;
                                        const eteMin = Math.max(1, Math.round(((wpDist / 1852) / speedKts) * 60));
                                        const curTotalMin = Math.floor((Number(zuluSec) || 0) / 60);
                                        return {
                                            ident: targetIdent,
                                            minOffset: eteMin,
                                            dayOffset: Math.floor((curTotalMin + eteMin) / 1440),
                                            planKey: 'DTO:' + targetIdent + '@' + planLen,
                                            hasFplEta: true
                                        };
                                    }
                                    break;
                                }
                            }
                        }
                    }

                    const FST = sdk.FacilitySearchType || {};
                    const aptSess = nearestSessions.get(FST.Airport !== undefined ? FST.Airport : 1);
                    if (aptSess && aptSess.sortedItems && aptSess.sortedItems.length > 0) {
                        targetIdent = aptSess.sortedItems[0].ident;
                    }
                } catch (e) {}
                return {
                    ident: targetIdent || 'KPAE',
                    minOffset: 15,
                    dayOffset: 0,
                    planKey: hasPlan ? (targetIdent + '@' + planLen) : '',
                    hasFplEta: false
                };
            }
            ensureDefaultRaimWaypoint(zuluSec, gsKts) {
                const target = this.resolveDefaultRaimTarget(zuluSec, gsKts);
                if (target.planKey && target.planKey !== this._lastAutoPlanKey) {
                    this._lastAutoPlanKey = target.planKey;
                    this.raimUserEditedWpt = false;
                    this.raimUserEditedTime = false;
                    this.raimManualHour = null;
                    this.raimManualMinute = null;
                    this.raimUserEditedDate = false;
                }
                if (!this.raimUserEditedWpt || !this.raimWptIdent) {
                    this.raimWptIdent = target.ident;
                }
                if (!this.raimUserEditedTime && target.hasFplEta) {
                    this.raimMinOffset = target.minOffset;
                }
                if (!this.raimUserEditedDate && target.hasFplEta) {
                    this.raimDayOffset = target.dayOffset;
                }
            }
            onViewOpened() {
                super.onViewOpened();
                activeGpsStatusPage = this;
                this.props.viewService.clearPageHistory();
                this.props.menuSystem.clear();
                this.props.menuSystem.pushMenu('wt-gps-status-menu');
                this.setScrollEnabled(false);
                this.syncSoftkeys();
                this.renderGpsDom();
                const self = this;
                if (this._tickTimer) clearInterval(this._tickTimer);
                if (typeof setInterval === 'function') {
                    this._tickTimer = setInterval(function () {
                        if (submenuViewService && submenuViewService.openPageKey.get() === 'GPSStatusPage') {
                            self.renderGpsDom();
                        }
                    }, 1000);
                }
            }
            onViewClosed() {
                super.onViewClosed();
                this.setScrollEnabled(false);
                if (this._tickTimer) {
                    clearInterval(this._tickTimer);
                    this._tickTimer = null;
                }
                if (this._raimTimer) {
                    clearTimeout(this._raimTimer);
                    this._raimTimer = null;
                }
            }
            triggerRaimCheck() {
                const self = this;
                if (this._raimTimer) clearTimeout(this._raimTimer);
                this.raimState = 1; // Computing Availability
                safeSetSimVar('L:CT182T_GPS_RAIM_STATE', 'Number', 1);
                this.renderGpsDom();
                if (typeof setTimeout === 'function') {
                    this._raimTimer = setTimeout(function () {
                        self._raimTimer = null;
                        let failRaim = 0;
                        try {
                            const eff = typeof computeEffectiveAvionicsFailureState === 'function' ? computeEffectiveAvionicsFailureState() : null;
                            if (eff) {
                                failRaim = (eff.raimFail || eff.gpsBothFail) ? 1 : 0;
                            } else {
                                failRaim = Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_RAIM', 'Number') || SimVar.GetSimVarValue('L:CT182T_FAIL_RAIM', 'Number') || 0);
                            }
                        } catch (e) {}
                        self.raimState = failRaim > 0 ? 3 : 2; // Always 2 ('RAIM Available') unless external failure injected
                        safeSetSimVar('L:CT182T_GPS_RAIM_STATE', 'Number', self.raimState);
                        self.renderGpsDom();
                    }, 350);
                } else {
                    this.raimState = 2;
                    safeSetSimVar('L:CT182T_GPS_RAIM_STATE', 'Number', 2);
                    this.renderGpsDom();
                }
            }
            openRaimWaypointPicker(openSubmenu) {
                const self = this;
                if (!this.props.viewService) return false;
                if (openSubmenu) autoOpenSubmenuUntil = Date.now() + 800;
                const wptDlg = this.props.viewService.open('WptInfo', true);
                if (wptDlg && wptDlg.onAccept) {
                    wptDlg.onAccept.on(function (sender, fac) {
                        if (fac && fac.icao) {
                            self.raimWptIdent = sdk.ICAO.getIdent(fac.icao).trim();
                            self.raimUserEditedWpt = true;
                            self.raimState = 0;
                            safeSetSimVar('L:CT182T_GPS_RAIM_STATE', 'Number', 0);
                            self.focusedField = 1; // Advance to ARV Time
                            self.renderGpsDom();
                        }
                    });
                }
                return true;
            }
            onMenuPressed() {
                const self = this;
                const otherRx = self.selectedRx === 1 ? 2 : 1;
                let pushedEmptyMenu = false;
                if (self.props && self.props.menuSystem && typeof self.props.menuSystem.pushMenu === 'function') {
                    self.props.menuSystem.pushMenu('empty');
                    pushedEmptyMenu = true;
                }
                const dlg = self.props.viewService.open('PageMenuDialog', true);
                dlg.setMenuItems([
                    {
                        id: 'gps-switch-rx',
                        renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Select GPS ' + otherRx); },
                        isEnabled: true,
                        action: function () { self.selectReceiver(otherRx); }
                    },
                    {
                        id: 'gps-raim-ppos',
                        renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Set WPT to Present Position'); },
                        isEnabled: self.rightMode === 'raim',
                        action: function () {
                            self.raimWptIdent = 'PPOS';
                            self.raimUserEditedWpt = true;
                            self.raimState = 0;
                            safeSetSimVar('L:CT182T_GPS_RAIM_STATE', 'Number', 0);
                            self.setScrollEnabled(true);
                            self.focusedField = 4; // Ready on Compute RAIM?
                            self.renderGpsDom();
                        }
                    },
                    {
                        id: 'gps-raim-auto-fpl',
                        renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Reset to FPL Dest / ETA'); },
                        isEnabled: self.rightMode === 'raim',
                        action: function () {
                            self.raimUserEditedWpt = false;
                            self.raimUserEditedTime = false;
                            self.raimManualHour = null;
                            self.raimManualMinute = null;
                            self.raimUserEditedDate = false;
                            self.raimState = 0;
                            safeSetSimVar('L:CT182T_GPS_RAIM_STATE', 'Number', 0);
                            self.renderGpsDom();
                        }
                    }
                ]);
                if (pushedEmptyMenu && dlg && dlg.onClose && typeof dlg.onClose.on === 'function') {
                    const onGpsDlgClose = function () {
                        try {
                            if (typeof dlg.onClose.off === 'function') dlg.onClose.off(onGpsDlgClose);
                            self.props.menuSystem.back();
                        } catch (e) {}
                    };
                    dlg.onClose.on(onGpsDlgClose);
                }
                return true;
            }
            processHEvent(evt) {
                if (evt === mfdMod.FmsHEvent.UPPER_PUSH) {
                    this.toggleScroll();
                    if (this.scrollController.getIsScrollEnabled() && this.rightMode === 'raim') {
                        this.focusedField = 0;
                    }
                    this.renderGpsDom();
                    return true;
                }
                if (evt === mfdMod.FmsHEvent.MENU) {
                    return this.onMenuPressed();
                }
                if (this.scrollController.getIsScrollEnabled()) {
                    const maxIdx = this.rightMode === 'raim' ? 4 : 2;
                    if (evt === mfdMod.FmsHEvent.LOWER_INC) {
                        this.focusedField = Math.min(maxIdx, this.focusedField + 1);
                        this.renderGpsDom();
                        return true;
                    }
                    if (evt === mfdMod.FmsHEvent.LOWER_DEC) {
                        this.focusedField = Math.max(0, this.focusedField - 1);
                        this.renderGpsDom();
                        return true;
                    }
                    if (this.rightMode === 'raim') {
                        if (this.focusedField === 0 && (evt === mfdMod.FmsHEvent.UPPER_INC || evt === mfdMod.FmsHEvent.UPPER_DEC)) {
                            return this.openRaimWaypointPicker(evt === mfdMod.FmsHEvent.UPPER_DEC);
                        }
                        if (this.focusedField === 1 && (evt === mfdMod.FmsHEvent.UPPER_INC || evt === mfdMod.FmsHEvent.UPPER_DEC)) {
                            if (!this.raimUserEditedTime || this.raimManualHour === null || this.raimManualMinute === null) {
                                this.raimManualHour = this._lastDisplayedArvHour;
                                this.raimManualMinute = this._lastDisplayedArvMin;
                            }
                            this.raimUserEditedTime = true;
                            this.raimManualHour = (this.raimManualHour + (evt === mfdMod.FmsHEvent.UPPER_INC ? 1 : -1) + 24) % 24;
                            this.raimState = 0;
                            safeSetSimVar('L:CT182T_GPS_RAIM_STATE', 'Number', 0);
                            this.renderGpsDom();
                            return true;
                        }
                        if (this.focusedField === 2 && (evt === mfdMod.FmsHEvent.UPPER_INC || evt === mfdMod.FmsHEvent.UPPER_DEC)) {
                            if (!this.raimUserEditedTime || this.raimManualHour === null || this.raimManualMinute === null) {
                                this.raimManualHour = this._lastDisplayedArvHour;
                                this.raimManualMinute = this._lastDisplayedArvMin;
                            }
                            this.raimUserEditedTime = true;
                            this.raimManualMinute = (this.raimManualMinute + (evt === mfdMod.FmsHEvent.UPPER_INC ? 1 : -1) + 60) % 60;
                            this.raimState = 0;
                            safeSetSimVar('L:CT182T_GPS_RAIM_STATE', 'Number', 0);
                            this.renderGpsDom();
                            return true;
                        }
                        if (this.focusedField === 3 && (evt === mfdMod.FmsHEvent.UPPER_INC || evt === mfdMod.FmsHEvent.UPPER_DEC)) {
                            this.raimUserEditedDate = true;
                            this.raimDayOffset = Math.max(-30, Math.min(365, this.raimDayOffset + (evt === mfdMod.FmsHEvent.UPPER_INC ? 1 : -1)));
                            this.raimState = 0;
                            safeSetSimVar('L:CT182T_GPS_RAIM_STATE', 'Number', 0);
                            this.renderGpsDom();
                            return true;
                        }
                        if (evt === mfdMod.FmsHEvent.CLR) {
                            if ((this.focusedField === 1 || this.focusedField === 2) && this.raimUserEditedTime) {
                                this.raimUserEditedTime = false;
                                this.raimManualHour = null;
                                this.raimManualMinute = null;
                                this.raimMinOffset = 15;
                                this.raimState = 0;
                                this.renderGpsDom();
                                return true;
                            }
                            if (this.focusedField === 3 && this.raimUserEditedDate) {
                                this.raimUserEditedDate = false;
                                this.raimDayOffset = 0;
                                this.raimState = 0;
                                this.renderGpsDom();
                                return true;
                            }
                            this.setScrollEnabled(false);
                            this.renderGpsDom();
                            return true;
                        }
                        if (evt === mfdMod.FmsHEvent.ENT) {
                            if (this.focusedField < 4) {
                                this.focusedField++;
                                this.renderGpsDom();
                            } else {
                                this.triggerRaimCheck();
                            }
                            return true;
                        }
                    } else {
                        // SBAS Selection mode: EGNOS (0), MSAS (1), WAAS (2 — locked true unless external fail)
                        if (evt === mfdMod.FmsHEvent.ENT) {
                            if (this.focusedField === 0) this.egnosEnabled = !this.egnosEnabled;
                            else if (this.focusedField === 1) this.msasEnabled = !this.msasEnabled;
                            else if (this.focusedField === 2) this.waasEnabled = true; // WAAS always true per training spec
                            this.renderGpsDom();
                            return true;
                        }
                        if (evt === mfdMod.FmsHEvent.CLR) {
                            this.setScrollEnabled(false);
                            this.renderGpsDom();
                            return true;
                        }
                    }
                }
                return super.processHEvent(evt);
            }
            renderGpsDom() {
                ensureCustomModalDom();
                const el = this.contentRef.instance;
                if (!el) return;
                const auxLayout = syncAuxContainerLayout(el);

                let lat = 47.9063;
                let lon = -122.2815;
                let zuluSec = 43200;
                let zDay = 17;
                let zMonth = 11;
                let zYear = 2026;
                let altFt = 140;
                let gsKts = 0;
                let trkDeg = 360;
                let failGps1 = 0;
                let failGps2 = 0;
                let failWaas = 0;
                try {
                    if (typeof SimVar !== 'undefined') {
                        const pLat = Number(SimVar.GetSimVarValue('PLANE LATITUDE', 'degrees'));
                        const pLon = Number(SimVar.GetSimVarValue('PLANE LONGITUDE', 'degrees'));
                        if (!isNaN(pLat) && !isNaN(pLon) && !(pLat === 0 && pLon === 0)) {
                            lat = pLat;
                            lon = pLon;
                        }
                        const zs = Number(SimVar.GetSimVarValue('ZULU TIME', 'seconds'));
                        if (!isNaN(zs) && zs >= 0) zuluSec = zs;
                        const zd = Number(SimVar.GetSimVarValue('ZULU DAY OF MONTH', 'number'));
                        const zm = Number(SimVar.GetSimVarValue('ZULU MONTH OF YEAR', 'number'));
                        const zy = Number(SimVar.GetSimVarValue('ZULU YEAR', 'number'));
                        if (zd >= 1 && zd <= 31) zDay = Math.round(zd);
                        if (zm >= 1 && zm <= 12) zMonth = Math.round(zm);
                        if (zy >= 2000) zYear = Math.round(zy);
                        const pa = Number(SimVar.GetSimVarValue('PLANE ALTITUDE', 'feet'));
                        if (!isNaN(pa)) altFt = Math.round(pa);
                        const gs = Number(SimVar.GetSimVarValue('GPS GROUND SPEED', 'knots'));
                        if (!isNaN(gs) && gs >= 0) gsKts = gs;
                        const tk = Number(SimVar.GetSimVarValue('GPS GROUND MAGNETIC TRACK', 'degrees'));
                        const hd = Number(SimVar.GetSimVarValue('PLANE HEADING DEGREES MAGNETIC', 'degrees'));
                        const rawTrk = (gsKts > 2 && !isNaN(tk)) ? tk : hd;
                        if (!isNaN(rawTrk)) {
                            trkDeg = Math.round(((rawTrk % 360) + 360) % 360);
                            if (trkDeg === 0) trkDeg = 360;
                        }
                        const effGps = typeof computeEffectiveAvionicsFailureState === 'function' ? computeEffectiveAvionicsFailureState() : null;
                        if (effGps) {
                            failGps1 = effGps.gps1Fail ? 1 : 0;
                            failGps2 = effGps.gps2Fail ? 1 : 0;
                            failWaas = effGps.waasFail ? 1 : 0;
                        } else {
                            failGps1 = Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_GPS1', 'Number') || SimVar.GetSimVarValue('L:CT182T_FAIL_GPS1', 'Number') || 0);
                            failGps2 = Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_GPS2', 'Number') || SimVar.GetSimVarValue('L:CT182T_FAIL_GPS2', 'Number') || 0);
                            failWaas = Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_WAAS', 'Number') || SimVar.GetSimVarValue('L:CT182T_FAIL_WAAS', 'Number') || 0);
                        }
                    }
                } catch (e) {}

                const rxFailed = (this.selectedRx === 1 && failGps1 > 0) || (this.selectedRx === 2 && failGps2 > 0);
                const waasActive = !rxFailed && failWaas <= 0 && this.waasEnabled;
                const navActiveGps = (failGps1 > 0 && failGps2 <= 0) ? 'GPS2' : ((failGps1 > 0 && failGps2 > 0) ? 'NONE' : 'GPS1');
                const gpsSolutionText = rxFailed ? 'NO SOLUTION' : (waasActive ? '3D DIFF NAV' : '3D NAV');
                const sbasStatusText = rxFailed ? 'Inactive' : (waasActive ? 'Active' : 'Disabled');

                const driftDeg = ((zuluSec / 240) % 360) + (this.selectedRx === 2 ? 1.5 : 0);
                const shimmer = Math.round(Math.sin(zuluSec * 0.35 + this.selectedRx) * 1.5);
                let lockedCount = 0;
                const satData = [];
                for (let i = 0; i < BASE_GPS_SATELLITES.length; i++) {
                    const b = BASE_GPS_SATELLITES[i];
                    const az = (b.az + (b.waas ? 0 : driftDeg)) % 360;
                    const baseSnr = this.selectedRx === 1 ? b.snr1 : b.snr2;
                    const isSatLocked = !rxFailed && b.locked && (!b.waas || waasActive);
                    const snr = rxFailed ? 0 : ((!b.waas || waasActive) ? Math.max(12, Math.min(99, baseSnr + shimmer)) : 0);
                    if (isSatLocked) lockedCount++;
                    satData.push({
                        prn: b.prn,
                        az: az,
                        el: b.el,
                        snr: snr,
                        locked: isSatLocked,
                        diff: isSatLocked && waasActive,
                        collecting: !rxFailed && !isSatLocked && snr > 0
                    });
                }

                safeSetSimVar('L:CT182T_GPS_SELECTED_RX', 'Number', this.selectedRx);
                safeSetSimVar('L:CT182T_GPS_SAT_COUNT', 'Number', lockedCount);
                safeSetSimVar('L:CT182T_GPS_WAAS_ACTIVE', 'Number', waasActive ? 1 : 0);
                safeSetSimVar('L:CT182T_GPS_RAIM_STATE', 'Number', this.raimState);

                // Sync default RAIM waypoint (Approach MAPt or FPL destination) and live FPL ETA
                this.ensureDefaultRaimWaypoint(zuluSec, gsKts);

                // Format UTC time & RAIM Arrival Time/Date
                const hh = String(Math.floor(zuluSec / 3600) % 24).padStart(2, '0');
                const mm = String(Math.floor((zuluSec % 3600) / 60)).padStart(2, '0');
                const ss = String(Math.floor(zuluSec % 60)).padStart(2, '0');
                const utcStr = hh + ':' + mm + ':' + ss + ' UTC';

                const arvTotalMin = ((Math.floor(zuluSec / 60) + this.raimMinOffset) % 1440 + 1440) % 1440;
                const displayArvHour = (this.raimUserEditedTime && this.raimManualHour !== null)
                    ? ((Math.round(this.raimManualHour) % 24) + 24) % 24
                    : Math.floor(arvTotalMin / 60);
                const displayArvMin = (this.raimUserEditedTime && this.raimManualMinute !== null)
                    ? ((Math.round(this.raimManualMinute) % 60) + 60) % 60
                    : (arvTotalMin % 60);
                this._lastDisplayedArvHour = displayArvHour;
                this._lastDisplayedArvMin = displayArvMin;
                const arvHh = String(displayArvHour).padStart(2, '0');
                const arvMm = String(displayArvMin).padStart(2, '0');

                const baseDate = new Date(Date.UTC(zYear, zMonth - 1, zDay));
                baseDate.setUTCDate(baseDate.getUTCDate() + this.raimDayOffset);
                const arvDayStr = String(baseDate.getUTCDate()).padStart(2, '0') + '-' + MONTHS_SHORT[baseDate.getUTCMonth()] + '-' + String(baseDate.getUTCFullYear()).slice(-2);

                const cursorOn = this.scrollController.getIsScrollEnabled();

                // Build Skyview SVG (responsive viewBox inside Constellation box)
                const cx = 124;
                const cy = 176;
                const rOuter = 112;
                const rInner = 56;
                let skySvg = '<svg width="100%" height="100%" viewBox="0 0 248 328" preserveAspectRatio="xMidYMid meet" style="display:block;max-height:336px;margin:0 auto;">';
                skySvg += '<circle cx="' + cx + '" cy="' + cy + '" r="' + rOuter + '" fill="none" stroke="rgb(138,146,158)" stroke-width="1.4"/>';
                skySvg += '<circle cx="' + cx + '" cy="' + cy + '" r="' + rInner + '" fill="none" stroke="rgb(110,118,130)" stroke-width="1.1" stroke-dasharray="3,3"/>';
                skySvg += '<line x1="' + (cx - 5) + '" y1="' + cy + '" x2="' + (cx + 5) + '" y2="' + cy + '" stroke="rgb(150,158,170)" stroke-width="1.2"/>';
                skySvg += '<line x1="' + cx + '" y1="' + (cy - 5) + '" x2="' + cx + '" y2="' + (cy + 5) + '" stroke="rgb(150,158,170)" stroke-width="1.2"/>';
                skySvg += '<text x="' + cx + '" y="' + (cy - rOuter - 7) + '" fill="white" font-size="13" font-weight="bold" text-anchor="middle">N</text>';
                skySvg += '<text x="' + (cx + rOuter + 10) + '" y="' + (cy + 4) + '" fill="#b8c0cc" font-size="12" text-anchor="middle">E</text>';
                skySvg += '<text x="' + cx + '" y="' + (cy + rOuter + 15) + '" fill="#b8c0cc" font-size="12" text-anchor="middle">S</text>';
                skySvg += '<text x="' + (cx - rOuter - 10) + '" y="' + (cy + 4) + '" fill="#b8c0cc" font-size="12" text-anchor="middle">W</text>';

                if (rxFailed) {
                    skySvg += '<rect x="52" y="158" width="144" height="36" rx="5" ry="5" fill="rgba(40,0,0,0.85)" stroke="#ff4444" stroke-width="1.4"/>';
                    skySvg += '<text x="' + cx + '" y="181" fill="#ff4444" font-size="16" font-weight="bold" text-anchor="middle">GPS' + this.selectedRx + ' FAIL</text>';
                } else {
                    for (let i = 0; i < satData.length; i++) {
                        const s = satData[i];
                        if (s.snr <= 0) continue;
                        const rad = ((s.az - 90) * Math.PI) / 180;
                        const dist = ((90 - Math.max(5, Math.min(90, s.el))) / 90) * rOuter;
                        const sx = Math.round(cx + Math.cos(rad) * dist);
                        const sy = Math.round(cy + Math.sin(rad) * dist);
                        const fillCol = s.locked ? '#28d838' : (s.collecting ? '#38d8f0' : 'none');
                        const strokeCol = s.locked ? '#28d838' : (s.collecting ? '#38d8f0' : '#8a94a4');
                        const txtCol = (s.locked || s.collecting) ? '#000000' : '#c8d0dc';
                        skySvg += '<rect x="' + (sx - 14) + '" y="' + (sy - 8) + '" width="28" height="16" rx="8" ry="8" fill="' + fillCol + '" stroke="' + strokeCol + '" stroke-width="1.3"/>';
                        skySvg += '<text x="' + sx + '" y="' + (sy + 4) + '" fill="' + txtCol + '" font-size="10.5" font-weight="bold" text-anchor="middle">' + s.prn + '</text>';
                    }
                }
                skySvg += '</svg>';

                // Build Signal Strength SVG (dynamically sized for single- and double-column EIS widths)
                const barSvgW = Math.max(520, Math.min(832, auxLayout.availW - 36));
                let barSvg = '<svg width="100%" height="248" viewBox="0 0 ' + barSvgW + ' 248" preserveAspectRatio="xMidYMid meet" style="display:block;margin:2px auto 0 auto;">';
                const chartLeft = auxLayout.isCompact ? 10 : 18;
                const chartRight = barSvgW - chartLeft;
                const chartTop = 14;
                const chartBot = 212;
                const chartH = chartBot - chartTop;
                for (let g = 0; g <= 4; g++) {
                    const gy = Math.round(chartTop + (chartH * g) / 4);
                    const dash = (g === 0 || g === 4) ? '' : ' stroke-dasharray="4,4"';
                    barSvg += '<line x1="' + chartLeft + '" y1="' + gy + '" x2="' + chartRight + '" y2="' + gy + '" stroke="rgb(105,112,122)" stroke-width="1"' + dash + '/>';
                }
                const slotW = (chartRight - chartLeft) / satData.length;
                const barW = Math.max(18, Math.min(28, Math.floor(slotW * 0.58)));
                const prnFontSize = auxLayout.isCompact ? 11.5 : 13;
                for (let i = 0; i < satData.length; i++) {
                    const s = satData[i];
                    const bx = Math.round(chartLeft + i * slotW + (slotW - barW) / 2);
                    const bh = Math.round((s.snr / 100) * chartH);
                    const by = chartBot - bh;
                    if (!rxFailed) {
                        if (s.locked) {
                            barSvg += '<rect x="' + bx + '" y="' + by + '" width="' + barW + '" height="' + bh + '" fill="#28d838" stroke="#28d838" stroke-width="1"/>';
                            if (s.diff && bh >= 18) {
                                barSvg += '<text x="' + (bx + barW / 2) + '" y="' + (chartBot - 5) + '" fill="#000" font-size="' + prnFontSize + '" font-weight="bold" text-anchor="middle">D</text>';
                            }
                        } else if (s.collecting && bh > 4) {
                            barSvg += '<rect x="' + bx + '" y="' + by + '" width="' + barW + '" height="' + bh + '" fill="#42dcf4" stroke="#42dcf4" stroke-width="1"/>';
                        } else {
                            barSvg += '<rect x="' + bx + '" y="' + (chartBot - 38) + '" width="' + barW + '" height="38" fill="none" stroke="rgb(115,122,132)" stroke-width="1" stroke-dasharray="2,2"/>';
                        }
                    }
                    barSvg += '<text x="' + (bx + barW / 2) + '" y="' + (chartBot + 20) + '" fill="' + (rxFailed ? '#7e8794' : 'whitesmoke') + '" font-size="' + prnFontSize + '" font-weight="bold" text-anchor="middle">' + s.prn + '</text>';
                }
                if (rxFailed) {
                    const midX = Math.round(barSvgW / 2);
                    barSvg += '<rect x="' + (midX - 150) + '" y="90" width="300" height="40" rx="6" ry="6" fill="rgba(40,0,0,0.88)" stroke="#ff4444" stroke-width="1.5"/>';
                    barSvg += '<text x="' + midX + '" y="116" fill="#ff4444" font-size="16" font-weight="bold" text-anchor="middle">GPS' + this.selectedRx + ' RECEIVER FAILED / NO SIGNAL</text>';
                }
                barSvg += '</svg>';

                const epuStr = rxFailed ? '--- NM' : (waasActive ? (this.selectedRx === 1 ? '0.02 NM' : '0.03 NM') : '0.08 NM');
                const hdopStr = rxFailed ? '-.-' : (this.selectedRx === 1 ? '0.7' : '0.8');
                const hfomStr = rxFailed ? '--- FT' : (waasActive ? (this.selectedRx === 1 ? '8 FT' : '9 FT') : '28 FT');
                const vfomStr = rxFailed ? '--- FT' : (waasActive ? (this.selectedRx === 1 ? '18 FT' : '21 FT') : '54 FT');
                const latStr = rxFailed ? 'N --\u00B0--.--\'' : formatDegMinCoord(lat, true);
                const lonStr = rxFailed ? 'W ---\u00B0--.--\'' : formatDegMinCoord(lon, false);

                let lowerRightHtml = '';
                if (this.rightMode === 'raim') {
                    const f0 = (cursorOn && this.focusedField === 0) ? ' wt-selected' : '';
                    const f1 = (cursorOn && this.focusedField === 1) ? ' wt-selected' : '';
                    const f2 = (cursorOn && this.focusedField === 2) ? ' wt-selected' : '';
                    const f3 = (cursorOn && this.focusedField === 3) ? ' wt-selected' : '';
                    const f4 = (cursorOn && this.focusedField === 4) ? ' wt-selected' : '';
                    let statusHtml = '';
                    if (this.raimState === 1) {
                        statusHtml = '<div class="wt-gps-raim-status" style="color:#f5d142;">Computing Availability</div>';
                    } else if (this.raimState === 2) {
                        statusHtml = '<div class="wt-gps-raim-status" style="color:#28e038;">RAIM Available</div>';
                    } else if (this.raimState === 3) {
                        statusHtml = '<div class="wt-gps-raim-status" style="color:#ff4444;">RAIM Not Available</div>';
                    } else {
                        statusHtml = '<div class="wt-gps-raim-status"></div>';
                    }
                    lowerRightHtml =
                        '<div class="wt-aux-gbox" style="height:234px;">' +
                          '<div class="wt-aux-gbox-title">RAIM Prediction</div>' +
                          '<div class="wt-aux-gbox-body">' +
                            '<div class="wt-gps-kv"><span>Waypoint</span><span class="wt-gps-edit' + f0 + '">' + (this.raimWptIdent || 'KPAE') + '</span></div>' +
                            '<div class="wt-gps-kv"><span>ARV Time</span><span class="wt-gps-time-wrap"><span class="wt-gps-edit-seg' + f1 + '">' + arvHh + '</span>:<span class="wt-gps-edit-seg' + f2 + '">' + arvMm + '</span>&nbsp;UTC</span></div>' +
                            '<div class="wt-gps-kv"><span>ARV Date</span><span class="wt-gps-edit' + f3 + '">' + arvDayStr + '</span></div>' +
                            '<div class="wt-gps-raim-btn-wrap">' +
                              '<div class="wt-gps-raim-btn' + f4 + '">Compute RAIM?</div>' +
                              statusHtml +
                            '</div>' +
                          '</div>' +
                        '</div>';
                } else {
                    const s0 = (cursorOn && this.focusedField === 0) ? ' wt-selected' : '';
                    const s1 = (cursorOn && this.focusedField === 1) ? ' wt-selected' : '';
                    const s2 = (cursorOn && this.focusedField === 2) ? ' wt-selected' : '';
                    const chkWaas = (this.waasEnabled && failWaas <= 0);
                    lowerRightHtml =
                        '<div class="wt-aux-gbox" style="height:234px;">' +
                          '<div class="wt-aux-gbox-title">SBAS Selection</div>' +
                          '<div class="wt-aux-gbox-body" style="padding-top:16px;">' +
                            '<div class="wt-gps-sbas-row' + s0 + '"><span class="wt-gps-sbas-chk">' + (this.egnosEnabled ? '\u2714' : '') + '</span><span>EGNOS</span></div>' +
                            '<div class="wt-gps-sbas-row' + s1 + '"><span class="wt-gps-sbas-chk">' + (this.msasEnabled ? '\u2714' : '') + '</span><span>MSAS</span></div>' +
                            '<div class="wt-gps-sbas-row' + s2 + '"><span class="wt-gps-sbas-chk">' + (chkWaas ? '\u2714' : '') + '</span><span>WAAS</span></div>' +
                          '</div>' +
                        '</div>';
                }

                const solColor = rxFailed ? '#ff4444' : '#28e038';
                el.innerHTML =
                    '<div class="wt-gps-top-grid">' +
                      '<div class="wt-aux-gbox" style="height:372px;">' +
                        '<div class="wt-aux-gbox-title">Constellation</div>' +
                        '<div class="wt-aux-gbox-body">' +
                          '<div class="wt-gps-northup">North Up</div>' +
                          skySvg +
                        '</div>' +
                      '</div>' +
                      '<div class="wt-aux-gbox" style="height:372px;">' +
                        '<div class="wt-aux-gbox-title">Satellite Status (GPS' + this.selectedRx + ')</div>' +
                        '<div class="wt-aux-gbox-body">' +
                          '<div class="wt-gps-kv"><span>EPU</span><span>' + epuStr + '</span></div>' +
                          '<div class="wt-gps-kv"><span>HDOP</span><span>' + hdopStr + '</span></div>' +
                          '<div class="wt-gps-kv"><span>HFOM</span><span>' + hfomStr + '</span></div>' +
                          '<div class="wt-gps-kv"><span>VFOM</span><span>' + vfomStr + '</span></div>' +
                          '<div class="wt-gps-sep"></div>' +
                          '<div class="wt-gps-kv" style="height:44px;align-items:flex-start;padding-top:2px;">' +
                            '<span>Position</span>' +
                            '<span style="text-align:right;line-height:20px;">' + latStr + '<br/>' + lonStr + '</span>' +
                          '</div>' +
                          '<div class="wt-gps-kv"><span>Time</span><span>' + utcStr + '</span></div>' +
                          '<div class="wt-gps-kv"><span>ALT MSL</span><span>' + (rxFailed ? '----- FT' : (altFt + ' FT')) + '</span></div>' +
                          '<div class="wt-gps-kv"><span>Ground Speed</span><span>' + (rxFailed ? '---.- KT' : (gsKts.toFixed(1) + ' KT')) + '</span></div>' +
                          '<div class="wt-gps-kv"><span>Track</span><span>' + (rxFailed ? '---°' : (String(trkDeg).padStart(3, '0') + '\u00B0')) + '</span></div>' +
                        '</div>' +
                      '</div>' +
                      '<div class="wt-gps-right-col">' +
                        '<div class="wt-aux-gbox" style="height:130px;">' +
                          '<div class="wt-aux-gbox-title">GPS Status</div>' +
                          '<div class="wt-aux-gbox-body">' +
                            '<div class="wt-gps-kv"><span>Active GPS</span><span>' + navActiveGps + '</span></div>' +
                            '<div class="wt-gps-kv"><span>GPS Solution</span><span style="color:' + solColor + ';">' + gpsSolutionText + '</span></div>' +
                            '<div class="wt-gps-kv"><span>SBAS</span><span style="color:' + (waasActive ? '#28e038' : '#c8d0dc') + ';">' + sbasStatusText + '</span></div>' +
                          '</div>' +
                        '</div>' +
                        lowerRightHtml +
                      '</div>' +
                    '</div>' +
                    '<div class="wt-aux-gbox" style="height:288px;margin-top:6px;">' +
                      '<div class="wt-aux-gbox-title">GPS Signal Strength (GPS' + this.selectedRx + ')</div>' +
                      '<div class="wt-aux-gbox-body" style="padding:4px 6px;">' +
                        barSvg +
                      '</div>' +
                    '</div>';

                try {
                    if (typeof el.getBoundingClientRect === 'function') {
                        const r = el.getBoundingClientRect();
                        const ok = (r.top >= 48 && r.left >= 140 && r.width >= 520 && r.right <= 1026 && r.bottom <= 738 && el.scrollHeight <= el.clientHeight + 2 && el.scrollWidth <= el.clientWidth + 2) ? 1 : 0;
                        safeSetSimVar('L:CT182T_DBG_AUXPAGE_OK', 'Number', ok);
                    }
                } catch (e) {}
            }
            render() {
                return sdk.FSComponent.buildComponent('div', { ref: this.viewContainerRef, class: 'mfd-page' },
                    sdk.FSComponent.buildComponent('div', { ref: this.contentRef, class: 'wt-aux-fullpage' }));
            }
        }

        // 6. AUX – System Status (All LRUs Operational + Airframe + MFD1/PFD1 Databases + Future Failure Mask Hook)
        const SYSTEM_LRUS = [
            { name: 'COM1',       serial: '------------', ver: '8.20' },
            { name: 'COM2',       serial: '------------', ver: '8.20' },
            { name: 'GDC1',       serial: '27401882',     ver: '3.12' },
            { name: 'GDL69',      serial: '48102944',     ver: '5.10' },
            { name: 'GDU1 PFD1',  serial: '49208114',     ver: '2501.00' },
            { name: 'GDU2 MFD1',  serial: '49208199',     ver: '2501.00' },
            { name: 'GEA1',       serial: '46701637',     ver: '2.14' },
            { name: 'GIA1',       serial: '1HQ007944',    ver: '8.05.1' },
            { name: 'GIA2',       serial: '1HQ008012',    ver: '8.05.1' },
            { name: 'GMA1',       serial: '47305518',     ver: '4.04' },
            { name: 'GMU1',       serial: '46509231',     ver: '2.02' },
            { name: 'GPS1',       serial: '1HQ007944',    ver: '5.20', gpsRx: 1 },
            { name: 'GPS2',       serial: '1HQ008012',    ver: '5.20', gpsRx: 2 },
            { name: 'GRS1',       serial: '27401882',     ver: '3.12' },
            { name: 'GS1',        serial: '17107230',     ver: '4.04' },
            { name: 'GS2',        serial: '17106439',     ver: '4.04' },
            { name: 'GSA PTCH',   serial: '51204410',     ver: '2.40' },
            { name: 'GSA ROLL',   serial: '51204411',     ver: '2.40' },
            { name: 'GSA P-TRIM', serial: '51204412',     ver: '2.40' },
            { name: 'GTS800',     serial: '48903315',     ver: '2.21' },
            { name: 'GTX1',       serial: '49811206',     ver: '2.60' }
        ];

        function getSystemAirframeRows() {
            let airframeName = 'Cessna Nav III G1000';
            let cfgId = 'FC6B68C6';
            let sysId = '00F4G1000';
            try {
                if (typeof SimVar !== 'undefined') {
                    const title = String(SimVar.GetSimVarValue('TITLE', 'string') || '').trim();
                    const model = String(SimVar.GetSimVarValue('ATC MODEL', 'string') || '').trim();
                    const combined = title + ' ' + model;
                    if (/172|Skyhawk/i.test(combined)) {
                        airframeName = 'Cessna 172S Skyhawk';
                        cfgId = 'FC6B172S';
                        sysId = '00F4C172S';
                    } else if (/182|Skylane/i.test(combined)) {
                        airframeName = 'Cessna 182T Skylane';
                        cfgId = 'FC6B68C6';
                        sysId = '00F4C182T';
                    } else if (/208|Caravan/i.test(combined)) {
                        airframeName = 'Cessna 208B Caravan';
                        cfgId = 'FC6B208B';
                        sysId = '00F4C208B';
                    } else if (/G36|Bonanza/i.test(combined)) {
                        airframeName = 'Beechcraft Bonanza G36';
                        cfgId = 'FC6BBG36';
                        sysId = '00F4BG360';
                    } else if (/G58|Baron/i.test(combined)) {
                        airframeName = 'Beechcraft Baron G58';
                        cfgId = 'FC6BBG58';
                        sysId = '00F4BG580';
                    } else if (/DA62/i.test(combined)) {
                        airframeName = 'Diamond DA62';
                        cfgId = 'FC6BDA62';
                        sysId = '00F4DA620';
                    } else if (/DA42/i.test(combined)) {
                        airframeName = 'Diamond DA42';
                        cfgId = 'FC6BDA42';
                        sysId = '00F4DA420';
                    } else if (/DA40/i.test(combined)) {
                        airframeName = 'Diamond DA40 NG';
                        cfgId = 'FC6BDA40';
                        sysId = '00F4DA40N';
                    } else if (/FSR500|M500|PA-?46/i.test(combined)) {
                        airframeName = 'Piper M500 / FSR500';
                        cfgId = 'FC6BM500';
                        sysId = '00F4PA46T';
                    } else if (/SR22/i.test(combined)) {
                        airframeName = 'Cirrus SR22T';
                        cfgId = 'FC6BSR22';
                        sysId = '00F4SR22T';
                    } else if (title) {
                        airframeName = title.substr(0, 22);
                    }
                }
            } catch (e) {}
            return [
                ['Airframe', airframeName],
                ['SYS Software Version', '2501.00'],
                ['Configuration ID', cfgId],
                ['CRG Part Number', '190-02177-00'],
                ['System ID', sysId],
                ['IOI Part Number', '006-B2298-14']
            ];
        }

        const SYSTEM_DB_ENTRIES = [
            { title: 'Navigation \u2013 INTERNAL', lines: [['Region', 'WW-ADB2'], ['Cycle', '2611 (ACTIVE)'], ['Status', 'Verified / Current']] },
            { title: 'BASEMAP \u2013 INTERNAL',    lines: [['Region', 'WORLDWIDE'], ['Version', '5.12']] },
            { title: 'SAFETAXI \u2013 INTERNAL',   lines: [['Region', 'NORTH AMERICA'], ['Version', '26.10']] },
            { title: 'TERRAIN \u2013 SD CARD',     lines: [['Region', 'WORLDWIDE 9-ARCSEC'], ['Version', '20.04']] },
            { title: 'OBSTACLE \u2013 INTERNAL',   lines: [['Region', 'US / CANADA / EU'], ['Version', '26B2']] },
            { title: 'AIRPORT DIR \u2013 INTERNAL', lines: [['Region', 'AMERICAS'], ['Status', 'Active']] }
        ];

        class MFDSystemStatusPage extends mfdMod.MFDUiPage {
            constructor(props) {
                super(props);
                this._title.set('Aux \u2013 System Status');
                this.contentRef = sdk.FSComponent.createRef();
                this.activeSection = 'lru'; // 'lru' | 'arfrm' | 'db'
                this.dbDisplayTarget = 'MFD1'; // 'MFD1' | 'PFD1'
                this.lruIdx = 0;
                this.arfrmIdx = 0;
                this.dbIdx = 0;
                this.annTesting = false;
                this._tickTimer = null;
                this._annTestTimer = null;
            }
            syncSoftkeys() {
                try {
                    const m = pluginMenuSystem && (typeof pluginMenuSystem.getMenu === 'function'
                        ? pluginMenuSystem.getMenu('wt-system-status-menu')
                        : (pluginMenuSystem.registeredMenus && pluginMenuSystem.registeredMenus['wt-system-status-menu']));
                    if (!m || typeof m.getItem !== 'function') return;
                    const curOn = this.scrollController.getIsScrollEnabled();
                    if (m.getItem(2) && m.getItem(2).value) m.getItem(2).value.set(curOn && this.activeSection === 'lru');
                    if (m.getItem(3) && m.getItem(3).value) m.getItem(3).value.set(curOn && this.activeSection === 'arfrm');
                    if (m.getItem(4)) {
                        if (m.getItem(4).label) m.getItem(4).label.set(this.dbDisplayTarget + ' DB');
                        if (m.getItem(4).value) m.getItem(4).value.set(curOn && this.activeSection === 'db');
                    }
                    if (m.getItem(7) && m.getItem(7).value) m.getItem(7).value.set(!!this.annTesting);
                } catch (e) {}
            }
            selectSection(sec) {
                if (this.scrollController.getIsScrollEnabled() && this.activeSection === sec) {
                    this.setScrollEnabled(false);
                } else {
                    this.activeSection = sec;
                    this.setScrollEnabled(true);
                }
                this.syncSoftkeys();
                this.renderSysDom();
            }
            toggleDatabaseSoftkey() {
                if (!this.scrollController.getIsScrollEnabled() || this.activeSection !== 'db') {
                    this.activeSection = 'db';
                    this.setScrollEnabled(true);
                } else {
                    this.dbDisplayTarget = this.dbDisplayTarget === 'MFD1' ? 'PFD1' : 'MFD1';
                }
                this.syncSoftkeys();
                this.renderSysDom();
            }
            triggerAnnTest() {
                const self = this;
                if (this._annTestTimer) {
                    clearTimeout(this._annTestTimer);
                    this._annTestTimer = null;
                }
                this.annTesting = true;
                this.syncSoftkeys();
                try {
                    if (submenuBus && typeof submenuBus.getPublisher === 'function') {
                        const pub = submenuBus.getPublisher();
                        pub.pub('alerts_push', {
                            key: 'wt-sys-ann-test',
                            title: 'ANN TEST',
                            message: 'System Annunciation Test OK.'
                        }, true, false);
                        if (typeof setTimeout === 'function') {
                            this._annTestTimer = setTimeout(function () {
                                self._annTestTimer = null;
                                self.annTesting = false;
                                self.syncSoftkeys();
                                pub.pub('alerts_remove', 'wt-sys-ann-test', true, false);
                            }, 2000);
                        }
                    }
                } catch (e) {}
            }
            onViewOpened() {
                super.onViewOpened();
                activeSystemStatusPage = this;
                this.props.viewService.clearPageHistory();
                this.props.menuSystem.clear();
                this.props.menuSystem.pushMenu('wt-system-status-menu');
                this.setScrollEnabled(false);
                this.syncSoftkeys();
                this.renderSysDom();
                const self = this;
                if (this._tickTimer) clearInterval(this._tickTimer);
                if (typeof setInterval === 'function') {
                    this._tickTimer = setInterval(function () {
                        if (submenuViewService && submenuViewService.openPageKey.get() === 'SystemStatusPage') {
                            self.renderSysDom();
                        }
                    }, 1500);
                }
            }
            onViewClosed() {
                super.onViewClosed();
                this.setScrollEnabled(false);
                if (this._tickTimer) {
                    clearInterval(this._tickTimer);
                    this._tickTimer = null;
                }
            }
            processHEvent(evt) {
                if (evt === mfdMod.FmsHEvent.UPPER_PUSH) {
                    this.toggleScroll();
                    this.syncSoftkeys();
                    this.renderSysDom();
                    return true;
                }
                if (this.scrollController.getIsScrollEnabled()) {
                    const isInc = (evt === mfdMod.FmsHEvent.LOWER_INC || evt === mfdMod.FmsHEvent.UPPER_INC);
                    const isDec = (evt === mfdMod.FmsHEvent.LOWER_DEC || evt === mfdMod.FmsHEvent.UPPER_DEC);
                    if (isInc || isDec) {
                        const delta = isInc ? 1 : -1;
                        if (this.activeSection === 'lru') {
                            this.lruIdx = Math.max(0, Math.min(SYSTEM_LRUS.length - 1, this.lruIdx + delta));
                        } else if (this.activeSection === 'arfrm') {
                            const afRows = getSystemAirframeRows();
                            this.arfrmIdx = Math.max(0, Math.min(afRows.length - 1, this.arfrmIdx + delta));
                        } else {
                            this.dbIdx = Math.max(0, Math.min(SYSTEM_DB_ENTRIES.length - 1, this.dbIdx + delta));
                        }
                        this.renderSysDom();
                        return true;
                    }
                    if (evt === mfdMod.FmsHEvent.CLR) {
                        this.setScrollEnabled(false);
                        this.syncSoftkeys();
                        this.renderSysDom();
                        return true;
                    }
                }
                return super.processHEvent(evt);
            }
            renderSysDom() {
                ensureCustomModalDom();
                const el = this.contentRef.instance;
                if (!el) return;
                const auxLayout = syncAuxContainerLayout(el);

                let failMask = 0;
                let failGps1 = 0;
                let failGps2 = 0;
                try {
                    const effSys = typeof computeEffectiveAvionicsFailureState === 'function' ? computeEffectiveAvionicsFailureState() : null;
                    if (effSys) {
                        failMask = effSys.effectiveLruMask;
                        failGps1 = effSys.gps1Fail ? 1 : 0;
                        failGps2 = effSys.gps2Fail ? 1 : 0;
                    } else if (typeof SimVar !== 'undefined') {
                        failMask = Math.round(Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_LRU_MASK', 'Number') || SimVar.GetSimVarValue('L:CT182T_FAIL_LRU_MASK', 'Number') || 0));
                        failGps1 = Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_GPS1', 'Number') || SimVar.GetSimVarValue('L:CT182T_FAIL_GPS1', 'Number') || 0);
                        failGps2 = Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_GPS2', 'Number') || SimVar.GetSimVarValue('L:CT182T_FAIL_GPS2', 'Number') || 0);
                    }
                } catch (e) {}

                let okCount = 0;
                const lruStates = [];
                for (let i = 0; i < SYSTEM_LRUS.length; i++) {
                    const item = SYSTEM_LRUS[i];
                    const bitFailed = (failMask & (1 << i)) !== 0;
                    const gpsFailed = (item.gpsRx === 1 && failGps1 > 0) || (item.gpsRx === 2 && failGps2 > 0);
                    const isOk = !bitFailed && !gpsFailed;
                    if (isOk) okCount++;
                    lruStates.push({ item: item, isOk: isOk });
                }
                safeSetSimVar('L:CT182T_SYS_LRU_OK_COUNT', 'Number', okCount);
                safeSetSimVar('L:CT182T_SYS_LRU_TOTAL', 'Number', SYSTEM_LRUS.length);

                const curOn = this.scrollController.getIsScrollEnabled();
                const visLruCount = 19;
                const lruStart = Math.max(0, Math.min(this.lruIdx - Math.floor(visLruCount / 2), Math.max(0, lruStates.length - visLruCount)));
                const lruEnd = Math.min(lruStates.length, lruStart + visLruCount);

                let lruRowsHtml = '';
                for (let i = lruStart; i < lruEnd; i++) {
                    const st = lruStates[i];
                    const sel = (curOn && this.activeSection === 'lru' && i === this.lruIdx) ? ' wt-selected' : '';
                    const iconHtml = st.isOk
                        ? '<span class="wt-sys-ok">\u2714</span>'
                        : '<span class="wt-sys-fail">\u2715</span>';
                    const serialStr = st.isOk ? st.item.serial : '------------';
                    const verStr = st.isOk ? st.item.ver : '------';
                    lruRowsHtml +=
                        '<div class="wt-sys-lru-row' + sel + '">' +
                          '<span>' + st.item.name + '</span>' +
                          iconHtml +
                          '<span>' + serialStr + '</span>' +
                          '<span style="text-align:right;">' + verStr + '</span>' +
                        '</div>';
                }

                let arfrmHtml = '';
                const afRows = getSystemAirframeRows();
                for (let i = 0; i < afRows.length; i++) {
                    const sel = (curOn && this.activeSection === 'arfrm' && i === this.arfrmIdx) ? ' style="background:cyan;color:#000;padding:0 4px;font-weight:bold;"' : '';
                    arfrmHtml +=
                        '<div class="wt-gps-kv"' + sel + '>' +
                          '<span' + (sel ? ' style="color:#000;"' : '') + '>' + afRows[i][0] + '</span>' +
                          '<span' + (sel ? ' style="color:#000;"' : '') + '>' + afRows[i][1] + '</span>' +
                        '</div>';
                }

                const visDbCount = 4;
                const dbStart = Math.max(0, Math.min(this.dbIdx - 1, Math.max(0, SYSTEM_DB_ENTRIES.length - visDbCount)));
                const dbEnd = Math.min(SYSTEM_DB_ENTRIES.length, dbStart + visDbCount);
                let dbHtml = '';
                for (let i = dbStart; i < dbEnd; i++) {
                    const d = SYSTEM_DB_ENTRIES[i];
                    const sel = (curOn && this.activeSection === 'db' && i === this.dbIdx) ? ' wt-selected' : '';
                    dbHtml += '<div class="wt-sys-db-item' + sel + '"><div class="wt-sys-db-title">' + d.title + '</div>';
                    for (let j = 0; j < d.lines.length; j++) {
                        dbHtml += '<div class="wt-sys-db-sub"><span>' + d.lines[j][0] + '</span><span>' + d.lines[j][1] + '</span></div>';
                    }
                    dbHtml += '</div>';
                }

                el.innerHTML =
                    '<div class="wt-sys-grid">' +
                      '<div class="wt-aux-gbox" style="height:668px;">' +
                        '<div class="wt-aux-gbox-title">LRU Information (' + okCount + '/' + SYSTEM_LRUS.length + ' OK)</div>' +
                        '<div class="wt-aux-gbox-body">' +
                          '<div class="wt-sys-lru-hdr"><span>LRU</span><span style="text-align:center;">Status</span><span>Serial Number</span><span style="text-align:right;">Version</span></div>' +
                          lruRowsHtml +
                        '</div>' +
                      '</div>' +
                      '<div class="wt-sys-right-col">' +
                        '<div class="wt-aux-gbox" style="height:200px;">' +
                          '<div class="wt-aux-gbox-title">Airframe</div>' +
                          '<div class="wt-aux-gbox-body">' +
                            arfrmHtml +
                          '</div>' +
                        '</div>' +
                        '<div class="wt-aux-gbox" style="height:458px;">' +
                          '<div class="wt-aux-gbox-title">' + this.dbDisplayTarget + ' Database</div>' +
                          '<div class="wt-aux-gbox-body" style="padding:8px 8px;">' +
                            dbHtml +
                          '</div>' +
                        '</div>' +
                      '</div>' +
                    '</div>';

                try {
                    if (typeof el.getBoundingClientRect === 'function') {
                        const r = el.getBoundingClientRect();
                        const ok = (r.top >= 48 && r.left >= 140 && r.width >= 520 && r.right <= 1026 && r.bottom <= 738 && el.scrollHeight <= el.clientHeight + 2 && el.scrollWidth <= el.clientWidth + 2) ? 1 : 0;
                        safeSetSimVar('L:CT182T_DBG_AUXPAGE_OK', 'Number', ok);
                    }
                } catch (e) {}
            }
            render() {
                return sdk.FSComponent.buildComponent('div', { ref: this.viewContainerRef, class: 'mfd-page' },
                    sdk.FSComponent.buildComponent('div', { ref: this.contentRef, class: 'wt-aux-fullpage' }));
            }
        }

        vs.registerView('FPLCatalogPage', function () {
            return sdk.FSComponent.buildComponent(MFDStoredFplCatalogPage, { viewService: vs, bus: submenuBus, menuSystem: pluginMenuSystem });
        });
        vs.registerView('UserWptInfoPage', function () {
            return sdk.FSComponent.buildComponent(MFDUserWptInfoPage, { viewService: vs, bus: submenuBus, menuSystem: pluginMenuSystem });
        });
        vs.registerView('NearestUserWptsPage', function () {
            return sdk.FSComponent.buildComponent(MFDNearestUserWptsPage, { viewService: vs, bus: submenuBus, menuSystem: pluginMenuSystem });
        });
        vs.registerView('NearestFreqsPage', function () {
            return sdk.FSComponent.buildComponent(MFDNearestFrequenciesPage, { viewService: vs, bus: submenuBus, menuSystem: pluginMenuSystem });
        });
        vs.registerView('GPSStatusPage', function () {
            return sdk.FSComponent.buildComponent(MFDGpsStatusPage, { viewService: vs, bus: submenuBus, menuSystem: pluginMenuSystem });
        });
        vs.registerView('SystemStatusPage', function () {
            return sdk.FSComponent.buildComponent(MFDSystemStatusPage, { viewService: vs, bus: submenuBus, menuSystem: pluginMenuSystem });
        });
    }

    function applyPageSelectCatalogAndPages(pageSelectMenuSys) {
        if (!isMfdContext || !pageSelectMenuSys || typeof pageSelectMenuSys.getPageLists !== 'function') {
            return;
        }
        try {
            const lists = pageSelectMenuSys.getPageLists();
            for (let g = 0; g < lists.length; g++) {
                const grp = lists[g];
                if (!grp || !Array.isArray(grp.items)) continue;
                let hasLocalCatalog = false;
                let externalCatalogIdx = -1;
                for (let i = 0; i < grp.items.length; i++) {
                    const it = grp.items[i];
                    if (!it) continue;
                    if (it.key === 'FPLCatalogPage') {
                        hasLocalCatalog = true;
                    } else if (it.name === 'Flight Plan Catalog') {
                        if (!it.key) {
                            it.key = 'FPLCatalogPage';
                            hasLocalCatalog = true;
                        } else {
                            externalCatalogIdx = i; // e.g. Navigraph SimBrief FlightPlanCatalog
                        }
                    } else if (it.name === 'User WPT Information') {
                        it.key = 'UserWptInfoPage';
                    } else if (it.name === 'Nearest User WPTs') {
                        it.key = 'NearestUserWptsPage';
                    } else if (it.name === 'Nearest Frequencies') {
                        it.key = 'NearestFreqsPage';
                    } else if (it.name === 'GPS Status') {
                        it.key = 'GPSStatusPage';
                    } else if (it.name === 'System Status') {
                        it.key = 'SystemStatusPage';
                    }
                }
                if (externalCatalogIdx >= 0 && !hasLocalCatalog) {
                    grp.items.splice(externalCatalogIdx + 1, 0, { name: 'Stored FPL Catalog', key: 'FPLCatalogPage' });
                    if (typeof pageSelectMenuSys.setPageList === 'function') {
                        pageSelectMenuSys.setPageList(g, grp);
                    }
                }
            }
            if (typeof pageSelectMenuSys.compute === 'function') {
                pageSelectMenuSys.compute();
            } else if (pageSelectMenuSys.pageSelectView && typeof pageSelectMenuSys.pageSelectView.compute === 'function') {
                pageSelectMenuSys.pageSelectView.compute();
            }
        } catch (e) {}
    }

    function activateMediumPageSelectEntries(pageSelectMenuSys) {
        if (pageSelectMenuSys && typeof pageSelectMenuSys.attachPageSelectView === 'function' && !pageSelectMenuSys._wtAttachWrapped) {
            pageSelectMenuSys._wtAttachWrapped = true;
            const origAttach = pageSelectMenuSys.attachPageSelectView.bind(pageSelectMenuSys);
            pageSelectMenuSys.attachPageSelectView = function () {
                const res = origAttach.apply(this, arguments);
                applyPageSelectCatalogAndPages(pageSelectMenuSys);
                return res;
            };
        }
        applyPageSelectCatalogAndPages(pageSelectMenuSys);
        Promise.resolve().then(function () { applyPageSelectCatalogAndPages(pageSelectMenuSys); });
        if (typeof setTimeout === 'function') {
            setTimeout(function () { applyPageSelectCatalogAndPages(pageSelectMenuSys); }, 0);
        }
    }

    function installMediumUsabilitySupport(binder) {
        if (shouldInstallG1000Enhancements) {
        patchMediumUsabilityUi();
    }
        if (!binder) return;
        restorePersistedUserWaypointsToRepo();
        if (typeof setTimeout === 'function') {
            // Re-check once after Coherent DataStorage finishes attaching on slower aircraft loads
            setTimeout(function () {
                restorePersistedUserWaypointsToRepo();
                loadRecentFromStorage();
            }, 1500);
        }
        if (binder.bus) {
            try {
                const busSub = binder.bus.getSubscriber();
                busSub.on('wt_ct182t_user_fac_sync').handle(function (msg) {
                    if (msg && msg.ident && typeof msg.lat === 'number' && typeof msg.lon === 'number') {
                        registerUserFacilityInRepo(msg.ident, msg.lat, msg.lon, !!msg.isTemporary, msg.name || msg.ident, true);
                    }
                });
                busSub.on('wt_ct182t_user_fac_delete').handle(function (msg) {
                    if (msg && (msg.ident || msg.icao)) {
                        const cleanId = msg.ident
                            ? String(msg.ident).trim().toUpperCase()
                            : ((sdk && sdk.ICAO && typeof sdk.ICAO.getIdent === 'function') ? sdk.ICAO.getIdent(msg.icao).trim().toUpperCase() : '');
                        if (cleanId) {
                            deletePersistedUserWaypoint(cleanId, true);
                        }
                    }
                });
                busSub.on('set_radio_state').handle(function (ev) {
                    try {
                        const comType = (sdk && sdk.RadioType && sdk.RadioType.Com !== undefined) ? sdk.RadioType.Com : 'COM';
                        if (ev && ev.selected && (ev.radioType === comType || String(ev.radioType).toUpperCase() === 'COM')) {
                            activeComTuningIndex = (ev.index === 2) ? 2 : 1;
                        }
                    } catch (e) {}
                });
            } catch (e) {}
        }

        // Pre-warm nearby Airports, VORs & NDBs into facilityDirectory for Name/City search, Nearest Frequencies & Map Pointer snap
        if (binder.bus && typeof setTimeout === 'function') {
            setTimeout(function () {
                const FST = sdk.FacilitySearchType || {};
                if (FST.Airport !== undefined) refreshNearestForType(FST.Airport, null, true, null);
                if (FST.Vor !== undefined) refreshNearestForType(FST.Vor, null, true, null);
                if (FST.Ndb !== undefined) refreshNearestForType(FST.Ndb, null, true, null);
            }, 2500);
        }
        if (binder.bus && isMfdContext) {
            try {
                const sub = binder.bus.getSubscriber();
                const onFplEvt = function () {
                    if (typeof setTimeout === 'function') {
                        setTimeout(refreshWideFplPanel, 20);
                    } else {
                        refreshWideFplPanel();
                    }
                };
                sub.on('fplCalculated').handle(onFplEvt);
                sub.on('fplLegChange').handle(onFplEvt);
                sub.on('fplActiveLegChange').handle(onFplEvt);
                sub.on('fplSegmentChange').handle(onFplEvt);
            } catch (e) {}
            try {
                const mfdModRef = window.g1000nximfd;
                if (mfdModRef && mfdModRef.MapUserSettings && typeof mfdModRef.MapUserSettings.getMfdManager === 'function') {
                    const mfdMapMgr = mfdModRef.MapUserSettings.getMfdManager(binder.bus);
                    const rangeSetting = mfdMapMgr && typeof mfdMapMgr.getSetting === 'function' ? mfdMapMgr.getSetting('mapRangeIndex') : null;
                    if (rangeSetting && typeof rangeSetting.sub === 'function') {
                        rangeSetting.sub(function (v) {
                            if (typeof v === 'number' && isFinite(v)) {
                                safeSetSimVar('L:WTG1000_MFD_MAP_RANGE_IDX', 'Number', v);
                            }
                        }, true);
                    }
                }
            } catch (e) {}
            if (!wideFplTickTimer && typeof setInterval === 'function') {
                wideFplTickTimer = setInterval(function () {
                    if (submenuViewService && submenuViewService.openPageKey.get() === 'FPLPage') {
                        refreshWideFplPanel();
                    }
                }, 1000);
            }
        }
        if (binder.viewService) {
            registerMediumMfdPages(binder.viewService);
        }
        if (binder.pageSelectMenuSystem) {
            activateMediumPageSelectEntries(binder.pageSelectMenuSystem);
        }
    }

    if (shouldInstallG1000Enhancements) {
        patchMediumUsabilityUi();
    }
