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
