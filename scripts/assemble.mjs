#!/usr/bin/env node
/**
 * Cross-platform assembler & integrity checker for wtg1000-nxi-enhancements.
 *
 * Usage:
 *   node scripts/assemble.mjs          # Assemble src/ -> package bundle + regenerate layout.json & manifest.json size
 *   node scripts/assemble.mjs --check  # CI verification: bundle matches src/, valid UTF-8 no-BOM layout.json, pure ASCII manifest.json, valid XML
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const srcDir = path.join(repoRoot, 'src', 'wtg1000-nxi-enhancements');
const pkgDir = path.join(repoRoot, 'wtg1000-nxi-enhancements');
const bundlePath = path.join(pkgDir, 'html_ui', 'WTG1000NxiEnhancements', 'wtg1000-nxi-enhancements.js');
const xmlPath = path.join(pkgDir, 'html_ui', 'Plugins', 'wtg1000-nxi-enhancements.xml');
const layoutPath = path.join(pkgDir, 'layout.json');
const manifestPath = path.join(pkgDir, 'manifest.json');

const checkMode = process.argv.includes('--check');

function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

function normalizeLf(str) {
  return str.replace(/\r\n/g, '\n');
}

function listFilesRecursive(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results.sort();
}

function toWindowsFileTime(msSinceEpoch) {
  // Windows FILETIME: 100-nanosecond intervals since 1601-01-01T00:00:00Z
  return BigInt(Math.floor(msSinceEpoch)) * 10000n + 116444736000000000n;
}

// 1. Read & assemble all src/wtg1000-nxi-enhancements/*.js modules in numeric order
if (!fs.existsSync(srcDir)) {
  fail(`Source directory missing: ${srcDir}`);
}
const modFiles = fs.readdirSync(srcDir)
  .filter(f => f.endsWith('.js'))
  .sort();
if (modFiles.length === 0) {
  fail(`No .js modules found in ${srcDir}`);
}

const assembledCrlf = modFiles
  .map(f => normalizeLf(fs.readFileSync(path.join(srcDir, f), 'utf8')).replace(/\n/g, '\r\n'))
  .join('\r\n');

if (!checkMode) {
  // Write assembled bundle (UTF-8 without BOM)
  fs.mkdirSync(path.dirname(bundlePath), { recursive: true });
  fs.writeFileSync(bundlePath, assembledCrlf, 'utf8');

  // Regenerate layout.json (UTF-8 without BOM)
  const pkgFiles = listFilesRecursive(pkgDir).filter(f => {
    const base = path.basename(f);
    return base !== 'layout.json' && base !== 'manifest.json';
  });
  let totalBytes = 0;
  const content = pkgFiles.map(f => {
    const stat = fs.statSync(f);
    totalBytes += stat.size;
    return {
      path: path.relative(pkgDir, f).replace(/\\/g, '/'),
      size: stat.size,
      date: Number(toWindowsFileTime(stat.mtimeMs))
    };
  });
  const layoutText = JSON.stringify({ content }, null, 4) + '\r\n';
  fs.writeFileSync(layoutPath, layoutText, 'utf8');

  // Update manifest.json total_package_size
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const totalWithLayout = totalBytes + fs.statSync(layoutPath).size;
  manifest.total_package_size = String(totalWithLayout).padStart(20, '0');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 4) + '\r\n', 'utf8');

  console.log(`Assembled ${modFiles.length} modules -> ${path.relative(repoRoot, bundlePath)} (${Buffer.byteLength(assembledCrlf, 'utf8')} bytes)`);
  console.log(`Updated layout.json (${content.length} files, UTF-8 no-BOM) and manifest.json (v${manifest.package_version})`);
  process.exit(0);
}

// --- CHECK MODE (CI) ---
// A. Verify bundle matches assembled src/ modules (line-ending agnostic so LF checkouts on Linux pass cleanly)
if (!fs.existsSync(bundlePath)) {
  fail(`Missing bundle: ${bundlePath}`);
}
const currentBundleRaw = fs.readFileSync(bundlePath);
if (currentBundleRaw.length >= 3 && currentBundleRaw[0] === 0xEF && currentBundleRaw[1] === 0xBB && currentBundleRaw[2] === 0xBF) {
  fail('wtg1000-nxi-enhancements.js contains a UTF-8 BOM. Save as UTF-8 without BOM.');
}
const currentBundleNorm = normalizeLf(currentBundleRaw.toString('utf8'));
const expectedNorm = normalizeLf(assembledCrlf);
if (currentBundleNorm !== expectedNorm) {
  fail(
    'Bundle is out of sync with src/wtg1000-nxi-enhancements/*.js!\n' +
    'Edit files under src/wtg1000-nxi-enhancements/ and run `node scripts/assemble.mjs` before committing.'
  );
}

// B. Verify layout.json has NO UTF-8 BOM, valid JSON, and lists all package files
const layoutRaw = fs.readFileSync(layoutPath);
if (layoutRaw.length === 0 || layoutRaw[0] !== 0x7B) {
  fail(`layout.json must be UTF-8 without BOM starting with '{' (0x7B), got first byte 0x${(layoutRaw[0] ?? 0).toString(16)}.`);
}
let layout;
try {
  layout = JSON.parse(layoutRaw.toString('utf8'));
} catch (e) {
  fail(`layout.json is invalid JSON: ${e.message}`);
}
if (!layout || !Array.isArray(layout.content) || layout.content.length < 2) {
  fail('layout.json must contain a non-empty "content" array.');
}
const pkgFiles = listFilesRecursive(pkgDir)
  .filter(f => path.basename(f) !== 'layout.json' && path.basename(f) !== 'manifest.json')
  .map(f => path.relative(pkgDir, f).replace(/\\/g, '/'));
const layoutPaths = new Set(layout.content.map(e => e.path));
for (const rel of pkgFiles) {
  if (!layoutPaths.has(rel)) {
    fail(`layout.json is missing package file: ${rel}`);
  }
}
for (const entry of layout.content) {
  const full = path.join(pkgDir, entry.path);
  if (!fs.existsSync(full)) {
    fail(`layout.json references non-existent file: ${entry.path}`);
  }
  const actualSize = fs.statSync(full).size;
  // Allow minor CRLF vs LF byte difference on Linux git checkouts when core.autocrlf converts line endings
  const lfSize = Buffer.byteLength(normalizeLf(fs.readFileSync(full, 'utf8')), 'utf8');
  const crlfSize = Buffer.byteLength(normalizeLf(fs.readFileSync(full, 'utf8')).replace(/\n/g, '\r\n'), 'utf8');
  if (entry.size !== actualSize && entry.size !== lfSize && entry.size !== crlfSize) {
    fail(`layout.json size mismatch for ${entry.path}: layout=${entry.size}, actual=${actualSize} (LF=${lfSize}, CRLF=${crlfSize}). Run \`node scripts/assemble.mjs\`.`);
  }
}

// C. Verify manifest.json is valid JSON & pure ASCII (no BOM, no non-ASCII characters)
const manifestRaw = fs.readFileSync(manifestPath);
if (manifestRaw[0] !== 0x7B) {
  fail('manifest.json must be UTF-8 without BOM starting with "{".');
}
for (let i = 0; i < manifestRaw.length; i++) {
  if (manifestRaw[i] > 0x7F) {
    fail(`manifest.json contains non-ASCII byte 0x${manifestRaw[i].toString(16)} at offset ${i}. Keep manifest.json pure ASCII for MSFS compatibility.`);
  }
}
let manifest;
try {
  manifest = JSON.parse(manifestRaw.toString('utf8'));
} catch (e) {
  fail(`manifest.json is invalid JSON: ${e.message}`);
}
if (!manifest.package_version || !manifest.title) {
  fail('manifest.json missing package_version or title.');
}

// D. Verify plugin registration XML references the JS script cleanly
const xmlText = fs.readFileSync(xmlPath, 'utf8');
if (!xmlText.includes('wtg1000-nxi-enhancements.js')) {
  fail('html_ui/Plugins/wtg1000-nxi-enhancements.xml does not reference wtg1000-nxi-enhancements.js.');
}

console.log(`CHECK OK: ${modFiles.length} modules in sync, layout.json (${layout.content.length} files, no BOM), manifest.json (v${manifest.package_version}, pure ASCII).`);
