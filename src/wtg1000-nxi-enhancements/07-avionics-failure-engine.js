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

