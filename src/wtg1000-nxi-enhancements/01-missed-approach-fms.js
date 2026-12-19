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
