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
