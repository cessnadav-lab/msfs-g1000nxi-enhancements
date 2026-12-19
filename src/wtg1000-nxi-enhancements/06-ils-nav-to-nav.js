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
