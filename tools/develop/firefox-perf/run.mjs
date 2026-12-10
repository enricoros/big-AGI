// One measured session of a heavy Beam in the test Firefox (firefox.mjs), driven over WebDriver BiDi: seed the app, fill a
// Beam of N large rays, then the actions that load the main thread - restarts while the rest stay on screen, a heavy
// history, opened reasoning, scrolling, switching chats and back, a resize, parallel merges.
//
//   node tools/develop/firefox-perf/run.mjs --out <dir> [--app http://127.0.0.1:3417] [--profile] [--interval 1] [--profileWindow 200]
//     [--rays 24] [--textKB 150] [--restart 6] [--cycles 1] [--pace 4] [--tok 1] [--batch 1] [--watch 300]
//     [--historyMB 0] [--openReasoning] [--scroll] [--navigate 0] [--resize] [--merges 0]
//     [--searches 40] [--reasoning 6] [--files 0] [--renders] [--record]
//     [--slowcpu] [--ublock <file.xpi>] [--adaptive auto|on|off|debug] [--cardScrolling true]
//
// Needs service.mjs running and a served build (serve.sh). Prints, and appends to <out>/run.log, one line per phase: the
// stalls a 50 ms timer saw, storage writes, DOM and memory growth; for a cycle also the page response time, what the
// first reply shows, the frame rate and the samples taken while the window was hidden. Each phase is a UserTiming mark
// (`phase:<name>`) in the profile. Writes into <out>:
//   run.log, console.log (the page's errors and warnings)
//   profile.json                 with --profile: the Gecko profile, read by longtasks.sh
//   renders-fill.json, renders-cycle-<n>.json   with --renders (page/probe-renders.js)
//   record.json                  with --record: the fill as page/probe-fill.js saw it, read by report.mjs
//   aixlog.json                  on a traced build (trace-patch.mjs): every update and parse, read by report.mjs
// Exit code 1 when a step failed (the ERROR line says which).
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

import { launchFirefox } from './firefox.mjs';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf('--' + name); if (i < 0) return fallback; const v = argv[i + 1]; return v === undefined || v.startsWith('--') ? true : v; };
const OUT = opt('out', null); if (!OUT) throw new Error('--out <dir> is required');
const APP = opt('app', 'http://127.0.0.1:3417');
const RAYS = Number(opt('rays', 24)), RESTART = Number(opt('restart', 6)), CYCLES = Number(opt('cycles', 1)), WATCH = Number(opt('watch', 300));
const HISTORY_MB = Number(opt('historyMB', 0)), MERGES = Number(opt('merges', 0)), NAVIGATE = Number(opt('navigate', 0));
const SERVICE = 'http://127.0.0.1:8797', CONTROL = 'http://127.0.0.1:8798'; // service.mjs
const RENDERS = !!opt('renders', false), RECORD = !!opt('record', false);
const HUGE_LLM_ID = 'openai-gpt-5-sim-huge';

fs.mkdirSync(OUT, { recursive: true });
const t00 = Date.now();
const log = (...args) => {
  const line = `[${((Date.now() - t00) / 1000).toFixed(1).padStart(6)}s] ` + args.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ');
  console.log(line);
  fs.appendFileSync(path.join(OUT, 'run.log'), line + '\n');
};
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const race = (promise, ms = 60_000) => Promise.race([promise, sleep(ms).then(() => null)]); // a busy page answers late
const control = async (query) => (await fetch(`${CONTROL}/?${new URLSearchParams(query)}`)).json();

/** The app's content process: the tab process of this profile with the most CPU time (macOS `ps`) */
function contentProcess() {
  const rows = execSync('ps -axo pid=,time=,rss=,args=').toString().split('\n')
    .filter(line => line.includes('plugin-container') && line.includes(path.join(OUT, 'ffprofile')) && / tab$/.test(line.trim()))
    .map(line => { const [pid, time, rss] = line.trim().split(/\s+/); const [m, s] = time.split(':'); return { pid, cpuS: Number(m) * 60 + Number(s), rssMB: Math.round(Number(rss) / 1024) }; })
    .sort((a, b) => b.cpuS - a.cpuS);
  return rows[0] ?? null;
}

log('config', Object.fromEntries(argv.reduce((pairs, x, i) => x.startsWith('--') ? [...pairs, [x.slice(2), argv[i + 1]?.startsWith('--') ? true : argv[i + 1] ?? true]] : pairs, [])));
await control({ mode: 'fast', textKB: opt('textKB', 150), searches: 40, reasoning: 6, files: 0, batch: 1 });

const PROFILE = !!opt('profile', false);
const { browser, close } = await launchFirefox({
  profileDir: path.join(OUT, 'ffprofile'), port: 9333 + Math.floor(Math.random() * 500),
  profilerOut: PROFILE ? path.join(OUT, 'profile.json') : null, profilerDuration: Number(opt('profileWindow', 200)), profilerInterval: Number(opt('interval', 1)),
  extraArgs: [`--width=${opt('width', 1600)}`, `--height=${opt('height', 1000)}`], log,
});

let page = null;
const phase = (name) => race(page.evaluate((n) => performance.mark('phase:' + n), name), 10_000);

let exitCode = 0;
try {
  if (opt('ublock', false)) {
    log(`ublock: installed ${await browser.installExtension(path.resolve(opt('ublock')))}`);
    await sleep(8000); // filter lists load from the bundled assets
  }
  [page] = await browser.pages();
  if (RENDERS) await page.evaluateOnNewDocument(fs.readFileSync(new URL('./page/probe-renders.js', import.meta.url), 'utf8'));
  page.on('console', (m) => { const t = m.text(); if (/error|warn|RenderDecay/i.test(m.type() + ' ' + t)) fs.appendFileSync(path.join(OUT, 'console.log'), `[${m.type()}] ${t.slice(0, 1500)}\n`); });
  page.on('pageerror', (e) => fs.appendFileSync(path.join(OUT, 'console.log'), `[pageerror] ${e?.message ?? e}\n`));

  // seed: the mock as an OpenAI service with Direct Connection, the Beam config, Labs, first-run screens done
  await page.goto(APP + '/', { waitUntil: 'load' });
  await page.evaluate((seed) => { localStorage.clear(); for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, JSON.stringify(v)); }, {
    'app-models': { state: { llms: [], sources: [{ id: 'openai', label: 'OpenAI', vId: 'openai', setup: { oaiHost: SERVICE, oaiKey: 'sk-sim-local', oaiOrg: '', csf: true } }] }, version: 5 },
    'app-module-beam': { state: { lastConfig: { id: 'current', name: '', rayLlmIds: Array(RAYS).fill(HUGE_LLM_ID), gatherLlmId: HUGE_LLM_ID, gatherFactoryId: 'fuse' }, cardScrolling: opt('cardScrolling', 'false') === 'true' }, version: 1 },
    'app-ux-labs': { state: { labsAdaptiveRendering: opt('adaptive', 'auto') }, version: 2 },
    'app-ui': { state: { actionCounters: { 'beam-wizard': 1, 'models-setup-first-visit': 1 } }, version: 3 },
  });

  // a heavy user's history in IndexedDB: an empty chat first (the app opens it), then chats of 4 large answers each
  if (HISTORY_MB > 0)
    log('history seeded', await page.evaluate(async (mb) => {
      const block = (i) => `## Finding ${i}\n\nA successful write acknowledges durability only under the stated quorum, fsync and replica settings; reads after failover may not observe it. `.repeat(6) + `\n\n| Setting | Effect |\n|---|---|\n| ${i} | quorum ${i % 7} |\n\n`;
      const text = (kb, salt) => { let s = '', i = 0; while (s.length < kb * 1024) s += block(salt * 1000 + i++); return s; };
      const now = Date.now(), message = (id, role, fragments) => ({ id, role, fragments, tokenCount: 0, created: now, updated: now });
      const conversations = [{ id: 'conv-fresh', messages: [], systemPurposeId: 'Generic', tokenCount: 0, created: now, updated: now }];
      let bytes = 0, c = 0;
      for (; bytes < mb * 1e6; c++) {
        const messages = [message(`u${c}`, 'user', [{ ft: 'content', fId: `fu${c}`, part: { pt: 'text', text: 'Prepare the report, round ' + c } }])];
        for (let m = 0; m < 4; m++) {
          const answer = text(400, c * 10 + m), reasoning = text(60, c * 10 + m + 5);
          bytes += answer.length + reasoning.length;
          messages.push(message(`a${c}-${m}`, 'assistant', [{ ft: 'void', fId: `fr${c}-${m}`, part: { pt: 'ma', aType: 'reasoning', aText: reasoning } }, { ft: 'content', fId: `ft${c}-${m}`, part: { pt: 'text', text: answer } }]));
        }
        conversations.push({ id: `conv-${c}`, messages, systemPurposeId: 'Generic', tokenCount: 0, created: now - (c + 1) * 60_000, updated: now - (c + 1) * 60_000, autoTitle: `Heavy chat ${c}` });
      }
      const json = JSON.stringify({ state: { conversations }, version: 4 });
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('keyval-store');
        req.onupgradeneeded = () => req.result.createObjectStore('keyval');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => { const db = req.result, tx = db.transaction('keyval', 'readwrite'); tx.objectStore('keyval').put(json, 'app-chats'); tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
      });
      return { conversations: c, MB: +(json.length / 1e6).toFixed(1) };
    }, HISTORY_MB));

  // reload, then wait for the boot refresh to list the service's models
  try { await page.reload({ waitUntil: 'load' }); } catch { await sleep(1000); await page.goto(APP + '/', { waitUntil: 'load' }); }
  for (let i = 0; ; i++) {
    const ids = await race(page.evaluate(() => { try { return JSON.parse(localStorage.getItem('app-models')).state.llms.map(l => l.id); } catch { return []; } }), 30_000) ?? [];
    if (ids.includes(HUGE_LLM_ID)) break;
    if (i === 120) throw new Error('models not listed: is service.mjs running?');
    await sleep(500);
  }
  await page.evaluate(fs.readFileSync(new URL('./page/probe-stalls.js', import.meta.url), 'utf8'));
  await page.evaluate(fs.readFileSync(new URL('./page/probe-storage.js', import.meta.url), 'utf8'));

  // a Beam from the composer of the fresh chat (Ctrl+Enter)
  await page.waitForSelector('textarea', { timeout: 60_000 });
  await page.focus('textarea');
  await page.keyboard.type('Prepare a comprehensive, source-audited engineering report on database write guarantees.');
  await page.keyboard.down('Control'); await page.keyboard.press('Enter'); await page.keyboard.up('Control');
  await page.waitForFunction((n) => document.querySelectorAll('[role="beam-card"]').length >= n, { timeout: 60_000 }, RAYS);

  const rayState = () => race(page.evaluate(() => {
    const cards = [...document.querySelectorAll('[role="beam-card"]')];
    return { running: cards.filter(c => c.querySelector('button[aria-label="Stop"]')).length, idle: cards.filter(c => c.querySelector('button[aria-label="Generate"]')).length, stopsAnywhere: document.querySelectorAll('button[aria-label="Stop"]').length };
  }));
  const probeNow = async () => await race(page.evaluate(() => Math.round(performance.now() - window.__probe.t0)));
  const snapshot = async (label, since) => {
    const stalls = await race(page.evaluate((s) => window.__probe.read(s), since));
    const storage = await race(page.evaluate(() => window.__heavy.read()));
    const cp = contentProcess();
    log(label, { stalls: stalls?.stalls, stallMs: stalls?.stallMs, worst: stalls?.worst?.slice(0, 5).map(w => w.ms), maxFrame: stalls?.maxFrameMs, rssMB: cp?.rssMB, cpuS: cp?.cpuS, ...storage });
  };

  // fill: Start all, fast delivery
  await phase('fill');
  if (RENDERS) await page.evaluate(() => window.__renders.start());
  if (RECORD) await page.evaluate(fs.readFileSync(new URL('./page/probe-fill.js', import.meta.url), 'utf8'));
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Start')?.click());
  const tFill = Date.now();
  let fillSamples = 0, fillHidden = 0;
  for (;;) {
    await sleep(2000);
    const hidden = await race(page.evaluate(() => document.hidden), 20_000);
    if (hidden !== null) { fillSamples++; if (hidden) fillHidden++; }
    const s = await rayState();
    if (s && s.running === 0 && s.idle >= RAYS) break;
    if (Date.now() - tFill > 900_000) throw new Error('fill timeout');
  }
  const fillS = (Date.now() - tFill) / 1000;
  log(`fill done in ${fillS.toFixed(1)}s, window hidden in ${fillHidden} of ${fillSamples} samples`);
  if (RECORD) {
    const rec = await race(page.evaluate(() => window.__rec.read()), 120_000);
    if (rec) fs.writeFileSync(path.join(OUT, 'record.json'), JSON.stringify({ fillS, rec }));
    log(rec ? `   record: ${path.join(OUT, 'record.json')}` : '   record: the page did not answer in 120 s');
  }
  if (RENDERS) {
    const r = await race(page.evaluate(() => window.__renders.stop()), 120_000);
    if (r) {
      fs.writeFileSync(path.join(OUT, 'renders-fill.json'), JSON.stringify(r, null, 1));
      log(`   fill renders: ${r.commits} commits; ` + r.updates.filter(([name]) => /ChatMessage|Markdown|BeamRay|CMRender|RenderCode|BeamCard/.test(name)).slice(0, 10).map(([name, n]) => `${name} ${n}`).join(', '));
      log('   fill why: ' + r.why.slice(0, 40).map(([reason, n]) => `${reason} ${n}`).join(' | '));
    }
  }
  await sleep(3000);
  await snapshot('after fill', 0);

  // a slower machine: the content process on the efficiency cores (Apple Silicon; background QoS for every thread)
  if (opt('slowcpu', false)) {
    const cp = contentProcess();
    execSync(`taskpolicy -b -p ${cp.pid}`);
    log(`slowcpu: content pid ${cp.pid} on the efficiency cores`);
  }

  // cycles: restart K rays (scrolled into view, as a user does), stream at token pace until they finish
  // --searches / --reasoning: how many search steps and reasoning items each regenerated reply carries before its text
  await control({ mode: 'real', pace: opt('pace', 4), tok: opt('tok', 1), searches: opt('searches', 40), reasoning: opt('reasoning', 6), files: opt('files', 0), batch: opt('batch', 1) });
  for (let cycle = 1; cycle <= CYCLES; cycle++) {
    const since = await probeNow(), t0 = Date.now();
    await phase(`cycle-${cycle}`);
    const frames0 = await race(page.evaluate(() => window.__probe.frames));
    if (RENDERS) await page.evaluate(() => window.__renders.start());
    // a traced build's log is split here: report.mjs reads the fill and each cycle apart
    await race(page.evaluate((c) => { (window.__aixLog ??= []).push({ t: Math.round(performance.now() * 10) / 10, k: 'mark', ev: 'cycle-start', cycle: c }); }, cycle), 20_000);
    const responses = [];
    let hiddenSamples = 0;
    for (let i = 0; i < RESTART; i++) {
      await page.evaluate((i) => { const card = document.querySelectorAll('[role="beam-card"]')[i]; card?.scrollIntoView({ block: 'start' }); card?.querySelector('button[aria-label="Generate"]')?.click(); }, i);
      await sleep(400);
    }
    await page.evaluate(() => document.querySelectorAll('[role="beam-card"]')[0]?.scrollIntoView({ block: 'start' }));
    let opened = 0, scrollDirection = 1;
    for (;;) {
      await sleep(3000);
      if (opt('openReasoning', false)) // the user opens the reasoning of the streaming rays
        opened += await race(page.evaluate(() => { let n = 0; for (const el of document.querySelectorAll('[role="beam-card"] button, [role="beam-card"] .MuiChip-root')) if (el.textContent.trim() === 'Reasoning...') { el.click(); n++; } return n; }), 20_000) ?? 0;
      if (opt('scroll', false)) {
        await page.mouse.move(800, 600);
        await page.mouse.wheel({ deltaY: 900 * scrollDirection });
        scrollDirection = -scrollDirection;
      }
      // how long the page takes to answer: the main thread was busy that long. Not a timer, so it holds in a hidden window
      const asked = Date.now();
      const hidden = await race(page.evaluate(() => document.hidden));
      if (hidden !== null) responses.push(Date.now() - asked);
      if (hidden) hiddenSamples++;
      const s = await rayState(), elapsed = Math.round((Date.now() - t0) / 1000);
      if (!s) { log(`cycle ${cycle} t+${elapsed}s: page unresponsive >60s`); continue; }
      if (s.running === 0 || elapsed > WATCH) break;
    }
    responses.sort((a, b) => a - b);
    const quantile = (q) => responses[Math.min(responses.length - 1, Math.floor(q * responses.length))] ?? '?';
    const frames1 = await race(page.evaluate(() => window.__probe.frames));
    const fps = frames0 != null && frames1 != null ? ((frames1 - frames0) / ((Date.now() - t0) / 1000)).toFixed(1) : '?';
    // what the first regenerated card shows: a display that fell behind its stream shows less than arrived
    const shownKB = Math.round((await race(page.evaluate(() => document.querySelectorAll('[role="beam-card"]')[0]?.textContent.length ?? 0)) ?? 0) / 1024);
    await snapshot(`cycle ${cycle} done in ${Math.round((Date.now() - t0) / 1000)}s, first reply shows ${shownKB} KB, page response ${quantile(0.5)}/${quantile(0.9)}/${quantile(1)} ms (median/p90/max of ${responses.length}), ${fps} fps${hiddenSamples ? `, window hidden in ${hiddenSamples} samples: fps and stalls not valid` : ''}${opened ? `, reasoning opened ${opened}x` : ''}`, since);
    if (RENDERS) {
      const r = await race(page.evaluate(() => window.__renders.stop()));
      if (r) {
        fs.writeFileSync(path.join(OUT, `renders-cycle-${cycle}.json`), JSON.stringify(r, null, 1));
        const perCommit = (n) => (n / r.commits).toFixed(1);
        log(`   renders: ${r.commits} commits, components per commit: ` + r.updates.slice(0, 16).map(([name, n]) => `${name} ${perCommit(n)}`).join(', '));
        log('   why (app components, per commit): ' + r.why.slice(0, 12).map(([reason, n]) => `${reason} ${perCommit(n)}`).join(' | '));
      }
    }
  }

  // navigation: a heavy chat from the chat list (needs --historyMB), then back (Ctrl+[): the Beam mounts again
  for (let trip = 1; trip <= NAVIGATE; trip++) {
    for (const direction of ['away', 'back']) {
      const since = await probeNow(), t0 = Date.now();
      await phase(`navigate-${trip}-${direction}`);
      if (direction === 'away') {
        const found = await race(page.evaluate(() => { const el = [...document.querySelectorAll('li, [role="menuitem"], [role="button"], a, div')].reverse().find(e => e.childElementCount < 6 && e.textContent.trim() === 'Heavy chat 0'); el?.click(); return !!el; }));
        if (!found) { log('navigate: no "Heavy chat 0" in the chat list (use --historyMB)'); break; }
      } else {
        await page.keyboard.down('Control'); await page.keyboard.press('['); await page.keyboard.up('Control');
      }
      await sleep(8000);
      const cards = await race(page.evaluate(() => document.querySelectorAll('[role="beam-card"]').length), 120_000);
      await snapshot(`navigate ${trip} ${direction}: beam cards ${cards} (${Math.round((Date.now() - t0) / 1000)}s)`, since);
    }
  }

  // resize: the viewport narrows and widens again (every card re-flows)
  if (opt('resize', false))
    for (const width of [1100, 1600]) {
      const since = await probeNow();
      await phase(`resize-${width}`);
      await page.setViewport({ width, height: 1000 });
      await sleep(6000);
      await snapshot(`resize to ${width}`, since);
    }

  // merges: N fusions over all the rays, streaming in parallel
  if (MERGES > 0) {
    const since = await probeNow(), t0 = Date.now();
    await phase('merges');
    for (let m = 0; m < MERGES; m++) {
      const added = await race(page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Add Fusion' && !b.disabled); b?.click(); return !!b; }), 30_000);
      if (!added) { log(`merge ${m}: no enabled 'Add Fusion' button`); break; }
      await sleep(300);
    }
    for (;;) {
      await sleep(3000);
      const s = await rayState(), elapsed = Math.round((Date.now() - t0) / 1000);
      if (!s) { log(`merges t+${elapsed}s: page unresponsive >60s`); continue; }
      if (s.stopsAnywhere === 0 || elapsed > WATCH) break;
    }
    await snapshot(`merges x${MERGES} done in ${Math.round((Date.now() - t0) / 1000)}s`, since);
  }
} catch (error) {
  exitCode = 1;
  log('ERROR', error?.stack ?? String(error));
} finally {
  // a traced build (trace-patch.mjs) logged its updates and parses: kept even when a step failed
  try {
    const trace = page && await race(page.evaluate(() => window.__aixLog?.some(e => e.k !== 'mark') ? JSON.stringify(window.__aixLog) : null), 120_000);
    if (trace) { fs.writeFileSync(path.join(OUT, 'aixlog.json'), trace); log(`trace: ${(trace.length / 1e6).toFixed(1)} MB -> ${path.join(OUT, 'aixlog.json')}`); }
  } catch (error) { log('trace: not read:', String(error)); }
  await control({ mode: 'fast', searches: 40, reasoning: 6, files: 0, batch: 1 }).catch(() => undefined);
  await close();
  if (PROFILE && fs.existsSync(path.join(OUT, 'profile.json'))) log(`profile ${(fs.statSync(path.join(OUT, 'profile.json')).size / 1e6).toFixed(1)} MB`);
}
process.exit(exitCode);
