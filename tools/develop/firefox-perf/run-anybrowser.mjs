// One run of the heavy-Beam scenario in any browser: Chrome, Safari, the everyday Firefox. No profiler and no automation
// protocol: a local proxy in front of a served build injects page/driver.js, the page runs the scenario itself and posts
// its numbers back. For a profile, long tasks per phase and the heavier scenarios, use run.mjs (Firefox only).
//
//   node tools/develop/firefox-perf/run-anybrowser.mjs --out <dir> [--app http://127.0.0.1:3417] [--label run]
//     [--browser chrome-dedicated|chrome|firefox|safari|none] [--mode cycle|fill]
//     [--rays 24] [--restart 6] [--watch 200] [--textKB 150] [--pace 4] [--batch 1] [--adaptive off]
//     [--h2] [--port 8917] [--h2port 8799] [--timeout 1800]
//
//   --browser  chrome-dedicated (default): a Chrome of its own, with a throwaway profile in <out> and background
//              throttling off, closed at the end. chrome, firefox, safari: a tab in the everyday browser (macOS `open`),
//              which must stay visible. none: prints the URL to open by hand
//   --mode     cycle (default): fill, then --restart rays regenerated at token pace for up to --watch seconds.
//              fill: the fill alone, recorded by page/probe-fill.js
//   --h2       serves the mock over HTTP/2 (self-signed, made in <out>): every ray streams at once, as with a vendor API.
//              For chrome-dedicated, which is told to accept the certificate (or none, with a browser started to accept
//              it). Without it a browser opens 6 connections to the mock, so 6 rays stream at a time
//
// Needs service.mjs running and a served build (serve.sh). Prints one summary line per report. Writes
// <out>/<label>-filled.json, <label>-done.json or <label>-error.json, and on a traced build <label>-aixlog.json
// (report.mjs reads them). Exit code 1 when the run failed or did not report in --timeout seconds.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import path from 'node:path';

import { summaryLine } from './report.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf('--' + name); if (i < 0) return fallback; const v = argv[i + 1]; return v === undefined || v.startsWith('--') ? true : v; };
const OUT = opt('out', null); if (!OUT) throw new Error('--out <dir> is required');
const APP = new URL(opt('app', 'http://127.0.0.1:3417'));
const LABEL = String(opt('label', 'run')), BROWSER = String(opt('browser', 'chrome-dedicated')), MODE = String(opt('mode', 'cycle'));
const PORT = Number(opt('port', 8917)), H2 = !!opt('h2', false), H2_PORT = Number(opt('h2port', 8799));
const SERVICE_PORT = 8797, CONTROL = 'http://127.0.0.1:8798'; // service.mjs
const EVERYDAY = { chrome: 'Google Chrome', firefox: 'Firefox', safari: 'Safari' };
const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (BROWSER !== 'chrome-dedicated' && BROWSER !== 'none' && !EVERYDAY[BROWSER]) throw new Error(`--browser ${BROWSER}: chrome-dedicated, chrome, firefox, safari or none`);
if (H2 && EVERYDAY[BROWSER]) throw new Error('--h2 needs --browser chrome-dedicated (or none): an everyday browser does not accept the self-signed certificate');

fs.mkdirSync(OUT, { recursive: true });
const PAGE = new URL('./page/', import.meta.url);
const pageScript = (name) => fs.readFileSync(new URL(name, PAGE));
const log = (text) => console.log(`${new Date().toTimeString().slice(0, 8)} ${text}`);


// --- the page that seeds the origin, then opens the app: the app boots once, on the finished seed ---

const SEED_PAGE = `<!doctype html><title>perf run: seeding</title><body style="font: 14px system-ui; margin: 24px">Seeding the perf run...<script>
(async () => {
  const P = new URLSearchParams(location.search), n = (k, d) => P.has(k) ? Number(P.get(k)) : d, HUGE = 'openai-gpt-5-sim-huge';
  const cfg = { label: P.get('label'), rays: n('rays', 24), restart: n('restart', 6), watch: n('watch', 200), textKB: n('textKB', 150), pace: n('pace', 4), batch: n('batch', 1),
    adaptive: P.get('adaptive') || 'off', mode: P.get('mode') || 'cycle', service: P.get('service'), control: P.get('control'), stage: 'run' };
  try { const names = indexedDB.databases ? (await indexedDB.databases()).map(d => d.name) : ['keyval-store'];
    await Promise.all(names.filter(Boolean).map(name => new Promise(r => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => r(); }))); } catch {}
  localStorage.clear();
  const seed = {
    'app-models': { state: { llms: [], sources: [{ id: 'openai', label: 'OpenAI', vId: 'openai', setup: { oaiHost: cfg.service, oaiKey: 'sk-sim-local', oaiOrg: '', csf: true } }] }, version: 5 },
    'app-module-beam': { state: { lastConfig: { id: 'current', name: '', rayLlmIds: Array(cfg.rays).fill(HUGE), gatherLlmId: HUGE, gatherFactoryId: 'fuse' }, cardScrolling: false }, version: 1 },
    'app-ux-labs': { state: { labsAdaptiveRendering: cfg.adaptive }, version: 2 },
    'app-ui': { state: { actionCounters: { 'beam-wizard': 1, 'models-setup-first-visit': 1 } }, version: 3 },
  };
  for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, JSON.stringify(v));
  sessionStorage.setItem('__driver', JSON.stringify(cfg));
  location.replace('/');
})();
</script>`;
const DONE_PAGE = '<!doctype html><title>perf run done</title><body style="font: 14px system-ui; margin: 24px">This perf run is done. The tab can be closed.<script>setTimeout(() => window.close(), 500);</script>';


// --- the proxy: the served build, plus the driver in its HTML and the endpoints the driver calls ---

let finished = null; // resolves with the last report: done or error
const whenFinished = new Promise(resolve => { finished = resolve; });
const body = (req) => new Promise(resolve => { const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8'))); });
const script = (res, name) => { res.setHeader('content-type', 'text/javascript'); res.setHeader('cache-control', 'no-store'); res.end(pageScript(name)); };
const html = (res, text) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(text); };

const proxy = http.createServer(async (req, res) => {
  const url = req.url ?? '/';
  if (url.startsWith('/__driver.js')) return script(res, 'driver.js');
  if (url.startsWith('/__probe-stalls.js')) return script(res, 'probe-stalls.js');
  if (url.startsWith('/__probe-fill.js')) return script(res, 'probe-fill.js');
  if (url.startsWith('/__seed')) return html(res, SEED_PAGE);
  if (url.startsWith('/__done')) return html(res, DONE_PAGE);
  if (req.method === 'POST' && url === '/__report') {
    try {
      const report = JSON.parse(await body(req));
      const file = path.join(OUT, `${report.label}-${report.phase}.json`);
      fs.writeFileSync(file, JSON.stringify(report, null, 1));
      log(summaryLine(report, file));
      if (report.phase === 'done' || report.phase === 'error') finished(report);
    } catch (error) { log('unreadable report: ' + error.message); }
    return res.end('ok');
  }
  if (req.method === 'POST' && url.startsWith('/__aixlog')) {
    const label = new URL(url, 'http://x').searchParams.get('label') ?? LABEL, trace = await body(req);
    fs.writeFileSync(path.join(OUT, `${label}-aixlog.json`), trace);
    log(`${label}: trace ${(trace.length / 1e6).toFixed(1)} MB -> ${path.join(OUT, `${label}-aixlog.json`)}`);
    return res.end('ok');
  }
  const upstream = http.request({ host: APP.hostname, port: APP.port, method: req.method, path: url, headers: { ...req.headers, host: APP.host, 'accept-encoding': 'identity' } }, (ur) => {
    const headers = { ...ur.headers };
    if (!(headers['content-type'] ?? '').includes('text/html')) { res.writeHead(ur.statusCode ?? 502, headers); return ur.pipe(res); }
    const chunks = []; ur.on('data', c => chunks.push(c)); ur.on('end', () => {
      const page = Buffer.concat(chunks).toString('utf8').replace('<head>', '<head><script src="/__driver.js"></script>');
      delete headers['content-length']; delete headers['etag'];
      headers['cache-control'] = 'no-store';
      headers['document-policy'] = 'js-profiling'; // page/probe-fill.js samples stacks where the browser can
      res.writeHead(ur.statusCode ?? 502, headers); res.end(page);
    });
  });
  upstream.on('error', (error) => { res.statusCode = 502; res.end(`run-anybrowser: ${APP.origin} does not answer (${error.message}): is serve.sh running?`); });
  req.pipe(upstream);
});

// --- the mock over HTTP/2: one connection carries any number of streams ---

function startH2Front() {
  const key = path.join(OUT, 'h2-key.pem'), cert = path.join(OUT, 'h2-cert.pem'); // a throwaway pair, made per run
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' });
  const HOP = new Set(['connection', 'host', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection']);
  const clean = (headers) => Object.fromEntries(Object.entries(headers).filter(([k]) => !k.startsWith(':') && !HOP.has(k)));
  return http2.createSecureServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert), allowHTTP1: true }, (req, res) => {
    const upstream = http.request({ host: '127.0.0.1', port: SERVICE_PORT, method: req.method, path: req.url, headers: clean(req.headers) }, (ur) => { res.writeHead(ur.statusCode ?? 502, clean(ur.headers)); ur.pipe(res); });
    upstream.on('error', () => { try { res.writeHead(502); } catch { /* sent */ } res.end(); });
    req.pipe(upstream);
  }).listen(H2_PORT, '127.0.0.1');
}


// --- run ---

let chrome = null, h2front = null;
const cleanup = () => { chrome?.kill(); chrome = null; proxy.close(); h2front?.close(); };
process.on('SIGINT', () => { cleanup(); process.exit(130); });
process.on('SIGTERM', () => { cleanup(); process.exit(143); });

for (const phase of ['filled', 'done', 'error', 'aixlog']) fs.rmSync(path.join(OUT, `${LABEL}-${phase}.json`), { force: true }); // this label's earlier run
if (H2) h2front = startH2Front();
await new Promise((resolve, reject) => proxy.once('error', reject).listen(PORT, '127.0.0.1', resolve));

const seed = new URLSearchParams({ label: LABEL, mode: MODE, service: H2 ? `https://127.0.0.1:${H2_PORT}` : `http://127.0.0.1:${SERVICE_PORT}`, control: CONTROL });
for (const name of ['rays', 'restart', 'watch', 'textKB', 'pace', 'batch', 'adaptive']) if (opt(name, null) !== null) seed.set(name, String(opt(name)));
const url = `http://127.0.0.1:${PORT}/__seed?${seed}`;
log(`proxy ${PORT} -> ${APP.origin}${H2 ? `, mock over HTTP/2 on ${H2_PORT}` : ''}`);

if (BROWSER === 'none')
  log(`open in the browser to measure, and keep its window visible: ${url}`);
else if (BROWSER === 'chrome-dedicated') {
  if (!fs.existsSync(CHROME)) throw new Error(`no Chrome at ${CHROME}: set CHROME_BIN`);
  chrome = spawn(CHROME, [
    `--user-data-dir=${path.resolve(OUT, 'chrome-profile')}`, '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
    // a covered window keeps its timers and its frames: the run measures the page, not the window's place on the desktop
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
    ...(H2 ? ['--ignore-certificate-errors'] : []),
    url,
  ], { stdio: 'ignore' });
  log(`chrome-dedicated: pid ${chrome.pid}`);
} else {
  execFileSync('open', ['-a', EVERYDAY[BROWSER], url]);
  log(`${BROWSER}: a tab in the everyday browser: keep its window visible until the run is done`);
}

const report = await Promise.race([whenFinished, new Promise(resolve => setTimeout(() => resolve(null), Number(opt('timeout', 1800)) * 1000))]);
if (!report) log(`${LABEL}: no report in ${opt('timeout', 1800)} s`);
await new Promise(resolve => setTimeout(resolve, 1500)); // the tab leaves the app for /__done
cleanup();
process.exit(report?.phase === 'done' ? 0 : 1);
