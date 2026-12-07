    // =========================================================================
    // 1. WTG1000 NXi Missed-Approach Procedure Load Fix (PFD & MFD)
    // =========================================================================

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

        // Clear any stale Direct-To data pointing into the old approach segment
        if (plan.directToData && plan.directToData.segmentIndex === activeSegIndex) {
            plan.setDirectToData(-1);
        }

        // If an Arrival (STAR) was previously flown before the missed approach, remove it so it
        // does not end up ahead of the Enroute hold we are about to place at the end of Enroute.
        if (clearStaleArrival && plan.procedureDetails && plan.procedureDetails.arrivalIndex >= 0) {
            plan.setArrival();
            const arrSegments = Array.from(plan.segmentsOfType(sdk.FlightPlanSegmentType.Arrival));
            for (let i = arrSegments.length - 1; i >= 0; i--) {
                plan.removeSegment(arrSegments[i].segmentIndex);
            }
        }

        let enrouteSegIndex = fms.findLastEnrouteSegmentIndex(plan);
        let enrouteSegment = plan.tryGetSegment(enrouteSegIndex);
        if (!enrouteSegment || enrouteSegment.segmentType !== sdk.FlightPlanSegmentType.Enroute || enrouteSegment.airway !== undefined) {
            const insertIdx = enrouteSegment ? enrouteSegIndex + 1 : 1;
            enrouteSegment = fms.planInsertSegment(insertIdx, sdk.FlightPlanSegmentType.Enroute);
            enrouteSegIndex = enrouteSegment.segmentIndex;
        }

        const Lt = sdk.LegType;
        const dtoFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.DirectTo) ? sdk.LegDefinitionFlags.DirectTo : 1;
        const legType = activeLegDef.leg.type;
        let firstAddedDef = null;
        let newActiveDef = null;
        let lastAddedDef = null;

        if (tailDefs.length === 1 && isHoldLegType(legType)) {
            if (enrouteSegment.legs.length > 0 || plan.getPrevLeg(enrouteSegIndex, 0) !== null) {
                const discoDef = plan.addLeg(enrouteSegIndex, sdk.FlightPlan.createLeg({ type: Lt.Discontinuity }));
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
            let parentFixLeg = null;

            if (transMode === ingressMode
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
            if (!firstAddedDef) {
                firstAddedDef = parentDef;
            }

            const holdLegCopy = sdk.FlightPlan.createLeg(activeLegDef.leg);
            holdLegCopy.type = Lt.HM;
            if (sdk.FixTypeFlags && sdk.FixTypeFlags.MAHP) {
                holdLegCopy.fixTypeFlags &= ~sdk.FixTypeFlags.MAHP;
            }
            newActiveDef = plan.addLeg(enrouteSegIndex, holdLegCopy);
            if (activeLegDef.calculated) {
                newActiveDef.calculated = cloneLegCalculations(activeLegDef.calculated);
            }
            const newSegLegIndex = enrouteSegment.legs.indexOf(newActiveDef);
            if (newSegLegIndex >= 0) {
                plan.setLegUserData(enrouteSegIndex, newSegLegIndex, 'wt_relocated_mapr_hold', true);
            }
            lastAddedDef = newActiveDef;
        } else {
            if (enrouteSegment.legs.length > 0 || plan.getPrevLeg(enrouteSegIndex, 0) !== null) {
                const discoDef = plan.addLeg(enrouteSegIndex, sdk.FlightPlan.createLeg({ type: Lt.Discontinuity }), undefined, dtoFlag);
                if (!firstAddedDef) {
                    firstAddedDef = discoDef;
                }
            }

            if (legType === Lt.FM && prevLegDef && prevLegDef.leg && isFacilityIcao(prevLegDef.leg.fixIcao)) {
                const fmOriginDef = plan.addLeg(enrouteSegIndex, sdk.FlightPlan.createLeg({
                    type: Lt.IF,
                    fixIcao: prevLegDef.leg.fixIcao
                }), undefined, dtoFlag);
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
                    if (!firstAddedDef) {
                        firstAddedDef = anchorIfDef;
                    }
                } else if (prevLegDef && prevLegDef.leg && isFacilityIcao(prevLegDef.leg.fixIcao)) {
                    const anchorFixDef = plan.addLeg(enrouteSegIndex, sdk.FlightPlan.createLeg({
                        type: Lt.IF,
                        fixIcao: prevLegDef.leg.fixIcao
                    }), undefined, dtoFlag);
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
                if (isHoldLegType(legCopy.type)) {
                    legCopy.type = Lt.HM;
                }

                const addedDef = plan.addLeg(enrouteSegIndex, legCopy);
                if (srcDef.calculated) {
                    addedDef.calculated = cloneLegCalculations(srcDef.calculated);
                }
                if (!firstAddedDef) {
                    firstAddedDef = addedDef;
                }
                const addedSegLegIdx = enrouteSegment.legs.indexOf(addedDef);
                if (addedSegLegIdx >= 0) {
                    plan.setLegUserData(enrouteSegIndex, addedSegLegIdx, 'wt_relocated_mapr_hold', true);
                    if (newActiveDef === null && !isHoldLegType(legCopy.type)) {
                        plan.setLegUserData(enrouteSegIndex, addedSegLegIdx, 'wt_relocated_mapr_direct_arrow', true);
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
                        plan.setLegUserData(enrouteSegIndex, lastSegIdx, 'wt_relocated_mapr_suspend_end', true);
                    }
                }
            }
        }

        const calcStartIndex = firstAddedDef ? plan.getLegIndexFromLeg(firstAddedDef) : -1;
        const newGlobalIndex = plan.getLegIndexFromLeg(newActiveDef);
        plan.setCalculatingLeg(calcStartIndex >= 0 ? calcStartIndex : newGlobalIndex);
        plan.setLateralLeg(newGlobalIndex);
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
                    const fp = (this.flightPlanner && typeof this.flightPlanner.hasActiveFlightPlan === 'function' && this.flightPlanner.hasActiveFlightPlan())
                        ? this.flightPlanner.getActiveFlightPlan()
                        : null;
                    const oldLeg = this.currentLeg;
                    const newLeg = fp ? fp.tryGetLeg(fp.activeLateralLeg) : null;

                    if (fp && oldLeg && newLeg && this.currentState) {
                        const explicitTs = (newLeg.userData && newLeg.userData['wt_explicit_activate_ts']) || 0;
                        const isExplicitActivation = (Date.now() - explicitTs) < 500;

                        if (!isExplicitActivation) {
                            const isSameLegObj = (oldLeg === newLeg);
                            const missedFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.MissedApproach) ? sdk.LegDefinitionFlags.MissedApproach : 2;
                            const isRelocatedFromMissed = (oldLeg !== newLeg)
                                && !!(newLeg.userData && newLeg.userData['wt_relocated_mapr_hold'])
                                && ((oldLeg.flags & missedFlag) === missedFlag);

                            const legType = newLeg.leg && newLeg.leg.type;
                            const Lt = sdk.LegType || {};
                            const isHoldOrManual = isHoldLegType(legType)
                                || legType === Lt.VM
                                || legType === Lt.FM
                                || !!(newLeg.userData && newLeg.userData['wt_relocated_mapr_hold']);

                            if (isHoldOrManual && (isSameLegObj || isRelocatedFromMissed)) {
                                let savedVecIdx = this.currentState.vectorIndex;
                                const savedTransMode = this.currentState.transitionMode;
                                const savedSuspended = this.currentState.isSuspended;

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
                                if (savedSuspended && (legType === Lt.VM || legType === Lt.FM)) {
                                    this.currentState.inhibitedSuspendLegIndex = fp.activeLateralLeg;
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
                        if (res && !res.isSuspended && plan && typeof plan.tryGetLeg === 'function') {
                            const leg = plan.tryGetLeg(res.globalLegIndex);
                            if (leg && leg.userData && leg.userData['wt_relocated_mapr_suspend_end']) {
                                return this.trySetSuspended(plan, res, true, res, true, false);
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
                        if (toLeg && toLeg.userData && toLeg.userData['wt_relocated_mapr_direct_arrow']) {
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

                const View = mod.SelectApproach;
                if (View && View.prototype && !View.prototype._wtMissedApprViewPatched) {
                    View.prototype._wtMissedApprViewPatched = true;
                    if (typeof View.prototype.onActivated === 'function') {
                        const origOnActivated = View.prototype.onActivated;
                        View.prototype.onActivated = function () {
                            const res = origOnActivated.apply(this, arguments);
                            try {
                                if (this.controller && this.controller.canLoad && this.controller.store && this.controller.fms) {
                                    const valid = !!this.controller.store.selectedProcedure.get();
                                    this.controller.canLoad.set(valid && this.controller.fms.canApproachLoad());
                                }
                            } catch (e) {}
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
                    const plan = fms.hasFlightPlan(planIndex) ? fms.getFlightPlan(planIndex) : null;
                    const leg = plan ? plan.tryGetLeg(segmentIndex, segmentLegIndex) : null;
                    if (leg && leg.userData) {
                        leg.userData['wt_explicit_activate_ts'] = Date.now();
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
                        const lastLeg = seg.legs[seg.legs.length - 1];
                        if (lastLeg && lastLeg.userData && lastLeg.userData['wt_relocated_mapr_hold']) {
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
                if (leg1 && leg1.userData && leg1.userData['wt_relocated_mapr_hold']) {
                    return null;
                }
                return origRemoveDup(leg1, leg2);
            };
        }

        if (typeof fms.insertApproach === 'function') {
            const origInsertApproach = fms.insertApproach.bind(fms);
            fms.insertApproach = async function (facility, approachIndex, approachTransitionIndex, visualRunwayNumber, visualRunwayDesignator, skipCourseReversal = false, activate = false) {
                if (!activate && !fms._inActivateVtf) {
                    // Upstream-yielding guard: if Working Title natively supports missed-approach Load?
                    // (origCanApproachLoad() already returns true), defer to native insertApproach.
                    if (!origCanApproachLoad() && isPastLastFixInMissedApproach(fms)) {
                        relocateActiveMissedLegToEnroute(fms, true);
                        fms._suppressManageAirportLeg = true;
                        try {
                            return await origInsertApproach(facility, approachIndex, approachTransitionIndex, visualRunwayNumber, visualRunwayDesignator, skipCourseReversal, false);
                        } finally {
                            fms._suppressManageAirportLeg = false;
                        }
                    }
                    if (!origCanApproachLoad() && isDirectToRandomWithLoadablePrimary(fms)) {
                        prepareDormantPrimaryForRandomDirectLoad(fms);
                    }
                }
                return origInsertApproach(facility, approachIndex, approachTransitionIndex, visualRunwayNumber, visualRunwayDesignator, skipCourseReversal, activate);
            };
        }

        if (typeof fms.insertVfrApproach === 'function') {
            const origInsertVfrApproach = fms.insertVfrApproach.bind(fms);
            fms.insertVfrApproach = async function (facility, approachIndex, isVtf, activate = false) {
                if (!activate && !fms._inActivateVtf) {
                    if (!origCanApproachLoad() && isPastLastFixInMissedApproach(fms)) {
                        relocateActiveMissedLegToEnroute(fms, true);
                        fms._suppressManageAirportLeg = true;
                        try {
                            return await origInsertVfrApproach(facility, approachIndex, isVtf, false);
                        } finally {
                            fms._suppressManageAirportLeg = false;
                        }
                    }
                    if (!origCanApproachLoad() && isDirectToRandomWithLoadablePrimary(fms)) {
                        prepareDormantPrimaryForRandomDirectLoad(fms);
                    }
                }
                return origInsertVfrApproach(facility, approachIndex, isVtf, activate);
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
