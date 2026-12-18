#!/usr/bin/env node
/**
 * Local EIS harness server: runs the plugin's real source in a browser, no sim needed.
 *
 *   node dev/serve.mjs            # then open http://localhost:5173
 *   node dev/serve.mjs --port 8080
 *
 * - /dev-bundle.js is assembled on every request straight from src/wtg1000-nxi-enhancements/*.js
 *   (same order as scripts/assemble.mjs), with one addition: a window.__WTE_DEV__ object that
 *   exposes every top-level function and const, so the harness can call internals directly.
 *   Nothing is written to disk; the real package bundle is untouched.
 * - Saving any file under src/ or dev/ reloads the open harness page (server-sent events).
 * - No dependencies beyond Node 18+.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const srcDir = path.join(repoRoot, 'src', 'wtg1000-nxi-enhancements');
const portArg = process.argv.indexOf('--port');
const port = portArg > 0 ? Number(process.argv[portArg + 1]) : 5173;

const REGISTER_LINE = '    sdk.registerPlugin(WTG1000NxiEnhancementsPlugin);';

function buildDevBundle() {
  const files = fs.readdirSync(srcDir).filter(f => f.endsWith('.js')).sort();
  const parts = files.map(f => fs.readFileSync(path.join(srcDir, f), 'utf8').replace(/\r\n/g, '\n'));
  let code = parts.join('\n');
  // Every top-level (4-space indented) function and const/let inside the IIFE.
  const names = new Set();
  for (const p of parts) {
    for (const m of p.matchAll(/^ {4}function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) names.add(m[1]);
    for (const m of p.matchAll(/^ {4}(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm)) names.add(m[1]);
  }
  const entries = [...names].sort().map(n => `        ${n}: (typeof ${n} !== 'undefined' ? ${n} : undefined)`).join(',\n');
  const exportBlock = `    try {\n        window.__WTE_DEV__ = {\n${entries}\n        };\n    } catch (e) { console.error('dev export failed', e); }\n`;
  if (!code.includes(REGISTER_LINE)) {
    throw new Error('dev/serve.mjs: plugin registration line not found; update REGISTER_LINE');
  }
  code = code.replace(REGISTER_LINE, exportBlock + REGISTER_LINE);
  return { code, files, count: names.size };
}

const clients = new Set();
let timer = null;
function notifyReload(what) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    console.log(`[harness] change in ${what}; reloading ${clients.size} page(s)`);
    for (const res of clients) res.write('data: reload\n\n');
  }, 80);
}
for (const dir of [srcDir, __dirname]) {
  fs.watch(dir, { recursive: false }, (_ev, file) => notifyReload(file || dir));
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.xml': 'application/xml' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  try {
    if (url.pathname === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('data: hello\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (url.pathname === '/dev-bundle.js') {
      const { code, files, count } = buildDevBundle();
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
      res.end(code + `\n//# dev bundle: ${files.length} modules, ${count} exports\n`);
      return;
    }
    let rel = url.pathname === '/' ? '/dev/harness.html' : url.pathname;
    const file = path.resolve(repoRoot, '.' + decodeURIComponent(rel));
    if (!file.startsWith(repoRoot) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end(String(e && e.stack || e));
  }
});

server.listen(port, () => {
  console.log(`[harness] http://localhost:${port}  (serving ${path.relative(process.cwd(), repoRoot) || '.'}; watching src/ and dev/)`);
});
