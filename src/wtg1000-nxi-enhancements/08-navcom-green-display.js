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
