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

class MockNavProcessor {
  constructor(publisher) {
    this.publisher = publisher;
    this.cdiSourceIdx = 0;
    this.navSources = [
      { srcId: { type: 0, index: 1 }, _signal: 0, _valid: false, toFrom: 0, obs: 0, hasLocalizer: false, hasGlideslope: false, glideslopeAngle: 0 },
      { srcId: { type: 0, index: 2 }, _signal: 256, _valid: true, toFrom: 1, obs: 180, hasLocalizer: false, hasGlideslope: false, glideslopeAngle: 0 },
      { srcId: { type: 1, index: 1 }, _signal: 256, _valid: true, toFrom: 1, obs: 0, hasLocalizer: false, hasGlideslope: false, glideslopeAngle: 0 }
    ];
  }
  switchCdiSrc(idx) {
    this.cdiSourceIdx = idx;
    const src = this.navSources[idx];
    // Reproduces stock msfssdk bugs: skips toFrom=0 and obs=0 as falsy!
    if (src.obs) this.publisher.publishObsHeading(src.obs, src.srcId);
    if (src.toFrom) this.publisher.publishToFrom(src.toFrom, src.srcId);
  }
  initCdi() {}
  onLocalizerCourse(course, source) {
    for (const ns of this.navSources) {
      if (ns.srcId == source && ns.hasLocalizer && course !== null) {
        this.publisher.publishLocalizer({ isValid: true, course, source }, source);
      }
    }
  }
  onGlideslopeDeviation(dev, source) {
    for (const ns of this.navSources) {
      if (ns.srcId == source && dev !== null && ns.glideslopeAngle) {
        this.publisher.publishGlideslope({ isValid: ns.hasGlideslope, deviation: dev, gsAngle: ns.glideslopeAngle, source }, source);
      }
    }
  }
}

class MockNavIndicatorController {
  constructor(bus) {
    this.bus = bus;
    this.activeSourceIndex = 0;
    this.navStates = [
      { source: { type: 0, index: 1 }, isLocalizer: true, toFrom: 1, hasLocalizer: true, hasGlideslope: true, deviation: 0, gsDeviation: null },
      { source: { type: 0, index: 2 }, isLocalizer: false, toFrom: 0, hasLocalizer: false, hasGlideslope: false, deviation: 0, gsDeviation: null },
      { source: { type: 1, index: 1 }, isLocalizer: false, toFrom: 1, hasLocalizer: false, hasGlideslope: false, deviation: 0, gsDeviation: null }
    ];
    let noStrVal = '';
    this.vdiUpdates = 0;
    this.vdiDevUpdates = 0;
    this.displayUpdates = 0;
    this.vdi = {
      noStr: { get: () => noStrVal, set: (v) => { noStrVal = v; } },
      updateSourceSensitivity: () => {
        this.vdiUpdates++;
        const st = this.navStates[this.activeSourceIndex];
        noStrVal = (st && st.source.type === 0 && st.isLocalizer && !st.hasGlideslope) ? 'NO' : '';
      },
      updateDeviation: () => { this.vdiDevUpdates++; }
    };
  }
  updateSensitivity() {}
  updateComponentsDisplay() { this.displayUpdates++; this.updateComponentsData(); }
  updateComponentsData() {}
  updateVNavDisplayMode() { this.vdi.updateSourceSensitivity(); }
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
    NavProcessor: MockNavProcessor,
    NavSourceType: { Nav: 0, Gps: 1, Adf: 2 },
    SimVarValueType: { Feet: 'feet', Number: 'number', MHz: 'MHz', Bool: 'bool' },
    MathUtils: { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) },
    FlightPlanSegmentType: { Origin: 0, Departure: 1, Enroute: 2, Arrival: 3, Approach: 4, Destination: 5 },
    LegType: { IF: 1, TF: 2, CF: 3, DF: 4, CA: 5, VA: 6, FA: 7, HA: 18, HF: 19, HM: 20, Discontinuity: 21, ThruDiscontinuity: 22 },
    LegDefinitionFlags: { None: 0, DirectTo: 1, MissedApproach: 2 },
    AltitudeRestrictionType: { Unused: 0, At: 1, AtOrAbove: 2, AtOrBelow: 3, Between: 4 },
    UnitType: { METER: { convertTo: (m) => m * 3.280839895 }, FOOT: {} }
  },
  garminsdk: {
    NavIndicatorController: MockNavIndicatorController
  },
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
  // System page text and layout per the G58 NXi manual (Figure 3-3)
  {
    const sx = g58_2024.systemPage[0].xml;
    for (const t of ['<Center>System</Center>', '<Center>Oil</Center>', '<Center>\u00B0C</Center>', '<Center>PSI</Center>', '<Center>Fuel CALC</Center>',
                     '<Left>GAL REM</Left>', '<Left>GAL Used</Left>', '<Center>Electrical</Center>', '<Center>ALT Load %</Center>', '<Center>Bus Volts</Center>']) {
      assert.ok(sx.includes(t), 'Baron System page has ' + t);
    }
    assert.ok(!/Endur|Range NM|FFlow GPH/i.test(sx), 'Baron System page has no ENDUR / Range / FFLOW rows (not in the NXi figure)');
  }
  // Engine page titles per the G58 NXi manual (Figure 3-2)
  {
    const ap = h.wteApplyBaronEisTitle;
    assert.equal(typeof ap, 'function');
    const mk = (id, title, unit) => ({ id, title, unit, minimum: { getValueAsNumber: () => 0 }, maximum: { getValueAsNumber: () => 100 }, colorZones: [] });
    const op = mk('Piston_OilPressGauge', 'OIL PRESS', ''); ap(op); assert.equal(op.title, 'Oil PRES');
    const ot = mk('X', 'OIL TEMP', ''); ap(ot); assert.equal(ot.title, 'Oil TEMP');
    const fq = mk('Piston_FuelGauge', 'FUEL QTY', 'GAL'); ap(fq); assert.equal(fq.title, 'Fuel QTY GAL'); assert.equal(fq.unit, '');
    const al = mk('X', 'ALT LOAD', ''); ap(al); assert.equal(al.title, 'ALT Load');
    assert.equal(al.maximum.getValueAsNumber(), 110);
    assert.equal(al.colorZones.map(z => z.color + ':' + z.begin.getValueAsNumber() + '-' + z.end.getValueAsNumber()).join(','), 'green:0-100,yellow:100-110');
    simvars['ELECTRICAL GENERATOR AMPS:1'] = 45; simvars['ELECTRICAL GENERATOR AMPS:2'] = 62;
    assert.equal(al.value1.getValueAsNumber(), 45, 'L ALT Load = generator 1 amps (100 A rating)');
    assert.equal(al.value2.getValueAsNumber(), 62, 'R ALT Load = generator 2 amps');
    assert.ok(al.value1.__wteSmoothed && al.value2.__wteSmoothed, 'ALT Load pointers are smoothed');
    { const realNow = Date.now; let now = realNow(); Date.now = () => now;
      try { al.value1.getValueAsNumber(); simvars['ELECTRICAL GENERATOR AMPS:1'] = 0; now += 400;
            const v = al.value1.getValueAsNumber(); assert.ok(v > 15 && v < 18, 'one tau after a step: ~63 % of the way (' + v + ')');
            now += 1500; assert.ok(al.value1.getValueAsNumber() < 1, 'settled within ~2 s'); }
      finally { Date.now = realNow; simvars['ELECTRICAL GENERATOR AMPS:1'] = 45; } }
    delete simvars['ELECTRICAL GENERATOR AMPS:1']; delete simvars['ELECTRICAL GENERATOR AMPS:2'];
    ap(al); assert.equal(al.title, 'ALT Load', 'idempotent');
    const cht = mk('X', 'CHT', ''); ap(cht); assert.equal(cht.title, 'CHT', 'other gauges untouched');
  }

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

test('cas_g36_g58_check_gear_removed_fuel_imbal_added', () => {
  const c = sandbox.__WTG1000_CAS_HELPER__;
  assert.ok(c, '__WTG1000_CAS_HELPER__ must be exposed');
  // Hysteresis
  assert.equal(c.wteFuelImbalStep(false, 9, 10), false);
  assert.equal(c.wteFuelImbalStep(false, -11, 10), true, 'either side');
  assert.equal(c.wteFuelImbalStep(true, 9, 10), true, 'stays on inside the hysteresis band');
  assert.equal(c.wteFuelImbalStep(true, 7.5, 10), false, 'clears below threshold - 2');
  // List edit
  class Ann { constructor(type, text, condition, suffix, uuid) { this.type = type; this.text = text; this.condition = condition; this.suffix = suffix; this.uuid = uuid; } }
  const list = [new Ann(1, 'CHECK GEAR', {}), new Ann(1, 'BUS1 VOLT LO', {}), new Ann(0, 'GEAR UP', {})];
  const r = c.wteApplyCasFixesToList(list, 'g36', Ann, 2, 0);
  assert.equal([r.removed, r.added].join(), '2,2');
  assert.equal(list.map(a => a.text).join(','), 'GEAR UP,BUS1 VOLT LO,FUEL IMBAL', "G36: Asobo's CHECK GEAR and GEAR UP replaced by our GEAR UP (Garmin CRG name); FUEL IMBAL appended");
  const gear = list[0];
  assert.equal([gear.type, gear.uuid].join(), '0,wte-check-gear', 'GEAR UP is a warning (repeating chime)');
  const l58 = [new Ann(1, 'CHECK GEAR', {}), new Ann(0, 'GEAR UP', {})];
  c.wteApplyCasFixesToList(l58, 'g58', Ann, 2, 0);
  assert.equal(l58.map(a => a.text).join(','), 'CHECK GEAR,GEAR UP,FUEL IMBAL', 'G58 unchanged: our CHECK GEAR replaces Asobo\'s, other texts kept');
  simvars['SIM ON GROUND'] = 0; simvars['GEAR HANDLE POSITION'] = 0; simvars['GENERAL ENG THROTTLE LEVER POSITION:1'] = 10;
  assert.equal(typeof gear.condition.getValueAsNumber(), 'number', 'driven by the gear horn logic');
  const imbal = list[2];
  assert.equal(imbal.type, 2, 'advisory');
  simvars['FUEL LEFT QUANTITY'] = 30; simvars['FUEL RIGHT QUANTITY'] = 18;
  assert.equal(imbal.condition.getValueAsNumber(), 1, 'G36: 12 gal apart > 10');
  simvars['FUEL RIGHT QUANTITY'] = 21;
  assert.equal(imbal.condition.getValueAsNumber(), 1, '9 gal: still on (hysteresis)');
  simvars['FUEL RIGHT QUANTITY'] = 23;
  assert.equal(imbal.condition.getValueAsNumber(), 0, '7 gal: off');
  const r2 = c.wteApplyCasFixesToList(list, 'g36', Ann, 2, 0);
  assert.equal([r2.removed, r2.added].join(), '0,0', 'idempotent; our GEAR UP and an existing FUEL IMBAL are kept');
  assert.equal(JSON.stringify(c.wteApplyCasFixesToList([new Ann(1, 'CHECK GEAR', {})], null, Ann, 2)), '{"removed":0,"added":0}', 'other aircraft untouched');
  simvars['FUEL LEFT QUANTITY'] = 0; simvars['FUEL RIGHT QUANTITY'] = 0;
});

test('gear_horn_rule_and_one_shot_voice_alerts', () => {
  const c = sandbox.__WTG1000_CAS_HELPER__;
  const H = (o) => c.wteGearHornActive(Object.assign({ onGround: false, handleDown: false, gear: [0, 0, 0], throttles: [50, 50], flapsIndex: 0 }, o), c.gearAlert.g58);
  const H36 = (o) => c.wteGearHornActive(Object.assign({ onGround: false, handleDown: false, gear: [0, 0, 0], throttles: [5], maps: [20], flapsIndex: 0 }, o), c.gearAlert.g36);
  assert.equal(H36({}), false, 'G36: 20 inHg, throttle position ignored: quiet');
  assert.equal(H36({ maps: [11.5] }), true, 'G36: below 12 inHg (Garmin CRG)');
  assert.equal(H36({ flapsIndex: 2 }), true, 'G36: flaps down');
  assert.equal(H36({ maps: [11], handleDown: true, gear: [100, 100, 100] }), false, 'G36: down and locked: quiet');
  assert.equal(H({}), false, 'gear up, cruise power, clean: quiet');
  assert.equal(H({ throttles: [50, 15] }), true, 'one throttle below 20 %');
  assert.equal(H({ flapsIndex: 2 }), true, 'flaps beyond approach');
  assert.equal(H({ flapsIndex: 1 }), false, 'approach flaps alone: quiet');
  assert.equal(H({ throttles: [10, 10], handleDown: true, gear: [100, 100, 100] }), false, 'down and locked: quiet');
  assert.equal(H({ throttles: [10, 10], handleDown: true, gear: [100, 60, 100] }), true, 'handle down, gear in transit');
  assert.equal(H({ onGround: true, throttles: [0, 0] }), false, 'on the ground: quiet');
  // list edit: replace an existing horn's condition, or add one
  class W { constructor(type, condition, s, l, soundId, once) { this.type = type; this.condition = condition; this.soundId = soundId; this.once = once; } }
  const stockCond = { getValue: () => 0 };
  const list = [new W(3, stockCond, undefined, undefined, 'aural_landing_gear', false)];
  assert.equal(c.wteApplyGearHornToList(list, 'g58', W, 3), 'replaced');
  assert.notEqual(list[0].condition, stockCond, 'condition replaced');
  assert.equal(list[0].soundId, 'aural_landing_gear', 'horn sound unchanged until a real horn audio is found');
  assert.equal(c.wteApplyGearHornToList(list, 'g58', W, 3), '', 'idempotent');
  const empty = [];
  assert.equal(c.wteApplyGearHornToList(empty, 'g36', W, 3), 'added');
  assert.equal(empty[0].soundId, 'aural_landing_gear');
  assert.equal(c.wteApplyGearHornToList([], null, W, 3), '', 'other aircraft untouched');
  // one-shot voice alert: the immediate stop is dropped
  const v = sandbox.__WTG1000_VOICE_ONCE__;
  class WM {
    constructor(warnings, soundCb) { this.warnings = warnings; this.soundCb = soundCb; }
    handleWarning(i, active) { const w = this.warnings[i]; if (active) { this.soundCb(w, true); if (w.once) this.handleWarning(i, 0); } else { this.soundCb(w, false); } }
  }
  assert.equal(v.install(WM), true);
  const calls = [];
  const m = new WM([{ soundId: 'aural_taws_system_test_ok', once: true }, { soundId: 'aural_pull_up', once: false }], (w, a) => calls.push(w.soundId + ':' + a));
  const pubs = [];
  v.setBus({ getPublisher: () => ({ pub: (topic, id) => pubs.push(topic + ':' + id) }) });
  const timers = []; const realST = sandbox.setTimeout; sandbox.setTimeout = (fn, ms) => { timers.push([fn, ms]); return 0; };
  try { m.handleWarning(0, 1); m.handleWarning(1, 1); m.handleWarning(1, 0); } finally { sandbox.setTimeout = realST; }
  assert.equal(timers.length, 1, 'one stop scheduled');
  assert.ok(timers[0][1] <= 500, 'stopped quickly (finishes its current pass)');
  timers[0][0]();
  assert.equal(pubs.slice(-1)[0], 'sound_server_stop:aural_taws_system_test_ok', 'then stopped');
  pubs.pop();
  assert.equal(pubs.join(), 'sound_server_start_sound:aural_taws_system_test_ok', 'one-shot started (stop follows shortly)');
  assert.equal(calls.join(), 'aural_pull_up:true,aural_pull_up:false', 'one-shot never started as a loop; others unchanged');
  assert.equal(v.install(WM), true, 'idempotent');
});

test('lean_assist_peak_never_positive', () => {
  const L = sandbox.__WTG1000_LEAN_PEAK__;
  assert.ok(L, '__WTG1000_LEAN_PEAK__ must be exposed');
  const run = (vals) => { let s = null; const out = []; for (const v of vals) { s = L.step(s, v); out.push(s.peak ? v - s.peak : 0); } return out; };
  // Leaning from rich: EGT rises, a 3-degree wobble, keeps rising to 1325, then falls past peak.
  const d = run([1200, 1240, 1237, 1270, 1300, 1325, 1324, 1322, 1318, 1305, 1290]);
  assert.ok(d.every(x => x <= 0), 'delta never positive: ' + d.join(','));
  assert.equal(d[d.length - 1], 1290 - 1325, 'delta from the true peak');
  assert.equal(d[2], 0, 'a small wobble does not latch a peak');
  // A false early peak (big dip) is corrected when EGT climbs past it.
  const e = run([1100, 1040, 1150, 1225]);
  assert.ok(e.every(x => x <= 0), 'false peak moves up: ' + e.join(','));
  assert.equal(e[3], 0);
  // Patch wraps updateValue and feeds WT the peak; WT's own latch never fires.
  class FakeSet { constructor() { this.leanAssist = true; this.props = { style: { peakTemps: true }, peakDeltaSubject: { set: (v) => { this.delta = v; } } }; this.leaningPeak = 0; this.leaningPriorTemp = 0; }
    updateValue(value) { if (this.leanAssist && this.props.style.peakTemps) { if (this.leaningPeak == 0) { if (this.leaningPriorTemp > value) this.leaningPeak = this.leaningPriorTemp; else this.leaningPriorTemp = value; } else this.props.peakDeltaSubject.set(value - this.leaningPeak); } } }
  assert.equal(L.install(FakeSet), true);
  const f = new FakeSet();
  for (const v of [1100, 1040, 1150, 1225, 1230, 1210]) f.updateValue(v);
  assert.equal(f.delta, -20, 'WT shows value - running peak');
});

test('fuel_totalizer_ground_sync', () => {
  const F = sandbox.__WTG1000_FUEL_SYNC__;
  assert.ok(F, '__WTG1000_FUEL_SYNC__ must be exposed');
  let r = F.step(null, true, false, 166, 94, 0);
  assert.equal(r.set, null, 'waits for the tanks to be steady');
  r = F.step(r.state, true, false, 166, 94, 1);
  r = F.step(r.state, true, false, 166, 94, 3.5);
  assert.equal(r.set, 166, 'on the ground, engines off, steady 3 s, 72 gal apart: GAL REM set to the tanks');
  let s = F.step(r.state, true, false, 150, 166, 4);
  assert.equal(s.set, null, 'an EFB change restarts the steady timer');
  s = F.step(s.state, true, false, 150, 166, 7.5);
  assert.equal(s.set, 150, 'then syncs to the new load');
  assert.equal(F.step(s.state, true, false, 150, 150.3, 20).set, null, 'within tolerance: nothing');
  assert.equal(F.step(s.state, true, true, 150, 94, 20).set, null, 'an engine running: totalizer untouched');
  assert.equal(F.step(s.state, false, false, 150, 94, 20).set, null, 'airborne: untouched');
});

test('taws_dont_sink_departure_only', () => {
  const t = sandbox.__WTG1000_TAWS_HELPER__;
  assert.ok(t, '__WTG1000_TAWS_HELPER__ must be exposed');
  // Phase state machine
  let s = t.wteNcrPhaseStep(undefined, true, 0, 0);
  assert.deepEqual([s.sawGround, s.done], [true, false], 'on ground: armed');
  s = t.wteNcrPhaseStep(s, false, 400, 0.8);
  assert.equal(s.done, false, 'climb-out below 700 ft within 2 NM: stock alert active');
  s = t.wteNcrPhaseStep(s, false, 750, 1.5);
  assert.equal(s.done, true, 'above 700 ft AGL: departure over');
  s = t.wteNcrPhaseStep(s, false, 400, 1.0);
  assert.equal(s.done, true, 'back low near the origin (approach): still over');
  s = t.wteNcrPhaseStep(s, true, 0, 0);
  assert.equal(s.done, false, 'landing re-arms for the next takeoff');
  assert.equal(t.wteNcrPhaseStep({ sawGround: true, done: false }, false, 500, 2.5).done, true, 'beyond 2 NM: over');
  assert.equal(t.wteNcrPhaseStep(undefined, false, 400, 0.5).done, true, 'in-air start: never a departure');
  // Prototype patch on a stand-in for Asobo's DistanceFromOriginXMLElement
  class FakeDist { getValue() { return 1.2; } }
  assert.equal(t.installTawsDontSinkTakeoffOnly(FakeDist), true);
  const el = new FakeDist();
  simvars['SIM ON GROUND'] = 1; simvars['PLANE ALT ABOVE GROUND'] = 0;
  assert.equal(el.getValue(), 1.2);
  simvars['SIM ON GROUND'] = 0; simvars['PLANE ALT ABOVE GROUND'] = 300;
  assert.equal(el.getValue(), 1.2, 'climb-out: real distance (alert can fire)');
  simvars['PLANE ALT ABOVE GROUND'] = 1200;
  assert.ok(el.getValue() > 2, 'after 700 ft: reported far, alert off');
  simvars['PLANE ALT ABOVE GROUND'] = 300;
  assert.ok(el.getValue() > 2, 'on final at 300 ft: alert stays off');
  assert.equal(t.installTawsDontSinkTakeoffOnly(FakeDist), true, 'idempotent');
  simvars['SIM ON GROUND'] = 0; simvars['PLANE ALT ABOVE GROUND'] = 0;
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
  assert.equal(cht.configuration.cursorText1, '1');
  assert.equal(oilp.configuration.title, 'Oil PRES');
  // NXi-manual title case
  assert.equal(alt.configuration.title, 'ALT Load');
  assert.equal(volts.configuration.title, 'Bus Volts');
  assert.equal(fuel.configuration.title, 'Fuel QTY GAL');
  assert.equal(fuel.configuration.unit, '', 'GAL is in the title, not repeated as the unit');
  {
    const L = num(11), R = num(22);
    const fq = { gaugeType: 'DoubleHorizontal', configuration: { id: 'Piston_FuelGauge', title: 'FUEL QTY', unit: 'GAL', cursorText1: 'R', cursorText2: 'L', value1: R, value2: L, minimum: num(0), maximum: num(40), style: {} } };
    h.applyBonanzaG36EisFixes({ airframeOptions: { gaugeConfig: { enginePage: [fq] } } });
    assert.equal(fq.configuration.cursorText1, 'L', 'L pointer on top (Garmin)');
    assert.equal(fq.configuration.value1, L);
    assert.equal(fq.configuration.value2, R);
    h.applyBonanzaG36EisFixes({ airframeOptions: { gaugeConfig: { enginePage: [fq] } } });
    assert.equal(fq.configuration.value1, L, 'swap is idempotent');
  }
  assert.equal(h.wteG36GaugeRole({ gaugeType: 'Horizontal', configuration: { title: 'OIL TEMP', unit: '' } }), 'oiltemp');
  assert.equal(h.wteG36GaugeRole({ gaugeType: 'Horizontal', configuration: { id: 'Piston_OilTempGauge', title: 'x' } }), 'oiltemp');
  assert.equal(h.wteG36GaugeRole({ gaugeType: 'Horizontal', configuration: { title: 'Oil Temp', unit: '' } }), 'oiltemp', 'role match ignores case (idempotent)');
  // ALT LOAD / BUS VOLTS: values wrapped in a display lag (pointers eased, zones untouched)
  assert.equal(alt.configuration.maximum.getValueAsNumber(), 110, 'ALT LOAD bar ends at 110 %');
  assert.equal(alt.configuration.colorZones.map(z => z.color + ':' + z.begin.getValueAsNumber() + '-' + z.end.getValueAsNumber()).join(','), 'green:0-100,yellow:100-110');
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

  // G36 / G58 display power: PFD from its own circuit, MFD from the avionics master; panel.xml rule wins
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
    set(1, 1, 1, 0);                                   // Baron: "Avionics" circuit live with the battery alone
    assert.equal(mfdEl.electricalLogic.getValue(), 0, 'MFD follows the avionics master, not the Avionics circuit');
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
  assert.ok(parsedXml.SystemPage.includes('L:WT1000_Fuel_GalRemaining') && parsedXml.SystemPage.includes('ALT Load %'));
  assert.ok(parsedXml.SystemPage.includes('ELECTRICAL GENERATOR AMPS:1') && parsedXml.SystemPage.includes('ELECTRICAL GENERATOR AMPS:2'), 'ALT Load = alternator output');
  assert.ok(parsedXml.SystemPage.includes('ELECTRICAL BUS VOLTAGE:2') && parsedXml.SystemPage.includes('ELECTRICAL BUS VOLTAGE:3'), 'Bus Volts = L/R alternator buses');
  assert.ok(!parsedXml.SystemPage.includes('ELECTRICAL BUS AMPS'), 'no bus-load simvars');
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

test('alt_outer_knob_approach_stops_down_only_and_1000s_up', () => {
  // Attach mock active approach on document.querySelector('wtg1000-mfd')
  const ftToM = (ft) => ft / 3.280839895;
  const apprSeg = {
    segmentType: sandbox.msfssdk.FlightPlanSegmentType.Approach,
    legs: [
      { leg: { type: 2, altDesc: 2, altitude1: ftToM(2600) }, flags: 0, name: 'IAF01' },
      { leg: { type: 2, altDesc: 2, altitude1: ftToM(2300) }, flags: 0, name: 'IF001' },
      { leg: { type: 2, altDesc: 2, altitude1: ftToM(1800) }, flags: 0, name: 'FAF01' },
      { leg: { type: 2, altDesc: 2, altitude1: ftToM(1140) }, flags: 0, name: 'SDN01' },
      { leg: { type: 2, altDesc: 2, altitude1: ftToM(3000) }, flags: 2, name: 'MAPR1' }
    ]
  };
  const mockFms = {
    approachDetails: { isLoaded: true, isActive: true },
    hasPrimaryFlightPlan: () => true,
    getPrimaryFlightPlan: () => ({
      activeLateralLeg: 0,
      length: 5,
      segmentsOfType: (t) => (t === sandbox.msfssdk.FlightPlanSegmentType.Approach ? [apprSeg] : [])
    })
  };
  const origQs = sandbox.document.querySelector;
  sandbox.document.querySelector = (sel) => (sel === 'wtg1000-mfd' ? { fms: mockFms } : origQs(sel));
  try {
    const mgr = new MockAltitudeSelectManager();
    mgr.minValue = -1000;
    mgr.maxValue = 50000;
    mgr.incrSmall = 100;
    mgr.incrLarge = 1000;
    mgr.lockAltToStepOnIncr = true;
    mgr.altitudeHoldSlotSimVar = 'AUTOPILOT ALTITUDE LOCK VAR:1';
    mgr.isInitialized = true;
    mgr.stops = { length: 0, peek: () => undefined };

    simvars['L:WT_MINIMUMS_MODE'] = 1; // BARO
    simvars['DECISION ALTITUDE MSL'] = 780;

    // Scrolling DOWN (CCW) on outer knob snaps to approach stepdowns, 1000s, and BARO minimums
    simvars['AUTOPILOT ALTITUDE LOCK VAR:1'] = 4000;
    const ccw = [];
    for (let i = 0; i < 9; i++) {
      mgr.changeSelectedAltitude(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], -1, true);
      ccw.push(simvars['AUTOPILOT ALTITUDE LOCK VAR:1']);
    }
    assert.deepEqual(ccw, [3000, 2600, 2300, 2000, 1800, 1140, 1000, 780, 0]);

    // Scrolling UP (CW) on outer knob from 780 MDA skips all approach stops and snaps cleanly to 1000s
    simvars['AUTOPILOT ALTITUDE LOCK VAR:1'] = 780;
    const cwFromMin = [];
    for (let i = 0; i < 4; i++) {
      mgr.changeSelectedAltitude(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 1, true);
      cwFromMin.push(simvars['AUTOPILOT ALTITUDE LOCK VAR:1']);
    }
    assert.deepEqual(cwFromMin, [1000, 2000, 3000, 4000]);

    // Scrolling UP (CW) on outer knob from a non-1000 approach stepdown (2300) snaps to 3000 -> 4000
    simvars['AUTOPILOT ALTITUDE LOCK VAR:1'] = 2300;
    const cwFromStep = [];
    for (let i = 0; i < 2; i++) {
      mgr.changeSelectedAltitude(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 1, true);
      cwFromStep.push(simvars['AUTOPILOT ALTITUDE LOCK VAR:1']);
    }
    assert.deepEqual(cwFromStep, [3000, 4000]);

    // Inner (100-ft) knob still stops at BARO minimums in BOTH directions (700 -> 780 -> 800)
    simvars['AUTOPILOT ALTITUDE LOCK VAR:1'] = 700;
    mgr.changeSelectedAltitude(700, 1, false);
    assert.equal(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 780);
    mgr.changeSelectedAltitude(780, 1, false);
    assert.equal(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 800);
  } finally {
    sandbox.document.querySelector = origQs;
    simvars['L:WT_MINIMUMS_MODE'] = 0;
    simvars['DECISION ALTITUDE MSL'] = 0;
  }
});

test('map_zoom_focus_guard_prevents_mfd_range_clobber', () => {
  const guard = sandbox.__WTG1000_MAP_ZOOM_GUARD__;
  assert.ok(guard && typeof guard.installMapRangeFocusGuard === 'function', '__WTG1000_MAP_ZOOM_GUARD__ must be exposed');

  const userSetting = { value: 12 }; // e.g. NavMap zoomed to 10 NM
  let localRange = 12;

  class MockMapRangeController {
    setRangeIndex(index, bypassUserSetting = false) {
      if (!bypassUserSetting) userSetting.value = index;
      localRange = index;
      return index;
    }
  }
  class MockMapFlightPlanFocusRTRController {
    constructor(rangeCtrl) {
      this._active = false;
      this.isFocusActive = { get: () => this._active };
      this.isRangeTargetUpdatePending = false;
      this.context = { getController: () => rangeCtrl };
    }
    onIsFocusActiveChanged() {}
    onMapProjectionChanged() { this.isRangeTargetUpdatePending = true; }
    onBeforeUpdated() {
      if (!this.isRangeTargetUpdatePending) return;
      this.updateRangeTargetFromFocus();
      this.isRangeTargetUpdatePending = false;
    }
    updateRangeTargetFromFocus() {
      // Stock garminsdk.js omits bypassUserSetting = true!
      this.context.getController('range').setRangeIndex(19);
    }
  }

  // Use real MSFS global `window.garminsdk` (not msfsGarminsdk!) so CI catches global-name mismatches
  sandbox.garminsdk = Object.assign(sandbox.garminsdk || {}, {
    GarminMapKeys: { Range: 'range' },
    MapRangeController: MockMapRangeController,
    MapFlightPlanFocusRTRController: MockMapFlightPlanFocusRTRController
  });

  assert.equal(guard.installMapRangeFocusGuard(), true);

  const rangeCtrl = new MockMapRangeController();
  const focusCtrl = new MockMapFlightPlanFocusRTRController(rangeCtrl);

  // 1) Projection change while unfocused must NOT schedule or run auto-zoom
  focusCtrl.onMapProjectionChanged(null, 1);
  assert.equal(focusCtrl.isRangeTargetUpdatePending, false);
  focusCtrl.onBeforeUpdated();
  assert.equal(userSetting.value, 12, 'NavMap range setting must stay untouched when unfocused');

  // 2) Pending update cleared when focus deactivates (prevents race on FPLPage close / CRSR off)
  focusCtrl._active = true;
  focusCtrl.isRangeTargetUpdatePending = true;
  focusCtrl._active = false;
  focusCtrl.onIsFocusActiveChanged(false);
  assert.equal(focusCtrl.isRangeTargetUpdatePending, false);
  focusCtrl.onBeforeUpdated();
  assert.equal(userSetting.value, 12, 'Deactivated focus must never clobber NavMap range setting');

  // 3) Active focus auto-zoom updates local FPL map range WITHOUT overwriting mapMfdRangeIndex user setting
  focusCtrl._active = true;
  focusCtrl.isRangeTargetUpdatePending = true;
  focusCtrl.onBeforeUpdated();
  assert.equal(localRange, 19, 'Local FPL focus map still auto-zooms when active');
  assert.equal(userSetting.value, 12, 'Global mapMfdRangeIndex user setting must remain 12');

  // 4) Manual user zoom (outside focus auto-range) still updates mapMfdRangeIndex normally
  rangeCtrl.setRangeIndex(10);
  assert.equal(userSetting.value, 10);
});

test('audit_v229_deep_fixes_regression_guard', () => {
  // 1) Aircraft detection matches underscore-delimited TT:ATCCOM.AC_MODEL_BE58/BE36 and rejects non-G36 Bonanzas
  const eisH = sandbox.__WTG1000_EIS_HELPER__;
  const g36H = sandbox.__WTG1000_G36_HELPER__;
  assert.ok(eisH && g36H);
  simvars['TITLE'] = 'Custom Livery N5800';
  simvars['ATC MODEL'] = 'TT:ATCCOM.AC_MODEL_BE58.0.text';
  simvars['ATC TYPE'] = 'BEECH';
  simvars['NUMBER OF ENGINES'] = 2;
  assert.equal(eisH.isBaronG58Airframe(), true, 'AC_MODEL_BE58 must match custom Baron G58 livery');
  assert.equal(g36H.isBonanzaG36Airframe(), false, 'Baron must not match G36');

  simvars['NUMBER OF ENGINES'] = 1;
  simvars['TITLE'] = 'Custom Livery N36AB';
  simvars['ATC MODEL'] = 'TT:ATCCOM.AC_MODEL_BE36.0.text';
  assert.equal(g36H.isBonanzaG36Airframe(), true, 'AC_MODEL_BE36 must match custom Bonanza G36 livery');

  simvars['TITLE'] = 'Beechcraft V35 Bonanza';
  simvars['ATC MODEL'] = 'BE35';
  assert.equal(g36H.isBonanzaG36Airframe(), false, 'V35 Bonanza must NOT match G36');

  simvars['TITLE'] = 'Beechcraft Bonanza B36TC Turbo';
  simvars['ATC MODEL'] = 'B36TC';
  assert.equal(g36H.isBonanzaG36Airframe(), false, 'Turbocharged B36TC must NOT match NA G36');

  // 2) G36 leaning pointer hysteresis must NOT flip Cruise Climb at 2520 RPM to MPC
  const cc1 = g36H.wteG36LeaningTarget(10000, 2520, 19.5, false, false);
  assert.equal(cc1.show, true);
  assert.equal(cc1.mpc, false);
  const cc2 = g36H.wteG36LeaningTarget(10000, 2520, 19.5, true, false);
  assert.equal(cc2.show, true);
  assert.equal(cc2.mpc, false, 'Cruise climb at 2520 RPM must stay in CC, not flip to MPC');
  assert.equal(cc2.target, cc1.target, 'Cruise climb target must not jump +2.0 GPH');
  const ccLean = g36H.wteG36LeaningTarget(10000, 2520, 13.0, true, false);
  assert.equal(ccLean.show, false, 'Leaning to 13 GPH at 2520 RPM must hide pointer');

  // 3) G36 GAL REM removes C172 35 GAL SK7 even when pages were not injected (MSFS 2020)
  simvars['TITLE'] = 'Textron Aviation Bonanza G36';
  simvars['ATC MODEL'] = 'TT:ATCCOM.AC_MODEL_BE36.0.text';
  const items = new Map([[7, { label: { set() {} }, handler: () => {} }], [8, { label: { set() {} }, handler: () => {} }]]);
  let removedSk7 = false;
  let sk8Label = '';
  const mockFuelMenu = {
    publisher: { publishEvent() {} },
    getItem: (i) => items.get(i),
    removeItem: (i) => { if (i === 7) removedSk7 = true; items.delete(i); }
  };
  items.get(8).label.set = (v) => { sk8Label = v; };
  eisH.patchBaronG58FuelRemMenuPresets({ getMenu: (k) => (k === 'fuel-rem-menu' ? mockFuelMenu : null) });
  assert.equal(removedSk7, true, 'G36 GAL REM must remove C172 35 GAL SK7');
  assert.equal(sk8Label, '74 GAL', 'G36 GAL REM SK8 must be 74 GAL');

  // 4) ALT outer knob preserves 100-ft offsets (2500 -> 3500 UP, 3500 -> 2500 DOWN) and excludes missed-approach stops going DOWN
  const altMgr = new MockAltitudeSelectManager();
  altMgr.minValue = -1000; altMgr.maxValue = 50000; altMgr.incrSmall = 100; altMgr.incrLarge = 1000;
  altMgr.lockAltToStepOnIncr = true; altMgr.altitudeHoldSlotSimVar = 'AUTOPILOT ALTITUDE LOCK VAR:1';
  const origQs = sandbox.document.querySelector;
  const mockFms = {
    hasPrimaryFlightPlan: () => true,
    getPrimaryFlightPlan: () => ({
      activeLateralLeg: 0,
      getSegmentFromLeg: () => ({ segmentType: 3, segmentIndex: 1 }),
      segmentsOfType: (t) => t === 3 ? [{
        segmentIndex: 1,
        legs: [
          { leg: { fixIcao: 'W      FAF01', altDesc: 1, altitude1: 2300 * 0.3048 }, flags: 0 },
          { leg: { fixIcao: 'W      MAPR1', altDesc: 1, altitude1: 4500 * 0.3048 }, flags: 4 }
        ]
      }] : []
    })
  };
  sandbox.document.querySelector = (sel) => (sel === 'wtg1000-mfd' ? { fms: mockFms } : origQs(sel));
  try {
    simvars['L:WT_MINIMUMS_MODE'] = 0;
    simvars['AUTOPILOT ALTITUDE LOCK VAR:1'] = 2500;
    altMgr.changeSelectedAltitude(2500, 1, true);
    assert.equal(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 3500, 'Outer ALT UP from 2500 must preserve 100-ft offset -> 3500');
    altMgr.changeSelectedAltitude(3500, -1, true);
    assert.equal(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 2500, 'Outer ALT DOWN from 3500 must preserve 100-ft offset -> 2500');
    // Descending from 5000 must NOT snag on missed-approach 4500!
    simvars['AUTOPILOT ALTITUDE LOCK VAR:1'] = 5000;
    altMgr.changeSelectedAltitude(5000, -1, true);
    assert.equal(simvars['AUTOPILOT ALTITUDE LOCK VAR:1'], 4000, 'Outer ALT DOWN must not snag on missed-approach altitude 4500');
  } finally {
    sandbox.document.querySelector = origQs;
  }

  // Restore neutral aircraft state
  simvars['TITLE'] = 'Cessna Skyhawk G1000 Asobo';
  simvars['ATC MODEL'] = 'C172';
  simvars['ATC TYPE'] = 'CESSNA';
});

test('nearest_airport_submenu_criteria_filtering', () => {
  const subH = sandbox.__WTG1000_SUBMENU_HELPER__;
  assert.ok(subH && typeof subH.matchesNearestAirportCriteria === 'function', '__WTG1000_SUBMENU_HELPER__ must be exposed');

  // 1) Default criteria match real G1000 NXi / stock WT G1000: Hard Only (2) + 3,000 ft
  const def = subH.getNearestAirportCriteria();
  assert.equal(def.minLengthFt, 3000, 'Default nearest airport min length must be 3000 ft');
  assert.equal(def.surfaceTypes, 2, 'Default nearest airport surface mask must be Hard Only (2)');

  // 2) Coherent session filters must exclude Closed, HeliportOnly (16), and Private (32)
  let capturedClassMask = null;
  let capturedShowClosed = null;
  let capturedExtMinM = null;
  subH.applyAirportSessionFilters({
    setAirportFilter(showClosed, classMask) { capturedShowClosed = showClosed; capturedClassMask = classMask; },
    setExtendedAirportFilters(_s, _a, _t, minM) { capturedExtMinM = minM; }
  });
  assert.equal(capturedShowClosed, false, 'Closed airports must be excluded');
  assert.equal(capturedClassMask & 16, 0, 'HeliportOnly (16) must NOT be in airport classMask');
  assert.equal(capturedClassMask & 32, 0, 'Private (32) must NOT be in airport classMask');
  assert.equal(capturedClassMask, 2 | 4 | 8, 'classMask must match stock WT G1000 HardSurface|SoftSurface|AllWater');
  assert.ok(capturedExtMinM >= 910 && capturedExtMinM <= 915, `Expected ~913m min runway length for 3000ft, got ${capturedExtMinM}`);

  // 3) Per-facility criteria filtering (default Hard Only + 3000 ft)
  const kpae = { icao: 'A      KPAE', airportClass: 1, runways: [{ length: 2746, surface: 4 }] }; // 9010 ft Asphalt
  const shortHard = { icao: 'A      W10', airportClass: 1, runways: [{ length: 700, surface: 4 }] }; // 2296 ft Asphalt
  const grassLong = { icao: 'A      GRS1', airportClass: 2, runways: [{ length: 1200, surface: 1 }] }; // 3937 ft Grass
  const seaplane = { icao: 'A      W55', airportClass: 3, runways: [{ length: 1500, surface: 2 }] }; // 4921 ft Water
  const heliport = { icao: 'A      WA01', airportClass: 4, runways: [] }; // HeliportOnly
  const privStrip = { icao: 'A      2WA1', airportClass: 5, runways: [{ length: 1500, surface: 4 }] }; // Private

  assert.equal(subH.matchesNearestAirportCriteria(kpae), true, 'KPAE (9010 ft asphalt) must pass default criteria');
  assert.equal(subH.matchesNearestAirportCriteria(shortHard), false, '2296 ft paved strip must be filtered out under 3000 ft default');
  assert.equal(subH.matchesNearestAirportCriteria(grassLong), false, 'Grass strip must be filtered out under Hard Only default');
  assert.equal(subH.matchesNearestAirportCriteria(seaplane), false, 'Seaplane base must be filtered out under Hard Only default');
  assert.equal(subH.matchesNearestAirportCriteria(heliport), false, 'Heliport must ALWAYS be filtered out');
  assert.equal(subH.matchesNearestAirportCriteria(privStrip), false, 'Private strip must ALWAYS be filtered out');

  // 4) Custom AUX -> System Setup criteria (e.g. Hard/Soft + 2000 ft or Water + 0 ft)
  assert.equal(subH.matchesNearestAirportCriteria(shortHard, { minLengthFt: 2000, surfaceTypes: 2 }), true, '2296 ft paved passes 2000 ft Hard Only');
  assert.equal(subH.matchesNearestAirportCriteria(grassLong, { minLengthFt: 3000, surfaceTypes: 2 | 4 }), true, '3937 ft grass passes 3000 ft Hard/Soft');
  assert.equal(subH.matchesNearestAirportCriteria(seaplane, { minLengthFt: 0, surfaceTypes: 8 }), true, 'Seaplane base passes Water criteria');
  assert.equal(subH.matchesNearestAirportCriteria(heliport, { minLengthFt: 0, surfaceTypes: 2 | 4 | 8 }), false, 'Heliport rejected even under Any + 0 ft');
  assert.equal(subH.matchesNearestAirportCriteria(privStrip, { minLengthFt: 0, surfaceTypes: 2 | 4 | 8 }), false, 'Private strip rejected even under Any + 0 ft');
});

test('raim_split_hh_mm_and_fpl_destination_prepopulation', () => {
  assert.ok(bundleCode.includes('wt-gps-edit-seg'), 'RAIM ARV Time must render separate HH and MM editable spans');
  assert.ok(bundleCode.includes('this.raimManualHour') && bundleCode.includes('this.raimManualMinute'), 'RAIM ARV Time must track independent manual hour and minute values');
  assert.ok(bundleCode.includes('destAirportIdent || lastEnrAirportIdent'), 'RAIM default target must prioritize FPL destination airport');
});

test('out_of_range_loc_no_centered_needle_no_stale_ident_or_gs', () => {
  // Verify N1/N3/N4 patches on NavProcessor & NavIndicatorController and N2 NAV ident visibility sync
  assert.equal(MockNavProcessor.prototype.__wtg1000NavSignalValidPatched, true, 'NavProcessor out-of-range fix must patch prototype');
  assert.equal(MockNavIndicatorController.prototype.__wtg1000NavSignalGuardPatched, true, 'NavIndicatorController out-of-range guard must patch prototype');
  const comH = sandbox.__WTG1000_COM_HELPER__;
  assert.ok(comH && typeof comH.syncNavRadioIdentVisibility === 'function', 'syncNavRadioIdentVisibility must be exposed');

  // Event bus harness for NavIndicatorController live signal watcher
  const navBusHandlers = new Map();
  const navBus = {
    getSubscriber: () => ({
      on: (topic) => ({
        handle: (fn) => {
          if (!navBusHandlers.has(topic)) navBusHandlers.set(topic, []);
          navBusHandlers.get(topic).push(fn);
        }
      })
    }),
    pub: (topic, data) => {
      for (const fn of (navBusHandlers.get(topic) || [])) fn(data);
    }
  };

  let pubToFrom = null, pubObs = null, pubLoc = null, pubGs = null;
  const proc = new MockNavProcessor({
    publishToFrom(tf) { pubToFrom = tf; },
    publishObsHeading(o) { pubObs = o; },
    publishLocalizer(l) { pubLoc = l; },
    publishGlideslope(g) { pubGs = g; }
  });
  const nic = new MockNavIndicatorController(navBus);

  // Mock #NavComBox #Left with NAV1 stale IPWT (sig=0) and NAV2 active SEA (sig=256)
  const nav1Ident = { textContent: 'IPWT', style: { display: '' } };
  const nav2Ident = { textContent: 'SEA', style: { display: 'none' } };
  const navRows = [
    { classList: { contains: () => false }, querySelector: (s) => s === '.navcom-ident' ? nav1Ident : null },
    { classList: { contains: () => false }, querySelector: (s) => s === '.navcom-ident' ? nav2Ident : null }
  ];
  const origQs = sandbox.document.querySelector;
  sandbox.document.querySelector = (sel) => {
    if (sel === '#NavComBox #Left') return { querySelectorAll: () => navRows };
    return origQs(sel);
  };
  try {
    // Scenario 1: In range (15 NM from KPWT) -> IPWT visible, toFrom=1, hasLoc=true, hasGs=true, VDI active
    simvars['NAV SIGNAL:1'] = 256;
    simvars['NAV HAS NAV:1'] = 1;
    simvars['NAV HAS LOCALIZER:1'] = 1;
    simvars['NAV HAS GLIDE SLOPE:1'] = 1;
    simvars['NAV TOFROM:1'] = 1;
    simvars['NAV GLIDE SLOPE ERROR:1'] = -0.338;
    simvars['NAV IDENT:1'] = 'IPWT';
    simvars['NAV SIGNAL:2'] = 256;
    simvars['NAV HAS NAV:2'] = 1;
    simvars['NAV IDENT:2'] = 'SEA';
    proc.navSources[0].toFrom = 1; proc.navSources[0].obs = 0; proc.navSources[0].hasLocalizer = true; proc.navSources[0].hasGlideslope = true;
    proc.switchCdiSrc(0);
    nic.updateSensitivity();
    comH.syncNavRadioIdentVisibility();
    assert.equal(pubToFrom, 1, 'In-range switchCdiSrc must publish live toFrom=1');
    assert.equal(pubObs, 0, 'N1: switchCdiSrc must publish obs=0 (not skip falsy 0)');
    assert.equal(nic.navStates[0].toFrom, 1);
    assert.equal(nic.navStates[0].hasLocalizer, true);
    assert.equal(nic.navStates[0].hasGlideslope, true);
    assert.equal(nic.vdi.noStr.get(), '', 'In-range VDI must NOT show NO GS');
    assert.equal(nav1Ident.style.display, '', 'In-range NAV1 IPWT ident must be visible');

    // Scenario 2 (exact KPWT user repro): NAV1 -> GPS -> 25 NM out of range -> NAV1 while NAV2 SEA has sig=256
    simvars['NAV SIGNAL:1'] = 0;
    simvars['NAV HAS NAV:1'] = 0;
    simvars['NAV HAS LOCALIZER:1'] = 0;
    simvars['NAV HAS GLIDE SLOPE:1'] = 0;
    simvars['NAV TOFROM:1'] = 0;
    simvars['NAV GLIDE SLOPE ERROR:1'] = 0;
    proc.navSources[0].toFrom = 0; proc.navSources[0].hasLocalizer = false; proc.navSources[0].hasGlideslope = false; proc.navSources[0].glideslopeAngle = 0;
    // Simulate stale NavIndicatorController state left from earlier in-range leg
    nic.navStates[0].toFrom = 1; nic.navStates[0].hasLocalizer = true; nic.navStates[0].hasGlideslope = true;
    pubToFrom = null; pubLoc = null; pubGs = null;
    proc.switchCdiSrc(0);
    nic.updateComponentsDisplay();
    comH.syncNavRadioIdentVisibility();
    assert.equal(pubToFrom, 0, 'N1: Out-of-range switchCdiSrc MUST publish VorToFrom.OFF (0)');
    assert.equal(pubLoc && pubLoc.isValid, false, 'N3: Out-of-range switchCdiSrc MUST publish localizer isValid=false');
    assert.equal(pubGs && pubGs.isValid, false, 'N4: Out-of-range switchCdiSrc MUST publish glideslope isValid=false');
    assert.equal(nic.navStates[0].toFrom, 0, 'Out-of-range NavIndicatorController MUST clear toFrom to OFF (no centered LOC bar)');
    assert.equal(nic.navStates[0].hasLocalizer, false, 'Out-of-range NavIndicatorController MUST clear hasLocalizer');
    assert.equal(nic.navStates[0].hasGlideslope, false, 'Out-of-range NavIndicatorController MUST clear hasGlideslope');
    assert.equal(nic.vdi.noStr.get(), 'NO', 'Out-of-range VDI MUST show NO GS');
    assert.equal(nav1Ident.style.display, 'none', 'N2: Out-of-range NAV1 stale IPWT ident MUST be hidden even when NAV2 has signal=256');
    assert.equal(nav2Ident.style.display, '', 'N2: In-range NAV2 SEA ident MUST remain visible');

    // N3/N4 direct handler regression: onLocalizerCourse & onGlideslopeDeviation publish isValid=false when lost
    pubLoc = null; pubGs = null;
    proc.onLocalizerCourse(197, proc.navSources[0].srcId);
    proc.onGlideslopeDeviation(0, proc.navSources[0].srcId);
    assert.equal(pubLoc && pubLoc.isValid, false, 'N3: onLocalizerCourse must publish isValid=false when hasLocalizer=false');
    assert.equal(pubGs && pubGs.isValid, false, 'N4: onGlideslopeDeviation must publish isValid=false when hasGlideslope=false even if glideslopeAngle=0');

    // Scenario 4 (live re-acquisition 25 NM -> 15 NM staying on NAV1): updateSensitivity MUST clear NO GS & hydrate gsDeviation!
    simvars['NAV SIGNAL:1'] = 256;
    simvars['NAV HAS NAV:1'] = 1;
    simvars['NAV HAS LOCALIZER:1'] = 1;
    simvars['NAV HAS GLIDE SLOPE:1'] = 1;
    simvars['NAV TOFROM:1'] = 1;
    simvars['NAV GLIDE SLOPE ERROR:1'] = -0.338;
    const prevDevUpdates = nic.vdiDevUpdates;
    nic.updateSensitivity();
    comH.syncNavRadioIdentVisibility();
    assert.equal(nic.navStates[0].toFrom, 1, 'Re-acquisition must restore toFrom=1');
    assert.equal(nic.navStates[0].hasGlideslope, true, 'Re-acquisition must restore hasGlideslope=true');
    assert.equal(nic.navStates[0].gsDeviation, -0.338, 'Re-acquisition must hydrate live gsDeviation from NAV GLIDE SLOPE ERROR');
    assert.equal(nic.vdi.noStr.get(), '', 'Re-acquisition via updateSensitivity MUST clear NO GS (no stuck NO GS!)');
    assert.ok(nic.vdiDevUpdates > prevDevUpdates, 'Re-acquisition MUST call vdi.updateDeviation()');
    assert.equal(nav1Ident.style.display, '', 'In-range NAV1 IPWT ident MUST reappear');
    assert.equal(nav1Ident.textContent, 'IPWT');

    // Scenario 3 (live signal loss 15 NM -> 25 NM staying on NAV1 via bus event, Carenado pre-bound NavProcessor path)
    simvars['NAV SIGNAL:1'] = 0;
    simvars['NAV HAS NAV:1'] = 0;
    simvars['NAV HAS LOCALIZER:1'] = 0;
    simvars['NAV HAS GLIDE SLOPE:1'] = 0;
    simvars['NAV TOFROM:1'] = 0;
    navBus.pub('nav_signal_1', 0);
    assert.equal(nic.navStates[0].toFrom, 0, 'Live signal loss via bus must immediately clear toFrom to OFF');
    assert.equal(nic.navStates[0].hasLocalizer, false, 'Live signal loss via bus must clear hasLocalizer');
    assert.equal(nic.navStates[0].hasGlideslope, false, 'Live signal loss via bus must clear hasGlideslope');
    assert.equal(nic.vdi.noStr.get(), 'NO', 'Live signal loss via bus must immediately show NO GS');

    // VDI desync self-repair: if hasGlideslope is already true yet VDI still shows NO GS, sanitizeActiveNavState repairs it
    simvars['NAV SIGNAL:1'] = 256;
    simvars['NAV HAS NAV:1'] = 1;
    simvars['NAV HAS LOCALIZER:1'] = 1;
    simvars['NAV HAS GLIDE SLOPE:1'] = 1;
    simvars['NAV TOFROM:1'] = 1;
    nic.navStates[0].toFrom = 1;
    nic.navStates[0].hasLocalizer = true;
    nic.navStates[0].hasGlideslope = true;
    nic.vdi.noStr.set('NO');
    nic.updateComponentsData();
    assert.equal(nic.vdi.noStr.get(), '', 'VDI NO GS desync guard must repair stale NO GS even when st.hasGlideslope is already true');
  } finally {
    sandbox.document.querySelector = origQs;
  }
});

test('pfd_reversionary_lean_and_system_pages', () => {
  // A second display: the PFD bundle, no MFD. Both aircraft get the Lean and System pages there too.
  const pfdInst = {};
  const page = { getElementsByTagName: (n) => [{ tagName: n }] };
  const pfd = Object.assign({}, sandbox, {
    g1000nximfd: undefined,
    g1000nxipfd: { G1000AvionicsPlugin: sandbox.g1000nximfd.G1000AvionicsPlugin },
    ScreenState: { OFF: 0, REVERSIONARY: 3, ON: 4 },
    DOMParser: class { parseFromString() { return page; } },
    document: Object.assign({}, sandbox.document, { querySelector: (s) => (s === 'wtg1000-pfd' ? pfdInst : null) })
  });
  for (const k of Object.keys(pfd)) if (k.startsWith('__')) delete pfd[k];    // markers left by the MFD's copy
  pfd.window = pfd.globalThis = pfd.self = pfd;
  vm.createContext(pfd);
  vm.runInContext(bundleCode, pfd, { filename: 'wtg1000-nxi-enhancements.js' });
  const fresh = () => {
    pfdInst.airframeOptions = { gaugeConfig: { enginePage: [{}] } };
    pfdInst.gaugeFactory = { _parseConfig: (el) => [{ tag: el.tagName }] };
    return pfdInst.airframeOptions.gaugeConfig;
  };
  const saved = [simvars['TITLE'], simvars['ATC MODEL'], simvars['NUMBER OF ENGINES']];
  Object.assign(simvars, { 'TITLE': 'Beechcraft Bonanza G36 Asobo', 'ATC MODEL': 'TT:ATCCOM.AC_MODEL_BE36.0.text', 'NUMBER OF ENGINES': 1 });
  let gc = fresh();
  assert.equal(pfd.__WTG1000_G36_HELPER__.ensureBonanzaG36EisLeanAndSystemPages(), true, 'G36 PFD');
  assert.ok(gc.leanPage && gc.systemPage);
  Object.assign(simvars, { 'TITLE': 'Beech Baron G58 Asobo', 'ATC MODEL': 'TT:ATCCOM.AC_MODEL_BE58.0.text', 'NUMBER OF ENGINES': 2 });
  gc = fresh();
  assert.equal(pfd.__WTG1000_EIS_HELPER__.ensureBaronG58EisLeanAndSystemPages(), true, 'G58 PFD');
  assert.ok(gc.leanPage && gc.systemPage);
  [simvars['TITLE'], simvars['ATC MODEL'], simvars['NUMBER OF ENGINES']] = saved;

  // Softkeys and page agree when reversionary mode starts and ends.
  const menus = {}, stack = [], sent = [];
  for (const n of ['root', 'xpdr', 'engine-menu', 'lean-menu', 'system-menu', 'fuel-rem-menu']) menus[n] = { n };
  const menuSystem = {
    getMenu: (n) => menus[n], pushMenu: (n) => stack.push(menus[n]), clear: () => { stack.length = 0; },
    get currentMenu() { return stack[stack.length - 1]; }
  };
  let onState = null;
  const bus = {
    getPublisher: () => ({ pub: (...a) => sent.push(a) }),
    getSubscriber: () => ({ on: (t) => ({ handle: (f) => { if (t === 'vc_screen_state') onState = f; } }) })
  };
  menuSystem.pushMenu('root');
  assert.equal(pfd.__WTG1000_PFD_REV_EIS__.install({ bus, menuSystem }), true);
  onState({ current: 4 });
  assert.equal(sent.length, 0, 'normal mode: nothing sent');
  onState({ current: 3 }); onState({ current: 3 });
  assert.deepEqual(sent, [['eis_page_select', 0, false, false]], 'Engine page once, on this display only');
  menuSystem.pushMenu('lean-menu');
  onState({ current: 4 });
  assert.equal(menuSystem.currentMenu, menus.root, 'engine softkeys closed on leaving');
  menuSystem.pushMenu('xpdr');
  onState({ current: 3 });
  assert.equal(menuSystem.currentMenu, menus.xpdr, 'other softkeys left alone');
  assert.equal(sandbox.__WTG1000_PFD_REV_EIS__.install({ bus, menuSystem }), false, 'not on the MFD');
});

test('instructor_station_bitmask_parity_and_failures_only_scope', () => {
  const failEngineSrc = fs.readFileSync(path.join(repoRoot, 'src/wtg1000-nxi-enhancements/07-avionics-failure-engine.js'), 'utf8');
  const stationHtml = fs.readFileSync(path.join(repoRoot, 'instructor-station/webui/index.html'), 'utf8');
  const stationCs = fs.readFileSync(path.join(repoRoot, 'instructor-station/FailureStationProgram.cs'), 'utf8');

  // Parse FAIL_LRU_BIT and FAIL_EXTRA_BIT from 07-avionics-failure-engine.js
  const parseBitMap = (blockName) => {
    const rx = new RegExp(`const\\s+${blockName}\\s*=\\s*\\{([\\s\\S]*?)\\};`);
    const m = rx.exec(failEngineSrc);
    assert.ok(m, `Could not locate ${blockName} in 07-avionics-failure-engine.js`);
    const out = new Map();
    for (const entry of m[1].matchAll(/([A-Z0-9_]+)\s*:\s*1\s*<<\s*(\d+)/g)) {
      out.set(entry[1], Number(entry[2]));
    }
    return out;
  };
  const lruBits = parseBitMap('FAIL_LRU_BIT');
  const extraBits = parseBitMap('FAIL_EXTRA_BIT');
  assert.equal(lruBits.size, 21, 'Expected 21 FAIL_LRU_BIT entries');
  assert.equal(extraBits.size, 15, 'Expected 15 FAIL_EXTRA_BIT entries');

  // Parse COMPONENTS from instructor-station/webui/index.html
  const uiComps = new Map();
  for (const m of stationHtml.matchAll(/\{\s*id:\s*'([A-Z0-9_]+)',\s*mask:\s*'(lru|extra)',\s*bit:\s*(\d+)/g)) {
    assert.ok(!uiComps.has(m[1]), `Duplicate component ID in instructor-station UI: ${m[1]}`);
    uiComps.set(m[1], { mask: m[2], bit: Number(m[3]) });
  }
  assert.equal(uiComps.size, lruBits.size + extraBits.size, `Instructor station must define all ${lruBits.size + extraBits.size} components`);

  // Verify 1:1 parity for every LRU and EXTRA bit
  for (const [id, bit] of lruBits.entries()) {
    const c = uiComps.get(id);
    assert.ok(c, `Missing LRU component ${id} in instructor-station UI`);
    assert.equal(c.mask, 'lru', `${id} must have mask='lru'`);
    assert.equal(c.bit, bit, `${id} bit mismatch: UI=${c.bit} vs mod=${bit}`);
  }
  for (const [id, bit] of extraBits.entries()) {
    const c = uiComps.get(id);
    assert.ok(c, `Missing EXTRA component ${id} in instructor-station UI`);
    assert.equal(c.mask, 'extra', `${id} must have mask='extra'`);
    assert.equal(c.bit, bit, `${id} bit mismatch: UI=${c.bit} vs mod=${bit}`);
  }

  // Verify simplified failures-only scope (no armed triggers, no IFR ATC/route clutter, LAN/tablet access preserved)
  assert.ok(stationHtml.includes('Quick Scenarios') && stationHtml.includes('Specific System Failures'), 'UI must include Quick Scenarios and Specific System Failures');
  assert.ok(!stationHtml.includes('openArmModal') && !stationCs.includes('ArmedTrigger'), 'Armed triggers must be removed');
  assert.ok(!stationHtml.includes('wsPaneIfr') && !stationCs.includes('IfrTrainerController'), 'IFR ATC/Route/Holding code must stay out of failures-only station');
  assert.ok(stationCs.includes('DetectLanUrl') && stationHtml.includes('lanUrl'), 'LAN / tablet access must be preserved');
});

if (process.exitCode) {
  console.error('CI VALIDATION FAILED');
  process.exit(process.exitCode);
}
console.log(`ALL ${passed.length}/${passed.length} CI VALIDATION CHECKS PASSED!`);
