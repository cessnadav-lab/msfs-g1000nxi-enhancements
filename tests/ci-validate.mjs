#!/usr/bin/env node
/**
 * Self-contained CI regression test suite for wtg1000-nxi-enhancements.
 * Runs in Node.js (zero MSFS installation required) on GitHub Actions PRs.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const bundlePath = path.join(
  repoRoot,
  'wtg1000-nxi-enhancements',
  'html_ui',
  'WTG1000NxiEnhancements',
  'wtg1000-nxi-enhancements.js'
);
const manifestPath = path.join(repoRoot, 'wtg1000-nxi-enhancements', 'manifest.json');

const bundleCode = fs.readFileSync(bundlePath, 'utf8');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

// Lightweight mock MSFS + Working Title SDK environment
const simvars = {
  'TITLE': 'Cessna Skyhawk G1000 Asobo',
  'ATC MODEL': 'TT:ATCCOM.AC_MODEL C172.0.text',
  'ATC TYPE': 'C172',
  'NUMBER OF ENGINES': 1,
  'L:WT_MINIMUMS_MODE': 0,
  'DECISION ALTITUDE MSL': 0,
  'AUTOPILOT ALTITUDE LOCK VAR:1': 0
};
const dataStore = new Map();
const headChildren = [];

function createMockElement(tag = 'div') {
  const classes = new Set();
  return {
    tagName: String(tag).toUpperCase(),
    id: '',
    textContent: '',
    innerHTML: '',
    style: {},
    children: [],
    parentElement: null,
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) { classes.delete(c); return false; }
          classes.add(c); return true;
        }
        if (force) classes.add(c); else classes.delete(c);
        return !!force;
      },
      contains: c => classes.has(c)
    },
    appendChild(child) {
      this.children.push(child);
      if (child) child.parentElement = this;
      return child;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 56, width: 200, height: 56 })
  };
}

class MockAltitudeSelectManager {
  changeSelectedAltitude(startValue, delta, useLargeIncrement = false) {
    if (!delta) return;
    const step = useLargeIncrement ? (this.incrLarge || 1000) : (this.incrSmall || 100);
    const val = Math.max(this.minValue ?? -1000, Math.min(this.maxValue ?? 50000, Math.round(startValue) + delta * step));
    const sv = this.altitudeHoldSlotSimVar || 'AUTOPILOT ALTITUDE LOCK VAR:1';
    simvars[sv] = val;
    this.__stockDelegateCalled = (this.__stockDelegateCalled || 0) + 1;
    if (this.isInitialized === false) {
      if (this.publisher) this.publisher.pub('alt_select_is_initialized', true, true, true);
      this.isInitialized = true;
    }
  }
}

class MockSoftKeyMenu {
  constructor() { this.items = new Map(); this.publisher = null; }
  addItem(idx, label, handler) {
    let lbl = label;
    this.items.set(idx, {
      label: { get: () => lbl, set: v => { lbl = v; } },
      handler
    });
  }
  removeItem(idx) { this.items.delete(idx); }
  getItem(idx) { return this.items.get(idx); }
}

let registeredPluginClass = null;
const sandbox = {
  console,
  Math,
  Date,
  Set,
  Map,
  Array,
  Object,
  RegExp,
  JSON,
  Number,
  String,
  Boolean,
  Error,
  Promise,
  Float64Array,
  isFinite,
  isNaN,
  parseInt,
  parseFloat,
  setTimeout: () => 0,
  clearTimeout: () => {},
  setInterval: () => 0,
  clearInterval: () => {},
  SimVar: {
    IsReady: () => true,
    GetSimVarValue: (k) => (simvars[k] !== undefined ? simvars[k] : 0),
    SetSimVarValue: (k, _u, v) => { simvars[k] = v; return Promise.resolve(); }
  },
  GetStoredData: (k) => (dataStore.has(k) ? dataStore.get(k) : ''),
  SetStoredData: (k, v) => { dataStore.set(k, String(v)); },
  DeleteStoredData: (k) => { dataStore.delete(k); },
  document: {
    head: {
      children: headChildren,
      appendChild(el) { headChildren.push(el); return el; }
    },
    body: createMockElement('body'),
    createElement: (tag) => createMockElement(tag),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => []
  },
  DOMParser: class {
    parseFromString(xmlStr) {
      return {
        getElementsByTagName(tag) {
          const rx = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
          const m = rx.exec(xmlStr);
          return m ? [{ tagName: tag, innerXml: m[1] }] : [];
        }
      };
    }
  },
  msfssdk: {
    AvionicsPlugin: class { constructor(binder) { this.binder = binder; } },
    registerPlugin: (cls) => { registeredPluginClass = cls; },
    AltitudeSelectManager: MockAltitudeSelectManager,
    SimVarValueType: { Feet: 'feet', Number: 'number', MHz: 'MHz', Bool: 'bool' },
    MathUtils: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) },
    FlightPlanSegmentType: { Origin: 0, Departure: 1, Enroute: 2, Arrival: 3, Approach: 4, Destination: 5 },
    LegType: { IF: 1, TF: 2, CF: 3, DF: 4, CA: 5, VA: 6, FA: 7, HA: 18, HF: 19, HM: 20, Discontinuity: 21, ThruDiscontinuity: 22 },
    LegDefinitionFlags: { None: 0, DirectTo: 1, MissedApproach: 2 },
    AltitudeRestrictionType: { Unused: 0, At: 1, AtOrAbove: 2, AtOrBelow: 3, Between: 4 },
    UnitType: { METER: { convertTo: (m) => m * 3.280839895 }, FOOT: {} }
  },
  garminsdk: {},
  g1000nximfd: {
    G1000AvionicsPlugin: class { constructor(binder) { this.binder = binder; } }
  }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.self = sandbox;

vm.createContext(sandbox);
vm.runInContext(bundleCode, sandbox, { filename: 'wtg1000-nxi-enhancements.js' });

const passed = [];
function test(name, fn) {
  try {
    fn();
    passed.push(name);
    console.log(`  PASS: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}\n    ${err && err.stack ? err.stack : err}`);
    process.exitCode = 1;
  }
}

console.log(`Running CI validation suite against v${manifest.package_version}...`);

test('plugin_registers_and_installs_cleanly', () => {
  assert.ok(registeredPluginClass, 'Plugin class must be registered via msfssdk.registerPlugin');
  assert.ok(sandbox.__WTG1000_NXI_ENHANCEMENTS_VER__ >= 827, 'Plugin version marker must be set');
  const inst = new registeredPluginClass({ bus: null, fms: null, menuSystem: null, viewService: null });
  inst.onInstalled();
  assert.equal(simvars['L:WTG1000_MOD_ALIVE'], sandbox.__WTG1000_NXI_ENHANCEMENTS_VER__);
});

test('issue9_alt_select_initOnInput_delegation_and_accel', () => {
  const events = [];
  const mgr = new MockAltitudeSelectManager();
  mgr.minValue = -1000;
  mgr.maxValue = 50000;
  mgr.incrSmall = 100;
  mgr.incrLarge = 1000;
  mgr.lockAltToStepOnIncr = true;
  mgr.altitudeHoldSlotSimVar = 'AUTOPILOT ALTITUDE LOCK VAR:1';
  mgr.isInitialized = false;
  mgr.stops = { length: 0, peek: () => undefined };
  mgr.publisher = { pub: (topic, val) => events.push({ topic, val }) };

  // 1) No minimums / no approach -> delegates directly to stock AltitudeSelectManager & initializes
  simvars['L:WT_MINIMUMS_MODE'] = 0;
  simvars['DECISION ALTITUDE MSL'] = 0;
  simvars['AUTOPILOT ALTITUDE LOCK VAR:1'] = 0;
  mgr.changeSelectedAltitude(0, 1, false);
  assert.equal(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 100);
  assert.equal(mgr.__stockDelegateCalled, 1);
  assert.equal(mgr.isInitialized, true);
  assert.equal(events.length, 1);
  assert.equal(events[0].topic, 'alt_select_is_initialized');
  assert.equal(events[0].val, true);

  // 2) Active BARO minimums (1260 FT) while isInitialized === false (MSFS 2024 / COWS DA42 initOnInput)
  events.length = 0;
  mgr.isInitialized = false;
  simvars['L:WT_MINIMUMS_MODE'] = 1;
  simvars['DECISION ALTITUDE MSL'] = 1260;
  simvars['AUTOPILOT ALTITUDE LOCK VAR:1'] = 0;
  mgr.changeSelectedAltitude(0, 1, true);
  assert.equal(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 1000);
  assert.equal(mgr.isInitialized, true, 'Must set isInitialized=true when snapping is active');
  assert.equal(events.length, 1, 'Must publish alt_select_is_initialized when snapping is active');

  // 3) Accelerated delta=+3 snaps to 1260, then continues to 1500; delta=0 is no-op
  mgr.changeSelectedAltitude(1000, 3, false);
  assert.equal(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 1260);
  mgr.changeSelectedAltitude(1260, 3, false);
  assert.equal(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 1500);
  mgr.changeSelectedAltitude(1500, 0, false);
  assert.equal(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 1500);

  simvars['L:WT_MINIMUMS_MODE'] = 0;
  simvars['DECISION ALTITUDE MSL'] = 0;
});

test('baron_g58_msfs2024_eis_restoration_and_non_regression', () => {
  const h = sandbox.__WTG1000_EIS_HELPER__;
  assert.ok(h, '__WTG1000_EIS_HELPER__ must be exposed');

  // C172 untouched
  simvars['TITLE'] = 'Cessna Skyhawk G1000 Asobo';
  simvars['ATC MODEL'] = 'C172';
  simvars['NUMBER OF ENGINES'] = 1;
  const c172Gc = { enginePage: [{}] };
  assert.equal(h.ensureBaronG58EisLeanAndSystemPages({ airframeOptions: { gaugeConfig: c172Gc }, gaugeFactory: { _parseConfig: () => [{}] } }), false);
  assert.equal(c172Gc.leanPage, undefined);

  // MSFS 2020 Baron G58 (already defines Lean & System) untouched
  simvars['TITLE'] = 'Beech Baron G58 Asobo';
  simvars['ATC MODEL'] = 'TT:ATCCOM.AC_MODEL_BE58.0.text';
  simvars['NUMBER OF ENGINES'] = 2;
  const origLean = [{ orig: true }];
  const origSys = [{ orig: true }];
  const g58_2020 = { enginePage: [{}], leanPage: origLean, systemPage: origSys };
  assert.equal(h.ensureBaronG58EisLeanAndSystemPages({ airframeOptions: { gaugeConfig: g58_2020 }, gaugeFactory: { _parseConfig: () => [{}] } }), false);
  assert.equal(g58_2020.leanPage, origLean);

  // MSFS 2024 Baron G58 (missing Lean & System) populated + 136/194 GAL presets
  const g58_2024 = { enginePage: [{}] };
  assert.equal(h.ensureBaronG58EisLeanAndSystemPages({
    airframeOptions: { gaugeConfig: g58_2024 },
    gaugeFactory: { _parseConfig: (el) => [{ tag: el.tagName, xml: el.innerXml }] }
  }), true);
  assert.ok(g58_2024.leanPage[0].xml.includes('TwinCylinder'));
  assert.ok(g58_2024.systemPage[0].xml.includes('L:WT1000_Fuel_GalRemaining'));

  const fuelEvents = [];
  const fuelMenu = new MockSoftKeyMenu();
  fuelMenu.publisher = { publishEvent: (t, d) => fuelEvents.push({ t, d }) };
  fuelMenu.addItem(7, '35 GAL', () => {});
  fuelMenu.addItem(8, '53 GAL', () => {});
  h.patchBaronG58FuelRemMenuPresets({ getMenu: (k) => (k === 'fuel-rem-menu' ? fuelMenu : null) });
  assert.equal(fuelMenu.getItem(7).label.get(), '136 GAL');
  assert.equal(fuelMenu.getItem(8).label.get(), '194 GAL');
  fuelMenu.getItem(7).handler();
  fuelMenu.getItem(8).handler();
  assert.deepEqual(fuelEvents.map(e => e.d.amount), [136, 194]);
});

test('bonanza_g36_eis_engine_page_and_non_regression', () => {
  const h = sandbox.__WTG1000_G36_HELPER__;
  assert.ok(h, '__WTG1000_G36_HELPER__ must be exposed');
  const num = (v) => ({ getValueAsNumber: () => v, getValueAsString: () => String(v) });
  const zone = (color, b, e) => ({ color, begin: num(b), end: num(e) });
  const makeGc = () => ({
    enginePage: [
      { gaugeType: 'Circular', configuration: { title: 'MAN', unit: 'IN', minimum: num(0), maximum: num(40), value1: num(25), style: {} } },
      { gaugeType: 'Circular', configuration: { title: '', unit: 'RPM', minimum: num(0), maximum: num(3000), value1: num(2400), style: {} } },
      { gaugeType: 'Horizontal', configuration: { title: 'FFLOW', unit: 'GPH', minimum: num(0), maximum: num(30), value1: num(12), graduationLength: 3, style: {} } },
      { gaugeType: 'Horizontal', configuration: { title: 'CHT', unit: '', minimum: num(100), maximum: num(500), value1: num(350), graduationLength: 50, style: {} } },
      { gaugeType: 'Horizontal', configuration: { title: 'OIL PRESS', unit: '', minimum: num(0), maximum: num(100), value1: num(50), style: {} } },
      { gaugeType: 'DoubleHorizontal', configuration: { title: 'ALT LOAD', unit: '', minimum: num(0), maximum: num(100), value1: num(20), value2: num(20), colorZones: [zone('green', 0, 90)], style: {} } },
      { gaugeType: 'DoubleHorizontal', configuration: { title: 'BUS VOLTS', unit: '', minimum: num(20), maximum: num(32), value1: num(28), value2: num(28), colorZones: [zone('green', 24, 30)], style: {} } },
      { gaugeType: 'DoubleHorizontal', configuration: { title: 'FUEL QTY', unit: 'GAL', minimum: num(0), maximum: num(40), value1: num(30), value2: num(30), graduationLength: 10, graduationHasText: true, style: {} } }
    ]
  });

  // C172 and Baron G58 untouched
  simvars['TITLE'] = 'Cessna Skyhawk G1000 Asobo';
  simvars['ATC MODEL'] = 'C172';
  simvars['NUMBER OF ENGINES'] = 1;
  const c172 = makeGc();
  assert.equal(h.applyBonanzaG36EisFixes({ airframeOptions: { gaugeConfig: c172 } }), false);
  assert.equal(c172.enginePage[0].gaugeType, 'Circular');
  simvars['TITLE'] = 'Beech Baron G58 Asobo';
  simvars['ATC MODEL'] = 'BE58';
  simvars['NUMBER OF ENGINES'] = 2;
  assert.equal(h.isBonanzaG36Airframe(), false);

  // G36 (MFD: column dispatch available)
  simvars['TITLE'] = 'Beechcraft Bonanza G36';
  simvars['ATC MODEL'] = 'BE36';
  simvars['NUMBER OF ENGINES'] = 1;
  sandbox.g1000nximfd.XMLGaugeColumn = class { onAfterRender() {} };
  const gc = makeGc();
  assert.equal(h.applyBonanzaG36EisFixes({ airframeOptions: { gaugeConfig: gc } }), true);
  const [man, rpm, ff, cht, oilp, alt, volts, fuel] = gc.enginePage;
  assert.equal(man.gaugeType, h.singleDialType);
  assert.equal(man.__wteDialOpts.min, 10);
  assert.equal(man.__wteDialOpts.max, 35);
  assert.equal(man.__wteDialOpts.title, 'MAN IN HG');
  assert.equal(rpm.gaugeType, h.singleDialType);
  assert.equal(rpm.__wteDialOpts.ticks.length, 8);
  assert.equal(ff.configuration.graduationLength, 3);
  assert.equal(ff.configuration.style.valuePos, 1);
  assert.equal(ff.configuration.style.valuePrecision, 1);
  assert.equal(ff.configuration.colorZones[0].begin.getValueAsNumber(), 3);
  assert.equal(ff.configuration.colorZones[1].begin.getValueAsNumber(), 27.4);
  assert.equal(cht.configuration.graduationLength, undefined);
  assert.equal(cht.configuration.cursorText1, '2');
  assert.equal(oilp.configuration.title, 'OIL PRES');
  // ALT LOAD / BUS VOLTS: values wrapped in a display lag (pointers eased, zones untouched)
  assert.equal(alt.configuration.colorZones.length, 1, 'ALT LOAD zones untouched');
  assert.equal(alt.configuration.value1.__wteSmoothed, true, 'ALT LOAD 1 smoothed');
  assert.equal(alt.configuration.value2.__wteSmoothed, true, 'ALT LOAD 2 smoothed');
  assert.equal(volts.configuration.value1.__wteSmoothed, true, 'BUS VOLTS 1 smoothed');
  assert.equal(alt.configuration.value1.getValueAsNumber(), 20, 'first reading exact');
  {
    let x = 20;
    const inner = { getValueAsNumber: () => x, getValueAsString: () => String(x) };
    const tmp = { gaugeType: 'DoubleHorizontal', configuration: { id: 'Piston_AltLoad', title: 'ALT LOAD', unit: '', value1: inner, value2: inner, style: {} } };
    h.applyBonanzaG36EisFixes({ airframeOptions: { gaugeConfig: { enginePage: [tmp] } } });
    const v = tmp.configuration.value1;
    assert.equal(v.getValueAsNumber(), 20);
    x = 80;                                   // instant step (alternator cut-in)
    const after = v.getValueAsNumber();
    assert.ok(after >= 20 && after < 80, 'step is eased, not instant (got ' + after + ')');
    assert.equal(h.applyBonanzaG36EisFixes({ airframeOptions: { gaugeConfig: { enginePage: [tmp] } } }) !== undefined, true);
    assert.equal(tmp.configuration.value1, v, 'not double-wrapped');
  }
  const vz = volts.configuration.colorZones.map(z => z.color + ':' + z.begin.getValueAsNumber() + '-' + z.end.getValueAsNumber());
  assert.equal(vz.join(','), 'yellow:10-24,green:24-30,yellow:30-33', 'Garmin bus volts bands');
  assert.equal(volts.configuration.maximum.getValueAsNumber(), 33);
  assert.equal(fuel.configuration.maximum.getValueAsNumber(), 37);
  assert.equal(fuel.configuration.endText, '37');
  assert.equal(fuel.configuration.graduationHasText, false);
  assert.equal(fuel.configuration.graduationLength, 37 / 8);
  assert.equal(fuel.__wteFuelQty, true);
  assert.equal(typeof fuel.__wteDecorate, 'function');

  // G36 / G58 display power: PFD from its own circuit, MFD from MFD + Avionics; panel.xml rule wins
  {
    const dp = sandbox.__WTG1000_DISPLAY_POWER__;
    assert.ok(dp, '__WTG1000_DISPLAY_POWER__ must be exposed');
    const set = (pfd, mfd, av, fallback) => {
      simvars["CIRCUIT ON:'PFD'_n"] = pfd; simvars["CIRCUIT ON:'MFD'_n"] = mfd;
      simvars["CIRCUIT ON:'Avionics'_n"] = av; simvars['CIRCUIT AVIONICS ON'] = fallback;
    };
    const pfdEl = {}, mfdEl = {};
    assert.equal(dp.apply(pfdEl, 'pfd'), true);
    assert.equal(dp.apply(mfdEl, 'mfd'), true);
    set(1, 1, 0, 0);                                   // batteries on, avionics master off
    assert.equal(pfdEl.electricalLogic.getValue(), 1, 'PFD on with the battery');
    assert.equal(mfdEl.electricalLogic.getValue(), 0, 'MFD off without the avionics master');
    set(1, 1, 1, 1);                                   // avionics master on
    assert.equal(mfdEl.electricalLogic.getValue(), 1, 'MFD on with the avionics master');
    set(0, 1, 1, 1);                                   // PFD circuit lost (breaker/bus)
    assert.equal(pfdEl.electricalLogic.getValue(), 0, 'PFD follows its own circuit');
    set(0, 0, 0, 1);                                   // aircraft without these circuit names
    assert.equal(pfdEl.electricalLogic.getValue(), 1, 'unknown names: stock fallback');
    assert.equal(mfdEl.electricalLogic.getValue(), 1, 'unknown names: stock fallback (MFD)');
    set(0, 0, 0, 0);
    assert.equal(pfdEl.electricalLogic.getValue(), 0, 'all off');
    const keep = { getValue: () => 1 }, panelEl = { electricalLogic: keep };
    assert.equal(dp.apply(panelEl, 'pfd'), false, 'panel.xml rule present: untouched');
    assert.equal(panelEl.electricalLogic, keep);
    assert.equal(dp.apply(pfdEl, 'pfd'), true, 're-apply is idempotent');
  }

  // MSFS 2020 G36: FFLOW gauge has an empty title (a stock text row above shows the number) -> no second readout
  const ff2020 = { airframeOptions: { gaugeConfig: { enginePage: [
    { gaugeType: 'Horizontal', configuration: { id: 'Piston_FFlowGauge', title: '', unit: '', minimum: num(0), maximum: num(30), value1: num(12), style: {} } }
  ] } } };
  assert.equal(h.applyBonanzaG36EisFixes(ff2020), true);
  const ff20 = ff2020.airframeOptions.gaugeConfig.enginePage[0];
  assert.equal(ff20.configuration.style.valuePos, undefined, 'no title-row readout when the title is empty (MSFS 2020)');
  assert.equal(ff20.configuration.graduationLength, 3, 'scale still applied');
  assert.equal(ff20.configuration.endText, '30');
  assert.equal(typeof ff20.__wteDecorate, 'function', 'leaning pointer still applied');

  // Stock panel.xml IDs win over titles
  assert.equal(h.wteG36GaugeRole({ gaugeType: 'Horizontal', configuration: { id: 'Piston_VoltsGauge', title: 'whatever' } }), 'volts');
  assert.equal(h.wteG36GaugeRole({ gaugeType: 'Circular', configuration: { id: 'MANIN_Gauge', title: 'MAN IN' } }), 'man');
  assert.equal(h.wteG36GaugeRole({ gaugeType: 'Cylinder', configuration: { id: 'WTE_G36_CHT', title: 'CHT' } }), null, 'Lean CHT bar graph is not the Engine CHT gauge');

  // Lean & System pages (stock G36 has neither): added on the MFD, ENDUR replaced by the H:MM formatter
  const g36Pages = { enginePage: [{}] };
  const parsedXml = {};
  assert.equal(h.ensureBonanzaG36EisLeanAndSystemPages({
    airframeOptions: { gaugeConfig: g36Pages },
    gaugeFactory: { _parseConfig: (el) => { parsedXml[el.tagName] = el.innerXml; return el.tagName === 'SystemPage'
      ? [{ gaugeType: 'Text', configuration: { class: 'wte_g36_endur', right: { content: 'stub' } } }]
      : [{ tag: el.tagName }]; } }
  }), true);
  assert.ok(parsedXml.LeanPage.includes('<Type>Cylinder</Type>') && parsedXml.LeanPage.includes('FFLOW GPH'));
  assert.ok(parsedXml.SystemPage.includes('L:WT1000_Fuel_GalRemaining') && parsedXml.SystemPage.includes('ALT LOAD %'));
  assert.equal(typeof g36Pages.systemPage[0].configuration.right.content.getValueAsString, 'function');
  assert.equal(h.wteG36FormatEndurance(74, 13.5), '5:28', 'Garmin graphic: 74.0 GAL / 13.5 GPH');
  assert.equal(h.wteG36FormatEndurance(10, 10), '1:00');
  assert.equal(h.wteG36FormatEndurance(74, 0), '--:--');
  // Pages already present (e.g. a mod's panel.xml): untouched
  const g36Full = { enginePage: [{}], leanPage: [1], systemPage: [2] };
  assert.equal(h.ensureBonanzaG36EisLeanAndSystemPages({ airframeOptions: { gaugeConfig: g36Full }, gaugeFactory: { _parseConfig: () => [{}] } }), false);

  // Fuel flow leaning pointer (Garmin table 7.2.1, pressure altitude)
  const near = (a, b) => Math.abs(a - b) < 0.01;
  let r = h.wteG36LeaningTarget(0, 2700, 27, false);
  assert.ok(r.show && r.mpc && near(r.target, 25.7), 'MPC at sea level');
  r = h.wteG36LeaningTarget(5000, 2500, 24, false);
  assert.ok(r.show && !r.mpc && near(r.target, 22.55), 'cruise climb at 5000 ft interpolates');
  r = h.wteG36LeaningTarget(5000, 2500, 22.0, true);
  assert.ok(r.show, 'stays shown when leaned to the cruise-climb target');
  r = h.wteG36LeaningTarget(8000, 2300, 14, true);
  assert.ok(!r.show, 'hidden in cruise');
  r = h.wteG36LeaningTarget(20000, 2700, 18, false);
  assert.ok(r.show && near(r.target, 17.9), 'clamped above 16000 ft');
  r = h.wteG36LeaningTarget(0, 0, 0, false);
  assert.ok(!r.show, 'hidden with the engine stopped');

  // Idempotent: a second pass changes nothing
  assert.equal(h.applyBonanzaG36EisFixes({ airframeOptions: { gaugeConfig: gc } }), false);
  assert.equal(man.gaugeType, h.singleDialType);
});

test('carenado_ct182t_vspeeds_eis_and_upstream_yielding_guards', () => {
  const h = sandbox.__WTG1000_EIS_HELPER__;
  const mkSet = (name, def, val) => ({ definition: { name, defaultValue: def }, value: val, set(v) { this.value = v; } });

  // C172 untouched
  simvars['TITLE'] = 'Cessna Skyhawk G1000 Asobo';
  simvars['ATC MODEL'] = 'C172';
  simvars['ATC TYPE'] = 'C172';
  simvars['NUMBER OF ENGINES'] = 1;
  assert.equal(h.isCarenadoCT182TAirframe(), false);

  // Carenado CT182T patches broken defaults 69/55/84/95 -> 76/55/58/80, preserves custom 77, clears stale 84
  simvars['TITLE'] = 'Carenado C182T G1000NXi';
  simvars['ATC MODEL'] = '$$:CT182T';
  simvars['ATC TYPE'] = 'CT182T';
  const defs = [{ name: 'glide', defaultValue: 69 }, { name: 'r', defaultValue: 55 }, { name: 'x', defaultValue: 84 }, { name: 'y', defaultValue: 95 }];
  const smap = {
    vSpeedDefaultValue_glide: mkSet('vSpeedDefaultValue_glide', 69, 69),
    vSpeedDefaultValue_r: mkSet('vSpeedDefaultValue_r', 55, 55),
    vSpeedDefaultValue_x: mkSet('vSpeedDefaultValue_x', 84, 84),
    vSpeedDefaultValue_y: mkSet('vSpeedDefaultValue_y', 95, 95),
    vSpeedUserValue_glide: mkSet('vSpeedUserValue_glide', -1, 77),
    vSpeedUserValue_x: mkSet('vSpeedUserValue_x', -1, 84)
  };
  assert.equal(h.applyCarenadoCT182TVSpeedDefaults({
    airframeOptions: { _vSpeedGroups: new Map([['', { vSpeedDefinitions: defs }]]) },
    vSpeedSettingManager: { vSpeedGroups: new Map([['', { vSpeedDefinitions: defs }]]), tryGetSetting: k => smap[k] || null }
  }), true);
  assert.deepEqual(defs.map(d => d.defaultValue), [76, 55, 58, 80]);
  assert.equal(smap.vSpeedUserValue_glide.value, 77);
  assert.equal(smap.vSpeedUserValue_x.value, -1);

  // Upstream-yielding guard: if future Carenado update changes defaults away from 69/84/95, yield cleanly
  const fixedDefs = [{ name: 'glide', defaultValue: 75 }, { name: 'r', defaultValue: 55 }, { name: 'x', defaultValue: 64 }, { name: 'y', defaultValue: 84 }];
  assert.equal(h.applyCarenadoCT182TVSpeedDefaults({
    airframeOptions: { _vSpeedGroups: new Map([['', { vSpeedDefinitions: fixedDefs }]]) }
  }), false);
  assert.equal(fixedDefs[0].defaultValue, 75);
});

test('issues_4_6_8_com_tx_facility_label_and_no_double_highlight_css', () => {
  const com = sandbox.__WTG1000_COM_HELPER__;
  assert.ok(com, '__WTG1000_COM_HELPER__ must be exposed');
  simvars['COM ACTIVE FREQUENCY:1'] = 120.200;
  simvars['COM ACTIVE FREQ IDENT:1'] = 'KPAE';
  simvars['COM ACTIVE FREQ TYPE:1'] = 'TWR';
  assert.equal(com.formatComFacilityLabel(1), 'KPAE TOWER');
  simvars['COM ACTIVE FREQUENCY:1'] = 121.500;
  simvars['COM ACTIVE FREQ IDENT:1'] = 'COM';
  simvars['COM ACTIVE FREQ TYPE:1'] = 'ACTIVE';
  assert.equal(com.formatComFacilityLabel(1), 'EMERGENCY');

  // Verify no static background-color: cyan override on .highlight-select (Issue #8)
  const allCss = headChildren.map(el => el.textContent || '').join('\n');
  assert.equal(/\.highlight-select[^{]*\{[^}]*background-color\s*:\s*cyan/i.test(allCss), false);
});

if (process.exitCode) {
  console.error('CI VALIDATION FAILED');
  process.exit(process.exitCode);
}
console.log(`ALL ${passed.length}/${passed.length} CI VALIDATION CHECKS PASSED!`);
