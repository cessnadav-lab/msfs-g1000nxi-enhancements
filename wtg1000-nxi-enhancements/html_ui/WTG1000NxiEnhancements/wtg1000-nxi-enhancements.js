/**
 * Garmin G1000 NXi Real-World Avionics Enhancements for MSFS 2020 & MSFS 2024 (WTG1000 / WTG1000v2)
 * Version: 2.2.12 (Build 832)
 *
 * Standalone global WTG1000 AvionicsPlugin supporting all G1000 NXi aircraft
 * (Asobo Cessna 172 Skyhawk G1000, Carenado CT182T, C208B, G36, G58, DA40NG, DA42, DA62, SR22, FSR500, etc.)
 * without modifying any Official MSFS package files.
 */
(function () {
    const sdk = window.msfssdk;
    if (!sdk || typeof sdk.registerPlugin !== 'function') {
        return;
    }

    const g1000Mod = window.g1000nxipfd || window.g1000nximfd || {};
    const BasePlugin = g1000Mod.G1000AvionicsPlugin || sdk.AvionicsPlugin;
    if (!BasePlugin) {
        return;
    }

    if (window.__WTG1000_NXI_ENHANCEMENTS_VER__) {
        return;
    }
    const shouldInstallG1000Enhancements = true;
    window.__WTG1000_NXI_ENHANCEMENTS_VER__ = 832;

    // =========================================================================
    // 1. WTG1000 NXi Missed-Approach Procedure Load Fix (PFD & MFD)
    // =========================================================================

    const RELOCATED_META_KEY = 'wt_relocated_mapr_meta';
    const RELOCATED_SYNC_TOPIC = 'wt_relocated_mapr_sync';
    const EXPLICIT_ACTIVATE_TOPIC = 'wt_explicit_activate_leg';
    const syncedRelocatedMetaByPlanIndex = {};
    let lastExplicitActivateInfo = null;

    function matchesRelocatedMetaEntry(legDef, ent) {
        if (!legDef || !legDef.leg || !ent) {
            return false;
        }
        if (ent.legType !== undefined && legDef.leg.type !== ent.legType) {
            return false;
        }
        const legIcao = legDef.leg.fixIcao || '';
        if (ent.fixIcao && legIcao !== ent.fixIcao) {
            return false;
        }
        return true;
    }

    function getRelocatedMetaForPlan(plan) {
        let planMeta = null;
        try {
            if (plan && typeof plan.getUserData === 'function') {
                const raw = plan.getUserData(RELOCATED_META_KEY);
                if (raw && Array.isArray(raw.entries)) {
                    planMeta = raw;
                }
            }
        } catch (e) {}
        const planIdx = (plan && typeof plan.planIndex === 'number') ? plan.planIndex : 0;
        const busMeta = syncedRelocatedMetaByPlanIndex[planIdx] || null;
        if (planMeta && busMeta) {
            return (busMeta.ts || 0) > (planMeta.ts || 0) ? busMeta : planMeta;
        }
        return planMeta || busMeta;
    }

    function hasRelocatedMaprFlag(plan, legDef, flagName, segIndexOpt, segLegIndexOpt) {
        try {
            if (legDef && legDef.userData && legDef.userData[flagName]) {
                return true;
            }
            if (!plan || !legDef) {
                return false;
            }
            const meta = getRelocatedMetaForPlan(plan);
            if (!meta || !Array.isArray(meta.entries) || meta.entries.length === 0) {
                return false;
            }
            let segIdx = segIndexOpt;
            let segLegIdx = segLegIndexOpt;
            if ((typeof segIdx !== 'number' || typeof segLegIdx !== 'number')
                && typeof plan.getLegIndexFromLeg === 'function'
                && typeof plan.getSegmentIndex === 'function') {
                const gIdx = plan.getLegIndexFromLeg(legDef);
                if (gIdx >= 0) {
                    segIdx = plan.getSegmentIndex(gIdx);
                    const seg = typeof plan.tryGetSegment === 'function' ? plan.tryGetSegment(segIdx) : plan.getSegment(segIdx);
                    if (seg) {
                        segLegIdx = gIdx - seg.offset;
                    }
                }
            }
            for (let i = 0; i < meta.entries.length; i++) {
                const ent = meta.entries[i];
                if (!ent || !ent.flags || !ent.flags[flagName]) {
                    continue;
                }
                if (typeof segIdx === 'number' && typeof segLegIdx === 'number'
                    && ent.segIndex === segIdx && ent.segLegIndex === segLegIdx
                    && matchesRelocatedMetaEntry(legDef, ent)) {
                    return true;
                }
            }
        } catch (e) {}
        return false;
    }

    function publishRelocatedMeta(fms, plan, entries) {
        const planIdx = (plan && typeof plan.planIndex === 'number') ? plan.planIndex : 0;
        const ts = Date.now();
        const payload = {
            planIndex: planIdx,
            ts: ts,
            entries: entries
        };
        try {
            syncedRelocatedMetaByPlanIndex[planIdx] = { ts: ts, entries: entries };
        } catch (e) {}
        try {
            if (plan && typeof plan.setUserData === 'function') {
                plan.setUserData(RELOCATED_META_KEY, { ts: ts, entries: entries });
            }
        } catch (e) {}
        try {
            if (fms && fms.bus && typeof fms.bus.getPublisher === 'function') {
                fms.bus.getPublisher().pub(RELOCATED_SYNC_TOPIC, payload, true, false);
            }
        } catch (e) {}
    }

    function subscribeMissedApproachSyncBus(bus, plannerOrFms) {
        try {
            if (!bus || typeof bus.getSubscriber !== 'function') {
                return;
            }
            if (plannerOrFms) {
                bus._wtMissedApprPlannerRef = plannerOrFms;
            }
            if (bus._wtMissedApprBusSubbed) {
                return;
            }
            bus._wtMissedApprBusSubbed = true;
            const sub = bus.getSubscriber();
            sub.on(RELOCATED_SYNC_TOPIC).handle(function (data) {
                try {
                    if (!data || typeof data.planIndex !== 'number') {
                        return;
                    }
                    const entries = Array.isArray(data.entries) ? data.entries : [];
                    syncedRelocatedMetaByPlanIndex[data.planIndex] = {
                        ts: data.ts || Date.now(),
                        entries: entries
                    };
                    const ref = bus._wtMissedApprPlannerRef;
                    const planner = (ref && ref.flightPlanner) ? ref.flightPlanner : ref;
                    if (planner && typeof planner.hasFlightPlan === 'function' && planner.hasFlightPlan(data.planIndex)) {
                        const localPlan = planner.getFlightPlan(data.planIndex);
                        if (localPlan && typeof localPlan.tryGetLeg === 'function') {
                            for (let i = 0; i < entries.length; i++) {
                                const ent = entries[i];
                                if (!ent || !ent.flags) {
                                    continue;
                                }
                                const legDef = localPlan.tryGetLeg(ent.segIndex, ent.segLegIndex);
                                if (legDef && legDef.userData && matchesRelocatedMetaEntry(legDef, ent)) {
                                    const keys = Object.keys(ent.flags);
                                    for (let k = 0; k < keys.length; k++) {
                                        if (ent.flags[keys[k]]) {
                                            legDef.userData[keys[k]] = true;
                                        }
                                    }
                                }
                            }
                        }
                    }
                } catch (e) {}
            });
            sub.on(EXPLICIT_ACTIVATE_TOPIC).handle(function (data) {
                try {
                    if (!data) {
                        return;
                    }
                    const now = Date.now();
                    lastExplicitActivateInfo = {
                        planIndex: typeof data.planIndex === 'number' ? data.planIndex : 0,
                        segmentIndex: data.segmentIndex,
                        segmentLegIndex: data.segmentLegIndex,
                        globalIndex: data.globalIndex,
                        localTs: now
                    };
                    const ref = bus._wtMissedApprPlannerRef;
                    const planner = (ref && ref.flightPlanner) ? ref.flightPlanner : ref;
                    if (planner && typeof planner.hasFlightPlan === 'function' && planner.hasFlightPlan(lastExplicitActivateInfo.planIndex)) {
                        const localPlan = planner.getFlightPlan(lastExplicitActivateInfo.planIndex);
                        const legDef = (localPlan && typeof localPlan.tryGetLeg === 'function')
                            ? localPlan.tryGetLeg(data.segmentIndex, data.segmentLegIndex)
                            : null;
                        if (legDef && legDef.userData) {
                            legDef.userData['wt_explicit_activate_ts'] = now;
                        }
                    }
                } catch (e) {}
            });
        } catch (e) {}
    }

    function copyRelocatedLegVerticalData(plan, segIndex, segLegIndex, srcDef) {
        try {
            if (!plan || segIndex < 0 || segLegIndex < 0 || !srcDef || !srcDef.verticalData) {
                return;
            }
            if (typeof plan.setLegVerticalData !== 'function') {
                return;
            }
            plan.setLegVerticalData(segIndex, segLegIndex, Object.assign({}, srcDef.verticalData));
        } catch (e) {}
    }

    function clearStaleArrivalSegments(plan, activeLegDef) {
        if (!plan || !plan.procedureDetails || plan.procedureDetails.arrivalIndex < 0) {
            return;
        }
        plan.setArrival();
        const arrSegments = Array.from(plan.segmentsOfType(sdk.FlightPlanSegmentType.Arrival));
        for (let i = arrSegments.length - 1; i >= 0; i--) {
            const arrSeg = arrSegments[i];
            if (!arrSeg) {
                continue;
            }
            const segLen = Array.isArray(arrSeg.legs) ? arrSeg.legs.length : 0;
            const nextPlanLen = Math.max(0, plan.length - segLen);
            if (plan.activeLateralLeg >= nextPlanLen || (segLen > 0 && arrSeg.offset <= plan.activeLateralLeg)) {
                let safeIdx = plan.activeLateralLeg;
                if (arrSeg.offset <= safeIdx) {
                    safeIdx = Math.max(0, safeIdx - segLen);
                }
                safeIdx = nextPlanLen > 0 ? Math.min(safeIdx, nextPlanLen - 1) : 0;
                if (safeIdx !== plan.activeLateralLeg) {
                    plan.setLateralLeg(safeIdx);
                }
            }
            plan.removeSegment(arrSeg.segmentIndex);
        }
        if (activeLegDef && typeof plan.getLegIndexFromLeg === 'function') {
            const verifiedIdx = plan.getLegIndexFromLeg(activeLegDef);
            if (verifiedIdx >= 0 && verifiedIdx !== plan.activeLateralLeg) {
                plan.setLateralLeg(verifiedIdx);
            }
        }
    }

    function isValidApproachTarget(facility, approachIndex, visualRunwayNumber, visualRunwayDesignator) {
        if (!facility) {
            return false;
        }
        const isVisual = typeof approachIndex === 'number' && approachIndex < 0;
        if (isVisual) {
            if (visualRunwayNumber === undefined || visualRunwayNumber === null) {
                return false;
            }
            if (Array.isArray(facility.runways)) {
                if (sdk && sdk.RunwayUtils && typeof sdk.RunwayUtils.matchOneWayRunway === 'function') {
                    return !!sdk.RunwayUtils.matchOneWayRunway(facility, visualRunwayNumber, visualRunwayDesignator);
                }
                return facility.runways.length > 0;
            }
            return true;
        }
        if (typeof approachIndex !== 'number' || isNaN(approachIndex)) {
            return false;
        }
        if (Array.isArray(facility.approaches)) {
            return !!facility.approaches[approachIndex];
        }
        return true;
    }

    function isValidVfrApproachTarget(facility, approachIndex) {
        if (!facility) {
            return false;
        }
        if (typeof approachIndex === 'number') {
            if (isNaN(approachIndex) || approachIndex < 0) {
                return false;
            }
            if (Array.isArray(facility.approaches)) {
                return !!facility.approaches[approachIndex];
            }
            return true;
        }
        return !!approachIndex;
    }

    function isHoldLegType(legType) {
        if (!sdk) {
            return false;
        }
        if (sdk.FlightPlanUtils && typeof sdk.FlightPlanUtils.isHoldLeg === 'function') {
            return sdk.FlightPlanUtils.isHoldLeg(legType);
        }
        const Lt = sdk.LegType || {};
        return legType === Lt.HM || legType === Lt.HF || legType === Lt.HA;
    }

    function isFixTerminatingLegType(legType) {
        if (!sdk) {
            return false;
        }
        if (isHoldLegType(legType)) {
            return true;
        }
        if (sdk.FlightPlanUtils && typeof sdk.FlightPlanUtils.isToFixLeg === 'function') {
            return sdk.FlightPlanUtils.isToFixLeg(legType);
        }
        const Lt = sdk.LegType || {};
        return legType === Lt.AF || legType === Lt.CF || legType === Lt.DF
            || legType === Lt.IF || legType === Lt.RF || legType === Lt.TF;
    }

    function isFacilityIcao(icao) {
        if (!icao || typeof icao !== 'string') {
            return false;
        }
        if (sdk && sdk.ICAO && typeof sdk.ICAO.isFacility === 'function') {
            return sdk.ICAO.isFacility(icao);
        }
        return icao.trim().length > 0;
    }

    function cloneVectorArray(arr) {
        if (!Array.isArray(arr)) {
            return [];
        }
        const out = [];
        for (let i = 0; i < arr.length; i++) {
            out.push(Object.assign({}, arr[i]));
        }
        return out;
    }

    function cloneLegCalculations(calc) {
        if (!calc) {
            return undefined;
        }
        return {
            courseMagVar: calc.courseMagVar || 0,
            startLat: calc.startLat,
            startLon: calc.startLon,
            endLat: calc.endLat,
            endLon: calc.endLon,
            distance: calc.distance || 0,
            distanceWithTransitions: calc.distanceWithTransitions || 0,
            initialDtk: calc.initialDtk,
            cumulativeDistance: calc.cumulativeDistance || 0,
            cumulativeDistanceWithTransitions: calc.cumulativeDistanceWithTransitions || 0,
            flightPath: cloneVectorArray(calc.flightPath),
            ingress: cloneVectorArray(calc.ingress),
            ingressJoinIndex: calc.ingressJoinIndex !== undefined ? calc.ingressJoinIndex : -1,
            ingressToEgress: cloneVectorArray(calc.ingressToEgress),
            egressJoinIndex: calc.egressJoinIndex !== undefined ? calc.egressJoinIndex : -1,
            egress: cloneVectorArray(calc.egress),
            endsInFallback: !!calc.endsInFallback
        };
    }

    /**
     * Checks whether the active flight plan is currently in the missed approach
     * with at most one distinct fix remaining (e.g., inbound to the final holding
     * fix / MAHP, established in the missed-approach hold at the MAHP, or on a
     * terminal VM/FM missed-approach leg).
     */
    function isPastLastFixInMissedApproach(fms) {
        try {
            if (!fms || typeof fms.hasPrimaryFlightPlan !== 'function' || !fms.hasPrimaryFlightPlan()) {
                return false;
            }
            const garmin = window.garminsdk;
            if (garmin && garmin.DirectToState && typeof fms.getDirectToState === 'function') {
                if (fms.getDirectToState() === garmin.DirectToState.TORANDOM) {
                    return false;
                }
            }

            const plan = fms.getPrimaryFlightPlan();
            if (!plan || plan.length < 2 || plan.segmentCount < 1) {
                return false;
            }

            const activeGlobalIndex = plan.activeLateralLeg;
            if (activeGlobalIndex < 0 || activeGlobalIndex >= plan.length) {
                return false;
            }

            const activeSegIndex = plan.getSegmentIndex(activeGlobalIndex);
            if (activeSegIndex < 0) {
                return false;
            }

            const activeSegment = plan.getSegment(activeSegIndex);
            if (!activeSegment || activeSegment.segmentType !== sdk.FlightPlanSegmentType.Approach) {
                return false;
            }

            const activeSegLegIndex = activeGlobalIndex - activeSegment.offset;
            const activeLeg = activeSegment.legs[activeSegLegIndex];
            if (!activeLeg || !activeLeg.leg) {
                return false;
            }

            // Must be on a missed-approach leg
            const missedFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.MissedApproach) ? sdk.LegDefinitionFlags.MissedApproach : 2;
            if ((activeLeg.flags & missedFlag) !== missedFlag) {
                return false;
            }

            // Count distinct facility fixes remaining from the active missed-approach leg to the end of the procedure.
            // True once only the final missed-approach fix (+ its hold) or fewer remains.
            const distinctFixes = new Set();
            for (let i = activeSegLegIndex; i < activeSegment.legs.length; i++) {
                const lDef = activeSegment.legs[i];
                if (!lDef || !lDef.leg) {
                    continue;
                }
                if (isFixTerminatingLegType(lDef.leg.type) && isFacilityIcao(lDef.leg.fixIcao)) {
                    distinctFixes.add(lDef.leg.fixIcao.trim());
                }
            }

            return distinctFixes.size <= 1;
        } catch (e) {
            return false;
        }
    }

    function isDirectToRandomWithLoadablePrimary(fms) {
        try {
            const garmin = window.garminsdk;
            if (!fms || !garmin || !garmin.DirectToState || typeof fms.getDirectToState !== 'function') {
                return false;
            }
            if (fms.getDirectToState() !== garmin.DirectToState.TORANDOM) {
                return false;
            }
            if (typeof fms.hasPrimaryFlightPlan !== 'function' || !fms.hasPrimaryFlightPlan()) {
                return false;
            }
            const plan = fms.getPrimaryFlightPlan();
            if (!plan || plan.length < 2) {
                return false;
            }
            let nonApprLegCount = 0;
            for (const seg of plan.segments()) {
                if (seg.segmentType !== sdk.FlightPlanSegmentType.Approach) {
                    nonApprLegCount += seg.legs.length;
                }
            }
            return nonApprLegCount >= 1;
        } catch (e) {
            return false;
        }
    }

    /**
     * Relocates the remaining active missed-approach tail (e.g., inbound-to-MAHP leg + hold,
     * or active hold leg at MAHP) into the last non-airway Enroute segment and updates
     * activeLateralLeg to the relocated active leg, preserving continuous LNav guidance while
     * a new procedure is loaded below Enroute.
     */
    function relocateActiveMissedLegToEnroute(fms, clearStaleArrival) {
        const plan = fms.getPrimaryFlightPlan();
        const activeGlobalIndex = plan.activeLateralLeg;
        const activeSegIndex = plan.getSegmentIndex(activeGlobalIndex);
        const approachSegment = plan.getSegment(activeSegIndex);
        const activeSegLegIndex = activeGlobalIndex - approachSegment.offset;
        const activeLegDef = approachSegment.legs[activeSegLegIndex];
        const prevLegDef = activeSegLegIndex > 0 ? approachSegment.legs[activeSegLegIndex - 1] : null;
        const tailDefs = approachSegment.legs.slice(activeSegLegIndex);

        // Capture start geometry & initial course before mutating segments
        let anchorLat;
        let anchorLon;
        if (activeLegDef.calculated && typeof activeLegDef.calculated.startLat === 'number' && typeof activeLegDef.calculated.startLon === 'number') {
            anchorLat = activeLegDef.calculated.startLat;
            anchorLon = activeLegDef.calculated.startLon;
        } else if (activeLegDef.calculated && activeLegDef.calculated.flightPath && activeLegDef.calculated.flightPath.length > 0) {
            anchorLat = activeLegDef.calculated.flightPath[0].startLat;
            anchorLon = activeLegDef.calculated.flightPath[0].startLon;
        } else if (prevLegDef && prevLegDef.calculated && typeof prevLegDef.calculated.endLat === 'number' && typeof prevLegDef.calculated.endLon === 'number') {
            anchorLat = prevLegDef.calculated.endLat;
            anchorLon = prevLegDef.calculated.endLon;
        } else if (prevLegDef && prevLegDef.calculated && prevLegDef.calculated.flightPath && prevLegDef.calculated.flightPath.length > 0) {
            const lastVec = prevLegDef.calculated.flightPath[prevLegDef.calculated.flightPath.length - 1];
            anchorLat = lastVec.endLat;
            anchorLon = lastVec.endLon;
        } else if (prevLegDef && prevLegDef.leg && typeof prevLegDef.leg.lat === 'number' && typeof prevLegDef.leg.lon === 'number') {
            anchorLat = prevLegDef.leg.lat;
            anchorLon = prevLegDef.leg.lon;
        }

        let initialDfCourse;
        if (sdk.FlightPathUtils) {
            if (activeLegDef.calculated && activeLegDef.calculated.flightPath && activeLegDef.calculated.flightPath.length > 0
                && typeof sdk.FlightPathUtils.getVectorInitialCourse === 'function') {
                initialDfCourse = sdk.FlightPathUtils.getVectorInitialCourse(activeLegDef.calculated.flightPath[0]);
            }
            if ((initialDfCourse === undefined || isNaN(initialDfCourse))
                && prevLegDef && prevLegDef.calculated && prevLegDef.calculated.flightPath && prevLegDef.calculated.flightPath.length > 0
                && typeof sdk.FlightPathUtils.getLegFinalCourse === 'function') {
                initialDfCourse = sdk.FlightPathUtils.getLegFinalCourse(prevLegDef.calculated);
            }
        }

        // Capture rollback info and existing valid relocated meta before mutating
        const prevDirectToData = (plan.directToData && plan.directToData.segmentIndex >= 0)
            ? { segmentIndex: plan.directToData.segmentIndex, segmentLegIndex: plan.directToData.segmentLegIndex }
            : null;
        const prevMetaObj = getRelocatedMetaForPlan(plan);
        const prevMetaEntries = (prevMetaObj && Array.isArray(prevMetaObj.entries)) ? prevMetaObj.entries.slice() : [];
        const metaEntries = [];
        for (let i = 0; i < prevMetaEntries.length; i++) {
            const ent = prevMetaEntries[i];
            const existingLeg = (ent && typeof plan.tryGetLeg === 'function')
                ? plan.tryGetLeg(ent.segIndex, ent.segLegIndex)
                : null;
            if (existingLeg && matchesRelocatedMetaEntry(existingLeg, ent)) {
                metaEntries.push({
                    segIndex: ent.segIndex,
                    segLegIndex: ent.segLegIndex,
                    fixIcao: ent.fixIcao,
                    legType: ent.legType,
                    flags: Object.assign({}, ent.flags)
                });
            }
        }
        const addMetaFlag = function (segIdx, segLegIdx, legDef, flagName) {
            plan.setLegUserData(segIdx, segLegIdx, flagName, true);
            let found = null;
            for (let i = 0; i < metaEntries.length; i++) {
                if (metaEntries[i].segIndex === segIdx && metaEntries[i].segLegIndex === segLegIdx) {
                    found = metaEntries[i];
                    break;
                }
            }
            if (!found) {
                found = {
                    segIndex: segIdx,
                    segLegIndex: segLegIdx,
                    fixIcao: (legDef && legDef.leg && legDef.leg.fixIcao) || '',
                    legType: (legDef && legDef.leg) ? legDef.leg.type : undefined,
                    flags: {}
                };
                metaEntries.push(found);
            }
            found.flags[flagName] = true;
        };

        // Clear any stale Direct-To data pointing into the old approach segment
        if (plan.directToData && plan.directToData.segmentIndex === activeSegIndex) {
            plan.setDirectToData(-1);
        }

        // Locate or insert target Enroute segment BEFORE removing any Arrival segments so activeLateralLeg stays in-bounds
        let enrouteSegIndex = fms.findLastEnrouteSegmentIndex(plan);
        let enrouteSegment = plan.tryGetSegment(enrouteSegIndex);
        let createdEnrouteSeg = false;
        if (!enrouteSegment || enrouteSegment.segmentType !== sdk.FlightPlanSegmentType.Enroute || enrouteSegment.airway !== undefined) {
            const insertIdx = enrouteSegment ? enrouteSegIndex + 1 : 1;
            enrouteSegment = fms.planInsertSegment(insertIdx, sdk.FlightPlanSegmentType.Enroute);
            enrouteSegIndex = enrouteSegment.segmentIndex;
            createdEnrouteSeg = true;
        }

        const Lt = sdk.LegType;
        const dtoFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.DirectTo) ? sdk.LegDefinitionFlags.DirectTo : 1;
        const legType = activeLegDef.leg.type;
        let firstAddedDef = null;
        let newActiveDef = null;
        let lastAddedDef = null;
        const addedDefs = [];

        if (tailDefs.length === 1 && isHoldLegType(legType)) {
            if (enrouteSegment.legs.length > 0 || plan.getPrevLeg(enrouteSegIndex, 0) !== null) {
                const discoDef = plan.addLeg(enrouteSegIndex, sdk.FlightPlan.createLeg({ type: Lt.Discontinuity }));
                addedDefs.push(discoDef);
                if (!firstAddedDef) {
                    firstAddedDef = discoDef;
                }
            }

            const transMode = (typeof SimVar !== 'undefined')
                ? Number(SimVar.GetSimVarValue('L:WTAP_LNav_Transition_Mode', 'number') || 0)
                : 0;
            const ingressMode = (sdk.LNavTransitionMode && sdk.LNavTransitionMode.Ingress !== undefined)
                ? sdk.LNavTransitionMode.Ingress
                : 1;
            const unsuspendMode = (sdk.LNavTransitionMode && sdk.LNavTransitionMode.Unsuspend !== undefined)
                ? sdk.LNavTransitionMode.Unsuspend
                : 3;
            let parentFixLeg = null;

            if ((transMode === ingressMode || transMode === unsuspendMode)
                && prevLegDef
                && prevLegDef.calculated
                && prevLegDef.calculated.flightPath
                && prevLegDef.calculated.flightPath.length > 0
                && sdk.FlightPathUtils
                && typeof sdk.FlightPathUtils.getLegFinalCourse === 'function') {
                const entryTrueCourse = sdk.FlightPathUtils.getLegFinalCourse(prevLegDef.calculated);
                if (entryTrueCourse !== undefined && !isNaN(entryTrueCourse)) {
                    parentFixLeg = sdk.FlightPlan.createLeg({
                        type: Lt.CF,
                        fixIcao: activeLegDef.leg.fixIcao,
                        course: entryTrueCourse,
                        trueDegrees: true
                    });
                }
            }

            if (!parentFixLeg) {
                parentFixLeg = sdk.FlightPlan.createLeg({
                    type: Lt.IF,
                    fixIcao: activeLegDef.leg.fixIcao
                });
            }

            const parentDef = plan.addLeg(enrouteSegIndex, parentFixLeg);
            addedDefs.push(parentDef);
            if (!firstAddedDef) {
                firstAddedDef = parentDef;
            }

            const holdLegCopy = sdk.FlightPlan.createLeg(activeLegDef.leg);
            if (sdk.FixTypeFlags && sdk.FixTypeFlags.MAHP) {
                holdLegCopy.fixTypeFlags &= ~sdk.FixTypeFlags.MAHP;
            }
            newActiveDef = plan.addLeg(enrouteSegIndex, holdLegCopy);
            addedDefs.push(newActiveDef);
            if (activeLegDef.calculated) {
                newActiveDef.calculated = cloneLegCalculations(activeLegDef.calculated);
            }
            const newSegLegIndex = enrouteSegment.legs.indexOf(newActiveDef);
            if (newSegLegIndex >= 0) {
                copyRelocatedLegVerticalData(plan, enrouteSegIndex, newSegLegIndex, activeLegDef);
                addMetaFlag(enrouteSegIndex, newSegLegIndex, newActiveDef, 'wt_relocated_mapr_hold');
            }
            lastAddedDef = newActiveDef;
        } else {
            if (enrouteSegment.legs.length > 0 || plan.getPrevLeg(enrouteSegIndex, 0) !== null) {
                const discoDef = plan.addLeg(enrouteSegIndex, sdk.FlightPlan.createLeg({ type: Lt.Discontinuity }), undefined, dtoFlag);
                addedDefs.push(discoDef);
                if (!firstAddedDef) {
                    firstAddedDef = discoDef;
                }
            }

            if (legType === Lt.FM && prevLegDef && prevLegDef.leg && isFacilityIcao(prevLegDef.leg.fixIcao)) {
                const fmOriginDef = plan.addLeg(enrouteSegIndex, sdk.FlightPlan.createLeg({
                    type: Lt.IF,
                    fixIcao: prevLegDef.leg.fixIcao
                }), undefined, dtoFlag);
                addedDefs.push(fmOriginDef);
                if (!firstAddedDef) {
                    firstAddedDef = fmOriginDef;
                }
            } else if (legType !== Lt.IF) {
                if (typeof anchorLat === 'number' && !isNaN(anchorLat) && typeof anchorLon === 'number' && !isNaN(anchorLon)) {
                    const anchorIfDef = plan.addLeg(enrouteSegIndex, sdk.FlightPlan.createLeg({
                        type: Lt.IF,
                        lat: anchorLat,
                        lon: anchorLon
                    }), undefined, dtoFlag);
                    addedDefs.push(anchorIfDef);
                    if (!firstAddedDef) {
                        firstAddedDef = anchorIfDef;
                    }
                } else if (prevLegDef && prevLegDef.leg && isFacilityIcao(prevLegDef.leg.fixIcao)) {
                    const anchorFixDef = plan.addLeg(enrouteSegIndex, sdk.FlightPlan.createLeg({
                        type: Lt.IF,
                        fixIcao: prevLegDef.leg.fixIcao
                    }), undefined, dtoFlag);
                    addedDefs.push(anchorFixDef);
                    if (!firstAddedDef) {
                        firstAddedDef = anchorFixDef;
                    }
                }
            }

            const isDiscontinuityLeg = function (t) {
                if (sdk.FlightPlanUtils && typeof sdk.FlightPlanUtils.isDiscontinuityLeg === 'function') {
                    return sdk.FlightPlanUtils.isDiscontinuityLeg(t);
                }
                return t === Lt.Discontinuity || t === Lt.ThruDiscontinuity;
            };

            for (let k = 0; k < tailDefs.length; k++) {
                const srcDef = tailDefs[k];
                if (!srcDef || !srcDef.leg) {
                    continue;
                }
                if (k > 0 && ((srcDef.flags & dtoFlag) === dtoFlag) && (isDiscontinuityLeg(srcDef.leg.type) || !isFacilityIcao(srcDef.leg.fixIcao))) {
                    continue;
                }

                const legCopy = sdk.FlightPlan.createLeg(srcDef.leg);
                if (k === 0 && legCopy.type === Lt.DF && legCopy.course === 0 && initialDfCourse !== undefined && !isNaN(initialDfCourse)) {
                    const normCourse = ((initialDfCourse % 360) + 360) % 360;
                    legCopy.course = normCourse === 0 ? 360 : normCourse;
                    legCopy.trueDegrees = true;
                }
                if (sdk.FixTypeFlags && sdk.FixTypeFlags.MAHP) {
                    legCopy.fixTypeFlags &= ~sdk.FixTypeFlags.MAHP;
                }

                const addedDef = plan.addLeg(enrouteSegIndex, legCopy);
                addedDefs.push(addedDef);
                if (srcDef.calculated) {
                    addedDef.calculated = cloneLegCalculations(srcDef.calculated);
                }
                if (!firstAddedDef) {
                    firstAddedDef = addedDef;
                }
                const addedSegLegIdx = enrouteSegment.legs.indexOf(addedDef);
                if (addedSegLegIdx >= 0) {
                    copyRelocatedLegVerticalData(plan, enrouteSegIndex, addedSegLegIdx, srcDef);
                    addMetaFlag(enrouteSegIndex, addedSegLegIdx, addedDef, 'wt_relocated_mapr_hold');
                    if (newActiveDef === null && !isHoldLegType(legCopy.type)) {
                        addMetaFlag(enrouteSegIndex, addedSegLegIdx, addedDef, 'wt_relocated_mapr_direct_arrow');
                    }
                }
                if (newActiveDef === null) {
                    newActiveDef = addedDef;
                }
                lastAddedDef = addedDef;
            }

            if (lastAddedDef && lastAddedDef.leg) {
                const lastType = lastAddedDef.leg.type;
                if (!isHoldLegType(lastType) && lastType !== Lt.FM && lastType !== Lt.VM) {
                    const lastSegIdx = enrouteSegment.legs.indexOf(lastAddedDef);
                    if (lastSegIdx >= 0) {
                        addMetaFlag(enrouteSegIndex, lastSegIdx, lastAddedDef, 'wt_relocated_mapr_suspend_end');
                    }
                }
            }
        }

        // Publish cross-instrument synced metadata BEFORE switching activeLateralLeg
        publishRelocatedMeta(fms, plan, metaEntries);

        const calcStartIndex = firstAddedDef ? plan.getLegIndexFromLeg(firstAddedDef) : -1;
        const newGlobalIndex = plan.getLegIndexFromLeg(newActiveDef);
        plan.setCalculatingLeg(calcStartIndex >= 0 ? calcStartIndex : newGlobalIndex);
        plan.setLateralLeg(newGlobalIndex);

        // Remove stale Arrival segments AFTER activeLateralLeg is safely anchored in Enroute
        if (clearStaleArrival) {
            clearStaleArrivalSegments(plan, newActiveDef);
        }

        return {
            enrouteSegIndex: enrouteSegIndex,
            createdEnrouteSeg: createdEnrouteSeg,
            addedDefs: addedDefs,
            origActiveLegDef: activeLegDef,
            newActiveDef: newActiveDef,
            prevDirectToData: prevDirectToData,
            prevMetaEntries: prevMetaEntries
        };
    }

    function rollbackRelocatedMissedLeg(fms, reloc) {
        if (!fms || !reloc) {
            return;
        }
        try {
            const plan = fms.getPrimaryFlightPlan();
            if (!plan) {
                return;
            }
            if (reloc.origActiveLegDef && typeof plan.getLegIndexFromLeg === 'function') {
                const origIdx = plan.getLegIndexFromLeg(reloc.origActiveLegDef);
                if (origIdx >= 0) {
                    plan.setCalculatingLeg(origIdx);
                    plan.setLateralLeg(origIdx);
                }
            }
            if (reloc.createdEnrouteSeg) {
                const seg = plan.tryGetSegment(reloc.enrouteSegIndex);
                if (seg && seg.segmentType === sdk.FlightPlanSegmentType.Enroute) {
                    plan.removeSegment(reloc.enrouteSegIndex);
                }
            } else if (Array.isArray(reloc.addedDefs) && reloc.addedDefs.length > 0) {
                const seg = plan.tryGetSegment(reloc.enrouteSegIndex);
                if (seg) {
                    for (let i = reloc.addedDefs.length - 1; i >= 0; i--) {
                        const idx = seg.legs.indexOf(reloc.addedDefs[i]);
                        if (idx >= 0) {
                            plan.removeLeg(reloc.enrouteSegIndex, idx, true);
                        }
                    }
                }
            }
            if (reloc.origActiveLegDef && typeof plan.getLegIndexFromLeg === 'function') {
                const finalOrigIdx = plan.getLegIndexFromLeg(reloc.origActiveLegDef);
                if (finalOrigIdx >= 0) {
                    plan.setCalculatingLeg(finalOrigIdx);
                    plan.setLateralLeg(finalOrigIdx);
                }
            }
            if (reloc.prevDirectToData && reloc.prevDirectToData.segmentIndex >= 0) {
                plan.setDirectToData(reloc.prevDirectToData.segmentIndex, reloc.prevDirectToData.segmentLegIndex);
            }
            publishRelocatedMeta(fms, plan, reloc.prevMetaEntries || []);
        } catch (e) {
            console.error('CT182TGfc700Plugin: rollbackRelocatedMissedLeg error', e);
        }
    }

    function clearSpentApproachAfterRelocation(fms) {
        try {
            const plan = fms.getPrimaryFlightPlan();
            const garmin = window.garminsdk;
            const UserKey = (garmin && garmin.FmsFplUserDataKey) ? garmin.FmsFplUserDataKey : {};
            plan.setApproach();
            const appSegments = Array.from(plan.segmentsOfType(sdk.FlightPlanSegmentType.Approach));
            for (let i = appSegments.length - 1; i >= 0; i--) {
                plan.removeSegment(appSegments[i].segmentIndex);
            }
            if (UserKey.VisualApproach) plan.deleteUserData(UserKey.VisualApproach);
            if (UserKey.VisualApproachRunway) plan.deleteUserData(UserKey.VisualApproachRunway);
            if (UserKey.VfrApproach) plan.deleteUserData(UserKey.VfrApproach);
            if (UserKey.ApproachSkipCourseReversal) plan.deleteUserData(UserKey.ApproachSkipCourseReversal);
            if (fms.publisher && fms.lnavControlTopicMap && fms.lnavControlTopicMap['activate_missed_approach']) {
                fms.publisher.pub(fms.lnavControlTopicMap['activate_missed_approach'], false, true, true);
            }
            if (typeof fms.updateApproachDetails === 'function') {
                fms.updateApproachDetails();
            }
        } catch (e) {
            console.error('CT182TGfc700Plugin: clearSpentApproachAfterRelocation error', e);
        }
    }

    function patchLNavComputerPrototype() {
        try {
            const LNavComp = sdk && sdk.LNavComputer;
            if (!LNavComp || !LNavComp.prototype || LNavComp.prototype._wtHoldRelocPatched) {
                return;
            }
            LNavComp.prototype._wtHoldRelocPatched = true;

            const origResetVectors = LNavComp.prototype.resetVectors;
            LNavComp.prototype.resetVectors = function () {
                try {
                    if (this.bus) {
                        subscribeMissedApproachSyncBus(this.bus, this.flightPlanner);
                    }
                    const fp = (this.flightPlanner && typeof this.flightPlanner.hasActiveFlightPlan === 'function' && this.flightPlanner.hasActiveFlightPlan())
                        ? this.flightPlanner.getActiveFlightPlan()
                        : null;
                    const oldLeg = this.currentLeg;
                    const newLeg = fp ? fp.tryGetLeg(fp.activeLateralLeg) : null;

                    if (fp && oldLeg && newLeg && this.currentState) {
                        const explicitTs = (newLeg.userData && newLeg.userData['wt_explicit_activate_ts']) || 0;
                        let isExplicitActivation = (Date.now() - explicitTs) < 500;
                        if (!isExplicitActivation && lastExplicitActivateInfo && (Date.now() - lastExplicitActivateInfo.localTs) < 500) {
                            const planIdx = (typeof fp.planIndex === 'number') ? fp.planIndex : 0;
                            if (lastExplicitActivateInfo.planIndex === planIdx) {
                                if (lastExplicitActivateInfo.globalIndex === fp.activeLateralLeg) {
                                    isExplicitActivation = true;
                                } else if (typeof fp.getSegmentIndex === 'function') {
                                    const curSegIdx = fp.getSegmentIndex(fp.activeLateralLeg);
                                    const curSeg = typeof fp.tryGetSegment === 'function' ? fp.tryGetSegment(curSegIdx) : null;
                                    const curSegLegIdx = curSeg ? (fp.activeLateralLeg - curSeg.offset) : -1;
                                    if (curSegIdx === lastExplicitActivateInfo.segmentIndex && curSegLegIdx === lastExplicitActivateInfo.segmentLegIndex) {
                                        isExplicitActivation = true;
                                    }
                                }
                            }
                        }

                        if (!isExplicitActivation) {
                            const isSameLegObj = (oldLeg === newLeg);
                            const missedFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.MissedApproach) ? sdk.LegDefinitionFlags.MissedApproach : 2;
                            const hasRelocatedHold = hasRelocatedMaprFlag(fp, newLeg, 'wt_relocated_mapr_hold');
                            const hasRelocatedSuspendEnd = hasRelocatedMaprFlag(fp, newLeg, 'wt_relocated_mapr_suspend_end');
                            const isRelocatedFromMissed = (oldLeg !== newLeg)
                                && hasRelocatedHold
                                && ((oldLeg.flags & missedFlag) === missedFlag);

                            const legType = newLeg.leg && newLeg.leg.type;
                            const Lt = sdk.LegType || {};
                            const isHoldOrManual = isHoldLegType(legType)
                                || legType === Lt.VM
                                || legType === Lt.FM
                                || hasRelocatedHold;

                            if (isHoldOrManual && (isSameLegObj || isRelocatedFromMissed)) {
                                let savedVecIdx = this.currentState.vectorIndex;
                                const savedTransMode = this.currentState.transitionMode;
                                const savedSuspended = this.currentState.isSuspended;
                                const oldGlobalLegIndex = this.currentState.globalLegIndex;
                                const savedStateInhibited = this.currentState.inhibitedSuspendLegIndex;
                                const savedSelfInhibited = (typeof this.inhibitedSuspendLegIndex === 'number')
                                    ? this.inhibitedSuspendLegIndex
                                    : -1;
                                const wasSuspendInhibited = (oldGlobalLegIndex >= 0 && savedStateInhibited === oldGlobalLegIndex)
                                    || (oldGlobalLegIndex >= 0 && savedSelfInhibited === oldGlobalLegIndex);

                                origResetVectors.apply(this, arguments);

                                if (newLeg.calculated && sdk.LNavUtils && typeof sdk.LNavUtils.getVectorsForTransitionMode === 'function') {
                                    const vecs = sdk.LNavUtils.getVectorsForTransitionMode(newLeg.calculated, savedTransMode, savedSuspended);
                                    if (vecs && vecs.length > 0 && savedVecIdx >= vecs.length) {
                                        savedVecIdx = vecs.length - 1;
                                    }
                                }
                                this.currentState.vectorIndex = savedVecIdx;
                                this.currentState.transitionMode = savedTransMode;
                                this.currentState.isSuspended = savedSuspended;
                                if (wasSuspendInhibited || (savedSuspended && (legType === Lt.VM || legType === Lt.FM || hasRelocatedSuspendEnd))) {
                                    this.currentState.inhibitedSuspendLegIndex = fp.activeLateralLeg;
                                    if (typeof this.inhibitedSuspendLegIndex === 'number') {
                                        this.inhibitedSuspendLegIndex = fp.activeLateralLeg;
                                    }
                                }
                                return;
                            }
                        }
                    }
                } catch (e) {}
                return origResetVectors.apply(this, arguments);
            };

            if (typeof LNavComp.prototype.applyEndOfLegSuspends === 'function') {
                const origApplyEndSusp = LNavComp.prototype.applyEndOfLegSuspends;
                LNavComp.prototype.applyEndOfLegSuspends = function (plan, state, out) {
                    const res = origApplyEndSusp.call(this, plan, state, out);
                    try {
                        if (res && !res.isSuspended
                            && res.inhibitedSuspendLegIndex !== res.globalLegIndex
                            && (!state || state.inhibitedSuspendLegIndex !== res.globalLegIndex)
                            && this.inhibitedSuspendLegIndex !== res.globalLegIndex
                            && plan && typeof plan.tryGetLeg === 'function') {
                            const leg = plan.tryGetLeg(res.globalLegIndex);
                            if (leg && hasRelocatedMaprFlag(plan, leg, 'wt_relocated_mapr_suspend_end')) {
                                const suspendedRes = this.trySetSuspended(plan, res, true, res, true, false);
                                if (suspendedRes && suspendedRes.isSuspended) {
                                    suspendedRes.inhibitedSuspendLegIndex = suspendedRes.globalLegIndex;
                                }
                                return suspendedRes;
                            }
                        }
                    } catch (e) {}
                    return res;
                };
            }
        } catch (e) {}
    }

    function patchFmsUtilsArrowDisplay() {
        try {
            const garmin = window.garminsdk;
            const FmsUtils = garmin && garmin.FmsUtils;
            if (!FmsUtils || typeof FmsUtils.getFromLegForArrowDisplay !== 'function' || FmsUtils._wtArrowDisplayPatched) {
                return;
            }
            FmsUtils._wtArrowDisplayPatched = true;
            const origGetFromLeg = FmsUtils.getFromLegForArrowDisplay.bind(FmsUtils);
            FmsUtils.getFromLegForArrowDisplay = function (plan, arg2, arg3) {
                try {
                    if (plan && typeof plan.tryGetLeg === 'function') {
                        const toLeg = arg3 === undefined ? plan.tryGetLeg(arg2) : plan.tryGetLeg(arg2, arg3);
                        const segIdx = arg3 === undefined ? undefined : arg2;
                        const segLegIdx = arg3 === undefined ? undefined : arg3;
                        if (toLeg && hasRelocatedMaprFlag(plan, toLeg, 'wt_relocated_mapr_direct_arrow', segIdx, segLegIdx)) {
                            return undefined;
                        }
                    }
                } catch (e) {}
                return origGetFromLeg(plan, arg2, arg3);
            };
        } catch (e) {}
    }

    function patchSelectApproachUi() {
        try {
            const mods = [window.g1000nxipfd, window.g1000nximfd];
            for (let i = 0; i < mods.length; i++) {
                const mod = mods[i];
                if (!mod) {
                    continue;
                }

                const Ctrl = mod.SelectApproachController;
                if (Ctrl && Ctrl.prototype && !Ctrl.prototype._wtMissedApprUiPatched) {
                    Ctrl.prototype._wtMissedApprUiPatched = true;

                    const ensureLiveCanLoadSub = function (ctrl) {
                        if (ctrl._wtLiveCanLoadWired || !ctrl.fms || !ctrl.canLoad || !ctrl.store) {
                            return;
                        }
                        ctrl._wtLiveCanLoadWired = true;
                        const refreshCanLoad = function () {
                            try {
                                const valid = !!ctrl.store.selectedProcedure.get();
                                ctrl.canLoad.set(valid && ctrl.fms.canApproachLoad());
                            } catch (e) {}
                        };
                        ctrl._wtRefreshCanLoad = refreshCanLoad;
                        try {
                            if (ctrl.fms.flightPlanner && typeof ctrl.fms.flightPlanner.onEvent === 'function') {
                                ctrl.fms.flightPlanner.onEvent('fplActiveLegChange').handle(refreshCanLoad);
                                ctrl.fms.flightPlanner.onEvent('fplSegmentChange').handle(refreshCanLoad);
                                ctrl.fms.flightPlanner.onEvent('fplIndexChanged').handle(refreshCanLoad);
                            }
                            if (ctrl.bus && typeof ctrl.bus.getSubscriber === 'function') {
                                const sub = ctrl.bus.getSubscriber();
                                sub.on('lnav_tracking_state').handle(refreshCanLoad);
                            }
                        } catch (e) {}
                    };

                    if (typeof Ctrl.prototype.initialize === 'function') {
                        const origInit = Ctrl.prototype.initialize;
                        Ctrl.prototype.initialize = function () {
                            ensureLiveCanLoadSub(this);
                            const res = origInit.apply(this, arguments);
                            if (typeof this._wtRefreshCanLoad === 'function') {
                                this._wtRefreshCanLoad();
                            }
                            return res;
                        };
                    }

                    if (typeof Ctrl.prototype.onApproachSelected === 'function') {
                        const origOnApprSel = Ctrl.prototype.onApproachSelected;
                        Ctrl.prototype.onApproachSelected = function () {
                            ensureLiveCanLoadSub(this);
                            return origOnApprSel.apply(this, arguments);
                        };
                    }
                }

                const refreshViewCanLoad = function (view) {
                    try {
                        if (!view) {
                            return;
                        }
                        const ctrl = view.controller
                            || view.selectApproachController
                            || (view.selectApproachRef && view.selectApproachRef.instance && view.selectApproachRef.instance.controller)
                            || null;
                        if (ctrl && typeof ctrl._wtRefreshCanLoad === 'function') {
                            ctrl._wtRefreshCanLoad();
                        } else if (ctrl && ctrl.canLoad && ctrl.store && ctrl.fms) {
                            const valid = !!(ctrl.store.selectedProcedure && ctrl.store.selectedProcedure.get());
                            ctrl.canLoad.set(valid && ctrl.fms.canApproachLoad());
                        }
                    } catch (e) {}
                };

                const MfdView = mod.MFDSelectApproach;
                if (MfdView && MfdView.prototype && !MfdView.prototype._wtMissedApprViewPatched) {
                    MfdView.prototype._wtMissedApprViewPatched = true;
                    if (typeof MfdView.prototype.activate === 'function') {
                        const origActivate = MfdView.prototype.activate;
                        MfdView.prototype.activate = function () {
                            const res = origActivate.apply(this, arguments);
                            refreshViewCanLoad(this);
                            return res;
                        };
                    }
                }

                const PfdView = mod.PFDSelectApproachView;
                if (PfdView && PfdView.prototype && !PfdView.prototype._wtMissedApprViewPatched) {
                    PfdView.prototype._wtMissedApprViewPatched = true;
                    if (typeof PfdView.prototype.onViewOpened === 'function') {
                        const origOnViewOpened = PfdView.prototype.onViewOpened;
                        PfdView.prototype.onViewOpened = function () {
                            const res = origOnViewOpened.apply(this, arguments);
                            refreshViewCanLoad(this);
                            return res;
                        };
                    }
                }
            }
        } catch (e) {}
    }

    function prepareDormantPrimaryForRandomDirectLoad(fms) {
        try {
            const plan = fms.getPrimaryFlightPlan();
            const activeIdx = plan.activeLateralLeg;
            if (activeIdx >= 0 && activeIdx < plan.length) {
                const seg = plan.getSegment(plan.getSegmentIndex(activeIdx));
                if (seg && seg.segmentType === sdk.FlightPlanSegmentType.Approach && seg.offset > 0) {
                    plan.setCalculatingLeg(seg.offset - 1);
                    plan.setLateralLeg(seg.offset - 1);
                }
            }
        } catch (e) {}
    }

    function installFmsMissedApproachFix(fms) {
        if (!fms || fms._wtMissedApprLoadPatched) {
            return;
        }
        fms._wtMissedApprLoadPatched = true;
        if (fms.bus) {
            subscribeMissedApproachSyncBus(fms.bus, fms);
        }

        const origCanApproachLoad = fms.canApproachLoad.bind(fms);
        fms.canApproachLoad = function () {
            if (origCanApproachLoad()) {
                return true;
            }
            if (isPastLastFixInMissedApproach(fms)) {
                return true;
            }
            return isDirectToRandomWithLoadablePrimary(fms);
        };

        if (typeof fms.activateVtf === 'function') {
            const origActivateVtf = fms.activateVtf.bind(fms);
            fms.activateVtf = async function () {
                fms._inActivateVtf = true;
                try {
                    return await origActivateVtf.apply(this, arguments);
                } finally {
                    fms._inActivateVtf = false;
                }
            };
        }

        if (typeof fms._activateLeg === 'function') {
            const origActivateLeg = fms._activateLeg.bind(fms);
            fms._activateLeg = function (planIndex, segmentIndex, segmentLegIndex, inhibitImmediateSequence) {
                try {
                    const now = Date.now();
                    const plan = fms.hasFlightPlan(planIndex) ? fms.getFlightPlan(planIndex) : null;
                    const leg = plan ? plan.tryGetLeg(segmentIndex, segmentLegIndex) : null;
                    if (leg && leg.userData) {
                        leg.userData['wt_explicit_activate_ts'] = now;
                    }
                    const globalIdx = (plan && leg && typeof plan.getLegIndexFromLeg === 'function')
                        ? plan.getLegIndexFromLeg(leg)
                        : -1;
                    lastExplicitActivateInfo = {
                        planIndex: planIndex,
                        segmentIndex: segmentIndex,
                        segmentLegIndex: segmentLegIndex,
                        globalIndex: globalIdx,
                        localTs: now
                    };
                    if (fms.bus && typeof fms.bus.getPublisher === 'function') {
                        fms.bus.getPublisher().pub(EXPLICIT_ACTIVATE_TOPIC, {
                            planIndex: planIndex,
                            segmentIndex: segmentIndex,
                            segmentLegIndex: segmentLegIndex,
                            globalIndex: globalIdx,
                            ts: now
                        }, true, false);
                    }
                } catch (e) {}
                return origActivateLeg(planIndex, segmentIndex, segmentLegIndex, inhibitImmediateSequence);
            };
        }

        if (typeof fms.manageAirportLeg === 'function') {
            const origManageAirportLeg = fms.manageAirportLeg.bind(fms);
            fms.manageAirportLeg = function (plan, currentDestination) {
                if (fms._suppressManageAirportLeg) {
                    return;
                }
                try {
                    const lastEnrIdx = fms.findLastEnrouteSegmentIndex(plan);
                    const seg = plan.tryGetSegment(lastEnrIdx);
                    if (seg && seg.legs.length > 0) {
                        const lastLegIdx = seg.legs.length - 1;
                        const lastLeg = seg.legs[lastLegIdx];
                        if (lastLeg && hasRelocatedMaprFlag(plan, lastLeg, 'wt_relocated_mapr_hold', lastEnrIdx, lastLegIdx)) {
                            return;
                        }
                    }
                } catch (e) {}
                return origManageAirportLeg(plan, currentDestination);
            };
        }

        if (typeof fms.planRemoveDuplicateLeg === 'function') {
            const origRemoveDup = fms.planRemoveDuplicateLeg.bind(fms);
            fms.planRemoveDuplicateLeg = function (leg1, leg2) {
                const primaryPlan = (typeof fms.hasPrimaryFlightPlan === 'function' && fms.hasPrimaryFlightPlan())
                    ? fms.getPrimaryFlightPlan()
                    : null;
                if (leg1 && hasRelocatedMaprFlag(primaryPlan, leg1, 'wt_relocated_mapr_hold')) {
                    return null;
                }
                return origRemoveDup(leg1, leg2);
            };
        }

        if (typeof fms.insertApproach === 'function') {
            const origInsertApproach = fms.insertApproach.bind(fms);
            fms.insertApproach = async function (facility, approachIndex, approachTransitionIndex, visualRunwayNumber, visualRunwayDesignator, skipCourseReversal = false, activate = false) {
                const opId = (fms._wtMissedApprOpId || 0) + 1;
                fms._wtMissedApprOpId = opId;
                if (!activate && !fms._inActivateVtf) {
                    // Upstream-yielding guard: if Working Title natively supports missed-approach Load?
                    // (origCanApproachLoad() already returns true), defer to native insertApproach.
                    if (!origCanApproachLoad() && isPastLastFixInMissedApproach(fms)) {
                        if (!isValidApproachTarget(facility, approachIndex, visualRunwayNumber, visualRunwayDesignator)) {
                            return origInsertApproach(facility, approachIndex, approachTransitionIndex, visualRunwayNumber, visualRunwayDesignator, skipCourseReversal, false);
                        }
                        const reloc = relocateActiveMissedLegToEnroute(fms, false);
                        fms._wtPendingReloc = reloc;
                        fms._suppressManageAirportLeg = (fms._suppressManageAirportLeg || 0) + 1;
                        let result = false;
                        try {
                            result = await origInsertApproach(facility, approachIndex, approachTransitionIndex, visualRunwayNumber, visualRunwayDesignator, skipCourseReversal, false);
                        } catch (err) {
                            if (fms._wtMissedApprOpId === opId && fms._wtPendingReloc === reloc) {
                                fms._wtPendingReloc = null;
                                rollbackRelocatedMissedLeg(fms, reloc);
                            }
                            throw err;
                        } finally {
                            fms._suppressManageAirportLeg = Math.max(0, (fms._suppressManageAirportLeg || 1) - 1);
                        }
                        if (result === false) {
                            if (fms._wtMissedApprOpId === opId && fms._wtPendingReloc === reloc) {
                                fms._wtPendingReloc = null;
                                rollbackRelocatedMissedLeg(fms, reloc);
                            }
                        } else {
                            if (fms._wtPendingReloc === reloc) {
                                fms._wtPendingReloc = null;
                            }
                            clearStaleArrivalSegments(fms.getPrimaryFlightPlan(), reloc ? reloc.newActiveDef : null);
                        }
                        return result;
                    }
                    if (!origCanApproachLoad() && isDirectToRandomWithLoadablePrimary(fms)) {
                        prepareDormantPrimaryForRandomDirectLoad(fms);
                    }
                }
                const adoptedReloc = fms._wtPendingReloc || null;
                if (adoptedReloc && !activate) {
                    fms._suppressManageAirportLeg = (fms._suppressManageAirportLeg || 0) + 1;
                }
                let res;
                try {
                    res = await origInsertApproach(facility, approachIndex, approachTransitionIndex, visualRunwayNumber, visualRunwayDesignator, skipCourseReversal, activate);
                } catch (err) {
                    if (adoptedReloc && fms._wtMissedApprOpId === opId && fms._wtPendingReloc === adoptedReloc) {
                        fms._wtPendingReloc = null;
                        rollbackRelocatedMissedLeg(fms, adoptedReloc);
                    }
                    throw err;
                } finally {
                    if (adoptedReloc && !activate) {
                        fms._suppressManageAirportLeg = Math.max(0, (fms._suppressManageAirportLeg || 1) - 1);
                    }
                }
                if (adoptedReloc && fms._wtPendingReloc === adoptedReloc) {
                    if (res === false && fms._wtMissedApprOpId === opId) {
                        fms._wtPendingReloc = null;
                        rollbackRelocatedMissedLeg(fms, adoptedReloc);
                    } else if (res !== false) {
                        fms._wtPendingReloc = null;
                        if (!activate) {
                            clearStaleArrivalSegments(fms.getPrimaryFlightPlan(), adoptedReloc.newActiveDef);
                        }
                    }
                }
                return res;
            };
        }

        if (typeof fms.insertVfrApproach === 'function') {
            const origInsertVfrApproach = fms.insertVfrApproach.bind(fms);
            fms.insertVfrApproach = async function (facility, approachIndex, isVtf, activate = false) {
                const opId = (fms._wtMissedApprOpId || 0) + 1;
                fms._wtMissedApprOpId = opId;
                if (!activate && !fms._inActivateVtf) {
                    if (!origCanApproachLoad() && isPastLastFixInMissedApproach(fms)) {
                        if (!isValidVfrApproachTarget(facility, approachIndex)) {
                            return origInsertVfrApproach(facility, approachIndex, isVtf, false);
                        }
                        const reloc = relocateActiveMissedLegToEnroute(fms, false);
                        fms._wtPendingReloc = reloc;
                        fms._suppressManageAirportLeg = (fms._suppressManageAirportLeg || 0) + 1;
                        let result = false;
                        try {
                            result = await origInsertVfrApproach(facility, approachIndex, isVtf, false);
                        } catch (err) {
                            if (fms._wtMissedApprOpId === opId && fms._wtPendingReloc === reloc) {
                                fms._wtPendingReloc = null;
                                rollbackRelocatedMissedLeg(fms, reloc);
                            }
                            throw err;
                        } finally {
                            fms._suppressManageAirportLeg = Math.max(0, (fms._suppressManageAirportLeg || 1) - 1);
                        }
                        if (result === false) {
                            if (fms._wtMissedApprOpId === opId && fms._wtPendingReloc === reloc) {
                                fms._wtPendingReloc = null;
                                rollbackRelocatedMissedLeg(fms, reloc);
                            }
                        } else {
                            if (fms._wtPendingReloc === reloc) {
                                fms._wtPendingReloc = null;
                            }
                            clearStaleArrivalSegments(fms.getPrimaryFlightPlan(), reloc ? reloc.newActiveDef : null);
                        }
                        return result;
                    }
                    if (!origCanApproachLoad() && isDirectToRandomWithLoadablePrimary(fms)) {
                        prepareDormantPrimaryForRandomDirectLoad(fms);
                    }
                }
                const adoptedReloc = fms._wtPendingReloc || null;
                if (adoptedReloc && !activate) {
                    fms._suppressManageAirportLeg = (fms._suppressManageAirportLeg || 0) + 1;
                }
                let res;
                try {
                    res = await origInsertVfrApproach(facility, approachIndex, isVtf, activate);
                } catch (err) {
                    if (adoptedReloc && fms._wtMissedApprOpId === opId && fms._wtPendingReloc === adoptedReloc) {
                        fms._wtPendingReloc = null;
                        rollbackRelocatedMissedLeg(fms, adoptedReloc);
                    }
                    throw err;
                } finally {
                    if (adoptedReloc && !activate) {
                        fms._suppressManageAirportLeg = Math.max(0, (fms._suppressManageAirportLeg || 1) - 1);
                    }
                }
                if (adoptedReloc && fms._wtPendingReloc === adoptedReloc) {
                    if (res === false && fms._wtMissedApprOpId === opId) {
                        fms._wtPendingReloc = null;
                        rollbackRelocatedMissedLeg(fms, adoptedReloc);
                    } else if (res !== false) {
                        fms._wtPendingReloc = null;
                        if (!activate) {
                            clearStaleArrivalSegments(fms.getPrimaryFlightPlan(), adoptedReloc.newActiveDef);
                        }
                    }
                }
                return res;
            };
        }

        if (typeof fms.insertArrival === 'function') {
            const origInsertArrival = fms.insertArrival.bind(fms);
            fms.insertArrival = function (facility, arrivalIndex, arrivalRunwayTransitionIndex, enrouteTransitionIndex, arrivalRunway) {
                if (!origCanApproachLoad() && isPastLastFixInMissedApproach(fms)) {
                    relocateActiveMissedLegToEnroute(fms, true);
                    clearSpentApproachAfterRelocation(fms);
                }
                return origInsertArrival(facility, arrivalIndex, arrivalRunwayTransitionIndex, enrouteTransitionIndex, arrivalRunway);
            };
        }
    }

    if (shouldInstallG1000Enhancements) {
        patchLNavComputerPrototype();
        patchFmsUtilsArrowDisplay();
        patchSelectApproachUi();
    }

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

    // =========================================================================
    // 1C. WTG1000 NXi Usability Fixes — Batch 1 (Easy & Easy-Medium Items):
    //     - Item #1: Enable 'ACT Leg' softkey on MFD FPL page
    //     - Item #2: FPL Section Headers (Origin, Enroute, Destination,
    //                Departure, Arrival, Approach) FMS knob, ENT & CLR actions
    //     - Item #3: WPT Information pages Direct-To pre-fill, MENU, and
    //                APT / RNWY / FREQ / APR / DP / STAR softkeys
    //     - Item #7: Hold At Present Position (PPOS) & 1st-leg Hold At Waypoint
    //     - Item #18: 121.50 MHz Emergency COM Hold & BARO/Arrival Advisories
    // =========================================================================

    let pluginMenuSystem = null;
    let mfdFplSelectedElement = null;
    let lastMfdFplSelectedLeg = null;
    let focusedFplFixCtrl = null;
    let lastFocusedFplFixCtrl = null;
    let currentAirportInfoPage = null;
    let lastComLongSwapMs = 0;

    let baroAlertEnabled = true;
    let arrivalAlertEnabled = true;
    let baroClimbAlertActive = false;
    let baroDescAlertActive = false;
    let wasAboveTransAlt = false;
    let arrivalAlertActiveForDest = '';
    let arrivalArmedForDest = '';
    let arrivalArmedDestIcao = '';
    let arrivalAirborneTicks = 0;

    function resolveLegIndexesInPrimaryPlan(legDef) {
        if (!legDef || !submenuFms || typeof submenuFms.hasPrimaryFlightPlan !== 'function' || !submenuFms.hasPrimaryFlightPlan()) {
            return null;
        }
        try {
            const plan = submenuFms.getPrimaryFlightPlan();
            const globalIdx = plan.getLegIndexFromLeg(legDef);
            if (globalIdx < 0) {
                return null;
            }
            const segIdx = plan.getSegmentIndex(globalIdx);
            const seg = plan.tryGetSegment(segIdx);
            if (!seg) {
                return null;
            }
            const segLegIdx = seg.legs.indexOf(legDef);
            if (segLegIdx < 0) {
                return null;
            }
            return { plan: plan, globalIndex: globalIdx, segmentIndex: segIdx, segmentLegIndex: segLegIdx };
        } catch (e) {
            return null;
        }
    }

    function updateMfdFplSoftkeys() {
        if (!isMfdContext || !pluginMenuSystem) {
            return;
        }
        try {
            const fplnMenu = typeof pluginMenuSystem.getMenu === 'function'
                ? pluginMenuSystem.getMenu('fpln-menu')
                : (pluginMenuSystem.registeredMenus && pluginMenuSystem.registeredMenus['fpln-menu']);
            if (!fplnMenu || typeof fplnMenu.getItem !== 'function') {
                return;
            }
            const actLegItem = fplnMenu.getItem(9);
            if (actLegItem && actLegItem.disabled) {
                let canAct = false;
                if (mfdFplSelectedElement && typeof mfdFplSelectedElement === 'object' && ('leg' in mfdFplSelectedElement)) {
                    const loc = resolveLegIndexesInPrimaryPlan(mfdFplSelectedElement);
                    if (loc && submenuFms && typeof submenuFms.canActivateLeg === 'function') {
                        canAct = !!submenuFms.canActivateLeg(loc.segmentIndex, loc.segmentLegIndex);
                    }
                }
                actLegItem.disabled.set(!canAct);
                safeSetSimVar('L:CT182T_DBG_ACT_LEG_EN', 'Number', canAct ? 1 : 0);
            }
            if (typeof updateAtkOffsetSoftkeyState === 'function') {
                updateAtkOffsetSoftkeyState(fplnMenu);
            }
        } catch (e) {}
    }

    function openProcedureViewForType(procTypeKey, airportFacility) {
        if (!submenuViewService) {
            return false;
        }
        const garmin = window.garminsdk;
        const PT = (garmin && garmin.ProcedureType) ? garmin.ProcedureType : { DEPARTURE: 0, ARRIVAL: 1, APPROACH: 2 };
        try {
            if (isMfdContext) {
                const page = submenuViewService.open('SelectProcedurePage', true);
                if (!page || typeof page.setActiveProcedureType !== 'function') {
                    return false;
                }
                let pt = PT.APPROACH;
                if (procTypeKey === 'DEPARTURE') pt = PT.DEPARTURE;
                else if (procTypeKey === 'ARRIVAL') pt = PT.ARRIVAL;
                const procComp = page.setActiveProcedureType(pt);
                if (airportFacility && airportFacility.icao && procComp && procComp.controller && procComp.controller.inputIcao) {
                    procComp.controller.inputIcao.set(airportFacility.icao);
                    if (typeof setTimeout === 'function') {
                        setTimeout(function () {
                            try {
                                if (procComp.controller && typeof procComp.controller.gotoNextSelect === 'function') {
                                    procComp.controller.gotoNextSelect(false);
                                }
                            } catch (e) {}
                        }, 120);
                    }
                } else if (pt === PT.APPROACH && procComp && typeof procComp.initDefaults === 'function') {
                    procComp.initDefaults();
                }
                return true;
            } else {
                const pfdViewName = procTypeKey === 'DEPARTURE'
                    ? 'SelectDeparture'
                    : (procTypeKey === 'ARRIVAL' ? 'SelectArrival' : 'SelectApproach');
                const view = submenuViewService.open(pfdViewName, true);
                if (airportFacility && airportFacility.icao && view && view.controller && view.controller.inputIcao) {
                    view.controller.inputIcao.set(airportFacility.icao);
                }
                return true;
            }
        } catch (e) {
            return false;
        }
    }

    function executeHoldAtPresentPosition() {
        if (!submenuFms || !submenuBus || !submenuViewService) {
            return false;
        }
        try {
            const pos = getPlaneCoordinates();
            if (!pos) {
                return false;
            }
            let magCourse = 360;
            try {
                if (typeof SimVar !== 'undefined') {
                    const trk = Number(SimVar.GetSimVarValue('GPS GROUND MAGNETIC TRACK', 'degrees'));
                    const hdg = Number(SimVar.GetSimVarValue('PLANE HEADING DEGREES MAGNETIC', 'degrees'));
                    const gs = Number(SimVar.GetSimVarValue('GPS GROUND SPEED', 'knots'));
                    const raw = (gs > 3 && !isNaN(trk) && trk > 0) ? trk : hdg;
                    if (!isNaN(raw)) {
                        const norm = Math.round(((raw % 360) + 360) % 360);
                        magCourse = norm === 0 ? 360 : norm;
                    }
                }
            } catch (e) {}

            const garmin = window.garminsdk;
            const dtoPlanIdx = (garmin && garmin.Fms && garmin.Fms.DTO_RANDOM_PLAN_INDEX !== undefined)
                ? garmin.Fms.DTO_RANDOM_PLAN_INDEX
                : 1;

            // Snapshot previous FMS plan / active leg so cancelling HoldAt with CLR restores navigation cleanly
            const prevActivePlanIndex = (submenuFms.flightPlanner && typeof submenuFms.flightPlanner.activePlanIndex === 'number')
                ? submenuFms.flightPlanner.activePlanIndex
                : 0;
            let prevPrimaryActiveLeg = -1;
            let prevDtoTargetFac = null;
            let prevDtoCourse = undefined;
            try {
                if (typeof submenuFms.hasPrimaryFlightPlan === 'function' && submenuFms.hasPrimaryFlightPlan()) {
                    const pPlan = submenuFms.getPrimaryFlightPlan();
                    if (pPlan && typeof pPlan.activeLateralLeg === 'number') {
                        prevPrimaryActiveLeg = pPlan.activeLateralLeg;
                    }
                }
                if (prevActivePlanIndex === dtoPlanIdx && typeof submenuFms.getFlightPlan === 'function') {
                    const existingDtoPlan = submenuFms.getFlightPlan(dtoPlanIdx);
                    const dtoLeg = existingDtoPlan && existingDtoPlan.tryGetLeg ? existingDtoPlan.tryGetLeg(2) : null;
                    if (dtoLeg && dtoLeg.leg && dtoLeg.leg.fixIcao) {
                        if (typeof facilityDirectory !== 'undefined' && facilityDirectory.has(dtoLeg.leg.fixIcao)) {
                            prevDtoTargetFac = facilityDirectory.get(dtoLeg.leg.fixIcao).rawFacility || null;
                        }
                        if (dtoLeg.leg.course > 0) {
                            prevDtoCourse = dtoLeg.leg.course;
                        }
                    }
                }
            } catch (e) {}

            const restorePreviousNav = function () {
                try {
                    if (prevActivePlanIndex === dtoPlanIdx && prevDtoTargetFac) {
                        submenuFms.createDirectToRandom(prevDtoTargetFac, prevDtoCourse);
                        return;
                    }
                    if (typeof submenuFms.cancelDirectTo === 'function') {
                        submenuFms.cancelDirectTo();
                    } else if (submenuFms.flightPlanner && typeof submenuFms.flightPlanner.setActivePlanIndex === 'function') {
                        submenuFms.flightPlanner.setActivePlanIndex(prevActivePlanIndex);
                    }
                    if (prevActivePlanIndex === 0 && prevPrimaryActiveLeg >= 0 && typeof submenuFms.hasPrimaryFlightPlan === 'function' && submenuFms.hasPrimaryFlightPlan()) {
                        const pPlan = submenuFms.getPrimaryFlightPlan();
                        if (pPlan && prevPrimaryActiveLeg < pPlan.length && pPlan.activeLateralLeg !== prevPrimaryActiveLeg) {
                            if (typeof pPlan.setLateralLeg === 'function') {
                                pPlan.setLateralLeg(prevPrimaryActiveLeg);
                            }
                            if (typeof pPlan.calculate === 'function') {
                                pPlan.calculate(0);
                            }
                        }
                    }
                } catch (e) {}
            };

            const pposFac = registerUserFacilityInRepo('PPOS', pos.lat, pos.lon, true, 'PRESENT POS');
            submenuFms.createDirectToRandom(pposFac, magCourse);
            const holdView = submenuViewService.open('HoldAt', false);
            if (!holdView || typeof holdView.setInput !== 'function') {
                restorePreviousNav();
                return false;
            }
            holdView.setInput({ segmentIndex: 0, legIndex: 2, planIndex: dtoPlanIdx });
            if (holdView.store && holdView.store.course) {
                holdView.store.course.set(magCourse);
            }
            if (holdView.onClose && typeof holdView.onClose.on === 'function') {
                const onHoldClose = function () {
                    try {
                        if (typeof holdView.onClose.off === 'function') {
                            holdView.onClose.off(onHoldClose);
                        }
                        let holdLoaded = false;
                        try {
                            const dtoPlan = typeof submenuFms.getFlightPlan === 'function' ? submenuFms.getFlightPlan(dtoPlanIdx) : null;
                            if (dtoPlan && typeof dtoPlan.legs === 'function') {
                                for (const ld of dtoPlan.legs()) {
                                    if (ld && ld.leg && isHoldLegType(ld.leg.type)) {
                                        holdLoaded = true;
                                        break;
                                    }
                                }
                            }
                        } catch (e) {}
                        if (!holdLoaded) {
                            restorePreviousNav();
                        }
                    } catch (e) {}
                };
                holdView.onClose.on(onHoldClose);
            }
            return true;
        } catch (e) {
            console.error('CT182TGfc700Plugin: executeHoldAtPresentPosition error', e);
            return false;
        }
    }

    function updateAirportInfoSoftkeys() {
        if (!isMfdContext || !pluginMenuSystem) {
            return;
        }
        try {
            const menu = typeof pluginMenuSystem.getMenu === 'function'
                ? pluginMenuSystem.getMenu('wpt-airport-info-menu')
                : (pluginMenuSystem.registeredMenus && pluginMenuSystem.registeredMenus['wpt-airport-info-menu']);
            if (!menu || typeof menu.getItem !== 'function') {
                return;
            }
            const wpt = currentAirportInfoPage && currentAirportInfoPage.waypoint && currentAirportInfoPage.waypoint.get();
            const airport = wpt && wpt.facility && wpt.facility.get();
            const hasAirport = !!(airport && airport.icao);
            const hasRwy = !!(hasAirport && Array.isArray(airport.runways) && airport.runways.length > 0);
            const hasFreq = !!(hasAirport && Array.isArray(airport.frequencies) && airport.frequencies.length > 0);
            const hasApr = !!(hasAirport && ((Array.isArray(airport.approaches) && airport.approaches.length > 0) || hasRwy));
            const hasDp = !!(hasAirport && Array.isArray(airport.departures) && airport.departures.length > 0);
            const hasStar = !!(hasAirport && Array.isArray(airport.arrivals) && airport.arrivals.length > 0);

            if (menu.getItem(5) && menu.getItem(5).disabled) menu.getItem(5).disabled.set(!hasRwy);
            if (menu.getItem(6) && menu.getItem(6).disabled) menu.getItem(6).disabled.set(!hasFreq);
            if (menu.getItem(7) && menu.getItem(7).disabled) menu.getItem(7).disabled.set(!hasApr);
            if (menu.getItem(8) && menu.getItem(8).disabled) menu.getItem(8).disabled.set(!hasDp);
            if (menu.getItem(9) && menu.getItem(9).disabled) menu.getItem(9).disabled.set(!hasStar);
        } catch (e) {}
    }

    function patchEasyUsabilityUi() {
        try {
            const mods = [window.g1000nxipfd, window.g1000nximfd];
            for (let m = 0; m < mods.length; m++) {
                const mod = mods[m];
                if (!mod) {
                    continue;
                }

                // --- Item #1: Track MFD FPL selection for 'ACT Leg' softkey ---
                if (mod.MFDFPL && mod.MFDFPL.prototype && !mod.MFDFPL.prototype._wtActLegPatched) {
                    mod.MFDFPL.prototype._wtActLegPatched = true;
                    const origViewOpened = mod.MFDFPL.prototype.onViewOpened;
                    mod.MFDFPL.prototype.onViewOpened = function () {
                        const res = origViewOpened.apply(this, arguments);
                        try {
                            if (!this._wtSelSubscribed && this.selectionSub && typeof this.selectionSub.sub === 'function') {
                                this._wtSelSubscribed = true;
                                this.selectionSub.sub(function (sel) {
                                    mfdFplSelectedElement = sel;
                                    if (sel && typeof sel === 'object' && ('leg' in sel)) {
                                        lastMfdFplSelectedLeg = sel;
                                    }
                                    updateMfdFplSoftkeys();
                                }, true);
                            } else {
                                mfdFplSelectedElement = this.selectionSub ? this.selectionSub.get() : null;
                                if (mfdFplSelectedElement && typeof mfdFplSelectedElement === 'object' && ('leg' in mfdFplSelectedElement)) {
                                    lastMfdFplSelectedLeg = mfdFplSelectedElement;
                                }
                                updateMfdFplSoftkeys();
                            }
                        } catch (e) {}
                        return res;
                    };

                    const origBlurred = mod.MFDFPL.prototype.onBlurred;
                    mod.MFDFPL.prototype.onBlurred = function () {
                        const res = origBlurred.apply(this, arguments);
                        mfdFplSelectedElement = null;
                        updateMfdFplSoftkeys();
                        return res;
                    };

                    const origClosed = mod.MFDFPL.prototype.onViewClosed;
                    if (typeof origClosed === 'function') {
                        mod.MFDFPL.prototype.onViewClosed = function () {
                            lastMfdFplSelectedLeg = null;
                            focusedFplFixCtrl = null;
                            lastFocusedFplFixCtrl = null;
                            return origClosed.apply(this, arguments);
                        };
                    }
                }

                // Clear cached PFD FPL fix focus when PFD FPL view closes or cursor turns OFF
                if (mod.FPL && mod.FPL.prototype && !mod.FPL.prototype._wtPfdFplFocusCleanPatched) {
                    mod.FPL.prototype._wtPfdFplFocusCleanPatched = true;
                    const origPfdFplClosed = mod.FPL.prototype.onViewClosed;
                    mod.FPL.prototype.onViewClosed = function () {
                        focusedFplFixCtrl = null;
                        lastFocusedFplFixCtrl = null;
                        if (typeof origPfdFplClosed === 'function') {
                            return origPfdFplClosed.apply(this, arguments);
                        }
                    };
                    const origPfdFplSetScroll = mod.FPL.prototype.setScrollEnabled;
                    if (typeof origPfdFplSetScroll === 'function') {
                        mod.FPL.prototype.setScrollEnabled = function (enabled) {
                            if (!enabled) {
                                focusedFplFixCtrl = null;
                                lastFocusedFplFixCtrl = null;
                            }
                            return origPfdFplSetScroll.apply(this, arguments);
                        };
                    }
                }

                // Track focused FixInfo row on both PFD & MFD for 1st-leg Hold & ATK Offset
                if (mod.G1000UiControl && mod.G1000UiControl.prototype && !mod.G1000UiControl.prototype._wtFixFocusPatched) {
                    mod.G1000UiControl.prototype._wtFixFocusPatched = true;
                    const origOnFocused = mod.G1000UiControl.prototype.onFocused;
                    mod.G1000UiControl.prototype.onFocused = function (source) {
                        const fixCtrl = (this.fixEl && this.props && this.props.data)
                            ? this
                            : ((this.parent && this.parent.fixEl && this.parent.props && this.parent.props.data) ? this.parent : null);
                        if (fixCtrl) {
                            focusedFplFixCtrl = fixCtrl;
                            lastFocusedFplFixCtrl = fixCtrl;
                        }
                        return origOnFocused.apply(this, arguments);
                    };
                    const origOnBlurred = mod.G1000UiControl.prototype.onBlurred;
                    mod.G1000UiControl.prototype.onBlurred = function (source) {
                        if (focusedFplFixCtrl === this || (this.parent && focusedFplFixCtrl === this.parent)) {
                            focusedFplFixCtrl = null;
                        }
                        return origOnBlurred.apply(this, arguments);
                    };
                }

                // --- Item #2: FPL Section Headers (Origin, Enroute, Destination, Procedures) ---
                const HdrDep = mod.FPLHeaderDeparture;
                if (HdrDep && HdrDep.prototype && !HdrDep.prototype._wtHdrPatched) {
                    HdrDep.prototype._wtHdrPatched = true;
                    const handleDepHdrKnob = function (hdr, openSubmenu) {
                        const fms = hdr.props && hdr.props.fms;
                        const vs = submenuViewService;
                        if (!fms || !vs) return false;
                        registerSubmenuFms(fms);
                        const plan = fms.getFlightPlan();
                        const origin = plan.originAirport;
                        if (!origin) {
                            if (openSubmenu) autoOpenSubmenuUntil = Date.now() + 800;
                            vs.open('WptInfo', true).onAccept.on(function (sender, fac) {
                                if (!fac) return;
                                if ('bestApproach' in fac) {
                                    fms.setOrigin(fac);
                                    vs.open('SetRunway', true).setInput(fac).onAccept.on(function (s2, rwy) {
                                        fms.setOrigin((hdr.props.facilities && hdr.props.facilities.originFacility) || fac, rwy);
                                    });
                                } else {
                                    const firstEnr = plan.segmentsOfType(sdk.FlightPlanSegmentType.Enroute).next().value;
                                    if (firstEnr) fms.insertWaypoint(firstEnr.segmentIndex, fac, 0);
                                }
                            });
                            return true;
                        }
                        if (plan.procedureDetails.departureIndex < 0 && hdr.props.facilities && hdr.props.facilities.originFacility) {
                            vs.open('SetRunway', true).setInput(hdr.props.facilities.originFacility).onAccept.on(function (s2, rwy) {
                                fms.setOrigin(hdr.props.facilities.originFacility, rwy);
                            });
                            return true;
                        }
                        return false;
                    };
                    HdrDep.prototype.onUpperKnobInc = function () { return handleDepHdrKnob(this, false); };
                    HdrDep.prototype.onUpperKnobDec = function () { return handleDepHdrKnob(this, true); };
                    HdrDep.prototype.onEnter = function () {
                        const fms = this.props && this.props.fms;
                        if (fms) {
                            const plan = fms.getFlightPlan();
                            if (plan && plan.procedureDetails && plan.procedureDetails.departureIndex > -1) {
                                const origFac = this.props.facilities && this.props.facilities.originFacility;
                                return openProcedureViewForType('DEPARTURE', origFac);
                            }
                        }
                        return handleDepHdrKnob(this, false);
                    };
                }

                const HdrEnr = mod.FPLHeaderEnroute;
                if (HdrEnr && HdrEnr.prototype && !HdrEnr.prototype._wtHdrPatched) {
                    HdrEnr.prototype._wtHdrPatched = true;
                    const handleEnrHdrKnob = function (hdr, openSubmenu) {
                        const fms = hdr.props && hdr.props.fms;
                        const seg = hdr.props && hdr.props.segment;
                        const vs = submenuViewService;
                        if (!fms || !vs || !seg || seg.airway !== undefined) return false;
                        registerSubmenuFms(fms);
                        if (openSubmenu) autoOpenSubmenuUntil = Date.now() + 800;
                        vs.open('WptInfo', true).onAccept.on(function (sender, fac) {
                            if (fac) {
                                fms.insertWaypoint(seg.segmentIndex, fac, 0);
                            }
                        });
                        return true;
                    };
                    HdrEnr.prototype.onUpperKnobInc = function () { return handleEnrHdrKnob(this, false); };
                    HdrEnr.prototype.onUpperKnobDec = function () { return handleEnrHdrKnob(this, true); };
                }

                const HdrDest = mod.FPLHeaderDestination;
                if (HdrDest && HdrDest.prototype && !HdrDest.prototype._wtHdrPatched) {
                    HdrDest.prototype._wtHdrPatched = true;
                    const isDestApproachLoaded = function (p) {
                        const garmin = window.garminsdk;
                        if (garmin && garmin.FmsUtils && typeof garmin.FmsUtils.isApproachLoaded === 'function') {
                            return !!garmin.FmsUtils.isApproachLoaded(p);
                        }
                        return !!(p && p.procedureDetails && p.procedureDetails.approachIndex >= 0);
                    };
                    const handleDestHdrKnob = function (hdr, openSubmenu) {
                        const fms = hdr.props && hdr.props.fms;
                        const vs = submenuViewService;
                        if (!fms || !vs) return false;
                        registerSubmenuFms(fms);
                        const plan = fms.getFlightPlan();
                        const dest = plan.destinationAirport;
                        if (!dest) {
                            if (openSubmenu) autoOpenSubmenuUntil = Date.now() + 800;
                            vs.open('WptInfo', true).onAccept.on(function (sender, fac) {
                                if (!fac) return;
                                if ('bestApproach' in fac) {
                                    fms.setDestination(fac);
                                    vs.open('SetRunway', true).setInput(fac).onAccept.on(function (s2, rwy) {
                                        fms.setDestination((hdr.props.facilities && hdr.props.facilities.destinationFacility) || fac, rwy);
                                    });
                                } else {
                                    const enrIdx = fms.findLastEnrouteSegmentIndex(plan);
                                    const enrSeg = plan.tryGetSegment(enrIdx);
                                    if (enrSeg) fms.insertWaypoint(enrIdx, fac, enrSeg.legs.length);
                                }
                            });
                            return true;
                        }
                        if (plan.procedureDetails.arrivalIndex < 0 && !isDestApproachLoaded(plan) && hdr.props.facilities && hdr.props.facilities.destinationFacility) {
                            vs.open('SetRunway', true).setInput(hdr.props.facilities.destinationFacility).onAccept.on(function (s2, rwy) {
                                fms.setDestination(hdr.props.facilities.destinationFacility, rwy);
                            });
                            return true;
                        }
                        return false;
                    };
                    HdrDest.prototype.onUpperKnobInc = function () { return handleDestHdrKnob(this, false); };
                    HdrDest.prototype.onUpperKnobDec = function () { return handleDestHdrKnob(this, true); };
                    HdrDest.prototype.onEnter = function () { return handleDestHdrKnob(this, false); };
                    HdrDest.prototype.onClr = function () {
                        const fms = this.props && this.props.fms;
                        const vs = submenuViewService;
                        if (!fms || !vs) return false;
                        const plan = fms.getFlightPlan();
                        const dest = plan && plan.destinationAirport;
                        if (dest && plan.procedureDetails.arrivalIndex < 0 && !isDestApproachLoaded(plan)) {
                            vs.open('MessageDialog', true).setInput({
                                inputString: 'Remove ' + sdk.ICAO.getIdent(dest).trim() + '?',
                                hasRejectButton: true
                            }).onAccept.on(function (s, accept) {
                                if (accept) fms.setDestination(undefined);
                            });
                            return true;
                        }
                        return false;
                    };
                }

                const HdrArr = mod.FPLHeaderArrival;
                if (HdrArr && HdrArr.prototype && !HdrArr.prototype._wtHdrPatched) {
                    HdrArr.prototype._wtHdrPatched = true;
                    HdrArr.prototype.onEnter = function () {
                        const fms = this.props && this.props.fms;
                        if (fms) {
                            const plan = fms.getPrimaryFlightPlan();
                            if (plan && plan.procedureDetails && plan.procedureDetails.arrivalIndex > -1) {
                                const arrFac = this.props.facilities && this.props.facilities.arrivalFacility;
                                return openProcedureViewForType('ARRIVAL', arrFac);
                            }
                        }
                        return false;
                    };
                }

                const HdrAppr = mod.FPLHeaderApproach;
                if (HdrAppr && HdrAppr.prototype && !HdrAppr.prototype._wtHdrPatched) {
                    HdrAppr.prototype._wtHdrPatched = true;
                    HdrAppr.prototype.onEnter = function () {
                        const fms = this.props && this.props.fms;
                        const garmin = window.garminsdk;
                        if (fms && garmin && garmin.FmsUtils) {
                            const plan = fms.getPrimaryFlightPlan();
                            if (plan && garmin.FmsUtils.isApproachLoaded(plan)) {
                                const destFac = this.props.facilities && this.props.facilities.destinationFacility;
                                return openProcedureViewForType('APPROACH', destFac);
                            }
                        }
                        return false;
                    };
                }

                // --- Item #3: WPT Information Pages Direct-To pre-fill, MENU & Softkeys ---
                const BaseMfdPage = mod.MFDUiPage;
                if (BaseMfdPage && BaseMfdPage.prototype && !BaseMfdPage.prototype._wtNavigraphDtoPatched) {
                    BaseMfdPage.prototype._wtNavigraphDtoPatched = true;
                    const origMfdPageDto = BaseMfdPage.prototype.onDirectToPressed;
                    BaseMfdPage.prototype.onDirectToPressed = function () {
                        const ngApt = this.airport && typeof this.airport.get === 'function' ? this.airport.get() : null;
                        if (ngApt && ngApt.icao && this.props && this.props.viewService) {
                            const dlg = this.props.viewService.open('DirectTo');
                            if (dlg && typeof dlg.setInput === 'function') {
                                dlg.setInput({ icao: ngApt.icao });
                            }
                            return true;
                        }
                        return origMfdPageDto ? origMfdPageDto.apply(this, arguments) : false;
                    };
                }
                const InfoPage = mod.MFDInformationPage;
                if (InfoPage && InfoPage.prototype && !InfoPage.prototype._wtWptInfoPagePatched) {
                    InfoPage.prototype._wtWptInfoPagePatched = true;
                    InfoPage.prototype.onDirectToPressed = function () {
                        const wpt = this.waypoint && this.waypoint.get();
                        const fac = wpt && wpt.facility && wpt.facility.get();
                        const dlg = this.props.viewService.open('DirectTo');
                        if (fac && fac.icao && dlg && typeof dlg.setInput === 'function') {
                            dlg.setInput({ icao: fac.icao });
                        }
                        return true;
                    };
                }

                const AptInfoPage = mod.MFDAirportInformationPage;
                if (AptInfoPage && AptInfoPage.prototype && !AptInfoPage.prototype._wtAptInfoPatched) {
                    AptInfoPage.prototype._wtAptInfoPatched = true;

                    const origAptSelected = AptInfoPage.prototype.onSelected;
                    AptInfoPage.prototype.onSelected = function (waypoint) {
                        const res = origAptSelected.apply(this, arguments);
                        currentAirportInfoPage = this;
                        updateAirportInfoSoftkeys();
                        return res;
                    };

                    const origAptOpened = AptInfoPage.prototype.onViewOpened;
                    AptInfoPage.prototype.onViewOpened = function () {
                        const res = origAptOpened.apply(this, arguments);
                        currentAirportInfoPage = this;
                        try {
                            if (this.props && this.props.menuSystem && this.props.menuSystem.registeredMenus && this.props.menuSystem.registeredMenus['wpt-airport-info-menu']) {
                                this.props.menuSystem.clear();
                                this.props.menuSystem.pushMenu('wpt-airport-info-menu');
                            }
                            updateAirportInfoSoftkeys();
                        } catch (e) {}
                        return res;
                    };

                    AptInfoPage.prototype.onMenuPressed = function () {
                        const self = this;
                        const wpt = self.waypoint && self.waypoint.get();
                        const airport = wpt && wpt.facility && wpt.facility.get();
                        const hasAirport = !!(airport && airport.icao);
                        const hasRwy = !!(hasAirport && Array.isArray(airport.runways) && airport.runways.length > 0);
                        const hasFreq = !!(hasAirport && Array.isArray(airport.frequencies) && airport.frequencies.length > 0);
                        const focusGroup = function (grpRef) {
                            if (grpRef && grpRef.instance) {
                                self.setScrollEnabled(true);
                                if (self.uiRoot && self.uiRoot.instance && !self.uiRoot.instance.isFocused) {
                                    self.uiRoot.instance.focus(sdk.FocusPosition.MostRecent);
                                }
                                grpRef.instance.focus(sdk.FocusPosition.First);
                            }
                        };
                        let pushedEmptyMenu = false;
                        if (self.props && self.props.menuSystem && typeof self.props.menuSystem.pushMenu === 'function') {
                            self.props.menuSystem.pushMenu('empty');
                            pushedEmptyMenu = true;
                        }
                        const dialog = self.props.viewService.open('PageMenuDialog');
                        dialog.setMenuItems([
                            {
                                id: 'apt-win',
                                renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Select Airport Window'); },
                                isEnabled: true,
                                action: function () { focusGroup(self.facilityGroup); }
                            },
                            {
                                id: 'rwy-win',
                                renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Select Runway Window'); },
                                isEnabled: hasRwy,
                                action: function () { focusGroup(self.runwaysGroup); }
                            },
                            {
                                id: 'freq-win',
                                renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Select Frequency Window'); },
                                isEnabled: hasFreq,
                                action: function () { focusGroup(self.frequenciesGroup); }
                            },
                            {
                                id: 'load-apr',
                                renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Select Approach'); },
                                isEnabled: hasAirport,
                                action: function () { openProcedureViewForType('APPROACH', airport); }
                            },
                            {
                                id: 'load-dep',
                                renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Select Departure'); },
                                isEnabled: hasAirport && Array.isArray(airport.departures) && airport.departures.length > 0,
                                action: function () { openProcedureViewForType('DEPARTURE', airport); }
                            },
                            {
                                id: 'load-arr',
                                renderContent: function () { return sdk.FSComponent.buildComponent('span', null, 'Select Arrival'); },
                                isEnabled: hasAirport && Array.isArray(airport.arrivals) && airport.arrivals.length > 0,
                                action: function () { openProcedureViewForType('ARRIVAL', airport); }
                            }
                        ]);
                        if (pushedEmptyMenu && dialog && dialog.onClose && typeof dialog.onClose.on === 'function') {
                            const onDlgClose = function () {
                                try {
                                    if (typeof dialog.onClose.off === 'function') dialog.onClose.off(onDlgClose);
                                    self.props.menuSystem.back();
                                } catch (e) {}
                            };
                            dialog.onClose.on(onDlgClose);
                        }
                        return true;
                    };
                }

                // --- Item #7 (plus hooks for Batch 2 menus): PageMenuDialog item enhancer ---
                const MenuDlg = mod.ListMenuDialog;
                if (MenuDlg && MenuDlg.prototype && !MenuDlg.prototype._wtMenuEnhancerPatched) {
                    MenuDlg.prototype._wtMenuEnhancerPatched = true;
                    const origSetMenuItems = MenuDlg.prototype.setMenuItems;
                    MenuDlg.prototype.setMenuItems = function (items) {
                        try {
                            if (Array.isArray(items)) {
                                for (let i = 0; i < items.length; i++) {
                                    const it = items[i];
                                    if (!it || !it.id) continue;

                                    // Item #7a: Enable 'Hold At Present Position'
                                    if (it.id === 'hold-ppos') {
                                        it.isEnabled = !!(submenuFms && getPlaneCoordinates());
                                        it.action = function () {
                                            executeHoldAtPresentPosition();
                                        };
                                    }
                                    // Item #7b: Unblock 'Hold At Waypoint' on 1st leg of flight plan (where prevLeg is null)
                                    else if (it.id === 'hold-waypoint' && !it.isEnabled) {
                                        const fxCtrl = focusedFplFixCtrl || lastFocusedFplFixCtrl;
                                        let legDef = null;
                                        if (fxCtrl && fxCtrl.props && fxCtrl.props.data) {
                                            const raw = fxCtrl.props.data;
                                            const unw = typeof raw.get === 'function' ? raw.get() : raw;
                                            legDef = unw && (unw.legDefinition || (unw.leg && unw.leg.leg ? unw.leg : unw));
                                        } else if (isMfdContext && (mfdFplSelectedElement || lastMfdFplSelectedLeg)) {
                                            legDef = mfdFplSelectedElement || lastMfdFplSelectedLeg;
                                        }
                                        const loc = legDef ? resolveLegIndexesInPrimaryPlan(legDef) : null;
                                        if (loc && legDef && legDef.leg && isFixTerminatingLegType(legDef.leg.type)) {
                                            it.isEnabled = true;
                                            it.action = function () {
                                                if (!submenuViewService) return;
                                                const holdView = submenuViewService.open('HoldAt', true);
                                                if (holdView && typeof holdView.setInput === 'function') {
                                                    holdView.setInput({ planIndex: 0, segmentIndex: loc.segmentIndex, legIndex: loc.segmentLegIndex });
                                                    if (holdView.store && holdView.store.course && holdView.store.course.get() === 0) {
                                                        let crs = 360;
                                                        try {
                                                            const hdg = Number(SimVar.GetSimVarValue('PLANE HEADING DEGREES MAGNETIC', 'degrees'));
                                                            if (!isNaN(hdg) && hdg > 0) crs = Math.round(hdg);
                                                        } catch (e) {}
                                                        holdView.store.course.set(crs);
                                                    }
                                                }
                                            };
                                        }
                                    }

                                    // Hook point for Batch 2 Medium menu items (ATK Offset, Store FPL, User WPT, Closest Point)
                                    if (typeof enhanceMediumMenuItems === 'function') {
                                        enhanceMediumMenuItems(it, mod);
                                    }
                                }
                            }
                        } catch (e) {}
                        return origSetMenuItems.call(this, items);
                    };
                }
            }
        } catch (e) {
            console.error('CT182TGfc700Plugin: patchEasyUsabilityUi error', e);
        }
    }

    function triggerAircraftEngineSoftkey(menuSys, selfHandler) {
        if (!menuSys) {
            return;
        }
        const candidateMenus = ['navmap-root', 'systemsetup-root', 'fpln-menu', 'traffic-root'];
        for (let i = 0; i < candidateMenus.length; i++) {
            try {
                const mName = candidateMenus[i];
                const m = (typeof menuSys.getMenu === 'function')
                    ? menuSys.getMenu(mName)
                    : (menuSys.registeredMenus && menuSys.registeredMenus[mName]);
                if (m && typeof m.getItem === 'function') {
                    const item0 = m.getItem(0);
                    const lbl = (item0 && item0.label && typeof item0.label.get === 'function')
                        ? String(item0.label.get() || '')
                        : (item0 && typeof item0.label === 'string' ? item0.label : '');
                    if (item0 && typeof item0.handler === 'function' && item0.handler !== selfHandler && (!lbl || /engine|eis|eng/i.test(lbl))) {
                        item0.handler.call(m, menuSys);
                        return;
                    }
                }
            } catch (e) {}
        }
        try {
            if (typeof menuSys.pushMenu === 'function') {
                menuSys.pushMenu('engine-menu');
            }
        } catch (e) {}
    }

    function syncAuxContainerLayout(el) {
        let availW = 876;
        let extraLeft = 0;
        try {
            const parent = el && el.parentElement;
            const pRect = (parent && typeof parent.getBoundingClientRect === 'function') ? parent.getBoundingClientRect() : null;
            const eisEl = (typeof document !== 'undefined' && typeof document.querySelector === 'function')
                ? document.querySelector('.eis:not(.hidden)')
                : null;
            const eisRect = (eisEl && typeof eisEl.getBoundingClientRect === 'function') ? eisEl.getBoundingClientRect() : null;
            const eisRight = (eisRect && eisRect.width > 10 && eisRect.right > 0 && eisRect.right < 500) ? Math.round(eisRect.right) : 0;
            const pageLeft = (pRect && pRect.width > 0) ? Math.round(pRect.left) : 0;
            const pageW = (pRect && pRect.width > 0) ? Math.round(pRect.width) : 0;
            if (pageW > 0) {
                if (eisRight > pageLeft + 2) {
                    extraLeft = eisRight - pageLeft;
                }
                const maxRightW = (pageLeft > 0 || eisRight > 0) ? Math.max(480, 1024 - Math.max(pageLeft, eisRight)) : pageW;
                availW = Math.max(480, Math.min(pageW - extraLeft, maxRightW));
            } else if (eisRight > 160) {
                availW = Math.max(480, 1024 - eisRight);
            }
            if (el && el.style) {
                el.style.left = extraLeft + 'px';
                el.style.width = extraLeft > 0 ? (availW + 'px') : '100%';
            }
            if (el && el.classList) {
                el.classList.toggle('wt-aux-compact', availW < 800);
            }
        } catch (e) {}
        return { availW: availW, extraLeft: extraLeft, isCompact: availW < 800 };
    }

    function installEasyUsabilityMenuHooks(menuSys) {
        if (!menuSys) {
            return;
        }
        pluginMenuSystem = menuSys;
        if (!isMfdContext || menuSys._wtMenusWired) {
            return;
        }
        try {
            const mfdMod = window.g1000nximfd;

            // 1. Wire 'ACT Leg' softkey (index 9) on MFDFPLRootMenu ('fpln-menu')
            const fplnMenu = typeof menuSys.getMenu === 'function' ? menuSys.getMenu('fpln-menu') : (menuSys.registeredMenus && menuSys.registeredMenus['fpln-menu']);
            if (!fplnMenu) {
                return; // Wait until onMenuSystemInitialized() after menus are registered!
            }
            menuSys._wtMenusWired = true;
            if (fplnMenu && typeof fplnMenu.getItem === 'function') {
                const actLegItem = fplnMenu.getItem(9);
                if (actLegItem) {
                    actLegItem.handler = function () {
                        if (!mfdFplSelectedElement || !('leg' in mfdFplSelectedElement) || !submenuFms || !submenuViewService || !mfdMod || !mfdMod.FPLUtils) {
                            return;
                        }
                        const loc = resolveLegIndexesInPrimaryPlan(mfdFplSelectedElement);
                        if (loc && submenuFms.canActivateLeg(loc.segmentIndex, loc.segmentLegIndex)) {
                            mfdMod.FPLUtils.openActivateLegDialog(submenuFms, loc.segmentIndex, loc.segmentLegIndex, submenuViewService);
                        }
                    };
                    updateMfdFplSoftkeys();
                }
            }

            // 2. Register 'wpt-airport-info-menu' for WPT -> Airport Information page
            if (mfdMod && mfdMod.SoftKeyMenu && typeof menuSys.addMenu === 'function') {
                const aptMenu = new mfdMod.SoftKeyMenu(menuSys);
                const aptEngHandler = function () { triggerAircraftEngineSoftkey(menuSys, aptEngHandler); };
                aptMenu.addItem(0, 'Engine', aptEngHandler);
                aptMenu.addItem(2, 'Map Opt', function () { menuSys.pushMenu('map-opt'); });
                const focusAptGrp = function (propName) {
                    if (!currentAirportInfoPage) return;
                    const grp = currentAirportInfoPage[propName];
                    if (grp && grp.instance) {
                        currentAirportInfoPage.setScrollEnabled(true);
                        if (currentAirportInfoPage.uiRoot && currentAirportInfoPage.uiRoot.instance && !currentAirportInfoPage.uiRoot.instance.isFocused) {
                            currentAirportInfoPage.uiRoot.instance.focus(sdk.FocusPosition.MostRecent);
                        }
                        grp.instance.focus(sdk.FocusPosition.First);
                    }
                };
                const openAptProc = function (typeKey) {
                    if (!currentAirportInfoPage || !currentAirportInfoPage.waypoint) return;
                    const wpt = currentAirportInfoPage.waypoint.get();
                    const airport = wpt && wpt.facility && wpt.facility.get();
                    if (airport && airport.icao) {
                        openProcedureViewForType(typeKey, airport);
                    }
                };
                aptMenu.addItem(4, 'APT', function () { focusAptGrp('facilityGroup'); });
                aptMenu.addItem(5, 'RNWY', function () { focusAptGrp('runwaysGroup'); }, undefined, true);
                aptMenu.addItem(6, 'FREQ', function () { focusAptGrp('frequenciesGroup'); }, undefined, true);
                aptMenu.addItem(7, 'APR', function () { openAptProc('APPROACH'); }, undefined, true);
                aptMenu.addItem(8, 'DP', function () { openAptProc('DEPARTURE'); }, undefined, true);
                aptMenu.addItem(9, 'STAR', function () { openAptProc('ARRIVAL'); }, undefined, true);
                menuSys.addMenu('wpt-airport-info-menu', aptMenu);
                updateAirportInfoSoftkeys();
            }

            if (typeof installMediumSoftkeyHooks === 'function') {
                installMediumSoftkeyHooks(menuSys);
            }
        } catch (e) {
            console.error('CT182TGfc700Plugin: installEasyUsabilityMenuHooks error', e);
        }
    }

    let easyBusHooksInstalled = false;
    function installEasyUsabilityBusHooks(binder) {
        if (shouldInstallG1000Enhancements) {
        patchEasyUsabilityUi();
    }
        if (!binder || !binder.bus || easyBusHooksInstalled) {
            return;
        }
        easyBusHooksInstalled = true;

        try {
            if (binder.fms && binder.fms.flightPlanner && typeof binder.fms.flightPlanner.onEvent === 'function') {
                binder.fms.flightPlanner.onEvent('fplActiveLegChange').handle(updateMfdFplSoftkeys);
                binder.fms.flightPlanner.onEvent('fplLegChange').handle(updateMfdFplSoftkeys);
                binder.fms.flightPlanner.onEvent('fplSegmentChange').handle(updateMfdFplSoftkeys);
            }
        } catch (e) {}

        // Item #18: 121.500 MHz Emergency COM Hold + BARO Transition & Arrival Advisories (run once on MFD)
        if (isMfdContext) {
            try {
                const sub = binder.bus.getSubscriber();
                sub.on('hEvent').handle(function (hEvt) {
                    if (hEvt === 'AS1000_PFD_COM_Switch_Long' || hEvt === 'AS1000_MFD_COM_Switch_Long') {
                        const now = Date.now();
                        if ((now - lastComLongSwapMs) < 500) {
                            return;
                        }
                        lastComLongSwapMs = now;
                        try {
                            if (typeof SimVar !== 'undefined') {
                                // Garmin 190-02177-00: Long-hold COM transfer tunes COM1 active directly to 121.500 MHz
                                // (preserving COM1 standby) and selects COM1 for TX/RX.
                                SimVar.SetSimVarValue('K:COM_RADIO_SET_HZ', 'Hz', 121500000);
                                SimVar.SetSimVarValue('K:COM1_TRANSMIT_SELECT', 'Number', 1);
                                SimVar.SetSimVarValue('K:COM1_RECEIVE_SELECT', 'Number', 1);
                                safeSetSimVar('L:CT182T_DBG_EMERG_1215', 'Number', 1);
                            }
                        } catch (e) {}
                    }
                });

                if (typeof setInterval === 'function' && typeof SimVar !== 'undefined') {
                    const pub = binder.bus.getPublisher();
                    setInterval(function () {
                        try {
                            // 1. BARO Transition Alert (18,000 FT / FL180)
                            if (baroAlertEnabled) {
                                const indAlt = Number(SimVar.GetSimVarValue('INDICATED ALTITUDE', 'feet'));
                                const kohlsman = Number(SimVar.GetSimVarValue('KOHLSMAN SETTING HG:1', 'inHg'));
                                if (!isNaN(indAlt) && !isNaN(kohlsman) && kohlsman > 25) {
                                    const isStd = Math.abs(kohlsman - 29.92) < 0.015;
                                    if (indAlt >= 18050) {
                                        wasAboveTransAlt = true;
                                        if (!isStd && !baroClimbAlertActive) {
                                            baroClimbAlertActive = true;
                                            pub.pub('alerts_push', {
                                                key: 'wt-baro-std-climb',
                                                title: 'BARO STD',
                                                message: 'Climbing above 18000FT. Set STD BARO (29.92).'
                                            }, true, false);
                                        } else if (isStd && baroClimbAlertActive) {
                                            baroClimbAlertActive = false;
                                            pub.pub('alerts_remove', 'wt-baro-std-climb', true, false);
                                        }
                                    } else if (indAlt <= 17900) {
                                        if (baroClimbAlertActive) {
                                            baroClimbAlertActive = false;
                                            pub.pub('alerts_remove', 'wt-baro-std-climb', true, false);
                                        }
                                        if (wasAboveTransAlt && isStd && !baroDescAlertActive) {
                                            baroDescAlertActive = true;
                                            pub.pub('alerts_push', {
                                                key: 'wt-baro-local-desc',
                                                title: 'BARO TRANS',
                                                message: 'Descending below FL180. Set local altimeter.'
                                            }, true, false);
                                        } else if (!isStd && baroDescAlertActive) {
                                            baroDescAlertActive = false;
                                            wasAboveTransAlt = false;
                                            pub.pub('alerts_remove', 'wt-baro-local-desc', true, false);
                                        }
                                    }
                                }
                            }

                            // 2. Arrival Alert (within 1.0 NM of destination airport)
                            const onGndNow = Number(SimVar.GetSimVarValue('SIM ON GROUND', 'Bool')) > 0;
                            if (onGndNow) {
                                arrivalAirborneTicks = 0;
                                arrivalArmedForDest = '';
                                if (arrivalAlertActiveForDest) {
                                    arrivalAlertActiveForDest = '';
                                    pub.pub('alerts_remove', 'wt-arrival-alert', true, false);
                                }
                            } else if (arrivalAlertEnabled && submenuFms && typeof submenuFms.hasPrimaryFlightPlan === 'function' && submenuFms.hasPrimaryFlightPlan()) {
                                arrivalAirborneTicks++;
                                const plan = submenuFms.getPrimaryFlightPlan();
                                const destIcao = plan.destinationAirport || '';
                                const origIcao = plan.originAirport || '';
                                if (arrivalAlertActiveForDest && arrivalAlertActiveForDest !== destIcao) {
                                    arrivalAlertActiveForDest = '';
                                    pub.pub('alerts_remove', 'wt-arrival-alert', true, false);
                                }
                                if (arrivalArmedDestIcao !== destIcao) {
                                    arrivalArmedDestIcao = destIcao;
                                    arrivalArmedForDest = '';
                                }
                                if (destIcao && submenuFms.facLoader) {
                                    const pos = getPlaneCoordinates();
                                    if (pos) {
                                        const isRoundTrip = Boolean(origIcao && origIcao === destIcao);
                                        submenuFms.facLoader.getFacility(sdk.FacilityType.Airport, destIcao).then(function (fac) {
                                            if (!fac) return;
                                            if (Number(SimVar.GetSimVarValue('SIM ON GROUND', 'Bool')) > 0) return;
                                            const curPlan = submenuFms.hasPrimaryFlightPlan() ? submenuFms.getPrimaryFlightPlan() : null;
                                            if (!curPlan || curPlan.destinationAirport !== destIcao) return;
                                            const distNm = computeDistanceRad(pos.lat, pos.lon, fac.lat, fac.lon) * (180 / Math.PI) * 60;
                                            // Distance hysteresis: arm only after departing > 3.0 NM from destination
                                            // (or >30s airborne on non-round-trip flights) to prevent takeoff false-triggers
                                            if (distNm > 3.0 || (!isRoundTrip && arrivalAirborneTicks >= 15)) {
                                                arrivalArmedForDest = destIcao;
                                            }
                                            if (distNm <= 1.0 && arrivalArmedForDest === destIcao && arrivalAlertActiveForDest !== destIcao) {
                                                arrivalAlertActiveForDest = destIcao;
                                                pub.pub('alerts_push', {
                                                    key: 'wt-arrival-alert',
                                                    title: 'ARRIVAL',
                                                    message: 'Arriving at destination ' + sdk.ICAO.getIdent(destIcao).trim() + '.'
                                                }, true, false);
                                            } else if (distNm > 2.5 && arrivalAlertActiveForDest === destIcao) {
                                                arrivalAlertActiveForDest = '';
                                                pub.pub('alerts_remove', 'wt-arrival-alert', true, false);
                                            }
                                        }).catch(function () {});
                                    }
                                }
                            } else if (arrivalAlertActiveForDest) {
                                arrivalAlertActiveForDest = '';
                                pub.pub('alerts_remove', 'wt-arrival-alert', true, false);
                            }
                        } catch (e) {}
                    }, 2000);
                }
            } catch (e) {}
        }
    }

    if (shouldInstallG1000Enhancements) {
        patchEasyUsabilityUi();
    }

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

    // =========================================================================
    // 16. ALT Outer Knob Approach Stepdowns & Minimums Snapping (PFD & MFD)
    //     Garmin G1000 NXi Pilot's Guide (190-02177-00 Rev. A, p. 49)
    // =========================================================================

    function resolveActiveFmsForAltSnap() {
        if (submenuFms) {
            return submenuFms;
        }
        try {
            if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
                const mfdEl = document.querySelector('wtg1000-mfd');
                if (mfdEl && mfdEl.fms) {
                    return mfdEl.fms;
                }
                const pfdEl = document.querySelector('wtg1000-pfd');
                if (pfdEl && pfdEl.fms) {
                    return pfdEl.fms;
                }
            }
        } catch (e) {}
        return null;
    }

    function getApproachDetailsValue(fms) {
        if (!fms || !fms.approachDetails) {
            return null;
        }
        return typeof fms.approachDetails.get === 'function'
            ? fms.approachDetails.get()
            : fms.approachDetails;
    }

    function getActiveMinimumsStopFeet(fms) {
        try {
            if (typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') {
                return null;
            }
            const mode = Math.round(Number(SimVar.GetSimVarValue('L:WT_MINIMUMS_MODE', 'Number')) || 0);
            // 1 = BARO, 3 = TEMP_COMP_BARO
            if (mode === 1 || mode === 3) {
                const da = Number(SimVar.GetSimVarValue('DECISION ALTITUDE MSL', 'Feet'));
                if (isFinite(da) && da >= -1000 && da <= 50000 && Math.abs(da) > 0.5) {
                    return Math.round(da);
                }
            } else if (mode === 2) {
                // 2 = RA (Radio Altimeter DH -> convert to MSL using approach runway elevation)
                const dh = Number(SimVar.GetSimVarValue('DECISION HEIGHT', 'Feet'));
                if (isFinite(dh) && dh > 0 && dh <= 5000) {
                    let rwyElevM = null;
                    const details = getApproachDetailsValue(fms);
                    if (details && details.runway
                        && typeof details.runway.elevation === 'number'
                        && isFinite(details.runway.elevation)) {
                        rwyElevM = details.runway.elevation;
                    } else if (fms && typeof fms.hasPrimaryFlightPlan === 'function' && fms.hasPrimaryFlightPlan()) {
                        const plan = fms.getPrimaryFlightPlan();
                        if (plan && typeof plan.segmentsOfType === 'function') {
                            for (const seg of plan.segmentsOfType(sdk.FlightPlanSegmentType.Approach)) {
                                if (!seg || !Array.isArray(seg.legs)) continue;
                                for (let i = 0; i < seg.legs.length; i++) {
                                    const ld = seg.legs[i];
                                    const fixIcao = (ld && ld.leg && ld.leg.fixIcao) ? String(ld.leg.fixIcao) : '';
                                    const isRwy = (sdk.ICAO && typeof sdk.ICAO.getFacilityType === 'function' && sdk.FacilityType)
                                        ? (sdk.ICAO.getFacilityType(fixIcao) === sdk.FacilityType.RWY)
                                        : (fixIcao.charAt(0) === 'R');
                                    if (isRwy && ld.leg && typeof ld.leg.altitude1 === 'number' && isFinite(ld.leg.altitude1) && ld.leg.altitude1 > -400) {
                                        rwyElevM = ld.leg.altitude1 - 15.24;
                                        break;
                                    }
                                }
                            }
                        }
                    }
                    if (rwyElevM !== null && isFinite(rwyElevM)) {
                        const mslStop = Math.round(rwyElevM * 3.280839895 + dh);
                        if (mslStop >= -1000 && mslStop <= 50000) {
                            return mslStop;
                        }
                    }
                }
            }
        } catch (e) {}
        return null;
    }

    function isAircraftOnOrNearApproach(fms, plan) {
        try {
            if (!plan || typeof plan.segmentsOfType !== 'function') {
                return false;
            }
            let apprSegCount = 0;
            const refCoords = [];
            for (const seg of plan.segmentsOfType(sdk.FlightPlanSegmentType.Approach)) {
                if (!seg || !Array.isArray(seg.legs) || seg.legs.length === 0) continue;
                apprSegCount++;
                for (let i = 0; i < seg.legs.length; i++) {
                    const ld = seg.legs[i];
                    if (ld && ld.calculated) {
                        if (typeof ld.calculated.endLat === 'number' && typeof ld.calculated.endLon === 'number'
                            && isFinite(ld.calculated.endLat) && isFinite(ld.calculated.endLon)) {
                            refCoords.push({ lat: ld.calculated.endLat, lon: ld.calculated.endLon });
                        } else if (typeof ld.calculated.startLat === 'number' && typeof ld.calculated.startLon === 'number'
                            && isFinite(ld.calculated.startLat) && isFinite(ld.calculated.startLon)) {
                            refCoords.push({ lat: ld.calculated.startLat, lon: ld.calculated.startLon });
                        }
                    }
                }
            }
            if (apprSegCount === 0) {
                return false;
            }
            // A2: Real WTG1000 Fms exposes isApproachActive on fms.flightPhase (ObjectSubject),
            // while fms.approachDetails is an ObjectSubject (legacy/test mocks may set details.isActive).
            if (fms && fms.flightPhase && typeof fms.flightPhase.get === 'function') {
                const phase = fms.flightPhase.get();
                if (phase && phase.isApproachActive) {
                    return true;
                }
            }
            const details = getApproachDetailsValue(fms);
            if (details && details.isActive) {
                return true;
            }
            const activeIdx = plan.activeLateralLeg;
            if (typeof activeIdx === 'number' && activeIdx >= 0 && activeIdx < plan.length && typeof plan.getSegmentIndex === 'function') {
                const segIdx = plan.getSegmentIndex(activeIdx);
                if (segIdx >= 0) {
                    const activeSeg = typeof plan.tryGetSegment === 'function' ? plan.tryGetSegment(segIdx) : plan.getSegment(segIdx);
                    if (activeSeg && (activeSeg.segmentType === sdk.FlightPlanSegmentType.Approach
                        || activeSeg.segmentType === sdk.FlightPlanSegmentType.Arrival)) {
                        return true;
                    }
                }
            }
            if (refCoords.length === 0) {
                return true;
            }
            let lat = planeLat;
            let lon = planeLon;
            if ((!isFinite(lat) || !isFinite(lon)) && typeof SimVar !== 'undefined' && typeof SimVar.GetSimVarValue === 'function') {
                lat = Number(SimVar.GetSimVarValue('PLANE LATITUDE', 'degrees'));
                lon = Number(SimVar.GetSimVarValue('PLANE LONGITUDE', 'degrees'));
            }
            if (!isFinite(lat) || !isFinite(lon) || (Math.abs(lat) < 0.0001 && Math.abs(lon) < 0.0001)) {
                return true;
            }
            if (sdk.GeoPoint && typeof sdk.GeoPoint.distance === 'function' && sdk.UnitType) {
                for (let i = 0; i < refCoords.length; i++) {
                    const distGa = sdk.GeoPoint.distance(lat, lon, refCoords[i].lat, refCoords[i].lon);
                    const distNm = sdk.UnitType.GA_RADIAN.convertTo(distGa, sdk.UnitType.NMILE);
                    if (isFinite(distNm) && distNm <= 40) {
                        return true;
                    }
                }
            }
            return false;
        } catch (e) {
            return false;
        }
    }

    function collectApproachStepdownStopsFeet(fms) {
        const descentStops = [];
        const missedStops = [];
        try {
            if (!fms || typeof fms.hasPrimaryFlightPlan !== 'function' || !fms.hasPrimaryFlightPlan()) {
                return { descentStops: descentStops, missedStops: missedStops };
            }
            const plan = fms.getPrimaryFlightPlan();
            if (!isAircraftOnOrNearApproach(fms, plan)) {
                return { descentStops: descentStops, missedStops: missedStops };
            }
            const Lt = sdk.LegType || {};
            const Art = sdk.AltitudeRestrictionType || {};
            const Unused = Art.Unused !== undefined ? Art.Unused : 0;
            const Between = Art.Between !== undefined ? Art.Between : 4;
            const missedFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.MissedApproach) ? sdk.LegDefinitionFlags.MissedApproach : 2;
            const mapFlag = (sdk.FixTypeFlags && sdk.FixTypeFlags.MAP) ? sdk.FixTypeFlags.MAP : 4;
            const fafFlag = (sdk.FixTypeFlags && sdk.FixTypeFlags.FAF) ? sdk.FixTypeFlags.FAF : 8;
            const seenDescent = new Set();
            const seenMissed = new Set();

            const addMetersAsFeet = function (meters, targetArr, targetSeen) {
                if (typeof meters !== 'number' || !isFinite(meters) || meters <= -400) {
                    return;
                }
                const ft = Math.round(
                    (sdk.UnitType && sdk.UnitType.METER && typeof sdk.UnitType.METER.convertTo === 'function' && sdk.UnitType.FOOT)
                        ? sdk.UnitType.METER.convertTo(meters, sdk.UnitType.FOOT)
                        : (meters * 3.280839895)
                );
                if (ft === 0 && Math.abs(meters) < 0.01) {
                    return;
                }
                if (ft >= -1000 && ft <= 50000 && !targetSeen.has(ft)) {
                    targetSeen.add(ft);
                    targetArr.push(ft);
                }
            };

            for (const seg of plan.segmentsOfType(sdk.FlightPlanSegmentType.Approach)) {
                if (!seg || !Array.isArray(seg.legs)) continue;
                let seenMapOrRwy = false;
                let seenFaf = false;
                for (let i = 0; i < seg.legs.length; i++) {
                    const legDef = seg.legs[i];
                    if (!legDef || !legDef.leg) continue;
                    const lType = legDef.leg.type;
                    if (lType !== undefined && (lType === Lt.Discontinuity || lType === Lt.ThruDiscontinuity)) continue;

                    const isMissedFlag = ((legDef.flags || 0) & missedFlag) === missedFlag;
                    const fixTypeFlags = legDef.leg.fixTypeFlags || 0;
                    const isMapLeg = (fixTypeFlags & mapFlag) === mapFlag;
                    const isFafLeg = (fixTypeFlags & fafFlag) === fafFlag;
                    const fixIcao = legDef.leg.fixIcao ? String(legDef.leg.fixIcao) : '';
                    const isRwyFac = fixIcao.charAt(0) === 'R';
                    const isRwyName = !!(legDef.name && /^RW\d{1,2}[LCRW]?$/i.test(String(legDef.name).trim()));
                    const isMissed = isMissedFlag || seenMapOrRwy;

                    // Skip runway threshold TCH leg (rwyElev + 50 ft); Minimums provides the MDA/DA stop.
                    // Any legs following the runway/MAP belong to the missed approach.
                    if (!isMissed && (isRwyFac || isRwyName)) {
                        seenMapOrRwy = true;
                        continue;
                    }
                    // Skip initial missed-approach 400-ft-AGL turn-trigger leg (CA/VA/FA) when followed by a higher missed-approach climb altitude
                    if (isMissed && lType !== undefined && (lType === Lt.CA || lType === Lt.VA || lType === Lt.FA)) {
                        const curHasVd = legDef.verticalData && legDef.verticalData.altDesc !== undefined && legDef.verticalData.altDesc !== Unused;
                        const curM = curHasVd ? legDef.verticalData.altitude1 : (legDef.leg.altitude1 || 0);
                        let hasHigherMissed = false;
                        for (let k = i + 1; k < seg.legs.length; k++) {
                            const nxt = seg.legs[k];
                            if (!nxt || !nxt.leg || ((((nxt.flags || 0) & missedFlag) !== missedFlag) && !seenMapOrRwy)) continue;
                            const nxtHasVd = nxt.verticalData && nxt.verticalData.altDesc !== undefined && nxt.verticalData.altDesc !== Unused;
                            const nxtM = nxtHasVd ? nxt.verticalData.altitude1 : (nxt.leg.altitude1 || 0);
                            if (nxtM > curM + 10) {
                                hasHigherMissed = true;
                                break;
                            }
                        }
                        if (hasHigherMissed) {
                            continue;
                        }
                    }

                    let altDesc = Unused;
                    let a1 = 0;
                    let a2 = 0;
                    const hasVerticalData = !!(legDef.verticalData && legDef.verticalData.altDesc !== undefined);
                    if (hasVerticalData && legDef.verticalData.altDesc !== Unused) {
                        altDesc = legDef.verticalData.altDesc;
                        a1 = legDef.verticalData.altitude1;
                        a2 = legDef.verticalData.altitude2;
                    } else if (!hasVerticalData) {
                        // Raw/unpopulated leg without verticalData -> use published procedure altitude
                        if (legDef.leg.altDesc !== undefined && legDef.leg.altDesc !== Unused) {
                            altDesc = legDef.leg.altDesc;
                            a1 = legDef.leg.altitude1;
                            a2 = legDef.leg.altitude2;
                        }
                    } else if (legDef.verticalData.isUserConstraint !== true && (seenFaf || isMissed)) {
                        // A5: Respect pilot-deleted pre-FAF/FAF constraints (verticalData.altDesc === Unused),
                        // while still reading published post-FAF stepdowns & missed-approach climb altitudes
                        // that stock simple VNAV leaves undesignated (verticalData.altDesc === Unused).
                        if (legDef.leg.altDesc !== undefined && legDef.leg.altDesc !== Unused) {
                            altDesc = legDef.leg.altDesc;
                            a1 = legDef.leg.altitude1;
                            a2 = legDef.leg.altitude2;
                        }
                    }

                    if (altDesc !== Unused) {
                        const targetArr = isMissed ? missedStops : descentStops;
                        const targetSeen = isMissed ? seenMissed : seenDescent;
                        addMetersAsFeet(a1, targetArr, targetSeen);
                        if (altDesc === Between) {
                            addMetersAsFeet(a2, targetArr, targetSeen);
                        }
                    }

                    if (isFafLeg) {
                        seenFaf = true;
                    }
                    if (isMapLeg) {
                        seenMapOrRwy = true;
                    }
                }
            }
            descentStops.sort(function (a, b) { return a - b; });
            missedStops.sort(function (a, b) { return a - b; });
        } catch (e) {}
        return { descentStops: descentStops, missedStops: missedStops };
    }

    function installAltOuterKnobApproachSnap() {
        try {
            if (!sdk || !sdk.AltitudeSelectManager || !sdk.AltitudeSelectManager.prototype) {
                return;
            }
            const proto = sdk.AltitudeSelectManager.prototype;
            if (proto.__wtg1000AltSnapPatched) {
                return;
            }
            const origChangeSelectedAltitude = proto.changeSelectedAltitude;
            if (typeof origChangeSelectedAltitude !== 'function') {
                return;
            }
            proto.__wtg1000AltSnapPatched = true;

            proto.changeSelectedAltitude = function (startValue, delta, useLargeIncrement) {
                // A6: Delegate delta === 0 directly to stock (preserves MSFS 2024 initOnInput / no-op behavior)
                if (!delta) {
                    return origChangeSelectedAltitude.call(this, startValue, delta, useLargeIncrement);
                }
                if (useLargeIncrement === undefined) {
                    useLargeIncrement = false;
                }
                // A6: Strict large-increment check so MSFS 2024 DynamicSmall enum values (e.g. 2 / 'DynamicSmall')
                // are never misclassified as 1,000-ft outer-knob rotation.
                const isLarge = (typeof useLargeIncrement === 'boolean')
                    ? useLargeIncrement
                    : (useLargeIncrement === 1 || useLargeIncrement === 'Large');
                const dirSign = delta > 0 ? 1 : -1;

                const isMetric = !!(this.altimeterMetricSetting && this.altimeterMetricSetting.value === true);
                const fms = resolveActiveFmsForAltSnap();
                const minStop = getActiveMinimumsStopFeet(fms);

                // A5: In metric mode, still support BARO/RA minimums snapping (only delegate early when no minimums active)
                if (isMetric) {
                    if (minStop === null) {
                        return origChangeSelectedAltitude.call(this, startValue, delta, useLargeIncrement);
                    }
                    const minM = typeof this.minValueMetric === 'number' ? this.minValueMetric : -300;
                    const maxM = typeof this.maxValueMetric === 'number' ? this.maxValueMetric : 15250;
                    const incrSmallM = typeof this.incrSmallMetric === 'number' && this.incrSmallMetric > 0 ? this.incrSmallMetric : 50;
                    const incrLargeM = typeof this.incrLargeMetric === 'number' && this.incrLargeMetric > 0 ? this.incrLargeMetric : 500;
                    const lockAltM = this.lockAltToStepOnIncrMetric !== false;
                    const ftToM = function (ft) {
                        return (sdk.UnitType && sdk.UnitType.FOOT && typeof sdk.UnitType.FOOT.convertTo === 'function' && sdk.UnitType.METER)
                            ? sdk.UnitType.FOOT.convertTo(ft, sdk.UnitType.METER)
                            : ft * 0.3048;
                    };
                    const mToFt = function (m) {
                        return (sdk.UnitType && sdk.UnitType.METER && typeof sdk.UnitType.METER.convertTo === 'function' && sdk.UnitType.FOOT)
                            ? sdk.UnitType.METER.convertTo(m, sdk.UnitType.FOOT)
                            : m * 3.280839895;
                    };
                    const svM = Math.round(ftToM(startValue));
                    const roundFuncM = dirSign > 0 ? Math.floor : Math.ceil;
                    const effectiveLargeM = isLarge && (!lockAltM || (svM % incrSmallM === 0) || Math.abs(startValue - minStop) < 1);
                    let targetM;
                    if (effectiveLargeM && Math.abs(startValue - minStop) < 1) {
                        const extraM = (Math.abs(delta) > 1) ? ((Math.abs(delta) - 1) * dirSign * incrLargeM) : 0;
                        targetM = (dirSign > 0
                            ? (Math.ceil((svM + 1) / incrLargeM) * incrLargeM)
                            : (Math.floor((svM - 1) / incrLargeM) * incrLargeM)) + extraM;
                    } else {
                        const baseM = lockAltM ? (roundFuncM(svM / incrSmallM) * incrSmallM) : svM;
                        targetM = baseM + delta * (effectiveLargeM ? incrLargeM : incrSmallM);
                    }
                    targetM = sdk.MathUtils ? sdk.MathUtils.clamp(targetM, minM, maxM) : Math.max(minM, Math.min(maxM, targetM));
                    let valueToSetMetricFt = mToFt(targetM);

                    const metricStops = new Set();
                    if (this.stops && typeof this.stops.peek === 'function' && this.stops.length > 0) {
                        for (let i = 0; i < this.stops.length; i++) {
                            const s = this.stops.peek(i);
                            if (typeof s === 'number' && isFinite(s)) {
                                const rs = Math.round(s);
                                if (isLarge && dirSign > 0 && Math.abs(rs - minStop) <= 1) {
                                    continue;
                                }
                                metricStops.add(rs);
                            }
                        }
                    }
                    if (!isLarge || dirSign < 0) {
                        metricStops.add(minStop);
                    }
                    let bestMetricStop = null;
                    metricStops.forEach(function (s) {
                        if (dirSign > 0) {
                            if (s > startValue + 0.5 && (bestMetricStop === null || s < bestMetricStop)) {
                                bestMetricStop = s;
                            }
                        } else {
                            if (s < startValue - 0.5 && (bestMetricStop === null || s > bestMetricStop)) {
                                bestMetricStop = s;
                            }
                        }
                    });
                    if (bestMetricStop !== null) {
                        if (dirSign > 0 && bestMetricStop < valueToSetMetricFt) {
                            valueToSetMetricFt = bestMetricStop;
                        } else if (dirSign < 0 && bestMetricStop > valueToSetMetricFt) {
                            valueToSetMetricFt = bestMetricStop;
                        }
                    }
                    const simVarNameM = this.altitudeHoldSlotSimVar || 'AUTOPILOT ALTITUDE LOCK VAR:1';
                    if (valueToSetMetricFt !== SimVar.GetSimVarValue(simVarNameM, sdk.SimVarValueType.Feet)) {
                        SimVar.SetSimVarValue(simVarNameM, sdk.SimVarValueType.Feet, valueToSetMetricFt);
                        if (this.transformSetToIncDec && this.lockDebounceTimer && typeof this.lockDebounceTimer.schedule === 'function') {
                            const selfMgrM = this;
                            this.isLocked = true;
                            this.lockDebounceTimer.schedule(function () { selfMgrM.isLocked = false; }, 250);
                        }
                    }
                    if (this.isInitialized === false) {
                        if (this.publisher && typeof this.publisher.pub === 'function') {
                            this.publisher.pub('alt_select_is_initialized', true, true, true);
                        }
                        this.isInitialized = true;
                    }
                    return;
                }

                const collectedStops = collectApproachStepdownStopsFeet(fms);
                const descentStops = collectedStops.descentStops;
                safeSetSimVar('L:WTG1000_ALT_STOP_COUNT', 'Number', descentStops.length + (minStop !== null ? 1 : 0));

                const min = typeof this.minValue === 'number' ? this.minValue : -1000;
                const max = typeof this.maxValue === 'number' ? this.maxValue : 50000;
                const incrSmall = typeof this.incrSmall === 'number' && this.incrSmall > 0 ? this.incrSmall : 100;
                const incrLarge = typeof this.incrLarge === 'number' && this.incrLarge > 0 ? this.incrLarge : 1000;
                const lockAlt = this.lockAltToStepOnIncr !== false;
                const sv = Math.round(startValue);

                // Delegate directly to stock AltitudeSelectManager whenever no approach/minimums stop
                // snapping is needed (preserves native MSFS 2020/2024 initOnInput, DynamicSmall accel,
                // custom stops, and alt_select_is_initialized behavior across all aircraft, e.g. COWS DA42).
                const needsCustomSnap = (isLarge && descentStops.length > 0)
                    || minStop !== null
                    || (isLarge && lockAlt && (sv % incrSmall !== 0));
                if (!needsCustomSnap) {
                    return origChangeSelectedAltitude.call(this, startValue, delta, useLargeIncrement);
                }

                const stopSet = new Set();
                if (this.stops && typeof this.stops.peek === 'function' && this.stops.length > 0) {
                    for (let i = 0; i < this.stops.length; i++) {
                        const s = this.stops.peek(i);
                        if (typeof s === 'number' && isFinite(s)) {
                            const roundedStop = Math.round(s);
                            // A4: Bypass MSFS 2024 GarminAutopilot altSelectStops minimums when turning outer knob UP
                            if (isLarge && dirSign > 0 && minStop !== null && Math.abs(roundedStop - minStop) <= 1) {
                                continue;
                            }
                            stopSet.add(roundedStop);
                        }
                    }
                }
                // Real G1000 NXi behavior (A1):
                // - Outer knob (1,000-ft) going DOWN (dirSign < 0): snaps to descent stepdowns (never missed-approach
                //   climb altitudes), active minimums, and 1,000-ft multiples.
                // - Outer knob (1,000-ft) going UP (dirSign > 0): approach altitudes & minimums are NOT stops — snaps
                //   cleanly to 1,000-ft multiples when stepping off a stepdown/MDA, or preserves non-stepdown 100-ft offsets.
                // - Inner knob (100-ft): snaps to active minimums in both directions for fine-tuning.
                if (minStop !== null && (!isLarge || dirSign < 0)) {
                    stopSet.add(minStop);
                }
                if (isLarge && dirSign < 0) {
                    for (let i = 0; i < descentStops.length; i++) {
                        stopSet.add(descentStops[i]);
                    }
                }

                let gridTarget;
                if (isLarge) {
                    // A3: Only realign to 1,000-ft multiples when stepping OFF a non-100-ft stop (e.g. 780 -> 1000),
                    // sitting on active minimums, or sitting on an approach descent stepdown (e.g. 2300 -> 3000 / 2000).
                    // Valid non-stepdown 100-ft offsets (e.g. VFR/ATC 2500 or 3500) preserve their 100-ft offset!
                    const isOnMinStop = minStop !== null && Math.abs(sv - minStop) < 1;
                    const isOnDescentStop = descentStops.indexOf(sv) >= 0;
                    const isOff100Grid = lockAlt && (sv % incrSmall !== 0);
                    if (isOff100Grid || isOnMinStop || isOnDescentStop) {
                        const extraSteps = (Math.abs(delta) > 1) ? ((Math.abs(delta) - 1) * dirSign * incrLarge) : 0;
                        gridTarget = (dirSign > 0
                            ? (Math.ceil((sv + 1) / incrLarge) * incrLarge)
                            : (Math.floor((sv - 1) / incrLarge) * incrLarge)) + extraSteps;
                    } else {
                        gridTarget = sv + delta * incrLarge;
                    }
                } else {
                    const roundFunc = dirSign > 0 ? Math.floor : Math.ceil;
                    const base = lockAlt ? (roundFunc(sv / incrSmall) * incrSmall) : sv;
                    gridTarget = base + delta * incrSmall;
                }

                if (stopSet.size > 0) {
                    let bestStop = null;
                    stopSet.forEach(function (s) {
                        if (dirSign > 0) {
                            if (s > startValue + 0.5 && (bestStop === null || s < bestStop)) {
                                bestStop = s;
                            }
                        } else {
                            if (s < startValue - 0.5 && (bestStop === null || s > bestStop)) {
                                bestStop = s;
                            }
                        }
                    });
                    if (bestStop !== null) {
                        if (dirSign > 0 && bestStop < gridTarget) {
                            gridTarget = bestStop;
                        } else if (dirSign < 0 && bestStop > gridTarget) {
                            gridTarget = bestStop;
                        }
                    }
                }

                const valueToSet = sdk.MathUtils ? sdk.MathUtils.clamp(gridTarget, min, max) : Math.max(min, Math.min(max, gridTarget));
                const simVarName = this.altitudeHoldSlotSimVar || 'AUTOPILOT ALTITUDE LOCK VAR:1';
                if (valueToSet !== SimVar.GetSimVarValue(simVarName, sdk.SimVarValueType.Feet)) {
                    SimVar.SetSimVarValue(simVarName, sdk.SimVarValueType.Feet, valueToSet);
                    if (this.transformSetToIncDec && this.lockDebounceTimer && typeof this.lockDebounceTimer.schedule === 'function') {
                        const selfMgr = this;
                        this.isLocked = true;
                        this.lockDebounceTimer.schedule(function () { selfMgr.isLocked = false; }, 250);
                    }
                }

                // Required by MSFS 2024 / SDK v2 AltitudeSelectManager (initOnInput: true, e.g. COWS DA42):
                // publish alt_select_is_initialized and set isInitialized=true so the PFD selected altitude box
                // leaves '------' and subsequent knob turns increment from the current selected altitude.
                if (this.isInitialized === false) {
                    if (this.publisher && typeof this.publisher.pub === 'function') {
                        this.publisher.pub('alt_select_is_initialized', true, true, true);
                    }
                    this.isInitialized = true;
                }
            };
        } catch (e) {
            console.error('WTG1000NxiEnhancements: installAltOuterKnobApproachSnap error', e);
        }
    }

    // =========================================================================
    // 17. ILS / LOC Automatic GPS-to-LOC (Nav-to-Nav) Transition Fix
    //     Garmin G1000 NXi Pilot's Guide (190-02177-00 Rev. A, pp. 352, 360-363)
    // =========================================================================

    let lastManualCdiSwitchMs = 0;

    function hydrateNavLlaFromSimVar(dir, index) {
        try {
            if (!dir || !dir.navLla || dir.navLla.get() !== null || typeof dir.navLla.onEventConsumed !== 'function') {
                return;
            }
            const llaUnit = (sdk.SimVarValueType && sdk.SimVarValueType.LLA) ? sdk.SimVarValueType.LLA : 'latlongalt';
            const lla = SimVar.GetSimVarValue('NAV VOR LATLONALT:' + index, llaUnit);
            if (lla && typeof lla === 'object' && typeof lla.lat === 'number' && typeof lla.long === 'number'
                && isFinite(lla.lat) && isFinite(lla.long) && (lla.lat !== 0 || lla.long !== 0)) {
                dir.navLla.onEventConsumed(lla);
            }
        } catch (e) {}
    }

    function hydrateNavDirectorConsumersFromSimVars(dir, index) {
        try {
            if (!dir || typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') {
                return;
            }
            const freq = Number(SimVar.GetSimVarValue('NAV ACTIVE FREQUENCY:' + index, sdk.SimVarValueType.MHz)) || 0;
            if (freq <= 0) {
                return;
            }
            if (dir.navFrequency && dir.navFrequency.get() === 0 && typeof dir.navFrequency.onEventConsumed === 'function') {
                dir.navFrequency.onEventConsumed(freq);
            }
            const sig = Number(SimVar.GetSimVarValue('NAV SIGNAL:' + index, sdk.SimVarValueType.Number)) || 0;
            if (dir.navSignal && dir.navSignal.get() === 0 && sig > 0 && typeof dir.navSignal.onEventConsumed === 'function') {
                dir.navSignal.onEventConsumed(sig);
            }
            const obs = Number(SimVar.GetSimVarValue('NAV OBS:' + index, sdk.SimVarValueType.Degree));
            if (dir.navObs && dir.navObs.get() === null && isFinite(obs) && typeof dir.navObs.onEventConsumed === 'function') {
                dir.navObs.onEventConsumed(obs);
            }
            const hasNav = !!SimVar.GetSimVarValue('NAV HAS NAV:' + index, sdk.SimVarValueType.Bool);
            if (dir.navHasNav && !dir.navHasNav.get() && hasNav && typeof dir.navHasNav.onEventConsumed === 'function') {
                dir.navHasNav.onEventConsumed(true);
            }
            const cdi = Number(SimVar.GetSimVarValue('NAV CDI:' + index, sdk.SimVarValueType.Number));
            if (dir.navCdi && dir.navCdi.get() === null && isFinite(cdi) && typeof dir.navCdi.onEventConsumed === 'function') {
                dir.navCdi.onEventConsumed(cdi);
            }
            const hasLoc = !!SimVar.GetSimVarValue('NAV HAS LOCALIZER:' + index, sdk.SimVarValueType.Bool);
            if (dir.navHasLoc && !dir.navHasLoc.get() && hasLoc && typeof dir.navHasLoc.onEventConsumed === 'function') {
                dir.navHasLoc.onEventConsumed(true);
            }
            const locDeg = Number(SimVar.GetSimVarValue('NAV LOCALIZER:' + index, sdk.SimVarValueType.Degree));
            if (dir.navLocCourse && dir.navLocCourse.get() === 0 && hasLoc && isFinite(locDeg) && typeof dir.navLocCourse.onEventConsumed === 'function') {
                dir.navLocCourse.onEventConsumed(locDeg * (Math.PI / 180));
            }
            const magVar = Number(SimVar.GetSimVarValue('NAV MAGVAR:' + index, sdk.SimVarValueType.Degree));
            if (dir.navMagVar && dir.navMagVar.get() === 0 && isFinite(magVar) && magVar !== 0 && typeof dir.navMagVar.onEventConsumed === 'function') {
                dir.navMagVar.onEventConsumed(magVar);
            }
            hydrateNavLlaFromSimVar(dir, index);
        } catch (e) {}
    }

    function hydrateGsDirectorConsumersFromSimVars(dir, index) {
        try {
            if (!dir || typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') {
                return;
            }
            const freq = Number(SimVar.GetSimVarValue('NAV ACTIVE FREQUENCY:' + index, sdk.SimVarValueType.MHz)) || 0;
            if (freq <= 0) {
                return;
            }
            if (dir.navFrequency && dir.navFrequency.get() === 0 && typeof dir.navFrequency.onEventConsumed === 'function') {
                dir.navFrequency.onEventConsumed(freq);
            }
            const sig = Number(SimVar.GetSimVarValue('NAV SIGNAL:' + index, sdk.SimVarValueType.Number)) || 0;
            if (dir.navSignal && dir.navSignal.get() === 0 && sig > 0 && typeof dir.navSignal.onEventConsumed === 'function') {
                dir.navSignal.onEventConsumed(sig);
            }
            const hasGs = !!SimVar.GetSimVarValue('NAV HAS GLIDE SLOPE:' + index, sdk.SimVarValueType.Bool);
            if (dir.navHasGs && !dir.navHasGs.get() && hasGs && typeof dir.navHasGs.onEventConsumed === 'function') {
                dir.navHasGs.onEventConsumed(true);
            }
            const gsAngle = Number(SimVar.GetSimVarValue('NAV RAW GLIDE SLOPE:' + index, sdk.SimVarValueType.Degree));
            if (dir.navGsAngle && dir.navGsAngle.get() === 0 && hasGs && isFinite(gsAngle) && gsAngle > 0 && typeof dir.navGsAngle.onEventConsumed === 'function') {
                dir.navGsAngle.onEventConsumed(gsAngle);
            }
            const gsErr = Number(SimVar.GetSimVarValue('NAV GLIDE SLOPE ERROR:' + index, sdk.SimVarValueType.Degree));
            if (dir.navGsError && (dir.navGsError.get() === null || dir.navGsError.get() === 0) && hasGs && sig > 0 && isFinite(gsErr) && typeof dir.navGsError.onEventConsumed === 'function') {
                dir.navGsError.onEventConsumed(gsErr);
            }
            hydrateNavLlaFromSimVar(dir, index);
        } catch (e) {}
    }

    function resolveApproachFinalCourseMag(seg, fafSegIdx, details, fallbackLat, fallbackLon) {
        try {
            const missedFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.MissedApproach) ? sdk.LegDefinitionFlags.MissedApproach : 2;
            const mapFlag = (sdk.FixTypeFlags && sdk.FixTypeFlags.MAP) ? sdk.FixTypeFlags.MAP : 4;
            const toMag = function (crsDeg, isTrue, lat, lon) {
                if (!isTrue) {
                    return crsDeg;
                }
                if (typeof MagVar !== 'undefined' && typeof MagVar.trueToMagnetic === 'function') {
                    return MagVar.trueToMagnetic(crsDeg, lat || 0, lon || 0);
                }
                return crsDeg;
            };

            let fafLeg = (seg && Array.isArray(seg.legs) && fafSegIdx >= 0 && fafSegIdx < seg.legs.length) ? seg.legs[fafSegIdx] : null;
            let mapLeg = null;
            if (seg && Array.isArray(seg.legs)) {
                const startIdx = fafSegIdx >= 0 ? fafSegIdx + 1 : 0;
                for (let i = startIdx; i < seg.legs.length; i++) {
                    const ld = seg.legs[i];
                    if (!ld || !ld.leg) continue;
                    if ((ld.flags & missedFlag) !== 0) break;
                    if (!mapLeg) {
                        mapLeg = ld;
                    }
                    const fixIcao = ld.leg.fixIcao ? String(ld.leg.fixIcao) : '';
                    if (((ld.leg.fixTypeFlags || 0) & mapFlag) !== 0 || fixIcao.charAt(0) === 'R') {
                        mapLeg = ld;
                        break;
                    }
                }
            }

            const refLat = (fafLeg && fafLeg.calculated && isFinite(fafLeg.calculated.endLat))
                ? fafLeg.calculated.endLat
                : ((details && details.runway && isFinite(details.runway.latitude)) ? details.runway.latitude : (fallbackLat || 0));
            const refLon = (fafLeg && fafLeg.calculated && isFinite(fafLeg.calculated.endLon))
                ? fafLeg.calculated.endLon
                : ((details && details.runway && isFinite(details.runway.longitude)) ? details.runway.longitude : (fallbackLon || 0));

            if (mapLeg && mapLeg.leg && typeof mapLeg.leg.course === 'number' && isFinite(mapLeg.leg.course) && mapLeg.leg.course > 0) {
                return toMag(mapLeg.leg.course, !!mapLeg.leg.trueDegrees, refLat, refLon);
            }
            if (fafLeg && fafLeg.leg && typeof fafLeg.leg.course === 'number' && isFinite(fafLeg.leg.course) && fafLeg.leg.course > 0) {
                return toMag(fafLeg.leg.course, !!fafLeg.leg.trueDegrees, refLat, refLon);
            }
            if (mapLeg && mapLeg.calculated && typeof mapLeg.calculated.initialDtk === 'number' && isFinite(mapLeg.calculated.initialDtk)) {
                return mapLeg.calculated.initialDtk;
            }
            if (fafLeg && fafLeg.calculated && typeof fafLeg.calculated.initialDtk === 'number' && isFinite(fafLeg.calculated.initialDtk)) {
                return fafLeg.calculated.initialDtk;
            }
            if (fafLeg && fafLeg.calculated && isFinite(fafLeg.calculated.endLat) && isFinite(fafLeg.calculated.endLon)
                && mapLeg && mapLeg.calculated && isFinite(mapLeg.calculated.endLat) && isFinite(mapLeg.calculated.endLon)
                && sdk.GeoPoint) {
                const p1 = new sdk.GeoPoint(fafLeg.calculated.endLat, fafLeg.calculated.endLon);
                const trueBrg = p1.bearingTo(mapLeg.calculated.endLat, mapLeg.calculated.endLon);
                if (typeof trueBrg === 'number' && isFinite(trueBrg)) {
                    return toMag(trueBrg, true, fafLeg.calculated.endLat, fafLeg.calculated.endLon);
                }
            }
            if (details && details.runway) {
                if (typeof details.runway.course === 'number' && isFinite(details.runway.course)) {
                    return toMag(details.runway.course, true, refLat, refLon);
                }
                if (typeof details.runway.direction === 'number' && details.runway.direction >= 1 && details.runway.direction <= 36) {
                    return details.runway.direction * 10;
                }
            }
        } catch (e) {}
        return null;
    }

    function wireAutopilotInstanceForNavToNav(ap) {
        try {
            if (!ap || ap.__wtg1000NavToNavWired) {
                return;
            }
            ap.__wtg1000NavToNavWired = true;

            const mgr = ap.navToNavManager;
            const mgr2 = ap.navToNavManagerToUse;
            if (!mgr || mgr.isNavToNavManager2 === true) {
                return;
            }
            mgr._wtAutopilot = ap;

            // Re-subscribe sourceChangeSub AFTER Autopilot.monitorEvents so apValues.cdiSource updates before transfer!
            if (mgr.sourceChangeSub && typeof mgr.sourceChangeSub.destroy === 'function') {
                mgr.sourceChangeSub.destroy();
            }
            const suffix = (sdk.CdiUtils && typeof sdk.CdiUtils.getEventBusTopicSuffix === 'function')
                ? sdk.CdiUtils.getEventBusTopicSuffix(ap.apValues.cdiId)
                : '';
            mgr.sourceChangeSub = ap.bus.getSubscriber().on('cdi_select' + suffix)
                .handle(function (e) {
                    mgr.handleNavToNavSourceChanged(e);
                }, !mgr.isSourceChanging);

            if (mgr2) {
                mgr2.getArmableNavRadioIndex = function () {
                    return mgr.canArmIndex > 0 ? mgr.canArmIndex : -1;
                };
                mgr2.getArmableVerticalMode = function () {
                    if (!mgr.canLocArm()) {
                        return sdk.APVerticalModes.NONE;
                    }
                    const apprType = mgr.approachDetails ? mgr.approachDetails.type : 0;
                    const AT = typeof ApproachType !== 'undefined' ? ApproachType : {};
                    const isIls = apprType === (AT.APPROACH_TYPE_ILS !== undefined ? AT.APPROACH_TYPE_ILS : 4);
                    const hasGs = mgr.canArmIndex >= 1
                        && typeof SimVar !== 'undefined'
                        && !!SimVar.GetSimVarValue('NAV HAS GLIDE SLOPE:' + mgr.canArmIndex, sdk.SimVarValueType.Bool);
                    return (isIls || hasGs) ? sdk.APVerticalModes.GS : sdk.APVerticalModes.NONE;
                };
                mgr2.isTransferInProgress = function () {
                    return !!(mgr.isSourceChanging || mgr._wtHoldGpssUntilLocCapture);
                };
                mgr2.onBeforeUpdate = function () {
                    if (typeof mgr._wtOnBeforeApUpdate === 'function') {
                        mgr._wtOnBeforeApUpdate();
                    }
                };
                mgr2.onAfterUpdate = function () {
                    if (typeof mgr._wtOnAfterApUpdate === 'function') {
                        mgr._wtOnAfterApUpdate();
                    }
                };
                if (ap.apValues) {
                    ap.apValues.navToNavArmableNavRadioIndex = mgr2.getArmableNavRadioIndex.bind(mgr2);
                    ap.apValues.navToNavArmableLateralMode = mgr2.getArmableLateralMode.bind(mgr2);
                    ap.apValues.navToNavArmableVerticalMode = mgr2.getArmableVerticalMode.bind(mgr2);
                    ap.apValues.navToNavTransferInProgress = mgr2.isTransferInProgress.bind(mgr2);
                }
            }

            if (typeof mgr.updateState === 'function') {
                mgr.updateState();
            }
        } catch (e) {}
    }

    function isWtg1000V2Runtime() {
        try {
            if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
                return Boolean(document.querySelector('script[src*="wtg1000v2" i]'));
            }
        } catch (e) {}
        return false;
    }

    function installIlsNavToNavFix(binder) {
        try {
            // 1. Track manual CDI switches (PFD CDI softkey / hardware GPS-NAV toggle / non-transfer cdi_src_set) + FMA telemetry on MFD
            if (binder && binder.bus) {
                const sub = binder.bus.getSubscriber();
                const getLiveN2NMgr = function () {
                    try {
                        const mfdEl = (typeof document !== 'undefined' && document.querySelector) ? document.querySelector('wtg1000-mfd') : null;
                        return mfdEl && mfdEl.autopilot && mfdEl.autopilot.navToNavManager ? mfdEl.autopilot.navToNavManager : null;
                    } catch (e) {
                        return null;
                    }
                };
                const markManualCdi = function () {
                    const mgr = getLiveN2NMgr();
                    if (mgr && mgr.isSourceChanging) {
                        return;
                    }
                    lastManualCdiSwitchMs = Date.now();
                    if (mgr) {
                        mgr._wtHoldGpssUntilLocCapture = false;
                    }
                };
                sub.on('cdi_src_switch').handle(markManualCdi);
                sub.on('cdi_src_gps_toggle').handle(markManualCdi);
                sub.on('cdi_src_set').handle(markManualCdi);

                if (isMfdContext) {
                    sub.on('fma_data').handle(function (fma) {
                        if (!fma) return;
                        safeSetSimVar('L:WTG1000_FMA_LAT', 'Number', Number(fma.lateralActive || 0));
                        safeSetSimVar('L:WTG1000_FMA_LAT_ARM', 'Number', Number(fma.lateralArmed || 0));
                        safeSetSimVar('L:WTG1000_FMA_VERT', 'Number', Number(fma.verticalActive || 0));
                        safeSetSimVar('L:WTG1000_FMA_VAPPR_ARM', 'Number', Number(fma.verticalApproachArmed || 0));
                        safeSetSimVar('L:WTG1000_FMA_LAT_FAIL', 'Number', fma.lateralModeFailed ? 1 : 0);
                    });
                    sub.on('cdi_select').handle(function (src) {
                        if (!src) return;
                        const code = src.type === sdk.NavSourceType.Gps ? 0 : Number(src.index || 1);
                        safeSetSimVar('L:WTG1000_CDI_SRC', 'Number', code);
                    });
                }
            }

            // Install stock AFCS, VNAV, Alerter, FMA, and Altimeter fixes on both MFD and PFD (and v1/v2 where applicable)
            installStockAfcsAndAlerterFixes(binder);

            // MSFS 2024 WTG1000v2 natively uses NavToNavManager2; leave v2 nav/gs directors and NavToNavManager2 untouched
            if (isWtg1000V2Runtime()) {
                return;
            }

            // 2. Patch APNavDirector, APBackCourseDirector, & APGSDirector so ConsumerValue 1-frame 0 MHz handoff & subscription races never drop LOC/BC/GS
            if (sdk.APNavDirector && sdk.APNavDirector.prototype && !sdk.APNavDirector.prototype.__wtg1000NavDirPatched) {
                const navProto = sdk.APNavDirector.prototype;
                navProto.__wtg1000NavDirPatched = true;
                const origNavOnCdi = navProto.onCdiSourceChanged;
                const origNavUpdateData = navProto.updateNavData;
                const origNavActivate = navProto.activate;
                const origNavUpdate = navProto.update;

                navProto.onCdiSourceChanged = function (source) {
                    origNavOnCdi.call(this, source);
                    if (source && source.type === sdk.NavSourceType.Nav && source.index >= 1 && source.index <= 4) {
                        hydrateNavDirectorConsumersFromSimVars(this, source.index);
                    }
                };
                navProto.updateNavData = function () {
                    if (this.navSource && this.navSource.type === sdk.NavSourceType.Nav && this.navSource.index >= 1 && this.navSource.index <= 4) {
                        if (this.navFrequency.get() === 0 || (!this.navHasLoc.get() && typeof SimVar !== 'undefined' && !!SimVar.GetSimVarValue('NAV HAS LOCALIZER:' + this.navSource.index, sdk.SimVarValueType.Bool))) {
                            hydrateNavDirectorConsumersFromSimVars(this, this.navSource.index);
                        }
                    }
                    return origNavUpdateData.call(this);
                };
                navProto.activate = function () {
                    if (this.forceNavSource === undefined && this.apValues && this.apValues.cdiSource) {
                        const curCdi = this.apValues.cdiSource.get();
                        if (curCdi && curCdi.type === sdk.NavSourceType.Nav
                            && (this.navSource.type !== curCdi.type || this.navSource.index !== curCdi.index)) {
                            this.onCdiSourceChanged(curCdi);
                        }
                    }
                    this.updateNavData();
                    origNavActivate.call(this);
                    if (this.activateNavData && this.navData && this.navData.frequency > 0 && this.activateNavData.frequency === 0) {
                        Object.assign(this.activateNavData.navSource, this.navData.navSource);
                        this.activateNavData.frequency = this.navData.frequency;
                    }
                };
                navProto.update = function () {
                    if (this.state === sdk.DirectorState.Active) {
                        this.updateNavData();
                        if (this.activateNavData && this.navData && this.navData.navSource.type === sdk.NavSourceType.Nav
                            && this.navData.navSource.index >= 1 && this.navData.frequency > 0) {
                            if (this.activateNavData.navSource.index === 0) {
                                Object.assign(this.activateNavData.navSource, this.navData.navSource);
                            }
                            if (this.activateNavData.navSource.index === this.navData.navSource.index
                                && (this.activateNavData.frequency === 0 || Math.abs(this.navData.frequency - this.activateNavData.frequency) < 0.005)) {
                                this.activateNavData.frequency = this.navData.frequency;
                            }
                        }
                    }
                    return origNavUpdate.call(this);
                };
            }

            // B7: Patch APBackCourseDirector for the same 1-frame ConsumerValue reset-to-0 race as APNavDirector
            if (sdk.APBackCourseDirector && sdk.APBackCourseDirector.prototype && !sdk.APBackCourseDirector.prototype.__wtg1000BcDirPatched) {
                const bcProto = sdk.APBackCourseDirector.prototype;
                bcProto.__wtg1000BcDirPatched = true;
                const origBcOnCdi = bcProto.onCdiSourceChanged;
                const origBcUpdateData = bcProto.updateNavData;
                const origBcArm = bcProto.arm;
                const origBcActivate = bcProto.activate;
                const origBcUpdate = bcProto.update;

                if (typeof origBcOnCdi === 'function') {
                    bcProto.onCdiSourceChanged = function (source) {
                        origBcOnCdi.call(this, source);
                        if (source && source.type === sdk.NavSourceType.Nav && source.index >= 1 && source.index <= 4) {
                            hydrateNavDirectorConsumersFromSimVars(this, source.index);
                        }
                    };
                }
                if (typeof origBcUpdateData === 'function') {
                    bcProto.updateNavData = function () {
                        if (this.navSource && this.navSource.type === sdk.NavSourceType.Nav && this.navSource.index >= 1 && this.navSource.index <= 4) {
                            if ((this.navFrequency && this.navFrequency.get() === 0)
                                || (this.navHasLoc && !this.navHasLoc.get() && typeof SimVar !== 'undefined' && !!SimVar.GetSimVarValue('NAV HAS LOCALIZER:' + this.navSource.index, sdk.SimVarValueType.Bool))) {
                                hydrateNavDirectorConsumersFromSimVars(this, this.navSource.index);
                            }
                        }
                        return origBcUpdateData.call(this);
                    };
                }
                if (typeof origBcArm === 'function') {
                    bcProto.arm = function () {
                        if (this.navSource && this.navSource.type === sdk.NavSourceType.Nav && this.navSource.index >= 1 && this.navSource.index <= 4) {
                            if (typeof this.updateNavData === 'function') {
                                this.updateNavData();
                            }
                        }
                        return origBcArm.call(this);
                    };
                }
                if (typeof origBcActivate === 'function') {
                    bcProto.activate = function () {
                        if (this.forceNavSource === undefined && this.apValues && this.apValues.cdiSource) {
                            const curCdi = this.apValues.cdiSource.get();
                            if (curCdi && curCdi.type === sdk.NavSourceType.Nav
                                && (this.navSource.type !== curCdi.type || this.navSource.index !== curCdi.index)) {
                                this.onCdiSourceChanged(curCdi);
                            }
                        }
                        if (typeof this.updateNavData === 'function') {
                            this.updateNavData();
                        }
                        origBcActivate.call(this);
                        if (this.activateNavData && this.navData && this.navData.frequency > 0 && this.activateNavData.frequency === 0) {
                            Object.assign(this.activateNavData.navSource, this.navData.navSource);
                            this.activateNavData.frequency = this.navData.frequency;
                        }
                    };
                }
                if (typeof origBcUpdate === 'function') {
                    bcProto.update = function () {
                        if (this.state === sdk.DirectorState.Active) {
                            if (typeof this.updateNavData === 'function') {
                                this.updateNavData();
                            }
                            if (this.activateNavData && this.navData && this.navData.navSource.type === sdk.NavSourceType.Nav
                                && this.navData.navSource.index >= 1 && this.navData.frequency > 0) {
                                if (this.activateNavData.navSource.index === 0) {
                                    Object.assign(this.activateNavData.navSource, this.navData.navSource);
                                }
                                if (this.activateNavData.navSource.index === this.navData.navSource.index
                                    && (this.activateNavData.frequency === 0 || Math.abs(this.navData.frequency - this.activateNavData.frequency) < 0.005)) {
                                    this.activateNavData.frequency = this.navData.frequency;
                                }
                            }
                        }
                        return origBcUpdate.call(this);
                    };
                }
            }

            if (sdk.APGSDirector && sdk.APGSDirector.prototype && !sdk.APGSDirector.prototype.__wtg1000GsDirPatched) {
                const gsProto = sdk.APGSDirector.prototype;
                gsProto.__wtg1000GsDirPatched = true;
                const origGsOnCdi = gsProto.onCdiSourceChanged;
                const origGsUpdateData = gsProto.updateNavData;
                const origGsActivate = gsProto.activate;
                const origGsUpdate = gsProto.update;

                gsProto.onCdiSourceChanged = function (source) {
                    origGsOnCdi.call(this, source);
                    if (source && source.type === sdk.NavSourceType.Nav && source.index >= 1 && source.index <= 4) {
                        hydrateGsDirectorConsumersFromSimVars(this, source.index);
                    }
                };
                gsProto.updateNavData = function () {
                    if (this.navSource && this.navSource.type === sdk.NavSourceType.Nav && this.navSource.index >= 1 && this.navSource.index <= 4) {
                        if (this.navFrequency.get() === 0
                            || (this.navLla && this.navLla.get() === null)
                            || (!this.navHasGs.get() && typeof SimVar !== 'undefined' && !!SimVar.GetSimVarValue('NAV HAS GLIDE SLOPE:' + this.navSource.index, sdk.SimVarValueType.Bool))) {
                            hydrateGsDirectorConsumersFromSimVars(this, this.navSource.index);
                        }
                    }
                    return origGsUpdateData.call(this);
                };
                gsProto.activate = function () {
                    if (this.forceNavSource === undefined && this.apValues && this.apValues.cdiSource) {
                        const curCdi = this.apValues.cdiSource.get();
                        if (curCdi && curCdi.type === sdk.NavSourceType.Nav
                            && (this.navSource.type !== curCdi.type || this.navSource.index !== curCdi.index)) {
                            this.onCdiSourceChanged(curCdi);
                        }
                    }
                    this.updateNavData();
                    origGsActivate.call(this);
                    if (this.activateNavData && this.navData && this.navData.frequency > 0 && this.activateNavData.frequency === 0) {
                        Object.assign(this.activateNavData.navSource, this.navData.navSource);
                        this.activateNavData.frequency = this.navData.frequency;
                    }
                };
                gsProto.update = function () {
                    if (this.state === sdk.DirectorState.Active) {
                        this.updateNavData();
                        if (this.activateNavData && this.navData && this.navData.navSource.type === sdk.NavSourceType.Nav
                            && this.navData.navSource.index >= 1 && this.navData.frequency > 0) {
                            if (this.activateNavData.navSource.index === 0) {
                                Object.assign(this.activateNavData.navSource, this.navData.navSource);
                            }
                            if (this.activateNavData.navSource.index === this.navData.navSource.index
                                && (this.activateNavData.frequency === 0 || Math.abs(this.navData.frequency - this.activateNavData.frequency) < 0.005)) {
                                this.activateNavData.frequency = this.navData.frequency;
                            }
                        }
                    }
                    return origGsUpdate.call(this);
                };
            }

            // 3. Patch GarminNavToNavManager prototype for reliable arming, auto-switching, and seamless LOC + GS transfer
            const garmin = window.garminsdk;
            if (garmin && garmin.GarminNavToNavManager && garmin.GarminNavToNavManager.prototype
                && !garmin.GarminNavToNavManager.prototype.__wtg1000N2NPatched) {
                const n2nProto = garmin.GarminNavToNavManager.prototype;
                n2nProto.__wtg1000N2NPatched = true;
                const origChangeSource = n2nProto.changeSource;

                if (typeof origChangeSource === 'function') {
                    n2nProto.changeSource = function () {
                        this._wtSourceChangeStartMs = Date.now();
                        this._wtSourceChangeTargetIndex = this.canArmIndex;
                        return origChangeSource.call(this);
                    };
                }

                n2nProto._wtSyncLiveRadioData = function () {
                    try {
                        if (typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') {
                            return;
                        }
                        const f1 = Number(SimVar.GetSimVarValue('NAV ACTIVE FREQUENCY:1', sdk.SimVarValueType.MHz)) || 0;
                        const f2 = Number(SimVar.GetSimVarValue('NAV ACTIVE FREQUENCY:2', sdk.SimVarValueType.MHz)) || 0;
                        if (f1 > 0) {
                            this.nav1Frequency = Math.round(f1 * 100) / 100;
                            const hasLoc1 = !!SimVar.GetSimVarValue('NAV HAS LOCALIZER:1', sdk.SimVarValueType.Bool);
                            const crsDeg1 = hasLoc1 ? Number(SimVar.GetSimVarValue('NAV LOCALIZER:1', sdk.SimVarValueType.Degree)) : NaN;
                            this.nav1Localizer = (hasLoc1 && isFinite(crsDeg1))
                                ? { isValid: true, course: crsDeg1 * (Math.PI / 180) }
                                : { isValid: false, course: 0 };
                            const hasSig1 = (Number(SimVar.GetSimVarValue('NAV SIGNAL:1', sdk.SimVarValueType.Number)) || 0) > 0;
                            const cdi1 = hasSig1 ? Number(SimVar.GetSimVarValue('NAV CDI:1', sdk.SimVarValueType.Number)) : NaN;
                            this.nav1Cdi = (hasSig1 && isFinite(cdi1)) ? { deviation: cdi1 } : { deviation: null };
                        } else {
                            // B7: Clear stale NAV1 state when radio fails / unpowered (f1 === 0)
                            this.nav1Frequency = 0;
                            this.nav1Localizer = { isValid: false, course: 0 };
                            this.nav1Cdi = { deviation: null };
                        }
                        if (f2 > 0) {
                            this.nav2Frequency = Math.round(f2 * 100) / 100;
                            const hasLoc2 = !!SimVar.GetSimVarValue('NAV HAS LOCALIZER:2', sdk.SimVarValueType.Bool);
                            const crsDeg2 = hasLoc2 ? Number(SimVar.GetSimVarValue('NAV LOCALIZER:2', sdk.SimVarValueType.Degree)) : NaN;
                            this.nav2Localizer = (hasLoc2 && isFinite(crsDeg2))
                                ? { isValid: true, course: crsDeg2 * (Math.PI / 180) }
                                : { isValid: false, course: 0 };
                            const hasSig2 = (Number(SimVar.GetSimVarValue('NAV SIGNAL:2', sdk.SimVarValueType.Number)) || 0) > 0;
                            const cdi2 = hasSig2 ? Number(SimVar.GetSimVarValue('NAV CDI:2', sdk.SimVarValueType.Number)) : NaN;
                            this.nav2Cdi = (hasSig2 && isFinite(cdi2)) ? { deviation: cdi2 } : { deviation: null };
                        } else {
                            // B7: Clear stale NAV2 state when radio fails / unpowered (f2 === 0)
                            this.nav2Frequency = 0;
                            this.nav2Localizer = { isValid: false, course: 0 };
                            this.nav2Cdi = { deviation: null };
                        }
                        const hdg = Number(SimVar.GetSimVarValue('PLANE HEADING DEGREES MAGNETIC', sdk.SimVarValueType.Degree));
                        if (isFinite(hdg)) {
                            this.currentHeading = hdg;
                        }
                        const pLat = Number(SimVar.GetSimVarValue('PLANE LATITUDE', 'degrees')) || 0;
                        const pLon = Number(SimVar.GetSimVarValue('PLANE LONGITUDE', 'degrees')) || 0;
                        if ((pLat !== 0 || pLon !== 0) && this.planePos && typeof this.planePos.set === 'function') {
                            this.planePos.set(pLat, pLon);
                        }
                        if (this.apValues && this.apValues.cdiSource) {
                            this.activeSource = this.apValues.cdiSource.get();
                        }
                    } catch (e) {}
                };

                n2nProto.updateState = function () {
                    this._wtSyncLiveRadioData();
                    const AT = typeof ApproachType !== 'undefined' ? ApproachType : {};
                    const tILS = AT.APPROACH_TYPE_ILS !== undefined ? AT.APPROACH_TYPE_ILS : 4;
                    const tLOC = AT.APPROACH_TYPE_LOCALIZER !== undefined ? AT.APPROACH_TYPE_LOCALIZER : 5;
                    const tSDF = AT.APPROACH_TYPE_SDF !== undefined ? AT.APPROACH_TYPE_SDF : 6;
                    const tLDA = AT.APPROACH_TYPE_LDA !== undefined ? AT.APPROACH_TYPE_LDA : 7;

                    const details = this.approachDetails;
                    const apprReady = !!(this.apValues.approachIsActive.get() || (details && details.isLoaded));
                    if (details && details.referenceFacility
                        && (details.type === tILS || details.type === tLOC || details.type === tLDA || details.type === tSDF)
                        && apprReady) {
                        const apprFreq = Math.round(details.referenceFacility.freqMHz * 100) / 100;
                        if (apprFreq > 107) {
                            if (Math.abs(apprFreq - this.nav1Frequency) < 0.005 && this.nav1Localizer && this.nav1Localizer.isValid) {
                                this.canArmIndex = 1;
                            } else if (Math.abs(apprFreq - this.nav2Frequency) < 0.005 && this.nav2Localizer && this.nav2Localizer.isValid) {
                                this.canArmIndex = 2;
                            } else {
                                this.canArmIndex = 0;
                            }
                        } else {
                            this.canArmIndex = 0;
                        }
                    } else {
                        this.canArmIndex = 0;
                    }
                };

                n2nProto._wtResolveExpectedFinalCourseMag = function () {
                    try {
                        const flightPlanner = (this.fms && typeof this.fms.get === 'function' && this.fms.get())
                            ? this.fms.get().flightPlanner
                            : this.flightPlanner;
                        let apprSeg = null;
                        let fafSegIdx = -1;
                        if (flightPlanner && typeof flightPlanner.hasActiveFlightPlan === 'function' && flightPlanner.hasActiveFlightPlan()) {
                            const plan = flightPlanner.getActiveFlightPlan();
                            if (plan && typeof plan.segmentsOfType === 'function') {
                                const missedFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.MissedApproach) ? sdk.LegDefinitionFlags.MissedApproach : 2;
                                const fafFlag = (sdk.FixTypeFlags && sdk.FixTypeFlags.FAF) ? sdk.FixTypeFlags.FAF : 8;
                                for (const s of plan.segmentsOfType(sdk.FlightPlanSegmentType.Approach)) {
                                    if (!s || !Array.isArray(s.legs) || s.legs.length === 0) continue;
                                    apprSeg = s;
                                    for (let i = 0; i < s.legs.length; i++) {
                                        const ld = s.legs[i];
                                        if (!ld || !ld.leg) continue;
                                        if ((ld.flags & missedFlag) !== 0) break;
                                        if ((ld.leg.fixTypeFlags & fafFlag) !== 0) {
                                            fafSegIdx = i;
                                            break;
                                        }
                                    }
                                    break;
                                }
                            }
                        }
                        const pLat = this.planePos ? this.planePos.lat : 0;
                        const pLon = this.planePos ? this.planePos.lon : 0;
                        return resolveApproachFinalCourseMag(apprSeg, fafSegIdx, this.approachDetails, pLat, pLon);
                    } catch (e) {
                        return null;
                    }
                };

                n2nProto.canLocActivate = function (expectedCourseMag) {
                    this._wtSyncLiveRadioData();
                    if (this.canArmIndex < 1) {
                        return false;
                    }
                    const cdi = this.canArmIndex === 1 ? this.nav1Cdi : this.nav2Cdi;
                    const loc = this.canArmIndex === 1 ? this.nav1Localizer : this.nav2Localizer;
                    // B2: Check typeof loc.course === 'number' && isFinite(loc.course) so 0 radians (Runway 36 / 000°) is valid!
                    if (cdi && cdi.deviation !== null && cdi.deviation !== undefined && Math.abs(cdi.deviation) < 120
                        && loc && loc.isValid && typeof loc.course === 'number' && isFinite(loc.course)) {
                        const dtk = loc.course * (180 / Math.PI);
                        // B1: Reject opposite-end same-frequency localizer (~180° off loaded approach final inbound course)
                        const refCourse = (typeof expectedCourseMag === 'number' && isFinite(expectedCourseMag))
                            ? expectedCourseMag
                            : this._wtResolveExpectedFinalCourseMag();
                        if (typeof refCourse === 'number' && isFinite(refCourse)) {
                            const crsDiff = Math.abs(sdk.NavMath.diffAngle(dtk, refCourse));
                            if (crsDiff > 35) {
                                return false;
                            }
                        }
                        const headingDiff = sdk.NavMath.diffAngle(this.currentHeading, dtk);
                        if (cdi.deviation > 0 && cdi.deviation < 65 && headingDiff < 0 && headingDiff > -90) {
                            return true;
                        }
                        if (cdi.deviation < 0 && cdi.deviation > -65 && headingDiff > 0 && headingDiff < 90) {
                            return true;
                        }
                        // Also capture when already established near centerline (e.g. crabbing into crosswind on GPSS)
                        if (Math.abs(cdi.deviation) < 65 && Math.abs(headingDiff) < 35) {
                            return true;
                        }
                    }
                    return false;
                };

                n2nProto.tryAutoSwitchSource = function () {
                    if (this.navToNavCompleted || this.isSourceChanging) {
                        return;
                    }
                    this.updateState();
                    if (this.canArmIndex <= 0) {
                        return;
                    }
                    const curSrc = (this.apValues && this.apValues.cdiSource) ? this.apValues.cdiSource.get() : this.activeSource;
                    if (!curSrc || curSrc.type !== sdk.NavSourceType.Gps) {
                        return;
                    }
                    const flightPlanner = (this.fms && typeof this.fms.get === 'function' && this.fms.get())
                        ? this.fms.get().flightPlanner
                        : this.flightPlanner;
                    if (!flightPlanner || !flightPlanner.hasActiveFlightPlan()) {
                        return;
                    }
                    const plan = flightPlanner.getActiveFlightPlan();
                    if (!plan || plan.length < 1) {
                        return;
                    }
                    const legIdx = (this.lnavTrackedLegIndex >= 0 && this.lnavTrackedLegIndex < plan.length)
                        ? this.lnavTrackedLegIndex
                        : plan.activeLateralLeg;
                    if (typeof legIdx !== 'number' || legIdx < 0 || legIdx >= plan.length) {
                        return;
                    }
                    const segIdx = plan.getSegmentIndex(legIdx);
                    const seg = segIdx >= 0 ? plan.getSegment(segIdx) : null;
                    if (!seg || seg.segmentType !== sdk.FlightPlanSegmentType.Approach) {
                        return;
                    }
                    const segLegIdx = legIdx - seg.offset;
                    const currentLeg = seg.legs[segLegIdx];
                    if (!currentLeg || !currentLeg.leg) {
                        return;
                    }
                    const missedFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.MissedApproach) ? sdk.LegDefinitionFlags.MissedApproach : 2;
                    if ((currentLeg.flags & missedFlag) !== 0) {
                        return;
                    }
                    const Lt = sdk.LegType || {};
                    if (isHoldLegType(currentLeg.leg.type) || currentLeg.leg.type === Lt.PI) {
                        return;
                    }
                    // B1: Locate FAF leg in Approach segment; require active leg to BE the FAF leg (or VTF final leg),
                    // never earlier IAF/IF transition legs and NEVER after passing FAF!
                    const fafFlag = (sdk.FixTypeFlags && sdk.FixTypeFlags.FAF) ? sdk.FixTypeFlags.FAF : 8;
                    const mapFlag = (sdk.FixTypeFlags && sdk.FixTypeFlags.MAP) ? sdk.FixTypeFlags.MAP : 4;
                    let fafSegIdx = -1;
                    for (let i = 0; i < seg.legs.length; i++) {
                        const ld = seg.legs[i];
                        if (!ld || !ld.leg) continue;
                        if ((ld.flags & missedFlag) !== 0) break;
                        if ((ld.leg.fixTypeFlags & fafFlag) !== 0) {
                            fafSegIdx = i;
                            break;
                        }
                    }
                    const isVtf = !!(this.approachDetails && this.approachDetails.isVtf);
                    if (fafSegIdx >= 0) {
                        if (segLegIdx !== fafSegIdx) {
                            return;
                        }
                    } else {
                        if (!isVtf) {
                            return;
                        }
                        for (let i = 0; i < segLegIdx; i++) {
                            const prev = seg.legs[i];
                            if (prev && prev.leg && ((prev.leg.fixTypeFlags & mapFlag) !== 0)) {
                                return;
                            }
                        }
                    }

                    const fafLeg = fafSegIdx >= 0 ? seg.legs[fafSegIdx] : null;
                    const refLeg = fafLeg || currentLeg;
                    let distToFafNm = 5;
                    if (refLeg.calculated && typeof refLeg.calculated.endLat === 'number' && typeof refLeg.calculated.endLon === 'number') {
                        if (this.planePos.lat === 0 && this.planePos.lon === 0 && typeof SimVar !== 'undefined') {
                            const pLat = Number(SimVar.GetSimVarValue('PLANE LATITUDE', 'degrees')) || 0;
                            const pLon = Number(SimVar.GetSimVarValue('PLANE LONGITUDE', 'degrees')) || 0;
                            if (pLat !== 0 || pLon !== 0) {
                                this.planePos.set(pLat, pLon);
                            }
                        }
                        if (this.planePos.lat !== 0 || this.planePos.lon !== 0) {
                            distToFafNm = sdk.UnitType.GA_RADIAN.convertTo(
                                this.planePos.distance(refLeg.calculated.endLat, refLeg.calculated.endLon),
                                sdk.UnitType.NMILE
                            );
                        }
                    }

                    const expectedCourseMag = resolveApproachFinalCourseMag(seg, fafSegIdx, this.approachDetails, this.planePos.lat, this.planePos.lon);
                    if (distToFafNm < 15 && this.canLocActivate(expectedCourseMag)) {
                        const ap = this._wtAutopilot;
                        this._wtPreSwitch = {
                            wasLocArmed: this.apValues.lateralArmed.get() === sdk.APLateralModes.LOC,
                            wasGpssActive: this.apValues.lateralActive.get() === sdk.APLateralModes.GPSS,
                            wasGpssArmed: this.apValues.lateralArmed.get() === sdk.APLateralModes.GPSS,
                            wasGsArmed: ap ? (ap.verticalApproachArmed === sdk.APVerticalModes.GS) : false,
                            targetIndex: this.canArmIndex,
                            timeMs: Date.now()
                        };
                        if (this.sourceChangeSub && typeof this.sourceChangeSub.resume === 'function') {
                            this.sourceChangeSub.resume();
                        }
                        this.changeSource();
                    }
                };

                n2nProto.handleNavToNavSourceChanged = function (e) {
                    if (!e || e.type !== sdk.NavSourceType.Nav || e.index !== this.canArmIndex) {
                        return;
                    }
                    if (!this.isSourceChanging && this.navToNavCompleted) {
                        return;
                    }
                    // Ensure apValues.cdiSource and AP directors are synced BEFORE activating LOC!
                    if (this._wtAutopilot) {
                        this._wtAutopilot.cdiSource = e;
                    }
                    if (this.apValues && this.apValues.cdiSource) {
                        const cur = this.apValues.cdiSource.get();
                        if (!cur || cur.type !== e.type || cur.index !== e.index) {
                            this.apValues.cdiSource.set(e);
                        }
                    }
                    this.activeSource = e;

                    const ap = this._wtAutopilot;
                    const locDir = ap && ap.lateralModes ? ap.lateralModes.get(sdk.APLateralModes.LOC) : null;
                    const gsDir = ap && ap.verticalModes ? ap.verticalModes.get(sdk.APVerticalModes.GS) : null;
                    if (locDir && typeof locDir.updateNavData === 'function') {
                        locDir.updateNavData();
                    }
                    if (gsDir && typeof gsDir.updateNavData === 'function') {
                        gsDir.updateNavData();
                    }

                    const pre = this._wtPreSwitch || {
                        wasLocArmed: this.apValues.lateralArmed.get() === sdk.APLateralModes.LOC,
                        wasGpssActive: this.apValues.lateralActive.get() === sdk.APLateralModes.GPSS,
                        wasGpssArmed: this.apValues.lateralArmed.get() === sdk.APLateralModes.GPSS,
                        wasGsArmed: ap ? (ap.verticalApproachArmed === sdk.APVerticalModes.GS) : false
                    };

                    this.navToNavCompleted = true;
                    this.isSourceChanging = false;
                    this._wtSourceChangeStartMs = 0;
                    this._wtSourceChangeTargetIndex = 0;
                    if (this.sourceChangeSub && typeof this.sourceChangeSub.pause === 'function') {
                        this.sourceChangeSub.pause();
                    }

                    if (pre.wasLocArmed) {
                        this._wtHoldGpssUntilLocCapture = false;
                        this.onTransferred();
                        // Keep GS armed if APR had armed GS prior to the GPS->LOC switch
                        if (pre.wasGsArmed && gsDir && gsDir.state === sdk.DirectorState.Inactive && typeof gsDir.arm === 'function') {
                            gsDir.arm();
                        }
                    } else if (pre.wasGpssActive && Date.now() - lastManualCdiSwitchMs > 1500) {
                        // Garmin Pilot's Guide p. 352: When auto-switching to LOC while GPS NAV mode is active (without APR),
                        // LOC arms automatically and GPS remains active until LOC captures (reverting to ROL if FAF is passed uncaptured).
                        const canCaptureNow = locDir && typeof locDir.canActivate === 'function'
                            ? locDir.canActivate(sdk.APLateralModes.LOC, this.apValues, locDir.navData)
                            : true;
                        if (canCaptureNow) {
                            this._wtHoldGpssUntilLocCapture = false;
                            this.onTransferred();
                        } else if (locDir && typeof locDir.arm === 'function') {
                            this._wtHoldGpssUntilLocCapture = true;
                            locDir.arm();
                        }
                    } else if (pre.wasGpssArmed && !pre.wasGpssActive && !pre.wasLocArmed) {
                        // B5: HDG (or ROL) active with GPSS armed (without APR) -> cleanly disarm GPSS and arm LOC
                        // so LNavDirector never trips lateralModeFailed or drops HDG to ROL on CDI switch!
                        this._wtHoldGpssUntilLocCapture = false;
                        const gpssDir = ap && ap.lateralModes ? ap.lateralModes.get(sdk.APLateralModes.GPSS) : null;
                        if (gpssDir && gpssDir.state === sdk.DirectorState.Armed && typeof gpssDir.deactivate === 'function') {
                            gpssDir.deactivate();
                        }
                        if (this.apValues && this.apValues.lateralArmed && this.apValues.lateralArmed.get() === sdk.APLateralModes.GPSS) {
                            this.apValues.lateralArmed.set(sdk.APLateralModes.NONE);
                        }
                        if (locDir && locDir.state === sdk.DirectorState.Inactive && typeof locDir.arm === 'function') {
                            locDir.arm();
                        }
                    }
                    safeSetSimVar('L:WTG1000_LAST_N2N_RESULT', 'Number', Number(this.apValues.lateralActive.get() || 0));
                };

                n2nProto._wtCheckSourceChangeTimeout = function () {
                    if (!this.isSourceChanging) {
                        return;
                    }
                    const elapsed = this._wtSourceChangeStartMs ? (Date.now() - this._wtSourceChangeStartMs) : 0;
                    const targetChanged = this._wtSourceChangeTargetIndex > 0 && this.canArmIndex !== this._wtSourceChangeTargetIndex;
                    if (elapsed > 2500 || this.canArmIndex <= 0 || targetChanged) {
                        this.isSourceChanging = false;
                        this._wtSourceChangeStartMs = 0;
                        this._wtSourceChangeTargetIndex = 0;
                        if (this.sourceChangeSub && typeof this.sourceChangeSub.pause === 'function') {
                            this.sourceChangeSub.pause();
                        }
                    }
                };

                n2nProto._wtOnBeforeApUpdate = function () {
                    // B3: Guard against permanent isSourceChanging latch
                    this._wtCheckSourceChangeTimeout();
                    // B4: If the pilot switched CDI back to GPS and LOC is actively armed on the scoreboard,
                    // honor a 5-second cooldown after manual CDI switches before resetting navToNavCompleted.
                    const now = Date.now();
                    if (this.navToNavCompleted && !this.isSourceChanging && this.apValues
                        && (now - lastManualCdiSwitchMs > 5000)) {
                        const curCdi = this.apValues.cdiSource ? this.apValues.cdiSource.get() : this.activeSource;
                        if (curCdi && curCdi.type === sdk.NavSourceType.Gps
                            && this.apValues.lateralArmed && this.apValues.lateralArmed.get() === sdk.APLateralModes.LOC) {
                            this.navToNavCompleted = false;
                        }
                    }
                    if (!this.navToNavCompleted && !this.isSourceChanging && (!this._wtLastPollMs || now - this._wtLastPollMs >= 250)) {
                        this._wtLastPollMs = now;
                        this.tryAutoSwitchSource();
                    }
                };

                n2nProto._wtOnAfterApUpdate = function () {
                    // B3: Guard against permanent isSourceChanging latch
                    this._wtCheckSourceChangeTimeout();
                    if (this.isSourceChanging && this.apValues && this.apValues.cdiSource) {
                        const cur = this.apValues.cdiSource.get();
                        if (cur && cur.type === sdk.NavSourceType.Nav && cur.index === this.canArmIndex) {
                            this.handleNavToNavSourceChanged(cur);
                        }
                    }
                    if (this._wtHoldGpssUntilLocCapture) {
                        const latAct = this.apValues.lateralActive.get();
                        const latArm = this.apValues.lateralArmed.get();
                        if (latAct === sdk.APLateralModes.LOC || latArm !== sdk.APLateralModes.LOC || (Date.now() - lastManualCdiSwitchMs < 1500)) {
                            this._wtHoldGpssUntilLocCapture = false;
                            return;
                        }
                        // B6: Release hold if aircraft sequenced past the FAF (even if a stepdown fix or non-RWY MAP follows),
                        // reached RWY, or entered missed approach -> GPSS reverts to ROL
                        try {
                            const fp = (this.fms && typeof this.fms.get === 'function' && this.fms.get())
                                ? this.fms.get().flightPlanner
                                : this.flightPlanner;
                            const plan = fp && fp.hasActiveFlightPlan() ? fp.getActiveFlightPlan() : null;
                            if (plan && plan.activeLateralLeg >= 0 && plan.activeLateralLeg < plan.length) {
                                const curLeg = plan.getLeg(plan.activeLateralLeg);
                                const missedFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.MissedApproach) ? sdk.LegDefinitionFlags.MissedApproach : 2;
                                const fafFlag = (sdk.FixTypeFlags && sdk.FixTypeFlags.FAF) ? sdk.FixTypeFlags.FAF : 8;
                                const fixIcao = (curLeg && curLeg.leg && curLeg.leg.fixIcao) ? String(curLeg.leg.fixIcao) : '';
                                const isRwy = (sdk.ICAO && typeof sdk.ICAO.getFacilityType === 'function' && sdk.FacilityType)
                                    ? (sdk.ICAO.getFacilityType(fixIcao) === sdk.FacilityType.RWY)
                                    : (fixIcao.charAt(0) === 'R');
                                let fafGlobalIndex = -1;
                                if (typeof plan.segmentsOfType === 'function') {
                                    for (const seg of plan.segmentsOfType(sdk.FlightPlanSegmentType.Approach)) {
                                        if (!seg || !Array.isArray(seg.legs)) continue;
                                        for (let i = 0; i < seg.legs.length; i++) {
                                            const ld = seg.legs[i];
                                            if (!ld || !ld.leg) continue;
                                            if ((ld.flags & missedFlag) !== 0) break;
                                            if ((ld.leg.fixTypeFlags & fafFlag) !== 0) {
                                                fafGlobalIndex = seg.offset + i;
                                                break;
                                            }
                                        }
                                        if (fafGlobalIndex >= 0) break;
                                    }
                                }
                                if ((curLeg.flags & missedFlag) !== 0 || isRwy || (fafGlobalIndex >= 0 && plan.activeLateralLeg > fafGlobalIndex)) {
                                    this._wtHoldGpssUntilLocCapture = false;
                                }
                            }
                        } catch (e) {}
                    }
                };
            }

            // 4. Hook Autopilot prototype + live MFD Autopilot instance so pre-constructed & newly-constructed instances are wired
            if (sdk.Autopilot && sdk.Autopilot.prototype && !sdk.Autopilot.prototype.__wtg1000ApHooked) {
                const apProto = sdk.Autopilot.prototype;
                apProto.__wtg1000ApHooked = true;
                const origApUpdate = apProto.update;
                const origApApproachPressed = apProto.approachPressed;
                apProto.update = function () {
                    if (!this.__wtg1000NavToNavWired) {
                        wireAutopilotInstanceForNavToNav(this);
                    }
                    return origApUpdate.call(this);
                };
                if (typeof origApApproachPressed === 'function') {
                    apProto.approachPressed = function (set) {
                        if (!this.__wtg1000NavToNavWired) {
                            wireAutopilotInstanceForNavToNav(this);
                        }
                        return origApApproachPressed.call(this, set);
                    };
                }
            }
            if (garmin && garmin.GarminAutopilot && garmin.GarminAutopilot.prototype && !garmin.GarminAutopilot.prototype.__wtg1000GarminApHooked) {
                const gApProto = garmin.GarminAutopilot.prototype;
                gApProto.__wtg1000GarminApHooked = true;
                const origGarminApprPressed = gApProto.approachPressed;
                if (typeof origGarminApprPressed === 'function') {
                    gApProto.approachPressed = function (set) {
                        if (!this.__wtg1000NavToNavWired) {
                            wireAutopilotInstanceForNavToNav(this);
                        }
                        // B4: Only clear navToNavCompleted when actually arming APR, NEVER when turning APR off!
                        const isAprCurrentlyOn = !!(this.isApproachModeOn && typeof this.isApproachModeOn.get === 'function' && this.isApproachModeOn.get());
                        const isArmingApr = set === true || (set === undefined && !isAprCurrentlyOn);
                        if (this.navToNavManager && typeof this.navToNavManager.updateState === 'function') {
                            const curCdi = this.apValues && this.apValues.cdiSource ? this.apValues.cdiSource.get() : null;
                            if (isArmingApr && curCdi && curCdi.type === sdk.NavSourceType.Gps && !this.navToNavManager.isSourceChanging) {
                                this.navToNavManager.navToNavCompleted = false;
                            }
                            this.navToNavManager.updateState();
                        }
                        return origGarminApprPressed.call(this, set);
                    };
                }
            }

            try {
                if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
                    const mfdEl = document.querySelector('wtg1000-mfd');
                    if (mfdEl && mfdEl.autopilot) {
                        wireAutopilotInstanceForNavToNav(mfdEl.autopilot);
                    }
                }
            } catch (e) {}
        } catch (e) {
            console.error('WTG1000NxiEnhancements: installIlsNavToNavFix error', e);
        }
    }

    // =========================================================================
    // 17b. Stock AFCS, VNAV, Altitude Alerter, FMA, and Altimeter Bug Fixes
    //      Applies cleanly on both MFD and PFD (WTG1000 v1 & v2 compatible)
    // =========================================================================

    function installStockAfcsAndAlerterFixes(binder) {
        const garmin = window.garminsdk;
        const mfdMod = window.g1000nximfd;
        const pfdMod = window.g1000nxipfd;

        // B2: Ensure stock GarminNavToNavManager.prototype.canLocActivate handles 0 rad (Runway 36 / 000°) on both v1 & v2 runtimes
        try {
            if (garmin && garmin.GarminNavToNavManager && garmin.GarminNavToNavManager.prototype
                && !garmin.GarminNavToNavManager.prototype.__wtg1000ZeroRadPatched) {
                const n2nV2Proto = garmin.GarminNavToNavManager.prototype;
                n2nV2Proto.__wtg1000ZeroRadPatched = true;
                const origV2CanLocActivate = n2nV2Proto.canLocActivate;
                if (typeof origV2CanLocActivate === 'function') {
                    n2nV2Proto.canLocActivate = function () {
                        if (origV2CanLocActivate.call(this)) {
                            return true;
                        }
                        if (this.canArmIndex < 1) {
                            return false;
                        }
                        const cdi = this.canArmIndex === 1 ? this.nav1Cdi : this.nav2Cdi;
                        const loc = this.canArmIndex === 1 ? this.nav1Localizer : this.nav2Localizer;
                        if (cdi && cdi.deviation !== null && cdi.deviation !== undefined && Math.abs(cdi.deviation) < 127
                            && loc && loc.isValid && typeof loc.course === 'number' && isFinite(loc.course) && loc.course === 0) {
                            const headingDiff = sdk.NavMath.diffAngle(this.currentHeading, 0);
                            if (cdi.deviation > 0 && cdi.deviation < 65 && headingDiff < 0 && headingDiff > -90) {
                                return true;
                            }
                            if (cdi.deviation < 0 && cdi.deviation > -65 && headingDiff > 0 && headingDiff < 90) {
                                return true;
                            }
                            if (Math.abs(cdi.deviation) < 35 && Math.abs(headingDiff) < 20) {
                                return true;
                            }
                        }
                        return false;
                    };
                }
            }
        } catch (e) {}

        // S1: G1000Autopilot.prototype.onAfterUpdate -> also update approach & NAV mode state when no external AP installed
        try {
            const g1000ApClasses = [];
            if (mfdMod && mfdMod.G1000Autopilot && mfdMod.G1000Autopilot.prototype) {
                g1000ApClasses.push(mfdMod.G1000Autopilot);
            }
            if (pfdMod && pfdMod.G1000Autopilot && pfdMod.G1000Autopilot.prototype && g1000ApClasses.indexOf(pfdMod.G1000Autopilot) < 0) {
                g1000ApClasses.push(pfdMod.G1000Autopilot);
            }
            for (let i = 0; i < g1000ApClasses.length; i++) {
                const proto = g1000ApClasses[i].prototype;
                if (proto.__wtg1000S1Patched || typeof proto.onAfterUpdate !== 'function') {
                    continue;
                }
                proto.__wtg1000S1Patched = true;
                const origOnAfterUpdate = proto.onAfterUpdate;
                proto.onAfterUpdate = function () {
                    const extInstalled = !!(this.externalAutopilotInstalled
                        && typeof this.externalAutopilotInstalled.get === 'function'
                        && this.externalAutopilotInstalled.get());
                    if (!extInstalled) {
                        if (typeof this.updateApproachModeState === 'function') {
                            this.updateApproachModeState();
                        }
                        if (typeof this.updateNavModeState === 'function') {
                            this.updateNavModeState();
                        }
                    }
                    return origOnAfterUpdate.call(this);
                };
            }
        } catch (e) {}

        // S2 & S7: APAltCapDirector — require direction alignment on activation (S2) & deactivate if Selected Alt changes during capture (S7)
        try {
            if (sdk.APAltCapDirector) {
                // S2 (static default shouldActivate)
                if (typeof sdk.APAltCapDirector.shouldActivate === 'function' && !sdk.APAltCapDirector.__wtg1000S2StaticPatched) {
                    sdk.APAltCapDirector.__wtg1000S2StaticPatched = true;
                    const origStaticShouldAct = sdk.APAltCapDirector.shouldActivate;
                    sdk.APAltCapDirector.shouldActivate = function (vs, targetAltitude, currentAltitude) {
                        if (isFinite(vs) && isFinite(targetAltitude) && isFinite(currentAltitude)
                            && Math.abs(targetAltitude - currentAltitude) > 25
                            && (targetAltitude - currentAltitude) * vs < -50) {
                            return false;
                        }
                        return origStaticShouldAct.call(this, vs, targetAltitude, currentAltitude);
                    };
                }
                const altCapProto = sdk.APAltCapDirector.prototype;
                if (altCapProto && !altCapProto.__wtg1000S2S7Patched) {
                    altCapProto.__wtg1000S2S7Patched = true;
                    // S2 (prototype shouldActivate if defined on a runtime/subclass)
                    if (typeof altCapProto.shouldActivate === 'function') {
                        const origProtoShouldAct = altCapProto.shouldActivate;
                        altCapProto.shouldActivate = function (vs, targetAltitude, currentAltitude) {
                            if (isFinite(vs) && isFinite(targetAltitude) && isFinite(currentAltitude)
                                && Math.abs(targetAltitude - currentAltitude) > 25
                                && (targetAltitude - currentAltitude) * vs < -50) {
                                return false;
                            }
                            return origProtoShouldAct.call(this, vs, targetAltitude, currentAltitude);
                        };
                    }
                    // S2 (tryActivate guard — also covers pre-constructed instances & custom options.shouldActivate)
                    const origTryActivate = altCapProto.tryActivate;
                    if (typeof origTryActivate === 'function') {
                        altCapProto.tryActivate = function () {
                            const target = this.apValues && this.apValues.selectedAltitude ? this.apValues.selectedAltitude.get() : NaN;
                            const vs = (typeof SimVar !== 'undefined' && typeof SimVar.GetSimVarValue === 'function')
                                ? Number(SimVar.GetSimVarValue('VERTICAL SPEED', sdk.SimVarValueType.FPM))
                                : 0;
                            const current = (typeof SimVar !== 'undefined' && typeof SimVar.GetSimVarValue === 'function')
                                ? Number(SimVar.GetSimVarValue('INDICATED ALTITUDE', sdk.SimVarValueType.Feet))
                                : NaN;
                            if (isFinite(target) && isFinite(current) && isFinite(vs)
                                && Math.abs(target - current) > 25
                                && (target - current) * vs < -50) {
                                return;
                            }
                            return origTryActivate.call(this);
                        };
                    }
                    // S7: Track captured selected altitude; deactivate capture if pilot dials Selected Altitude away
                    const origAltCapActivate = altCapProto.activate;
                    if (typeof origAltCapActivate === 'function') {
                        altCapProto.activate = function (vs, alt) {
                            this._wtCapturedSelectedAlt = (this.apValues && this.apValues.selectedAltitude)
                                ? this.apValues.selectedAltitude.get()
                                : NaN;
                            return origAltCapActivate.call(this, vs, alt);
                        };
                    }
                    const origAltCapDeactivate = altCapProto.deactivate;
                    if (typeof origAltCapDeactivate === 'function') {
                        altCapProto.deactivate = function (captured) {
                            this._wtCapturedSelectedAlt = NaN;
                            return origAltCapDeactivate.call(this, captured);
                        };
                    }
                    const origAltCapUpdate = altCapProto.update;
                    if (typeof origAltCapUpdate === 'function') {
                        altCapProto.update = function () {
                            if (this.state === sdk.DirectorState.Active && this.apValues && this.apValues.selectedAltitude) {
                                const curSelAlt = this.apValues.selectedAltitude.get();
                                if (!isFinite(this._wtCapturedSelectedAlt)) {
                                    this._wtCapturedSelectedAlt = curSelAlt;
                                } else if (isFinite(curSelAlt) && Math.abs(curSelAlt - this._wtCapturedSelectedAlt) >= 1) {
                                    this.deactivate(false);
                                    return;
                                }
                            }
                            return origAltCapUpdate.call(this);
                        };
                    }
                }
            }
        } catch (e) {}

        // S3: PFD AltitudeAlertController — auto-arm airborne/off-approach, hand-flying 200-ft deviation, >1010-ft reset
        try {
            if (pfdMod && pfdMod.AltitudeAlertController && pfdMod.AltitudeAlertController.prototype
                && !pfdMod.AltitudeAlertController.prototype.__wtg1000S3Patched) {
                const aacProto = pfdMod.AltitudeAlertController.prototype;
                const origUpdateAlerter = aacProto.updateAltitudeAlerter;
                if (typeof origUpdateAlerter === 'function') {
                    aacProto.__wtg1000S3Patched = true;
                    const AAS = pfdMod.AltAlertState || {
                        DISABLED: 0, ARMED: 1, WITHIN_1000: 2, WITHIN_200: 3, CAPTURED: 4, DEVIATION_200: 5
                    };
                    aacProto.updateAltitudeAlerter = function () {
                        if (this.isOnGround || this.approachActive || isNaN(this.selectedAltitude)) {
                            this.alerterState.set(AAS.DISABLED);
                            return;
                        }
                        let state = this.alerterState.get();
                        // Re-arm automatically after takeoff or go-around without requiring ALT knob turn
                        if (state === AAS.DISABLED) {
                            this.targetAltitude = this.selectedAltitude;
                            this.alerterState.set(AAS.ARMED);
                            state = AAS.ARMED;
                        }
                        if (state === AAS.ARMED) {
                            this.targetAltitude = this.selectedAltitude;
                        }
                        const deltaAlt = Math.abs(this.targetAltitude - this.altitude);
                        // Reset WITHIN_1000 back to ARMED if aircraft moves > 1010 ft away from target
                        if (state === AAS.WITHIN_1000 && this.targetAltitude == this.selectedAltitude && deltaAlt > 1010) {
                            this.alerterState.set(AAS.ARMED);
                            return;
                        }
                        // Trigger DEVIATION_200 from CAPTURED even when hand-flying (!this.altitudeLocked)
                        if (state === AAS.CAPTURED && this.targetAltitude == this.selectedAltitude && deltaAlt > 210) {
                            this.alerterState.set(AAS.DEVIATION_200);
                            return;
                        }
                        return origUpdateAlerter.call(this);
                    };
                }
            }
        } catch (e) {}

        // S4 & S9: GarminVNavComputer & GarminVNavManager2 — sync L:XMLVAR_VNAVButtonValue=0 on inactive/failed VNAV (S4)
        //          and fix inverted activePathConstraint.isPathEnd non-PATH ALTV re-arm bug (S9)
        try {
            const vnavActiveState = (sdk.VNavState && sdk.VNavState.Enabled_Active !== undefined) ? sdk.VNavState.Enabled_Active : 2;
            if (garmin && garmin.GarminVNavComputer && garmin.GarminVNavComputer.prototype
                && !garmin.GarminVNavComputer.prototype.__wtg1000S4S9Patched) {
                const vnavProto = garmin.GarminVNavComputer.prototype;
                vnavProto.__wtg1000S4S9Patched = true;
                const origVnavTryAct = vnavProto.tryActivate;
                const origVnavTryDeact = vnavProto.tryDeactivate;
                const origVnavSetState = vnavProto.setState;
                const origTrackDescent = vnavProto.trackDescent;
                const origActivateAltCap = vnavProto.activateAltCap;

                if (typeof origVnavTryAct === 'function') {
                    vnavProto.tryActivate = function () {
                        const res = origVnavTryAct.call(this);
                        if (this.state !== vnavActiveState) {
                            safeSetSimVar('L:XMLVAR_VNAVButtonValue', 'Bool', 0);
                        }
                        return res;
                    };
                }
                if (typeof origVnavTryDeact === 'function') {
                    vnavProto.tryDeactivate = function () {
                        const res = origVnavTryDeact.call(this);
                        if (this.state !== vnavActiveState) {
                            safeSetSimVar('L:XMLVAR_VNAVButtonValue', 'Bool', 0);
                        }
                        return res;
                    };
                }
                if (typeof origVnavSetState === 'function') {
                    vnavProto.setState = function (vnavState) {
                        const res = origVnavSetState.call(this, vnavState);
                        if (this.state !== vnavActiveState) {
                            safeSetSimVar('L:XMLVAR_VNAVButtonValue', 'Bool', 0);
                        }
                        return res;
                    };
                }
                // S9: Fix inverted activePathConstraint?.isPathEnd in non-PATH branch of trackDescent
                if (typeof origTrackDescent === 'function' && typeof origActivateAltCap === 'function') {
                    vnavProto.trackDescent = function (dt, verticalPlan, lateralPlan, todBodDetails, activeConstraintIndex, activePathConstraintIndex) {
                        const isNonPath = !(this.pathMode && typeof this.pathMode.get === 'function'
                            && sdk.VNavPathMode && this.pathMode.get() === sdk.VNavPathMode.PathActive);
                        if (isNonPath) {
                            const activePathConstraint = (verticalPlan && Array.isArray(verticalPlan.constraints) && activePathConstraintIndex >= 0)
                                ? verticalPlan.constraints[activePathConstraintIndex]
                                : undefined;
                            this._wtNonPathTrackActive = true;
                            this._wtNonPathConstraint = activePathConstraint;
                        }
                        try {
                            return origTrackDescent.call(this, dt, verticalPlan, lateralPlan, todBodDetails, activeConstraintIndex, activePathConstraintIndex);
                        } finally {
                            this._wtNonPathTrackActive = false;
                            this._wtNonPathConstraint = undefined;
                        }
                    };
                    vnavProto.activateAltCap = function (altitude, flightPhase, pathRearmIndex) {
                        if (this._wtNonPathTrackActive) {
                            const c = this._wtNonPathConstraint;
                            flightPhase = (c && !c.isPathEnd && sdk.VerticalFlightPhase)
                                ? sdk.VerticalFlightPhase.Descent
                                : undefined;
                        }
                        return origActivateAltCap.call(this, altitude, flightPhase, pathRearmIndex);
                    };
                }
            }
            if (garmin && garmin.GarminVNavManager2 && garmin.GarminVNavManager2.prototype
                && !garmin.GarminVNavManager2.prototype.__wtg1000S4Patched) {
                const vm2Proto = garmin.GarminVNavManager2.prototype;
                vm2Proto.__wtg1000S4Patched = true;
                const origVm2TryAct = vm2Proto.tryActivate;
                const origVm2TryDeact = vm2Proto.tryDeactivate;
                if (typeof origVm2TryAct === 'function') {
                    vm2Proto.tryActivate = function () {
                        const res = origVm2TryAct.call(this);
                        const compState = this.vnavComputer ? this.vnavComputer.state : this.state;
                        if (compState !== vnavActiveState) {
                            safeSetSimVar('L:XMLVAR_VNAVButtonValue', 'Bool', 0);
                        }
                        return res;
                    };
                }
                if (typeof origVm2TryDeact === 'function') {
                    vm2Proto.tryDeactivate = function () {
                        const res = origVm2TryDeact.call(this);
                        safeSetSimVar('L:XMLVAR_VNAVButtonValue', 'Bool', 0);
                        return res;
                    };
                }
            }
        } catch (e) {}

        // S5: LNavDirector — deactivate on invalid guidance when Active; prevent tryActivate & disarm when Armed without GPS/guidance
        try {
            if (sdk.LNavDirector && sdk.LNavDirector.prototype && !sdk.LNavDirector.prototype.__wtg1000LnavDirPatched) {
                const lnavDirProto = sdk.LNavDirector.prototype;
                lnavDirProto.__wtg1000LnavDirPatched = true;
                const origLnavDirUpdate = lnavDirProto.update;
                const origLnavDirTryActivate = lnavDirProto.tryActivate;

                if (typeof origLnavDirTryActivate === 'function') {
                    lnavDirProto.tryActivate = function () {
                        if (!this.canArm) {
                            return;
                        }
                        const cdi = this.apValues && this.apValues.cdiSource ? this.apValues.cdiSource.get() : null;
                        if (cdi && cdi.type !== sdk.NavSourceType.Gps) {
                            return;
                        }
                        return origLnavDirTryActivate.call(this);
                    };
                }
                if (typeof origLnavDirUpdate === 'function') {
                    lnavDirProto.update = function () {
                        origLnavDirUpdate.call(this);
                        if (this.canArm) {
                            this._wtHadValidGuidance = true;
                        }
                        if (this.obsModule && typeof this.obsModule.isActive === 'function' && this.obsModule.isActive()) {
                            return;
                        }
                        const cdi = this.apValues && this.apValues.cdiSource ? this.apValues.cdiSource.get() : null;
                        const inXfer = !!(this.apValues && this.apValues.navToNavTransferInProgress && this.apValues.navToNavTransferInProgress());
                        if (this.state === sdk.DirectorState.Active) {
                            if (cdi && cdi.type !== sdk.NavSourceType.Gps && !inXfer) {
                                this.deactivate();
                                return;
                            }
                            if (!this.canArm) {
                                // Only skip if a synthetic uncalculated leg (without flightPath array) was manually activated before guidance ever ran
                                let isUncalcSynthetic = false;
                                if (!this._wtHadValidGuidance && this.flightPlanner && typeof this.flightPlanner.hasActiveFlightPlan === 'function' && this.flightPlanner.hasActiveFlightPlan()) {
                                    const p = this.flightPlanner.getActiveFlightPlan();
                                    const leg = p && typeof p.tryGetLeg === 'function' ? p.tryGetLeg(p.activeLateralLeg) : null;
                                    isUncalcSynthetic = !!(leg && leg.calculated && !Array.isArray(leg.calculated.flightPath));
                                }
                                if (!isUncalcSynthetic) {
                                    this.deactivate();
                                }
                            }
                        } else if (this.state === sdk.DirectorState.Armed) {
                            if (cdi && cdi.type !== sdk.NavSourceType.Gps && !inXfer) {
                                this.deactivate();
                                if (this.apValues && this.apValues.lateralArmed && this.apValues.lateralArmed.get() === sdk.APLateralModes.GPSS) {
                                    this.apValues.lateralArmed.set(sdk.APLateralModes.NONE);
                                }
                            }
                        }
                    };
                }
            }
        } catch (e) {}

        // S6: TO/GA lateral/vertical disarm — clear previously armed lateralArmed, verticalArmed, and verticalApproachArmed (leaving ALTS intact)
        try {
            if (sdk.Autopilot && sdk.Autopilot.prototype && !sdk.Autopilot.prototype.__wtg1000S6TogaPatched) {
                const apProto = sdk.Autopilot.prototype;
                apProto.__wtg1000S6TogaPatched = true;
                const origTogaPressed = apProto.togaPressed;
                if (typeof origTogaPressed === 'function') {
                    apProto.togaPressed = function () {
                        const prevVert = this.apValues && this.apValues.verticalActive ? this.apValues.verticalActive.get() : null;
                        const prevLat = this.apValues && this.apValues.lateralActive ? this.apValues.lateralActive.get() : null;
                        const wasToGa = prevVert === sdk.APVerticalModes.TO || prevVert === sdk.APVerticalModes.GA
                            || prevLat === sdk.APLateralModes.TO || prevLat === sdk.APLateralModes.GA;
                        const res = origTogaPressed.call(this);
                        if (!wasToGa) {
                            const nowVert = this.apValues && this.apValues.verticalActive ? this.apValues.verticalActive.get() : null;
                            const nowLat = this.apValues && this.apValues.lateralActive ? this.apValues.lateralActive.get() : null;
                            const engagedToGa = nowVert === sdk.APVerticalModes.TO || nowVert === sdk.APVerticalModes.GA
                                || nowLat === sdk.APLateralModes.TO || nowLat === sdk.APLateralModes.GA;
                            if (engagedToGa) {
                                // Clear armed lateral mode (e.g., LOC / GPSS / VOR / BC)
                                const latArm = this.apValues && this.apValues.lateralArmed ? this.apValues.lateralArmed.get() : sdk.APLateralModes.NONE;
                                if (latArm !== sdk.APLateralModes.NONE) {
                                    const latArmDir = this.lateralModes && this.lateralModes.get(latArm);
                                    if (latArmDir && latArmDir.state === sdk.DirectorState.Armed && typeof latArmDir.deactivate === 'function') {
                                        latArmDir.deactivate();
                                    }
                                    if (typeof this.setLateralArmed === 'function') {
                                        this.setLateralArmed(sdk.APLateralModes.NONE);
                                    } else if (this.apValues && this.apValues.lateralArmed) {
                                        this.apValues.lateralArmed.set(sdk.APLateralModes.NONE);
                                    }
                                }
                                // Clear armed vertical mode (e.g., VPTH / PATH), leaving ALTS (verticalAltitudeArmed / altCapArmed) intact
                                const vertArm = this.apValues && this.apValues.verticalArmed ? this.apValues.verticalArmed.get() : sdk.APVerticalModes.NONE;
                                if (vertArm !== sdk.APVerticalModes.NONE && vertArm !== sdk.APVerticalModes.CAP) {
                                    const vertArmDir = this.verticalModes && this.verticalModes.get(vertArm);
                                    if (vertArmDir && vertArmDir.state === sdk.DirectorState.Armed && typeof vertArmDir.deactivate === 'function') {
                                        vertArmDir.deactivate();
                                    }
                                    if (typeof this.setVerticalArmed === 'function') {
                                        this.setVerticalArmed(sdk.APVerticalModes.NONE);
                                    } else if (this.apValues && this.apValues.verticalArmed) {
                                        this.apValues.verticalArmed.set(sdk.APVerticalModes.NONE);
                                    }
                                }
                                // Clear armed vertical approach mode (GS / GP)
                                if (this.verticalApproachArmed !== undefined && this.verticalApproachArmed !== sdk.APVerticalModes.NONE) {
                                    const vApprDir = this.verticalModes && this.verticalModes.get(this.verticalApproachArmed);
                                    if (vApprDir && vApprDir.state === sdk.DirectorState.Armed && typeof vApprDir.deactivate === 'function') {
                                        vApprDir.deactivate();
                                    }
                                    this.verticalApproachArmed = sdk.APVerticalModes.NONE;
                                    if (this.apValues && this.apValues.verticalApproachArmed && typeof this.apValues.verticalApproachArmed.set === 'function') {
                                        this.apValues.verticalApproachArmed.set(sdk.APVerticalModes.NONE);
                                    }
                                }
                            }
                        }
                        return res;
                    };
                }
            }
        } catch (e) {}

        // S8: APVSDirector.prototype.activate — round initialized selectedVerticalSpeed to nearest 100 FPM
        try {
            if (sdk.APVSDirector && sdk.APVSDirector.prototype && !sdk.APVSDirector.prototype.__wtg1000S8VsPatched) {
                const vsProto = sdk.APVSDirector.prototype;
                vsProto.__wtg1000S8VsPatched = true;
                const origVsActivate = vsProto.activate;
                if (typeof origVsActivate === 'function') {
                    vsProto.activate = function () {
                        if (this.vsIncrement === undefined || this.vsIncrement === null || this.vsIncrement <= 1) {
                            this.vsIncrement = 100;
                        }
                        return origVsActivate.call(this);
                    };
                }
            }
        } catch (e) {}

        // S10d: APGSDirector — early return after deactivate() on !canRemainActive, guard trackGlideslope(), null default for navGsError
        try {
            if (sdk.APGSDirector && sdk.APGSDirector.prototype && !sdk.APGSDirector.prototype.__wtg1000GsSafeGuardPatched) {
                const gsProto = sdk.APGSDirector.prototype;
                gsProto.__wtg1000GsSafeGuardPatched = true;
                const origGsOnCdiSafe = gsProto.onCdiSourceChanged;
                const origGsUpdateSafe = gsProto.update;
                const origGsTrackSafe = gsProto.trackGlideslope;

                if (typeof origGsOnCdiSafe === 'function') {
                    gsProto.onCdiSourceChanged = function (source) {
                        origGsOnCdiSafe.call(this, source);
                        if (source && source.type === sdk.NavSourceType.Nav && source.index >= 1 && source.index <= 4
                            && this.navGsError && typeof this.navGsError.setConsumerWithDefault === 'function'
                            && this.bus && typeof this.bus.getSubscriber === 'function') {
                            // Use null default instead of 0 so uninitialized nav_gs_error never mimics dead-center glideslope
                            this.navGsError.setConsumerWithDefault(this.bus.getSubscriber().on('nav_gs_error_' + source.index), null);
                        }
                    };
                }
                if (typeof origGsTrackSafe === 'function') {
                    gsProto.trackGlideslope = function () {
                        if (this.state !== sdk.DirectorState.Active) {
                            return;
                        }
                        return origGsTrackSafe.call(this);
                    };
                }
                if (typeof origGsUpdateSafe === 'function') {
                    gsProto.update = function () {
                        if (this.state === sdk.DirectorState.Active) {
                            if (typeof this.updateNavData === 'function') {
                                this.updateNavData();
                            }
                            if (typeof this.canRemainActive === 'function'
                                && !this.canRemainActive(this.apValues, this.navData, this.activateNavData)) {
                                this.deactivate();
                                return;
                            }
                        }
                        return origGsUpdateSafe.call(this);
                    };
                }
            }
        } catch (e) {}

        // S10e: APPitchDirector.prototype.onKeyIntercepted — ignore AP_PITCH_REF_INC_UP/DN unless Active
        try {
            if (sdk.APPitchDirector && sdk.APPitchDirector.prototype && !sdk.APPitchDirector.prototype.__wtg1000S10PitchPatched) {
                const pitchProto = sdk.APPitchDirector.prototype;
                pitchProto.__wtg1000S10PitchPatched = true;
                const origPitchKey = pitchProto.onKeyIntercepted;
                if (typeof origPitchKey === 'function') {
                    pitchProto.onKeyIntercepted = function (k) {
                        if (this.state !== sdk.DirectorState.Active) {
                            return;
                        }
                        return origPitchKey.call(this, k);
                    };
                }
            }
            // Also protect any pre-constructed pitchDirector whose key_intercept handler was already bound
            if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
                const mfdEl = document.querySelector('wtg1000-mfd');
                const pitchDir = mfdEl && mfdEl.autopilot && mfdEl.autopilot.directors && mfdEl.autopilot.directors.pitchDirector;
                if (pitchDir && typeof pitchDir.setPitch === 'function' && !pitchDir.__wtg1000SetPitchGuarded) {
                    pitchDir.__wtg1000SetPitchGuarded = true;
                    const origSetPitch = pitchDir.setPitch;
                    pitchDir.setPitch = function (pitch) {
                        if (this.state !== sdk.DirectorState.Active) {
                            return;
                        }
                        return origSetPitch.call(this, pitch);
                    };
                }
            }
        } catch (e) {}

        // S10a & S10c (C10/C12): PFD Fma — 0° -> 360° bearing, empty string instead of 'ALT' during PATH w/ NONE, refresh onVNavUpdate
        try {
            if (pfdMod && pfdMod.Fma && pfdMod.Fma.prototype && !pfdMod.Fma.prototype.__wtg1000S10FmaPatched) {
                const fmaProto = pfdMod.Fma.prototype;
                fmaProto.__wtg1000S10FmaPatched = true;

                const patchFmaBearing = function (inst) {
                    if (!inst || inst._wtBearingPatched || !inst.bearingSubject) {
                        return;
                    }
                    inst._wtBearingPatched = true;
                    if (typeof inst.bearingSubject.computeFn === 'function') {
                        inst.bearingSubject.computeFn = function (v) {
                            if (inst.planActive && typeof v === 'number' && isFinite(v) && v >= 0) {
                                const rounded = Math.round(v) % 360;
                                const display = rounded === 0 ? 360 : rounded;
                                return String(display).padStart(3, '0');
                            }
                            return '_ _ _';
                        };
                        if (typeof inst.bearingSubject.getRaw === 'function') {
                            inst.bearingSubject.value = inst.bearingSubject.computeFn(inst.bearingSubject.getRaw());
                            if (typeof inst.bearingSubject.notify === 'function') {
                                inst.bearingSubject.notify();
                            }
                        }
                    }
                };

                const origFmaRender = fmaProto.render;
                if (typeof origFmaRender === 'function') {
                    fmaProto.render = function () {
                        patchFmaBearing(this);
                        return origFmaRender.call(this);
                    };
                }
                const origFmaAfterRender = fmaProto.onAfterRender;
                if (typeof origFmaAfterRender === 'function') {
                    fmaProto.onAfterRender = function () {
                        patchFmaBearing(this);
                        return origFmaAfterRender.call(this);
                    };
                }
                const origGetVertArmedStr = fmaProto.getVerticalArmedString;
                if (typeof origGetVertArmedStr === 'function') {
                    fmaProto.getVerticalArmedString = function (v) {
                        if (this.autopilotModes
                            && (this.autopilotModes.altitideCaptureArmed || this.autopilotModes.verticalActive === sdk.APVerticalModes.PATH)) {
                            const alt = this.autopilotModes.verticalAltitudeArmed;
                            if (alt === sdk.APAltitudeModes.ALTS) {
                                return 'ALTS';
                            }
                            if (alt === sdk.APAltitudeModes.ALTV) {
                                return 'ALTV';
                            }
                            if (alt === sdk.APAltitudeModes.NONE) {
                                return '';
                            }
                        }
                        return origGetVertArmedStr.call(this, v);
                    };
                }
                const origOnVNavUpdate = fmaProto.onVNavUpdate;
                if (typeof origOnVNavUpdate === 'function') {
                    fmaProto.onVNavUpdate = function (mode, type, approachMode) {
                        const res = origOnVNavUpdate.call(this, mode, type, approachMode);
                        if (this.flightDirectorOn && this.verticalArmedSubject && typeof this.verticalArmedSubject.set === 'function'
                            && this.autopilotModes) {
                            this.verticalArmedSubject.set(this.getVerticalArmedString(this.autopilotModes.verticalArmed));
                        }
                        return res;
                    };
                }
            }
        } catch (e) {}

        // S10b (C12): PFD Altimeter — preserve minus sign on Selected Altitude for -1..-99 ft (-050 instead of 050)
        try {
            if (pfdMod && pfdMod.Altimeter && pfdMod.Altimeter.prototype && !pfdMod.Altimeter.prototype.__wtg1000S10AltMinusPatched) {
                const altimeterProto = pfdMod.Altimeter.prototype;
                const origUpdateSelAlt = altimeterProto.updateSelectedAltitude;
                if (typeof origUpdateSelAlt === 'function') {
                    altimeterProto.__wtg1000S10AltMinusPatched = true;
                    altimeterProto.updateSelectedAltitude = function () {
                        const res = origUpdateSelAlt.call(this);
                        if (this.isSelectedAltitudeSet && this.controller
                            && typeof this.controller.selectedAltitude === 'number'
                            && this.controller.selectedAltitude < 0 && this.controller.selectedAltitude > -100
                            && this.selectedAltitudeHundredsSubject
                            && typeof this.selectedAltitudeHundredsSubject.set === 'function') {
                            this.selectedAltitudeHundredsSubject.set('-0');
                        }
                        return res;
                    };
                }
            }
        } catch (e) {}

        // N1/N3/N4: Fix stock NavProcessor & NavIndicatorController stale out-of-range LOC/VOR CDI & GS display
        //   - N1: switchCdiSrc / initCdi skipped publishToFrom(VorToFrom.OFF=0) because `if (src.toFrom)` is falsy for 0,
        //         leaving stale TO(1) + deviation=0 (false centered green LOC needle!) when switching GPS -> out-of-range NAV1.
        //   - N3: onLocalizerCourse never published `{ isValid: false }` when hasLocalizer dropped to false.
        //   - N4: onGlideslopeDeviation skipped publishing `{ isValid: false }` when glideslopeAngle dropped to 0, leaving a
        //         frozen green glideslope diamond instead of NO GS when out of range.
        try {
            if (sdk.NavProcessor && sdk.NavProcessor.prototype && !sdk.NavProcessor.prototype.__wtg1000NavSignalValidPatched) {
                const npProto = sdk.NavProcessor.prototype;
                npProto.__wtg1000NavSignalValidPatched = true;

                const publishAccurateNavState = function (proc) {
                    try {
                        if (!proc || !proc.navSources || !proc.publisher) return;
                        const src = proc.navSources[proc.cdiSourceIdx];
                        if (!src || !src.srcId || src.srcId.type !== sdk.NavSourceType.Nav) return;
                        const idx = src.srcId.index;
                        if (idx !== 1 && idx !== 2) return;
                        let sig = typeof src._signal === 'number' ? src._signal : 0;
                        let hasNav = !!src._valid;
                        let liveToFrom = (src.toFrom !== null && src.toFrom !== undefined) ? Number(src.toFrom) : 0;
                        let hasLoc = !!src.hasLocalizer;
                        let hasGs = !!src.hasGlideslope;
                        if (typeof SimVar !== 'undefined' && typeof SimVar.GetSimVarValue === 'function') {
                            const svSig = Number(SimVar.GetSimVarValue('NAV SIGNAL:' + idx, sdk.SimVarValueType.Number));
                            if (isFinite(svSig)) sig = svSig;
                            hasNav = !!SimVar.GetSimVarValue('NAV HAS NAV:' + idx, sdk.SimVarValueType.Bool);
                            const svTf = Number(SimVar.GetSimVarValue('NAV TOFROM:' + idx, 'Enum'));
                            if (isFinite(svTf)) liveToFrom = svTf;
                            hasLoc = !!SimVar.GetSimVarValue('NAV HAS LOCALIZER:' + idx, sdk.SimVarValueType.Bool);
                            hasGs = !!SimVar.GetSimVarValue('NAV HAS GLIDE SLOPE:' + idx, sdk.SimVarValueType.Bool);
                        }
                        const effectiveToFrom = (sig > 0 && hasNav && liveToFrom > 0) ? liveToFrom : 0;
                        if (typeof proc.publisher.publishToFrom === 'function') {
                            proc.publisher.publishToFrom(effectiveToFrom, src.srcId);
                        }
                        if (src.obs === 0 && typeof proc.publisher.publishObsHeading === 'function') {
                            proc.publisher.publishObsHeading(0, src.srcId);
                        }
                        if ((!hasLoc || sig <= 0 || !hasNav) && typeof proc.publisher.publishLocalizer === 'function') {
                            proc.publisher.publishLocalizer({ isValid: false, course: -1, source: src.srcId }, src.srcId);
                        }
                        if ((!hasGs || sig <= 0 || !hasNav) && typeof proc.publisher.publishGlideslope === 'function') {
                            proc.publisher.publishGlideslope({ isValid: false, deviation: 0, gsAngle: 0, source: src.srcId }, src.srcId);
                        }
                    } catch (e) {}
                };

                const origSwitchCdi = npProto.switchCdiSrc;
                if (typeof origSwitchCdi === 'function') {
                    npProto.switchCdiSrc = function (index) {
                        const res = origSwitchCdi.call(this, index);
                        publishAccurateNavState(this);
                        return res;
                    };
                }
                const origInitCdi = npProto.initCdi;
                if (typeof origInitCdi === 'function') {
                    npProto.initCdi = function (retryIfFailed) {
                        const res = origInitCdi.call(this, retryIfFailed);
                        publishAccurateNavState(this);
                        return res;
                    };
                }
                const origOnLocCrs = npProto.onLocalizerCourse;
                if (typeof origOnLocCrs === 'function') {
                    npProto.onLocalizerCourse = function (course, source) {
                        const res = origOnLocCrs.call(this, course, source);
                        if (this.navSources && this.publisher && typeof this.publisher.publishLocalizer === 'function') {
                            for (let i = 0; i < this.navSources.length; i++) {
                                const ns = this.navSources[i];
                                if (ns && ns.srcId == source && !ns.hasLocalizer) {
                                    this.publisher.publishLocalizer({ isValid: false, course: -1, source: source }, source);
                                }
                            }
                        }
                        return res;
                    };
                }
                const origOnGsDev = npProto.onGlideslopeDeviation;
                if (typeof origOnGsDev === 'function') {
                    npProto.onGlideslopeDeviation = function (deviation, source) {
                        const res = origOnGsDev.call(this, deviation, source);
                        if (this.navSources && this.publisher && typeof this.publisher.publishGlideslope === 'function') {
                            for (let i = 0; i < this.navSources.length; i++) {
                                const ns = this.navSources[i];
                                if (ns && ns.srcId == source && !ns.hasGlideslope) {
                                    this.publisher.publishGlideslope({ isValid: false, deviation: 0, gsAngle: 0, source: source }, source);
                                }
                            }
                        }
                        return res;
                    };
                }
            }
        } catch (e) {}

        // Defense-in-depth on PFD/MFD-Rev NavIndicatorController: never display a centered NAV1/NAV2 CDI or GS when out of range
        // Also covers Carenado/3rd-party G1000 where backplane.init() binds NavProcessor callbacks before plugins load.
        try {
            if (garmin && garmin.NavIndicatorController && garmin.NavIndicatorController.prototype
                && !garmin.NavIndicatorController.prototype.__wtg1000NavSignalGuardPatched) {
                const nicProto = garmin.NavIndicatorController.prototype;
                nicProto.__wtg1000NavSignalGuardPatched = true;

                const sanitizeActiveNavState = function (nic) {
                    try {
                        if (!nic || !Array.isArray(nic.navStates)) return false;
                        const st = nic.navStates[nic.activeSourceIndex];
                        if (!st || !st.source || st.source.type !== sdk.NavSourceType.Nav) return false;
                        const idx = st.source.index;
                        if (idx !== 1 && idx !== 2) return false;
                        if (typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') return false;
                        const sig = Number(SimVar.GetSimVarValue('NAV SIGNAL:' + idx, sdk.SimVarValueType.Number)) || 0;
                        const hasNav = !!SimVar.GetSimVarValue('NAV HAS NAV:' + idx, sdk.SimVarValueType.Bool);
                        const hasLoc = !!SimVar.GetSimVarValue('NAV HAS LOCALIZER:' + idx, sdk.SimVarValueType.Bool);
                        const hasGs = !!SimVar.GetSimVarValue('NAV HAS GLIDE SLOPE:' + idx, sdk.SimVarValueType.Bool);
                        const liveToFrom = Number(SimVar.GetSimVarValue('NAV TOFROM:' + idx, 'Enum')) || 0;
                        let changed = false;
                        if (sig <= 0 || !hasNav || liveToFrom === 0) {
                            if (st.toFrom !== 0) { st.toFrom = 0; changed = true; }
                            if (st.hasLocalizer) { st.hasLocalizer = false; changed = true; }
                            if (st.hasGlideslope) { st.hasGlideslope = false; changed = true; }
                        } else {
                            if (st.toFrom !== liveToFrom) { st.toFrom = liveToFrom; changed = true; }
                            if (st.hasLocalizer !== hasLoc) { st.hasLocalizer = hasLoc; changed = true; }
                            if (st.hasGlideslope !== hasGs) {
                                st.hasGlideslope = hasGs;
                                changed = true;
                                if (hasGs) {
                                    const gsErr = Number(SimVar.GetSimVarValue('NAV GLIDE SLOPE ERROR:' + idx, 'degrees'));
                                    if (isFinite(gsErr)) {
                                        st.gsDeviation = gsErr;
                                    }
                                }
                            }
                        }
                        if (!changed && nic.vdi && nic.vdi.noStr && typeof nic.vdi.noStr.get === 'function' && st.isLocalizer) {
                            const showingNoGs = nic.vdi.noStr.get() === 'NO';
                            if (showingNoGs === Boolean(st.hasGlideslope)) {
                                changed = true;
                            }
                        }
                        return changed;
                    } catch (e) {
                        return false;
                    }
                };

                const attachLiveNavSignalWatcher = function (nic) {
                    try {
                        if (!nic || nic.__wtg1000NavSignalWatched) return;
                        nic.__wtg1000NavSignalWatched = true;
                        const onLiveNavSignalChange = function () {
                            if (nic.__wtg1000NavSignalRefreshing) return;
                            const changed = sanitizeActiveNavState(nic);
                            if (changed) {
                                nic.__wtg1000NavSignalRefreshing = true;
                                try {
                                    if (typeof nic.updateComponentsDisplay === 'function') {
                                        nic.updateComponentsDisplay();
                                    } else if (typeof nic.updateComponentsData === 'function') {
                                        nic.updateComponentsData();
                                    }
                                    if (typeof nic.updateVNavDisplayMode === 'function') {
                                        nic.updateVNavDisplayMode();
                                    } else if (nic.vdi && typeof nic.vdi.updateSourceSensitivity === 'function') {
                                        nic.vdi.updateSourceSensitivity();
                                    }
                                    if (nic.vdi && typeof nic.vdi.updateDeviation === 'function') {
                                        nic.vdi.updateDeviation();
                                    }
                                } catch (e) {}
                                nic.__wtg1000NavSignalRefreshing = false;
                            }
                        };
                        if (nic.bus && typeof nic.bus.getSubscriber === 'function') {
                            const sub = nic.bus.getSubscriber();
                            [
                                'nav_signal_1', 'nav_signal_2',
                                'nav_has_nav_1', 'nav_has_nav_2',
                                'nav_to_from_1', 'nav_to_from_2',
                                'nav_localizer_1', 'nav_localizer_2',
                                'nav_glideslope_1', 'nav_glideslope_2'
                            ].forEach(function (topic) {
                                try { sub.on(topic).handle(onLiveNavSignalChange); } catch (e) {}
                            });
                        }
                        if (typeof setInterval === 'function') {
                            const tid = setInterval(onLiveNavSignalChange, 500);
                            if (tid && typeof tid.unref === 'function') {
                                tid.unref();
                            }
                        }
                    } catch (e) {}
                };

                const refreshVdiAfterNavStateChange = function (nic) {
                    if (!nic || nic.__wtg1000NavSignalRefreshing) return;
                    nic.__wtg1000NavSignalRefreshing = true;
                    try {
                        if (typeof nic.updateVNavDisplayMode === 'function') {
                            nic.updateVNavDisplayMode();
                        } else if (nic.vdi && typeof nic.vdi.updateSourceSensitivity === 'function') {
                            nic.vdi.updateSourceSensitivity();
                        }
                        if (nic.vdi && typeof nic.vdi.updateDeviation === 'function') {
                            nic.vdi.updateDeviation();
                        }
                    } catch (e) {}
                    nic.__wtg1000NavSignalRefreshing = false;
                };

                const origUpdateCdi = nicProto.updateSensitivity;
                if (typeof origUpdateCdi === 'function') {
                    nicProto.updateSensitivity = function (updatedSource) {
                        attachLiveNavSignalWatcher(this);
                        const changed = sanitizeActiveNavState(this);
                        const res = origUpdateCdi.call(this, updatedSource);
                        if (changed) {
                            refreshVdiAfterNavStateChange(this);
                        }
                        return res;
                    };
                }
                const origUpdateDisplay = nicProto.updateComponentsDisplay;
                if (typeof origUpdateDisplay === 'function') {
                    nicProto.updateComponentsDisplay = function (updatedSource) {
                        attachLiveNavSignalWatcher(this);
                        const changed = sanitizeActiveNavState(this);
                        const res = origUpdateDisplay.call(this, updatedSource);
                        if (changed) {
                            refreshVdiAfterNavStateChange(this);
                        }
                        return res;
                    };
                }
                const origUpdateData = nicProto.updateComponentsData;
                if (typeof origUpdateData === 'function') {
                    nicProto.updateComponentsData = function (updatedSource) {
                        attachLiveNavSignalWatcher(this);
                        const changed = sanitizeActiveNavState(this);
                        const res = origUpdateData.call(this, updatedSource);
                        if (changed) {
                            refreshVdiAfterNavStateChange(this);
                        }
                        return res;
                    };
                }
                const origUpdateVnav = nicProto.updateVNavDisplayMode;
                if (typeof origUpdateVnav === 'function') {
                    nicProto.updateVNavDisplayMode = function () {
                        attachLiveNavSignalWatcher(this);
                        sanitizeActiveNavState(this);
                        return origUpdateVnav.call(this);
                    };
                }
            }
        } catch (e) {}
    }

    // =========================================================================
    // 9. Garmin G1000 NXi Avionics Failure & Annunciation Engine (190-02177-00 Rev. A)
    // =========================================================================

    const FAIL_LRU_BIT = {
        COM1:      1 << 0,   // 1
        COM2:      1 << 1,   // 2
        GDC1:      1 << 2,   // 4       Air Data Computer (IAS, ALT, VSI, TAS, OAT)
        GDL69:     1 << 3,   // 8       SiriusXM Datalink
        GDU1:      1 << 4,   // 16      PFD1 Display Unit (blanks PFD1, COM1/NAV1 invalid; operator activates DISPLAY BACKUP for Reversionary)
        GDU2:      1 << 5,   // 32      MFD1 Display Unit (blanks MFD1, COM2/NAV2 invalid; operator activates DISPLAY BACKUP for Reversionary)
        GEA1:      1 << 6,   // 64      Engine/Airframe Unit (EIS Red Xs)
        GIA1:      1 << 7,   // 128     Integrated Avionics #1 (cascades to COM1, NAV1, GS1, GPS1, AFCS)
        GIA2:      1 << 8,   // 256     Integrated Avionics #2 (cascades to COM2, NAV2, GS2, GPS2, AFCS)
        GMA1:      1 << 9,   // 512     Audio Panel (Fail-Safe to COM1 only)
        GMU1:      1 << 10,  // 1024    Magnetometer (Heading Red X ONLY; Attitude stays valid!)
        GPS1:      1 << 11,  // 2048    GPS/WAAS Receiver #1
        GPS2:      1 << 12,  // 4096    GPS/WAAS Receiver #2
        GRS1:      1 << 13,  // 8192    AHRS Attitude & Heading Reference System
        GS1:       1 << 14,  // 16384   Glideslope Receiver #1
        GS2:       1 << 15,  // 32768   Glideslope Receiver #2
        GSA_PTCH:  1 << 16,  // 65536   GFC 700 Pitch Servo
        GSA_ROLL:  1 << 17,  // 131072  GFC 700 Roll Servo
        GSA_PTRIM: 1 << 18,  // 262144  GFC 700 Pitch Trim Servo
        GTS800:    1 << 19,  // 524288  TAS Traffic System
        GTX1:      1 << 20   // 1048576 Transponder (XPDR FAIL Red X)
    };

    const FAIL_EXTRA_BIT = {
        WAAS:           1 << 0,   // 1     SBAS/WAAS Lost (3D NAV; APR DWNGRADE on LPV/LP+V/LNAV+V)
        RAIM:           1 << 1,   // 2     RAIM / GPS Loss of Integrity (GPS LOI)
        NAV1:           1 << 2,   // 4     VHF NAV1/LOC1 Receiver Failed (Red X on NAV1 only)
        NAV2:           1 << 3,   // 8     VHF NAV2/LOC2 Receiver Failed (Red X on NAV2 only)
        OAT:            1 << 4,   // 16    OAT Probe Failed (Red X on OAT & TAS only)
        ADC_IAS:        1 << 5,   // 32    ADC Airspeed Channel Failed (Red X on IAS & TAS)
        ADC_ALT:        1 << 6,   // 64    ADC Altitude/VS Channel Failed (Red X on ALT & VSI)
        AHRS_ALIGN:     1 << 7,   // 128   AHRS Aligning ('AHRS ALIGN: Keep Wings Level' + HDG Red X)
        DISPLAY_BACKUP: 1 << 8,   // 256   Manual Red DISPLAY BACKUP Button Active (Reversionary Mode)
        COM1_PTT:       1 << 9,   // 512   COM1 Stuck Mic (30s PTT timeout / COM1 PTT alert)
        COM2_PTT:       1 << 10,  // 1024  COM2 Stuck Mic
        AFCS_PFT:       1 << 11,  // 2048  GFC 700 Pre-Flight Test Fail (Red 'PFT')
        TAWS_FAIL:      1 << 12,  // 4096  TAWS/Terrain System Fault ('TAWS FAIL')
        PITOT_BLOCKED:  1 << 13,  // 8192  Insidious Pitot Ram+Drain Blockage (No Red X; IAS acts like altimeter)
        STATIC_BLOCKED: 1 << 14   // 16384 Insidious Static Port Blockage (No Red X; ALT frozen, VSI=0, IAS error)
    };

    const failureRuntime = {
        installed: false,
        isPfd: false,
        isMfd: false,
        bus: null,
        fms: null,
        cdiIsGps: true,
        cdiNavIndex: 1,
        cdiScaleLabel: 'ENR',
        brg1SourceType: -1, // 0=NAV, 1=GPS, -1=OFF
        brg1SourceIndex: 1,
        brg2SourceType: -1,
        brg2SourceIndex: 1,
        rawIasKts: 0,
        rawTasKts: 0,
        rawIndAltFt: 0,
        rawPressAltFt: 0,
        pitotLocked: false,
        pitotLockIasKts: 0,
        pitotLockPressAltFt: 0,
        staticLocked: false,
        staticLockIndAltFt: 0,
        staticLockPressAltFt: 0,
        dataIntegrityModules: [],
        lastBusStates: {
            adc: 'On',
            adc1: 'On',
            ahrs: 'On',
            mag: 'On',
            gia1: 'On',
            gia2: 'On',
            gea1: 'On',
            xpdr: 'On'
        },
        hasEverAppliedFailure: false,
        lastTelemetrySimVars: {},
        pollTickCount: 0,
        cachedSlowVars: null,
        wasGmu1Fail: false,
        gmu1RecoveryGuardUntilMs: 0,
        realMfdPowerOn: null,
        everSawAvionicsBus2On: false,
        pfdRevSyncTimer: null,
        wasGpsLoi: false,
        gpsIntegOkUntilMs: 0,
        activeAlertKeys: {},
        lastStateSig: '',
        applyingBusGuard: false,
        extGia1State: 'On',
        extGia2State: 'On',
        binder: null,
        pfdReversionaryActive: false,
        mfdReversionaryActive: false,
        mfdRevLoading: false,
        mfdRevMounted: false,
        mfdRevPendingUntilMenuInit: false,
        mfdRevRetryAfterMs: 0,
        mfdRevCallbacks: [],
        mfdRevPfdMod: null,
        mfdRevViewService: null,
        mfdRevHorizonRef: null,
        mfdRevMapInsetRef: null,
        mfdRevHsiRef: null,
        mfdRevBipRef: null,
        mfdRevRootMenu: null,
        mfdSavedPageKey: 'NavMapPage',
        mfdFirstRevEntryDone: false
    };

    function computeStandardPressureRatio(pressAltFt) {
        const h = Math.max(-2000, Math.min(60000, Number(pressAltFt) || 0));
        return Math.pow(Math.max(0.05, 1.0 - 6.8755856e-6 * h), 5.2558797);
    }

    function computeImpactPressureRatioFromIas(iasKts) {
        const v = Math.max(0, Number(iasKts) || 0);
        const a0 = 661.4786; // Sea-level speed of sound in knots
        return Math.pow(1.0 + 0.2 * Math.pow(v / a0, 2), 3.5) - 1.0;
    }

    function computeIasFromImpactPressureRatio(qcRatio) {
        if (!(qcRatio > 0)) return 0;
        const a0 = 661.4786;
        const term = Math.pow(qcRatio + 1.0, 1.0 / 3.5) - 1.0;
        if (!(term > 0)) return 0;
        return a0 * Math.sqrt(5.0 * term);
    }

    function computePitotStaticIas(trueIasKts, pressAltFt, pitotBlocked, pitotLockIasKts, pitotLockPressAltFt, staticBlocked, staticLockPressAltFt) {
        if (!pitotBlocked && !staticBlocked) {
            return Math.max(0, Number(trueIasKts) || 0);
        }
        if (pitotBlocked && staticBlocked) {
            return Math.max(0, Number(pitotLockIasKts) || 0);
        }
        const psAmbient = computeStandardPressureRatio(pressAltFt);
        const ptActual = psAmbient + computeImpactPressureRatioFromIas(trueIasKts);
        const ptSensed = pitotBlocked
            ? (computeStandardPressureRatio(pitotLockPressAltFt) + computeImpactPressureRatioFromIas(pitotLockIasKts))
            : ptActual;
        const psSensed = staticBlocked
            ? computeStandardPressureRatio(staticLockPressAltFt)
            : psAmbient;
        return Math.max(0, Math.min(450, computeIasFromImpactPressureRatio(ptSensed - psSensed)));
    }

    function detectApproachContext(fms, cdiScaleLabel) {
        let isApproachActive = false;
        let isVertGuidedApr = false;
        let isTermOrAprOrDprt = false;
        const lbl = String(cdiScaleLabel || '').toUpperCase();
        if (lbl && lbl !== 'ENR' && lbl !== 'OCN') {
            isTermOrAprOrDprt = true;
        }
        if (/LPV|LP\+V|LNAV\+V|V-APR/.test(lbl)) {
            isApproachActive = true;
            isVertGuidedApr = true;
        } else if (/LNAV|LP|MAPR|APR|VISUAL/.test(lbl)) {
            isApproachActive = true;
        }
        try {
            if (fms && typeof fms.hasPrimaryFlightPlan === 'function' && fms.hasPrimaryFlightPlan()) {
                const plan = fms.getPrimaryFlightPlan();
                if (plan && plan.activeLateralLeg >= 0 && plan.activeLateralLeg < plan.length) {
                    const seg = plan.getSegment(plan.getSegmentIndex(plan.activeLateralLeg));
                    if (seg && sdk && sdk.FlightPlanSegmentType) {
                        if (seg.segmentType === sdk.FlightPlanSegmentType.Approach) {
                            isApproachActive = true;
                            isTermOrAprOrDprt = true;
                        } else if (seg.segmentType === sdk.FlightPlanSegmentType.Departure) {
                            isTermOrAprOrDprt = true;
                        }
                    }
                }
                const ud = (fms && fms.approachDetails)
                    ? (typeof fms.approachDetails.get === 'function' ? fms.approachDetails.get() : fms.approachDetails)
                    : null;
                if (ud && isApproachActive) {
                    const rt = Number(ud.referenceType || ud.type || 0);
                    const garmin = window.garminsdk || {};
                    const aat = garmin.AdditionalApproachType || {};
                    const ext = sdk.ExtendedApproachType || sdk.ApproachType || {};
                    if (rt === ext.APPROACH_TYPE_RNAV || rt === aat.APPROACH_TYPE_RNAV_LPV || rt === aat.APPROACH_TYPE_RNAV_LP_V || rt === aat.APPROACH_TYPE_RNAV_LNAV_V) {
                        if (!lbl || /LPV|LP\+V|LNAV\+V|^$/.test(lbl)) {
                            isVertGuidedApr = true;
                        }
                    }
                }
            }
        } catch (e) {}
        return {
            isApproachActive: isApproachActive,
            isVertGuidedApr: isVertGuidedApr,
            isTermOrAprOrDprt: isTermOrAprOrDprt
        };
    }

    function computeEffectiveAvionicsFailureState(overrides) {
        let rawLruMask = 0;
        let rawExtraMask = 0;
        let legGps1 = 0;
        let legGps2 = 0;
        let legWaas = 0;
        let legRaim = 0;
        let hwBackup = 0;
        let extCbGp1 = 0;
        let extCbGp2 = 0;
        let simPartialGps = 0;
        let extGia1Fail = false;
        let extGia2Fail = false;

        const isPollTick = Boolean(overrides && typeof overrides === 'object' && overrides._isPollTick === true);
        if (overrides && typeof overrides === 'object' && !isPollTick) {
            rawLruMask = Math.max(0, Math.floor(Number(overrides.lruMask) || 0));
            rawExtraMask = Math.max(0, Math.floor(Number(overrides.extraMask) || 0));
            if (overrides.hwDisplayBackup !== undefined) {
                hwBackup = Number(overrides.hwDisplayBackup) || 0;
            }
            if (overrides.cbGp1 !== undefined) {
                extCbGp1 = Number(overrides.cbGp1) || 0;
            }
            if (overrides.cbGp2 !== undefined) {
                extCbGp2 = Number(overrides.cbGp2) || 0;
            }
            if (overrides.partialPanelGps !== undefined) {
                simPartialGps = Number(overrides.partialPanelGps) || 0;
            }
            if (overrides.extGia1Fail !== undefined) {
                extGia1Fail = Boolean(overrides.extGia1Fail);
            }
            if (overrides.extGia2Fail !== undefined) {
                extGia2Fail = Boolean(overrides.extGia2Fail);
            }
        } else {
            extGia1Fail = (failureRuntime.extGia1State === 'Off' || failureRuntime.extGia1State === 'Failed');
            extGia2Fail = (failureRuntime.extGia2State === 'Off' || failureRuntime.extGia2State === 'Failed');
            try {
                if (typeof SimVar !== 'undefined') {
                    const refreshSlow = !isPollTick || !failureRuntime.cachedSlowVars || ((failureRuntime.pollTickCount % 5) === 0);
                    if (isPollTick) {
                        failureRuntime.pollTickCount++;
                    }
                    const priLru = Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_LRU_MASK', 'Number') || 0);
                    rawExtraMask = Math.max(0, Math.floor(Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_EXTRA_MASK', 'Number') || 0)));
                    const priHwBackup = Number(SimVar.GetSimVarValue('L:AS1000_MID_Display_Backup_Active', 'Number') || 0);

                    if (refreshSlow) {
                        const slow = {
                            legLru: priLru ? 0 : Number(SimVar.GetSimVarValue('L:CT182T_FAIL_LRU_MASK', 'Number') || 0),
                            legGps1: Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_GPS1', 'Number') || SimVar.GetSimVarValue('L:CT182T_FAIL_GPS1', 'Number') || 0),
                            legGps2: Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_GPS2', 'Number') || SimVar.GetSimVarValue('L:CT182T_FAIL_GPS2', 'Number') || 0),
                            legWaas: Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_WAAS', 'Number') || SimVar.GetSimVarValue('L:CT182T_FAIL_WAAS', 'Number') || 0),
                            legRaim: Number(SimVar.GetSimVarValue('L:WTG1000_FAIL_RAIM', 'Number') || SimVar.GetSimVarValue('L:CT182T_FAIL_RAIM', 'Number') || 0),
                            altHwBackup: priHwBackup ? 0 : Number(SimVar.GetSimVarValue('L:AS1000_MIDCom_Display_Backup_Active', 'Number') || 0),
                            // 3rd-party aircraft GPS circuit breakers (e.g. COWS DA40/DA42 L:CB_GP1 / L:CB_GP2) and MSFS native GPS failure
                            extCbGp1: Number(SimVar.GetSimVarValue('L:CB_GP1', 'Number') || 0),
                            extCbGp2: Number(SimVar.GetSimVarValue('L:CB_GP2', 'Number') || 0),
                            simPartialGps: Number(SimVar.GetSimVarValue('PARTIAL PANEL GPS', 'Enum') || 0)
                        };
                        failureRuntime.cachedSlowVars = slow;
                    }
                    const sv = failureRuntime.cachedSlowVars;
                    rawLruMask = Math.max(0, Math.floor(priLru || sv.legLru || 0));
                    legGps1 = sv.legGps1;
                    legGps2 = sv.legGps2;
                    legWaas = sv.legWaas;
                    legRaim = sv.legRaim;
                    hwBackup = priHwBackup || sv.altHwBackup || 0;
                    extCbGp1 = sv.extCbGp1;
                    extCbGp2 = sv.extCbGp2;
                    simPartialGps = sv.simPartialGps;
                }
            } catch (e) {}
        }

        const hasLru = function (bit) { return (rawLruMask & bit) !== 0; };
        const hasExtra = function (bit) { return (rawExtraMask & bit) !== 0; };

        const injectedGia1Fail = hasLru(FAIL_LRU_BIT.GIA1);
        const injectedGia2Fail = hasLru(FAIL_LRU_BIT.GIA2);
        const gia1Fail = injectedGia1Fail || extGia1Fail;
        const gia2Fail = injectedGia2Fail || extGia2Fail;
        const gdu1Fail = hasLru(FAIL_LRU_BIT.GDU1);
        const gdu2Fail = hasLru(FAIL_LRU_BIT.GDU2);
        const displayBackup = hasExtra(FAIL_EXTRA_BIT.DISPLAY_BACKUP) || hwBackup > 0;

        // Cascading dependencies per Garmin G1000 NXi Pilot's Guide (190-02177-00 Rev. A) Fig. 1-1 & Fig. 1-5:
        // - GIA1 hosts COM1, NAV1, GS1, GPS1; GIA2 hosts COM2, NAV2, GS2, GPS2.
        // - GDU1 (PFD) failure invalidates COM1 & NAV1 HSDB tuning path (Fig. 1-5, p. 23);
        //   GDU2 (MFD) failure invalidates COM2 & NAV2 HSDB tuning path.
        const com1Fail = hasLru(FAIL_LRU_BIT.COM1) || gia1Fail || gdu1Fail;
        const com2Fail = hasLru(FAIL_LRU_BIT.COM2) || gia2Fail || gdu2Fail;
        const nav1Fail = hasExtra(FAIL_EXTRA_BIT.NAV1) || gia1Fail || gdu1Fail;
        const nav2Fail = hasExtra(FAIL_EXTRA_BIT.NAV2) || gia2Fail || gdu2Fail;
        const gs1Fail  = hasLru(FAIL_LRU_BIT.GS1) || gia1Fail || nav1Fail;
        const gs2Fail  = hasLru(FAIL_LRU_BIT.GS2) || gia2Fail || nav2Fail;
        const gps1Fail = hasLru(FAIL_LRU_BIT.GPS1) || gia1Fail || legGps1 > 0 || extCbGp1 >= 0.5 || simPartialGps >= 1;
        const gps2Fail = hasLru(FAIL_LRU_BIT.GPS2) || gia2Fail || legGps2 > 0 || extCbGp2 >= 0.5 || simPartialGps >= 1;
        const gpsBothFail = gps1Fail && gps2Fail;
        const activeGps = !gps1Fail ? 1 : (!gps2Fail ? 2 : 0);

        const gdc1Fail = hasLru(FAIL_LRU_BIT.GDC1);
        const gdl69Fail = hasLru(FAIL_LRU_BIT.GDL69);
        const gea1Fail = hasLru(FAIL_LRU_BIT.GEA1);
        const gma1Fail = hasLru(FAIL_LRU_BIT.GMA1);
        const gmu1Fail = hasLru(FAIL_LRU_BIT.GMU1);
        const grs1Fail = hasLru(FAIL_LRU_BIT.GRS1);
        const gsaPtchFail = hasLru(FAIL_LRU_BIT.GSA_PTCH);
        const gsaRollFail = hasLru(FAIL_LRU_BIT.GSA_ROLL);
        const gsaPtrimFail = hasLru(FAIL_LRU_BIT.GSA_PTRIM);
        const gts800Fail = hasLru(FAIL_LRU_BIT.GTS800);
        const gtx1Fail = hasLru(FAIL_LRU_BIT.GTX1);

        const waasFail = hasExtra(FAIL_EXTRA_BIT.WAAS) || legWaas > 0;
        const raimFail = hasExtra(FAIL_EXTRA_BIT.RAIM) || legRaim > 0;
        const oatFail = hasExtra(FAIL_EXTRA_BIT.OAT);
        const adcIasFail = hasExtra(FAIL_EXTRA_BIT.ADC_IAS);
        const adcAltFail = hasExtra(FAIL_EXTRA_BIT.ADC_ALT);
        const ahrsAlign = hasExtra(FAIL_EXTRA_BIT.AHRS_ALIGN);
        const com1Ptt = hasExtra(FAIL_EXTRA_BIT.COM1_PTT) && !com1Fail;
        const com2Ptt = hasExtra(FAIL_EXTRA_BIT.COM2_PTT) && !com2Fail;
        const afcsPftFail = hasExtra(FAIL_EXTRA_BIT.AFCS_PFT);
        const tawsFail = hasExtra(FAIL_EXTRA_BIT.TAWS_FAIL);
        const pitotBlocked = hasExtra(FAIL_EXTRA_BIT.PITOT_BLOCKED);
        const staticBlocked = hasExtra(FAIL_EXTRA_BIT.STATIC_BLOCKED);

        // Air Data channels
        const iasInvalid = gdc1Fail || adcIasFail;
        const altInvalid = gdc1Fail || adcAltFail;
        const oatInvalid = gdc1Fail || oatFail;
        const tasInvalid = iasInvalid || oatInvalid;

        // ADAHRS Sensor Matrix (Table 1-2 & Fig. 1-7, pp. 14-15):
        // - GMU1 (Magnetometer) failure invalidates HEADING ONLY while keeping Pitch & Roll Attitude VALID
        //   ('AHRS no-Mag Mode'), as long as GRS1 has either GPS or Airspeed aiding!
        // - If GRS1 loses BOTH GPS1+GPS2 AND Airspeed (GDC1/IAS), AHRS cannot maintain dead-reckoned gyro aiding -> Attitude & Heading invalid.
        const ahrsNoAiding = gpsBothFail && iasInvalid;
        const attInvalid = grs1Fail || ahrsNoAiding;
        const attAligning = !attInvalid && ahrsAlign;
        const hdgInvalid = attInvalid || attAligning || gmu1Fail;

        // Approach / Phase context
        let aprCtx;
        if (overrides && typeof overrides === 'object' && (overrides.flightPhase !== undefined || overrides.isApproachActive !== undefined)) {
            const ph = String(overrides.flightPhase || 'ENR').toUpperCase();
            aprCtx = {
                isApproachActive: Boolean(overrides.isApproachActive),
                isVertGuidedApr: Boolean(overrides.isVertGuidedApr),
                isTermOrAprOrDprt: Boolean(overrides.isApproachActive) || (ph !== 'ENR' && ph !== 'OCN')
            };
        } else {
            aprCtx = detectApproachContext(failureRuntime.fms, failureRuntime.cdiScaleLabel);
        }

        const cdiIsGps = (overrides && overrides.cdiIsGps !== undefined) ? Boolean(overrides.cdiIsGps) : failureRuntime.cdiIsGps;
        const cdiNavIndex = (overrides && overrides.cdiNavIndex !== undefined) ? Number(overrides.cdiNavIndex) : failureRuntime.cdiNavIndex;

        // GPS Integrity, Dead Reckoning (DR), & NO GPS POSITION (Section 5.10, pp. 236-237 & Table 2-4, p. 69):
        const gpsLoi = gpsBothFail || raimFail;
        const drMode = gpsBothFail && !aprCtx.isTermOrAprOrDprt && !hdgInvalid && !iasInvalid;
        const noGpsPos = gpsBothFail && !drMode;
        const abortApr = aprCtx.isApproachActive && (gpsBothFail || raimFail) && cdiIsGps;
        const aprDowngrade = aprCtx.isVertGuidedApr && waasFail && !gpsBothFail && !raimFail;
        const gpInhibited = aprDowngrade || (aprCtx.isApproachActive && (gpsBothFail || raimFail));
        const gsInhibited = (!cdiIsGps && cdiNavIndex === 1 && gs1Fail) || (!cdiIsGps && cdiNavIndex === 2 && gs2Fail);

        const cdiNeedleHidden =
            (cdiIsGps && (noGpsPos || (raimFail && aprCtx.isApproachActive))) ||
            (!cdiIsGps && cdiNavIndex === 1 && nav1Fail) ||
            (!cdiIsGps && cdiNavIndex === 2 && nav2Fail);

        // AFCS Status Box Alerts (Table 7-6, p. 369)
        let afcsAlertBadge = '';
        if (afcsPftFail) {
            afcsAlertBadge = 'PFT';
        } else if (gia1Fail || gia2Fail || (gsaPtchFail && gsaRollFail)) {
            afcsAlertBadge = 'AFCS';
        } else if (gsaPtchFail) {
            afcsAlertBadge = 'PTCH';
        } else if (gsaRollFail) {
            afcsAlertBadge = 'ROLL';
        } else if (gsaPtrimFail) {
            afcsAlertBadge = 'PTRM';
        }

        const apMustDisconnect = attInvalid || attAligning || iasInvalid || altInvalid || gia1Fail || gia2Fail || gsaPtchFail || gsaRollFail || afcsPftFail;

        // Reversionary & Display states (Garmin G1000 NXi Pilot's Guide 190-02177-00 Rev. A, p. 10 & p. 117):
        // Failing GDU1 (PFD1) or GDU2 (MFD1) blanks ONLY the failed display (and cascades COM/NAV tuning loss + XTALK ERROR).
        // Reversionary mode on the surviving display is manually activated by pressing the Audio Panel's red DISPLAY BACKUP button.
        const pfdBlanked = gdu1Fail;
        const mfdBlanked = gdu2Fail;
        const pfdReversionary = !pfdBlanked && displayBackup;
        const mfdReversionary = !mfdBlanked && displayBackup;
        const hasLegacyModFail = Boolean(legGps1 > 0 || legGps2 > 0 || legWaas > 0 || legRaim > 0);
        const reversionaryActive = Boolean(pfdReversionary || mfdReversionary || displayBackup);
        const hasModLruOrExtraFail = Boolean(rawLruMask !== 0 || (rawExtraMask & ~FAIL_EXTRA_BIT.DISPLAY_BACKUP) !== 0 || hasLegacyModFail);
        const hasModFailureOrOverride = Boolean(hasModLruOrExtraFail || reversionaryActive);

        // Compute effective 21-bit LRU status mask for Aux - System Status & Telemetry
        let effectiveLruMask = rawLruMask;
        if (gia1Fail) effectiveLruMask |= FAIL_LRU_BIT.GIA1;
        if (gia2Fail) effectiveLruMask |= FAIL_LRU_BIT.GIA2;
        if (com1Fail) effectiveLruMask |= FAIL_LRU_BIT.COM1;
        if (com2Fail) effectiveLruMask |= FAIL_LRU_BIT.COM2;
        if (gps1Fail) effectiveLruMask |= FAIL_LRU_BIT.GPS1;
        if (gps2Fail) effectiveLruMask |= FAIL_LRU_BIT.GPS2;
        if (gs1Fail)  effectiveLruMask |= FAIL_LRU_BIT.GS1;
        if (gs2Fail)  effectiveLruMask |= FAIL_LRU_BIT.GS2;

        return {
            rawLruMask: rawLruMask,
            rawExtraMask: rawExtraMask,
            effectiveLruMask: effectiveLruMask,
            com1Fail: com1Fail,
            com2Fail: com2Fail,
            nav1Fail: nav1Fail,
            nav2Fail: nav2Fail,
            gdc1Fail: gdc1Fail,
            gdl69Fail: gdl69Fail,
            gdu1Fail: gdu1Fail,
            gdu2Fail: gdu2Fail,
            gea1Fail: gea1Fail,
            injectedGia1Fail: injectedGia1Fail,
            injectedGia2Fail: injectedGia2Fail,
            gia1Fail: gia1Fail,
            gia2Fail: gia2Fail,
            gma1Fail: gma1Fail,
            gmu1Fail: gmu1Fail,
            gps1Fail: gps1Fail,
            gps2Fail: gps2Fail,
            gpsBothFail: gpsBothFail,
            activeGps: activeGps,
            grs1Fail: grs1Fail,
            gs1Fail: gs1Fail,
            gs2Fail: gs2Fail,
            gsaPtchFail: gsaPtchFail,
            gsaRollFail: gsaRollFail,
            gsaPtrimFail: gsaPtrimFail,
            gts800Fail: gts800Fail,
            gtx1Fail: gtx1Fail,
            waasFail: waasFail,
            raimFail: raimFail,
            oatFail: oatFail,
            adcIasFail: adcIasFail,
            adcAltFail: adcAltFail,
            ahrsAlign: ahrsAlign,
            displayBackup: displayBackup,
            com1Ptt: com1Ptt,
            com2Ptt: com2Ptt,
            afcsPftFail: afcsPftFail,
            tawsFail: tawsFail,
            pitotBlocked: pitotBlocked,
            staticBlocked: staticBlocked,
            iasInvalid: iasInvalid,
            altInvalid: altInvalid,
            oatInvalid: oatInvalid,
            tasInvalid: tasInvalid,
            ahrsNoAiding: ahrsNoAiding,
            attInvalid: attInvalid,
            attAligning: attAligning,
            hdgInvalid: hdgInvalid,
            gpsLoi: gpsLoi,
            drMode: drMode,
            noGpsPos: noGpsPos,
            abortApr: abortApr,
            aprDowngrade: aprDowngrade,
            gpInhibited: gpInhibited,
            gsInhibited: gsInhibited,
            cdiNeedleHidden: cdiNeedleHidden,
            afcsAlertBadge: afcsAlertBadge,
            apMustDisconnect: apMustDisconnect,
            pfdBlanked: pfdBlanked,
            mfdBlanked: mfdBlanked,
            pfdReversionary: pfdReversionary,
            mfdReversionary: mfdReversionary,
            reversionaryActive: reversionaryActive,
            hasLegacyModFail: hasLegacyModFail,
            hasModLruOrExtraFail: hasModLruOrExtraFail,
            hasModFailureOrOverride: hasModFailureOrOverride,
            cdiIsGps: cdiIsGps,
            cdiNavIndex: cdiNavIndex,
            isApproachActive: aprCtx.isApproachActive
        };
    }

    function buildExpectedSystemAlerts(eff) {
        const alerts = [];
        const push = function (key, title, message) {
            alerts.push({ key: 'wt-fail-' + key, title: title, message: message });
        };

        if (eff.gdu1Fail || eff.gdu2Fail) {
            push('xtalk', 'XTALK ERROR', 'A flight display crosstalk error has occurred.');
            push('gdu-path', 'FAILED PATH', 'A data path has failed.');
        }
        if (eff.gia1Fail) {
            push('gia1', 'GIA1 SERVICE', 'GIA1 needs service. Return the unit for repair.');
            push('gia1-path', 'FAILED PATH', 'GIA1 data path has failed.');
        }
        if (eff.gia2Fail) {
            push('gia2', 'GIA2 SERVICE', 'GIA2 needs service. Return the unit for repair.');
            push('gia2-path', 'FAILED PATH', 'GIA2 data path has failed.');
        }
        if (eff.com1Fail && !eff.gia1Fail && !eff.gdu1Fail) {
            push('com1', 'COM1 SERVICE', 'COM1 needs service. Return unit for repair.');
        }
        if (eff.com2Fail && !eff.gia2Fail && !eff.gdu2Fail) {
            push('com2', 'COM2 SERVICE', 'COM2 needs service. Return unit for repair.');
        }
        if (eff.com1Ptt) {
            push('com1-ptt', 'COM1 PTT', 'COM1 push-to-talk key is stuck.');
        }
        if (eff.com2Ptt) {
            push('com2-ptt', 'COM2 PTT', 'COM2 push-to-talk key is stuck.');
        }
        if (eff.nav1Fail && !eff.gia1Fail && !eff.gdu1Fail) {
            push('nav1', 'NAV1 SERVICE', 'NAV1 needs service. Return unit for repair.');
        }
        if (eff.nav2Fail && !eff.gia2Fail && !eff.gdu2Fail) {
            push('nav2', 'NAV2 SERVICE', 'NAV2 needs service. Return unit for repair.');
        }
        if (eff.gs1Fail && !eff.gia1Fail && !eff.nav1Fail) {
            push('gs1', 'G/S1 FAIL', 'G/S1 is inoperative.');
        }
        if (eff.gs2Fail && !eff.gia2Fail && !eff.nav2Fail) {
            push('gs2', 'G/S2 FAIL', 'G/S2 is inoperative.');
        }
        if (eff.gdc1Fail) {
            push('gdc1', 'GDC1 FAIL', 'GDC1 air data computer is inoperative.');
        }
        if (eff.iasInvalid && !eff.grs1Fail) {
            push('ahrs-tas', 'AHRS1 TAS', 'AHRS1 not receiving airspeed.');
        }
        if (eff.altInvalid && !eff.gtx1Fail) {
            push('xpdr-alt', 'XPDR1 PRES ALT', 'Transponder: ADS-B no pressure altitude.');
        }
        if (eff.oatFail && !eff.gdc1Fail) {
            push('oat', 'GDC1 OAT', 'Outside air temperature probe fault.');
        }
        if (eff.grs1Fail) {
            push('grs1', 'GRS1 FAIL', 'GRS1 AHRS unit is inoperative.');
        } else if (eff.ahrsNoAiding) {
            push('ahrs-fault', 'AHRS1 FAULT', 'AHRS1 not receiving airspeed or GPS information.');
        }
        if (eff.gmu1Fail && !eff.grs1Fail) {
            push('hdg-fault', 'HDG FAULT', 'AHRS1 magnetometer fault has occurred.');
        }
        if (eff.gea1Fail) {
            push('gea1', 'GEA1 FAIL', 'GEA1 engine/airframe unit is inoperative.');
        }
        if (eff.gma1Fail) {
            push('gma1', 'GMA1 FAIL', 'GMA1 is inoperative. Fail-safe audio on COM1.');
        }
        if (eff.gtx1Fail) {
            push('gtx1', 'XPDR1 FAIL', 'XPDR1 is inoperative.');
        }
        if (eff.gdl69Fail) {
            push('gdl69', 'GDL69 FAIL', 'GDL 69 has failed.');
        }
        if (eff.gts800Fail) {
            push('gts800', 'TRAFFIC FAIL', 'Traffic device has failed.');
        }
        if (eff.gpsBothFail) {
            push('gps-lost', 'GPS NAV LOST', 'Loss of GPS navigation. GPS fail.');
            if (!eff.grs1Fail) {
                push('ahrs-no-gps', 'AHRS1 GPS', 'AHRS1 not receiving any GPS information.');
            }
            if (!eff.gtx1Fail) {
                push('xpdr-no-pos', 'XPDR1 ADS-B NO POS', 'Transponder: ADS-B is not transmitting position.');
            }
        } else if (eff.gps1Fail) {
            if (!eff.gia1Fail) {
                push('gps1', 'GPS1 SERVICE', 'GPS1 needs service. Return unit for repair.');
            }
            if (!eff.grs1Fail) {
                push('ahrs-bkp-gps', 'AHRS1 GPS', 'AHRS1 using backup GPS source.');
            }
        } else if (eff.gps2Fail) {
            if (!eff.gia2Fail) {
                push('gps2', 'GPS2 SERVICE', 'GPS2 needs service. Return unit for repair.');
            }
            if (!eff.grs1Fail) {
                push('ahrs-nobkp-gps', 'AHRS1 GPS', 'AHRS1 not receiving backup GPS information.');
            }
        }
        if (eff.raimFail && !eff.gpsBothFail) {
            push('loi', 'LOI', 'GPS integrity lost. Crosscheck with other NAVS.');
        }
        if (eff.abortApr) {
            push('abort-apr', 'ABORT APR', 'Loss of GPS navigation. Abort approach.');
        } else if (eff.aprDowngrade) {
            push('apr-dwngrade', 'APR DWNGRADE', 'Approach downgraded. Use LNAV minimums.');
        }
        if (eff.gsaPtchFail) {
            push('afcs-ptch', 'AFCS PTCH', 'Pitch servo fault. Autopilot inoperative.');
        }
        if (eff.gsaRollFail) {
            push('afcs-roll', 'AFCS ROLL', 'Roll servo fault. Autopilot inoperative.');
        }
        if (eff.gsaPtrimFail) {
            push('ptrm-fail', 'PTRM FAIL', 'Pitch trim servo fault.');
        }
        if (eff.afcsPftFail) {
            push('afcs-pft', 'AFCS PFT', 'AFCS pre-flight test has failed.');
        }
        if (eff.tawsFail) {
            push('taws-fail', 'TERRAIN FAIL', 'Terrain awareness system has failed.');
        }
        return alerts;
    }

    function patchMapDataIntegrityForMod(mod) {
        try {
            if (!mod || !mod.MapDataIntegrityController || !mod.MapDataIntegrityController.prototype) return;
            const proto = mod.MapDataIntegrityController.prototype;
            if (proto.__wtg1000FailPatched) return;
            proto.__wtg1000FailPatched = true;
            const origAfterRender = proto.onAfterMapRender;
            const origDestroy = proto.destroy;
            proto.onAfterMapRender = function () {
                const r = origAfterRender ? origAfterRender.apply(this, arguments) : undefined;
                try {
                    if (this.dataIntegrityModule && failureRuntime.dataIntegrityModules.indexOf(this.dataIntegrityModule) < 0) {
                        failureRuntime.dataIntegrityModules.push(this.dataIntegrityModule);
                        const initEff = computeEffectiveAvionicsFailureState();
                        if (initEff.hasModLruOrExtraFail || failureRuntime.hasEverAppliedFailure) {
                            syncMapDataIntegrityModules(initEff);
                        }
                    }
                } catch (e) {}
                return r;
            };
            proto.destroy = function () {
                try {
                    const idx = failureRuntime.dataIntegrityModules.indexOf(this.dataIntegrityModule);
                    if (idx >= 0) failureRuntime.dataIntegrityModules.splice(idx, 1);
                } catch (e) {}
                return origDestroy ? origDestroy.apply(this, arguments) : undefined;
            };
        } catch (e) {}
    }

    function patchMapDataIntegrityForFailures() {
        try {
            const mods = [window.g1000nxipfd, window.g1000nximfd, failureRuntime.mfdRevPfdMod];
            for (let m = 0; m < mods.length; m++) {
                patchMapDataIntegrityForMod(mods[m]);
            }
        } catch (e) {}
    }

    function syncMapDataIntegrityModules(eff) {
        const list = failureRuntime.dataIntegrityModules;
        for (let i = 0; i < list.length; i++) {
            const dm = list[i];
            if (!dm) continue;
            try {
                if (dm.gpsSignalValid && typeof dm.gpsSignalValid.set === 'function') {
                    dm.gpsSignalValid.set(!eff.noGpsPos);
                }
                if (dm.headingSignalValid && typeof dm.headingSignalValid.set === 'function') {
                    dm.headingSignalValid.set(!eff.hdgInvalid);
                }
                if (dm.attitudeSignalValid && typeof dm.attitudeSignalValid.set === 'function') {
                    dm.attitudeSignalValid.set(!eff.attInvalid && !eff.attAligning);
                }
                if (dm.adcSignalValid && typeof dm.adcSignalValid.set === 'function') {
                    dm.adcSignalValid.set(!eff.iasInvalid && !eff.altInvalid);
                }
            } catch (e) {}
        }
    }

    function ensureFailureSystemDomStyles() {
        if (typeof document === 'undefined' || !document.head) return;
        if (document.getElementById('wt-g1000-failure-styles')) return;
        const st = document.createElement('style');
        st.id = 'wt-g1000-failure-styles';
        st.textContent =
            '.wt-redx-box {' +
            '  position:absolute; box-sizing:border-box; z-index:180; pointer-events:none;' +
            '  background-color:rgba(0,0,0,0.88); border:1px solid rgba(255,255,255,0.45);' +
            '  background-image: linear-gradient(to top right, transparent calc(50% - 1.4px), #ff1e1e, transparent calc(50% + 1.4px)),' +
            '                    linear-gradient(to top left, transparent calc(50% - 1.4px), #ff1e1e, transparent calc(50% + 1.4px));' +
            '  display:flex; align-items:center; justify-content:center; font-family:Roboto-Bold,Roboto,sans-serif;' +
            '}' +
            '#wt-xpdr-fail-box {' +
            '  left:0; top:0; width:100%; height:100%; z-index:190; color:#ffd800; font-size:15px; font-weight:bold; letter-spacing:0.4px;' +
            '}' +
            '#wt-tas-fail-box {' +
            '  left:0; bottom:0; width:100%; height:26px; z-index:190;' +
            '}' +
            '#wt-vdev-fail-box {' +
            '  left:0; top:0; width:100%; height:100%; z-index:190; color:#ffd800; font-size:12px; font-weight:bold; text-align:center;' +
            '}' +
            '#wt-afcs-fail-badge {' +
            '  position:absolute; left:2px; top:1px; right:2px; height:22px; z-index:195;' +
            '  background:#d40000; border:1px solid #ff4444; color:#ffffff; font-size:16px; font-weight:bold;' +
            '  display:flex; align-items:center; justify-content:center; letter-spacing:0.5px; pointer-events:none;' +
            '}' +
            '#wt-afcs-fail-badge.wt-afcs-caution {' +
            '  background:#ffbf00; border:1px solid #ffd84d; color:#000000;' +
            '}' +
            '#wt-hsi-dr-badge {' +
            '  position:absolute; left:132px; top:198px; z-index:185; padding:1px 5px;' +
            '  background:rgba(0,0,0,0.82); border:1px solid #ffbf00; border-radius:3px;' +
            '  color:#ffbf00; font-size:16px; font-weight:bold; pointer-events:none;' +
            '}' +
            '.wt-map-dr-badge {' +
            '  position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); z-index:185; padding:0px 4px;' +
            '  background:rgba(0,0,0,0.82); border:1px solid #ffbf00; border-radius:3px;' +
            '  color:#ffbf00; font-size:14px; font-weight:bold; pointer-events:none;' +
            '}' +
            '#wt-taws-banner {' +
            '  position:absolute; left:232px; top:226px; z-index:185; padding:1px 6px;' +
            '  background:rgba(0,0,0,0.82); border:1px solid #ffbf00; border-radius:3px;' +
            '  color:#ffbf00; font-size:14px; font-weight:bold; pointer-events:none;' +
            '}' +
            '#wt-gma1-banner {' +
            '  position:absolute; right:8px; top:56px; z-index:188; padding:1px 6px;' +
            '  background:rgba(0,0,0,0.88); border:1px solid #ffbf00; color:#ffbf00; font-size:12px; font-weight:bold; pointer-events:none;' +
            '}' +
            '.wt-ptt-stuck-badge {' +
            '  position:absolute; right:4px; top:2px; z-index:188; padding:0 4px;' +
            '  background:#ff1e1e; color:#fff; font-size:11px; font-weight:bold; border-radius:2px; pointer-events:none;' +
            '}' +
            '#wt-eis-fail-overlay {' +
            '  position:absolute; left:0; top:0; width:100%; height:calc(100% - 56px); z-index:210; pointer-events:none;' +
            '  background:rgba(8,10,14,0.92); padding:6px 4px; box-sizing:border-box; display:flex; flex-direction:column; gap:6px;' +
            '}' +
            '.wt-eis-fail-cell {' +
            '  position:relative; flex:1; border:1px solid rgba(255,255,255,0.38); background:#050608;' +
            '  background-image: linear-gradient(to top right, transparent calc(50% - 1.5px), #ff1e1e, transparent calc(50% + 1.5px)),' +
            '                    linear-gradient(to top left, transparent calc(50% - 1.5px), #ff1e1e, transparent calc(50% + 1.5px));' +
            '  display:flex; align-items:flex-start; justify-content:space-between; padding:3px 5px; color:#c8d0dc; font-size:11px; font-weight:bold;' +
            '}' +
            '#wt-gdu-poweroff-overlay {' +
            '  position:fixed; left:0; top:0; width:100vw; height:100vh; z-index:99999; background:#020203;' +
            '  display:flex; align-items:center; justify-content:center; color:rgba(255,255,255,0.08); font-size:13px; pointer-events:all;' +
            '}' +
            'body.wt-dr-amber-mode .FixDistValue, body.wt-dr-amber-mode .FixBrgValue,' +
            'body.wt-dr-amber-mode .nav-data-bar-field-model-value,' +
            'body.wt-dr-amber-mode .nav-data-field-gps, body.wt-dr-amber-mode .nav-data-field-value,' +
            'body.wt-dr-amber-mode #HSI .dtk-box span.size20,' +
            'body.wt-dr-amber-mode .wind-overlay div, body.wt-dr-amber-mode .wind-overlay span {' +
            '  color:#ffbf00 !important;' +
            '}' +
            'body.wt-cdi-needle-hidden .hsi-rose-needle-group, body.wt-cdi-needle-hidden #HSI .hsi-rose-needle-group,' +
            'body.wt-cdi-needle-hidden .hsi-rose-needle-dev, body.wt-cdi-needle-hidden .hsi-rose-needle-deviation,' +
            'body.wt-cdi-needle-hidden .hsi-map-deviation, body.wt-cdi-needle-hidden .xtk-deviation,' +
            'body.wt-cdi-needle-hidden #HSI [class*="deviation"] {' +
            '  visibility:hidden !important;' +
            '}';
        document.head.appendChild(st);
    }

    function setOrRemoveOverlay(parent, id, className, htmlText, show) {
        if (!parent) return;
        let el = document.getElementById(id);
        if (!show) {
            if (el && el.parentNode) el.parentNode.removeChild(el);
            return;
        }
        const computedPos = (typeof window.getComputedStyle === 'function') ? window.getComputedStyle(parent).position : '';
        if (!computedPos || computedPos === 'static') {
            parent.style.position = 'relative';
        }
        if (!el) {
            el = document.createElement('div');
            el.id = id;
            el.className = className;
            parent.appendChild(el);
        } else {
            if (el.className !== className) {
                el.className = className;
            }
            if (el.parentNode !== parent) {
                parent.appendChild(el);
            }
        }
        if (el.innerHTML !== htmlText) {
            el.innerHTML = htmlText;
        }
    }

    function splitCssSelectorsTopLevel(selectorText) {
        const out = [];
        let cur = '';
        let paren = 0;
        let bracket = 0;
        for (let i = 0; i < selectorText.length; i++) {
            const ch = selectorText.charAt(i);
            if (ch === '(') paren++;
            else if (ch === ')' && paren > 0) paren--;
            else if (ch === '[') bracket++;
            else if (ch === ']' && bracket > 0) bracket--;
            if (ch === ',' && paren === 0 && bracket === 0) {
                out.push(cur);
                cur = '';
            } else {
                cur += ch;
            }
        }
        if (cur) out.push(cur);
        return out;
    }

    function scopePfdCssBlockList(cleanCss) {
        const chunks = [];
        const len = cleanCss.length;
        let pos = 0;
        while (pos < len) {
            while (pos < len && /\s/.test(cleanCss.charAt(pos))) pos++;
            if (pos >= len) break;
            const headerStart = pos;
            let braceOpen = -1;
            let semiPos = -1;
            let paren = 0;
            let quote = '';
            while (pos < len) {
                const ch = cleanCss.charAt(pos);
                if (quote) {
                    if (ch === '\\') pos++;
                    else if (ch === quote) quote = '';
                } else if (ch === '"' || ch === '\'') {
                    quote = ch;
                } else if (ch === '(') {
                    paren++;
                } else if (ch === ')' && paren > 0) {
                    paren--;
                } else if (paren === 0 && ch === '{') {
                    braceOpen = pos;
                    break;
                } else if (paren === 0 && ch === ';' && cleanCss.charAt(headerStart) === '@') {
                    semiPos = pos;
                    break;
                }
                pos++;
            }
            if (semiPos >= 0) {
                pos = semiPos + 1;
                continue;
            }
            if (braceOpen < 0) break;
            const rawHeader = cleanCss.slice(headerStart, braceOpen).trim();
            pos = braceOpen + 1;
            const bodyStart = pos;
            let depth = 1;
            quote = '';
            while (pos < len && depth > 0) {
                const ch = cleanCss.charAt(pos);
                if (quote) {
                    if (ch === '\\') pos++;
                    else if (ch === quote) quote = '';
                } else if (ch === '"' || ch === '\'') {
                    quote = ch;
                } else if (ch === '{') {
                    depth++;
                } else if (ch === '}') {
                    depth--;
                    if (depth === 0) break;
                }
                pos++;
            }
            const rawBody = cleanCss.slice(bodyStart, pos);
            if (pos < len && cleanCss.charAt(pos) === '}') pos++;

            if (!rawHeader) continue;
            if (rawHeader.charAt(0) === '@') {
                if (/^@(font-face|keyframes|-webkit-keyframes)\b/i.test(rawHeader)) {
                    chunks.push(rawHeader + ' {' + rawBody + '}');
                } else if (/^@media\b/i.test(rawHeader)) {
                    chunks.push(rawHeader + ' {\n' + scopePfdCssBlockList(rawBody) + '\n}');
                }
                continue;
            }

            const rawSels = splitCssSelectorsTopLevel(rawHeader);
            const kept = [];
            for (let s = 0; s < rawSels.length; s++) {
                let sel = rawSels[s].replace(/\s+/g, ' ').trim();
                if (!sel) continue;
                // Keep MFD's own native EIS, NavCom, and SoftKey container styling untouched
                if (/^\.eis(\b|$)/.test(sel)) continue;
                if (/\.navcom-/.test(sel)) continue;
                if (/#NavComBox\s+#(Left|Right)\b/.test(sel)) continue;
                if (/^\.softkeys-container\b/.test(sel)) continue;

                sel = sel.replace(/\bwtg1000-pfd\b/g, 'wtg1000-mfd');
                sel = sel.replace(/^(:root|html\s+body|html|body)(?=[\s.#:\[,>+~]|$)/i, 'body.wt-mfd-reversionary-active');
                if (sel.indexOf('body.wt-mfd-reversionary-active') !== 0) {
                    sel = 'body.wt-mfd-reversionary-active ' + sel;
                }
                kept.push(sel);
            }
            if (kept.length > 0) {
                chunks.push(kept.join(', ') + ' {' + rawBody + '}');
            }
        }
        return chunks.join('\n');
    }

    function scopePfdCssForMfdReversionary(cssText) {
        const cleanCss = String(cssText || '').replace(/\/\*[\s\S]*?\*\//g, '');
        const preRules =
            'body.wt-mfd-reversionary-active .popout-dialog { top: auto; padding: 0; }\n';
        const scopedCore = scopePfdCssBlockList(cleanCss);
        const postRules = [
            '',
            'body:not(.wt-mfd-reversionary-active) #HorizonContainer,',
            'body:not(.wt-mfd-reversionary-active) #wt-mfd-rev-instruments,',
            'body:not(.wt-mfd-reversionary-active) #cas,',
            'body:not(.wt-mfd-reversionary-active) #warnings,',
            'body:not(.wt-mfd-reversionary-active) #NavComBoxCenter {',
            '  display: none !important;',
            '}',
            'body.wt-mfd-reversionary-active .mfd-page,',
            'body.wt-mfd-reversionary-active .wt-aux-fullpage,',
            'body.wt-mfd-reversionary-active .wt-custom-pane,',
            'body.wt-mfd-reversionary-active #NavComBox .nav-data-bar-container {',
            '  display: none !important;',
            '}',
            'body.wt-mfd-reversionary-active wtg1000-mfd #Mainframe #HorizonContainer {',
            '  z-index: 0 !important;',
            '}',
            'body.wt-mfd-reversionary-active #wt-mfd-rev-instruments {',
            '  position: absolute; left: 0px; top: 0px; width: 1024px; height: 733px; pointer-events: none;',
            '}',
            'body.wt-mfd-reversionary-active .bip-temp-box {',
            '  left: 152px !important; z-index: 20 !important;',
            '}',
            'body.wt-mfd-reversionary-active .map-inset {',
            '  left: unset !important; right: 0px !important; width: 312px !important;',
            '}',
            'body.wt-mfd-reversionary-active .map-inset .pfd-insetmap {',
            '  width: 312px !important;',
            '}'
        ].join('\n');
        return preRules + scopedCore + postRules;
    }

    function patchPfdJsForMfdReversionary(pfdJsText) {
        let code = String(pfdJsText || '');
        // Isolate Bing map instance IDs so MFD Reversionary SVT / HSI Map / Inset Map never collide with PFD
        code = code.replace(/bingId:\s*['"]wtg1000-horizon['"]/g, "bingId: 'mfd-rev-horizon'");
        code = code.replace(/bingId:\s*['"]pfd-map['"]/g, "bingId: 'mfd-rev-pfd-map'");
        // Prevent PFD's 1000ms mfd_power_on / vc_screen_state non-reversionary reset timers from clearing .reversionary or Engine softkey on MFD
        code = code.replace(/'mfd_power_on'/g, "'wt_mfd_rev_ignore_power'");
        // Map MFD physical bezel controls (RANGE, JOYSTICK, FMS knobs, FPL, PROC, D->, MENU, ENT, CLR, XPDR) to Reversionary PFD components
        code = code.replace(/AS1000_PFD_RANGE_(INC|DEC)/g, 'AS1000_MFD_RANGE_$1');
        code = code.replace(/AS1000_PFD_JOYSTICK_(PUSH|LEFT|UP|RIGHT|DOWN)/g, 'AS1000_MFD_JOYSTICK_$1');
        code = code.replace(/AS1000_PFD_FMS_(Upper_INC|Upper_DEC|Lower_INC|Lower_DEC|Upper_PUSH)/g, 'AS1000_MFD_FMS_$1');
        code = code.replace(/AS1000_PFD_XPDR_(Small_INC|Small_DEC|Large_INC|Large_DEC)/g, 'AS1000_MFD_XPDR_$1');
        code = code.replace(/'AS1000_PFD_MENU_Push'/g, "'AS1000_MFD_MENU_Push'");
        code = code.replace(/'AS1000_PFD_CLR'/g, "'AS1000_MFD_CLR'");
        code = code.replace(/'AS1000_PFD_ENT_Push'/g, "'AS1000_MFD_ENT_Push'");
        code = code.replace(/'AS1000_PFD_DIRECTTO'/g, "'AS1000_MFD_DIRECTTO'");
        code = code.replace(/'AS1000_PFD_FPL_Push'/g, "'AS1000_MFD_FPL_Push'");
        code = code.replace(/'AS1000_PFD_PROC_Push'/g, "'AS1000_MFD_PROC_Push'");
        return code;
    }

    function setFailureTelemetrySimVar(name, unit, value) {
        if (failureRuntime.lastTelemetrySimVars[name] === value) {
            return;
        }
        failureRuntime.lastTelemetrySimVars[name] = value;
        safeSetSimVar(name, unit, value);
    }

    function shouldAllowMfdRevHardwareControl() {
        if (!failureRuntime.mfdReversionaryActive) {
            return false;
        }
        // Only let MFD's reversionary NavProcessor / Altimeter / XPDR execute hardware K-events (CRS/BARO/STD/CDI)
        // when PFD (GDU1) is actually failed/blanked. During manual DISPLAY BACKUP with a live PFD, PFD handles them once.
        try {
            const curEff = computeEffectiveAvionicsFailureState();
            return Boolean(curEff.gdu1Fail);
        } catch (e) {}
        return false;
    }

    function createMfdRevControlBus(baseBus) {
        const gatedControlTopics = {
            'hEvent': true,
            'std_baro_switch': true,
            'cdi_src_switch': true,
            'brg_src_switch': true,
            'dme_toggle': true,
            'xpdr_send_ident_1': true,
            'xpdr_code_set': true,
            'xpdr_state_set': true
        };
        const proxyBus = {
            on: function (topic, handler, paused) {
                if (gatedControlTopics[topic]) {
                    const wrapped = function (data) {
                        if (!shouldAllowMfdRevHardwareControl()) {
                            return;
                        }
                        return handler(data);
                    };
                    return baseBus.on(topic, wrapped, paused);
                }
                return baseBus.on(topic, handler, paused);
            },
            off: function (topic, handler) {
                return baseBus.off(topic, handler);
            },
            pub: function (topic, data, sync, cached) {
                if (failureRuntime.mfdRevMounted && !failureRuntime.mfdReversionaryActive) {
                    return;
                }
                const effectiveSync = sync && shouldAllowMfdRevHardwareControl();
                return baseBus.pub(topic, data, effectiveSync, cached);
            },
            getSubscriber: function () {
                return new sdk.EventSubscriber(proxyBus);
            },
            getPublisher: function () {
                return {
                    pub: function (topic, data, sync, cached) {
                        return proxyBus.pub(topic, data, sync, cached);
                    }
                };
            }
        };
        return proxyBus;
    }

    function setMfdRevHorizonAwake(awake) {
        try {
            const phd = failureRuntime.mfdRevHorizonRef && failureRuntime.mfdRevHorizonRef.instance;
            if (!phd) return;
            const fn = awake ? 'wake' : 'sleep';
            const sv = phd.synVisRef && phd.synVisRef.instance;
            const hr = sv && sv.horizonRef && sv.horizonRef.instance;
            if (hr && typeof hr[fn] === 'function') {
                hr[fn]();
            } else if (hr && hr.bingRef && hr.bingRef.instance && typeof hr.bingRef.instance[fn] === 'function') {
                hr.bingRef.instance[fn]();
            } else if (sv && typeof sv[fn] === 'function') {
                sv[fn]();
            } else if (typeof phd[fn] === 'function') {
                phd[fn]();
            }
        } catch (e) {}
    }

    function isMfdMenuSystemReady() {
        const menuSys = (failureRuntime.binder && failureRuntime.binder.menuSystem) || pluginMenuSystem;
        if (!menuSys) return false;
        try {
            if (typeof menuSys.getMenu === 'function' && menuSys.getMenu('navmap-root')) {
                return true;
            }
            if (menuSys.registeredMenus && menuSys.registeredMenus['navmap-root']) {
                return true;
            }
        } catch (e) {}
        return false;
    }

    function mountMfdReversionaryComponentsWithSources(pfdCssText, pfdJsText) {
        if (failureRuntime.mfdRevMounted) return true;
        if (typeof document === 'undefined' || !document.body || !document.head) return false;
        const mfd = document.querySelector('wtg1000-mfd');
        const garmin = window.garminsdk;
        if (!mfd || !mfd.bus || !mfd.planner || !mfd.fms || !mfd.airframeOptions || !sdk || !garmin) {
            return false;
        }
        const createdDomEls = [];
        const cleanupPartialMount = function () {
            for (let c = createdDomEls.length - 1; c >= 0; c--) {
                try {
                    const node = createdDomEls[c];
                    if (node && node.parentNode) node.parentNode.removeChild(node);
                } catch (e) {}
            }
            failureRuntime.mfdRevMounted = false;
            failureRuntime.mfdRevPfdMod = null;
            failureRuntime.mfdRevViewService = null;
            failureRuntime.mfdRevHorizonRef = null;
            failureRuntime.mfdRevHsiRef = null;
            failureRuntime.mfdRevMapInsetRef = null;
            failureRuntime.mfdRevBipRef = null;
            failureRuntime.mfdRevRootMenu = null;
        };

        try {
            // 1. Inject scoped PFD.css
            if (!document.getElementById('wt-mfd-pfd-scoped-css')) {
                const st = document.createElement('style');
                st.id = 'wt-mfd-pfd-scoped-css';
                st.textContent = scopePfdCssForMfdReversionary(pfdCssText);
                document.head.appendChild(st);
                createdDomEls.push(st);
            }
            // 2. Evaluate patched PFD.js in isolated closure (no global registerInstrument or window.g1000nxipfd side-effects)
            const patchedJs = patchPfdJsForMfdReversionary(pfdJsText);
            const evalFn = new Function(
                'msfssdk', 'garminsdk', 'registerInstrument',
                patchedJs + '\nreturn (typeof g1000nxipfd !== "undefined" ? g1000nxipfd : null);'
            );
            const pfdMod = evalFn(sdk, garmin, function () {});
            if (!pfdMod || !pfdMod.PrimaryHorizonDisplay || !pfdMod.HSI) {
                cleanupPartialMount();
                return false;
            }
            failureRuntime.mfdRevPfdMod = pfdMod;
            patchMapDataIntegrityForMod(pfdMod);
            // 3. Create PFD DOM containers inside MFD's #Electricity & #InstrumentsContainer
            const elecEl = document.getElementById('Electricity');
            const instrEl = document.getElementById('InstrumentsContainer');
            const navComEl = document.getElementById('NavComBox');
            if (!elecEl || !instrEl || !navComEl) {
                cleanupPartialMount();
                return false;
            }

            let horizonEl = document.getElementById('HorizonContainer');
            if (!horizonEl) {
                horizonEl = document.createElement('div');
                horizonEl.id = 'HorizonContainer';
                elecEl.insertBefore(horizonEl, instrEl);
                createdDomEls.push(horizonEl);
            }

            let revInstrEl = document.getElementById('wt-mfd-rev-instruments');
            if (!revInstrEl) {
                revInstrEl = document.createElement('div');
                revInstrEl.id = 'wt-mfd-rev-instruments';
                const softKeysEl = document.getElementById('SoftKeys');
                if (softKeysEl && softKeysEl.parentNode === instrEl) {
                    instrEl.insertBefore(revInstrEl, softKeysEl);
                } else {
                    instrEl.appendChild(revInstrEl);
                }
                createdDomEls.push(revInstrEl);
            }

            let casEl = document.getElementById('cas');
            if (!casEl) {
                casEl = document.createElement('div');
                casEl.id = 'cas';
                instrEl.appendChild(casEl);
                createdDomEls.push(casEl);
            }
            let warnEl = document.getElementById('warnings');
            if (!warnEl) {
                warnEl = document.createElement('div');
                warnEl.id = 'warnings';
                instrEl.appendChild(warnEl);
                createdDomEls.push(warnEl);
            }

            // 4. Construct PFD-specific backplane instruments & controllers on MFD's bus
            // Note: revControlBus filters hardware H-events / CRS / BARO / STD / CDI commands when inactive or when PFD is alive!
            // Note: NavIndicatorController must defer initial cached bus notifications until HSI/VDI/FMA refs are rendered!
            const bus = mfd.bus;
            const revControlBus = createMfdRevControlBus(bus);
            const revG1000Publisher = {
                publishEvent: function (topic, data) {
                    // Keep PFD popup softkeys (Alerts / ADF-DME / Tmr-Ref / Nearest) local to MFD so manual DISPLAY BACKUP
                    // never triggers popups on a live PFD!
                    if (topic === 'pfd_alert_push' || topic === 'pfd_dme_push' || topic === 'pfd_timerref_push' || topic === 'pfd_nearest_push') {
                        try { bus.pub(topic, data, false, false); } catch (e) {}
                        return;
                    }
                    if (mfd.g1000ControlPublisher && typeof mfd.g1000ControlPublisher.publishEvent === 'function') {
                        return mfd.g1000ControlPublisher.publishEvent(topic, data);
                    }
                    try { bus.pub(topic, data, true, false); } catch (e) {}
                }
            };
            const navProc = new sdk.NavProcessor(revControlBus, new pfdMod.NPConfig(revControlBus, mfd.planner));
            const xpdrInst = new sdk.XPDRInstrument(revControlBus);
            const ctrlSurfPub = sdk.ControlSurfacesPublisher ? new sdk.ControlSurfacesPublisher(bus, 3) : null;
            const casXmlLogicHost = new sdk.CompositeLogicXMLHost();
            const alertsSubj = new pfdMod.AlertsSubject(bus);
            if (pfdMod.CasAlertsBridge) {
                try { new pfdMod.CasAlertsBridge(bus); } catch (e) {}
            }
            const deferredNavSubs = [];
            const deferredNavBus = {
                on: function (topic, handler, paused) {
                    const sub = bus.on(topic, handler, true);
                    if (!paused) {
                        deferredNavSubs.push(sub);
                    }
                    return sub;
                },
                off: function (topic, handler) {
                    return bus.off(topic, handler);
                },
                pub: function (topic, data, sync, cached) {
                    return bus.pub(topic, data, sync, cached);
                },
                getSubscriber: function () {
                    return new sdk.EventSubscriber(deferredNavBus);
                },
                getPublisher: function () {
                    return bus.getPublisher();
                }
            };
            const navIndCtrl = new garmin.NavIndicatorController(deferredNavBus, mfd.fms);
            navIndCtrl.bus = bus;
            const iasDataProvider = new pfdMod.G1000AirspeedIndicatorDataProvider(bus, mfd.airframeOptions.airspeedIndicatorConfig);
            const vSpeedMgr = new pfdMod.VSpeedUserSettingManager(bus, mfd.airframeOptions.vSpeedGroups);

            // 5. Render 100% genuine Working Title PFD components (Figure 1-5 Reversionary Mode layout)
            const FS = sdk.FSComponent;
            const horizonRef = FS.createRef();
            const hsiRef = FS.createRef();
            const mapInsetRef = FS.createRef();
            const bipRef = FS.createRef();
            failureRuntime.mfdRevHorizonRef = horizonRef;
            failureRuntime.mfdRevHsiRef = hsiRef;
            failureRuntime.mfdRevMapInsetRef = mapInsetRef;
            failureRuntime.mfdRevBipRef = bipRef;

            FS.render(FS.buildComponent(pfdMod.PrimaryHorizonDisplay, {
                ref: horizonRef,
                bus: bus,
                fms: mfd.fms,
                flightPlanner: mfd.planner,
                hasRadioAltimeter: mfd.airframeOptions.hasRadioAltimeter
            }), horizonEl);
            FS.render(FS.buildComponent(pfdMod.HSI, {
                ref: hsiRef,
                bus: bus,
                flightPlanner: mfd.planner,
                navIndicatorController: navIndCtrl,
                tas: mfd.tas,
                unitsSettingManager: garmin.UnitsUserSettings.getManager(bus)
            }), revInstrEl);
            FS.render(FS.buildComponent(pfdMod.FlightDirector, { bus: bus }), revInstrEl);
            FS.render(FS.buildComponent(pfdMod.G1000AirspeedIndicator, {
                dataProvider: iasDataProvider,
                config: mfd.airframeOptions.airspeedIndicatorConfig,
                vSpeedSettingManager: vSpeedMgr,
                declutter: sdk.Subject.create(false)
            }), revInstrEl);
            FS.render(FS.buildComponent(pfdMod.VerticalSpeedIndicator, {
                bus: bus,
                navIndicatorController: navIndCtrl
            }), revInstrEl);
            FS.render(FS.buildComponent(pfdMod.Altimeter, {
                bus: revControlBus,
                g1000Publisher: revG1000Publisher,
                hasRadioAltimeter: mfd.airframeOptions.hasRadioAltimeter
            }), revInstrEl);
            FS.render(FS.buildComponent(pfdMod.MarkerBeacon, { bus: bus }), revInstrEl);
            FS.render(FS.buildComponent(pfdMod.DMEWindow, { bus: bus, navIndicatorController: navIndCtrl }), revInstrEl);
            FS.render(FS.buildComponent(pfdMod.VerticalDeviation, { bus: bus, navIndicatorController: navIndCtrl }), revInstrEl);
            FS.render(FS.buildComponent(pfdMod.Fma, {
                bus: bus,
                planner: mfd.planner,
                navController: navIndCtrl
            }), navComEl);
            FS.render(FS.buildComponent(pfdMod.BottomInfoPanel, {
                ref: bipRef,
                bus: bus,
                controlPublisher: mfd.controlPublisher,
                unitsSettingManager: garmin.UnitsUserSettings.getManager(bus)
            }), revInstrEl);
            FS.render(FS.buildComponent(pfdMod.WindOverlay, { bus: bus }), revInstrEl);
            FS.render(FS.buildComponent(pfdMod.MapInset, {
                ref: mapInsetRef,
                bus: bus,
                flightPlanner: mfd.planner,
                tas: mfd.tas
            }), revInstrEl);
            FS.render(FS.buildComponent(pfdMod.CAS, {
                bus: bus,
                logicHandler: casXmlLogicHost,
                annunciations: mfd.airframeOptions.annunciationConfig,
                cautionSoundId: 'tone_caution',
                warningSoundId: 'tone_warning'
            }), casEl);
            FS.render(FS.buildComponent(pfdMod.WarningDisplay, {
                bus: bus,
                logicHandler: casXmlLogicHost,
                warnings: mfd.airframeOptions.warningConfig
            }), warnEl);

            // 5b. Now that HSI, VDI, DMEWindow, VSI, and FMA refs are mounted, resume NavIndicatorController subscriptions & init backplane instruments
            for (let i = 0; i < deferredNavSubs.length; i++) {
                try { deferredNavSubs[i].resume(true); } catch (e) {}
            }
            navProc.init();
            try {
                if (typeof SimVar !== 'undefined') {
                    const gpsDrives = Number(SimVar.GetSimVarValue('GPS DRIVES NAV1', 'Bool') || 0) > 0;
                    const navSel = Number(SimVar.GetSimVarValue('AUTOPILOT NAV SELECTED', 'Number') || 1);
                    if (!gpsDrives && navSel === 2 && typeof navProc.switchCdiSrc === 'function') {
                        navProc.switchCdiSrc(1);
                    }
                }
            } catch (e) {}
            xpdrInst.init();
            if (ctrlSurfPub) {
                if (typeof ctrlSurfPub.init === 'function') ctrlSurfPub.init();
                if (typeof ctrlSurfPub.startPublish === 'function') ctrlSurfPub.startPublish();
            }
            iasDataProvider.init();

            // Drive NavProcessor, XPDRInstrument, ControlSurfacesPublisher, and CAS XML logic ONLY while MFD Reversionary is active
            bus.getSubscriber().on('simTimeHiFreq').handle(function () {
                if (!failureRuntime.mfdReversionaryActive) {
                    return;
                }
                try { navProc.onUpdate(); } catch (e) {}
                try { xpdrInst.onUpdate(); } catch (e) {}
                try { if (ctrlSurfPub) ctrlSurfPub.onUpdate(); } catch (e) {}
                try { casXmlLogicHost.update(mfd.deltaTime || 33); } catch (e) {}
            });

            // Ensure DA/MDA altitude units match user settings
            try {
                garmin.UnitsUserSettings.getManager(bus).altitudeUnits.sub(function (u) {
                    const minsPub = bus.getPublisher();
                    if (u === sdk.UnitType.FOOT) minsPub.pub('set_da_distance_unit', 'feet', false, true);
                    else if (u === sdk.UnitType.METER) minsPub.pub('set_da_distance_unit', 'meters', false, true);
                }, true);
            } catch (e) {}

            // 6. Initialize isolated Reversionary PFDViewService on MFD (active ONLY while mfdReversionaryActive === true)
            if (pfdMod.PFDViewService) {
                const revPopupTopics = {
                    'pfd_alert_push': true,
                    'pfd_dme_push': true,
                    'pfd_timerref_push': true,
                    'pfd_nearest_push': true
                };
                const revVsBus = {
                    on: function (topic, handler, paused) {
                        if (revPopupTopics[topic]) {
                            const wrapped = function (data) {
                                if (!failureRuntime.mfdReversionaryActive) return;
                                return handler(data);
                            };
                            return bus.on(topic, wrapped, paused);
                        }
                        return bus.on(topic, handler, paused);
                    },
                    off: function (topic, handler) { return bus.off(topic, handler); },
                    pub: function (topic, data, sync, cached) { return bus.pub(topic, data, sync, cached); },
                    getSubscriber: function () { return new sdk.EventSubscriber(revVsBus); },
                    getPublisher: function () { return bus.getPublisher(); }
                };
                const revVs = new pfdMod.PFDViewService(revVsBus);
                const origRevInteraction = revVs.onInteractionEvent.bind(revVs);
                revVs.onInteractionEvent = function (hEvt) {
                    if (!failureRuntime.mfdReversionaryActive) return false;
                    return origRevInteraction(hEvt);
                };
                if (mfd.viewService && !mfd.viewService.__wtRevGuarded) {
                    mfd.viewService.__wtRevGuarded = true;
                    const origMfdInteraction = mfd.viewService.onInteractionEvent.bind(mfd.viewService);
                    mfd.viewService.onInteractionEvent = function (hEvt) {
                        if (failureRuntime.mfdReversionaryActive) return false;
                        return origMfdInteraction(hEvt);
                    };
                }
                const facLoader = mfd.loader || new sdk.FacilityLoader(sdk.FacilityRepository.getRepository(bus));
                revVs.registerView('FPL', function () { return FS.buildComponent(pfdMod.FPL, { viewService: revVs, bus: bus, fms: mfd.fms, title: 'Flight Plan', showTitle: true }); });
                revVs.registerView('PROC', function () { return FS.buildComponent(pfdMod.PFDProc, { viewService: revVs, title: 'Procedures', showTitle: true, fms: mfd.fms }); });
                revVs.registerView('DirectTo', function () { return FS.buildComponent(pfdMod.PFDDirectTo, { viewService: revVs, bus: bus, fms: mfd.fms, title: 'Direct To', showTitle: true }); });
                revVs.registerView('WptInfo', function () { return FS.buildComponent(pfdMod.PFDWptInfo, { viewService: revVs, bus: bus, title: 'Waypoint Information', showTitle: true }); });
                revVs.registerView('MessageDialog', function () { return FS.buildComponent(pfdMod.MessageDialog, { viewService: revVs, title: '', showTitle: false }); });
                revVs.registerView('SetRunway', function () { return FS.buildComponent(pfdMod.PFDSetRunway, { viewService: revVs, title: 'Set Runway', showTitle: true }); });
                revVs.registerView('SelectDeparture', function () { return FS.buildComponent(pfdMod.PFDSelectDepartureView, { viewService: revVs, bus: bus, fms: mfd.fms, calculator: mfd.calculator, title: 'Select Departure', showTitle: true }); });
                revVs.registerView('SelectApproach', function () { return FS.buildComponent(pfdMod.PFDSelectApproachView, { viewService: revVs, bus: bus, fms: mfd.fms, calculator: mfd.calculator, title: 'Select Approach', showTitle: true, hasRadioAltimeter: mfd.airframeOptions.hasRadioAltimeter }); });
                revVs.registerView('SelectArrival', function () { return FS.buildComponent(pfdMod.PFDSelectArrivalView, { viewService: revVs, bus: bus, fms: mfd.fms, calculator: mfd.calculator, title: 'Select Arrival', showTitle: true }); });
                revVs.registerView(pfdMod.ContextMenuDialog.name, function () { return FS.buildComponent(pfdMod.ContextMenuDialog, { viewService: revVs, title: '', showTitle: false, upperKnobCanScroll: true }); });
                revVs.registerView('PageMenuDialog', function () { return FS.buildComponent(pfdMod.PFDPageMenuDialog, { viewService: revVs, title: 'Page Menu', showTitle: true }); });
                revVs.registerView(pfdMod.TimerRef.name, function () { return FS.buildComponent(pfdMod.TimerRef, { viewService: revVs, title: 'TimerRef', showTitle: false, bus: bus, vSpeedSettingManager: vSpeedMgr, unitsSettingManager: garmin.UnitsUserSettings.getManager(bus), hasRadioAltimeter: mfd.airframeOptions.hasRadioAltimeter }); });
                revVs.registerView(pfdMod.ADFDME.name, function () { return FS.buildComponent(pfdMod.ADFDME, { viewService: revVs, bus: bus, title: 'ADF/DME TUNING', showTitle: true, navIndicatorController: navIndCtrl }); });
                revVs.registerView('WptDup', function () { return FS.buildComponent(pfdMod.PFDWptDupDialog, { viewService: revVs, title: 'Duplicate Waypoints', showTitle: true }); });
                revVs.registerView(pfdMod.Nearest.name, function () { return FS.buildComponent(pfdMod.Nearest, { viewService: revVs, bus: bus, loader: facLoader, publisher: mfd.controlPublisher, title: 'Nearest Airports', showTitle: true }); });
                revVs.registerView(pfdMod.PFDSetup.name, function () { return FS.buildComponent(pfdMod.PFDSetup, { viewService: revVs, title: 'PFD Setup Menu', showTitle: true, bus: bus }); });
                revVs.registerView(pfdMod.Alerts.name, function () { return FS.buildComponent(pfdMod.Alerts, { data: alertsSubj, viewService: revVs, title: 'Alerts', showTitle: true }); });
                revVs.registerView('SelectAirway', function () { return FS.buildComponent(pfdMod.PFDSelectAirway, { viewService: revVs, title: 'Select Airway', showTitle: true, fms: mfd.fms }); });
                revVs.registerView('HoldAt', function () { return FS.buildComponent(pfdMod.PFDHold, { viewService: revVs, title: 'Hold at', showTitle: true, fms: mfd.fms, bus: bus }); });
                failureRuntime.mfdRevViewService = revVs;
            }

            // 7. Register Reversionary PFD SoftKey menus on MFD's SoftKeyMenuSystem
            const menuSys = (failureRuntime.binder && failureRuntime.binder.menuSystem) || pluginMenuSystem;
            if (menuSys && typeof menuSys.addMenu === 'function') {
                const revRoot = new pfdMod.RootMenu(menuSys, mfd.controlPublisher, revG1000Publisher, bus);
                revRoot.getItem(0).label.set('Engine');
                const revEngHandler = function () { triggerAircraftEngineSoftkey(menuSys, revEngHandler); };
                revRoot.getItem(0).handler = revEngHandler;
                if (pfdMod.PFDUserSettings && pfdMod.PfdMapLayoutSettingMode) {
                    const mapLayoutSetting = pfdMod.PFDUserSettings.getManager(bus).getSetting('mapLayout');
                    revRoot.getItem(2).handler = function () {
                        mapLayoutSetting.value = (mapLayoutSetting.value === pfdMod.PfdMapLayoutSettingMode.TFC)
                            ? pfdMod.PfdMapLayoutSettingMode.Inset
                            : pfdMod.PfdMapLayoutSettingMode.TFC;
                    };
                }
                failureRuntime.mfdRevRootMenu = revRoot;
                menuSys.addMenu('rev-pfd-root', revRoot);
                menuSys.addMenu('map-hsi', new pfdMod.MapHSIMenu(menuSys));
                menuSys.addMenu('map-hsi-layout', new pfdMod.MapHSILayoutMenu(menuSys));
                menuSys.addMenu('pfd-opt', new pfdMod.PFDOptMenu(menuSys, mfd.controlPublisher, revG1000Publisher, bus));
                menuSys.addMenu('svt', new pfdMod.SVTMenu(menuSys));
                menuSys.addMenu('wind', new pfdMod.WindMenu(menuSys));
                menuSys.addMenu('alt-units', new pfdMod.ALTUnitsMenu(menuSys));
                menuSys.addMenu('xpdr', new pfdMod.XPDRMenu(menuSys, mfd.controlPublisher, revG1000Publisher, bus));
                menuSys.addMenu('xpdr-code', new pfdMod.XPDRCodeMenu(menuSys, bus, revG1000Publisher));
            }

            // Sync radio states & active CDI source immediately
            try {
                mfd.controlPublisher.publishEvent('publish_radio_states', true);
                mfd.controlPublisher.publishEvent('init_cdi', true);
            } catch (e) {}

            // Replay existing alerts locally into MFD's AlertsSubject so Alerts softkey & popup are populated immediately
            try {
                const pub = bus.getPublisher();
                const curEff = computeEffectiveAvionicsFailureState();
                const alerts = buildExpectedSystemAlerts(curEff);
                for (let i = 0; i < alerts.length; i++) {
                    pub.pub('alerts_push', { key: alerts[i].key, title: alerts[i].title, message: alerts[i].message }, false, false);
                }
            } catch (e) {}

            failureRuntime.mfdRevMounted = true;
            return true;
        } catch (err) {
            console.error('WTG1000NxiEnhancements: mountMfdReversionaryComponentsWithSources failed', err);
            cleanupPartialMount();
            return false;
        }
    }

    function fetchTextFileViaXhr(url, onDone) {
        try {
            if (typeof XMLHttpRequest === 'undefined') {
                onDone(null);
                return;
            }
            const xhr = new XMLHttpRequest();
            xhr.open('GET', url, true);
            xhr.onreadystatechange = function () {
                if (xhr.readyState === 4) {
                    if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.responseText)) {
                        onDone(xhr.responseText);
                    } else {
                        onDone(null);
                    }
                }
            };
            xhr.onerror = function () { onDone(null); };
            xhr.send();
        } catch (e) {
            onDone(null);
        }
    }

    function buildPfdAssetUrlCandidates(ext) {
        const isV2 = isWtg1000V2Runtime();
        const list = [];
        const add = function (u) { if (u && list.indexOf(u) < 0) list.push(u); };
        try {
            if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
                const sel = ext === 'css' ? 'link[href]' : 'script[src]';
                const attr = ext === 'css' ? 'href' : 'src';
                const nodes = document.querySelectorAll(sel);
                for (let i = 0; i < nodes.length; i++) {
                    const raw = String(nodes[i].getAttribute ? (nodes[i].getAttribute(attr) || '') : (nodes[i][attr] || ''));
                    if (/\/wtg1000v?2?\/mfd\/mfd\.(css|js)$/i.test(raw)) {
                        add(raw.replace(/\/mfd\/mfd\.(css|js)$/i, function (m) {
                            return m.replace(/mfd/gi, function (tok) { return tok === tok.toUpperCase() ? 'PFD' : 'pfd'; });
                        }));
                    }
                }
            }
        } catch (e) {}
        if (isV2) {
            if (ext === 'css') {
                add('/pages/vcockpit/instruments/navsystems/wtg1000v2/pfd/PFD.css');
                add('/pages/vcockpit/instruments/navsystems/wtg1000v2/pfd/pfd.css');
                add('/Pages/VCockpit/Instruments/NavSystems/WTG1000v2/PFD/PFD.css');
            } else {
                add('/pages/vcockpit/instruments/navsystems/wtg1000v2/pfd/pfd.js');
                add('/pages/vcockpit/instruments/navsystems/wtg1000v2/pfd/PFD.js');
                add('/Pages/VCockpit/Instruments/NavSystems/WTG1000v2/PFD/PFD.js');
            }
        } else {
            if (ext === 'css') {
                add('/Pages/VCockpit/Instruments/NavSystems/WTG1000/PFD/PFD.css');
            } else {
                add('/Pages/VCockpit/Instruments/NavSystems/WTG1000/PFD/PFD.js');
            }
        }
        return list;
    }

    function fetchFirstTextViaXhr(urls, onDone) {
        let idx = 0;
        const next = function () {
            if (idx >= urls.length) {
                onDone(null);
                return;
            }
            const url = urls[idx++];
            fetchTextFileViaXhr(url, function (txt) {
                if (txt) {
                    onDone(txt);
                } else {
                    next();
                }
            });
        };
        next();
    }

    function ensureMfdNativeReversionaryMounted(onReady) {
        if (failureRuntime.mfdRevMounted) {
            if (typeof onReady === 'function') onReady(true);
            return;
        }
        if (typeof onReady === 'function') {
            failureRuntime.mfdRevCallbacks.push(onReady);
        }
        if (failureRuntime.mfdRevLoading) return;
        failureRuntime.mfdRevLoading = true;

        const finishAll = function (ok) {
            failureRuntime.mfdRevLoading = false;
            const cbs = failureRuntime.mfdRevCallbacks.slice();
            failureRuntime.mfdRevCallbacks.length = 0;
            for (let i = 0; i < cbs.length; i++) {
                try { cbs[i](ok); } catch (e) {}
            }
        };

        const cssUrls = buildPfdAssetUrlCandidates('css');
        const jsUrls = buildPfdAssetUrlCandidates('js');

        fetchFirstTextViaXhr(cssUrls, function (cssText) {
            if (!cssText) {
                finishAll(false);
                return;
            }
            fetchFirstTextViaXhr(jsUrls, function (jsText) {
                if (!jsText) {
                    finishAll(false);
                    return;
                }
                let ok = false;
                try {
                    ok = mountMfdReversionaryComponentsWithSources(cssText, jsText);
                } catch (e) {
                    console.error('WTG1000NxiEnhancements: mountMfdReversionaryComponentsWithSources error', e);
                }
                finishAll(ok);
            });
        });
    }

    function syncMfdNativeReversionaryMode(eff) {
        if (!failureRuntime.isMfd || typeof document === 'undefined' || !document.body) return true;
        const wantRev = Boolean(eff.mfdReversionary);
        if (!wantRev && !failureRuntime.mfdReversionaryActive) {
            failureRuntime.mfdRevPendingUntilMenuInit = false;
            return true;
        }
        if (wantRev && failureRuntime.mfdReversionaryActive && failureRuntime.mfdRevMounted) {
            return true;
        }

        const mfd = typeof document.querySelector === 'function' ? document.querySelector('wtg1000-mfd') : null;
        const menuSys = (failureRuntime.binder && failureRuntime.binder.menuSystem) || pluginMenuSystem;

        if (!wantRev) {
            failureRuntime.mfdReversionaryActive = false;
            failureRuntime.mfdRevPendingUntilMenuInit = false;
            if (document.body.classList) {
                document.body.classList.remove('wt-mfd-reversionary-active');
            }
            if (typeof document.body.removeAttribute === 'function') {
                document.body.removeAttribute('reversionary');
            }
            setMfdRevHorizonAwake(false);
            try {
                if (failureRuntime.mfdRevViewService) {
                    failureRuntime.mfdRevViewService.clearStack(true);
                }
                if (failureRuntime.mfdRevMapInsetRef && failureRuntime.mfdRevMapInsetRef.instance) {
                    failureRuntime.mfdRevMapInsetRef.instance.setVisible(false);
                }
                if (failureRuntime.mfdRevHsiRef && failureRuntime.mfdRevHsiRef.instance && failureRuntime.mfdRevHsiRef.instance.mapRef && failureRuntime.mfdRevHsiRef.instance.mapRef.instance) {
                    failureRuntime.mfdRevHsiRef.instance.mapRef.instance.setVisible(false);
                }
            } catch (e) {}
            try {
                const mfdMod = window.g1000nximfd || {};
                const enginePageVal = (mfdMod.EISPageTypes && mfdMod.EISPageTypes.Engine !== undefined) ? mfdMod.EISPageTypes.Engine : 0;
                if (failureRuntime.bus && typeof failureRuntime.bus.getPublisher === 'function') {
                    failureRuntime.bus.getPublisher().pub('eis_page_select', enginePageVal, false, true);
                }
            } catch (e) {}
            try {
                if (menuSys && typeof menuSys.clear === 'function') {
                    menuSys.clear();
                    menuSys.pushMenu('navmap-root');
                }
                if (mfd && mfd.viewService && typeof mfd.viewService.open === 'function') {
                    mfd.viewService.open(failureRuntime.mfdSavedPageKey || 'NavMapPage');
                }
            } catch (e) {}
            return true;
        }

        // Defer boot-time MFD reversionary activation until MFD's navmap-root softkey menu is registered
        if (!isMfdMenuSystemReady()) {
            failureRuntime.mfdRevPendingUntilMenuInit = true;
            return false;
        }
        failureRuntime.mfdRevPendingUntilMenuInit = false;

        if (!failureRuntime.mfdRevMounted && failureRuntime.mfdRevRetryAfterMs && Date.now() < failureRuntime.mfdRevRetryAfterMs) {
            return false;
        }

        // Entering MFD Reversionary Mode
        ensureMfdNativeReversionaryMounted(function (ok) {
            if (!ok) {
                failureRuntime.mfdRevRetryAfterMs = Date.now() + 2000;
                failureRuntime.lastStateSig = '';
                return;
            }
            failureRuntime.mfdRevRetryAfterMs = 0;
            const latestEff = computeEffectiveAvionicsFailureState();
            if (!latestEff.mfdReversionary) {
                setMfdRevHorizonAwake(false);
                return;
            }
            if (failureRuntime.mfdReversionaryActive) return;
            failureRuntime.mfdReversionaryActive = true;

            const curMfd = document.querySelector('wtg1000-mfd');
            if (curMfd && curMfd.viewService) {
                try {
                    const curPage = curMfd.viewService.openPageKey ? curMfd.viewService.openPageKey.get() : '';
                    if (curPage) failureRuntime.mfdSavedPageKey = curPage;
                    curMfd.viewService.clearStack(true);
                } catch (e) {}
            }

            if (document.body.classList) {
                document.body.classList.add('wt-mfd-reversionary-active');
            }
            if (typeof document.body.setAttribute === 'function') {
                document.body.setAttribute('reversionary', 'true');
            }

            setMfdRevHorizonAwake(true);

            // Configure Reversionary OAT & Inset Map layout immediately (matching Garmin Fig. 1-5)
            try {
                const pfdMod = failureRuntime.mfdRevPfdMod;
                if (curMfd && pfdMod && pfdMod.PFDUserSettings && pfdMod.PfdMapLayoutSettingMode) {
                    const mapLayoutSetting = pfdMod.PFDUserSettings.getManager(curMfd.bus).getSetting('mapLayout');
                    if (!failureRuntime.mfdFirstRevEntryDone) {
                        failureRuntime.mfdFirstRevEntryDone = true;
                        if (mapLayoutSetting.value === pfdMod.PfdMapLayoutSettingMode.Off) {
                            mapLayoutSetting.value = pfdMod.PfdMapLayoutSettingMode.Inset;
                        }
                    }
                    const mode = mapLayoutSetting.value;
                    if (failureRuntime.mfdRevMapInsetRef && failureRuntime.mfdRevMapInsetRef.instance) {
                        const mi = failureRuntime.mfdRevMapInsetRef.instance;
                        if (mi.el && mi.el.instance) mi.el.instance.classList.add('reversionary');
                        if (mi.mapSize) mi.mapSize.set(312, 230);
                        mi.setVisible(mode === pfdMod.PfdMapLayoutSettingMode.Inset || mode === pfdMod.PfdMapLayoutSettingMode.TFC);
                    }
                    if (failureRuntime.mfdRevHsiRef && failureRuntime.mfdRevHsiRef.instance && failureRuntime.mfdRevHsiRef.instance.mapRef && failureRuntime.mfdRevHsiRef.instance.mapRef.instance) {
                        failureRuntime.mfdRevHsiRef.instance.mapRef.instance.setVisible(mode === pfdMod.PfdMapLayoutSettingMode.HSI);
                    }
                }
                if (failureRuntime.mfdRevBipRef && failureRuntime.mfdRevBipRef.instance && failureRuntime.mfdRevBipRef.instance.tempBox && failureRuntime.mfdRevBipRef.instance.tempBox.instance) {
                    failureRuntime.mfdRevBipRef.instance.tempBox.instance.classList.add('reversionary');
                }
                if (failureRuntime.mfdRevRootMenu) {
                    const curMenuSysForEng = (failureRuntime.binder && failureRuntime.binder.menuSystem) || pluginMenuSystem;
                    failureRuntime.mfdRevRootMenu.getItem(0).label.set('Engine');
                    const revEngHandler = function () { triggerAircraftEngineSoftkey(curMenuSysForEng, revEngHandler); };
                    failureRuntime.mfdRevRootMenu.getItem(0).handler = revEngHandler;
                }
            } catch (e) {}

            try {
                const curMenuSys = (failureRuntime.binder && failureRuntime.binder.menuSystem) || pluginMenuSystem;
                if (curMenuSys && typeof curMenuSys.clear === 'function') {
                    curMenuSys.clear();
                    curMenuSys.pushMenu('rev-pfd-root');
                }
            } catch (e) {}

            // Force immediate failure/Red-X/integrity pass onto the newly mounted Reversionary PFD instruments
            if (latestEff.hasModLruOrExtraFail || failureRuntime.hasEverAppliedFailure) {
                failureRuntime.lastStateSig = '';
                failureRuntime.lastBusStates = {};
                applyAvionicsFailureStateToDisplay(latestEff);
            }
        });
        return Boolean(failureRuntime.mfdRevMounted && failureRuntime.mfdReversionaryActive);
    }

    function publishLiveReversionaryDomTelemetry() {
        try {
            if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
            if (failureRuntime.isMfd) {
                setFailureTelemetrySimVar('L:WTG1000_DBG_MFD_REV_MOUNTED', 'Number', failureRuntime.mfdRevMounted ? 1 : 0);
                setFailureTelemetrySimVar('L:WTG1000_DBG_MFD_REV_ACTIVE', 'Number', failureRuntime.mfdReversionaryActive ? 1 : 0);
                if (!failureRuntime.mfdReversionaryActive) {
                    setFailureTelemetrySimVar('L:WTG1000_DBG_MFD_REV_DOM_MASK', 'Number', 0);
                    return;
                }
                const rectOf = function (sel) {
                    const el = document.querySelector(sel);
                    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
                    return el.getBoundingClientRect();
                };
                let mask = 0;
                const rHorWrap = rectOf('#HorizonContainer');
                const rAtt = rectOf('#HorizonContainer .attitude-container');
                if (rHorWrap && rHorWrap.width >= 1000 && rHorWrap.height >= 750 && rAtt && rAtt.left >= 240 && rAtt.width >= 400 && rAtt.height >= 300) mask |= 1;
                const rAs = rectOf('.airspeed');
                if (rAs && rAs.left >= 150 && rAs.width >= 80 && rAs.height >= 350) mask |= 2;
                const rAlt = rectOf('.altimeter');
                if (rAlt && rAlt.left >= 680 && rAlt.width >= 100 && rAlt.height >= 350) mask |= 4;
                const rVsi = rectOf('.vsi-container');
                if (rVsi && rVsi.left >= 790 && rVsi.height >= 250) mask |= 8;
                const rHsi = rectOf('#HSI');
                if (rHsi && rHsi.width >= 300 && rHsi.height >= 300) mask |= 16;
                const rFma = rectOf('#NavComBoxCenter');
                const rNdb = rectOf('#NavComBox .nav-data-bar-container');
                if (rFma && rFma.left >= 250 && rFma.width >= 490 && rFma.height >= 50 && (!rNdb || rNdb.width === 0)) mask |= 32;
                const rOat = rectOf('.bottom-info-panel .bip-temp-box');
                const rXpdr = rectOf('.xpdr-container');
                if (rOat && rOat.left >= 150 && rOat.width >= 95 && rXpdr && rXpdr.width >= 100) mask |= 64;
                const rInset = rectOf('.map-inset.reversionary');
                if (rInset && rInset.width >= 308 && rInset.height >= 225 && rInset.right >= 1000) mask |= 128;
                const rEis = rectOf('.eis');
                if (rEis && rEis.left < 10 && rEis.width >= 145 && rEis.height >= 550) mask |= 256;
                const skLabels = typeof document.querySelectorAll === 'function' ? document.querySelectorAll('.softkey-tab-label') : [];
                if (skLabels.length >= 12 && skLabels[0].textContent === 'Engine' && skLabels[1].textContent === 'Map/HSI' && skLabels[5].textContent === 'CDI') mask |= 512;
                setFailureTelemetrySimVar('L:WTG1000_DBG_MFD_REV_DOM_MASK', 'Number', mask);
            } else if (failureRuntime.isPfd) {
                if (!failureRuntime.pfdReversionaryActive) {
                    setFailureTelemetrySimVar('L:WTG1000_DBG_PFD_REV_DOM_OK', 'Number', 0);
                } else {
                    const rectOf = function (sel) {
                        const el = document.querySelector(sel);
                        if (!el || typeof el.getBoundingClientRect !== 'function') return null;
                        return el.getBoundingClientRect();
                    };
                    const rEis = rectOf('.eis:not(.hidden)');
                    const rOat = rectOf('.bip-temp-box.reversionary');
                    const ok = (rEis && rEis.width >= 140 && rEis.height >= 500 && rOat && rOat.left >= 150) ? 1 : 0;
                    setFailureTelemetrySimVar('L:WTG1000_DBG_PFD_REV_DOM_OK', 'Number', ok);
                }
            }
        } catch (e) {}
    }

    function pubSystemStateIfChanged(pub, key, topic, index, desiredState) {
        const prev = failureRuntime.lastBusStates[key] || 'On';
        if (prev === desiredState) return;
        failureRuntime.lastBusStates[key] = desiredState;
        failureRuntime.applyingBusGuard = true;
        try {
            pub.pub(topic, { index: index, previous: prev || 'On', current: desiredState }, false, true);
        } catch (e) {}
        failureRuntime.applyingBusGuard = false;
    }

    function enforceAutopilotFailureLimits(eff) {
        if (typeof SimVar === 'undefined' || (!failureRuntime.isPfd && !eff.gdu1Fail)) return;
        try {
            const apOn = Number(SimVar.GetSimVarValue('AUTOPILOT MASTER', 'Bool') || 0) > 0;
            if (apOn && eff.apMustDisconnect) {
                SimVar.SetSimVarValue('K:AUTOPILOT_OFF', 'Number', 0);
                return;
            }
            if (apOn && eff.hdgInvalid) {
                const hdgLock = Number(SimVar.GetSimVarValue('AUTOPILOT HEADING LOCK', 'Bool') || 0) > 0;
                if (hdgLock) SimVar.SetSimVarValue('K:AP_HDG_HOLD_OFF', 'Number', 0);
            }
            if (apOn && eff.cdiNeedleHidden) {
                const navLock = Number(SimVar.GetSimVarValue('AUTOPILOT NAV1 LOCK', 'Bool') || 0) > 0;
                if (navLock) SimVar.SetSimVarValue('K:AP_NAV1_HOLD_OFF', 'Number', 0);
            }
            if (apOn && (eff.gsInhibited || eff.gpInhibited)) {
                const aprHold = Number(SimVar.GetSimVarValue('AUTOPILOT APPROACH HOLD', 'Bool') || 0) > 0;
                const gsHold = Number(SimVar.GetSimVarValue('AUTOPILOT GLIDESLOPE HOLD', 'Bool') || 0) > 0;
                if (aprHold || gsHold) SimVar.SetSimVarValue('K:AP_APR_HOLD_OFF', 'Number', 0);
            }
        } catch (e) {}
    }

    function isMfdPhysicallyPowered(eff) {
        if (eff && eff.gdu2Fail) return false;
        if (failureRuntime.realMfdPowerOn === false) return false;
        try {
            if (typeof SimVar !== 'undefined') {
                const av1 = Number(SimVar.GetSimVarValue('CIRCUIT AVIONICS ON:1', 'Bool') || 0);
                const av2 = Number(SimVar.GetSimVarValue('CIRCUIT AVIONICS ON:2', 'Bool') || 0);
                const mainVolt = Number(SimVar.GetSimVarValue('ELECTRICAL MAIN BUS VOLTAGE', 'Volts') || 0);
                if (av2 > 0) {
                    failureRuntime.everSawAvionicsBus2On = true;
                    return true;
                }
                if (av1 > 0 && av2 === 0 && (failureRuntime.everSawAvionicsBus2On || failureRuntime.realMfdPowerOn !== true)) {
                    return false;
                }
                if (mainVolt > 0 && mainVolt < 5) {
                    return false;
                }
            }
        } catch (e) {}
        return true;
    }

    function applyAvionicsFailureStateToDisplay(eff) {
        // Update pitot/static lock snapshots before anything else (fallback to rawIndAltFt if rawPressAltFt is 0)
        if (eff.pitotBlocked && !failureRuntime.pitotLocked) {
            failureRuntime.pitotLocked = true;
            failureRuntime.pitotLockIasKts = failureRuntime.rawIasKts;
            failureRuntime.pitotLockPressAltFt = failureRuntime.rawPressAltFt || failureRuntime.rawIndAltFt;
        } else if (!eff.pitotBlocked) {
            failureRuntime.pitotLocked = false;
        }
        if (eff.staticBlocked && !failureRuntime.staticLocked) {
            failureRuntime.staticLocked = true;
            failureRuntime.staticLockIndAltFt = failureRuntime.rawIndAltFt;
            failureRuntime.staticLockPressAltFt = failureRuntime.rawPressAltFt || failureRuntime.rawIndAltFt;
        } else if (!eff.staticBlocked) {
            failureRuntime.staticLocked = false;
        }

        const hasModLruOrExtraFail = Boolean(
            eff.hasModLruOrExtraFail !== undefined
                ? eff.hasModLruOrExtraFail
                : (eff.rawLruMask !== 0 || (eff.rawExtraMask & ~FAIL_EXTRA_BIT.DISPLAY_BACKUP) !== 0 || eff.hasLegacyModFail)
        );
        const hasRevNeed = Boolean(
            eff.reversionaryActive || eff.pfdReversionary || eff.mfdReversionary || eff.displayBackup ||
            failureRuntime.pfdReversionaryActive || failureRuntime.mfdReversionaryActive
        );

        // Publish telemetry L:Vars for external Instructor Station (only when values actually change)
        const expectedAlerts = (hasModLruOrExtraFail || failureRuntime.hasEverAppliedFailure || eff.effectiveLruMask !== 0)
            ? buildExpectedSystemAlerts(eff)
            : [];
        setFailureTelemetrySimVar('L:WTG1000_EFFECTIVE_LRU_MASK', 'Number', eff.effectiveLruMask);
        setFailureTelemetrySimVar('L:WTG1000_ACTIVE_ALERT_COUNT', 'Number', expectedAlerts.length);
        setFailureTelemetrySimVar('L:WTG1000_GPS_DR_ACTIVE', 'Number', eff.drMode ? 1 : 0);
        setFailureTelemetrySimVar('L:WTG1000_GPS_LOI_ACTIVE', 'Number', eff.gpsLoi ? 1 : 0);
        setFailureTelemetrySimVar('L:WTG1000_REVERSIONARY_ACTIVE', 'Number', eff.displayBackup ? 1 : 0);

        // Normal-flight zero-side-effect guard: when NO mod failures and NO reversionary override are active
        // AND the engine has never injected a mod failure, leave stock Cold & Dark warm-up Red-Xs,
        // native GPS LOI / GPS INTEG OK, and native MSFS circuit-breaker failures 100% untouched!
        if (!hasModLruOrExtraFail && !failureRuntime.hasEverAppliedFailure && !hasRevNeed) {
            return;
        }

        ensureFailureSystemDomStyles();

        if (hasModLruOrExtraFail) {
            failureRuntime.hasEverAppliedFailure = true;
            // Enforce AP servo / sensor disconnects on every tick while a mod failure is active
            enforceAutopilotFailureLimits(eff);
        }

        const runFailureBusAndDom = Boolean(hasModLruOrExtraFail || failureRuntime.hasEverAppliedFailure);

        // Handle GPS INTEG OK 5-second window on recovery from mod-injected GPS LOI (Table 2-4, p. 69)
        const nowMs = Date.now();
        if (runFailureBusAndDom) {
            if (eff.gpsLoi) {
                failureRuntime.wasGpsLoi = true;
                failureRuntime.gpsIntegOkUntilMs = 0;
            } else if (failureRuntime.wasGpsLoi) {
                failureRuntime.wasGpsLoi = false;
                failureRuntime.gpsIntegOkUntilMs = nowMs + 5000;
            }
        }
        const showGpsIntegOk = runFailureBusAndDom && !eff.gpsLoi && nowMs < failureRuntime.gpsIntegOkUntilMs;

        const sig = [
            eff.effectiveLruMask, eff.rawExtraMask, eff.displayBackup ? 1 : 0,
            eff.attInvalid ? 1 : 0, eff.attAligning ? 1 : 0, eff.hdgInvalid ? 1 : 0,
            eff.iasInvalid ? 1 : 0, eff.altInvalid ? 1 : 0, eff.oatInvalid ? 1 : 0, eff.tasInvalid ? 1 : 0,
            eff.gpsLoi ? 1 : 0, showGpsIntegOk ? 1 : 0, eff.drMode ? 1 : 0, eff.noGpsPos ? 1 : 0,
            eff.gpInhibited ? 1 : 0, eff.gsInhibited ? 1 : 0, eff.cdiNeedleHidden ? 1 : 0,
            eff.afcsAlertBadge, eff.pfdBlanked ? 1 : 0, eff.mfdBlanked ? 1 : 0,
            eff.pfdReversionary ? 1 : 0, eff.mfdReversionary ? 1 : 0,
            failureRuntime.brg1SourceType, failureRuntime.brg1SourceIndex,
            failureRuntime.brg2SourceType, failureRuntime.brg2SourceIndex
        ].join('|');

        if (sig === failureRuntime.lastStateSig) {
            return;
        }
        failureRuntime.lastStateSig = sig;

        const bus = failureRuntime.bus;
        const pub = (bus && typeof bus.getPublisher === 'function') ? bus.getPublisher() : null;

        if (pub) {
            if (runFailureBusAndDom) {
                // 1. ADC & Airspeed/Altitude/Temp data-valid topics
                const desiredAdc = eff.gdc1Fail ? 'Failed' : 'On';
                pubSystemStateIfChanged(pub, 'adc', 'adc_state', 1, desiredAdc);
                pubSystemStateIfChanged(pub, 'adc1', 'adc_state_1', 1, desiredAdc);
                try {
                    pub.pub('adc_airspeed_data_valid_1', !eff.iasInvalid, false, true);
                    pub.pub('adc_altitude_data_valid_1', !eff.altInvalid, false, true);
                    pub.pub('adc_temperature_data_valid_1', !eff.oatInvalid && !eff.tasInvalid, false, true);
                } catch (e) {}

                // 2. AHRS & Magnetometer (keep ahrs_state 'On' when ONLY GMU1 fails AND on GMU1 recovery so healthy Attitude never resets into 45s align!)
                const desiredAhrs = eff.attInvalid ? 'Failed' : (eff.attAligning ? 'Initializing' : 'On');
                const gmu1JustRecovered = failureRuntime.wasGmu1Fail && !eff.gmu1Fail && desiredAhrs === 'On';
                failureRuntime.wasGmu1Fail = Boolean(eff.gmu1Fail);
                if (gmu1JustRecovered) {
                    failureRuntime.gmu1RecoveryGuardUntilMs = nowMs + 3000;
                }
                pubSystemStateIfChanged(pub, 'ahrs', 'ahrs_state', 1, desiredAhrs);
                pubSystemStateIfChanged(pub, 'mag', 'magnetometer_state', 1, eff.gmu1Fail ? 'Failed' : 'On');
                if ((eff.gmu1Fail || gmu1JustRecovered) && desiredAhrs === 'On') {
                    // Stock AHRSSystem sets ahrs_state='Failed' when magnetometer_state!='On' and 'Initializing' on Mag recovery;
                    // immediately restore ahrs_state='On'!
                    failureRuntime.lastBusStates.ahrs = gmu1JustRecovered ? 'Initializing' : 'Failed';
                    pubSystemStateIfChanged(pub, 'ahrs', 'ahrs_state', 1, 'On');
                }

                // 3. GIA1 / GIA2, GEA1, GTX1 (only assert GIA1/2 bus overrides from our Instructor Station mask so native aircraft CBs are never overwritten)
                pubSystemStateIfChanged(pub, 'gia1', 'avionicscomputer_state_1', 1, eff.injectedGia1Fail ? 'Failed' : 'On');
                pubSystemStateIfChanged(pub, 'gia2', 'avionicscomputer_state_2', 2, eff.injectedGia2Fail ? 'Failed' : 'On');
                pubSystemStateIfChanged(pub, 'gea1', 'engineairframe_state', 1, eff.gea1Fail ? 'Failed' : 'On');
                pubSystemStateIfChanged(pub, 'xpdr', 'transponder_state', 1, eff.gtx1Fail ? 'Failed' : 'On');

                // 4. Synchronize PFD & MFD Reversionary Alerts Window & Flashing Alerts Softkey (local publish per display to prevent duplicate cross-bus bouncing)
                if (failureRuntime.isPfd || failureRuntime.isMfd) {
                    const nextMap = {};
                    for (let i = 0; i < expectedAlerts.length; i++) {
                        const a = expectedAlerts[i];
                        nextMap[a.key] = a;
                        if (!failureRuntime.activeAlertKeys[a.key]) {
                            failureRuntime.activeAlertKeys[a.key] = true;
                            try {
                                pub.pub('alerts_push', { key: a.key, title: a.title, message: a.message }, false, false);
                            } catch (e) {}
                        }
                    }
                    const oldKeys = Object.keys(failureRuntime.activeAlertKeys);
                    for (let i = 0; i < oldKeys.length; i++) {
                        const ok = oldKeys[i];
                        if (!nextMap[ok]) {
                            delete failureRuntime.activeAlertKeys[ok];
                            try {
                                pub.pub('alerts_remove', ok, false, false);
                            } catch (e) {}
                        }
                    }
                }
            }

            // 5. PFD Reversionary Mode (manual DISPLAY BACKUP pressed while PFD is operative)
            if (failureRuntime.isPfd && typeof document !== 'undefined' && document.body && eff.pfdReversionary !== failureRuntime.pfdReversionaryActive) {
                if (failureRuntime.pfdRevSyncTimer && typeof clearTimeout === 'function') {
                    clearTimeout(failureRuntime.pfdRevSyncTimer);
                    failureRuntime.pfdRevSyncTimer = null;
                }
                failureRuntime.pfdReversionaryActive = eff.pfdReversionary;
                const Sc = window.ScreenState || { ON: 3, REVERSIONARY: 4 };
                const pfdInst = typeof document.querySelector === 'function' ? document.querySelector('wtg1000-pfd') : null;
                const pfdEis = typeof document.querySelector === 'function' ? document.querySelector('.eis') : null;
                const pfdTemp = typeof document.querySelector === 'function' ? document.querySelector('.bip-temp-box') : null;
                const pfdInset = typeof document.querySelector === 'function' ? document.querySelector('.map-inset') : null;
                if (eff.pfdReversionary) {
                    if (typeof document.body.setAttribute === 'function') {
                        document.body.setAttribute('reversionary', 'true');
                    }
                    failureRuntime.applyingBusGuard = true;
                    try {
                        pub.pub('mfd_power_on', false, false, true);
                        pub.pub('vc_screen_state', { current: Sc.REVERSIONARY || 4, previous: Sc.ON || 3 }, false, true);
                    } catch (e) {}
                    failureRuntime.applyingBusGuard = false;
                    try {
                        if (pfdInst && pfdInst.eisXmlLogicHost && typeof pfdInst.eisXmlLogicHost.setIsPaused === 'function') {
                            pfdInst.eisXmlLogicHost.setIsPaused(false);
                        }
                        if (pfdEis && pfdEis.classList) pfdEis.classList.remove('hidden');
                        if (pfdTemp && pfdTemp.classList) pfdTemp.classList.add('reversionary');
                        if (pfdInset && pfdInset.classList) pfdInset.classList.add('reversionary');
                    } catch (e) {}
                    if (typeof setTimeout === 'function') {
                        failureRuntime.pfdRevSyncTimer = setTimeout(function () {
                            failureRuntime.pfdRevSyncTimer = null;
                            if (!failureRuntime.pfdReversionaryActive) return;
                            try {
                                const eisNow = document.querySelector('.eis');
                                const tempNow = document.querySelector('.bip-temp-box');
                                const insetNow = document.querySelector('.map-inset');
                                if (eisNow && eisNow.classList) eisNow.classList.remove('hidden');
                                if (tempNow && tempNow.classList) tempNow.classList.add('reversionary');
                                if (insetNow && insetNow.classList) insetNow.classList.add('reversionary');
                            } catch (e) {}
                        }, 1100);
                    }
                } else {
                    const mfdPowered = isMfdPhysicallyPowered(eff);
                    // Only assert mfd_power_on=true and hide PFD EIS if MFD is physically powered (e.g. Avionics Bus 2 ON)!
                    if (mfdPowered) {
                        if (typeof document.body.removeAttribute === 'function') {
                            document.body.removeAttribute('reversionary');
                        }
                        // Pop any open PFD EIS softkey submenus (engine-menu / lean-menu / system-menu / fuel-rem-menu) back to root
                        try {
                            const pfdMenuSys = (failureRuntime.binder && failureRuntime.binder.menuSystem) || pluginMenuSystem;
                            if (pfdMenuSys) {
                                const curMenu = pfdMenuSys.currentMenu && typeof pfdMenuSys.currentMenu.get === 'function' ? pfdMenuSys.currentMenu.get() : null;
                                let inEisMenu = false;
                                if (curMenu) {
                                    const ctor = (curMenu.constructor && curMenu.constructor.name) ? String(curMenu.constructor.name) : '';
                                    if (/EngineMenu|LeanMenu|SystemMenu|FuelRemMenu/i.test(ctor)) {
                                        inEisMenu = true;
                                    } else if (typeof pfdMenuSys.getMenu === 'function') {
                                        const eisKeys = ['engine-menu', 'lean-menu', 'system-menu', 'fuel-rem-menu'];
                                        for (let ek = 0; ek < eisKeys.length; ek++) {
                                            if (pfdMenuSys.getMenu(eisKeys[ek]) === curMenu) {
                                                inEisMenu = true;
                                                break;
                                            }
                                        }
                                    }
                                }
                                if (inEisMenu && typeof pfdMenuSys.clear === 'function' && typeof pfdMenuSys.pushMenu === 'function') {
                                    pfdMenuSys.clear();
                                    pfdMenuSys.pushMenu('root');
                                }
                            }
                        } catch (e) {}
                        failureRuntime.applyingBusGuard = true;
                        try {
                            const pfdMod = window.g1000nxipfd || {};
                            const engPageVal = (pfdMod.EISPageTypes && pfdMod.EISPageTypes.Engine !== undefined) ? pfdMod.EISPageTypes.Engine : 0;
                            pub.pub('eis_page_select', engPageVal, false, true);
                            pub.pub('mfd_power_on', true, false, true);
                            pub.pub('vc_screen_state', { current: Sc.ON || 3, previous: Sc.REVERSIONARY || 4 }, false, true);
                        } catch (e) {}
                        failureRuntime.applyingBusGuard = false;
                        try {
                            if (pfdInst && pfdInst.eisXmlLogicHost && typeof pfdInst.eisXmlLogicHost.setIsPaused === 'function') {
                                pfdInst.eisXmlLogicHost.setIsPaused(true);
                            }
                            if (pfdEis && pfdEis.classList) pfdEis.classList.add('hidden');
                            if (pfdTemp && pfdTemp.classList) pfdTemp.classList.remove('reversionary');
                            if (pfdInset && pfdInset.classList) pfdInset.classList.remove('reversionary');
                        } catch (e) {}
                        if (typeof setTimeout === 'function') {
                            failureRuntime.pfdRevSyncTimer = setTimeout(function () {
                                failureRuntime.pfdRevSyncTimer = null;
                                if (failureRuntime.pfdReversionaryActive || !isMfdPhysicallyPowered(computeEffectiveAvionicsFailureState())) return;
                                try {
                                    const eisNow = document.querySelector('.eis');
                                    const tempNow = document.querySelector('.bip-temp-box');
                                    const insetNow = document.querySelector('.map-inset');
                                    if (eisNow && eisNow.classList) eisNow.classList.add('hidden');
                                    if (tempNow && tempNow.classList) tempNow.classList.remove('reversionary');
                                    if (insetNow && insetNow.classList) insetNow.classList.remove('reversionary');
                                } catch (e) {}
                            }, 1100);
                        }
                    }
                }
            }
        }

        // 6. Sync MapDataIntegrityModules ONLY when mod failures are active or recovering
        if (runFailureBusAndDom) {
            syncMapDataIntegrityModules(eff);
        }

        if (typeof document === 'undefined' || !document.body || typeof document.querySelector !== 'function') {
            if (!hasModLruOrExtraFail && failureRuntime.hasEverAppliedFailure && !showGpsIntegOk) {
                failureRuntime.hasEverAppliedFailure = false;
            }
            return;
        }

        // 7. DOM Instrument Red Xs & Annunciations (ONLY when mod failures are active or recovering)
        if (runFailureBusAndDom) {
            if (document.body.classList) {
                document.body.classList.toggle('wt-dr-amber-mode', eff.drMode);
                document.body.classList.toggle('wt-cdi-needle-hidden', eff.cdiNeedleHidden);
            }

            // Airspeed, TAS, Altimeter, VSI, OAT
            const asEl = document.querySelector('.airspeed');
            if (asEl) {
                asEl.classList.toggle('data-failed', eff.iasInvalid);
                setOrRemoveOverlay(asEl, 'wt-tas-fail-box', 'wt-redx-box', '', eff.tasInvalid && !eff.iasInvalid);
            }
            const altEl = document.querySelector('.altimeter');
            if (altEl) altEl.classList.toggle('failed-instr', eff.altInvalid);
            const vsiEl = document.querySelector('.vsi-container, .vsi');
            if (vsiEl) vsiEl.classList.toggle('failed-instr', eff.altInvalid);
            const oatEl = document.querySelector('.bip-temp-box');
            if (oatEl) oatEl.classList.toggle('failed-instr', eff.oatInvalid);

            // Heading-only Red X on HSI when GMU1 fails while Attitude stays valid
            const hsiRose = document.querySelector('.hsi-rose-container');
            if (hsiRose) hsiRose.classList.toggle('failed-instr', eff.hdgInvalid);
            const hsiMap = document.querySelector('.hsi-map-container');
            if (hsiMap) hsiMap.classList.toggle('failed-instr', eff.hdgInvalid);

            // Granular NAV1 / NAV2 / COM1 / COM2 Red Xs & Stuck Mic TX badge
            const qsa = typeof document.querySelectorAll === 'function' ? function (s) { return document.querySelectorAll(s); } : function () { return []; };
            const navBoxes = qsa('.Nav1 .navcom-frequencyelement-container');
            if (navBoxes.length >= 2) {
                navBoxes[0].classList.toggle('failed-instr', eff.nav1Fail);
                navBoxes[1].classList.toggle('failed-instr', eff.nav2Fail);
            }
            const comBoxes = qsa('.Com1 .navcom-frequencyelement-container');
            if (comBoxes.length >= 2) {
                comBoxes[0].classList.toggle('failed-instr', eff.com1Fail);
                comBoxes[1].classList.toggle('failed-instr', eff.com2Fail);
                setOrRemoveOverlay(comBoxes[0], 'wt-com1-ptt-badge', 'wt-ptt-stuck-badge', 'TX STUCK', eff.com1Ptt);
                setOrRemoveOverlay(comBoxes[1], 'wt-com2-ptt-badge', 'wt-ptt-stuck-badge', 'TX STUCK', eff.com2Ptt);
            }

            // Bearing Pointers 1 & 2 granular source invalidation
            const brg1El = document.querySelector('.left-brg-ptr-container');
            if (brg1El) {
                const b1Bad = (failureRuntime.brg1SourceType === 0 && ((failureRuntime.brg1SourceIndex === 1 && eff.nav1Fail) || (failureRuntime.brg1SourceIndex === 2 && eff.nav2Fail))) ||
                              (failureRuntime.brg1SourceType === 1 && eff.noGpsPos);
                brg1El.classList.toggle('failed-instr', b1Bad);
            }
            const brg2El = document.querySelector('.right-brg-ptr-container');
            if (brg2El) {
                const b2Bad = (failureRuntime.brg2SourceType === 0 && ((failureRuntime.brg2SourceIndex === 1 && eff.nav1Fail) || (failureRuntime.brg2SourceIndex === 2 && eff.nav2Fail))) ||
                              (failureRuntime.brg2SourceType === 1 && eff.noGpsPos);
                brg2El.classList.toggle('failed-instr', b2Bad);
            }

            // HSI GPS LOI / GPS INTEG OK / DR badge
            const gpsMsgEl = document.querySelector('#HSI .hsi-gps-msg');
            if (gpsMsgEl) {
                if (eff.gpsLoi) {
                    gpsMsgEl.style.color = '#000000';
                    gpsMsgEl.style.backgroundColor = '#ffd800';
                    gpsMsgEl.textContent = 'GPS LOI';
                    gpsMsgEl.classList.remove('hidden');
                } else if (showGpsIntegOk) {
                    gpsMsgEl.style.color = '#ffffff';
                    gpsMsgEl.style.backgroundColor = 'rgba(0, 0, 0, 0.82)';
                    gpsMsgEl.textContent = 'GPS INTEG OK';
                    gpsMsgEl.classList.remove('hidden');
                } else {
                    gpsMsgEl.classList.add('hidden');
                }
            }

            const hsiRoot = document.getElementById('HSI');
            setOrRemoveOverlay(hsiRoot, 'wt-hsi-dr-badge', '', 'DR', eff.drMode);

            // Map own-ship DR overlay on PFD Inset Map & MFD Nav Map
            const rawMapEls = qsa('.mfd-navmap, .pfd-insetmap, .map-inset, .nav-map-container, .pfd-insetmap-container, #Map');
            const mapEls = [];
            for (let i = 0; i < rawMapEls.length; i++) {
                const cand = rawMapEls[i];
                let isChildOfMatched = false;
                for (let j = 0; j < rawMapEls.length; j++) {
                    if (i !== j && rawMapEls[j] && typeof rawMapEls[j].contains === 'function' && rawMapEls[j].contains(cand)) {
                        isChildOfMatched = true;
                        break;
                    }
                }
                if (!isChildOfMatched) mapEls.push(cand);
            }
            for (let i = 0; i < mapEls.length; i++) {
                setOrRemoveOverlay(mapEls[i], 'wt-map-dr-badge-' + i, 'wt-map-dr-badge', 'DR', eff.drMode);
            }
            if (!eff.drMode) {
                const leftoverDr = qsa('.wt-map-dr-badge');
                for (let i = 0; i < leftoverDr.length; i++) {
                    if (leftoverDr[i] && leftoverDr[i].parentNode) leftoverDr[i].parentNode.removeChild(leftoverDr[i]);
                }
            }

            // Attitude TAWS N/A or TAWS FAIL banner (Fig. 5-85, p. 237)
            const attRoot = document.querySelector('.attitude-container.Horizon');
            const tawsText = eff.tawsFail ? 'TAWS FAIL' : (eff.gpsBothFail ? 'TAWS N/A' : '');
            setOrRemoveOverlay(attRoot, 'wt-taws-banner', '', tawsText, Boolean(tawsText) && !eff.attInvalid && !eff.attAligning);

            // GMA1 Audio Panel Fail-Safe banner
            setOrRemoveOverlay(document.body, 'wt-gma1-banner', '', 'AUDIO FAIL-SAFE: COM1 ONLY', eff.gma1Fail && (failureRuntime.isPfd || eff.mfdReversionary));

            // Transponder XPDR FAIL Red X (Table 1-1, p. 12)
            const xpdrEl = document.querySelector('.xpdr-container');
            setOrRemoveOverlay(xpdrEl, 'wt-xpdr-fail-box', 'wt-redx-box', 'XPDR FAIL', eff.gtx1Fail);

            // Vertical Deviation (GS / GP) Red X
            const vdevEl = document.querySelector('.verticaldev-box, .vertical-deviation, .vdev-box, [class*="vertical-deviation"]');
            const vdevFailLabel = eff.gsInhibited ? 'G/S' : (eff.gpInhibited ? 'GP' : '');
            setOrRemoveOverlay(vdevEl, 'wt-vdev-fail-box', 'wt-redx-box', vdevFailLabel, Boolean(vdevFailLabel));

            // AFCS Status Box Alert (white-on-red for AFCS/PFT/PTCH/ROLL; black-on-amber for PTRM — Table 7-6, p. 369)
            const fmaApBox = document.getElementById('CenterBarBottomMiddle');
            const afcsBadgeClass = eff.afcsAlertBadge === 'PTRM' ? 'wt-afcs-caution' : '';
            setOrRemoveOverlay(fmaApBox, 'wt-afcs-fail-badge', afcsBadgeClass, eff.afcsAlertBadge, Boolean(eff.afcsAlertBadge));

            // GEA1 Engine Indication System (EIS) Red X Overlays (aircraft-neutral labels)
            const eisEl = document.querySelector('.eis');
            const eisFailHtml =
                '<div class="wt-eis-fail-cell"><span>ENG / POWER</span><span>----</span></div>' +
                '<div class="wt-eis-fail-cell"><span>FFLOW / OIL</span><span>---</span></div>' +
                '<div class="wt-eis-fail-cell"><span>EGT / CHT</span><span>---</span></div>' +
                '<div class="wt-eis-fail-cell"><span>FUEL QTY</span><span>---</span></div>' +
                '<div class="wt-eis-fail-cell"><span>ELECTRICAL</span><span>---</span></div>';
            setOrRemoveOverlay(eisEl, 'wt-eis-fail-overlay', '', eisFailHtml, eff.gea1Fail);

            // GDU1 / GDU2 Display Blanking
            const thisDisplayBlanked = (failureRuntime.isPfd && eff.pfdBlanked) || (failureRuntime.isMfd && eff.mfdBlanked);
            setOrRemoveOverlay(document.body, 'wt-gdu-poweroff-overlay', '', '', thisDisplayBlanked);
        }

        // Native MFD Reversionary Flight Display (only latch lastStateSig if MFD reversionary sync succeeded)
        const mfdRevSynced = syncMfdNativeReversionaryMode(eff);
        if (mfdRevSynced === false) {
            failureRuntime.lastStateSig = '';
        }

        // Clear hasEverAppliedFailure once mod failure recovery (including 5s GPS INTEG OK window) has completed
        if (!hasModLruOrExtraFail && failureRuntime.hasEverAppliedFailure && !showGpsIntegOk) {
            failureRuntime.hasEverAppliedFailure = false;
        }
    }

    function onFailureEngineMenuSystemInitialized(menuSys) {
        try {
            if (menuSys && failureRuntime.binder && !failureRuntime.binder.menuSystem) {
                failureRuntime.binder.menuSystem = menuSys;
            }
            if (failureRuntime.isMfd) {
                const eff = computeEffectiveAvionicsFailureState();
                if (failureRuntime.mfdRevPendingUntilMenuInit || eff.mfdReversionary) {
                    failureRuntime.mfdRevPendingUntilMenuInit = false;
                    failureRuntime.lastStateSig = '';
                    applyAvionicsFailureStateToDisplay(eff);
                }
            }
        } catch (e) {}
    }

    function installAvionicsFailureSystem(binder) {
        try {
            if (failureRuntime.installed) return;
            failureRuntime.installed = true;
            failureRuntime.binder = binder || null;
            failureRuntime.bus = binder && binder.bus ? binder.bus : null;
            failureRuntime.fms = binder && binder.fms ? binder.fms : submenuFms;
            failureRuntime.isPfd = Boolean(window.g1000nxipfd || (typeof document !== 'undefined' && document.getElementById && document.getElementById('HorizonContainer')));
            failureRuntime.isMfd = Boolean(!failureRuntime.isPfd);

            patchMapDataIntegrityForFailures();

            const bus = failureRuntime.bus;
            if (bus && typeof bus.pub === 'function' && !bus.__wtg1000BlockageWrapped) {
                bus.__wtg1000BlockageWrapped = true;
                const origBusPub = bus.pub;
                bus.pub = function (topic, data, sync, cached) {
                    try {
                        if (topic === 'ias' || topic === 'ias_1') {
                            failureRuntime.rawIasKts = Number(data) || 0;
                        } else if (topic === 'tas' || topic === 'tas_1' || topic === 'indicated_tas_1' || topic === 'adc_tas_1') {
                            failureRuntime.rawTasKts = Number(data) || 0;
                        } else if (topic === 'indicated_alt' || topic === 'indicated_alt_1') {
                            failureRuntime.rawIndAltFt = Number(data) || 0;
                        } else if (topic === 'pressure_alt' || topic === 'pressure_alt_1') {
                            failureRuntime.rawPressAltFt = Number(data) || 0;
                        }
                        if (failureRuntime.pitotLocked || failureRuntime.staticLocked) {
                            if (failureRuntime.staticLocked && (topic === 'indicated_alt' || topic === 'indicated_alt_1' || topic === 'adc_indicated_alt_1')) {
                                data = failureRuntime.staticLockIndAltFt;
                            } else if (failureRuntime.staticLocked && (topic === 'pressure_alt' || topic === 'pressure_alt_1' || topic === 'adc_pressure_alt_1')) {
                                data = failureRuntime.staticLockPressAltFt;
                            } else if (failureRuntime.staticLocked && (topic === 'vertical_speed' || topic === 'vertical_speed_1' || topic === 'adc_vertical_speed_1')) {
                                data = 0;
                            } else if (topic === 'ias' || topic === 'ias_1' || topic === 'adc_ias_1') {
                                data = computePitotStaticIas(
                                    failureRuntime.rawIasKts,
                                    failureRuntime.rawPressAltFt || failureRuntime.rawIndAltFt,
                                    failureRuntime.pitotLocked,
                                    failureRuntime.pitotLockIasKts,
                                    failureRuntime.pitotLockPressAltFt,
                                    failureRuntime.staticLocked,
                                    failureRuntime.staticLockPressAltFt
                                );
                            } else if (topic === 'tas' || topic === 'tas_1' || topic === 'indicated_tas_1' || topic === 'adc_tas_1') {
                                const blockedIas = computePitotStaticIas(
                                    failureRuntime.rawIasKts,
                                    failureRuntime.rawPressAltFt || failureRuntime.rawIndAltFt,
                                    failureRuntime.pitotLocked,
                                    failureRuntime.pitotLockIasKts,
                                    failureRuntime.pitotLockPressAltFt,
                                    failureRuntime.staticLocked,
                                    failureRuntime.staticLockPressAltFt
                                );
                                const sensedPressAlt = failureRuntime.staticLocked
                                    ? failureRuntime.staticLockPressAltFt
                                    : (failureRuntime.rawPressAltFt || failureRuntime.rawIndAltFt);
                                const hClamp = Math.max(-2000, Math.min(60000, Number(sensedPressAlt) || 0));
                                const sigma = Math.pow(Math.max(0.05, 1.0 - 6.8755856e-6 * hClamp), 4.2558797);
                                data = Math.max(0, Math.min(550, blockedIas / Math.sqrt(sigma)));
                            }
                        }
                    } catch (e) {}
                    return origBusPub.call(this, topic, data, sync, cached);
                };
            }

            if (bus && typeof bus.getSubscriber === 'function') {
                const sub = bus.getSubscriber();
                try {
                    sub.on('mfd_power_on').handle(function (isPowered) {
                        if (failureRuntime.applyingBusGuard) return;
                        failureRuntime.realMfdPowerOn = Boolean(isPowered);
                    });
                } catch (e) {}
                try {
                    sub.on('cdi_select').handle(function (src) {
                        if (src) {
                            failureRuntime.cdiIsGps = (src.type === (sdk.NavSourceType ? sdk.NavSourceType.Gps : 1));
                            failureRuntime.cdiNavIndex = Number(src.index) || 1;
                            failureRuntime.lastStateSig = '';
                        }
                    });
                } catch (e) {}
                try {
                    sub.on('lnavdata_cdi_scale_label').handle(function (lbl) {
                        failureRuntime.cdiScaleLabel = String(lbl || 'ENR');
                    });
                } catch (e) {}
                try {
                    sub.on('brg_source').handle(function (b) {
                        if (!b) return;
                        const sType = b.source ? b.source.type : -1;
                        const sIdx = b.source ? (Number(b.source.index) || 1) : 1;
                        const normType = (b.source === null || b.source === undefined) ? -1 : (sType === (sdk.NavSourceType ? sdk.NavSourceType.Nav : 0) ? 0 : 1);
                        if (b.index === 0) {
                            failureRuntime.brg1SourceType = normType;
                            failureRuntime.brg1SourceIndex = sIdx;
                        } else if (b.index === 1) {
                            failureRuntime.brg2SourceType = normType;
                            failureRuntime.brg2SourceIndex = sIdx;
                        }
                    });
                } catch (e) {}

                // Guard against stock BasicAvionicsSystem initialization timers overwriting active failures
                // AND observe native aircraft GIA1/GIA2 state transitions (circuit breakers / electrical failures)
                const guardTopicKeys = {
                    'adc_state': ['adc', 'adc1'],
                    'adc_state_1': ['adc1'],
                    'ahrs_state': ['ahrs'],
                    'magnetometer_state': ['mag'],
                    'avionicscomputer_state_1': ['gia1'],
                    'avionicscomputer_state_2': ['gia2'],
                    'engineairframe_state': ['gea1'],
                    'transponder_state': ['xpdr']
                };
                const guardTopics = Object.keys(guardTopicKeys);
                for (let g = 0; g < guardTopics.length; g++) {
                    (function (tName, stateKeys) {
                        try {
                            sub.on(tName).handle(function (st) {
                                if (failureRuntime.applyingBusGuard || !st) return;
                                if (tName === 'avionicscomputer_state_1') {
                                    failureRuntime.extGia1State = st.current || 'On';
                                } else if (tName === 'avionicscomputer_state_2') {
                                    failureRuntime.extGia2State = st.current || 'On';
                                }
                                // Post-GMU1 recovery guard: prevent stock AHRSSystem from dropping healthy Attitude into 45s align
                                if (tName === 'ahrs_state' && st.current === 'Initializing' && Date.now() < failureRuntime.gmu1RecoveryGuardUntilMs) {
                                    const recEff = computeEffectiveAvionicsFailureState();
                                    if (!recEff.grs1Fail && !recEff.attInvalid && !recEff.attAligning) {
                                        failureRuntime.lastBusStates.ahrs = 'Initializing';
                                        const p = failureRuntime.bus && typeof failureRuntime.bus.getPublisher === 'function' ? failureRuntime.bus.getPublisher() : null;
                                        if (p) {
                                            pubSystemStateIfChanged(p, 'ahrs', 'ahrs_state', 1, 'On');
                                        }
                                        return;
                                    }
                                }
                                if (st.current === 'Off') return;
                                const eff = computeEffectiveAvionicsFailureState();
                                if (eff.hasModLruOrExtraFail) {
                                    for (let k = 0; k < stateKeys.length; k++) {
                                        failureRuntime.lastBusStates[stateKeys[k]] = st.current || 'On';
                                    }
                                    failureRuntime.lastStateSig = '';
                                    applyAvionicsFailureStateToDisplay(eff);
                                }
                            });
                        } catch (e) {}
                    })(guardTopics[g], guardTopicKeys[guardTopics[g]]);
                }
            }

            try {
                failureRuntime.lastFmsCmd = (typeof SimVar !== 'undefined')
                    ? Math.round(Number(SimVar.GetSimVarValue('L:WTG1000_IFR_FMS_CMD', 'Number') || 0))
                    : 0;
            } catch (e) {
                failureRuntime.lastFmsCmd = 0;
            }

            if (typeof setInterval === 'function') {
                setInterval(function () {
                    try {
                        applyAvionicsFailureStateToDisplay(computeEffectiveAvionicsFailureState({ _isPollTick: true }));
                        publishLiveReversionaryDomTelemetry();
                        pollInstructorStationFmsBridge();
                    } catch (e) {}
                }, 200);
            }
            if (typeof setTimeout === 'function') {
                setTimeout(function () {
                    const eff = computeEffectiveAvionicsFailureState();
                    if (eff.hasModFailureOrOverride || failureRuntime.hasEverAppliedFailure) {
                        failureRuntime.lastStateSig = '';
                        applyAvionicsFailureStateToDisplay(eff);
                    }
                }, 1200);
            }
            applyAvionicsFailureStateToDisplay(computeEffectiveAvionicsFailureState());
        } catch (e) {
            console.error('WTG1000NxiEnhancements: installAvionicsFailureSystem error', e);
        }
    }

    function extractActiveFmsRouteWaypoints(fmsArg) {
        const fms = fmsArg || failureRuntime.fms || submenuFms;
        const fp = (window.planner && typeof window.planner.hasActiveFlightPlan === 'function' && window.planner.hasActiveFlightPlan())
            ? window.planner.getActiveFlightPlan()
            : (fms && typeof fms.hasPrimaryFlightPlan === 'function' && fms.hasPrimaryFlightPlan() ? fms.getPrimaryFlightPlan() : null);
        if (!fp || !fp.length) {
            return { ok: false, waypoints: [], airways: [] };
        }
        const waypoints = [];
        const airways = [];
        for (let i = 0; i < fp.length; i++) {
            const legDef = typeof fp.tryGetLeg === 'function' ? fp.tryGetLeg(i) : null;
            if (!legDef || !legDef.leg) continue;
            const fixIcao = String(legDef.leg.fixIcao || '');
            if (!fixIcao.trim()) continue;
            let ident = '';
            try {
                ident = sdk.ICAO.getIdent(fixIcao).trim().toUpperCase();
            } catch (e) {
                ident = String(legDef.name || '').trim().toUpperCase();
            }
            if (!ident || ident === 'HOLD' || ident === 'MANSEQ' || ident === 'USR') continue;
            let lat = (legDef.calculated && typeof legDef.calculated.endLat === 'number') ? legDef.calculated.endLat : null;
            let lon = (legDef.calculated && typeof legDef.calculated.endLon === 'number') ? legDef.calculated.endLon : null;
            if ((typeof lat !== 'number' || isNaN(lat)) && facilityDirectory.has(fixIcao)) {
                const dirEntry = facilityDirectory.get(fixIcao);
                lat = dirEntry.lat;
                lon = dirEntry.lon;
            }
            if ((typeof lat !== 'number' || isNaN(lat)) && fms && fms.facLoader && fms.facLoader.facilityRepo && typeof fms.facLoader.facilityRepo.get === 'function') {
                try {
                    const rf = fms.facLoader.facilityRepo.get(fixIcao);
                    if (rf && typeof rf.lat === 'number') { lat = rf.lat; lon = rf.lon; }
                } catch (e) {}
            }
            if (typeof lat !== 'number' || typeof lon !== 'number' || isNaN(lat) || isNaN(lon)) continue;
            if (waypoints.length > 0 && waypoints[waypoints.length - 1].ident === ident) continue;

            let segAirway = 'DCT';
            try {
                if (typeof fp.getSegmentFromLeg === 'function') {
                    const seg = fp.getSegmentFromLeg(legDef);
                    if (seg && seg.airway) segAirway = String(seg.airway).split('.')[0].trim().toUpperCase() || 'DCT';
                }
            } catch (e) {}

            const code = fixIcao.charAt(0);
            const fixType = code === 'A' ? 'AIRPORT' : (code === 'V' ? 'VOR' : 'FIX');
            if (waypoints.length > 0) {
                airways.push(segAirway);
            }
            waypoints.push({ ident: ident, lat: lat, lon: lon, fix_type: fixType });
        }
        return { ok: waypoints.length > 0, waypoints: waypoints, airways: airways };
    }

    async function applyInstructorRouteToFms(fmsArg, fixes) {
        const fms = fmsArg || failureRuntime.fms || submenuFms;
        if (!fms || !Array.isArray(fixes) || fixes.length === 0) {
            return { ok: false, count: 0, idents: [], error: 'FMS unavailable or empty fixes' };
        }
        if (typeof fms.cancelDirectTo === 'function') {
            try { fms.cancelDirectTo(); } catch (e) {}
        }
        await fms.emptyPrimaryFlightPlan();
        if (fms.flightPlanner && typeof fms.flightPlanner.setActivePlanIndex === 'function') {
            try { fms.flightPlanner.setActivePlanIndex(0); } catch (e) {}
        }
        const resolved = [];
        for (let i = 0; i < fixes.length; i++) {
            const wp = fixes[i];
            const ident = String((wp && wp.ident) || '').trim().toUpperCase();
            if (!ident) continue;
            const targetLat = Number(wp.lat);
            const targetLon = Number(wp.lon);
            let fac = null;

            if (fms.facLoader && fms.facLoader.facilityRepo && typeof fms.facLoader.facilityRepo.forEach === 'function') {
                let bestDist = Infinity;
                fms.facLoader.facilityRepo.forEach(function (cand) {
                    try {
                        const cid = sdk.ICAO.getIdent(cand.icao).trim().toUpperCase();
                        if (cid === ident && typeof cand.lat === 'number' && typeof cand.lon === 'number') {
                            const d = Math.hypot(cand.lat - targetLat, cand.lon - targetLon);
                            if (d < bestDist && d < 2.0) {
                                bestDist = d;
                                fac = cand;
                            }
                        }
                    } catch (e) {}
                });
            }
            if (!fac && fms.facLoader && typeof fms.facLoader.searchByIdent === 'function' && sdk.FacilitySearchType) {
                try {
                    const icaos = await fms.facLoader.searchByIdent(sdk.FacilitySearchType.All, ident, 15);
                    if (Array.isArray(icaos)) {
                        let bestDist = Infinity;
                        for (let k = 0; k < icaos.length; k++) {
                            try {
                                const fType = sdk.ICAO.getFacilityType(icaos[k]);
                                const cand = await fms.facLoader.getFacility(fType, icaos[k]);
                                if (cand && typeof cand.lat === 'number' && typeof cand.lon === 'number') {
                                    const d = Math.hypot(cand.lat - targetLat, cand.lon - targetLon);
                                    if (d < bestDist && d < 2.0) {
                                        bestDist = d;
                                        fac = cand;
                                    }
                                }
                            } catch (e) {}
                        }
                    }
                } catch (e) {}
            }
            if (!fac && sdk.UserFacilityUtils && typeof sdk.UserFacilityUtils.createFromLatLon === 'function') {
                const cleanId = ident.replace(/[^A-Z0-9]/g, '').slice(0, 5).padEnd(5, ' ');
                const uIcao = 'U      ' + cleanId;
                fac = sdk.UserFacilityUtils.createFromLatLon(uIcao, targetLat, targetLon, false, ident);
                if (typeof fms.addUserFacility === 'function') {
                    try { fms.addUserFacility(fac); } catch (e) {}
                }
            }
            if (fac) {
                resolved.push({ ident: ident, fac: fac });
            }
        }
        const plan = fms.getPrimaryFlightPlan();
        let enrouteSegIdx = 1;
        try {
            if (plan && typeof plan.segmentsOfType === 'function' && sdk.FlightPlanSegmentType) {
                const firstEnr = plan.segmentsOfType(sdk.FlightPlanSegmentType.Enroute).next().value;
                if (firstEnr && typeof firstEnr.segmentIndex === 'number') {
                    enrouteSegIdx = firstEnr.segmentIndex;
                }
            }
        } catch (e) {}

        for (let i = 0; i < resolved.length; i++) {
            try { fms.insertWaypoint(enrouteSegIdx, resolved[i].fac); } catch (e) {}
        }
        if (plan && typeof plan.calculate === 'function') {
            await plan.calculate(0);
        }
        let activated = false;
        if (typeof fms.activateNearestLeg === 'function') {
            try { activated = fms.activateNearestLeg(); } catch (e) {}
        }
        if (!activated && resolved.length >= 2 && typeof fms.activateLeg === 'function') {
            try { fms.activateLeg(enrouteSegIdx, 1); } catch (e) {}
        }
        publishFlightPlanDiagnostics();
        return {
            ok: resolved.length > 0,
            count: resolved.length,
            idents: resolved.map(function (r) { return r.ident; })
        };
    }

    function postJsonToLocalInstructor(url, obj) {
        try {
            if (typeof XMLHttpRequest === 'undefined') return;
            const xhr = new XMLHttpRequest();
            xhr.open('POST', url, true);
            xhr.setRequestHeader('Content-Type', 'application/json');
            xhr.send(JSON.stringify(obj));
        } catch (e) {}
    }

    function pollInstructorStationFmsBridge() {
        if (typeof SimVar === 'undefined' || typeof XMLHttpRequest === 'undefined') return;
        const cmdVal = Math.round(Number(SimVar.GetSimVarValue('L:WTG1000_IFR_FMS_CMD', 'Number') || 0));
        if (cmdVal <= 0 || cmdVal === failureRuntime.lastFmsCmd) return;
        failureRuntime.lastFmsCmd = cmdVal;

        const port = Math.round(Number(SimVar.GetSimVarValue('L:WTG1000_IFR_SERVER_PORT', 'Number') || 8780)) || 8780;
        const baseUrl = 'http://127.0.0.1:' + port;
        const eff = computeEffectiveAvionicsFailureState();
        const isPrimaryReporter = failureRuntime.isMfd || (failureRuntime.isPfd && eff.gdu2Fail);

        if ((cmdVal % 2) === 1) {
            // Odd cmdVal = Pull Active Sim FMS Route -> Instructor Station
            if (!isPrimaryReporter) return;
            const res = extractActiveFmsRouteWaypoints(null);
            postJsonToLocalInstructor(baseUrl + '/api/fms-bridge/pull-report', {
                cmdId: cmdVal,
                ok: res.ok,
                waypoints: res.waypoints,
                airways: res.airways,
                source: 'Working Title G1000 NXi Active FMS'
            });
        } else {
            // Even cmdVal = Push Instructor Station Route -> Active Sim FMS
            // Execute ONLY on primary reporter (MFD, or PFD when MFD is failed) because WT FlightPlanner automatically syncs primary plan across EventBus!
            if (!isPrimaryReporter) return;
            fetchTextFileViaXhr(baseUrl + '/api/fms-bridge/pending-push', function (rawJson) {
                if (!rawJson) return;
                try {
                    const data = JSON.parse(rawJson);
                    if (!data || !Array.isArray(data.fixes)) return;
                    applyInstructorRouteToFms(null, data.fixes).then(function (ack) {
                        postJsonToLocalInstructor(baseUrl + '/api/fms-bridge/push-ack', {
                            cmdId: cmdVal,
                            ok: ack.ok,
                            count: ack.count,
                            idents: ack.idents
                        });
                    }).catch(function () {});
                } catch (e) {}
            });
        }
    }

    window.__WTG1000_FAILURE_ENGINE__ = {
        LRU_BIT: FAIL_LRU_BIT,
        EXTRA_BIT: FAIL_EXTRA_BIT,
        computeEffectiveAvionicsFailureState: computeEffectiveAvionicsFailureState,
        buildExpectedSystemAlerts: buildExpectedSystemAlerts,
        computePitotStaticIas: computePitotStaticIas,
        applyAvionicsFailureStateToDisplay: applyAvionicsFailureStateToDisplay,
        scopePfdCssForMfdReversionary: scopePfdCssForMfdReversionary,
        patchPfdJsForMfdReversionary: patchPfdJsForMfdReversionary,
        mountMfdReversionaryComponentsWithSources: mountMfdReversionaryComponentsWithSources,
        syncMfdNativeReversionaryMode: syncMfdNativeReversionaryMode,
        extractActiveFmsRouteWaypoints: extractActiveFmsRouteWaypoints,
        applyInstructorRouteToFms: applyInstructorRouteToFms,
        runtime: failureRuntime
    };

    if (shouldInstallG1000Enhancements) {
        patchMapDataIntegrityForFailures();
    }


    // =========================================================================
    // 10. Garmin G1000 NXi Green Active COM Frequency & Separate COM Facility ID Box
    // =========================================================================
    let navComEnhancementsInstalled = false;

    const COM_TYPE_DISPLAY_MAP = {
        TWR: 'TOWER',
        TOWER: 'TOWER',
        GND: 'GROUND',
        GROUND: 'GROUND',
        APP: 'APPROACH',
        APPROACH: 'APPROACH',
        DEP: 'DEPARTURE',
        DEPARTURE: 'DEPARTURE',
        CTR: 'CENTER',
        CENTER: 'CENTER',
        CLR: 'CLEARANCE',
        CLNC: 'CLEARANCE',
        CLEARANCE: 'CLEARANCE',
        ATIS: 'ATIS',
        AWOS: 'AWOS',
        ASOS: 'ASOS',
        CTAF: 'CTAF',
        UNICOM: 'UNICOM',
        MULTICOM: 'MULTICOM',
        FSS: 'FSS'
    };

    function formatComFacilityLabel(idx) {
        try {
            if (typeof SimVar === 'undefined') return '';
            const comStatus = Number(SimVar.GetSimVarValue('COM STATUS:' + idx, 'Enum') || 0);
            if (!isNaN(comStatus) && comStatus > 0) return '';
            const freqMHz = Number(SimVar.GetSimVarValue('COM ACTIVE FREQUENCY:' + idx, 'MHz') || 0);
            const rawIdent = String(SimVar.GetSimVarValue('COM ACTIVE FREQ IDENT:' + idx, 'string') || '').trim();
            const rawType = String(SimVar.GetSimVarValue('COM ACTIVE FREQ TYPE:' + idx, 'string') || '').trim();
            const rawName = String(SimVar.GetSimVarValue('COM ACTIVE FREQ NAME:' + idx, 'string') || '').trim();
            const isJunk = function (s) { return !s || /^(COM|ACTIVE|NONE|UNKNOWN|OFF|UNICOM\s*0)$/i.test(s); };
            const id = isJunk(rawIdent) ? '' : rawIdent.toUpperCase();
            const tyRaw = isJunk(rawType) ? '' : rawType.toUpperCase();
            const ty = COM_TYPE_DISPLAY_MAP[tyRaw] || tyRaw;
            const nm = isJunk(rawName) ? '' : rawName.toUpperCase();
            const mergeLabel = function (base, typeStr, maxBaseLen) {
                const b = base ? base.trim() : '';
                const t = typeStr ? typeStr.trim() : '';
                if (!b && !t) return '';
                if (!b) return t.substr(0, 22);
                if (!t) return b.substr(0, 22);
                // Deduplicate labels like "ATIS" + "ATIS" or "PAINE TOWER" + "TOWER"
                if (b === t || b.endsWith(' ' + t) || (tyRaw && (b === tyRaw || b.endsWith(' ' + tyRaw)))) {
                    return b.substr(0, 22);
                }
                const prefix = maxBaseLen ? b.substr(0, maxBaseLen).trim() : b;
                return (prefix + ' ' + t).substr(0, 22);
            };
            if (id) {
                return mergeLabel(id, ty, 0);
            }
            if (nm) {
                return mergeLabel(nm, ty, 12);
            }
            if (ty) {
                return ty.substr(0, 22);
            }
            if (Math.abs(freqMHz - 121.5) < 0.002) {
                return 'EMERGENCY';
            }
        } catch (e) {}
        return '';
    }

    function ensureNavComEnhancementStyles() {
        if (typeof document === 'undefined' || !document.head) return;
        if (document.getElementById && document.getElementById('wt-navcom-green-styles')) return;
        const st = document.createElement('style');
        st.id = 'wt-navcom-green-styles';
        st.textContent = [
            /* Authentic Garmin G1000 NXi green (#00ff00) exclusively on the pilot's active transmitting COM radio */
            '#NavComBox #Right .navcom-freqactive.wt-com-tx-active {',
            '  color: #00ff00 !important;',
            '}',
            /* Square off bottom-left corner of COM header box when the separate COM ID box is attached below */
            '#NavComBox #Right.wt-com-id-attached {',
            '  border-bottom-left-radius: 0px !important;',
            '}',
            /* Separate Garmin G1000 NXi COMM Frequency Identification box directly underneath #NavComBox #Right */
            '#wt-com-id-box {',
            '  position: absolute;',
            '  top: 56px;',
            '  right: 0px;',
            '  width: 250px;',
            '  height: 22px;',
            '  line-height: 21px;',
            '  background: linear-gradient(to bottom, rgb(16, 20, 32), rgb(6, 8, 14));',
            '  border-left: 1px solid rgb(100, 100, 100);',
            '  border-bottom: 1px solid rgb(100, 100, 100);',
            '  border-bottom-left-radius: 6px;',
            '  box-sizing: border-box;',
            '  color: #00ff00;',
            '  font-family: Roboto, sans-serif;',
            '  font-size: 16px;',
            '  font-weight: normal;',
            '  letter-spacing: 0.4px;',
            '  text-align: center;',
            '  padding: 0 8px;',
            '  white-space: nowrap;',
            '  overflow: hidden;',
            '  text-overflow: ellipsis;',
            '  z-index: 9;',
            '  pointer-events: none;',
            '  display: none;',
            '}',
            'wtg1000-mfd #wt-com-id-box {',
            '  width: 254px;',
            '}'
        ].join('\n');
        document.head.appendChild(st);
    }

    // Fix stock NavComPublisher.publishSignalStrength dropping radio index (NAV2 signal un-hiding stale NAV1 ident
    // when NAV1 is out of range, and deselected NAV radio never hiding stale ident on signal loss).
    function syncNavRadioIdentVisibility() {
        try {
            if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
            if (typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') return;
            const leftBox = document.querySelector('#NavComBox #Left');
            if (!leftBox || typeof leftBox.querySelectorAll !== 'function') return;
            const navRows = leftBox.querySelectorAll('.navcom-frequencyelement-container');
            if (!navRows || navRows.length === 0) return;
            for (let i = 0; i < Math.min(2, navRows.length); i++) {
                const row = navRows[i];
                const identEl = row && typeof row.querySelector === 'function' ? row.querySelector('.navcom-ident') : null;
                if (!identEl || !identEl.style) continue;
                const idx = i + 1;
                const sig = Number(SimVar.GetSimVarValue('NAV SIGNAL:' + idx, 'Number') || 0);
                const hasNav = Number(SimVar.GetSimVarValue('NAV HAS NAV:' + idx, 'Bool') || 0) > 0;
                const identStr = String(SimVar.GetSimVarValue('NAV IDENT:' + idx, 'string') || '').trim();
                const rowFailed = Boolean(row.classList && row.classList.contains('failed-instr'));
                if (!rowFailed && sig > 0 && hasNav && identStr) {
                    if (identEl.textContent !== identStr) {
                        identEl.textContent = identStr;
                    }
                    if (identEl.style.display === 'none') {
                        identEl.style.display = '';
                    }
                } else {
                    if (identEl.style.display !== 'none') {
                        identEl.style.display = 'none';
                    }
                }
            }
        } catch (e) {}
    }

    function syncNavComGreenDisplay() {
        try {
            ensureNavComEnhancementStyles();
            syncNavRadioIdentVisibility();
            if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
            const navComBox = document.querySelector('#NavComBox');
            const rightBox = document.querySelector('#NavComBox #Right');
            if (!rightBox || typeof rightBox.querySelectorAll !== 'function') return;

            const rows = rightBox.querySelectorAll('.navcom-frequencyelement-container');
            if (!rows || rows.length < 2) return;

            let tx1 = false;
            let tx2 = false;
            try {
                if (typeof SimVar !== 'undefined') {
                    const rawTx1 = Number(SimVar.GetSimVarValue('COM TRANSMIT:1', 'Bool') || 0) > 0;
                    const rawTx2 = Number(SimVar.GetSimVarValue('COM TRANSMIT:2', 'Bool') || 0) > 0;
                    const rawPtt = SimVar.GetSimVarValue('PILOT TRANSMITTER TYPE', 'Enum');
                    const hasPtt = (rawPtt !== undefined && rawPtt !== null && !isNaN(Number(rawPtt)));
                    const pilotTxType = hasPtt ? Math.round(Number(rawPtt)) : -1;
                    // Guarantee mutually exclusive pilot TX selection:
                    // When copilot TX remains on COM2 while pilot switches back to COM1 TX only, MSFS reports
                    // both COM TRANSMIT:1=1 and COM TRANSMIT:2=1; PILOT TRANSMITTER TYPE (0=COM1, 1=COM2) breaks the tie cleanly.
                    if (rawTx1 && !rawTx2) {
                        tx1 = true;
                        tx2 = false;
                    } else if (!rawTx1 && rawTx2) {
                        tx1 = false;
                        tx2 = true;
                    } else if (rawTx1 && rawTx2) {
                        if (pilotTxType === 0) {
                            tx1 = true;
                            tx2 = false;
                        } else if (pilotTxType === 1) {
                            tx1 = false;
                            tx2 = true;
                        } else {
                            tx1 = true;
                            tx2 = false;
                        }
                    }
                }
            } catch (e) {}
            if (!tx1 && !tx2) {
                const a1 = rows[0].querySelector && rows[0].querySelector('.navcom-freqactive');
                const a2 = rows[1].querySelector && rows[1].querySelector('.navcom-freqactive');
                if (a1 && a1.classList && a1.classList.contains('transmit-selected') && !(a2 && a2.classList && a2.classList.contains('transmit-selected'))) {
                    tx1 = true;
                } else if (a2 && a2.classList && a2.classList.contains('transmit-selected') && !(a1 && a1.classList && a1.classList.contains('transmit-selected'))) {
                    tx2 = true;
                }
            }

            // Highlight active transmitting COM frequency in Garmin green (#00ff00)
            let activeTxIdx = 0;
            let activeRowFailed = false;
            for (let i = 0; i < 2; i++) {
                const row = rows[i];
                const comIdx = i + 1;
                let comInvalid = false;
                try {
                    if (typeof SimVar !== 'undefined') {
                        const st = Number(SimVar.GetSimVarValue('COM STATUS:' + comIdx, 'Enum') || 0);
                        if (!isNaN(st) && st > 0) {
                            comInvalid = true;
                        }
                    }
                } catch (e) {}
                const rowFailed = comInvalid || Boolean(row.classList && row.classList.contains('failed-instr'));
                const isTx = ((i === 0) ? tx1 : tx2) && !rowFailed;
                const actEl = row.querySelector ? row.querySelector('.navcom-freqactive') : null;
                if (actEl && actEl.classList) {
                    actEl.classList.toggle('wt-com-tx-active', isTx);
                }
                if (isTx && activeTxIdx === 0) {
                    activeTxIdx = comIdx;
                    activeRowFailed = rowFailed;
                }
            }

            // Detect if a 3rd-party aircraft (e.g. COWS DA40) already renders its own custom COM ident box inside #Right
            const hasNativeCustomComIdent = Boolean(
                rightBox.querySelector && rightBox.querySelector('[class*="com-ident"]:not(.navcom-ident):not(#wt-com-id-box), [class*="com-name"]:not(#wt-com-id-box), [class*="freq-name"]:not(#wt-com-id-box)')
            );

            // On MFD, show the separate drop-down box on Reversionary mode & NavMap/WeatherRadar pages,
            // hiding it on TrafficPage (overlaps .mfd-trafficmap .map-indicator-group-top-right) and full-height MFD pages
            // (FPL, Aux GPS/System Status, System Setup, WPT, NRST).
            // On PFD, always show it directly below #NavComBox #Right (above the altimeter tape).
            let allowSeparateBox = !hasNativeCustomComIdent;
            if (allowSeparateBox && isMfdContext && !failureRuntime.mfdReversionaryActive) {
                const curPageKey = (submenuViewService && submenuViewService.openPageKey && typeof submenuViewService.openPageKey.get === 'function')
                    ? String(submenuViewService.openPageKey.get() || '')
                    : 'NavMapPage';
                if (curPageKey && curPageKey !== 'NavMapPage' && curPageKey !== 'WeatherRadarPage') {
                    allowSeparateBox = false;
                }
            }

            const mountParent = navComBox || rightBox.parentElement;
            let idBox = (typeof document.getElementById === 'function') ? document.getElementById('wt-com-id-box') : null;
            if (!idBox && mountParent && typeof document.createElement === 'function') {
                idBox = document.createElement('div');
                idBox.id = 'wt-com-id-box';
                mountParent.appendChild(idBox);
            }

            const facText = (allowSeparateBox && activeTxIdx > 0 && !activeRowFailed)
                ? formatComFacilityLabel(activeTxIdx)
                : '';

            if (idBox) {
                if (facText) {
                    if (idBox.textContent !== facText) {
                        idBox.textContent = facText;
                    }
                    if (idBox.style) {
                        idBox.style.display = 'block';
                        try {
                            const rb = typeof rightBox.getBoundingClientRect === 'function' ? rightBox.getBoundingClientRect() : null;
                            if (rb && rb.width > 120 && rb.bottom > 40 && rb.bottom < 80) {
                                idBox.style.width = Math.round(rb.width) + 'px';
                                idBox.style.top = Math.round(rb.bottom) + 'px';
                            }
                        } catch (e) {}
                    }
                } else if (idBox.style) {
                    idBox.style.display = 'none';
                }
            }
            if (rightBox.classList) {
                rightBox.classList.toggle('wt-com-id-attached', Boolean(facText));
            }
        } catch (e) {}
    }

    function installNavComEnhancements(binder) {
        if (navComEnhancementsInstalled) return;
        navComEnhancementsInstalled = true;
        ensureNavComEnhancementStyles();
        try {
            window.__WTG1000_COM_HELPER__ = {
                formatComFacilityLabel: formatComFacilityLabel,
                syncNavComGreenDisplay: syncNavComGreenDisplay,
                syncNavRadioIdentVisibility: syncNavRadioIdentVisibility
            };
        } catch (e) {}
        try {
            const bus = binder && binder.bus;
            if (bus && typeof bus.getSubscriber === 'function') {
                const sub = bus.getSubscriber();
                const trig = function () {
                    if (typeof setTimeout === 'function') setTimeout(syncNavComGreenDisplay, 60);
                    else syncNavComGreenDisplay();
                };
                ['com_transmit_1', 'com_transmit_2', 'com_active_frequency_1', 'com_active_frequency_2',
                 'nav_signal_1', 'nav_signal_2', 'nav_has_nav_1', 'nav_has_nav_2', 'nav_ident_1', 'nav_ident_2',
                 'set_signal_strength', 'set_ident'].forEach(function (t) {
                    try { sub.on(t).handle(trig); } catch (e) {}
                });
            }
        } catch (e) {}
        if (typeof setInterval === 'function') {
            setInterval(syncNavComGreenDisplay, 250);
        }
        if (typeof setTimeout === 'function') {
            setTimeout(syncNavComGreenDisplay, 300);
            setTimeout(syncNavComGreenDisplay, 1500);
        }
        syncNavComGreenDisplay();
    }

    // =========================================================================
    // 10. Beechcraft Baron G58 (MSFS 2024) Missing EIS Lean & System Pages Fix
    // =========================================================================
    let baronG58EisPatched = false;

    function isBaronG58Airframe() {
        try {
            if (typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') return false;
            const title = String(SimVar.GetSimVarValue('TITLE', 'string') || '');
            const model = String(SimVar.GetSimVarValue('ATC MODEL', 'string') || '');
            const combined = title + ' ' + model;
            if (!(/(?:^|[^A-Z0-9])(?:BE58|G58)(?:[^A-Z0-9]|$)|BARON\s*G?58/i.test(combined))) return false;
            const engCnt = Number(SimVar.GetSimVarValue('NUMBER OF ENGINES', 'number') || 0);
            if (engCnt > 0 && engCnt !== 2) return false;
            return true;
        } catch (e) {
            return false;
        }
    }

    function buildBaronG58LeanAndSystemXml() {
        const manGaugeXml = [
            '<Gauge>',
            '  <Type>DoubleVertical</Type>',
            '  <Style><Height>70</Height></Style>',
            '  <ID>Piston_ManifoldGauge</ID>',
            '  <Title>MAN</Title>',
            '  <Unit/>',
            '  <Minimum>10</Minimum>',
            '  <Maximum>35</Maximum>',
            '  <Value><Simvar name="ENG MANIFOLD PRESSURE:1" unit="inHg"/></Value>',
            '  <Value2><Simvar name="ENG MANIFOLD PRESSURE:2" unit="inHg"/></Value2>',
            '  <ColorZone><Color>white</Color><Begin>10</Begin><End>15</End></ColorZone>',
            '  <ColorZone><Color>green</Color><Begin>15</Begin><End>29.6</End></ColorZone>',
            '  <ColorZone><Color>white</Color><Begin>29.6</Begin><End>35</End></ColorZone>',
            '  <GraduationLength text="False">5</GraduationLength>',
            '</Gauge>'
        ].join('\n');

        const rpmGaugeXml = [
            '<Gauge>',
            '  <Type>DoubleVertical</Type>',
            '  <Style><Height>70</Height><TextIncrement>10</TextIncrement></Style>',
            '  <ID>Piston_RPMGauge</ID>',
            '  <Title/>',
            '  <Unit>RPM</Unit>',
            '  <Minimum>0</Minimum>',
            '  <Maximum>3000</Maximum>',
            '  <Value><Simvar name="PROP RPM:1" unit="rpm"/></Value>',
            '  <Value2><Simvar name="PROP RPM:2" unit="rpm"/></Value2>',
            '  <ColorZone><Color>white</Color><Begin>0</Begin><End>1800</End></ColorZone>',
            '  <ColorZone><Color>green</Color><Begin>1800</Begin><End>2700</End></ColorZone>',
            '  <ColorZone><Color>red</Color><Begin>2700</Begin><End>3000</End></ColorZone>',
            '  <GraduationLength text="False">500</GraduationLength>',
            '</Gauge>'
        ].join('\n');

        const leanXml = [
            '<LeanPage>',
            manGaugeXml,
            rpmGaugeXml,
            '<Gauge>',
            '  <Type>DoubleHorizontal</Type>',
            '  <ID>Piston_FuelFlow</ID>',
            '  <Title>FFLOW GPH</Title>',
            '  <Unit/>',
            '  <CursorText>L</CursorText>',
            '  <CursorText2>R</CursorText2>',
            '  <Minimum>0</Minimum>',
            '  <Maximum>30</Maximum>',
            '  <Value><Simvar name="ENG FUEL FLOW GPH:1" unit="gallons per hour"/></Value>',
            '  <Value2><Simvar name="ENG FUEL FLOW GPH:2" unit="gallons per hour"/></Value2>',
            '  <ColorZone><Color>green</Color><Begin>3</Begin><End>27.4</End></ColorZone>',
            '  <ColorZone><Color>red</Color><Begin>27.4</Begin><End>30</End></ColorZone>',
            '  <GraduationLength text="False">5</GraduationLength>',
            '</Gauge>',
            '<Gauge>',
            '  <Type>TwinCylinder</Type>',
            '  <ID>G58_Twin_EGT</ID>',
            '  <Title>EGT</Title>',
            '  <Unit>\u00B0F</Unit>',
            '  <Rows>13</Rows>',
            '  <Columns>6</Columns>',
            '  <Minimum>1000</Minimum>',
            '  <Maximum>1600</Maximum>',
            '  <TempOrder>1,4,2,5,3,6</TempOrder>',
            '  <Value><Simvar name="GENERAL ENG EXHAUST GAS TEMPERATURE:1" unit="farenheit"/></Value>',
            '  <Value2><Simvar name="GENERAL ENG EXHAUST GAS TEMPERATURE:2" unit="farenheit"/></Value2>',
            '  <Style><ShowPeak>True</ShowPeak><TextIncrement>5</TextIncrement></Style>',
            '</Gauge>',
            '<Gauge>',
            '  <Type>TwinCylinder</Type>',
            '  <ID>G58_Twin_CHT</ID>',
            '  <Title>CHT</Title>',
            '  <Unit>\u00B0F</Unit>',
            '  <Rows>13</Rows>',
            '  <Columns>6</Columns>',
            '  <Minimum>200</Minimum>',
            // WT draws the CHT redline at the top of the scale: Maximum = the IO-550 limit, 460 F.
            '  <Maximum>460</Maximum>',
            '  <TempOrder>1,4,2,5,3,6</TempOrder>',
            '  <Value><Simvar name="ENG CYLINDER HEAD TEMPERATURE:1" unit="farenheit"/></Value>',
            '  <Value2><Simvar name="ENG CYLINDER HEAD TEMPERATURE:2" unit="farenheit"/></Value2>',
            '  <Style><ShowRedline>True</ShowRedline><TextIncrement>5</TextIncrement></Style>',
            '</Gauge>',
            '</LeanPage>'
        ].join('\n');

        const galRemExpr = '<Simvar name="L:WT1000_Fuel_GalRemaining" unit="gallon"/>';
        const sysXml = [
            '<SystemPage>',
            manGaugeXml,
            rpmGaugeXml,
            // Layout per the Garmin G58 NXi System page (Figure 3-3): L/R columns under each heading.
            '<Text><Style><Margins><Top>6</Top></Margins></Style><Left>-------</Left><Center>System</Center><Right>-------</Right></Text>',
            '<Text><Left>L</Left><Center>Oil</Center><Right>R</Right></Text>',
            '<Text><Left><ToFixed precision="0"><Simvar name="GENERAL ENG OIL TEMPERATURE:1" unit="celsius"/></ToFixed></Left><Center>\u00B0C</Center><Right><ToFixed precision="0"><Simvar name="GENERAL ENG OIL TEMPERATURE:2" unit="celsius"/></ToFixed></Right></Text>',
            '<Text><Center>PSI</Center></Text>',
            '<Text><Left><ToFixed precision="1"><Simvar name="GENERAL ENG OIL PRESSURE:1" unit="psi"/></ToFixed></Left><Right><ToFixed precision="1"><Simvar name="GENERAL ENG OIL PRESSURE:2" unit="psi"/></ToFixed></Right></Text>',
            '<Text><Style><Margins><Top>6</Top></Margins></Style><Left>-----</Left><Center>Fuel CALC</Center><Right>-----</Right></Text>',
            '<Text><Left>GAL REM</Left><Right><ToFixed precision="1">' + galRemExpr + '</ToFixed></Right></Text>',
            '<Text><Left>GAL Used</Left><Right><ToFixed precision="1"><Simvar name="L:WT1000_Fuel_GalBurned" unit="gallon"/></ToFixed></Right></Text>',
            '<Text><Style><Margins><Top>6</Top></Margins></Style><Left>-----</Left><Center>Electrical</Center><Right>-----</Right></Text>',
            '<Text><Left>L</Left><Center>ALT Load %</Center><Right>R</Right></Text>',
            '<Text><Left><ToFixed precision="0"><Simvar name="ELECTRICAL GENERATOR AMPS:1" unit="amps"/></ToFixed></Left><Right><ToFixed precision="0"><Simvar name="ELECTRICAL GENERATOR AMPS:2" unit="amps"/></ToFixed></Right></Text>',
            '<Text><Left>L</Left><Center>Bus Volts</Center><Right>R</Right></Text>',
            '<Text><Left><ToFixed precision="1"><Simvar name="ELECTRICAL BUS VOLTAGE:2" unit="volts"/></ToFixed></Left><Right><ToFixed precision="1"><Simvar name="ELECTRICAL BUS VOLTAGE:3" unit="volts"/></ToFixed></Right></Text>',
            '</SystemPage>'
        ].join('\n');

        return '<EngineDisplay>' + leanXml + sysXml + '</EngineDisplay>';
    }

    // Both displays: the PFD shows the same EIS and softkeys in reversionary mode.
    function ensureBaronG58EisLeanAndSystemPages(explicitInst) {
        try {
            if (!isBaronG58Airframe()) return false;
            const inst = explicitInst || ((typeof document !== 'undefined' && typeof document.querySelector === 'function')
                ? (document.querySelector('wtg1000-mfd') || document.querySelector('wtg1000-pfd'))
                : null);
            if (!inst || !inst.airframeOptions || !inst.airframeOptions.gaugeConfig || !inst.gaugeFactory) {
                return false;
            }
            const gc = inst.airframeOptions.gaugeConfig;
            if (gc.leanPage && gc.systemPage) {
                return false; // Aircraft already defines both Lean and System pages (e.g., MSFS 2020 Baron G58)
            }
            if (typeof inst.gaugeFactory._parseConfig !== 'function' || typeof DOMParser === 'undefined') {
                return false;
            }
            const xmlDoc = new DOMParser().parseFromString(buildBaronG58LeanAndSystemXml(), 'application/xml');
            if (!xmlDoc) return false;
            let patched = false;
            if (!gc.leanPage) {
                const leanEl = xmlDoc.getElementsByTagName('LeanPage')[0];
                if (leanEl) {
                    const parsedLean = inst.gaugeFactory._parseConfig(leanEl);
                    if (Array.isArray(parsedLean) && parsedLean.length > 0) {
                        gc.leanPage = parsedLean;
                        patched = true;
                    }
                }
            }
            if (!gc.systemPage) {
                const sysEl = xmlDoc.getElementsByTagName('SystemPage')[0];
                if (sysEl) {
                    const parsedSys = inst.gaugeFactory._parseConfig(sysEl);
                    if (Array.isArray(parsedSys) && parsedSys.length > 0) {
                        gc.systemPage = parsedSys;
                        patched = true;
                    }
                }
            }
            if (patched) {
                baronG58EisPatched = true;
            }
            return patched;
        } catch (e) {
            return false;
        }
    }

    // =========================================================================
    // 10b. Beechcraft Baron G58 Twin-Needle MAN / RPM Dials (Engine page)
    // =========================================================================
    // Replaces the stock DoubleVertical MAN and RPM gauges on the Baron G58
    // Engine page with Garmin's split twin-needle dials (left engine sweeps the
    // left half of the dial, right engine the right half) plus the propeller
    // sync arrow on the RPM dial. Strictly scoped to Baron G58 airframes; the
    // XMLGaugeColumn dispatch only acts on gauges retyped to WTE_TwinDial, so
    // it is a no-op on every other aircraft. Falls back to the stock gauge if
    // anything goes wrong while building the dial.
    const WTE_TWIN_DIAL_TYPE = 'WTE_TwinDial';
    // Custom gauge types drawn by this plugin instead of WT: gaugeType -> function (spec, logicHost, container).
    // A renderer appends one gauge element to `container` and throws on failure (the stock gauge is then used).
    // Other aircraft sections register their own types here (e.g. the G36 single-needle dial).
    const WTE_CUSTOM_GAUGE_RENDERERS = {};
    const WTE_TWIN_DIAL_IDS = { Piston_ManifoldGauge: 'man', Piston_RPMGauge: 'rpm' };
    // Other Garmin G58 EIS details the sim's config gets wrong (applied alongside the twin dials).
    // Titles as printed in the Garmin G58 NXi manual (Figure 3-2), by stock ID, else by title text.
    const WTE_BARON_EIS_TITLES = { Piston_OilPressGauge: 'Oil PRES' };
    const WTE_BARON_EIS_TITLE_TEXT = [
        { re: /^OIL PRES/, title: 'Oil PRES' },
        { re: /^OIL TEMP/, title: 'Oil TEMP' },
        { re: /^ALT LOAD/, title: 'ALT Load' },
        { re: /^FUEL QTY/, title: 'Fuel QTY GAL', clearUnit: true }
    ];
    // ALT Load (NXi Figure 3-2): green to 100 %, yellow 100-110 %; the bar ends at 110.
    const WTE_BARON_ALTLOAD = {
        min: 0, max: 110,
        zones: [{ color: 'green', begin: 0, end: 100 }, { color: 'yellow', begin: 100, end: 110 }]
    };
    // ALT Load = each alternator's own output as % of its rating. The stock gauge reads ELECTRICAL BUS
    // AMPS:1/2, which are bus loads (bus 1 is a main bus that barely moves; the alternator buses are 2
    // and 3, and an off alternator's bus still reads its own ~13 A load fed from the other side).
    // v2 electrical: ELECTRICAL GENERATOR AMPS:n is the alternator's output (GENALT simvars read 0).
    // Textron G58 S&D 9.3: two 100-amp alternators, so amps = percent.
    const WTE_BARON_ALT_RATED_AMPS = 100;
    const WTE_BARON_ALT_GEN_INDEX = [1, 2];         // L, R
    const WTE_BARON_BUS_VOLT_INDEX = [2, 3];        // L, R alternator buses (probe: follow the ALT switches)
    // Display lag (seconds) on the ALT Load pointers: the sim's electrical solver steps instantly when an
    // alternator switches. Same first-order filter as the G36 (wteSmoothedLogic), faster: ~95 % in 1.2 s.
    const WTE_BARON_ALTLOAD_TAU = 0.4;

    function wteBaronAltLoadLogic(genIndex) {
        const logic = {
            getValue: function () {
                try {
                    const a = Number(SimVar.GetSimVarValue('ELECTRICAL GENERATOR AMPS:' + genIndex, 'amps')) || 0;
                    return Math.max(0, a) * 100 / WTE_BARON_ALT_RATED_AMPS;
                } catch (e) { return 0; }
            },
            getValueAsNumber: function () { return logic.getValue(); },
            getValueAsString: function () { return String(logic.getValue()); }
        };
        return logic;
    }

    /** Sets a stock Engine-page gauge's title to the Garmin text; ALT Load also gets its 0-110 scale. */
    function wteApplyBaronEisTitle(cfg) {
        if (!cfg || typeof cfg.title !== 'string') return;
        if (typeof WTE_BARON_EIS_TITLES[cfg.id] === 'string') { cfg.title = WTE_BARON_EIS_TITLES[cfg.id]; return; }
        const text = cfg.title.toUpperCase().replace(/\s+/g, ' ').trim();
        for (let i = 0; i < WTE_BARON_EIS_TITLE_TEXT.length; i++) {
            const m = WTE_BARON_EIS_TITLE_TEXT[i];
            if (!m.re.test(text)) continue;
            cfg.title = m.title;
            if (m.clearUnit) cfg.unit = '';
            if (m.title === 'ALT Load') {
                cfg.value1 = wteSmoothedLogic(wteBaronAltLoadLogic(WTE_BARON_ALT_GEN_INDEX[0]), WTE_BARON_ALTLOAD_TAU);
                cfg.value2 = wteSmoothedLogic(wteBaronAltLoadLogic(WTE_BARON_ALT_GEN_INDEX[1]), WTE_BARON_ALTLOAD_TAU);
                cfg.minimum = wteConstLogic(WTE_BARON_ALTLOAD.min);
                cfg.maximum = wteConstLogic(WTE_BARON_ALTLOAD.max);
                cfg.colorZones = WTE_BARON_ALTLOAD.zones.map(function (z) { return { color: z.color, begin: wteConstLogic(z.begin), end: wteConstLogic(z.end) }; });
            }
            return;
        }
    }
    // Fuel flow: Garmin shows "FFLOW" over "GPH", with a numeric readout (one decimal) for each engine.
    const WTE_FFLOW_NUMERIC_IDS = { Piston_FuelFlow: true };
    // Fuel quantity: Garmin labels the scale "0" and ">75", clear of the L/R pointers.
    const WTE_FUEL_QTY_IDS = { Piston_FuelGauge: true };
    // Fuel flow scale per the Garmin G58 graphic & IO-550-C POH: 0-30 GPH with nine evenly spaced ticks
    // (every 3 GPH), no bar below 3, green 3-27.4, red 27.4-30. Applied only when the gauge's range is 0-30.
    const WTE_BARON_FFLOW_SCALE = {
        min: 0, max: 30, graduation: 3,
        zones: [{ color: 'green', begin: 3, end: 27.4 }, { color: 'red', begin: 27.4, end: 30 }]
    };

    // A constant stand-in for a CompositeLogicXMLElement (WT reads zone limits with getValueAsNumber).
    function wteConstLogic(v) {
        return {
            getValueAsNumber: function () { return v; },
            getValueAsString: function () { return String(v); }
        };
    }

    function wteApplyBaronFuelFlowScale(cfg) {
        const sc = WTE_BARON_FFLOW_SCALE;
        if (wteLogicNumber(cfg.minimum, NaN) !== sc.min || wteLogicNumber(cfg.maximum, NaN) !== sc.max) return false;
        cfg.graduationLength = sc.graduation;
        const zones = [];
        for (let i = 0; i < sc.zones.length; i++) {
            const z = sc.zones[i];
            zones.push({ color: z.color, begin: wteConstLogic(z.begin), end: wteConstLogic(z.end) });
        }
        cfg.colorZones = zones;
        return true;
    }
    // Prop sync arrow: full deflection is 90 deg (horizontal), reached at this RPM split.
    const WTE_SYNC_MAX_DEFLECTION_DEG = 90;
    const WTE_SYNC_FULL_SCALE_RPM = 200;
    const WTE_SYNC_SMOOTHING = 0.35;
    const WTE_SYNC_MIN_RUNNING_RPM = 100;
    // Baron G58 RPM scale, measured from the Garmin G58 pilot's guide graphic.
    // [rpm, degrees from straight up]. The scale is not linear: 0 to 1700 RPM is
    // compressed into the bottom of the arc and ticks are 200 RPM apart above that.
    // The red arc (2700-3000) occupies the last tick interval.
    const WTE_BARON_RPM_SCALE = [[0, 143], [1700, 118], [1900, 102], [2100, 90], [2300, 76], [2500, 63], [2700, 50], [3000, 41]];
    const WTE_BARON_RPM_TICKS = [0, 1700, 1900, 2100, 2300, 2500, 2700, 3000];
    // Garmin's RPM bands (green from 2000, halfway between the 1900 and 2100 ticks),
    // used instead of the sim's (which start green at 1800).
    const WTE_BARON_RPM_ZONES = [
        { color: 'white', begin: 0, end: 2000 },
        { color: 'green', begin: 2000, end: 2700 },
        { color: 'red', begin: 2700, end: 3000 }
    ];
    let baronG58TwinDialsPatched = false;

    function wteSvg(tag, attrs, parent) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
        if (attrs) {
            for (let k in attrs) {
                if (Object.prototype.hasOwnProperty.call(attrs, k)) el.setAttribute(k, String(attrs[k]));
            }
        }
        if (parent) parent.appendChild(el);
        return el;
    }

    // Azimuth in degrees: 0 = straight up, positive = clockwise.
    function wtePolar(cx, cy, r, az) {
        const rad = az * Math.PI / 180;
        return { x: cx + r * Math.sin(rad), y: cy - r * Math.cos(rad) };
    }

    function wteArcPath(cx, cy, r, az1, az2) {
        const p1 = wtePolar(cx, cy, r, az1);
        const p2 = wtePolar(cx, cy, r, az2);
        const sweep = az2 > az1 ? 1 : 0;
        const large = Math.abs(az2 - az1) > 180 ? 1 : 0;
        return 'M ' + p1.x.toFixed(2) + ' ' + p1.y.toFixed(2)
            + ' A ' + r + ' ' + r + ' 0 ' + large + ' ' + sweep + ' ' + p2.x.toFixed(2) + ' ' + p2.y.toFixed(2);
    }

    /**
     * Draws a Garmin-style split twin-needle dial into `container` (pure DOM, no SDK).
     * opts: { kind: 'man'|'rpm', min, max, zones: [{color, begin, end}], quantum,
     *         title, unit, graduation, showSync }
     * Returns { setLeft(v), setRight(v), setAlert(bool) }.
     */
    function wteBuildTwinDial(container, opts) {
        // Height trimmed 144 -> 132 (hub raised 6, readouts tucked under the scale labels) so the
        // Baron's full EIS column, with both dials and the FFLOW row, fits above the softkeys.
        const W = 148, H = 132;
        const cx = 74, cy = 56, R = 54;
        const BAND_W = 7;
        // Left engine sweeps -143 deg (min, bottom) .. -41 deg (max, top); right engine mirrors.
        // Sweep measured from the Garmin G58 graphic.
        const A_MIN = 143, A_MAX = 41;
        const min = opts.min, max = opts.max;
        const span = (max - min) || 1;
        // Optional non-linear scale: [[value, degreesFromUp], ...] in increasing value order.
        const scale = Array.isArray(opts.scale) && opts.scale.length >= 2 ? opts.scale : null;
        const azMag = function (v) {
            if (v < min) v = min;
            if (v > max) v = max;
            if (scale) {
                if (v <= scale[0][0]) return scale[0][1];
                for (let i = 1; i < scale.length; i++) {
                    if (v <= scale[i][0]) {
                        const a = scale[i - 1], b = scale[i];
                        return a[1] + (b[1] - a[1]) * (v - a[0]) / ((b[0] - a[0]) || 1);
                    }
                }
                return scale[scale.length - 1][1];
            }
            return A_MIN - (A_MIN - A_MAX) * ((v - min) / span);
        };
        const azLeft = function (v) { return -azMag(v); };
        const azRight = function (v) { return azMag(v); };
        const aBottom = azMag(min), aTop = azMag(max);

        const root = document.createElement('div');
        root.className = 'wte_twin_dial_container';
        root.style.position = 'relative';
        root.style.width = '100%';
        container.appendChild(root);

        const svg = wteSvg('svg', { viewBox: '0 0 ' + W + ' ' + H, width: '100%' }, root);
        svg.style.display = 'block';

        // Color bands, mirrored on both halves.
        const zones = opts.zones || [];
        for (let i = 0; i < zones.length; i++) {
            const z = zones[i];
            const b = Math.max(min, Math.min(max, z.begin));
            const e = Math.max(min, Math.min(max, z.end));
            if (!(e > b)) continue;
            const rBand = R - BAND_W / 2;
            wteSvg('path', { d: wteArcPath(cx, cy, rBand, azLeft(b), azLeft(e)), fill: 'none', stroke: z.color, 'stroke-width': BAND_W }, svg);
            wteSvg('path', { d: wteArcPath(cx, cy, rBand, azRight(e), azRight(b)), fill: 'none', stroke: z.color, 'stroke-width': BAND_W }, svg);
        }

        // Outer white scale arcs and graduation ticks.
        wteSvg('path', { d: wteArcPath(cx, cy, R, -aBottom, -aTop), fill: 'none', stroke: 'white', 'stroke-width': 1 }, svg);
        wteSvg('path', { d: wteArcPath(cx, cy, R, aTop, aBottom), fill: 'none', stroke: 'white', 'stroke-width': 1 }, svg);
        let tickVals = [];
        if (Array.isArray(opts.ticks) && opts.ticks.length >= 2) {
            tickVals = opts.ticks.slice();
        } else {
            const grad = opts.graduation > 0 ? opts.graduation : span / 5;
            for (let v = min; v <= max + 1e-6; v += grad) tickVals.push(v);
            if (tickVals[tickVals.length - 1] < max - 1e-6) tickVals.push(max);
        }
        for (let i = 0; i < tickVals.length; i++) {
            const isEnd = i === 0 || i === tickVals.length - 1;
            const len = isEnd ? 12 : 9;
            const azs = [azLeft(tickVals[i]), azRight(tickVals[i])];
            for (let j = 0; j < 2; j++) {
                const p1 = wtePolar(cx, cy, R - len, azs[j]);
                const p2 = wtePolar(cx, cy, R, azs[j]);
                wteSvg('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: 'white', 'stroke-width': isEnd ? 1.5 : 1 }, svg);
            }
        }

        // Scale labels: max at top, min at the bottom ends.
        const fmtLabel = function (v) { return String(Math.round(v * 10) / 10); };
        const maxText = fmtLabel(max), minText = fmtLabel(min);
        const label = function (text, x, y, anchor) {
            const t = wteSvg('text', { x: x, y: y, fill: 'white', 'font-size': 15, 'text-anchor': anchor || 'middle' }, svg);
            t.textContent = text;
            return t;
        };
        if (maxText.length <= 2) {
            const pl = wtePolar(cx, cy, R + 2, -aTop), pr = wtePolar(cx, cy, R + 2, aTop);
            label(maxText, pl.x - 2, pl.y - 1, 'end');
            label(maxText, pr.x + 2, pr.y - 1, 'start');
        } else {
            // Single wide label (e.g. "3000"): centered between the arc tops, level with their ends.
            const pt = wtePolar(cx, cy, R, aTop);
            label(maxText, cx, pt.y + 3, 'middle');
        }
        const bl = wtePolar(cx, cy, R, -aBottom), br = wtePolar(cx, cy, R, aBottom);
        label(minText, bl.x + 3, bl.y + 11, 'start');
        label(minText, br.x - 3, br.y + 11, 'end');

        // Title above the hub, unit below (MAN / IN HG; RPM).
        if (opts.title) {
            const t = wteSvg('text', { x: cx, y: cy - 16, fill: 'white', 'font-size': 16, 'text-anchor': 'middle' }, svg);
            t.textContent = opts.title;
        }
        if (opts.unit) {
            const u = wteSvg('text', { x: cx, y: cy + 26, fill: 'white', 'font-size': 14, 'text-anchor': 'middle' }, svg);
            u.textContent = opts.unit;
        }

        // Propeller sync arrow (RPM only): points up when synced, tip swings toward the slower prop.
        let syncGroup = null;
        const pivot = { x: cx, y: cy + 30 };
        if (opts.showSync) {
            // Reference ticks at half (45 deg) and full (90 deg) deflection on each side.
            const tickAz = [-WTE_SYNC_MAX_DEFLECTION_DEG, -WTE_SYNC_MAX_DEFLECTION_DEG / 2, WTE_SYNC_MAX_DEFLECTION_DEG / 2, WTE_SYNC_MAX_DEFLECTION_DEG];
            for (let t = 0; t < tickAz.length; t++) {
                const p1 = wtePolar(pivot.x, pivot.y, 20, tickAz[t]);
                const p2 = wtePolar(pivot.x, pivot.y, 25, tickAz[t]);
                wteSvg('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: 'white', 'stroke-width': 1.5 }, svg);
            }
            syncGroup = wteSvg('g', null, svg);
            wteSvg('path', {
                d: 'M ' + pivot.x + ' ' + (pivot.y - 18) + ' l -4 6 l 3 0 l 0 12 l 2 0 l 0 -12 l 3 0 z',
                fill: 'white', stroke: 'black', 'stroke-width': 0.4
            }, syncGroup);
        }

        // Needles (drawn pointing up, rotated about the hub): one connected outline,
        // thin shaft into an arrowhead that is long and steep toward the point and
        // short and shallow at the root, where it joins the shaft.
        const makeNeedle = function () {
            const g = wteSvg('g', null, svg);
            const tipY = cy - (R - 2);
            const wideY = tipY + 11;   // widest point of the head
            const rootY = tipY + 16;   // head joins the shaft
            const hubY = cy - 5;
            const HW = 5.5, SW = 0.95;  // head and shaft half-widths
            wteSvg('path', {
                d: 'M ' + cx + ' ' + tipY
                    + ' L ' + (cx - HW) + ' ' + wideY + ' L ' + (cx - SW) + ' ' + rootY + ' L ' + (cx - SW) + ' ' + hubY
                    + ' L ' + (cx + SW) + ' ' + hubY + ' L ' + (cx + SW) + ' ' + rootY + ' L ' + (cx + HW) + ' ' + wideY + ' Z',
                fill: 'white', stroke: 'black', 'stroke-width': 0.4, 'stroke-linejoin': 'round'
            }, g);
            return g;
        };
        const needleL = makeNeedle();
        const needleR = makeNeedle();
        wteSvg('circle', { cx: cx, cy: cy, r: 6.5, fill: 'rgb(40,40,40)', stroke: 'rgb(90,90,90)', 'stroke-width': 0.8 }, svg);

        // Digital readouts.
        const q = opts.quantum > 0 ? opts.quantum : 1;
        const decimals = q < 1 ? (String(q).split('.')[1] || '').length : 0;
        const readL = wteSvg('text', { x: 4, y: H - 2, fill: 'white', 'font-size': 22, 'text-anchor': 'start' }, svg);
        const readR = wteSvg('text', { x: W - 4, y: H - 2, fill: 'white', 'font-size': 22, 'text-anchor': 'end' }, svg);

        const colorFor = function (v) {
            // Clamp like the needle, so an overspeed past the scale end stays red (not white).
            // Iterate in reverse to match painter's order (narrow red/yellow zones declared after a base zone win).
            const cv = Math.max(min, Math.min(max, v));
            for (let i = zones.length - 1; i >= 0; i--) {
                const z = zones[i];
                if (cv >= z.begin && cv <= z.end) {
                    const c = String(z.color).toLowerCase();
                    return (c === 'red' || c === 'yellow') ? c : 'white';
                }
            }
            return 'white';
        };
        const fmt = function (v) {
            const r = Math.round(v / q) * q;
            return decimals > 0 ? r.toFixed(decimals) : String(Math.round(r));
        };

        let lastL = min, lastR = min, syncDeg = 0;
        let hasL = false, hasR = false, syncInitialized = false;
        let syncTimer = null;
        const computeSyncTarget = function () {
            if (lastL < WTE_SYNC_MIN_RUNNING_RPM && lastR < WTE_SYNC_MIN_RUNNING_RPM) return 0;
            // Left slower (L < R) -> negative -> tip deflects left, toward the slower prop.
            let target = (lastL - lastR) / WTE_SYNC_FULL_SCALE_RPM * WTE_SYNC_MAX_DEFLECTION_DEG;
            if (target > WTE_SYNC_MAX_DEFLECTION_DEG) target = WTE_SYNC_MAX_DEFLECTION_DEG;
            if (target < -WTE_SYNC_MAX_DEFLECTION_DEG) target = -WTE_SYNC_MAX_DEFLECTION_DEG;
            return target;
        };
        const stepSync = function () {
            syncTimer = null;
            if (!syncGroup || !hasL || !hasR) return;
            const target = computeSyncTarget();
            if (!syncInitialized) {
                syncInitialized = true;
                syncDeg = target;
            } else {
                syncDeg += (target - syncDeg) * WTE_SYNC_SMOOTHING;
                if (Math.abs(target - syncDeg) < 0.25) syncDeg = target;
            }
            syncGroup.setAttribute('transform', 'rotate(' + syncDeg.toFixed(2) + ' ' + pivot.x + ' ' + pivot.y + ')');
            if (Math.abs(target - syncDeg) >= 0.25 && typeof setTimeout === 'function' && root.isConnected !== false) {
                syncTimer = setTimeout(stepSync, 50);
            }
        };
        const updateSync = function () {
            if (!syncGroup || !hasL || !hasR) return;
            if (syncTimer !== null && typeof clearTimeout === 'function') {
                clearTimeout(syncTimer);
                syncTimer = null;
            }
            stepSync();
        };
        const setOne = function (needle, readout, az, v) {
            if (typeof v !== 'number' || !isFinite(v)) return;
            needle.setAttribute('transform', 'rotate(' + az.toFixed(2) + ' ' + cx + ' ' + cy + ')');
            const txt = fmt(v);
            if (readout.textContent !== txt) readout.textContent = txt;
            readout.setAttribute('fill', colorFor(v));
        };

        const api = {
            setLeft: function (v) {
                if (typeof v !== 'number' || !isFinite(v)) return;
                lastL = v;
                hasL = true;
                setOne(needleL, readL, azLeft(v), v);
                updateSync();
            },
            setRight: function (v) {
                if (typeof v !== 'number' || !isFinite(v)) return;
                lastR = v;
                hasR = true;
                setOne(needleR, readR, azRight(v), v);
                updateSync();
            },
            setAlert: function (on) {
                const anim = on ? 'AlertBlink 1s infinite' : '';
                readL.style.animation = anim;
                readR.style.animation = anim;
            }
        };
        setOne(needleL, readL, azLeft(min), min);
        setOne(needleR, readR, azRight(min), min);
        return api;
    }

    function wteLogicNumber(el, fallback) {
        try {
            if (el && typeof el.getValueAsNumber === 'function') {
                const v = el.getValueAsNumber();
                if (typeof v === 'number' && !isNaN(v)) return v;
            }
        } catch (e) {}
        return fallback;
    }

    function wteTwinDialOptions(cfg) {
        const kind = cfg.__wteKind || 'man';
        const min = wteLogicNumber(cfg.minimum, 0);
        const max = wteLogicNumber(cfg.maximum, kind === 'rpm' ? 3000 : 35);
        const zones = [];
        const cz = cfg.colorZones || [];
        for (let i = 0; i < cz.length; i++) {
            const z = cz[i];
            zones.push({ color: z.color || 'white', begin: wteLogicNumber(z.begin, min), end: wteLogicNumber(z.end, max) });
        }
        const garminRpm = kind === 'rpm' && min === 0 && max === 3000;
        if (garminRpm) {
            zones.length = 0;
            for (let i = 0; i < WTE_BARON_RPM_ZONES.length; i++) zones.push(WTE_BARON_RPM_ZONES[i]);
        }
        const style = cfg.style || {};
        let quantum = style.textIncrement;
        if (!(quantum > 0)) quantum = kind === 'rpm' ? 10 : 0.1;
        let title, unit;
        if (kind === 'rpm') {
            title = cfg.title || cfg.unit || 'RPM';
            unit = cfg.title ? (cfg.unit || '') : '';
        } else {
            title = cfg.title || 'MAN';
            unit = cfg.unit || 'IN HG';
        }
        return {
            kind: kind, min: min, max: max, zones: zones, quantum: quantum,
            title: title, unit: unit,
            graduation: cfg.graduationLength > 0 ? cfg.graduationLength : (kind === 'rpm' ? 500 : 5),
            // Garmin's Baron RPM scale and bands, used only when the gauge range matches (0-3000).
            scale: garminRpm ? WTE_BARON_RPM_SCALE : null,
            ticks: garminRpm ? WTE_BARON_RPM_TICKS : null,
            showSync: kind === 'rpm'
        };
    }

    /** Renders a twin dial for `spec` into `container`. Throws on failure (caller falls back). */
    function wteRenderTwinDial(spec, logicHost, container) {
        const cfg = spec.configuration;
        if (!cfg || !cfg.value1 || !cfg.value2 || !logicHost || typeof logicHost.addLogicAsNumber !== 'function') {
            throw new Error('twin dial: missing values or logic host');
        }
        const wrap = document.createElement('div');
        wrap.className = 'abstract_gauge_container' + (cfg.id ? ' ' + cfg.id : '');
        if (cfg.id) wrap.setAttribute('data-checklist', cfg.id);
        const dial = wteBuildTwinDial(wrap, wteTwinDialOptions(cfg));
        const l = logicHost.addLogicAsNumber(cfg.value1, function (v) { dial.setLeft(v); }, 2);
        const r = logicHost.addLogicAsNumber(cfg.value2, function (v) { dial.setRight(v); }, 2);
        dial.setLeft(l);
        dial.setRight(r);
        if (cfg.redBlink) {
            dial.setAlert(logicHost.addLogicAsNumber(cfg.redBlink, function (v) { dial.setAlert(v !== 0); }, 0) !== 0);
        }
        container.appendChild(wrap);
    }
    WTE_CUSTOM_GAUGE_RENDERERS[WTE_TWIN_DIAL_TYPE] = wteRenderTwinDial;

    /**
     * Adds Garmin's fuel flow numeric readout to a stock DoubleHorizontal fuel flow gauge that WT has
     * already rendered: "FFLOW" on its own row above the gauge, the stock title changed to "GPH", and
     * L/R values (one decimal, slightly larger than "GPH" and set a little higher, as in the Garmin graphic) at either end of that row.
     * The stock bar and pointers are left untouched. Throws if the gauge isn't laid out as expected.
     */
    function wteDecorateFuelFlow(gaugeEl, spec, logicHost) {
        const cfg = spec && spec.configuration;
        if (!gaugeEl || gaugeEl.__wteFflowDone) return;
        if (!cfg || !cfg.value1 || !cfg.value2 || !logicHost || typeof logicHost.addLogicAsNumber !== 'function') {
            throw new Error('fuel flow numeric: missing values or logic host');
        }
        const cont = gaugeEl.querySelector('.double_horiz_container');
        const svg = cont && cont.querySelector('svg');
        if (!svg) throw new Error('fuel flow numeric: gauge layout not found');
        // WT's gauge title is the <text> at y=15 (GaugeTitle in HorizontalBarGauge.tsx).
        let title = null;
        const texts = svg.getElementsByTagName('text');
        for (let i = 0; i < texts.length; i++) {
            if (texts[i].getAttribute('y') === '15') { title = texts[i]; break; }
        }
        if (!title) throw new Error('fuel flow numeric: title not found');

        const header = document.createElement('div');
        header.className = 'wte_fflow_header';
        const hsvg = wteSvg('svg', { viewBox: '0 0 142 14', width: '100%' }, header);
        hsvg.style.display = 'block';
        const htxt = wteSvg('text', { x: 74, y: 13, fill: 'white', 'font-size': 15, 'text-anchor': 'middle' }, hsvg);
        htxt.textContent = 'FFLOW';
        cont.parentNode.insertBefore(header, cont);

        title.textContent = 'GPH';
        const readL = wteSvg('text', { x: 3, y: 13, fill: 'white', 'font-size': 17, 'text-anchor': 'start' }, svg);
        const readR = wteSvg('text', { x: 139, y: 13, fill: 'white', 'font-size': 17, 'text-anchor': 'end' }, svg);
        const redline = WTE_BARON_FFLOW_SCALE.zones[1].begin;
        const paint = function (el, v) {
            if (typeof v === 'number' && isFinite(v)) {
                el.textContent = Math.max(0, v).toFixed(1);
                el.setAttribute('fill', v > redline ? 'red' : 'white');
            } else {
                el.textContent = '';
                el.setAttribute('fill', 'white');
            }
        };
        const l = logicHost.addLogicAsNumber(cfg.value1, function (v) { paint(readL, v); }, 1);
        const r = logicHost.addLogicAsNumber(cfg.value2, function (v) { paint(readR, v); }, 1);
        paint(readL, l);
        paint(readR, r);
        gaugeEl.__wteFflowDone = true;
    }

    /**
     * Fuel quantity: drops the "0" / ">75" scale labels below the L/R pointers (which otherwise cover
     * the end label when the tanks are near full) by extending WT's svg downward. Only the bottom edge
     * moves, so the horizontal scale and the absolutely positioned pointers stay aligned.
     */
    function wteDecorateFuelQty(gaugeEl) {
        if (!gaugeEl || gaugeEl.__wteFuelQtyDone) return;
        const svg = gaugeEl.querySelector('.double_horiz_container svg');
        const labels = svg && svg.querySelector('.ticklabels');
        if (!labels) throw new Error('fuel qty labels: gauge layout not found');
        svg.setAttribute('viewBox', '0 0 142 62');
        const texts = labels.getElementsByTagName('text');
        for (let i = 0; i < texts.length; i++) texts[i].setAttribute('y', '61');
        // End label (">75") is wider than the stock centred slot; right-align it to the scale end.
        if (texts.length > 1) {
            const last = texts[texts.length - 1];
            last.setAttribute('text-anchor', 'end');
            last.setAttribute('x', '142');
        }
        gaugeEl.__wteFuelQtyDone = true;
    }

    /**
     * Applies whichever post-render decorations a stock gauge spec is tagged for. `__wteDecorate` is an
     * optional per-spec function (gaugeEl, spec, logicHost) that other aircraft sections can attach.
     */
    function wteDecorateGauge(gaugeEl, spec, logicHost) {
        if (spec.__wteFflowNumeric) wteDecorateFuelFlow(gaugeEl, spec, logicHost);
        if (spec.__wteFuelQty) wteDecorateFuelQty(gaugeEl);
        if (typeof spec.__wteDecorate === 'function') spec.__wteDecorate(gaugeEl, spec, logicHost);
    }

    function wteNeedsDecoration(spec) {
        return !!(spec && (spec.__wteFflowNumeric || spec.__wteFuelQty || typeof spec.__wteDecorate === 'function'));
    }

    function installTwinDialColumnDispatch() {
        const mod = window.g1000nximfd || window.g1000nxipfd;
        const Col = mod && mod.XMLGaugeColumn;
        if (!Col || !Col.prototype || typeof Col.prototype.onAfterRender !== 'function') return false;
        if (Col.prototype.__wteTwinDialPatched) return true;
        const orig = Col.prototype.onAfterRender;
        Col.prototype.onAfterRender = function () {
            const props = this.props;
            const list = props && props.gaugeConfig;
            let has = false;
            if (Array.isArray(list)) {
                for (let i = 0; i < list.length; i++) {
                    if (list[i] && (WTE_CUSTOM_GAUGE_RENDERERS[list[i].gaugeType] || wteNeedsDecoration(list[i]))) { has = true; break; }
                }
            }
            if (!has) return orig.apply(this, arguments);
            const container = props.ref && props.ref.instance;
            try {
                for (let i = 0; i < list.length; i++) {
                    const g = list[i];
                    const render = g && WTE_CUSTOM_GAUGE_RENDERERS[g.gaugeType];
                    if (render) {
                        let ok = false;
                        try {
                            render(g, props.logicHandler, container);
                            ok = true;
                        } catch (e) {
                            console.error('WTG1000NxiEnhancements: custom gauge failed, using stock gauge', e);
                        }
                        if (!ok) {
                            g.gaugeType = g.__wteOrigType;
                            props.gaugeConfig = [g];
                            orig.call(this);
                        }
                    } else {
                        props.gaugeConfig = [g];
                        orig.call(this);
                        if (wteNeedsDecoration(g) && container) {
                            try {
                                wteDecorateGauge(container.lastElementChild, g, props.logicHandler);
                            } catch (e) {
                                console.error('WTG1000NxiEnhancements: EIS gauge decoration failed, keeping stock gauge', e);
                            }
                        }
                    }
                }
            } finally {
                props.gaugeConfig = list;
            }
        };
        Col.prototype.__wteTwinDialPatched = true;
        return true;
    }

    function wteFindLogicHost(inst) {
        if (!inst) return null;
        const named = [inst.eisXmlLogicHost, inst.xmlLogicHost];
        for (let i = 0; i < named.length; i++) {
            if (named[i] && typeof named[i].addLogicAsNumber === 'function') return named[i];
        }
        return null;
    }

    // Resolves the DOM containers for Engine (0), Lean (1), and System (2) EIS pages.
    // Supports explicit .XMLLeanDisplay/.XMLSystemDisplay classes as well as WT G1000 v1's
    // unclassed sibling <div>s rendered inside the same parent wrapper as .XMLEngineDisplay.
    function wteFindEisPageContainers(inst, eis) {
        const engineEl = eis && eis.querySelector('.XMLEngineDisplay');
        if (!engineEl) return null;
        let leanEl = eis.querySelector('.XMLLeanDisplay');
        let sysEl = eis.querySelector('.XMLSystemDisplay');
        const gc = inst && inst.airframeOptions && inst.airframeOptions.gaugeConfig;
        const parent = engineEl.parentElement;
        if (parent && parent.children && gc) {
            let engIdx = -1;
            for (let i = 0; i < parent.children.length; i++) {
                if (parent.children[i] === engineEl) { engIdx = i; break; }
            }
            if (engIdx >= 0) {
                let nextIdx = engIdx + 1;
                if (gc.leanPage) {
                    if (!leanEl && parent.children[nextIdx]) leanEl = parent.children[nextIdx];
                    nextIdx++;
                }
                if (gc.systemPage) {
                    if (!sysEl && parent.children[nextIdx]) sysEl = parent.children[nextIdx];
                }
            }
        }
        return [engineEl, leanEl || null, sysEl || null];
    }

    // The PFD bundle (g1000nxipfd) renders the same EIS but does not export
    // XMLGaugeColumn, so the column dispatch can't be installed there. Instead,
    // let WT draw the stock gauges, then insert our custom dials across Engine,
    // Lean, and System pages and hide the stock MAN/RPM containers (kept in place
    // so WT's own references stay valid).
    function wteTrySwapTwinDialsInDom(inst, targets, fflowSpecs) {
        const host = wteFindLogicHost(inst);
        const eis = document.getElementsByClassName('eis')[0];
        const pageEls = wteFindEisPageContainers(inst, eis);
        if (!host || !pageEls || !pageEls[0]) return false;

        const findStock = function (pageEl, id) {
            if (!pageEl || !id) return null;
            const list = pageEl.querySelectorAll('.abstract_gauge_container.' + id);
            for (let j = 0; j < list.length; j++) {
                if (!list[j].__wteSwapped) return list[j];
            }
            return null;
        };

        const found = [];
        for (let i = 0; i < targets.length; i++) {
            const t = targets[i];
            const pIdx = typeof t.pageIdx === 'number' ? t.pageIdx : 0;
            const pageEl = pageEls[pIdx];
            if (!pageEl) {
                if (pIdx === 0) return false;
                found.push(null);
                continue;
            }
            const id = t.g && t.g.configuration && t.g.configuration.id;
            const stock = findStock(pageEl, id);
            if (!stock) {
                if (pIdx === 0) return false;
                found.push(null);
                continue;
            }
            found.push(stock);
        }

        const fl = fflowSpecs || [];
        const fflowFound = [];
        for (let i = 0; i < fl.length; i++) {
            const entry = fl[i];
            const spec = entry && entry.g ? entry.g : entry;
            const pIdx = entry && typeof entry.pageIdx === 'number' ? entry.pageIdx : 0;
            const pageEl = pageEls[pIdx];
            if (!pageEl) {
                if (pIdx === 0) return false;
                fflowFound.push(null);
                continue;
            }
            const id = spec && spec.configuration && spec.configuration.id;
            const el = id ? pageEl.querySelector('.abstract_gauge_container.' + id) : null;
            if (!el) {
                if (pIdx === 0) return false;
                fflowFound.push(null);
                continue;
            }
            fflowFound.push({ el: el, spec: spec });
        }

        for (let i = 0; i < fflowFound.length; i++) {
            if (!fflowFound[i]) continue;
            try {
                wteDecorateGauge(fflowFound[i].el, fflowFound[i].spec, host);
            } catch (e) {
                console.error('WTG1000NxiEnhancements: EIS gauge decoration failed, keeping stock gauge', e);
            }
        }
        for (let i = 0; i < targets.length; i++) {
            const stock = found[i];
            if (!stock || stock.__wteSwapped) continue;
            const tmp = document.createElement('div');
            try {
                (targets[i].render || wteRenderTwinDial)(targets[i].g, host, tmp);
                const dial = tmp.firstChild;
                if (dial) {
                    dial.__wteSwapped = true;
                    stock.parentNode.insertBefore(dial, stock);
                    stock.style.display = 'none';
                    stock.__wteSwapped = true;
                }
            } catch (e) {
                console.error('WTG1000NxiEnhancements: twin dial failed, keeping stock gauge', e);
                stock.__wteSwapped = true;
            }
        }
        return true;
    }

    function wteScheduleTwinDialDomSwap(inst, targets, fflowSpecs) {
        let tries = 0;
        const tick = function () {
            tries++;
            let done = false;
            try { done = wteTrySwapTwinDialsInDom(inst, targets, fflowSpecs); } catch (e) { done = true; }
            if (!done && tries < 120) setTimeout(tick, 250);
        };
        setTimeout(tick, 0);
    }

    function applyBaronG58TwinDials(explicitInst) {
        try {
            if (!isBaronG58Airframe()) return false;
            if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false;
            const insts = explicitInst ? [explicitInst] : [document.querySelector('wtg1000-mfd'), document.querySelector('wtg1000-pfd')];
            let any = false;
            let canDispatch = null;
            for (let k = 0; k < insts.length; k++) {
                const inst = insts[k];
                const gc = inst && inst.airframeOptions && inst.airframeOptions.gaugeConfig;
                if (!gc) continue;
                // Engine page, plus the Lean and System pages (which also carry the MAN/RPM gauges).
                const targets = [];      // all pages (MFD column dispatch & PFD DOM swap)
                const decorSpecs = [];   // gauges to decorate after render (PFD DOM path)
                const pages = [gc.enginePage, gc.leanPage, gc.systemPage];
                for (let p = 0; p < pages.length; p++) {
                    const page = pages[p];
                    if (!Array.isArray(page)) continue;
                    for (let i = 0; i < page.length; i++) {
                        const g = page[i];
                        const cfg = g && g.configuration;
                        if (cfg && p === 0) wteApplyBaronEisTitle(cfg);
                        if (cfg && WTE_FFLOW_NUMERIC_IDS[cfg.id]) {
                            try { wteApplyBaronFuelFlowScale(cfg); } catch (e) {}
                        }
                        if (cfg && WTE_FFLOW_NUMERIC_IDS[cfg.id] && cfg.value1 && cfg.value2) {
                            g.__wteFflowNumeric = true;
                            decorSpecs.push({ g: g, pageIdx: p });
                        }
                        if (cfg && WTE_FUEL_QTY_IDS[cfg.id]) {
                            if (wteLogicNumber(cfg.maximum, NaN) === 75) cfg.endText = '>75';
                            g.__wteFuelQty = true;
                            decorSpecs.push({ g: g, pageIdx: p });
                        }
                        const kind = cfg && WTE_TWIN_DIAL_IDS[cfg.id];
                        if (kind && g.gaugeType !== WTE_TWIN_DIAL_TYPE && cfg.value1 && cfg.value2) {
                            targets.push({ g: g, kind: kind, pageIdx: p });
                        }
                    }
                }
                if (targets.length === 0) continue;
                if (canDispatch === null) canDispatch = installTwinDialColumnDispatch();
                for (let i = 0; i < targets.length; i++) targets[i].g.configuration.__wteKind = targets[i].kind;
                if (canDispatch) {
                    // MFD: WT's column renders our dial in place of the stock gauge.
                    for (let i = 0; i < targets.length; i++) {
                        targets[i].g.__wteOrigType = targets[i].g.gaugeType;
                        targets[i].g.gaugeType = WTE_TWIN_DIAL_TYPE;
                    }
                } else {
                    // PFD (reversionary): swap in the DOM after WT renders the EIS (Engine, Lean & System pages).
                    if (targets.length > 0 || decorSpecs.length > 0) wteScheduleTwinDialDomSwap(inst, targets, decorSpecs);
                }
                any = true;
            }
            if (any) baronG58TwinDialsPatched = true;
            return any;
        } catch (e) {
            return false;
        }
    }
    // =========================================================================
    // 11. Carenado CT182T POH V-Speed Bugs & EIS Gauge Corrections (PFD & MFD)
    // =========================================================================
    let ct182tVSpeedsPatched = false;
    let ct182tEisPatched = false;

    const CT182T_POH_VSPEEDS = {
        glide: 76, // 182T POH Section 3: Max Glide 3100 lb = 76 KIAS (Carenado default: 69)
        r: 55,     // 182T POH Section 4: Lift Nosewheel 50-60 KIAS -> 55 KIAS
        x: 58,     // 182T POH Section 4/5: Short-Field Takeoff Flaps 20° 50 ft = 58 KIAS (Carenado default: 84)
        y: 80      // 182T POH Section 4/5: Max Rate of Climb SL = 80 KIAS (Carenado default: 95)
    };
    const CT182T_STOCK_WRONG_VSPEEDS = {
        glide: 69,
        x: 84,
        y: 95
    };

    function isCarenadoCT182TAirframe() {
        try {
            if (typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') return false;
            const title = String(SimVar.GetSimVarValue('TITLE', 'string') || '');
            const model = String(SimVar.GetSimVarValue('ATC MODEL', 'string') || '');
            const atcType = String(SimVar.GetSimVarValue('ATC TYPE', 'string') || '');
            const combined = title + ' ' + model + ' ' + atcType;
            if (!(/(?:^|[^A-Z0-9])CT182T(?:[^A-Z0-9]|$)/i.test(combined) || (/CARENADO/i.test(combined) && /(?:^|[^A-Z0-9])C?T?182T(?:[^A-Z0-9]|$)/i.test(combined)))) {
                return false;
            }
            const engCnt = Number(SimVar.GetSimVarValue('NUMBER OF ENGINES', 'number') || 0);
            if (engCnt > 0 && engCnt !== 1) return false;
            return true;
        } catch (e) {
            return false;
        }
    }

    function applyCarenadoCT182TVSpeedDefaults(explicitInst) {
        try {
            if (!isCarenadoCT182TAirframe()) return false;
            const inst = explicitInst || ((typeof document !== 'undefined' && typeof document.querySelector === 'function')
                ? document.querySelector('wtg1000-pfd')
                : null);
            if (!inst) return false;

            // Upstream-yielding guard: inspect existing defaults first.
            // Only patch if Carenado's known broken stock defaults (glide=69, x=84, y=95) are present;
            // if a future Carenado update fixes its flight_model.cfg / panel.xml speeds, yield cleanly.
            let hasStockWrongDefault = false;
            let sawAnyVSpeedDef = false;
            const inspectGroupCollection = function (groups) {
                if (!groups) return;
                const visitGroup = function (grp) {
                    if (!grp || !Array.isArray(grp.vSpeedDefinitions)) return;
                    for (let i = 0; i < grp.vSpeedDefinitions.length; i++) {
                        const def = grp.vSpeedDefinitions[i];
                        if (!def || !def.name) continue;
                        const key = String(def.name).toLowerCase();
                        if (Object.prototype.hasOwnProperty.call(CT182T_POH_VSPEEDS, key)) {
                            sawAnyVSpeedDef = true;
                            if (CT182T_STOCK_WRONG_VSPEEDS[key] !== undefined && Number(def.defaultValue) === CT182T_STOCK_WRONG_VSPEEDS[key]) {
                                hasStockWrongDefault = true;
                            }
                        }
                    }
                };
                if (typeof groups.forEach === 'function') {
                    groups.forEach(function (val) { visitGroup(val); });
                } else if (Array.isArray(groups)) {
                    for (let i = 0; i < groups.length; i++) visitGroup(groups[i]);
                } else if (typeof groups === 'object') {
                    Object.keys(groups).forEach(function (k) { visitGroup(groups[k]); });
                }
            };
            if (inst.airframeOptions) {
                inspectGroupCollection(inst.airframeOptions._vSpeedGroups);
                inspectGroupCollection(inst.airframeOptions.vSpeedGroups);
            }
            if (inst.vSpeedSettingManager) {
                inspectGroupCollection(inst.vSpeedSettingManager.vSpeedGroups);
            }
            if (sawAnyVSpeedDef && !hasStockWrongDefault) {
                return false;
            }

            let updated = false;
            const patchGroupCollection = function (groups) {
                if (!groups) return;
                const visitGroup = function (grp) {
                    if (!grp || !Array.isArray(grp.vSpeedDefinitions)) return;
                    for (let i = 0; i < grp.vSpeedDefinitions.length; i++) {
                        const def = grp.vSpeedDefinitions[i];
                        if (!def || !def.name) continue;
                        const key = String(def.name).toLowerCase();
                        if (Object.prototype.hasOwnProperty.call(CT182T_POH_VSPEEDS, key)) {
                            def.defaultValue = CT182T_POH_VSPEEDS[key];
                            updated = true;
                        }
                    }
                };
                if (typeof groups.forEach === 'function') {
                    groups.forEach(function (val) { visitGroup(val); });
                } else if (Array.isArray(groups)) {
                    for (let i = 0; i < groups.length; i++) visitGroup(groups[i]);
                } else if (typeof groups === 'object') {
                    Object.keys(groups).forEach(function (k) { visitGroup(groups[k]); });
                }
            };

            if (inst.airframeOptions) {
                patchGroupCollection(inst.airframeOptions._vSpeedGroups);
                patchGroupCollection(inst.airframeOptions.vSpeedGroups);
            }

            const vsm = inst.vSpeedSettingManager;
            if (vsm) {
                patchGroupCollection(vsm.vSpeedGroups);
                const keys = Object.keys(CT182T_POH_VSPEEDS);
                for (let i = 0; i < keys.length; i++) {
                    const key = keys[i];
                    const targetVal = CT182T_POH_VSPEEDS[key];
                    try {
                        const defSetting = (typeof vsm.tryGetSetting === 'function')
                            ? vsm.tryGetSetting('vSpeedDefaultValue_' + key)
                            : (typeof vsm.getSetting === 'function' ? vsm.getSetting('vSpeedDefaultValue_' + key) : null);
                        if (defSetting) {
                            if (defSetting.definition) {
                                defSetting.definition.defaultValue = targetVal;
                            }
                            if (typeof defSetting.set === 'function') {
                                defSetting.set(targetVal);
                            } else {
                                defSetting.value = targetVal;
                            }
                            updated = true;
                        }
                    } catch (e) {}
                    // If a stale persisted user value equals Carenado's old wrong default, clear it to -1 (use default)
                    // while leaving any genuinely custom pilot-entered V-speed intact.
                    try {
                        const wrongVal = CT182T_STOCK_WRONG_VSPEEDS[key];
                        if (wrongVal !== undefined) {
                            const usrSetting = (typeof vsm.tryGetSetting === 'function')
                                ? vsm.tryGetSetting('vSpeedUserValue_' + key)
                                : (typeof vsm.getSetting === 'function' ? vsm.getSetting('vSpeedUserValue_' + key) : null);
                            if (usrSetting && Number(usrSetting.value) === wrongVal) {
                                if (typeof usrSetting.set === 'function') usrSetting.set(-1);
                                else usrSetting.value = -1;
                            }
                        }
                    } catch (e) {}
                }
            }

            if (updated) {
                ct182tVSpeedsPatched = true;
            }
            return updated;
        } catch (e) {
            return false;
        }
    }

    function buildCarenadoCT182TEisReplacementXml() {
        const rpmXml = [
            '<Gauge>',
            '  <Type>Circular</Type>',
            '  <ID>Piston_RPMGauge</ID>',
            '  <Style><TextIncrement>10</TextIncrement></Style>',
            '  <Title/>',
            '  <Unit>RPM</Unit>',
            '  <Minimum>0</Minimum>',
            '  <Maximum>2700</Maximum>',
            '  <Value><Simvar name="PROP RPM:1" unit="rpm"/></Value>',
            '  <ColorZone><Color>white</Color><Begin>0</Begin><End>2700</End></ColorZone>',
            '  <ColorZone><Color>green</Color><Begin>2000</Begin><End>2400</End></ColorZone>',
            '  <ColorZone><Color>red</Color><Begin>2400</Begin><End>2700</End></ColorZone>',
            '  <RedBlink><Greater><Simvar name="PROP RPM:1" unit="rpm"/><Constant>2400</Constant></Greater></RedBlink>',
            '</Gauge>'
        ].join('\n');

        const sysRpmXml = [
            '<Gauge>',
            '  <Type>Circular</Type>',
            '  <ID>Piston_RPMGauge</ID>',
            '  <Style><TextIncrement>10</TextIncrement><ForceTextColor>white</ForceTextColor></Style>',
            '  <Title/>',
            '  <Unit>RPM</Unit>',
            '  <Minimum>0</Minimum>',
            '  <Maximum>2700</Maximum>',
            '  <Value><Simvar name="PROP RPM:1" unit="rpm"/></Value>',
            '  <ColorZone><Color>white</Color><Begin>0</Begin><End>2700</End></ColorZone>',
            '  <ColorZone><Color>green</Color><Begin>2000</Begin><End>2400</End></ColorZone>',
            '  <ColorZone><Color>red</Color><Begin>2400</Begin><End>2700</End></ColorZone>',
            '  <RedBlink><Greater><Simvar name="PROP RPM:1" unit="rpm"/><Constant>2400</Constant></Greater></RedBlink>',
            '</Gauge>'
        ].join('\n');

        const chtXml = [
            '<Gauge>',
            '  <Type>Horizontal</Type>',
            '  <ID>Piston_ChtGauge</ID>',
            '  <Title>CHT</Title>',
            '  <Unit/>',
            '  <Minimum>0</Minimum>',
            '  <Maximum>500</Maximum>',
            '  <Value><Simvar name="ENG CYLINDER HEAD TEMPERATURE:1" unit="farenheit"/></Value>',
            '  <BeginText/>',
            '  <EndText/>',
            '  <ColorZone><Color>green</Color><Begin>200</Begin><End>500</End></ColorZone>',
            '  <ColorZone><Color>red</Color><Begin>498</Begin><End>500</End></ColorZone>',
            '  <RedBlink><Greater><Simvar name="ENG CYLINDER HEAD TEMPERATURE:1" unit="farenheit"/><Constant>500</Constant></Greater></RedBlink>',
            '</Gauge>'
        ].join('\n');

        const fuelMarginXml = [
            '<Gauge>',
            '  <Style><Margins><Top>20</Top></Margins></Style>',
            '  <Type>DoubleHorizontal</Type>',
            '  <ID>Piston_FuelGauge</ID>',
            '  <Title>Fuel QTY</Title>',
            '  <Unit>GAL</Unit>',
            '  <CursorText>R</CursorText>',
            '  <CursorText2>L</CursorText2>',
            '  <Minimum>0</Minimum>',
            '  <Maximum>40</Maximum>',
            '  <Value><Simvar name="FUEL RIGHT QUANTITY" unit="gallons"/></Value>',
            '  <Value2><Simvar name="FUEL LEFT QUANTITY" unit="gallons"/></Value2>',
            '  <ColorZone><Color>red</Color><Begin>0</Begin><End>2.5</End></ColorZone>',
            '  <ColorZone><Color>yellow</Color><Begin>2.5</Begin><End>8</End></ColorZone>',
            '  <ColorZone><Color>green</Color><Begin>8</Begin><End>40</End></ColorZone>',
            '  <GraduationLength text="True">10</GraduationLength>',
            '  <EndText>F</EndText>',
            '</Gauge>'
        ].join('\n');

        return '<EngineDisplay>'
            + '<EnginePage>' + rpmXml + chtXml + '</EnginePage>'
            + '<LeanPage>' + rpmXml + fuelMarginXml + '</LeanPage>'
            + '<SystemPage>' + sysRpmXml + fuelMarginXml + '</SystemPage>'
            + '</EngineDisplay>';
    }

    function applyCarenadoCT182TEisFixes(explicitInst) {
        try {
            if (!isCarenadoCT182TAirframe()) return false;
            const inst = explicitInst || ((typeof document !== 'undefined' && typeof document.querySelector === 'function')
                ? (document.querySelector('wtg1000-mfd') || document.querySelector('wtg1000-pfd'))
                : null);
            if (!inst || !inst.airframeOptions || !inst.airframeOptions.gaugeConfig || !inst.gaugeFactory) {
                return false;
            }
            if (typeof inst.gaugeFactory._parseConfig !== 'function' || typeof DOMParser === 'undefined') {
                return false;
            }
            const gc = inst.airframeOptions.gaugeConfig;
            const xmlDoc = new DOMParser().parseFromString(buildCarenadoCT182TEisReplacementXml(), 'application/xml');
            if (!xmlDoc) return false;

            const readNumExpr = function (expr) {
                try {
                    if (expr === null || expr === undefined) return NaN;
                    if (typeof expr === 'number') return expr;
                    if (typeof expr.getValueAsNumber === 'function') return Number(expr.getValueAsNumber());
                    return NaN;
                } catch (e) { return NaN; }
            };

            const needsRpmFix = function (g) {
                const cfg = g && (g.configuration || g);
                if (!cfg) return true;
                const maxV = readNumExpr(cfg.maximum);
                if (!isNaN(maxV) && maxV < 500) return false; // Not an RPM gauge (e.g. MAN IN 0-35 inHg)
                if (!isNaN(maxV) && maxV > 2705) return true; // C172 3000 RPM scale on SystemPage
                if (Array.isArray(cfg.colorZones) && cfg.colorZones.length > 0) {
                    let hasBadRed = false;
                    let hasAnyRed = false;
                    for (let i = 0; i < cfg.colorZones.length; i++) {
                        const z = cfg.colorZones[i];
                        if (z && String(z.color || '').toLowerCase() === 'red') {
                            hasAnyRed = true;
                            const b = readNumExpr(z.begin);
                            if (!isNaN(b) && b > 2405) hasBadRed = true;
                        }
                    }
                    return hasBadRed || !hasAnyRed;
                }
                return isNaN(maxV); // Allow replacement when mock/minimal gauge has no parsed metadata
            };

            const needsChtFix = function (g) {
                const cfg = g && (g.configuration || g);
                if (!cfg || !Array.isArray(cfg.colorZones) || cfg.colorZones.length === 0) return true;
                for (let i = 0; i < cfg.colorZones.length; i++) {
                    const z = cfg.colorZones[i];
                    if (z && String(z.color || '').toLowerCase() === 'green') {
                        const b = readNumExpr(z.begin);
                        if (!isNaN(b) && b < 150) return true; // Carenado 100°F instead of POH 200°F
                    }
                }
                return false;
            };

            const needsFuelFix = function (g) {
                const cfg = g && (g.configuration || g);
                if (!cfg) return true;
                const titleStr = String(cfg.title || '').trim();
                if (titleStr && !/FUEL/i.test(titleStr)) return false; // Avoid non-fuel DoubleHorizontal gauges
                const maxV = readNumExpr(cfg.maximum);
                if (!isNaN(maxV)) return maxV < 40; // C172 30 GAL instead of 182T 40 GAL scale
                return true;
            };

            const replaceByIdOrType = function (pageArr, targetId, targetType, replacement, predicate) {
                if (!Array.isArray(pageArr) || !replacement) return false;
                // Pass 1: exact ID match across the entire page so an earlier gauge of the same type is never replaced.
                if (targetId) {
                    for (let i = 0; i < pageArr.length; i++) {
                        const g = pageArr[i];
                        if (!g) continue;
                        const cfg = g.configuration || g;
                        if (cfg && cfg.id === targetId) {
                            if (typeof predicate === 'function' && !predicate(g)) {
                                return false; // Upstream already fixed this exact gauge — yield cleanly
                            }
                            pageArr[i] = replacement;
                            return true;
                        }
                    }
                }
                // Pass 2: gaugeType fallback ONLY if no exact ID matched; continue scanning when predicate is false.
                if (targetType) {
                    for (let i = 0; i < pageArr.length; i++) {
                        const g = pageArr[i];
                        if (!g || g.gaugeType !== targetType) continue;
                        if (typeof predicate === 'function' && !predicate(g)) {
                            continue;
                        }
                        pageArr[i] = replacement;
                        return true;
                    }
                }
                return false;
            };

            let patched = false;
            const engEl = xmlDoc.getElementsByTagName('EnginePage')[0];
            if (engEl && Array.isArray(gc.enginePage)) {
                const engParsed = inst.gaugeFactory._parseConfig(engEl);
                if (Array.isArray(engParsed)) {
                    if (engParsed[0] && replaceByIdOrType(gc.enginePage, 'Piston_RPMGauge', null, engParsed[0], needsRpmFix)) patched = true;
                    if (engParsed[1] && replaceByIdOrType(gc.enginePage, 'Piston_ChtGauge', null, engParsed[1], needsChtFix)) patched = true;
                }
            }
            const leanEl = xmlDoc.getElementsByTagName('LeanPage')[0];
            if (leanEl && Array.isArray(gc.leanPage)) {
                const leanParsed = inst.gaugeFactory._parseConfig(leanEl);
                if (Array.isArray(leanParsed)) {
                    if (leanParsed[0] && replaceByIdOrType(gc.leanPage, 'Piston_RPMGauge', null, leanParsed[0], needsRpmFix)) patched = true;
                    if (leanParsed[1] && replaceByIdOrType(gc.leanPage, 'Piston_FuelGauge', 'DoubleHorizontal', leanParsed[1], needsFuelFix)) patched = true;
                }
            }
            const sysEl = xmlDoc.getElementsByTagName('SystemPage')[0];
            if (sysEl && Array.isArray(gc.systemPage)) {
                const sysParsed = inst.gaugeFactory._parseConfig(sysEl);
                if (Array.isArray(sysParsed)) {
                    if (sysParsed[0] && replaceByIdOrType(gc.systemPage, 'Piston_RPMGauge', 'Circular', sysParsed[0], needsRpmFix)) patched = true;
                    if (sysParsed[1] && replaceByIdOrType(gc.systemPage, 'Piston_FuelGauge', 'DoubleHorizontal', sysParsed[1], needsFuelFix)) patched = true;
                }
            }
            if (patched) {
                ct182tEisPatched = true;
            }
            return patched;
        } catch (e) {
            return false;
        }
    }

    function patchAirframeFuelRemMenuPresets(menuSystem) {
        if (!menuSystem || typeof menuSystem.getMenu !== 'function') return;
        let tabsGal = 0;
        let fullGal = 0;
        if (isBaronG58Airframe()) {
            // Beechcraft Baron G58 usable fuel presets: 136 GAL (tabs) and 194 GAL (full usable)
            tabsGal = 136;
            fullGal = 194;
        } else if (isCarenadoCT182TAirframe()) {
            // Cessna 182T / T182T usable fuel presets: 64 GAL (tabs) and 87 GAL (full usable)
            tabsGal = 64;
            fullGal = 87;
        } else if (isBonanzaG36Airframe()) {
            // Beechcraft Bonanza G36: 74 GAL full usable (the G36 has no tabs preset)
            fullGal = 74;
        } else {
            // Fallback for headless/mock environments without airframe SimVars populated
            let hasSimIdent = false;
            try {
                hasSimIdent = typeof SimVar !== 'undefined' && typeof SimVar.GetSimVarValue === 'function'
                    && Boolean(String(SimVar.GetSimVarValue('TITLE', 'string') || '') || String(SimVar.GetSimVarValue('ATC MODEL', 'string') || ''));
            } catch (e) {}
            if (hasSimIdent) return;
            if (baronG58EisPatched) {
                tabsGal = 136;
                fullGal = 194;
            } else if (ct182tEisPatched) {
                tabsGal = 64;
                fullGal = 87;
            } else if (bonanzaG36PagesAdded) {
                fullGal = 74;
            } else {
                return;
            }
        }
        try {
            const fuelMenu = menuSystem.getMenu('fuel-rem-menu');
            if (!fuelMenu || !fuelMenu.publisher || typeof fuelMenu.publisher.publishEvent !== 'function') return;
            const pub = fuelMenu.publisher;
            const setPreset = function (idx, gallons) {
                const label = String(gallons) + ' GAL';
                const handler = function () { pub.publishEvent('fuel_adjustment', { direction: 'set', amount: gallons }); };
                if (typeof fuelMenu.removeItem === 'function' && typeof fuelMenu.addItem === 'function') {
                    fuelMenu.removeItem(idx);
                    fuelMenu.addItem(idx, label, handler);
                } else {
                    const item = typeof fuelMenu.getItem === 'function' ? fuelMenu.getItem(idx) : null;
                    if (item) {
                        if (item.label && typeof item.label.set === 'function') item.label.set(label);
                        item.handler = handler;
                    }
                }
            };
            if (tabsGal > 0) {
                setPreset(7, tabsGal);
            } else {
                // Airframe has no tabs preset (e.g. Bonanza G36) — clear stock C172 "35 GAL" on SK7
                if (typeof fuelMenu.removeItem === 'function') {
                    fuelMenu.removeItem(7);
                } else {
                    const item7 = typeof fuelMenu.getItem === 'function' ? fuelMenu.getItem(7) : null;
                    if (item7) {
                        if (item7.label && typeof item7.label.set === 'function') item7.label.set('');
                        item7.handler = undefined;
                        if (item7.disabled && typeof item7.disabled.set === 'function') item7.disabled.set(true);
                    }
                }
            }
            setPreset(8, fullGal);
        } catch (e) {}
    }

    try {
        window.__WTG1000_EIS_HELPER__ = {
            isBaronG58Airframe: isBaronG58Airframe,
            buildBaronG58LeanAndSystemXml: buildBaronG58LeanAndSystemXml,
            ensureBaronG58EisLeanAndSystemPages: ensureBaronG58EisLeanAndSystemPages,
            patchBaronG58FuelRemMenuPresets: patchAirframeFuelRemMenuPresets,
            isBaronG58Patched: function () { return baronG58EisPatched; },
            wteBuildTwinDial: typeof wteBuildTwinDial === 'function' ? wteBuildTwinDial : null,
            wteApplyBaronEisTitle: typeof wteApplyBaronEisTitle === 'function' ? wteApplyBaronEisTitle : null,
            isCarenadoCT182TAirframe: isCarenadoCT182TAirframe,
            applyCarenadoCT182TVSpeedDefaults: applyCarenadoCT182TVSpeedDefaults,
            buildCarenadoCT182TEisReplacementXml: buildCarenadoCT182TEisReplacementXml,
            applyCarenadoCT182TEisFixes: applyCarenadoCT182TEisFixes,
            patchAirframeFuelRemMenuPresets: patchAirframeFuelRemMenuPresets,
            isCT182TVSpeedsPatched: function () { return ct182tVSpeedsPatched; },
            isCT182TEisPatched: function () { return ct182tEisPatched; }
        };
    } catch (e) {}

    // =========================================================================
    // 12. Beechcraft Bonanza G36 EIS Engine Page (Garmin G36 pilot's guide)
    // =========================================================================
    // Brings the stock G36 Engine page in line with the Garmin G1000 EIS graphic for the A36/G36:
    //   - MAN and RPM drawn as Garmin single-needle dials (WT's dial positions its needle as if the
    //     scale started at 0, so a 10-35 MAN scale can't be drawn correctly by the stock gauge).
    //   - FFLOW GPH: ticks every 3 GPH, green 3-27 / red 27-30, digital readout on the title row.
    //   - CHT: no ticks, cylinder number in the pointer. OIL PRESS -> OIL PRES. BUS VOLTS: Garmin's
    //     narrower green band. FUEL QTY: 0-37 scale, eighth ticks (quarters long), "0" / "37" only.
    // Also adds the Lean and System pages (the stock G36 panel.xml defines only the Engine page;
    // WT implements both pages and their softkeys once the config declares them), written to the
    // Garmin G36 graphics. Gauges are recognised by the stock panel.xml IDs (title as a fallback),
    // and every change is applied to the gauge configuration before WT renders it, using the shared
    // helpers and the custom-gauge dispatch in section 10b. Strictly scoped to the G36.
    let bonanzaG36EisPatched = false;

    function isBonanzaG36Airframe() {
        try {
            if (typeof SimVar === 'undefined' || typeof SimVar.GetSimVarValue !== 'function') return false;
            const title = String(SimVar.GetSimVarValue('TITLE', 'string') || '');
            const model = String(SimVar.GetSimVarValue('ATC MODEL', 'string') || '');
            const combined = title + ' ' + model;
            if (/(?:^|[^A-Z0-9])(?:G58|BE58)(?:[^A-Z0-9]|$)|BARON/i.test(combined)) return false;
            if (/(?:^|[^A-Z0-9])(?:V35[A-Z]?|F33[A-Z]?|[ABG]36T[CP]|TC|TP|TURBO|TURBINE)(?:[^A-Z0-9]|$)|TURBO\s*BONANZA|BONANZA\s*(?:V35|F33|T[CP])/i.test(combined)) return false;
            if (!(/(?:^|[^A-Z0-9])(?:G36|BE36)(?:[^A-Z0-9]|$)|BONANZA\s*G36/i.test(combined))) return false;
            const engCnt = Number(SimVar.GetSimVarValue('NUMBER OF ENGINES', 'number') || 0);
            if (engCnt > 1) return false;
            return true;
        } catch (e) {
            return false;
        }
    }

    const WTE_SINGLE_DIAL_TYPE = 'WTE_SingleDial';

    // Dial sweep measured from the Garmin G36 graphic, in degrees from straight up (clockwise positive):
    // the scale starts low on the left and ends just below horizontal on the right.
    const WTE_G36_DIAL_BEGIN = -122;
    const WTE_G36_DIAL_END = 106;

    // Manifold pressure: linear 10-35 in. Hg, ticks every 5, A36/G36 POH green arc 15.0-29.6.
    const WTE_G36_MAN = {
        min: 10, max: 35,
        scale: null,
        ticks: [10, 15, 20, 25, 30, 35],
        zones: [
            { color: 'white', begin: 10, end: 15 },
            { color: 'green', begin: 15, end: 29.6 },
            { color: 'white', begin: 29.6, end: 35 }
        ],
        quantum: 0.1,
        title: 'MAN IN HG'
    };

    // RPM: non-linear, measured from the Garmin graphic ([rpm, degrees from up]). 0-1700 is compressed
    // into the lower-left of the arc; above 1700 ticks are 200-400 RPM apart. Green 1800-2700 per the
    // A36/G36 POH (the green starts just past the 1700 tick in the graphic); red 2700-3000.
    const WTE_G36_RPM = {
        min: 0, max: 3000,
        scale: [[0, -122], [1000, -47.6], [1700, 4.8], [2100, 35.6], [2300, 52.9], [2500, 68.5], [2700, 83], [3000, 106]],
        ticks: [0, 1000, 1700, 2100, 2300, 2500, 2700, 3000],
        zones: [
            { color: 'white', begin: 0, end: 1800 },
            { color: 'green', begin: 1800, end: 2700 },
            { color: 'red', begin: 2700, end: 3000 }
        ],
        quantum: 10,
        title: 'RPM'
    };

    // Fuel flow: 0-30 GPH, ticks every 3 (10 divisions), no bar below 3, green 3-27.4, red 27.4-30
    // (the red starts just past the 27 tick in the Garmin graphic; 27.4 is also the stock limit).
    const WTE_G36_FFLOW = {
        min: 0, max: 30, graduation: 3,
        zones: [{ color: 'green', begin: 3, end: 27.4 }, { color: 'red', begin: 27.4, end: 30 }]
    };

    // FFLOW digital readout size: Garmin's digits are ~1.2x the title (15). "25.5" at 18 still clears
    // "FFLOW GPH" on the title row.
    const WTE_G36_FFLOW_VALUE_FONT = 18;

    // Bus volts: green 24-30 V (the Garmin EIS guide's BUS VOLTS reversion limits are < 24 and > 30),
    // on a 0-33 V scale: with that scale the band edges land exactly where the Garmin graphic draws
    // them (yellow from 10 V at 0.31 of the bar, green 0.73-0.91, yellow to the end). The stock gauge
    // is 0-24 V with bands at 5/12/20/24.
    // ALT LOAD % (NXi manual Figure 3-2): green to 100 %, yellow 100-110 %; the bar ends at 110.
    const WTE_G36_ALTLOAD = {
        min: 0, max: 110,
        zones: [
            { color: 'green', begin: 0, end: 100 },
            { color: 'yellow', begin: 100, end: 110 }
        ]
    };

    const WTE_G36_VOLTS = {
        min: 0, max: 33,
        zones: [
            { color: 'yellow', begin: 10, end: 24 },
            { color: 'green', begin: 24, end: 30 },
            { color: 'yellow', begin: 30, end: 33 }
        ]
    };

    // Fuel quantity: 0-37 gal per tank (usable), red radial at 0, yellow below 13 gal (the
    // EIS reversion threshold), green above. Ticks at every eighth of the scale.
    const WTE_G36_FUEL = {
        min: 0, max: 37, caution: 13
    };

    // Fuel flow leaning pointer (Garmin G1000 EIS guide for the A36/G36, table 7.2.1 "Fuel Flow Leaning"):
    // a leaning reference for Max Power Climb (MPC) and Cruise Climb, by altitude in 2000 ft steps.
    // [altitude ft, MPC GPH, Cruise Climb GPH]. Altitude is pressure altitude (the guide only says
    // "altitude"); it is clamped to the table's range.
    const WTE_G36_LEAN_TABLE = [
        [0, 25.7, 23.7], [2000, 25.7, 23.7], [4000, 25.1, 23.1], [6000, 24.0, 22.0], [8000, 22.4, 20.4],
        [10000, 20.9, 18.9], [12000, 19.6, 17.6], [14000, 18.8, 16.8], [16000, 17.9, 15.9]
    ];
    // Shown above 2530 RPM (MPC column), or while fuel flow is above the Cruise Climb value (Cruise
    // Climb column). Once shown, it stays up until RPM is clearly below the threshold and fuel flow is
    // clearly below the Cruise Climb value, so leaning to the pointer in a cruise climb doesn't hide it.
    const WTE_G36_LEAN_MPC_RPM = 2530;
    const WTE_G36_LEAN_RPM_HYST = 20;
    const WTE_G36_LEAN_FF_HYST = 1.5;

    /**
     * Leaning pointer target. Pure function (testable): returns { show, target, mpc }.
     * `wasShown` is the previous `show` and `wasMpc` is the previous `mpc`, for separate hysteresis.
     */
    function wteG36LeaningTarget(altFt, rpm, ffGph, wasShown, wasMpc) {
        const t = WTE_G36_LEAN_TABLE;
        let alt = Number(altFt) || 0;
        if (alt < t[0][0]) alt = t[0][0];
        if (alt > t[t.length - 1][0]) alt = t[t.length - 1][0];
        let mpcVal = t[t.length - 1][1], ccVal = t[t.length - 1][2];
        for (let i = 1; i < t.length; i++) {
            if (alt <= t[i][0]) {
                const a = t[i - 1], b = t[i];
                const f = (alt - a[0]) / ((b[0] - a[0]) || 1);
                mpcVal = a[1] + (b[1] - a[1]) * f;
                ccVal = a[2] + (b[2] - a[2]) * f;
                break;
            }
        }
        const prevMpc = !!wasMpc;
        const prevCc = !!(wasShown && !prevMpc);
        const mpc = rpm > WTE_G36_LEAN_MPC_RPM - (prevMpc ? WTE_G36_LEAN_RPM_HYST : 0);
        const climb = ffGph > ccVal - (prevCc ? WTE_G36_LEAN_FF_HYST : 0);
        const show = rpm > 500 && (mpc || climb);
        return { show: show, target: mpc ? mpcVal : ccVal, mpc: mpc };
    }

    // CHT pointer label. The real EIS shows the hottest cylinder's number; the sim models one CHT,
    // so this is fixed.
    const WTE_G36_CHT_CYLINDER = '1';

    // Stock G36 (MSFS 2024) panel.xml Engine-page gauge IDs.
    const WTE_G36_GAUGE_IDS = {
        MANIN_Gauge: 'man', Piston_RPMGauge: 'rpm', Piston_FFlowGauge: 'fflow', Piston_ChtGauge: 'cht',
        Piston_OilPressGauge: 'oilp', Piston_VoltsGauge: 'volts', Piston_FuelGauge: 'fuel',
        Piston_AltLoad: 'altload', Piston_OilTempGauge: 'oiltemp'
    };

    // Display smoothing (time constants, seconds) for the electrical bars. The sim's electrical
    // solver switches a bus between sources instantly (alternator cut-in/out, ALT switch), so the
    // pointers jumped. The Garmin EIS filters its readouts; ease each pointer toward the true value
    // with a first-order lag on real elapsed time (~95 % of a step in 3 tau). Display-only: the
    // simvars and alerts are unchanged.
    const WTE_G36_SMOOTH_TAU = { altload: 0.8, volts: 0.5 };

    /** Wraps a gauge value logic (getValueAsNumber) in a first-order lag with time constant tau. */
    function wteSmoothedLogic(inner, tau) {
        if (!inner || typeof inner.getValueAsNumber !== 'function' || inner.__wteSmoothed) return inner;
        var y = NaN, t = 0;
        var out = {
            __wteSmoothed: true,
            getValueAsNumber: function () {
                var x = Number(inner.getValueAsNumber());
                var now = Date.now();
                if (!isFinite(x)) return x;
                if (!isFinite(y)) { y = x; t = now; return y; }
                var dt = (now - t) / 1000;
                t = now;
                if (!(dt > 0)) return y;
                if (dt > 2) { y = x; return y; }          // paused / long gap: snap, don't crawl
                y += (x - y) * (1 - Math.exp(-dt / tau));
                if (Math.abs(x - y) < 0.01) y = x;
                return y;
            },
            getValueAsString: function () { return String(out.getValueAsNumber()); }
        };
        return out;
    }

    function wteSmoothG36Values(cfg, tau) {
        if (!cfg || !(tau > 0)) return;
        if (cfg.value1) cfg.value1 = wteSmoothedLogic(cfg.value1, tau);
        if (cfg.value2) cfg.value2 = wteSmoothedLogic(cfg.value2, tau);
        if (cfg.value) cfg.value = wteSmoothedLogic(cfg.value, tau);
    }

    /** Classifies a stock G36 gauge spec: by stock ID, else by title/unit text (and gauge type). */
    function wteG36GaugeRole(g) {
        const cfg = g && g.configuration;
        if (!cfg) return null;
        if (cfg.id && WTE_G36_GAUGE_IDS[cfg.id]) return WTE_G36_GAUGE_IDS[cfg.id];
        const type = String(g.gaugeType || '');
        if (type === 'Cylinder' || type === 'TwinCylinder' || type === 'Text') return null;
        const text = (String(cfg.title || '') + ' ' + String(cfg.unit || '')).toUpperCase().replace(/\s+/g, ' ');
        if (type === 'Circular' && /\bMAN\b/.test(text)) return 'man';
        if (type === 'Circular' && /\bRPM\b/.test(text)) return 'rpm';
        if (/FFLOW|FUEL FLOW/.test(text)) return 'fflow';
        if (/\bCHT\b/.test(text)) return 'cht';
        if (/OIL PRES/.test(text)) return 'oilp';
        if (/OIL TEMP/.test(text)) return 'oiltemp';
        if (/BUS VOLT|\bVOLTS\b/.test(text)) return 'volts';
        if (/ALT LOAD/.test(text)) return 'altload';
        if (/FUEL QTY|FUEL QUANTITY/.test(text)) return 'fuel';
        return null;
    }

    /**
     * Draws a Garmin-style single-needle dial (pure DOM/SVG; shares wteSvg / wtePolar / wteArcPath
     * with the twin dial). opts: { min, max, scale, ticks, zones, quantum, title }.
     * `scale` is an optional [[value, degreesFromUp], ...] table; without it the scale is linear over
     * the G36 sweep. Returns { setValue(v), setAlert(bool) }.
     */
    function wteBuildSingleDial(container, opts) {
        const W = 148, H = 116;
        const cx = 74, cy = 56, R = 54;
        const BAND_W = 6;
        const min = opts.min, max = opts.max;
        const span = (max - min) || 1;
        const scale = Array.isArray(opts.scale) && opts.scale.length >= 2 ? opts.scale : null;
        const az = function (v) {
            if (v < min) v = min;
            if (v > max) v = max;
            if (scale) {
                if (v <= scale[0][0]) return scale[0][1];
                for (let i = 1; i < scale.length; i++) {
                    if (v <= scale[i][0]) {
                        const a = scale[i - 1], b = scale[i];
                        return a[1] + (b[1] - a[1]) * (v - a[0]) / ((b[0] - a[0]) || 1);
                    }
                }
                return scale[scale.length - 1][1];
            }
            return WTE_G36_DIAL_BEGIN + (WTE_G36_DIAL_END - WTE_G36_DIAL_BEGIN) * ((v - min) / span);
        };
        const aMin = az(min), aMax = az(max);

        const root = document.createElement('div');
        root.className = 'wte_single_dial_container';
        root.style.position = 'relative';
        root.style.width = '100%';
        container.appendChild(root);
        const svg = wteSvg('svg', { viewBox: '0 0 ' + W + ' ' + H, width: '100%' }, root);
        svg.style.display = 'block';

        // Color bands just inside the white scale arc.
        const zones = opts.zones || [];
        for (let i = 0; i < zones.length; i++) {
            const z = zones[i];
            const b = Math.max(min, Math.min(max, z.begin));
            const e = Math.max(min, Math.min(max, z.end));
            if (!(e > b)) continue;
            wteSvg('path', { d: wteArcPath(cx, cy, R - BAND_W / 2 - 0.5, az(b), az(e)), fill: 'none', stroke: z.color, 'stroke-width': BAND_W }, svg);
        }
        wteSvg('path', { d: wteArcPath(cx, cy, R, aMin, aMax), fill: 'none', stroke: 'white', 'stroke-width': 1 }, svg);

        // Ticks run inward past the color band (so they show on white bands too); longer at the ends.
        const ticks = Array.isArray(opts.ticks) && opts.ticks.length >= 2 ? opts.ticks : [min, max];
        for (let i = 0; i < ticks.length; i++) {
            const isEnd = i === 0 || i === ticks.length - 1;
            const len = isEnd ? 13 : 11;
            const p1 = wtePolar(cx, cy, R - len, az(ticks[i]));
            const p2 = wtePolar(cx, cy, R, az(ticks[i]));
            wteSvg('line', { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke: 'white', 'stroke-width': isEnd ? 1.5 : 1 }, svg);
        }

        // Scale labels at the arc ends: min just left of the lower-left end, max under the right end.
        const fmtLabel = function (v) { return String(Math.round(v * 10) / 10); };
        const pMin = wtePolar(cx, cy, R, aMin), pMax = wtePolar(cx, cy, R, aMax);
        const tMin = wteSvg('text', { x: pMin.x - 1, y: pMin.y + 11, fill: 'white', 'font-size': 12, 'text-anchor': 'end' }, svg);
        tMin.textContent = fmtLabel(min);
        const tMax = wteSvg('text', { x: Math.min(pMax.x, W - 16), y: pMax.y + 13, fill: 'white', 'font-size': 12, 'text-anchor': 'middle' }, svg);
        tMax.textContent = fmtLabel(max);

        // Title under the hub, digital readout below it.
        const title = wteSvg('text', { x: cx, y: cy + 33, fill: 'white', 'font-size': 13, 'text-anchor': 'middle' }, svg);
        title.textContent = opts.title || '';

        // Needle: thin shaft from the hub into a diamond head that stops just short of the scale arc.
        const needle = wteSvg('g', null, svg);
        const tipY = cy - (R - 3);
        const wideY = cy - (R - 10);
        const rootY = cy - (R - 17);
        const HW = 4.5, SW = 0.9;
        wteSvg('path', {
            d: 'M ' + cx + ' ' + tipY
                + ' L ' + (cx - HW) + ' ' + wideY + ' L ' + (cx - SW) + ' ' + rootY + ' L ' + (cx - SW) + ' ' + (cy - 5)
                + ' L ' + (cx + SW) + ' ' + (cy - 5) + ' L ' + (cx + SW) + ' ' + rootY + ' L ' + (cx + HW) + ' ' + wideY + ' Z',
            fill: 'white', stroke: 'black', 'stroke-width': 0.4, 'stroke-linejoin': 'round'
        }, needle);
        wteSvg('circle', { cx: cx, cy: cy, r: 6.5, fill: 'rgb(40,40,40)', stroke: 'rgb(90,90,90)', 'stroke-width': 0.8 }, svg);

        const q = opts.quantum > 0 ? opts.quantum : 1;
        const decimals = q < 1 ? (String(q).split('.')[1] || '').length : 0;
        const readout = wteSvg('text', { x: cx, y: H - 3, fill: 'white', 'font-size': 24, 'text-anchor': 'middle' }, svg);
        const colorFor = function (v) {
            // Clamp like the needle, so an overspeed past the scale end stays red (not white).
            // Iterate in reverse to match painter's order (narrow red/yellow zones declared after a base zone win).
            const cv = Math.max(min, Math.min(max, v));
            for (let i = zones.length - 1; i >= 0; i--) {
                const z = zones[i];
                if (cv >= z.begin && cv <= z.end) {
                    const c = String(z.color).toLowerCase();
                    return (c === 'red' || c === 'yellow') ? c : 'white';
                }
            }
            return 'white';
        };

        const api = {
            setValue: function (v) {
                if (typeof v !== 'number' || isNaN(v)) return;
                needle.setAttribute('transform', 'rotate(' + az(v).toFixed(2) + ' ' + cx + ' ' + cy + ')');
                const r = Math.round(v / q) * q;
                const txt = decimals > 0 ? r.toFixed(decimals) : String(Math.round(r));
                if (readout.textContent !== txt) readout.textContent = txt;
                readout.setAttribute('fill', colorFor(v));
            },
            setAlert: function (on) {
                readout.style.animation = on ? 'AlertBlink 1s infinite' : '';
            }
        };
        api.setValue(min);
        return api;
    }

    /** Renders a single dial for a spec tagged with `__wteDialOpts`. Throws on failure (caller falls back). */
    function wteRenderSingleDial(spec, logicHost, container) {
        const cfg = spec.configuration;
        const opts = spec.__wteDialOpts;
        if (!cfg || !cfg.value1 || !opts || !logicHost || typeof logicHost.addLogicAsNumber !== 'function') {
            throw new Error('single dial: missing value, options or logic host');
        }
        const wrap = document.createElement('div');
        wrap.className = 'abstract_gauge_container' + (cfg.id ? ' ' + cfg.id : '');
        if (cfg.id) wrap.setAttribute('data-checklist', cfg.id);
        const dial = wteBuildSingleDial(wrap, opts);
        dial.setValue(logicHost.addLogicAsNumber(cfg.value1, function (v) { dial.setValue(v); }, 2));
        if (cfg.redBlink) {
            dial.setAlert(logicHost.addLogicAsNumber(cfg.redBlink, function (v) { dial.setAlert(v !== 0); }, 0) !== 0);
        }
        container.appendChild(wrap);
    }
    WTE_CUSTOM_GAUGE_RENDERERS[WTE_SINGLE_DIAL_TYPE] = wteRenderSingleDial;

    function wteConstZones(list) {
        const zones = [];
        for (let i = 0; i < list.length; i++) {
            zones.push({ color: list[i].color, begin: wteConstLogic(list[i].begin), end: wteConstLogic(list[i].end) });
        }
        return zones;
    }

    /** WT clips a single horizontal gauge's end labels (its svg is 40 tall, labels sit at y=55). */
    function wteShowSingleHorizEndLabels(gaugeEl) {
        const svg = gaugeEl.querySelector('.single_horiz_container svg');
        const labels = svg && svg.querySelector('.ticklabels');
        if (!labels) throw new Error('single horizontal labels: gauge layout not found');
        svg.setAttribute('viewBox', '0 0 142 50');
        const texts = labels.getElementsByTagName('text');
        for (let i = 0; i < texts.length; i++) texts[i].setAttribute('y', '48');
    }

    /** FFLOW: show the "0" / "30" labels; readout Garmin-sized and white unless it's in the red. */
    function wteDecorateG36FuelFlow(gaugeEl, spec, logicHost) {
        if (gaugeEl.__wteG36FflowDone) return;
        wteShowSingleHorizEndLabels(gaugeEl);
        const svg = gaugeEl.querySelector('.single_horiz_container svg');
        // WT's value text is the end-anchored <text> at x=134 on the title row.
        let value = null;
        const texts = svg.getElementsByTagName('text');
        for (let i = 0; i < texts.length; i++) {
            if (texts[i].getAttribute('x') === '134' && texts[i].getAttribute('text-anchor') === 'end') { value = texts[i]; break; }
        }
        wteAddG36LeaningPointer(svg, spec, logicHost);
        if (value) {
            value.setAttribute('font-size', String(WTE_G36_FFLOW_VALUE_FONT));
            const cfg = spec.configuration;
            // Inline style wins over the fill attribute WT keeps setting from the color zones.
            const paint = function (v) { value.style.fill = (v > WTE_G36_FFLOW.zones[1].begin) ? 'red' : 'white'; };
            if (cfg && cfg.value1 && logicHost && typeof logicHost.addLogicAsNumber === 'function') {
                paint(logicHost.addLogicAsNumber(cfg.value1, paint, 1));
            } else {
                value.style.fill = 'white';
            }
        }
        gaugeEl.__wteG36FflowDone = true;
    }

    /**
     * Cyan leaning pointer under the FFLOW bar. Its position comes from a computed logic element
     * registered with WT's logic host, so WT evaluates it in its own update loop and calls back only
     * when the (rounded) target changes. The element returns -1 while the pointer should be hidden.
     */
    function wteAddG36LeaningPointer(svg, spec, logicHost) {
        if (!logicHost || typeof logicHost.addLogicAsNumber !== 'function') return;
        const cfg = spec.configuration || {};
        const gMin = wteLogicNumber(cfg.minimum, WTE_G36_FFLOW.min);
        const gMax = wteLogicNumber(cfg.maximum, WTE_G36_FFLOW.max);
        const width = 123; // WT's single horizontal bar: x 11 .. 134 (value shown on the title row)
        const g = wteSvg('g', { class: 'wte_lean_pointer' }, svg);
        // Points up at the bar's baseline (y=35), body above the end labels.
        wteSvg('path', { d: 'M 0 36 l 4 4 l 0 6 l -8 0 l 0 -6 z', fill: 'rgb(0,220,230)', stroke: 'black', 'stroke-width': 0.5 }, g);
        g.style.display = 'none';
        let shown = false;
        let wasMpc = false;
        const lean = {
            getValueAsNumber: function () {
                try {
                    const alt = SimVar.GetSimVarValue('PRESSURE ALTITUDE', 'feet');
                    const rpm = SimVar.GetSimVarValue('PROP RPM:1', 'rpm');
                    let ff = wteLogicNumber(cfg.value1, NaN);
                    if (isNaN(ff)) ff = SimVar.GetSimVarValue('ENG FUEL FLOW GPH:1', 'gallons per hour');
                    const r = wteG36LeaningTarget(alt, rpm, ff, shown, wasMpc);
                    shown = r.show;
                    wasMpc = r.show && r.mpc;
                    return r.show ? r.target : -1;
                } catch (e) {
                    return -1;
                }
            },
            getValueAsString: function () { return String(this.getValueAsNumber()); }
        };
        const place = function (v) {
            if (!(v >= 0)) { g.style.display = 'none'; return; }
            let f = (v - gMin) / ((gMax - gMin) || 1);
            if (f < 0) f = 0;
            if (f > 1) f = 1;
            g.setAttribute('transform', 'translate(' + (11 + f * width).toFixed(2) + ' 0)');
            g.style.display = '';
        };
        place(logicHost.addLogicAsNumber(lean, place, 1));
    }

    /** FUEL QTY: quarter ticks long, eighth ticks short (WT draws them all one length). */
    function wteDecorateG36FuelTicks(gaugeEl) {
        if (gaugeEl.__wteG36FuelTicksDone) return;
        const svg = gaugeEl.querySelector('.double_horiz_container svg');
        const ticks = svg && svg.querySelector('.tickmarks');
        if (!ticks) throw new Error('fuel qty ticks: gauge layout not found');
        const lines = ticks.getElementsByTagName('line');
        for (let i = 0; i < lines.length; i++) {
            const quarter = (i + 1) % 2 === 0; // interior ticks are the 1/8 .. 7/8 marks
            lines[i].setAttribute('y1', quarter ? '27' : '30.5');
            lines[i].setAttribute('y2', quarter ? '43' : '39.5');
        }
        gaugeEl.__wteG36FuelTicksDone = true;
    }

    /** Edits one stock G36 gauge spec in place. Returns the role it handled, or null. */
    function wteApplyG36GaugeFixes(g) {
        const role = wteG36GaugeRole(g);
        if (!role) return null;
        const cfg = g.configuration;
        if (!cfg.style) cfg.style = {};
        if (!cfg.id) cfg.id = 'WTE_G36_' + role.toUpperCase();
        switch (role) {
            case 'man':
            case 'rpm': {
                if (!cfg.value1) return null;
                g.__wteDialOpts = role === 'man' ? WTE_G36_MAN : WTE_G36_RPM;
                break;
            }
            case 'fflow': {
                cfg.minimum = wteConstLogic(WTE_G36_FFLOW.min);
                cfg.maximum = wteConstLogic(WTE_G36_FFLOW.max);
                cfg.graduationLength = WTE_G36_FFLOW.graduation;
                cfg.graduationHasText = false;
                cfg.beginText = String(WTE_G36_FFLOW.min);
                cfg.endText = String(WTE_G36_FFLOW.max);
                cfg.colorZones = wteConstZones(WTE_G36_FFLOW.zones);
                // MSFS 2024: the gauge's own title is "FFLOW GPH", so the readout goes on that row.
                // MSFS 2020: the gauge has an empty title and the panel has a separate "FFlow GPH" text
                // row above it, so adding a readout would duplicate it (scale, labels and the leaning
                // pointer still apply).
                if (String(cfg.title || '').trim() !== '') {
                    cfg.style.valuePos = 1;      // XMLHorizontalGaugeValuePos.End: title left, value right
                    cfg.style.textIncrement = 0.1;
                    cfg.style.valuePrecision = 1;
                }
                g.__wteDecorate = wteDecorateG36FuelFlow;
                break;
            }
            case 'cht': {
                delete cfg.graduationLength;     // no ticks (and no end labels)
                cfg.graduationHasText = false;
                cfg.cursorText1 = WTE_G36_CHT_CYLINDER;
                break;
            }
            case 'oilp': {
                cfg.title = 'Oil PRES';
                if (cfg.unit) cfg.unit = '';
                break;
            }
            case 'oiltemp': {
                cfg.title = 'Oil Temp';
                break;
            }
            case 'volts': {
                cfg.title = 'Bus Volts';
                cfg.minimum = wteConstLogic(WTE_G36_VOLTS.min);
                cfg.maximum = wteConstLogic(WTE_G36_VOLTS.max);
                cfg.colorZones = wteConstZones(WTE_G36_VOLTS.zones);
                wteSmoothG36Values(cfg, WTE_G36_SMOOTH_TAU.volts);
                break;
            }
            case 'altload': {
                cfg.title = 'ALT Load';
                cfg.minimum = wteConstLogic(WTE_G36_ALTLOAD.min);
                cfg.maximum = wteConstLogic(WTE_G36_ALTLOAD.max);
                cfg.colorZones = wteConstZones(WTE_G36_ALTLOAD.zones);
                wteSmoothG36Values(cfg, WTE_G36_SMOOTH_TAU.altload);
                break;
            }
            case 'fuel': {
                const f = WTE_G36_FUEL;
                cfg.title = 'Fuel QTY GAL';
                cfg.unit = '';                   // stock unit 'GAL' would print twice
                // Garmin draws L above the bar and R below; the stock config has R as pointer 1 (top).
                if (String(cfg.cursorText1).toUpperCase() === 'R' && String(cfg.cursorText2).toUpperCase() === 'L') {
                    const v = cfg.value1; cfg.value1 = cfg.value2; cfg.value2 = v;
                    cfg.cursorText1 = 'L'; cfg.cursorText2 = 'R';
                }
                cfg.minimum = wteConstLogic(f.min);
                cfg.maximum = wteConstLogic(f.max);
                cfg.graduationLength = (f.max - f.min) / 8;
                cfg.graduationHasText = false;
                cfg.beginText = String(f.min);
                cfg.endText = String(f.max);
                cfg.colorZones = wteConstZones([
                    { color: 'yellow', begin: f.min, end: f.caution },
                    { color: 'green', begin: f.caution, end: f.max }
                ]);
                cfg.colorLines = [{ color: 'red', position: wteConstLogic(f.min) }];
                g.__wteFuelQty = true;           // labels below the L/R pointers (section 10b)
                g.__wteDecorate = function (el) { wteDecorateG36FuelTicks(el); };
                break;
            }
        }
        return role;
    }

    // -------------------------------------------------------------------------
    // Lean and System pages (Garmin G36 graphics). Built as panel XML and run through WT's own parser,
    // like the Baron pages in section 10. MAN/RPM use the stock IDs so they become Garmin dials too.
    // -------------------------------------------------------------------------
    let bonanzaG36PagesAdded = false;

    // EGT and CHT bar graphs in deg C, as in the Garmin G36 Lean page graphic (IO-550-B CHT redline: 238 °C / 460 °F).
    const WTE_G36_EGT_C = { min: 540, max: 870 };
    const WTE_G36_CHT_C = { min: 90, max: 238 };

    function buildBonanzaG36LeanAndSystemXml() {
        const ff = '<Simvar name="ENG FUEL FLOW GPH:1" unit="gallons per hour"/>';
        const rem = '<Simvar name="L:WT1000_Fuel_GalRemaining" unit="gallon"/>';
        const fix = function (p, inner) { return '<ToFixed precision="' + p + '">' + inner + '</ToFixed>'; };
        const header = function (label) {
            return '<Text><Style><Margins><Top>4</Top></Margins></Style><Left>------</Left><Center>' + label + '</Center><Right>------</Right></Text>';
        };
        const row = function (label, valueXml) { return '<Text><Left>' + label + '</Left><Right>' + valueXml + '</Right></Text>'; };
        const dials = [
            '<Gauge><Type>Circular</Type><ID>MANIN_Gauge</ID><Title>MAN IN HG</Title>',
            '<Minimum>10</Minimum><Maximum>35</Maximum>',
            '<Value><Simvar name="RECIP ENG MANIFOLD PRESSURE:1" unit="inHG"/></Value>',
            '<ColorZone><Color>green</Color><Begin>15</Begin><End>29.6</End></ColorZone></Gauge>',
            '<Gauge><Type>Circular</Type><ID>Piston_RPMGauge</ID><Title/><Unit>RPM</Unit>',
            '<Minimum>0</Minimum><Maximum>3000</Maximum><Style><TextIncrement>10</TextIncrement></Style>',
            '<Value><Simvar name="PROP RPM:1" unit="rpm"/></Value>',
            '<ColorZone><Color>green</Color><Begin>1800</Begin><End>2700</End></ColorZone>',
            '<ColorZone><Color>red</Color><Begin>2700</Begin><End>3000</End></ColorZone></Gauge>'
        ].join('');
        const cylinder = function (id, title, simvar, range, style) {
            return '<Gauge><Type>Cylinder</Type><ID>' + id + '</ID><Title>' + title + '</Title><Unit>\u00B0C</Unit>'
                + '<Rows>13</Rows><Columns>6</Columns><Minimum>' + range.min + '</Minimum><Maximum>' + range.max + '</Maximum>'
                + '<TempOrder>1,4,2,5,3,6</TempOrder><Value><Simvar name="' + simvar + '" unit="celsius"/></Value>'
                + '<Style>' + style + '<TextIncrement>1</TextIncrement></Style></Gauge>';
        };
        const leanXml = '<LeanPage>' + dials
            + row('FFLOW GPH', fix(1, ff))
            + cylinder('WTE_G36_EGT', 'EGT', 'GENERAL ENG EXHAUST GAS TEMPERATURE:1', WTE_G36_EGT_C, '<ShowPeak>True</ShowPeak>')
            + cylinder('WTE_G36_CHT', 'CHT', 'ENG CYLINDER HEAD TEMPERATURE:1', WTE_G36_CHT_C, '<ShowRedline>True</ShowRedline>')
            + '</LeanPage>';
        const rangeValid = '<And><Greater>' + ff + '<Constant>0.2</Constant></Greater><Greater>' + rem + '<Constant>0</Constant></Greater></And>';
        const sysXml = '<SystemPage>' + dials
            + header('System')
            + row('Oil \u00B0C', fix(0, '<Simvar name="GENERAL ENG OIL TEMPERATURE:1" unit="celsius"/>'))
            + row('Oil PSI', fix(1, '<Simvar name="GENERAL ENG OIL PRESSURE:1" unit="psi"/>'))
            + header('Fuel CALC')
            + row('FFLOW GPH', fix(1, ff))
            + row('GAL REM', fix(1, rem))
            + row('GAL Used', fix(1, '<Simvar name="L:WT1000_Fuel_GalBurned" unit="gallon"/>'))
            // ENDUR is H:MM; its value is replaced after parsing by wteG36EnduranceLogic.
            + '<Text id="wte_g36_endur"><Left>ENDUR</Left><Right><Constant>--:--</Constant></Right></Text>'
            + row('Range NM', '<If><Condition>' + rangeValid + '</Condition><Then>' + fix(0, '<Multiply><Simvar name="GROUND VELOCITY" unit="knots"/><Divide>' + rem + ff + '</Divide></Multiply>') + '</Then><Else><Constant>---</Constant></Else></If>')
            + header('Electrical')
            // ALT LOAD in percent of rating. Current G36 (Textron S&D, June 2022): two 100 A
            // alternators, so amps = percent. Read each alternator's own output (v2 electrical:
            // ELECTRICAL GENERATOR AMPS, index 1/2); the bus-amps simvars include current fed
            // across the bus tie, so "ALT 2" rose when ALT 2 was switched off.
            + '<Text><Left>1</Left><Center>ALT Load %</Center><Right>2</Right></Text>'
            + '<Text><Left>' + fix(0, '<Simvar name="ELECTRICAL GENERATOR AMPS:1" unit="amps"/>') + '</Left><Right>' + fix(0, '<Simvar name="ELECTRICAL GENERATOR AMPS:2" unit="amps"/>') + '</Right></Text>'
            // BUS VOLTS: the left (2) and right (3) bus voltages. ELECTRICAL BATTERY VOLTAGE is
            // the battery's internal voltage (it stays ~24.5 V with the alternators at 28 V).
            + '<Text><Left>1</Left><Center>Bus Volts</Center><Right>2</Right></Text>'
            + '<Text><Left>' + fix(1, '<Simvar name="ELECTRICAL BUS VOLTAGE:2" unit="volts"/>') + '</Left><Right>' + fix(1, '<Simvar name="ELECTRICAL BUS VOLTAGE:3" unit="volts"/>') + '</Right></Text>'
            + '</SystemPage>';
        return '<EngineDisplay>' + leanXml + sysXml + '</EngineDisplay>';
    }

    /** "H:MM" endurance from the WT fuel computer's gallons remaining and the current fuel flow. */
    function wteG36FormatEndurance(galRem, gph) {
        if (!(gph > 0.2) || !(galRem >= 0)) return '--:--';
        // Minutes truncated, as Garmin does (74.0 GAL at 13.5 GPH = 5.48 h -> "5:28" in the G36 graphic).
        const totalMin = Math.floor((galRem / gph) * 60 + 1e-9);
        const h = Math.floor(totalMin / 60), m = totalMin % 60;
        return h + ':' + (m < 10 ? '0' : '') + m;
    }

    const wteG36EnduranceLogic = {
        getValueAsString: function () {
            try {
                return wteG36FormatEndurance(
                    SimVar.GetSimVarValue('L:WT1000_Fuel_GalRemaining', 'gallon'),
                    SimVar.GetSimVarValue('ENG FUEL FLOW GPH:1', 'gallons per hour'));
            } catch (e) {
                return '--:--';
            }
        },
        getValueAsNumber: function () { return 0; }
    };

    /** Adds whichever page is missing, on both displays (the PFD shows the same EIS in reversionary mode). */
    function ensureBonanzaG36EisLeanAndSystemPages(explicitInst) {
        try {
            if (!isBonanzaG36Airframe()) return false;
            const inst = explicitInst || ((typeof document !== 'undefined' && typeof document.querySelector === 'function')
                ? (document.querySelector('wtg1000-mfd') || document.querySelector('wtg1000-pfd')) : null);
            if (!inst || !inst.airframeOptions || !inst.airframeOptions.gaugeConfig || !inst.gaugeFactory) return false;
            const gc = inst.airframeOptions.gaugeConfig;
            if (gc.leanPage && gc.systemPage) return false;
            if (typeof inst.gaugeFactory._parseConfig !== 'function' || typeof DOMParser === 'undefined') return false;
            const xmlDoc = new DOMParser().parseFromString(buildBonanzaG36LeanAndSystemXml(), 'application/xml');
            if (!xmlDoc) return false;
            let patched = false;
            const pages = [['leanPage', 'LeanPage'], ['systemPage', 'SystemPage']];
            for (let i = 0; i < pages.length; i++) {
                if (gc[pages[i][0]]) continue;
                const el = xmlDoc.getElementsByTagName(pages[i][1])[0];
                const parsed = el ? inst.gaugeFactory._parseConfig(el) : null;
                if (Array.isArray(parsed) && parsed.length > 0) {
                    for (let j = 0; j < parsed.length; j++) {
                        const c = parsed[j] && parsed[j].configuration;
                        if (c && c.class === 'wte_g36_endur' && c.right) c.right.content = wteG36EnduranceLogic;
                    }
                    gc[pages[i][0]] = parsed;
                    patched = true;
                }
            }
            if (patched) bonanzaG36PagesAdded = true;
            return patched;
        } catch (e) {
            return false;
        }
    }

    function applyBonanzaG36EisFixes(explicitInst) {
        try {
            if (!isBonanzaG36Airframe()) return false;
            if (!explicitInst && (typeof document === 'undefined' || typeof document.querySelector !== 'function')) return false;
            const insts = explicitInst ? [explicitInst] : [document.querySelector('wtg1000-mfd'), document.querySelector('wtg1000-pfd')];
            let any = false;
            let canDispatch = null;
            for (let k = 0; k < insts.length; k++) {
                const inst = insts[k];
                const gc = inst && inst.airframeOptions && inst.airframeOptions.gaugeConfig;
                if (!gc || !Array.isArray(gc.enginePage)) continue;
                const dials = [];        // MAN / RPM specs (all pages)
                const decorated = [];    // stock Engine-page gauges to touch up after WT renders them
                const pageNames = ['enginePage', 'leanPage', 'systemPage'];
                for (let p = 0; p < pageNames.length; p++) {
                    const list = gc[pageNames[p]];
                    if (!Array.isArray(list)) continue;
                    for (let i = 0; i < list.length; i++) {
                        const g = list[i];
                        if (!g || g.__wteG36Done) continue;
                        const r = wteG36GaugeRole(g);
                        if (!r || (p > 0 && r !== 'man' && r !== 'rpm')) continue;
                        const role = wteApplyG36GaugeFixes(g);
                        if (!role) continue;
                        g.__wteG36Done = true;
                        any = true;
                        if (role === 'man' || role === 'rpm') {
                            dials.push({ g: g, pageIdx: p });
                        } else if (wteNeedsDecoration(g)) {
                            decorated.push({ g: g, pageIdx: p });
                        }
                    }
                }
                if (dials.length === 0 && decorated.length === 0) continue;
                if (canDispatch === null) canDispatch = installTwinDialColumnDispatch();
                if (canDispatch) {
                    // MFD: WT's column renders our dials in place of the stock gauges and decorates the rest.
                    for (let i = 0; i < dials.length; i++) {
                        dials[i].g.__wteOrigType = dials[i].g.gaugeType;
                        dials[i].g.gaugeType = WTE_SINGLE_DIAL_TYPE;
                    }
                } else {
                    // PFD (reversionary): swap the dials in after WT draws the stock EIS (Engine, Lean & System pages).
                    const targets = [];
                    for (let i = 0; i < dials.length; i++) targets.push({ g: dials[i].g, render: wteRenderSingleDial, pageIdx: dials[i].pageIdx });
                    wteScheduleTwinDialDomSwap(inst, targets, decorated);
                }
            }
            if (any) bonanzaG36EisPatched = true;
            return any;
        } catch (e) {
            console.error('WTG1000NxiEnhancements: G36 EIS fixes failed', e);
            return false;
        }
    }

    try {
        window.__WTG1000_G36_HELPER__ = {
            isBonanzaG36Airframe: isBonanzaG36Airframe,
            wteG36GaugeRole: wteG36GaugeRole,
            wteG36LeaningTarget: wteG36LeaningTarget,
            applyBonanzaG36EisFixes: applyBonanzaG36EisFixes,
            buildBonanzaG36LeanAndSystemXml: buildBonanzaG36LeanAndSystemXml,
            ensureBonanzaG36EisLeanAndSystemPages: ensureBonanzaG36EisLeanAndSystemPages,
            wteG36FormatEndurance: wteG36FormatEndurance,
            wteBuildSingleDial: wteBuildSingleDial,
            singleDialType: WTE_SINGLE_DIAL_TYPE,
            isBonanzaG36Patched: function () { return bonanzaG36EisPatched; }
        };
    } catch (e) {}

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

    // =========================================================================
    // 15. One-shot voice alerts play once (all aircraft)
    // =========================================================================
    // panel.xml voice alerts marked <Once>True</Once> (e.g. the G36/G58 "TAWS system test OK"):
    // WT's WarningManager.handleWarning starts the sound, then in the same call runs its "turn the
    // one-shot off" path, which stops it at once, so it is never heard. The G1000 starts alert sounds
    // as CONTINUOUS sounds (SoundServerController.startSound, a loop until stopped), so simply dropping
    // the stop makes it loop forever. A non-continuous play request ('sound_server_play_sound') was
    // not heard from the PFD in the sim. Fix: for one-shot alerts, ignore WT's start/stop pair and
    // instead start the sound, then stop it WTE_ONCE_STOP_MS later; a stopped loop finishes its
    // current pass, so it plays exactly once (verified in the sim from the PFD console). Without the
    // event bus, do the same through WT's own start/stop callback. Other alerts are unchanged.
    // WarningManager binds handleWarning per alert when it is constructed, so this is installed at
    // script load and again in onInstalled (which also hands over the bus).
    let voiceOncePatched = false;
    let voiceOncePublisher = null;
    const WTE_ONCE_STOP_MS = 200;

    function setOneShotVoiceAlertBus(bus) {
        try {
            if (bus && typeof bus.getPublisher === 'function') voiceOncePublisher = bus.getPublisher();
        } catch (e) {}
    }

    function wteOneShotSoundCb(cb) {
        return function (warning, active) {
            if (!(warning && warning.once && warning.soundId)) return cb.apply(this, arguments);
            if (!active) return;                                    // its own immediate stop: ignore
            const pub = voiceOncePublisher, id = warning.soundId, self = this;
            if (pub) {
                try {
                    pub.pub('sound_server_start_sound', id, true, false);
                    if (typeof setTimeout === 'function') setTimeout(function () { try { pub.pub('sound_server_stop', id, true, false); } catch (e) {} }, WTE_ONCE_STOP_MS);
                    return;
                } catch (e) {}
            }
            cb.call(self, warning, true);                           // no bus: WT's start, then its stop
            if (typeof setTimeout === 'function') setTimeout(function () { try { cb.call(self, warning, false); } catch (e) {} }, WTE_ONCE_STOP_MS);
        };
    }

    function installOneShotVoiceAlertFix(explicitClass) {
        try {
            const cls = explicitClass || (sdk && sdk.WarningManager);
            if (!cls || !cls.prototype || typeof cls.prototype.handleWarning !== 'function') return false;
            const proto = cls.prototype;
            if (proto.__wteOncePatched) { voiceOncePatched = true; return true; }
            const orig = proto.handleWarning;
            proto.handleWarning = function () {
                if (!this.__wteOnceCb && typeof this.soundCb === 'function') {
                    this.soundCb = wteOneShotSoundCb(this.soundCb);
                    this.__wteOnceCb = true;
                }
                return orig.apply(this, arguments);
            };
            proto.__wteOncePatched = true;
            voiceOncePatched = true;
            return true;
        } catch (e) {
            return false;
        }
    }

    installOneShotVoiceAlertFix();

    try {
        window.__WTG1000_VOICE_ONCE__ = {
            install: installOneShotVoiceAlertFix,
            setBus: setOneShotVoiceAlertBus,
            isPatched: function () { return voiceOncePatched; }
        };
    } catch (e) {}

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
            if (typeof document === 'undefined' || !isBaronG58Airframe()) return false;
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

    // =========================================================================
    // 18. PFD reversionary mode: EIS page and softkeys agree
    // =========================================================================
    // In reversionary mode the PFD has the same Engine / Lean / System pages and softkeys as the MFD.
    // WT sends page selections to both displays, but each display has its own softkeys. So the PFD could
    // come up on the page last used on the MFD (e.g. Lean) while its softkeys say Engine, or keep an engine
    // softkey level after reversionary mode ends. On entering reversionary mode: Engine page (this display
    // only) and root softkeys. On leaving: root softkeys, if an engine level was open.
    const WTE_EIS_MENUS = ['engine-menu', 'lean-menu', 'system-menu', 'fuel-rem-menu'];
    let pfdReversionaryEisInstalled = false;

    /** Goes back to the root softkeys if an engine level is showing. Leaves any other level alone. */
    function wteCloseEisSoftkeys(menuSystem) {
        if (!menuSystem || typeof menuSystem.getMenu !== 'function') return false;
        const current = menuSystem.currentMenu;
        if (!current || !WTE_EIS_MENUS.some(function (name) { return menuSystem.getMenu(name) === current; })) return false;
        menuSystem.clear();
        menuSystem.pushMenu('root');
        return true;
    }

    function installPfdReversionaryEis(binder, isPfd) {
        try {
            if (!(isPfd === undefined ? !!window.g1000nxipfd : isPfd) || pfdReversionaryEisInstalled) return false;
            const reversionary = window.ScreenState && window.ScreenState.REVERSIONARY;
            if (reversionary === undefined || !binder || !binder.bus || !binder.menuSystem) return false;
            const pub = binder.bus.getPublisher();
            let was = false;
            binder.bus.getSubscriber().on('vc_screen_state').handle(function (state) {
                try {
                    const is = !!state && state.current === reversionary;
                    if (is === was) return;
                    was = is;
                    wteCloseEisSoftkeys(binder.menuSystem);
                    if (is) pub.pub('eis_page_select', 0, false, false);    // 0 = EISPageTypes.Engine; not synced to the MFD
                } catch (e) {}
            });
            pfdReversionaryEisInstalled = true;
            return true;
        } catch (e) {
            return false;
        }
    }

    try {
        window.__WTG1000_PFD_REV_EIS__ = { install: installPfdReversionaryEis, closeSoftkeys: wteCloseEisSoftkeys };
    } catch (e) {}

    let hasInstalledPluginInstance = false;

    class WTG1000NxiEnhancementsPlugin extends BasePlugin {
        onPageSelectMenuSystemInitialized() {
            try {
                try {
                    const supFn = BasePlugin.prototype && BasePlugin.prototype.onPageSelectMenuSystemInitialized;
                    if (typeof supFn === 'function') {
                        supFn.call(this);
                    }
                } catch (e) {}
                if (shouldInstallG1000Enhancements && this.binder && this.binder.pageSelectMenuSystem) {
                    activateMediumPageSelectEntries(this.binder.pageSelectMenuSystem);
                }
            } catch (e) {}
        }

        onMenuSystemInitialized() {
            try {
                try {
                    const supFn = BasePlugin.prototype && BasePlugin.prototype.onMenuSystemInitialized;
                    if (typeof supFn === 'function') {
                        supFn.call(this);
                    }
                } catch (e) {}
                if (shouldInstallG1000Enhancements && this.binder && this.binder.menuSystem) {
                    installEasyUsabilityMenuHooks(this.binder.menuSystem);
                    patchAirframeFuelRemMenuPresets(this.binder.menuSystem);
                    installPfdReversionaryEis(this.binder);
                    if (typeof onFailureEngineMenuSystemInitialized === 'function') {
                        onFailureEngineMenuSystemInitialized(this.binder.menuSystem);
                    }
                }
                if (shouldInstallG1000Enhancements && this.binder && this.binder.viewService) {
                    registerMediumMfdPages(this.binder.viewService);
                }
            } catch (e) {}
        }

        onViewServiceInitialized() {
            try {
                try {
                    const supFn = BasePlugin.prototype && BasePlugin.prototype.onViewServiceInitialized;
                    if (typeof supFn === 'function') {
                        supFn.call(this);
                    }
                } catch (e) {}
                if (shouldInstallG1000Enhancements && this.binder && this.binder.viewService) {
                    wireSubmenuViewService(this.binder.viewService);
                    registerMediumMfdPages(this.binder.viewService);
                }
            } catch (e) {}
        }

        onInstalled() {
            try {
                if (!shouldInstallG1000Enhancements || hasInstalledPluginInstance) {
                    return;
                }
                hasInstalledPluginInstance = true;
                const binder = this.binder;
                ensureBaronG58EisLeanAndSystemPages();
                applyBaronG58TwinDials();
                ensureBonanzaG36EisLeanAndSystemPages();
                applyBonanzaG36EisFixes();
                installTawsDontSinkTakeoffOnly();
                applyG36G58CasFixes();
                applyG36G58GearHorn();
                setOneShotVoiceAlertBus(this.binder && this.binder.bus);
                installOneShotVoiceAlertFix();
                installLeanAssistPeakFix();
                applyBaronTwinCylinderLayout();
                installFuelTotalizerGroundSync(this.binder && this.binder.bus);
                try { installG36G58DisplayPower(); } catch (e) {}
                applyCarenadoCT182TVSpeedDefaults();
                applyCarenadoCT182TEisFixes();
                if (binder && binder.fms) {
                    installFmsMissedApproachFix(binder.fms);
                }
                patchLNavComputerPrototype();
                patchFmsUtilsArrowDisplay();
                patchSelectApproachUi();
                installWaypointSubmenuSupport(binder);
                installEasyUsabilityBusHooks(binder);
                installMediumUsabilitySupport(binder);
                installAltOuterKnobApproachSnap();
                installIlsNavToNavFix(binder);
                installAvionicsFailureSystem(binder);
                installNavComEnhancements(binder);
                safeSetSimVar('L:WTG1000_MOD_ALIVE', 'Number', 832);
                safeSetSimVar('L:CT182T_PLUGIN_ALIVE', 'Number', 832);
            } catch (e) {
                console.error('WTG1000NxiEnhancementsPlugin: onInstalled error', e);
            }
        }
    }

    sdk.registerPlugin(WTG1000NxiEnhancementsPlugin);
})();
