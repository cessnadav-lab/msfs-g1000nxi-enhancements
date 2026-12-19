#!/usr/bin/env node
/**
 * Static MSFS / Working Title G1000 NXi footgun linter.
 * Scans src/wtg1000-nxi-enhancements/*.js to catch recurring MSFS-specific traps
 * (wrong SDK globals, ObjectSubject missing .get(), underscore regex traps,
 * 0-radian truthiness bugs, nonexistent SimVars/userData keys, wrong DOM selectors).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const srcDir = path.join(repoRoot, 'src', 'wtg1000-nxi-enhancements');

const files = fs.readdirSync(srcDir)
  .filter(f => f.endsWith('.js'))
  .sort();

const violations = [];

function checkLine(file, lineNum, line, ruleId, regex, message, allowRegex = null) {
  if (regex.test(line) && (!allowRegex || !allowRegex.test(line))) {
    violations.push({ file, lineNum, ruleId, message, snippet: line.trim().slice(0, 110) });
  }
}

for (const file of files) {
  const fullPath = path.join(srcDir, file);
  const content = fs.readFileSync(fullPath, 'utf8');
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

    // 1. Live MSFS exports `window.garminsdk`, never rely solely on `window.msfsGarminsdk`
    checkLine(
      file, i + 1, line, 'no-solo-msfsGarminsdk',
      /\bwindow\.msfsGarminsdk\b/,
      'Use window.garminsdk first (window.garminsdk || window.msfsGarminsdk) — stock garminsdk.js exports window.garminsdk.',
      /window\.garminsdk|candidates|garminsdk/i
    );

    // 2. fms.approachDetails is an ObjectSubject in WTG1000; never read .runway / .isActive directly
    checkLine(
      file, i + 1, line, 'no-direct-approachDetails-prop',
      /\bfms\.approachDetails\.(runway|isActive|isLoaded|type|referenceFacility)\b/,
      'fms.approachDetails is an ObjectSubject — unwrap via fms.approachDetails.get() first.'
    );

    // 3. Underscore word-boundary trap on MSFS TT:ATCCOM.AC_MODEL_* strings
    checkLine(
      file, i + 1, line, 'no-word-boundary-ac-model',
      /\\b(BE58|BE36|G58|G36|CT182T)\\b/,
      '\\b fails next to underscore in TT:ATCCOM.AC_MODEL_BE58/BE36 — use (?:^|[^A-Z0-9])...(?:[^A-Z0-9]|$).'
    );

    // 4. 0-radian Runway 36 localizer course truthiness bug
    checkLine(
      file, i + 1, line, 'no-truthy-loc-course',
      /&&\s*loc\.course(?:\s*&&|\s*\))/,
      'loc.course === 0 (000 deg / Rwy 36) is falsy — use typeof loc.course === "number" && isFinite(loc.course).'
    );

    // 5. Nonexistent SimVar / userData key traps
    checkLine(
      file, i + 1, line, 'no-nonexistent-approach-active-lvar',
      /L:WTGarmin_Approach_Active/,
      'L:WTGarmin_Approach_Active does not exist in stock WTG1000 — use fms.flightPhase.get().isApproachActive.'
    );
    checkLine(
      file, i + 1, line, 'no-nonexistent-approach-details-userdata',
      /getUserData\(\s*['"]approach_details['"]\s*\)/,
      'FlightPlan has no "approach_details" userData key — read fms.approachDetails.get().'
    );

    // 6. AirportClassMask.HelipadOnly typo (real SDK key is HeliportOnly)
    checkLine(
      file, i + 1, line, 'no-helipad-only-typo',
      /\.HelipadOnly\b/,
      'Typo: SDK enum is AirportClassMask.HeliportOnly (16), not HelipadOnly.'
    );

    // 7. Wrong stock DOM selector for Vertical Deviation without .verticaldev-box
    checkLine(
      file, i + 1, line, 'vdev-selector-must-include-verticaldev-box',
      /querySelector\([^)]*\.vertical-deviation/,
      'Stock WTG1000 VerticalDeviation renders .verticaldev-box — include .verticaldev-box in selector.',
      /\.verticaldev-box/
    );
  }
}

// 8. Verify 00-header.js version banner matches manifest.json package_version
const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'wtg1000-nxi-enhancements', 'manifest.json'), 'utf8'));
const headerText = fs.readFileSync(path.join(srcDir, '00-header.js'), 'utf8');
if (!headerText.includes(`Version: ${manifest.package_version}`)) {
  violations.push({
    file: '00-header.js',
    lineNum: 3,
    ruleId: 'header-version-sync',
    message: `Header comment must mention "Version: ${manifest.package_version}" to stay in sync with manifest.json.`,
    snippet: headerText.split(/\r?\n/)[2] || ''
  });
}

if (violations.length > 0) {
  console.error(`STATIC LINT FAILED (${violations.length} violation(s)):`);
  for (const v of violations) {
    console.error(`  [${v.ruleId}] ${v.file}:${v.lineNum} — ${v.message}\n    > ${v.snippet}`);
  }
  process.exit(1);
}

console.log(`STATIC LINT PASSED: ${files.length} source modules clean (0 MSFS footgun violations).`);
