/*
 * Stock Engine-page gauge configs, as WT's parser would produce them (logic elements read SimVar,
 * i.e. the harness sliders). Each call returns fresh objects, because the plugin tags and retypes
 * the specs it handles.
 *
 * G36: transcribed from the MSFS 2024 Asobo G36 panel.xml (David's VFS dump, 2026-12-16).
 * Baron: MAN/RPM/FFLOW from David's MSFS 2024 MFD dump; the other bars are approximate.
 */
(function () {
    const H = window.HARNESS;
    const { sv, num, zone } = H;
    const gauge = (gaugeType, configuration) => ({ gaugeType, configuration: Object.assign({ style: {} }, configuration) });

    H.fixtures = {
        g36: {
            label: 'Beechcraft Bonanza G36 (MSFS 2024)',
            simvars: { TITLE: 'Beechcraft Bonanza G36', 'ATC MODEL': 'BE36', 'NUMBER OF ENGINES': 1 },
            enginePage: () => [
                gauge('Circular', { id: 'MANIN_Gauge', title: 'MAN IN', minimum: num(0), maximum: num(40), value1: sv('RECIP ENG MANIFOLD PRESSURE:1'),
                    colorZones: [zone('white', 0, 40), zone('green', 15, 29.6)] }),
                gauge('Circular', { id: 'Piston_RPMGauge', title: '', unit: 'RPM', minimum: num(0), maximum: num(3000), value1: sv('PROP RPM:1'),
                    style: { textIncrement: 10 }, colorZones: [zone('white', 0, 3000), zone('green', 1800, 2700), zone('red', 2700, 3000)] }),
                gauge('Horizontal', { id: 'Piston_FFlowGauge', title: 'FFLOW', unit: 'GPH', minimum: num(0), maximum: num(30), value1: sv('ENG FUEL FLOW GPH:1'),
                    colorZones: [zone('green', 3, 27.4), zone('red', 27.4, 30)], graduationLength: 2 }),
                gauge('Horizontal', { id: 'Piston_ChtGauge', title: 'CHT', unit: '', minimum: num(0), maximum: num(250), value1: sv('ENG CYLINDER HEAD TEMPERATURE:1'),
                    graduationLength: 50, beginText: '', endText: '', colorZones: [zone('green', 116, 238), zone('red', 238, 250)] }),
                gauge('Horizontal', { id: 'Piston_OilTempGauge', title: 'OIL TEMP', unit: '', minimum: num(0), maximum: num(120), value1: sv('GENERAL ENG OIL TEMPERATURE:1'),
                    beginText: '', endText: '', colorZones: [zone('yellow', 0, 24), zone('green', 24, 116), zone('red', 116, 120)] }),
                gauge('Horizontal', { id: 'Piston_OilPressGauge', title: 'OIL PRESS', unit: '', minimum: num(0), maximum: num(105), value1: sv('GENERAL ENG OIL PRESSURE:1'),
                    beginText: '', endText: '', colorZones: [zone('red', 0, 10), zone('yellow', 10, 30), zone('green', 30, 60), zone('red', 100, 105)] }),
                gauge('DoubleHorizontal', { id: 'Piston_AltLoad', title: 'ALT LOAD', unit: '', cursorText1: '1', cursorText2: '2', minimum: num(0), maximum: num(120),
                    value1: sv('ELECTRICAL BUS AMPS:1'), value2: sv('ELECTRICAL BUS AMPS:2'), beginText: '', endText: '',
                    colorZones: [zone('green', 0, 100), zone('yellow', 100, 120)] }),
                gauge('DoubleHorizontal', { id: 'Piston_VoltsGauge', title: 'BUS VOLTS', unit: '', cursorText1: '1', cursorText2: '2', minimum: num(0), maximum: num(24),
                    value1: sv('ELECTRICAL BATTERY VOLTAGE:1'), value2: sv('ELECTRICAL BATTERY VOLTAGE:2'), beginText: '', endText: '',
                    colorZones: [zone('yellow', 5, 12), zone('green', 12, 20), zone('yellow', 20, 24)] }),
                gauge('DoubleHorizontal', { id: 'Piston_FuelGauge', title: 'FUEL QTY', unit: 'GAL', cursorText1: 'R', cursorText2: 'L', minimum: num(0), maximum: num(40),
                    value1: sv('FUEL RIGHT QUANTITY'), value2: sv('FUEL LEFT QUANTITY'), graduationLength: 10, graduationHasText: true, endText: 'F',
                    colorZones: [zone('red', 0, 1.5), zone('yellow', 1.5, 5), zone('green', 5, 40)] })
            ]
        },
        baron: {
            label: 'Beechcraft Baron G58 (MSFS 2024)',
            simvars: { TITLE: 'Beech Baron G58 Asobo', 'ATC MODEL': 'BE58', 'NUMBER OF ENGINES': 2 },
            enginePage: () => [
                gauge('DoubleVertical', { id: 'Piston_ManifoldGauge', title: 'MAN', unit: '', minimum: num(10), maximum: num(35),
                    value1: sv('RECIP ENG MANIFOLD PRESSURE:1'), value2: sv('RECIP ENG MANIFOLD PRESSURE:2'),
                    colorZones: [zone('white', 10, 15), zone('green', 15, 29.6), zone('white', 29.6, 35)] }),
                gauge('DoubleVertical', { id: 'Piston_RPMGauge', title: '', unit: 'RPM', minimum: num(0), maximum: num(3000),
                    value1: sv('PROP RPM:1'), value2: sv('PROP RPM:2'), style: { textIncrement: 10 },
                    colorZones: [zone('white', 0, 1800), zone('green', 1800, 2700), zone('red', 2700, 3000)] }),
                gauge('DoubleHorizontal', { id: 'Piston_FuelFlow', title: 'FFLOW', unit: 'GPH', cursorText1: 'L', cursorText2: 'R', minimum: num(0), maximum: num(30),
                    value1: sv('ENG FUEL FLOW GPH:1'), value2: sv('ENG FUEL FLOW GPH:2'), graduationLength: 5,
                    colorZones: [zone('green', 0, 25), zone('red', 25, 30)] }),
                gauge('DoubleHorizontal', { id: 'Piston_CylinderHeadTemp', title: 'CHT', unit: '', cursorText1: 'L', cursorText2: 'R', minimum: num(0), maximum: num(250),
                    value1: sv('ENG CYLINDER HEAD TEMPERATURE:1'), value2: sv('ENG CYLINDER HEAD TEMPERATURE:2'), colorZones: [zone('green', 116, 238), zone('red', 238, 250)] }),
                gauge('DoubleHorizontal', { id: 'Piston_OilTempGauge', title: 'OIL TEMP', unit: '', cursorText1: 'L', cursorText2: 'R', minimum: num(0), maximum: num(120),
                    value1: sv('GENERAL ENG OIL TEMPERATURE:1'), value2: sv('GENERAL ENG OIL TEMPERATURE:2'), colorZones: [zone('green', 24, 116), zone('red', 116, 120)] }),
                gauge('DoubleHorizontal', { id: 'Piston_OilPressGauge', title: 'OIL PRESS', unit: '', cursorText1: 'L', cursorText2: 'R', minimum: num(0), maximum: num(105),
                    value1: sv('GENERAL ENG OIL PRESSURE:1'), value2: sv('GENERAL ENG OIL PRESSURE:2'), colorZones: [zone('red', 0, 10), zone('yellow', 10, 30), zone('green', 30, 60), zone('red', 100, 105)] }),
                gauge('DoubleHorizontal', { id: 'Piston_AlternatorLoad', title: 'ALT LOAD', unit: '', cursorText1: 'L', cursorText2: 'R', minimum: num(0), maximum: num(100),
                    value1: sv('ELECTRICAL BUS AMPS:1'), value2: sv('ELECTRICAL BUS AMPS:2'), colorZones: [zone('green', 0, 90), zone('yellow', 90, 100)] }),
                gauge('DoubleHorizontal', { id: 'Piston_FuelGauge', title: 'FUEL QTY', unit: 'GAL', cursorText1: 'L', cursorText2: 'R', minimum: num(0), maximum: num(75),
                    value1: sv('FUEL LEFT QUANTITY'), value2: sv('FUEL RIGHT QUANTITY'), graduationLength: 25,
                    colorZones: [zone('yellow', 0, 13), zone('green', 13, 75)] })
            ]
        }
    };
})();
