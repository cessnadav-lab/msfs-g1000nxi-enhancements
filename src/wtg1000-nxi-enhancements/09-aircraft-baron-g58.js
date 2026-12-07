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
            if (!(/\bBE58\b|\bG58\b|BARON\s*G?58/i.test(combined))) return false;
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
            '  <Maximum>500</Maximum>',
            '  <TempOrder>1,4,2,5,3,6</TempOrder>',
            '  <Value><Simvar name="ENG CYLINDER HEAD TEMPERATURE:1" unit="farenheit"/></Value>',
            '  <Value2><Simvar name="ENG CYLINDER HEAD TEMPERATURE:2" unit="farenheit"/></Value2>',
            '  <Style><ShowRedline>True</ShowRedline><TextIncrement>5</TextIncrement></Style>',
            '</Gauge>',
            '</LeanPage>'
        ].join('\n');

        const totalFfExpr = '<Add><Simvar name="ENG FUEL FLOW GPH:1" unit="gallons per hour"/><Simvar name="ENG FUEL FLOW GPH:2" unit="gallons per hour"/></Add>';
        const sysXml = [
            '<SystemPage>',
            manGaugeXml,
            rpmGaugeXml,
            '<Text><Style><Margins><Top>6</Top></Margins></Style><Left>-------</Left><Center>System</Center><Right>-------</Right></Text>',
            '<Text><Left><ToFixed precision="0"><Simvar name="GENERAL ENG OIL TEMPERATURE:1" unit="celsius"/></ToFixed></Left><Center>OIL \u00B0C</Center><Right><ToFixed precision="0"><Simvar name="GENERAL ENG OIL TEMPERATURE:2" unit="celsius"/></ToFixed></Right></Text>',
            '<Text><Left><ToFixed precision="0"><Simvar name="GENERAL ENG OIL PRESSURE:1" unit="psi"/></ToFixed></Left><Center>OIL PSI</Center><Right><ToFixed precision="0"><Simvar name="GENERAL ENG OIL PRESSURE:2" unit="psi"/></ToFixed></Right></Text>',
            '<Text><Left><ToFixed precision="1"><Simvar name="FUEL LEFT QUANTITY" unit="gallons"/></ToFixed></Left><Center>FUEL GAL</Center><Right><ToFixed precision="1"><Simvar name="FUEL RIGHT QUANTITY" unit="gallons"/></ToFixed></Right></Text>',
            '<Text><Style><Margins><Top>6</Top></Margins></Style><Left>-----</Left><Center>Fuel Calc</Center><Right>-----</Right></Text>',
            '<Text><Left>FFlow GPH</Left><Right><ToFixed precision="1">' + totalFfExpr + '</ToFixed></Right></Text>',
            '<Text><Left>Gal Rem</Left><Right><ToFixed precision="1"><Simvar name="L:WT1000_Fuel_GalRemaining" unit="gallon"/></ToFixed></Right></Text>',
            '<Text><Left>Gal Used</Left><Right><ToFixed precision="1"><Simvar name="L:WT1000_Fuel_GalBurned" unit="gallon"/></ToFixed></Right></Text>',
            '<Text><Left>Endur</Left><Right><If><Condition><Greater>' + totalFfExpr + '<Constant>0.2</Constant></Greater></Condition><Then><Add><ToFixed precision="1"><Divide><Simvar name="L:WT1000_Fuel_GalRemaining" unit="gallon"/>' + totalFfExpr + '</Divide></ToFixed><Constant>h</Constant></Add></Then><Else><Constant>---</Constant></Else></If></Right></Text>',
            '<Text><Left>Range NM</Left><Right><If><Condition><Greater>' + totalFfExpr + '<Constant>0.2</Constant></Greater></Condition><Then><ToFixed precision="0"><Multiply><Simvar name="GROUND VELOCITY" unit="knots"/><Divide><Simvar name="L:WT1000_Fuel_GalRemaining" unit="gallon"/>' + totalFfExpr + '</Divide></Multiply></ToFixed></Then><Else><Constant>---</Constant></Else></If></Right></Text>',
            '<Text><Style><Margins><Top>6</Top></Margins></Style><Left>-----</Left><Center>Electrical</Center><Right>-----</Right></Text>',
            '<Text><Left><ToFixed precision="0"><Simvar name="ELECTRICAL BUS AMPS:1" unit="amps"/></ToFixed></Left><Center>ALT LOAD</Center><Right><ToFixed precision="0"><Simvar name="ELECTRICAL BUS AMPS:2" unit="amps"/></ToFixed></Right></Text>',
            '<Text><Left><ToFixed precision="1"><Simvar name="ELECTRICAL BATTERY VOLTAGE:1" unit="volts"/></ToFixed></Left><Center>VOLTS</Center><Right><ToFixed precision="1"><Simvar name="ELECTRICAL BATTERY VOLTAGE:2" unit="volts"/></ToFixed></Right></Text>',
            '</SystemPage>'
        ].join('\n');

        return '<EngineDisplay>' + leanXml + sysXml + '</EngineDisplay>';
    }

    function ensureBaronG58EisLeanAndSystemPages(explicitInst) {
        try {
            if (!isMfdContext && !explicitInst) return false;
            if (!isBaronG58Airframe()) return false;
            const inst = explicitInst || ((typeof document !== 'undefined' && typeof document.querySelector === 'function')
                ? document.querySelector('wtg1000-mfd')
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

    function patchBaronG58FuelRemMenuPresets(menuSystem) {
        if (!baronG58EisPatched || !menuSystem || typeof menuSystem.getMenu !== 'function') return;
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
            // Beechcraft Baron G58 usable fuel presets: 136 GAL (tabs) and 194 GAL (full usable)
            setPreset(7, 136);
            setPreset(8, 194);
        } catch (e) {}
    }
