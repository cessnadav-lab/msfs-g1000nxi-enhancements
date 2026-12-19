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
