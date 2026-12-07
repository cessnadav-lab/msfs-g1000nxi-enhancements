    // =========================================================================
    // 17. ILS / LOC Automatic GPS-to-LOC (Nav-to-Nav) Transition Fix
    //     Garmin G1000 NXi Pilot's Guide (190-02177-00 Rev. A, pp. 352, 360-363)
    // =========================================================================

    let lastManualCdiSwitchMs = 0;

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
            if (dir.navGsError && (dir.navGsError.get() === null || dir.navGsError.get() === 0) && hasGs && isFinite(gsErr) && typeof dir.navGsError.onEventConsumed === 'function') {
                dir.navGsError.onEventConsumed(gsErr);
            }
        } catch (e) {}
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
            // 1. Track manual CDI switches (PFD CDI softkey / hardware GPS-NAV toggle) + FMA telemetry on MFD
            if (binder && binder.bus) {
                const sub = binder.bus.getSubscriber();
                const markManualCdi = function () {
                    lastManualCdiSwitchMs = Date.now();
                    try {
                        const mfdEl = (typeof document !== 'undefined' && document.querySelector) ? document.querySelector('wtg1000-mfd') : null;
                        const mgr = mfdEl && mfdEl.autopilot && mfdEl.autopilot.navToNavManager;
                        if (mgr) {
                            mgr._wtHoldGpssUntilLocCapture = false;
                        }
                    } catch (e) {}
                };
                sub.on('cdi_src_switch').handle(markManualCdi);
                sub.on('cdi_src_gps_toggle').handle(markManualCdi);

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

            // MSFS 2024 WTG1000v2 natively uses NavToNavManager2; leave v2 nav/gs directors and NavToNavManager2 untouched
            if (isWtg1000V2Runtime()) {
                return;
            }

            // 2. Patch APNavDirector & APGSDirector so ConsumerValue 1-frame 0 MHz handoff & subscription races never drop LOC/GS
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
                        if (this.navFrequency.get() === 0 || (!this.navHasGs.get() && typeof SimVar !== 'undefined' && !!SimVar.GetSimVarValue('NAV HAS GLIDE SLOPE:' + this.navSource.index, sdk.SimVarValueType.Bool))) {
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

            if (sdk.LNavDirector && sdk.LNavDirector.prototype && !sdk.LNavDirector.prototype.__wtg1000LnavDirPatched) {
                const lnavDirProto = sdk.LNavDirector.prototype;
                lnavDirProto.__wtg1000LnavDirPatched = true;
                const origLnavDirUpdate = lnavDirProto.update;
                lnavDirProto.update = function () {
                    origLnavDirUpdate.call(this);
                    if (this.state === sdk.DirectorState.Active && this.apValues && this.apValues.cdiSource) {
                        const cdi = this.apValues.cdiSource.get();
                        const inXfer = !!(this.apValues.navToNavTransferInProgress && this.apValues.navToNavTransferInProgress());
                        if (cdi && cdi.type !== sdk.NavSourceType.Gps && !inXfer) {
                            this.deactivate();
                        }
                    }
                };
            }

            // 3. Patch GarminNavToNavManager prototype for reliable arming, auto-switching, and seamless LOC + GS transfer
            const garmin = window.garminsdk;
            if (garmin && garmin.GarminNavToNavManager && garmin.GarminNavToNavManager.prototype
                && !garmin.GarminNavToNavManager.prototype.__wtg1000N2NPatched) {
                const n2nProto = garmin.GarminNavToNavManager.prototype;
                n2nProto.__wtg1000N2NPatched = true;
                const origCanLocActivate = n2nProto.canLocActivate;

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

                n2nProto.canLocActivate = function () {
                    this._wtSyncLiveRadioData();
                    if (origCanLocActivate.call(this)) {
                        return true;
                    }
                    if (this.canArmIndex < 1) {
                        return false;
                    }
                    const cdi = this.canArmIndex === 1 ? this.nav1Cdi : this.nav2Cdi;
                    const loc = this.canArmIndex === 1 ? this.nav1Localizer : this.nav2Localizer;
                    if (cdi && cdi.deviation !== null && cdi.deviation !== undefined && Math.abs(cdi.deviation) < 120
                        && loc && loc.isValid && loc.course) {
                        const dtk = loc.course * (180 / Math.PI);
                        const headingDiff = sdk.NavMath.diffAngle(this.currentHeading, dtk);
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
                    // Find FAF leg in Approach segment; ensure no hold or procedure turn remains ahead of currentLeg before FAF
                    const fafFlag = (sdk.FixTypeFlags && sdk.FixTypeFlags.FAF) ? sdk.FixTypeFlags.FAF : 8;
                    let fafLeg = null;
                    for (let i = segLegIdx; i < seg.legs.length; i++) {
                        const ld = seg.legs[i];
                        if (!ld || !ld.leg) continue;
                        if ((ld.flags & missedFlag) !== 0) break;
                        if (i > segLegIdx && (isHoldLegType(ld.leg.type) || ld.leg.type === Lt.PI)) {
                            return;
                        }
                        if ((ld.leg.fixTypeFlags & fafFlag) !== 0) {
                            fafLeg = ld;
                            break;
                        }
                    }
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

                    if (distToFafNm < 15 && this.canLocActivate()) {
                        const ap = this._wtAutopilot;
                        this._wtPreSwitch = {
                            wasLocArmed: this.apValues.lateralArmed.get() === sdk.APLateralModes.LOC,
                            wasGpssActive: this.apValues.lateralActive.get() === sdk.APLateralModes.GPSS,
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
                        wasGsArmed: ap ? (ap.verticalApproachArmed === sdk.APVerticalModes.GS) : false
                    };

                    this.navToNavCompleted = true;
                    this.isSourceChanging = false;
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
                    }
                    safeSetSimVar('L:WTG1000_LAST_N2N_RESULT', 'Number', Number(this.apValues.lateralActive.get() || 0));
                };

                n2nProto._wtOnBeforeApUpdate = function () {
                    // If the pilot switched CDI back to GPS and LOC is actively armed on the scoreboard,
                    // clear any stale navToNavCompleted flag so re-intercepting the localizer always captures LOC!
                    if (this.navToNavCompleted && !this.isSourceChanging && this.apValues) {
                        const curCdi = this.apValues.cdiSource ? this.apValues.cdiSource.get() : this.activeSource;
                        if (curCdi && curCdi.type === sdk.NavSourceType.Gps
                            && this.apValues.lateralArmed && this.apValues.lateralArmed.get() === sdk.APLateralModes.LOC) {
                            this.navToNavCompleted = false;
                        }
                    }
                    const now = Date.now();
                    if (!this.navToNavCompleted && !this.isSourceChanging && (!this._wtLastPollMs || now - this._wtLastPollMs >= 250)) {
                        this._wtLastPollMs = now;
                        this.tryAutoSwitchSource();
                    }
                };

                n2nProto._wtOnAfterApUpdate = function () {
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
                        // Check if aircraft sequenced past the FAF without capturing LOC -> release hold so GPSS reverts to ROL
                        try {
                            const fp = (this.fms && typeof this.fms.get === 'function' && this.fms.get())
                                ? this.fms.get().flightPlanner
                                : this.flightPlanner;
                            const plan = fp && fp.hasActiveFlightPlan() ? fp.getActiveFlightPlan() : null;
                            if (plan && plan.activeLateralLeg >= 0 && plan.activeLateralLeg < plan.length) {
                                const curLeg = plan.getLeg(plan.activeLateralLeg);
                                const missedFlag = (sdk.LegDefinitionFlags && sdk.LegDefinitionFlags.MissedApproach) ? sdk.LegDefinitionFlags.MissedApproach : 2;
                                const fixIcao = (curLeg && curLeg.leg && curLeg.leg.fixIcao) ? String(curLeg.leg.fixIcao) : '';
                                const isRwy = (sdk.ICAO && typeof sdk.ICAO.getFacilityType === 'function' && sdk.FacilityType)
                                    ? (sdk.ICAO.getFacilityType(fixIcao) === sdk.FacilityType.RWY)
                                    : (fixIcao.charAt(0) === 'R');
                                if ((curLeg.flags & missedFlag) !== 0 || isRwy) {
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
                        if (this.navToNavManager && typeof this.navToNavManager.updateState === 'function') {
                            const curCdi = this.apValues && this.apValues.cdiSource ? this.apValues.cdiSource.get() : null;
                            if (curCdi && curCdi.type === sdk.NavSourceType.Gps && !this.navToNavManager.isSourceChanging) {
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
