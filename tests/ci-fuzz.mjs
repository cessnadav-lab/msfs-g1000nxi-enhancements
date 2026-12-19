#!/usr/bin/env node
/**
 * Deterministic property-based fuzzing & edge-case invariant test suite
 * for wtg1000-nxi-enhancements.
 *
 * Usage:
 *   node tests/ci-fuzz.mjs                 # Default deterministic seed (CI)
 *   node tests/ci-fuzz.mjs --seed=12345    # Reproduce or explore another seed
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
const bundleCode = fs.readFileSync(bundlePath, 'utf8');

const seedArg = process.argv.find(a => a.startsWith('--seed='));
const SEED = seedArg ? (Number(seedArg.split('=')[1]) >>> 0) : 20261218;

// Mulberry32 deterministic PRNG
function makeRng(seed) {
  let s = seed >>> 0;
  return {
    next() {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(min, max) {
      return min + Math.floor(this.next() * (max - min + 1));
    },
    pick(arr) {
      return arr[Math.floor(this.next() * arr.length)];
    },
    bool(p = 0.5) {
      return this.next() < p;
    }
  };
}

// Strict 2,048-byte MSFS Coherent DataStorage mock (throws/truncates like real sim!)
const DATASTORAGE_LIMIT_BYTES = 2048;

function createMockElement(tag = 'div', className = '') {
  const classes = new Set(String(className).split(/\s+/).filter(Boolean));
  const el = {
    tagName: String(tag).toUpperCase(),
    id: '',
    textContent: '',
    innerHTML: '',
    style: {},
    children: [],
    parentElement: null,
    isConnected: true,
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] ?? null; },
    classList: {
      add: (...c) => c.forEach(x => { if (x) classes.add(x); }),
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
      if (child) {
        this.children.push(child);
        child.parentElement = this;
      }
      return child;
    },
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      }
      this.isConnected = false;
    },
    querySelector(sel) {
      for (const ch of this.children) {
        if (sel.startsWith('#') && ch.id === sel.slice(1)) return ch;
        if (sel.startsWith('.') && ch.classList.contains(sel.slice(1))) return ch;
        const found = ch.querySelector ? ch.querySelector(sel) : null;
        if (found) return found;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const ch of n.children || []) {
          if (sel.startsWith('.') && ch.classList.contains(sel.slice(1))) out.push(ch);
          else if (sel.startsWith('#') && ch.id === sel.slice(1)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 876, bottom: 734, width: 876, height: 734 })
  };
  return el;
}

function createSubject(initial) {
  let val = initial;
  const subs = [];
  return {
    get: () => val,
    set(v) {
      if (v === val) return;
      val = v;
      for (const fn of subs.slice()) fn(v);
    },
    sub(fn, init = false) {
      subs.push(fn);
      if (init) fn(val);
      return {
        pause() {},
        resume() {},
        destroy() {
          const i = subs.indexOf(fn);
          if (i >= 0) subs.splice(i, 1);
        }
      };
    }
  };
}

function createSandbox({ context = 'MFD' } = {}) {
  const simvars = {
    'TITLE': 'Cessna Skyhawk G1000 Asobo',
    'ATC MODEL': 'TT:ATCCOM.AC_MODEL_C172.0.text',
    'ATC TYPE': 'C172',
    'NUMBER OF ENGINES': 1,
    'L:WT_MINIMUMS_MODE': 0,
    'DECISION ALTITUDE MSL': 0,
    'DECISION HEIGHT': 0,
    'AUTOPILOT ALTITUDE LOCK VAR:1': 0,
    'PLANE LATITUDE': 47.90,
    'PLANE LONGITUDE': -122.28,
    'MAGVAR': 15.0,
    'L:WTG1000_FAIL_LRU_MASK': 0,
    'L:WTG1000_FAIL_EXTRA_MASK': 0
  };
  let simvarWrites = 0;
  const simvarWriteLog = [];
  const dataStore = new Map();
  const localStore = new Map();
  const busTopics = new Map();
  const headEl = createMockElement('head');
  const bodyEl = createMockElement('body');
  const mfdEl = createMockElement('wtg1000-mfd');
  const pfdEl = createMockElement('wtg1000-pfd');
  bodyEl.appendChild(context === 'MFD' ? mfdEl : pfdEl);

  const bus = {
    getSubscriber() {
      return {
        on(topic) {
          return {
            whenChanged() { return this; },
            withPrecision() { return this; },
            atFrequency() { return this; },
            handle(fn) {
              if (!busTopics.has(topic)) busTopics.set(topic, []);
              busTopics.get(topic).push(fn);
              return { pause() {}, resume() {}, destroy() {} };
            }
          };
        }
      };
    },
    getPublisher() {
      return {
        pub(topic, data) {
          const list = busTopics.get(topic) || [];
          for (const fn of list.slice()) fn(data);
        }
      };
    }
  };

  class MockAltitudeSelectManager {
    changeSelectedAltitude(startValue, delta, useLargeIncrement = false) {
      if (!delta) {
        this.__zeroDeltaDelegated = (this.__zeroDeltaDelegated || 0) + 1;
        return;
      }
      const isLarge = useLargeIncrement === true;
      const step = isLarge ? (this.incrLarge || 1000) : (this.incrSmall || 100);
      const val = Math.max(this.minValue ?? -1000, Math.min(this.maxValue ?? 50000, Math.round(startValue) + delta * step));
      const sv = this.altitudeHoldSlotSimVar || 'AUTOPILOT ALTITUDE LOCK VAR:1';
      simvars[sv] = val;
      this.__stockDelegateCalled = (this.__stockDelegateCalled || 0) + 1;
    }
  }

  class MockAPAltCapDirector {
    constructor(apValues) {
      this.apValues = apValues;
      this.state = 0; // Inactive
      this.deactivated = 0;
    }
    static shouldActivate(vs, targetAlt, currentAlt) {
      return Math.abs(targetAlt - currentAlt) <= Math.abs(vs / 6);
    }
    activate() { this.state = 2; }
    deactivate() { this.state = 0; this.deactivated++; }
    tryActivate() { this.activate(); }
    update() {}
  }

  class MockAPVSDirector {
    constructor(apValues) { this.apValues = apValues; this.vsIncrement = undefined; }
    activate() { this.__activatedWithIncrement = this.vsIncrement; }
  }

  class MockAPPitchDirector {
    constructor() { this.state = 0; this.pitchSetCount = 0; }
    setPitch(v) { this.lastPitch = v; this.pitchSetCount++; }
    onKeyIntercepted(data) {
      if (data && (data.key === 'AP_PITCH_REF_INC_UP' || data.key === 'AP_PITCH_REF_INC_DN')) {
        this.setPitch(data.key === 'AP_PITCH_REF_INC_UP' ? 1 : -1);
      }
    }
  }

  class MockAutopilot {
    constructor() {
      this.apValues = {
        lateralActive: createSubject(0),
        lateralArmed: createSubject(0),
        verticalActive: createSubject(0),
        verticalArmed: createSubject(0)
      };
      this.verticalApproachArmed = 0;
      this.altCapArmed = true;
      this.lateralModes = new Map();
      this.verticalModes = new Map();
    }
    setLateralArmed(m) { this.apValues.lateralArmed.set(m); }
    setVerticalArmed(m) { this.apValues.verticalArmed.set(m); }
    setVerticalApproachArmed(m) { this.verticalApproachArmed = m; }
    togaPressed() {
      // Stock bug: activates TO/GA without clearing armed NAV/LOC/GP/VPTH!
      this.apValues.verticalActive.set(10); // TO
    }
  }

  class MockGarminAutopilot extends MockAutopilot {
    constructor() {
      super();
      this.isApproachModeOn = createSubject(false);
      this.isNavModeOn = createSubject(false);
      this.approachUpdatedCount = 0;
      this.navUpdatedCount = 0;
    }
    updateApproachModeState() { this.approachUpdatedCount++; }
    updateNavModeState() { this.navUpdatedCount++; }
    onAfterUpdate() {
      this.updateApproachModeState();
      this.updateNavModeState();
    }
  }

  class MockG1000Autopilot extends MockGarminAutopilot {
    constructor() {
      super();
      this.externalAutopilotInstalled = createSubject(false);
    }
    onAfterUpdate() {
      // Stock MFD.js bug: omits super.onAfterUpdate()!
      this.__g1000FmaUpdated = (this.__g1000FmaUpdated || 0) + 1;
    }
  }

  class MockAltitudeAlertController {
    constructor() {
      this.isOnGround = false;
      this.approachActive = false;
      this.altitudeLocked = false;
      this.altitude = 0;
      this.selectedAltitude = NaN;
      this.targetAltitude = 0;
      this.alerterState = createSubject(0); // DISABLED
    }
    updateAltitudeAlerter() {
      if (this.isOnGround || this.approachActive || isNaN(this.selectedAltitude)) {
        this.alerterState.set(0);
        return;
      }
      const state = this.alerterState.get();
      if (state === 1) this.targetAltitude = this.selectedAltitude;
      const deltaAlt = Math.abs(this.targetAltitude - this.altitude);
      switch (state) {
        case 1: // ARMED
          if (deltaAlt < 210) this.alerterState.set(3);
          else if (deltaAlt < 1010) this.alerterState.set(2);
          break;
        case 2: // WITHIN_1000
          if (this.targetAltitude != this.selectedAltitude) this.alerterState.set(1);
          else if (deltaAlt < 210) this.alerterState.set(3);
          break;
        case 3: // WITHIN_200
          if (this.targetAltitude !== this.selectedAltitude) this.alerterState.set(1);
          else if (deltaAlt < 100) this.alerterState.set(4);
          break;
        case 4: // CAPTURED
          if (this.targetAltitude != this.selectedAltitude && !this.altitudeLocked) this.alerterState.set(1);
          else if (deltaAlt > 210 && this.altitudeLocked) this.alerterState.set(5);
          break;
        case 5: // DEVIATION_200
          if (this.targetAltitude != this.selectedAltitude && !this.altitudeLocked) this.alerterState.set(1);
          else if (deltaAlt < 210) this.alerterState.set(3);
          break;
      }
    }
  }

  class MockGarminNavToNavManager {
    constructor() {
      this.canArmIndex = 1;
      this.nav1Localizer = { isValid: true, course: 0 };
      this.nav2Localizer = { isValid: false, course: 0 };
      this.nav1Cdi = { isValid: true, deviation: 0 };
      this.nav2Cdi = { isValid: false, deviation: 0 };
      this.currentHeading = 0;
    }
    canLocActivate() {
      const loc = this.canArmIndex === 1 ? this.nav1Localizer : this.nav2Localizer;
      const cdi = this.canArmIndex === 1 ? this.nav1Cdi : this.nav2Cdi;
      // Stock garminsdk.js:2805 bug: truthy `loc.course` fails on 0 radians!
      if (loc && loc.isValid && loc.course && cdi && cdi.isValid && Math.abs(cdi.deviation) < 127) {
        const dtk = loc.course * 180 / Math.PI;
        let diff = Math.abs(dtk - this.currentHeading) % 360;
        if (diff > 180) diff = 360 - diff;
        return diff < 105;
      }
      return false;
    }
  }

  class MockGarminVNavComputer {
    constructor() { this.state = 2; } // Enabled_Active
    tryActivate() { this.state = 1; } // Rejected / Enabled_Inactive
    tryDeactivate() { this.state = 1; }
  }

  class MockNavProcessor {
    constructor(publisher) {
      this.publisher = publisher;
      this.cdiSourceIdx = 2; // GPS
      this.navSources = [
        { srcId: { type: 0, index: 1 }, _signal: 0, _valid: false, toFrom: 0, obs: 197, hasLocalizer: false, hasGlideslope: false, activeCdi: false },
        { srcId: { type: 0, index: 2 }, _signal: 0, _valid: false, toFrom: 0, obs: 0, hasLocalizer: false, hasGlideslope: false, activeCdi: false },
        { srcId: { type: 1, index: 1 }, _signal: 1, _valid: true, toFrom: 1, obs: 180, hasLocalizer: false, hasGlideslope: false, activeCdi: true }
      ];
    }
    switchCdiSrc(idx) {
      this.cdiSourceIdx = idx;
      const src = this.navSources[idx];
      // Stock msfssdk bug: skips publishToFrom when src.toFrom === 0 (falsy)!
      if (src.toFrom) this.publisher.publishToFrom(src.toFrom, src.srcId);
    }
    initCdi() {}
    onLocalizerCourse(course, source) {
      // Stock msfssdk bug: only publishes when hasLocalizer === true!
      for (const ns of this.navSources) {
        if (ns.srcId == source && ns.hasLocalizer && course !== null) {
          this.publisher.publishLocalizer({ isValid: true, course, source }, source);
        }
      }
    }
    onGlideslopeDeviation(dev, source) {
      // Stock msfssdk bug: skips publishing when glideslopeAngle === 0!
      for (const ns of this.navSources) {
        if (ns.srcId == source && dev !== null && ns.glideslopeAngle) {
          this.publisher.publishGlideslope({ isValid: ns.hasGlideslope, deviation: dev, gsAngle: ns.glideslopeAngle, source }, source);
        }
      }
    }
  }

  class MockNavIndicatorController {
    constructor(busRef) {
      this.bus = busRef || bus;
      this.activeSourceIndex = 0;
      this.navStates = [
        { source: { type: 0, index: 1 }, isLocalizer: true, toFrom: 1, hasLocalizer: true, hasGlideslope: true, deviation: 0, gsDeviation: null },
        { source: { type: 0, index: 2 }, isLocalizer: false, toFrom: 0, hasLocalizer: false, hasGlideslope: false, deviation: 0, gsDeviation: null },
        { source: { type: 1, index: 1 }, isLocalizer: false, toFrom: 1, hasLocalizer: false, hasGlideslope: false, deviation: 0, gsDeviation: null }
      ];
      let noStrVal = '';
      this.vdiUpdates = 0;
      this.vdiDevUpdates = 0;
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
    updateComponentsDisplay() { this.updateComponentsData(); }
    updateComponentsData() {}
    updateVNavDisplayMode() { this.vdi.updateSourceSensitivity(); }
  }

  const registeredPlugins = [];
  const sandbox = {
    console: { log() {}, warn() {}, error() {}, info() {} },
    Math, Date, Set, Map, Array, Object, RegExp, JSON, Number, String, Boolean, Error,
    Float64Array, Int32Array, Uint8Array, Promise,
    isFinite, isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
    setTimeout: (fn) => { return 1; },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: () => 1,
    SimVar: {
      GetSimVarValue: (name) => simvars[name] ?? 0,
      SetSimVarValue: (name, _unit, val) => {
        simvarWrites++;
        simvarWriteLog.push({ name, val });
        simvars[name] = val;
        return Promise.resolve();
      }
    },
    SimVarValueType: { Number: 'Number', Bool: 'Bool', String: 'String', Feet: 'Feet', MHz: 'MHz', Hz: 'Hz' },
    GetDataStorage: () => true,
    GetStoredData: (k) => (dataStore.has(k) ? dataStore.get(k) : ''),
    SetStoredData: (k, v) => {
      const s = String(v);
      if (Buffer.byteLength(s, 'utf8') > DATASTORAGE_LIMIT_BYTES) {
        throw new Error(`DataStorage key "${k}" exceeded ${DATASTORAGE_LIMIT_BYTES}B limit (${Buffer.byteLength(s, 'utf8')}B)!`);
      }
      dataStore.set(k, s);
    },
    DeleteStoredData: (k) => { dataStore.delete(k); },
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => { localStore.set(k, String(v)); },
      removeItem: (k) => { localStore.delete(k); },
      clear: () => { localStore.clear(); }
    },
    document: {
      head: headEl,
      body: bodyEl,
      createElement: (tag) => createMockElement(tag),
      createElementNS: (_ns, tag) => createMockElement(tag),
      getElementById: (id) => bodyEl.querySelector('#' + id) || headEl.querySelector('#' + id),
      querySelector: (sel) => {
        if (sel === 'wtg1000-mfd') return context === 'MFD' ? mfdEl : null;
        if (sel === 'wtg1000-pfd') return context === 'PFD' ? pfdEl : null;
        return bodyEl.querySelector(sel) || headEl.querySelector(sel);
      },
      querySelectorAll: (sel) => bodyEl.querySelectorAll(sel)
    },
    msfssdk: {
      SimVarValueType: { Number: 'Number', Bool: 'Bool', String: 'String', Feet: 'Feet', MHz: 'MHz', Hz: 'Hz' },
      NavMath: {
        diffAngle(a, b) {
          let d = ((b - a) % 360 + 540) % 360 - 180;
          return d;
        }
      },
      MathUtils: {
        clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
      },
      UnitType: (() => {
        const FOOT = { convertTo(v, u) { return u === METER ? v * 0.3048 : v; } };
        const METER = { convertTo(v, u) { return u === FOOT ? v * 3.280839895 : v; } };
        const NMILE = {};
        const GA_RADIAN = { convertTo(v, u) { return u === NMILE ? v * 3440.065 : v; } };
        return { METER, FOOT, GA_RADIAN, NMILE };
      })(),
      GeoPoint: {
        distance(lat1, lon1, lat2, lon2) {
          const dLat = (lat2 - lat1) * Math.PI / 180;
          const dLon = (lon2 - lon1) * Math.PI / 180;
          return Math.hypot(dLat, dLon);
        }
      },
      AvionicsPlugin: class AvionicsPlugin { constructor(b) { this.binder = b; } },
      registerPlugin: (cls) => { registeredPlugins.push(cls); },
      Subject: { create: createSubject },
      AltitudeSelectManager: MockAltitudeSelectManager,
      APAltCapDirector: MockAPAltCapDirector,
      APVSDirector: MockAPVSDirector,
      APPitchDirector: MockAPPitchDirector,
      Autopilot: MockAutopilot,
      NavProcessor: MockNavProcessor,
      DirectorState: { Inactive: 0, Armed: 1, Active: 2 },
      APLateralModes: { NONE: 0, ROLL: 1, LEVEL: 2, GPSS: 3, HEADING: 4, VOR: 5, LOC: 6, BC: 7, NAV: 8, TO: 9, GA: 10 },
      APVerticalModes: { NONE: 0, LEVEL: 1, PITCH: 2, VS: 3, FLC: 4, ALT: 5, PATH: 6, GP: 7, GS: 8, CAP: 9, TO: 10, GA: 11 },
      APAltitudeModes: { NONE: 0, ALTS: 1, ALTV: 2 },
      VNavState: { Disabled: 0, Enabled_Inactive: 1, Enabled_Active: 2 },
      FlightPlanSegmentType: { Departure: 0, Enroute: 1, Arrival: 2, Approach: 3, Destination: 4 },
      LegDefinitionFlags: { None: 0, DirectTo: 1, VectorsToFinal: 2, MissedApproach: 4 },
      AltitudeRestrictionType: { Unused: 0, At: 1, AtOrAbove: 2, AtOrBelow: 3, Between: 4 },
      NavSourceType: { Nav: 0, Gps: 1 },
      MagVar: {
        trueToMagnetic(deg, _lat, _lon) { return ((deg - (simvars['MAGVAR'] || 0)) % 360 + 360) % 360; },
        magneticToTrue(deg, _lat, _lon) { return ((deg + (simvars['MAGVAR'] || 0)) % 360 + 360) % 360; }
      },
      ICAO: {
        getIdent: (icao) => String(icao || '').slice(7).trim(),
        getFacilityType: (icao) => String(icao || '').charAt(0)
      },
      FacilityType: { Airport: 'A', VOR: 'V', NDB: 'N', Intersection: 'W', USR: 'U', RWY: 'R' }
    },
    garminsdk: {
      GarminAutopilot: MockGarminAutopilot,
      GarminNavToNavManager: MockGarminNavToNavManager,
      GarminVNavComputer: MockGarminVNavComputer,
      NavIndicatorController: MockNavIndicatorController,
      GarminMapKeys: { Range: 'range' },
      ApproachType: { APPROACH_TYPE_ILS: 4, APPROACH_TYPE_LOCALIZER: 5 }
    },
    g1000nximfd: context === 'MFD' ? { G1000Autopilot: MockG1000Autopilot } : undefined,
    g1000nxipfd: context === 'PFD' ? {
      AltitudeAlertController: MockAltitudeAlertController,
      AltAlertState: { DISABLED: 0, ARMED: 1, WITHIN_1000: 2, WITHIN_200: 3, CAPTURED: 4, DEVIATION_200: 5 }
    } : undefined
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  vm.runInNewContext(bundleCode, sandbox, { filename: 'wtg1000-nxi-enhancements.js' });
  const PluginCls = registeredPlugins[0];
  assert.ok(PluginCls, `Plugin must register in ${context} context`);
  const pluginInst = new PluginCls({ bus, fms: null, menuSystem: null, viewService: null });
  pluginInst.onInstalled();

  return {
    sandbox, simvars, dataStore, localStore, bus, mfdEl, pfdEl, bodyEl,
    registeredPlugins, pluginInst,
    getSimVarWrites: () => simvarWrites,
    resetSimVarWrites: () => { simvarWrites = 0; simvarWriteLog.length = 0; },
    simvarWriteLog
  };
}

let totalChecks = 0;
const suiteResults = [];
function suite(name, fn) {
  const t0 = Date.now();
  try {
    const count = fn();
    const n = typeof count === 'number' ? count : 1;
    totalChecks += n;
    suiteResults.push({ name, ok: true, n, ms: Date.now() - t0 });
    console.log(`  PASS: ${name} (${n} checks, ${Date.now() - t0}ms)`);
  } catch (err) {
    suiteResults.push({ name, ok: false, err });
    console.error(`  FAIL: ${name}\n    ${err && err.stack ? err.stack : err}`);
    process.exitCode = 1;
  }
}

console.log(`Running deterministic fuzz & invariant suite (seed=${SEED})...`);

// =========================================================================
// 1. ALT Outer & Inner Knob Property-Based Fuzzer (1,000 randomized trials)
// =========================================================================
suite('fuzz_alt_knob_1000_trials', () => {
  const rng = makeRng(SEED ^ 0xA170001);
  const env = createSandbox({ context: 'MFD' });
  const { sandbox, simvars, mfdEl } = env;
  const mgr = new sandbox.msfssdk.AltitudeSelectManager();
  mgr.minValue = -1000;
  mgr.maxValue = 50000;
  mgr.incrSmall = 100;
  mgr.incrLarge = 1000;
  mgr.lockAltToStepOnIncr = true;
  mgr.altitudeHoldSlotSimVar = 'AUTOPILOT ALTITUDE LOCK VAR:1';

  let checks = 0;
  for (let t = 0; t < 1000; t++) {
    // Generate random descent stepdowns (2..5) + random missed approach climbs (1..3)
    const descentFeet = [];
    const missedFeet = [];
    const nDesc = rng.int(2, 5);
    for (let i = 0; i < nDesc; i++) descentFeet.push(rng.int(6, 65) * 100 + (rng.bool(0.3) ? rng.int(1, 9) * 10 : 0));
    const nMiss = rng.int(1, 3);
    for (let i = 0; i < nMiss; i++) missedFeet.push(rng.int(20, 75) * 100 + (rng.bool(0.4) ? 500 : 0));

    const deletedLegIdx = rng.bool(0.3) ? rng.int(0, nDesc - 1) : -1;
    const legs = [];
    for (let i = 0; i < nDesc; i++) {
      const isDel = i === deletedLegIdx;
      legs.push({
        leg: { fixIcao: `W      STP0${i}`, altDesc: 1, altitude1: descentFeet[i] * 0.3048 },
        verticalData: isDel
          ? { altDesc: 0, altitude1: 0, isUserConstraint: true }
          : { altDesc: 1, altitude1: descentFeet[i] * 0.3048 },
        flags: 0
      });
    }
    for (let i = 0; i < nMiss; i++) {
      legs.push({
        leg: { fixIcao: `W      MAP0${i}`, altDesc: 1, altitude1: missedFeet[i] * 0.3048 },
        verticalData: { altDesc: 1, altitude1: missedFeet[i] * 0.3048 },
        flags: 4 // MissedApproach
      });
    }

    const activeDescent = new Set();
    for (let i = 0; i < nDesc; i++) {
      if (i !== deletedLegIdx) activeDescent.add(Math.round(descentFeet[i]));
    }
    const missedOnly = new Set(missedFeet.map(x => Math.round(x)).filter(x => !activeDescent.has(x) && x % 1000 !== 0));

    const minMode = rng.pick([0, 1, 1, 2, 3]);
    const da = rng.int(40, 220) * 10; // e.g., 400..2200
    const dh = rng.int(10, 40) * 10;  // 100..400
    const rwyElevFt = rng.int(10, 1500);
    simvars['L:WT_MINIMUMS_MODE'] = minMode;
    simvars['DECISION ALTITUDE MSL'] = (minMode === 1 || minMode === 3) ? da : 0;
    simvars['DECISION HEIGHT'] = minMode === 2 ? dh : 0;
    const activeMin = (minMode === 1 || minMode === 3) ? da : (minMode === 2 ? Math.round(rwyElevFt + dh) : null);

    // Simulate MSFS 2024 native `this.stops` populated with BARO mins
    mgr.stops = (minMode === 1 && rng.bool(0.5))
      ? { length: 1, peek: () => da }
      : { length: 0, peek: () => undefined };

    mfdEl.fms = {
      hasPrimaryFlightPlan: () => true,
      approachDetails: createSubject({ isLoaded: true, runway: { elevation: rwyElevFt * 0.3048 } }),
      flightPhase: createSubject({ isApproachActive: true }),
      getPrimaryFlightPlan: () => ({
        activeLateralLeg: 0,
        getSegmentFromLeg: () => ({ segmentType: 3, segmentIndex: 1 }),
        segmentsOfType: (tp) => tp === 3 ? [{ segmentIndex: 1, legs }] : []
      })
    };

    const svPool = [
      rng.int(-10, 100) * 100,
      rng.int(0, 80) * 100 + 500,
      activeMin ?? 780,
      descentFeet[0],
      rng.int(1, 50) * 100 + 40
    ];
    const sv = Math.max(-1000, Math.min(50000, Math.round(rng.pick(svPool))));
    const delta = rng.pick([-2, -1, -1, -1, 0, 1, 1, 1, 2]);
    const useLarge = rng.pick([true, true, true, false, 'DynamicSmall']);
    simvars['AUTOPILOT ALTITUDE LOCK VAR:1'] = sv;

    mgr.changeSelectedAltitude(sv, delta, useLarge);
    const out = simvars['AUTOPILOT ALTITUDE LOCK VAR:1'];

    // Universal invariants
    assert.ok(typeof out === 'number' && Number.isFinite(out), `Trial ${t}: non-finite output ${out}`);
    assert.ok(out >= -1000 && out <= 50000, `Trial ${t}: out of bounds ${out}`);
    if (delta === 0) {
      assert.equal(out, sv, `Trial ${t}: delta=0 must not change altitude`);
      checks++;
      continue;
    }
    if (delta > 0) assert.ok(out >= sv, `Trial ${t}: delta>0 decreased alt ${sv} -> ${out}`);
    if (delta < 0) assert.ok(out <= sv, `Trial ${t}: delta<0 increased alt ${sv} -> ${out}`);

    // Outer knob UP invariant: NEVER stops on descent stepdowns, missed-approach non-1000s, or non-1000 mins
    if (useLarge === true && delta === 1 && sv < 50000) {
      if (sv % 100 !== 0 || activeDescent.has(sv) || (activeMin !== null && sv === activeMin)) {
        const exp1000 = Math.min(50000, Math.ceil((sv + 1) / 1000) * 1000);
        assert.equal(out, exp1000, `Trial ${t}: outer UP from stop/non-100 ${sv} must snap to ${exp1000}, got ${out}`);
      } else {
        // Non-stepdown 100-ft offset (e.g. 2500) preserved: 2500 -> 3500!
        const expOffset = Math.min(50000, sv + 1000);
        assert.equal(out, expOffset, `Trial ${t}: outer UP from non-stepdown ${sv} must preserve offset -> ${expOffset}, got ${out}`);
      }
    }

    // Outer knob DOWN invariant: NEVER stops on missed-approach-only altitudes
    if (useLarge === true && delta === -1 && sv > -1000) {
      if (missedOnly.has(out) && out !== activeMin && out !== sv - 1000) {
        assert.fail(`Trial ${t}: outer DOWN from ${sv} snagged on missed-approach-only altitude ${out}!`);
      }
    }

    // MSFS 2024 DynamicSmall string must NOT be treated as 1,000-ft outer knob
    if (useLarge === 'DynamicSmall' && Math.abs(delta) === 1 && sv > 0 && sv < 49000) {
      assert.ok(Math.abs(out - sv) <= 200, `Trial ${t}: DynamicSmall jumped ${Math.abs(out - sv)} ft (${sv} -> ${out})`);
    }
    checks++;
  }
  mfdEl.fms = null;
  return checks;
});

// =========================================================================
// 2. Stock AFCS & Altitude Alerter State-Machine Fuzzer (500 trials)
// =========================================================================
suite('fuzz_stock_afcs_and_alerter_500_trials', () => {
  const rng = makeRng(SEED ^ 0xAFC5002);
  const mfdEnv = createSandbox({ context: 'MFD' });
  const pfdEnv = createSandbox({ context: 'PFD' });
  let checks = 0;

  // S1 + S6: G1000Autopilot.onAfterUpdate & TO/GA disarm
  const ap = new mfdEnv.sandbox.g1000nximfd.G1000Autopilot();
  for (let i = 0; i < 100; i++) {
    const ext = rng.bool(0.2);
    ap.externalAutopilotInstalled.set(ext);
    const prevApp = ap.approachUpdatedCount;
    const prevNav = ap.navUpdatedCount;
    ap.onAfterUpdate();
    if (!ext) {
      assert.equal(ap.approachUpdatedCount, prevApp + 1, 'S1: updateApproachModeState must run');
      assert.equal(ap.navUpdatedCount, prevNav + 1, 'S1: updateNavModeState must run');
    } else {
      assert.equal(ap.approachUpdatedCount, prevApp, 'S1: external AP must not run Garmin mode updates');
    }

    // Arm random modes from non-TO/GA vertical mode and verify TO/GA clears them
    ap.apValues.verticalActive.set(rng.pick([2, 3, 4, 5]));
    const latArm = rng.pick([3, 5, 6, 7]);
    const vertArm = rng.pick([6, 7, 8]);
    ap.apValues.lateralArmed.set(latArm);
    ap.apValues.verticalArmed.set(vertArm);
    ap.verticalApproachArmed = 8;
    ap.altCapArmed = true;
    ap.togaPressed();
    assert.equal(ap.apValues.lateralArmed.get(), 0, 'S6: TO/GA must clear lateralArmed');
    assert.equal(ap.apValues.verticalArmed.get(), 0, 'S6: TO/GA must clear verticalArmed');
    assert.equal(ap.verticalApproachArmed, 0, 'S6: TO/GA must clear verticalApproachArmed');
    assert.equal(ap.altCapArmed, true, 'S6: TO/GA must preserve ALTS arming');
    checks++;
  }

  // S2 + S7: APAltCapDirector direction alignment & Selected Alt change abort
  const APAltCap = mfdEnv.sandbox.msfssdk.APAltCapDirector;
  for (let i = 0; i < 150; i++) {
    const cur = rng.int(500, 18000);
    const diff = rng.pick([-150, -80, -40, 40, 80, 150]);
    const tgt = cur + diff;
    const vsAway = diff > 0 ? -rng.int(200, 1500) : rng.int(200, 1500);
    const vsToward = -vsAway;
    assert.equal(APAltCap.shouldActivate(vsAway, tgt, cur), false, `S2: must NOT capture moving away cur=${cur} tgt=${tgt} vs=${vsAway}`);
    // When within |vs/6| moving toward target, capture IS allowed
    if (Math.abs(diff) <= Math.abs(vsToward / 6)) {
      assert.equal(APAltCap.shouldActivate(vsToward, tgt, cur), true, `S2: must capture moving toward cur=${cur} tgt=${tgt} vs=${vsToward}`);
    }
    // S7: changing selectedAltitude while Active must deactivate capture
    const selSub = createSubject(tgt);
    const capDir = new APAltCap({ selectedAltitude: selSub });
    capDir.activate();
    assert.equal(capDir.state, 2);
    selSub.set(tgt + rng.pick([-1000, -100, 100, 1000]));
    capDir.update();
    assert.equal(capDir.state, 0, 'S7: changing selectedAltitude during ALTS capture must deactivate capture');
    checks++;
  }

  // S3: AltitudeAlertController post-takeoff auto-arm & hand-flying ±200 ft deviation
  const aac = new pfdEnv.sandbox.g1000nxipfd.AltitudeAlertController();
  for (let i = 0; i < 150; i++) {
    const selAlt = rng.int(20, 150) * 100;
    aac.selectedAltitude = selAlt;
    aac.targetAltitude = selAlt;
    aac.isOnGround = true;
    aac.altitude = 100;
    aac.altitudeLocked = false; // Hand-flying!
    aac.updateAltitudeAlerter();
    assert.equal(aac.alerterState.get(), 0, 'S3: DISABLED on ground');

    // Liftoff without touching ALT knob!
    aac.isOnGround = false;
    aac.altitude = selAlt - 1500;
    aac.updateAltitudeAlerter();
    assert.equal(aac.alerterState.get(), 1, 'S3: must auto-arm after takeoff without touching ALT knob');

    // Climb into WITHIN_1000, then descend back >1010 ft away -> must re-arm
    aac.altitude = selAlt - 500;
    aac.updateAltitudeAlerter();
    assert.equal(aac.alerterState.get(), 2, 'S3: WITHIN_1000');
    aac.altitude = selAlt - 1200;
    aac.updateAltitudeAlerter();
    assert.equal(aac.alerterState.get(), 1, 'S3: WITHIN_1000 must reset to ARMED when delta > 1010');

    // Capture level-off while hand-flying (altitudeLocked = false), then drift ±250 ft -> DEVIATION_200!
    aac.altitude = selAlt - 150;
    aac.updateAltitudeAlerter();
    aac.altitude = selAlt;
    aac.updateAltitudeAlerter();
    assert.equal(aac.alerterState.get(), 4, 'S3: CAPTURED');
    aac.altitude = selAlt + rng.pick([-260, 260]);
    aac.updateAltitudeAlerter();
    assert.equal(aac.alerterState.get(), 5, 'S3: hand-flying ±200 ft deviation must trigger DEVIATION_200');
    checks++;
  }

  // S4, S8, C12: VNV button sync, VS 100-fpm default, APPitchDirector inactive guard
  const vnavComp = new mfdEnv.sandbox.garminsdk.GarminVNavComputer();
  for (let i = 0; i < 100; i++) {
    mfdEnv.simvars['L:XMLVAR_VNAVButtonValue'] = 1;
    if (rng.bool()) vnavComp.tryActivate(); else vnavComp.tryDeactivate();
    assert.equal(mfdEnv.simvars['L:XMLVAR_VNAVButtonValue'], 0, 'S4: VNV button SimVar must reset to 0 when inactive');

    const vsDir = new mfdEnv.sandbox.msfssdk.APVSDirector({});
    vsDir.activate();
    assert.equal(vsDir.vsIncrement, 100, 'S8: APVSDirector must default vsIncrement to 100 FPM');

    const pitchDir = new mfdEnv.sandbox.msfssdk.APPitchDirector();
    pitchDir.state = 0; // Inactive
    pitchDir.onKeyIntercepted({ key: 'AP_PITCH_REF_INC_UP' });
    assert.equal(pitchDir.pitchSetCount, 0, 'C12: Inactive APPitchDirector must ignore pitch increment keys');
    pitchDir.state = 2; // Active
    pitchDir.onKeyIntercepted({ key: 'AP_PITCH_REF_INC_UP' });
    assert.equal(pitchDir.pitchSetCount, 1, 'C12: Active APPitchDirector must process pitch increment keys');
    checks++;
  }
  return checks;
});

// =========================================================================
// 3. Nav-to-Nav Runway 36 (000 deg) & Course Geometry Fuzzer (360 degrees)
// =========================================================================
suite('fuzz_nav_to_nav_000_deg_localizer_360_trials', () => {
  const mfdEnv = createSandbox({ context: 'MFD' });
  const mgr = new mfdEnv.sandbox.garminsdk.GarminNavToNavManager();
  let checks = 0;
  for (let deg = 0; deg < 360; deg++) {
    mfdEnv.simvars['NAV ACTIVE FREQUENCY:1'] = 109.3;
    mfdEnv.simvars['NAV HAS LOCALIZER:1'] = 1;
    mfdEnv.simvars['NAV LOCALIZER:1'] = deg;
    mfdEnv.simvars['NAV SIGNAL:1'] = 100;
    mfdEnv.simvars['NAV CDI:1'] = 0;
    mfdEnv.simvars['PLANE HEADING DEGREES MAGNETIC'] = deg;
    mgr.canArmIndex = 1;
    mgr.nav1Localizer = { isValid: true, course: deg * Math.PI / 180 };
    mgr.nav1Cdi = { isValid: true, deviation: 0 };
    mgr.currentHeading = deg;
    assert.equal(mgr.canLocActivate(), true, `B2: Localizer course ${deg} deg (rad=${deg * Math.PI / 180}) must be activatable!`);
    checks++;
  }
  // B7: Radio failure (NAV ACTIVE FREQUENCY:1 = 0) must clear stale localizer and reject activation!
  mfdEnv.simvars['NAV ACTIVE FREQUENCY:1'] = 0;
  assert.equal(mgr.canLocActivate(), false, 'B7: Failed NAV1 (freq=0) must NOT keep stale localizer activatable!');
  checks++;
  return checks;
});

// =========================================================================
// 4. Map Zoom Focus Guard State-Machine Fuzzer on real `window.garminsdk` (300 trials)
// =========================================================================
suite('fuzz_map_zoom_focus_guard_300_trials', () => {
  const rng = makeRng(SEED ^ 0x2004004);
  const env = createSandbox({ context: 'MFD' });
  const { sandbox } = env;

  const userSetting = { value: 11 };
  let localRange = 11;

  class MockMapRangeController {
    constructor() { this.useSetting = createSubject(true); }
    setRangeIndex(idx, bypassUserSetting = false) {
      if (!bypassUserSetting && this.useSetting.get()) userSetting.value = idx;
      localRange = idx;
      return idx;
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
      this.context.getController('range').setRangeIndex(rng.int(15, 22));
    }
  }

  sandbox.garminsdk.MapRangeController = MockMapRangeController;
  sandbox.garminsdk.MapFlightPlanFocusRTRController = MockMapFlightPlanFocusRTRController;
  assert.equal(sandbox.__WTG1000_MAP_ZOOM_GUARD__.installMapRangeFocusGuard(), true);

  const rangeCtrl = new MockMapRangeController();
  const focusCtrl = new MockMapFlightPlanFocusRTRController(rangeCtrl);
  let expectedUserRange = 11;
  let checks = 0;

  for (let i = 0; i < 300; i++) {
    const action = rng.int(0, 5);
    if (action === 0) {
      focusCtrl.onMapProjectionChanged(null, 1);
    } else if (action === 1) {
      focusCtrl._active = true;
      rangeCtrl.useSetting.set(false);
      focusCtrl.onIsFocusActiveChanged(true);
      focusCtrl.isRangeTargetUpdatePending = true;
    } else if (action === 2) {
      focusCtrl._active = false;
      rangeCtrl.useSetting.set(true);
      focusCtrl.onIsFocusActiveChanged(false);
    } else if (action === 3) {
      focusCtrl.onBeforeUpdated();
    } else if (action === 4) {
      // Simulate focus update firing even if useSetting happened to be true (worst-case race!)
      if (focusCtrl._active) focusCtrl.updateRangeTargetFromFocus();
    } else {
      // Explicit user zoom while unfocused
      if (!focusCtrl._active && rangeCtrl.useSetting.get()) {
        expectedUserRange = rng.int(5, 16);
        rangeCtrl.setRangeIndex(expectedUserRange);
      }
    }
    assert.equal(userSetting.value, expectedUserRange, `Trial ${i}: NavMap mapMfdRangeIndex clobbered (expected ${expectedUserRange}, got ${userSetting.value})`);
    checks++;
  }
  return checks;
});

// =========================================================================
// 5. Aircraft Detection Matrix & Mutual Exclusion (200+ combinations)
// =========================================================================
suite('fuzz_aircraft_detection_matrix', () => {
  const env = createSandbox({ context: 'MFD' });
  const { simvars, sandbox } = env;
  const eisH = sandbox.__WTG1000_EIS_HELPER__;
  const g36H = sandbox.__WTG1000_G36_HELPER__;

  const cases = [
    // [TITLE, ATC MODEL, ATC TYPE, ENGINES, expected: 'baron'|'g36'|'ct182t'|'none']
    ['Beechcraft Baron G58 Asobo', 'TT:ATCCOM.AC_MODEL_BE58.0.text', 'BEECH', 2, 'baron'],
    ['Private Livery N5800', 'TT:ATCCOM.AC_MODEL_BE58.0.text', 'BEECH', 2, 'baron'],
    ['Baron 58 Custom', 'G58', 'BEECH', 2, 'baron'],
    ['Textron Aviation Bonanza G36', 'TT:ATCCOM.AC_MODEL_BE36.0.text', 'BEECH', 1, 'g36'],
    ['Charter N36AB', 'TT:ATCCOM.AC_MODEL_BE36.0.text', 'BEECH', 1, 'g36'],
    ['Bonanza G36 Improvement Project', 'G36', 'BEECH', 1, 'g36'],
    ['Carenado C182T G1000NXi', '$$:CT182T', 'CT182T', 1, 'ct182t'],
    ['Custom Skylane N248JW', 'TT:ATCCOM.AC_MODEL_CT182T.0.text', 'CESSNA', 1, 'ct182t'],
    ['Cessna Skyhawk G1000 Asobo', 'TT:ATCCOM.AC_MODEL_C172.0.text', 'CESSNA', 1, 'none'],
    ['COWS DA42-VI', 'DA42', 'DIAMOND', 2, 'none'],
    ['Diamond DA62 Asobo', 'DA62', 'DIAMOND', 2, 'none'],
    ['Diamond DA40NG', 'DA40', 'DIAMOND', 1, 'none'],
    ['Cirrus SR22T G6', 'SR22', 'CIRRUS', 1, 'none'],
    ['Cessna 208B Grand Caravan EX', 'C208', 'CESSNA', 1, 'none'],
    ['Kodiak 100 Series II', 'K100', 'DAHER', 1, 'none'],
    ['Beechcraft V35 Bonanza', 'BE35', 'BEECH', 1, 'none'],
    ['Beechcraft F33A Bonanza', 'BE33', 'BEECH', 1, 'none'],
    ['Beechcraft Bonanza B36TC', 'B36TC', 'BEECH', 1, 'none'],
    ['Beechcraft Bonanza A36TC Turbo', 'A36TC', 'BEECH', 1, 'none'],
    ['Beechcraft Bonanza B36TP Turbine', 'B36TP', 'BEECH', 1, 'none'],
    ['Single Engine Baron Typo', 'TT:ATCCOM.AC_MODEL_BE58.0.text', 'BEECH', 1, 'none']
  ];

  let checks = 0;
  for (const [title, model, type, eng, exp] of cases) {
    simvars['TITLE'] = title;
    simvars['ATC MODEL'] = model;
    simvars['ATC TYPE'] = type;
    simvars['NUMBER OF ENGINES'] = eng;
    const isBaron = eisH.isBaronG58Airframe();
    const isG36 = g36H.isBonanzaG36Airframe();
    const isCt = eisH.isCarenadoCT182TAirframe();
    const matchCount = (isBaron ? 1 : 0) + (isG36 ? 1 : 0) + (isCt ? 1 : 0);
    assert.ok(matchCount <= 1, `Mutual exclusion violated for "${title}" / "${model}": baron=${isBaron} g36=${isG36} ct=${isCt}`);
    assert.equal(isBaron, exp === 'baron', `Baron match wrong for "${title}" / "${model}"`);
    assert.equal(isG36, exp === 'g36', `G36 match wrong for "${title}" / "${model}"`);
    assert.equal(isCt, exp === 'ct182t', `CT182T match wrong for "${title}" / "${model}"`);
    checks++;
  }
  return checks;
});

// =========================================================================
// 6. Bonanza G36 Leaning Pointer & CT182T Gauge Replacement Fuzzer (500 trials)
// =========================================================================
suite('fuzz_g36_leaning_and_ct182t_gauges_500_trials', () => {
  const rng = makeRng(SEED ^ 0x6360006);
  const env = createSandbox({ context: 'MFD' });
  const { sandbox, simvars } = env;
  const g36H = sandbox.__WTG1000_G36_HELPER__;
  const eisH = sandbox.__WTG1000_EIS_HELPER__;
  let checks = 0;

  // Fuzz 450 G36 leaning pointer states & transitions
  for (let i = 0; i < 450; i++) {
    const alt = rng.int(-500, 18000);
    const rpm = rng.int(0, 2900);
    const ff = rng.next() * 32;
    const res1 = g36H.wteG36LeaningTarget(alt, rpm, ff, false, false);
    assert.ok(typeof res1.show === 'boolean');
    assert.ok(Number.isFinite(res1.target) && res1.target > 0 && res1.target < 40);
    if (rpm <= 500) assert.equal(res1.show, false, 'Engine idle/off must not show leaning pointer');

    // Critical hysteresis invariant: Cruise Climb at 2511..2530 RPM must NEVER flip to MPC on next tick!
    if (rpm >= 2511 && rpm <= 2530 && res1.show && !res1.mpc) {
      const res2 = g36H.wteG36LeaningTarget(alt, rpm, ff, res1.show, res1.mpc);
      assert.equal(res2.mpc, false, `G36 CC at rpm=${rpm} alt=${alt} falsely flipped to MPC!`);
      assert.equal(res2.target, res1.target, `G36 CC target jumped from ${res1.target} to ${res2.target}!`);
      // Leaning back to 11 GPH must hide pointer!
      const resLean = g36H.wteG36LeaningTarget(alt, rpm, 11.0, res2.show, res2.mpc);
      assert.equal(resLean.show, false, `G36 CC leaned to 11 GPH at rpm=${rpm} stayed latched ON!`);
    }
    checks++;
  }

  // Fuzz 50 CT182T panel.xml gauge ordering permutations (MANIN before RPM, BUS VOLTS before Fuel)
  simvars['TITLE'] = 'Carenado C182T G1000NXi';
  simvars['ATC MODEL'] = '$$:CT182T';
  simvars['NUMBER OF ENGINES'] = 1;
  for (let i = 0; i < 50; i++) {
    const numExpr = (v) => ({ getValueAsNumber: () => v });
    const manGauge = { id: 'MANIN_Gauge', gaugeType: 'Circular', title: 'MAN IN', maximum: numExpr(35), colorZones: [{ color: 'green', begin: numExpr(15), end: numExpr(25) }] };
    const rpmGauge = { id: 'Piston_RPMGauge', gaugeType: 'Circular', title: 'RPM', maximum: numExpr(3000), colorZones: [{ color: 'green', begin: numExpr(2100), end: numExpr(2700) }] };
    const voltsGauge = { id: 'Bus_Volts', gaugeType: 'DoubleHorizontal', title: 'VOLTS', maximum: numExpr(32), colorZones: [] };
    const altLoadGauge = { id: 'Alt_Load', gaugeType: 'DoubleHorizontal', title: 'ALT LOAD', maximum: numExpr(100), colorZones: [] };
    const fuelGauge = { id: 'Piston_FuelGauge', gaugeType: 'DoubleHorizontal', title: 'FUEL QTY', maximum: numExpr(35), colorZones: [{ color: 'green', begin: numExpr(8), end: numExpr(35) }] };

    const sysArr = rng.bool() ? [manGauge, rpmGauge, voltsGauge, altLoadGauge, fuelGauge] : [altLoadGauge, voltsGauge, fuelGauge, manGauge, rpmGauge];
    const origParser = sandbox.DOMParser;
    sandbox.DOMParser = class {
      parseFromString(xml) {
        return {
          getElementsByTagName(tag) {
            const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
            return m ? [{ tag, innerXml: m[1] }] : [];
          }
        };
      }
    };
    try {
      const gc = { enginePage: [], leanPage: [voltsGauge, fuelGauge], systemPage: sysArr };
      const inst = {
        airframeOptions: { gaugeConfig: gc },
        gaugeFactory: {
          _parseConfig(el) {
            const matches = el.innerXml.match(/<Gauge>[\s\S]*?<\/Gauge>/g) || [];
            return matches.map(gXml => ({
              replacedXml: gXml,
              id: gXml.includes('Piston_RPMGauge') ? 'Piston_RPMGauge' : (gXml.includes('Piston_FuelGauge') ? 'Piston_FuelGauge' : 'Other')
            }));
          }
        }
      };
      eisH.applyCarenadoCT182TEisFixes(inst);
      // MANIN_Gauge and Bus_Volts and Alt_Load must NEVER be overwritten!
      assert.ok(gc.systemPage.includes(manGauge), 'MANIN_Gauge must NEVER be replaced by RPM gauge!');
      assert.ok(gc.systemPage.includes(voltsGauge), 'Bus_Volts must NEVER be replaced by Fuel gauge!');
      assert.ok(gc.systemPage.includes(altLoadGauge), 'Alt_Load must NEVER abort scanning for Fuel gauge!');
      // Real RPM & Fuel gauges MUST be replaced!
      const replacedRpm = gc.systemPage.find(g => g.replacedXml && g.replacedXml.includes('Piston_RPMGauge'));
      const replacedFuel = gc.systemPage.find(g => g.replacedXml && g.replacedXml.includes('Piston_FuelGauge'));
      assert.ok(replacedRpm, 'Piston_RPMGauge must be fixed regardless of array position');
      assert.ok(replacedFuel, 'Piston_FuelGauge must be fixed regardless of preceding DoubleHorizontal gauges');
      assert.ok(replacedFuel.replacedXml.includes('<Maximum>40</Maximum>'), 'CT182T Fuel gauge must use aligned 40-gal scale');
    } finally {
      sandbox.DOMParser = origParser;
    }
    checks++;
  }
  return checks;
});

// =========================================================================
// 7. Chunked DataStorage Persistence Fuzzing (100 trials, strict 2048B limit!)
// =========================================================================
suite('fuzz_chunked_datastorage_user_wpts_100_trials', () => {
  const rng = makeRng(SEED ^ 0xD570007);
  const env = createSandbox({ context: 'MFD' });
  const { sandbox, dataStore, localStore } = env;
  const pHelper = sandbox.__WTG1000_PERSIST_HELPER__;
  assert.ok(pHelper, '__WTG1000_PERSIST_HELPER__ must be exposed');

  let checks = 0;
  for (let t = 0; t < 100; t++) {
    const count = t === 0 ? 0 : (t === 99 ? 100 : rng.int(1, 60));
    const wpts = [];
    for (let i = 0; i < count; i++) {
      const id = 'U' + String(i).padStart(4, '0');
      wpts.push({
        ident: id,
        icao: 'U      ' + id,
        lat: Number((-60 + rng.next() * 120).toFixed(5)),
        lon: Number((-179 + rng.next() * 358).toFixed(5)),
        name: `WPT ${i} <TEST & "QUOTE"> ${'X'.repeat(rng.int(0, 12))}`
      });
    }
    // SetStoredData enforces strict 2048-byte MSFS DataStorage limit!
    pHelper.saveStoredUserWaypoints(wpts);
    for (const [k, v] of dataStore.entries()) {
      assert.ok(Buffer.byteLength(v, 'utf8') <= DATASTORAGE_LIMIT_BYTES, `Key ${k} exceeded ${DATASTORAGE_LIMIT_BYTES}B!`);
    }
    // Simulate full MSFS restart (wipe localStorage completely!)
    localStore.clear();
    const loaded = pHelper.loadStoredUserWaypoints();
    assert.equal(loaded.length, Math.min(count, 100), `Trial ${t}: lost user waypoints across restart (expected ${count}, got ${loaded.length})`);
    if (count > 0) {
      assert.equal(loaded[0].ident, wpts[0].ident);
      assert.equal(loaded[loaded.length - 1].ident, wpts[loaded.length - 1].ident);
    }
    checks++;
  }
  return checks;
});

// =========================================================================
// 8. Double-Load Singleton Guard & Normal-Flight Failure Engine Invariant
// =========================================================================
suite('invariant_double_load_and_zero_normal_flight_side_effects', () => {
  const env = createSandbox({ context: 'PFD' });
  const { sandbox, bodyEl, registeredPlugins } = env;
  const initialPluginCount = registeredPlugins.length;
  const initialFe = sandbox.__WTG1000_FAILURE_ENGINE__;
  const initialEis = sandbox.__WTG1000_EIS_HELPER__;
  assert.ok(initialFe && initialEis);

  // Evaluate bundle a SECOND time into the same sandbox -> must exit immediately!
  vm.runInNewContext(bundleCode, sandbox, { filename: 'wtg1000-nxi-enhancements-dup.js' });
  assert.equal(registeredPlugins.length, initialPluginCount, 'Double-load must NOT register a duplicate plugin');
  assert.strictEqual(sandbox.__WTG1000_FAILURE_ENGINE__, initialFe, 'Double-load must NOT clobber __WTG1000_FAILURE_ENGINE__');
  assert.strictEqual(sandbox.__WTG1000_EIS_HELPER__, initialEis, 'Double-load must NOT clobber __WTG1000_EIS_HELPER__');

  // Normal-flight zero-side-effect invariant: pre-existing Cold & Dark native Red-X flags must NOT be stripped!
  const airspeedEl = createMockElement('div', 'airspeed data-failed');
  const altEl = createMockElement('div', 'altimeter failed-instr');
  const hsiEl = createMockElement('div', 'hsi-rose-container failed-instr');
  bodyEl.appendChild(airspeedEl);
  bodyEl.appendChild(altEl);
  bodyEl.appendChild(hsiEl);

  env.resetSimVarWrites();
  if (typeof initialFe.refresh === 'function') initialFe.refresh();
  if (typeof initialFe.refresh === 'function') initialFe.refresh();

  assert.equal(airspeedEl.classList.contains('data-failed'), true, 'Normal flight must NOT strip native .data-failed on .airspeed');
  assert.equal(altEl.classList.contains('failed-instr'), true, 'Normal flight must NOT strip native .failed-instr on .altimeter');
  assert.equal(hsiEl.classList.contains('failed-instr'), true, 'Normal flight must NOT strip native .failed-instr on .hsi-rose-container');
  assert.equal(env.getSimVarWrites(), 0, `Normal flight repeat ticks must execute 0 SimVar writes (got ${env.getSimVarWrites()})`);

  return 7;
});

// =========================================================================
// 9. COM Facility Label Deduplication & Radio Status Fuzzer (300 trials)
// =========================================================================
suite('fuzz_com_label_dedupe_and_status_300_trials', () => {
  const rng = makeRng(SEED ^ 0xC041009);
  const env = createSandbox({ context: 'PFD' });
  const { sandbox, simvars } = env;
  const comH = sandbox.__WTG1000_COM_HELPER__;
  assert.ok(comH && typeof comH.formatComFacilityLabel === 'function', '__WTG1000_COM_HELPER__ must be exposed');

  const idents = ['', 'KPAE', 'PAINE', 'PAINE TOWER', 'SEATTLE APPROACH', 'ATIS', 'NONE', 'UNKNOWN', 'COM', 'ACTIVE', 'OFF', 'UNICOM 0', 'KSEA ATIS', 'A'.repeat(30)];
  const types = ['', 'TWR', 'TOWER', 'GND', 'APP', 'DEP', 'CTR', 'CLR', 'ATIS', 'CTAF', 'UNICOM', 'UNKNOWN', 'NONE'];
  const names = ['', 'PAINE FIELD', 'SEATTLE TACOMA INTL', 'ARLINGTON MUNI TOWER', 'OFF', 'NONE'];
  let checks = 0;

  for (let i = 0; i < 300; i++) {
    const idx = rng.bool() ? 1 : 2;
    const status = rng.pick([0, 0, 0, 0, 1, 2, 3]); // 0 = OK, >0 = failed/invalid/off
    const freq = rng.bool(0.1) ? 121.5 : Number((118 + rng.next() * 18).toFixed(3));
    const ident = rng.pick(idents);
    const type = rng.pick(types);
    const name = rng.pick(names);

    simvars[`COM STATUS:${idx}`] = status;
    simvars[`COM ACTIVE FREQUENCY:${idx}`] = freq;
    simvars[`COM ACTIVE FREQ IDENT:${idx}`] = ident;
    simvars[`COM ACTIVE FREQ TYPE:${idx}`] = type;
    simvars[`COM ACTIVE FREQ NAME:${idx}`] = name;

    const label = comH.formatComFacilityLabel(idx);
    assert.ok(typeof label === 'string', 'Label must always be string');
    assert.ok(label.length <= 22, `Label length ${label.length} exceeded 22 chars: "${label}"`);
    if (status > 0) {
      assert.equal(label, '', `COM STATUS=${status} (failed/off) must yield empty label, got "${label}"`);
    } else {
      // Never duplicate trailing type word (e.g., "ATIS ATIS" or "PAINE TOWER TOWER")
      assert.ok(!/\b(TOWER|ATIS|GROUND|APPROACH|DEPARTURE|CENTER|CTAF|UNICOM)\s+\1\b/.test(label), `Duplicate type token in "${label}"`);
      // Junk tokens must never leak as standalone labels
      assert.ok(!/^(NONE|UNKNOWN|OFF|ACTIVE|COM|UNICOM 0)$/.test(label), `Junk token leaked: "${label}"`);
    }
    checks++;
  }
  return checks;
});

// =========================================================================
// 10. Baron G58 Twin Dial Color-Zone, NaN & Prop-Sync Fuzzer (200 trials)
// =========================================================================
suite('fuzz_baron_twin_dial_and_prop_sync_200_trials', () => {
  const rng = makeRng(SEED ^ 0xB580010);
  const env = createSandbox({ context: 'MFD' });
  const { sandbox } = env;
  const eisH = sandbox.__WTG1000_EIS_HELPER__;
  assert.ok(eisH && typeof eisH.wteBuildTwinDial === 'function', 'wteBuildTwinDial must be exposed');

  const container = createMockElement('div');
  const dial = eisH.wteBuildTwinDial(container, {
    kind: 'rpm',
    min: 500,
    max: 3000,
    quantum: 10,
    title: 'RPM',
    showSync: true,
    zones: [
      { color: 'green', begin: 1800, end: 2700 },
      { color: 'yellow', begin: 2500, end: 2700 }, // Overlaps green — painter's order MUST pick yellow!
      { color: 'red', begin: 2700, end: 3000 }     // Overlaps boundary 2700 — painter's order MUST pick red!
    ]
  });

  // Locate readout text elements & syncGroup inside SVG tree
  const svg = container.children[0].children[0];
  const texts = svg.children.filter(c => c.tagName === 'TEXT');
  const readL = texts[texts.length - 2];
  const readR = texts[texts.length - 1];
  const groups = svg.children.filter(c => c.tagName === 'G');
  const syncGroup = groups[0]; // syncGroup is created before needleL & needleR

  let checks = 0;

  // Test NaN / Infinity resilience first (must not throw or corrupt text/transform)
  dial.setLeft(2400);
  dial.setRight(2400);
  const goodL = readL.textContent;
  for (const bad of [NaN, Infinity, -Infinity, undefined, null, 'bad']) {
    dial.setLeft(bad);
    dial.setRight(bad);
    assert.equal(readL.textContent, goodL, `Invalid input ${String(bad)} must be ignored`);
    assert.ok(!String(syncGroup.getAttribute('transform') || '').includes('NaN'), 'Sync transform must never contain NaN');
    checks++;
  }

  for (let i = 0; i < 194; i++) {
    const lRpm = rng.int(0, 3500);
    const rRpm = rng.int(0, 3500);
    dial.setLeft(lRpm);
    dial.setRight(rRpm);

    // Painter's order color invariants + overspeed clamping
    const checkColor = (rpm, el) => {
      const fill = el.getAttribute('fill');
      if (rpm >= 2700) assert.equal(fill, 'red', `RPM=${rpm} (incl. overspeed) must be red, got ${fill}`);
      else if (rpm >= 2500) assert.equal(fill, 'yellow', `RPM=${rpm} in overlapping yellow/green zone must be yellow, got ${fill}`);
      else assert.equal(fill, 'white', `RPM=${rpm} must have white readout, got ${fill}`);
    };
    checkColor(lRpm, readL);
    checkColor(rRpm, readR);

    // Prop sync deflection must always stay finite and within [-90, +90] degrees
    const tf = String(syncGroup.getAttribute('transform') || '');
    const m = tf.match(/rotate\(([-\d.]+)/);
    assert.ok(m, `Missing sync transform: ${tf}`);
    const deg = Number(m[1]);
    assert.ok(Number.isFinite(deg) && deg >= -90.01 && deg <= 90.01, `Sync angle ${deg} out of [-90, 90]`);
    checks++;
  }
  return checks;
});

// =========================================================================
// 11. Nearest Airport Submenu Criteria Fuzzer (300 trials)
// =========================================================================
suite('fuzz_nearest_airport_criteria_300_trials', () => {
  const rng = makeRng(SEED ^ 0xA140011);
  const env = createSandbox({ context: 'MFD' });
  const { sandbox } = env;
  const subH = sandbox.__WTG1000_SUBMENU_HELPER__;
  assert.ok(subH && typeof subH.matchesNearestAirportCriteria === 'function', '__WTG1000_SUBMENU_HELPER__ must be exposed');

  const surfaceOptions = [2, 2 | 4, 8, 2 | 4 | 8]; // Hard Only, Hard/Soft, Water, Any
  const hardSurfaces = [0, 4, 16, 17, 18, 21, 23];
  const softSurfaces = [1, 3, 5, 6, 7, 8, 9, 12, 13];
  const waterSurfaces = [2, 24];
  let checks = 0;

  for (let i = 0; i < 300; i++) {
    const minLenFt = rng.pick([0, 1000, 1500, 2000, 3000, 3000, 5000, 8000]);
    const surfMask = rng.pick(surfaceOptions);
    const airportClass = rng.pick([1, 1, 2, 3, 4, 5]); // 4=HeliportOnly, 5=Private
    const nRwys = airportClass === 4 ? 0 : rng.int(0, 3);
    const runways = [];
    for (let r = 0; r < nRwys; r++) {
      const catPick = rng.pick(['hard', 'soft', 'water']);
      const surf = catPick === 'hard' ? rng.pick(hardSurfaces) : (catPick === 'water' ? rng.pick(waterSurfaces) : rng.pick(softSurfaces));
      const lenFt = rng.int(400, 10000);
      runways.push({ length: lenFt * 0.3048, surface: surf, _cat: catPick === 'hard' ? 2 : (catPick === 'water' ? 8 : 4), _lenFt: lenFt });
    }
    const fac = { icao: `A      T${String(i).padStart(3, '0')}`, airportClass, runways };
    const got = subH.matchesNearestAirportCriteria(fac, { minLengthFt: minLenFt, surfaceTypes: surfMask });

    if (airportClass === 4 || airportClass === 5 || runways.length === 0) {
      assert.equal(got, false, `Trial ${i}: Heliport/Private/0-runway airport (class=${airportClass}) must ALWAYS be filtered out`);
    } else {
      const expected = runways.some(rw => rw._lenFt >= minLenFt - 0.05 && (rw._cat & surfMask) !== 0);
      assert.equal(got, expected, `Trial ${i}: minLen=${minLenFt} surfMask=${surfMask} got=${got} expected=${expected}`);
    }
    checks++;
  }
  return checks;
});

// =========================================================================
// 12. Out-of-Range Localizer / VOR CDI, GS & Ident Invariant Fuzzer (300 trials)
// =========================================================================
suite('fuzz_out_of_range_loc_cdi_gs_and_ident_300_trials', () => {
  const rng = makeRng(SEED ^ 0x10C0012);
  const env = createSandbox({ context: 'PFD' });
  const { sandbox, simvars } = env;

  let lastPubToFrom = null;
  let lastPubLoc = null;
  let lastPubGs = null;
  const pub = {
    publishToFrom(tf) { lastPubToFrom = tf; },
    publishObsHeading() {},
    publishLocalizer(l) { lastPubLoc = l; },
    publishGlideslope(g) { lastPubGs = g; }
  };
  const proc = new sandbox.msfssdk.NavProcessor(pub);
  const nic = new sandbox.garminsdk.NavIndicatorController(env.bus);
  const comH = sandbox.__WTG1000_COM_HELPER__;
  assert.ok(comH && typeof comH.syncNavRadioIdentVisibility === 'function', 'syncNavRadioIdentVisibility must be exposed');

  // Wire mock #NavComBox #Left so every trial also fuzzes NAV1 vs NAV2 ident independence
  const nav1Ident = { textContent: 'IPWT', style: { display: '' } };
  const nav2Ident = { textContent: 'SEA', style: { display: '' } };
  const navRows = [
    { classList: { contains: () => false }, querySelector: (s) => s === '.navcom-ident' ? nav1Ident : null },
    { classList: { contains: () => false }, querySelector: (s) => s === '.navcom-ident' ? nav2Ident : null }
  ];
  const origQs = sandbox.document.querySelector;
  sandbox.document.querySelector = (sel) => (sel === '#NavComBox #Left' ? { querySelectorAll: () => navRows } : origQs(sel));

  let checks = 0;
  try {
    // Attach live bus watcher on first call
    nic.updateSensitivity();

    for (let i = 0; i < 300; i++) {
      const inRange = rng.bool(0.5);
      const hasGs = inRange && rng.bool(0.6);
      const hasLoc = inRange && rng.bool(0.8);
      const sig = inRange ? rng.int(1, 256) : 0;
      const toFrom = inRange ? rng.pick([1, 2]) : 0;
      const gsErr = hasGs ? rng.int(-150, 150) / 100 : 0;
      const nav2InRange = rng.bool(0.5);

      simvars['NAV SIGNAL:1'] = sig;
      simvars['NAV HAS NAV:1'] = inRange ? 1 : 0;
      simvars['NAV HAS LOCALIZER:1'] = hasLoc ? 1 : 0;
      simvars['NAV HAS GLIDE SLOPE:1'] = hasGs ? 1 : 0;
      simvars['NAV TOFROM:1'] = toFrom;
      simvars['NAV GLIDE SLOPE ERROR:1'] = gsErr;
      simvars['NAV IDENT:1'] = 'IPWT';
      simvars['NAV SIGNAL:2'] = nav2InRange ? rng.int(1, 256) : 0;
      simvars['NAV HAS NAV:2'] = nav2InRange ? 1 : 0;
      simvars['NAV IDENT:2'] = 'SEA';

      // Alternate between CDI switch (with stale in-range state) and live bus transition staying on NAV1
      const viaLiveBusOnly = (i % 3 === 0);
      nic.activeSourceIndex = 0;
      proc.navSources[0].toFrom = toFrom;
      proc.navSources[0].hasLocalizer = hasLoc;
      proc.navSources[0].hasGlideslope = hasGs;
      proc.navSources[0].glideslopeAngle = hasGs ? 3.0 : 0;

      lastPubToFrom = null; lastPubLoc = null; lastPubGs = null;
      if (viaLiveBusOnly) {
        env.bus.getPublisher().pub('nav_signal_1', sig);
        env.bus.getPublisher().pub('nav_glideslope_1', hasGs);
      } else {
        // Seed stale in-range state (simulating earlier flight leg before going out of range on GPS!)
        nic.navStates[0].toFrom = 1;
        nic.navStates[0].hasLocalizer = true;
        nic.navStates[0].hasGlideslope = true;
        proc.switchCdiSrc(0);
        nic.updateSensitivity();
        nic.updateComponentsData();
      }
      comH.syncNavRadioIdentVisibility();

      if (!inRange) {
        if (!viaLiveBusOnly) {
          assert.equal(lastPubToFrom, 0, `Trial ${i}: N1 switchCdiSrc MUST publish VorToFrom.OFF (0) when out of range`);
          assert.equal(lastPubLoc && lastPubLoc.isValid, false, `Trial ${i}: N3 switchCdiSrc MUST publish localizer isValid=false when out of range`);
          assert.equal(lastPubGs && lastPubGs.isValid, false, `Trial ${i}: N4 switchCdiSrc MUST publish glideslope isValid=false when out of range`);
        }
        assert.equal(nic.navStates[0].toFrom, 0, `Trial ${i}: NavIndicatorController MUST force toFrom=OFF (no false centered needle!)`);
        assert.equal(nic.navStates[0].hasLocalizer, false, `Trial ${i}: NavIndicatorController MUST clear hasLocalizer when out of range`);
        assert.equal(nic.navStates[0].hasGlideslope, false, `Trial ${i}: NavIndicatorController MUST clear hasGlideslope when out of range (show NO GS)`);
        assert.equal(nic.vdi.noStr.get(), 'NO', `Trial ${i}: Out-of-range VDI MUST show NO GS`);
        assert.equal(nav1Ident.style.display, 'none', `Trial ${i}: Out-of-range NAV1 IPWT must stay hidden even when nav2InRange=${nav2InRange}`);
      } else {
        if (!viaLiveBusOnly) {
          assert.equal(lastPubToFrom, toFrom, `Trial ${i}: In-range switchCdiSrc must publish live toFrom=${toFrom}`);
        }
        assert.equal(nic.navStates[0].toFrom, toFrom, `Trial ${i}: In-range toFrom must match live=${toFrom}`);
        assert.equal(nic.navStates[0].hasLocalizer, hasLoc);
        assert.equal(nic.navStates[0].hasGlideslope, hasGs);
        assert.equal(nic.vdi.noStr.get(), hasGs ? '' : 'NO', `Trial ${i}: VDI NO GS must match live hasGs=${hasGs}`);
        assert.equal(nav1Ident.style.display, '', `Trial ${i}: In-range NAV1 IPWT must be visible`);
      }
      assert.equal(nav2Ident.style.display, nav2InRange ? '' : 'none', `Trial ${i}: NAV2 SEA ident must track NAV2 signal independently`);
      checks++;
    }
  } finally {
    sandbox.document.querySelector = origQs;
  }
  return checks;
});

if (process.exitCode) {
  console.error(`\nFUZZ SUITE FAILED (seed=${SEED})`);
  process.exit(process.exitCode);
}
console.log(`\nALL ${suiteResults.length}/${suiteResults.length} FUZZ & INVARIANT SUITES PASSED (${totalChecks} randomized/invariant checks, seed=${SEED})!`);
