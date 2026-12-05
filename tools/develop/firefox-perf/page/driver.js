// The scenario run by the page itself, so that any browser can run it (run-anybrowser.mjs injects this file and takes
// its reports). Same steps as run.mjs: a Beam from the composer, the fill, then K rays regenerated at token pace.
// - /__seed (run-anybrowser.mjs) stores the run's settings in sessionStorage; a normal visit has none, and this does nothing
// - reports: POST /__report { label, phase: filled | done | error, data }; a traced build's log: POST /__aixlog
// - on every exit the tab leaves the app for /__done: the app is single-instance per origin
(() => {
  if (window.__driver) return;
  const cfg = JSON.parse(sessionStorage.getItem('__driver') || 'null');
  if (!cfg) return; // a normal visit: /__seed starts a run
  window.__driver = cfg;
  const save = () => sessionStorage.setItem('__driver', JSON.stringify(cfg));
  const HUGE = 'openai-gpt-5-sim-huge';
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const report = (phase, data) => fetch('/__report', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ label: cfg.label, phase, ua: navigator.userAgent, data }) }).catch(() => undefined);
  // a traced build (trace-patch.mjs) logs its updates and parses: sent apart from the report, as it runs to megabytes
  const sendTrace = () => window.__aixLog?.some(e => e.k !== 'mark') ? fetch('/__aixlog?label=' + encodeURIComponent(cfg.label), { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(window.__aixLog) }).catch(() => undefined) : undefined;
  const control = (q) => fetch(cfg.control + '/?' + new URLSearchParams(q)).then(r => r.json()).catch(() => null);
  const banner = (text) => {
    let el = document.getElementById('__driver_banner');
    if (!el && document.body) { el = document.createElement('div'); el.id = '__driver_banner'; el.style.cssText = 'position:fixed;z-index:99999;right:8px;bottom:8px;padding:6px 10px;background:#222;color:#fff;font:12px system-ui;border-radius:6px;opacity:.85;pointer-events:none'; document.body.appendChild(el); }
    if (el) el.textContent = 'perf run ' + cfg.label + ': ' + text;
  };

  if (cfg.stage !== 'run') return;
  cfg.stage = 'running'; save(); // a reload mid-run does not start over

  const cards = () => [...document.querySelectorAll('[role="beam-card"]')];
  const rayState = () => { const c = cards(); return { running: c.filter(x => x.querySelector('button[aria-label="Stop"]')).length, idle: c.filter(x => x.querySelector('button[aria-label="Generate"]')).length }; };
  const waitFor = async (test, ms, what) => { const t0 = Date.now(); for (;;) { const v = test(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + what); await sleep(250); } };
  // how long a task queued now waits for the main thread
  const queueLatency = () => new Promise(resolve => { const c = new MessageChannel(), t = performance.now(); c.port1.onmessage = () => resolve(performance.now() - t); c.port2.postMessage(0); });
  const q = (sorted, p) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]) : null;

  const main = async () => {
    await control({ mode: 'fast', textKB: cfg.textKB, searches: 40, reasoning: 6, files: 0, batch: 1 });
    await waitFor(() => { try { return JSON.parse(localStorage.getItem('app-models')).state.llms.some(l => l.id === HUGE); } catch { return false; } }, 90_000, 'models listed (is service.mjs running?)');
    await new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = '/__probe-stalls.js'; s.onload = resolve; s.onerror = reject; document.head.appendChild(s); });
    const probe = window.__probe;

    // a Beam from the composer of the fresh chat (Ctrl+Enter)
    banner('opening the Beam');
    const textarea = await waitFor(() => {
      const transfer = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Transfer Here');
      if (transfer) transfer.click(); // an earlier tab of this origin still holds the app
      return document.querySelector('textarea');
    }, 60_000, 'composer');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Prepare a comprehensive, source-audited engineering report on database write guarantees.');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(300);
    textarea.focus();
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, ctrlKey: true, bubbles: true, cancelable: true }));
    await waitFor(() => cards().length >= cfg.rays, 60_000, 'beam cards');

    // fill: Start all, fast delivery
    banner('filling ' + cfg.rays + ' rays');
    if (cfg.mode === 'fill') await new Promise((resolve, reject) => { const sc = document.createElement('script'); sc.src = '/__probe-fill.js'; sc.onload = resolve; sc.onerror = reject; document.head.appendChild(sc); });
    const tFill = Date.now();
    [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Start')?.click();
    await sleep(2000);
    await waitFor(() => { const s = rayState(); return s.running === 0 && s.idle >= cfg.rays; }, 900_000, 'fill');
    const fillS = Math.round((Date.now() - tFill) / 100) / 10;
    await sleep(3000);
    if (cfg.mode === 'fill') {
      await sendTrace();
      await report('done', { fillS, hidden: document.hidden, afterFill: probe.read(0), rec: await window.__rec.read() });
      cfg.stage = 'done'; save();
      location.replace('/__done?label=' + encodeURIComponent(cfg.label));
      return;
    }
    await report('filled', { fillS, afterFill: probe.read(0) });

    // the cycle: restart K rays (scrolled into view, as a user does), stream at token pace
    await control({ mode: 'real', pace: cfg.pace, tok: 1, searches: 40, reasoning: 6, files: 0, batch: cfg.batch });
    for (let waited = 0; document.hidden; waited++) { banner('WAITING: bring this window to the front'); if (waited > 90) throw new Error('window hidden before the cycle'); await sleep(1000); }
    banner('regenerating ' + cfg.restart + ' of ' + cfg.rays + ': keep this window visible');
    const since = Math.round(performance.now() - probe.t0), t0 = Date.now(), frames0 = probe.frames;
    (window.__aixLog ??= []).push({ t: Math.round(performance.now() * 10) / 10, k: 'mark', ev: 'cycle-start', cycle: 1 }); // read by report.mjs, on a traced build
    const latencies = []; let hiddenSamples = 0, samples = 0, longTasks = 0, longestTask = 0;
    if (PerformanceObserver.supportedEntryTypes?.includes('longtask')) new PerformanceObserver(list => { for (const e of list.getEntries()) { longTasks++; longestTask = Math.max(longestTask, e.duration); } }).observe({ entryTypes: ['longtask'] });
    else longestTask = null; // Firefox and Safari report no long tasks
    const lateness = []; let slot = performance.now() + 250, maxRunning = 0;
    const sampler = setInterval(() => { const t = performance.now(); while (slot <= t) { lateness.push(t - slot); slot += 250; } samples++; if (document.hidden) hiddenSamples++; queueLatency().then(ms => latencies.push(ms)); }, 250);
    for (let i = 0; i < cfg.restart; i++) {
      const card = cards()[i]; card?.scrollIntoView({ block: 'start' }); card?.querySelector('button[aria-label="Generate"]')?.click();
      await sleep(400);
    }
    cards()[0]?.scrollIntoView({ block: 'start' });
    let finishedAtS = null;
    for (;;) {
      await sleep(3000);
      const elapsed = Math.round((Date.now() - t0) / 1000), s = rayState();
      maxRunning = Math.max(maxRunning, s.running);
      if (hiddenSamples > 8) throw new Error('window hidden during the cycle');
      if (s.running === 0) { finishedAtS = elapsed; break; }
      if (elapsed > cfg.watch) break;
    }
    clearInterval(sampler);
    const cycleS = Math.round((Date.now() - t0) / 1000);
    const shownKB = Math.round((cards()[0]?.textContent.length ?? 0) / 1024);
    const stalls = probe.read(since);
    latencies.sort((a, b) => a - b); lateness.sort((a, b) => a - b);
    await sendTrace();
    await report('done', {
      fillS, cycleS, finishedAtS, stillRunning: rayState().running, maxRunning, firstReplyShowsKB: shownKB,
      timerLatenessMs: { median: q(lateness, 0.5), p90: q(lateness, 0.9), max: q(lateness, 1), slots: lateness.length },
      queueLatencyMs: { median: q(latencies, 0.5), p90: q(latencies, 0.9), max: q(latencies, 1), samples: latencies.length },
      stalls: { count: stalls.stalls, totalMs: stalls.stallMs, worst: (stalls.worst || []).slice(0, 5).map(w => w.ms), maxFrameMs: stalls.maxFrameMs },
      fps: +((probe.frames - frames0) / ((Date.now() - t0) / 1000)).toFixed(1),
      longTasks: longestTask === null ? null : { count: longTasks, longestMs: Math.round(longestTask) },
      hiddenSamples, samples,
    });
    await control({ mode: 'fast', searches: 40, reasoning: 6, files: 0, batch: 1 });
    cfg.stage = 'done'; save();
    location.replace('/__done?label=' + encodeURIComponent(cfg.label)); // unload the heavy page
  };
  const start = () => main().catch(async (error) => {
    banner('ERROR ' + error.message);
    await report('error', { message: String(error && error.message || error), state: (() => { try { return rayState(); } catch { return null; } })() });
    await control({ mode: 'fast', searches: 40, reasoning: 6, files: 0, batch: 1 });
    cfg.stage = 'error'; save();
    location.replace('/__done?label=' + encodeURIComponent(cfg.label) + '&failed=' + encodeURIComponent(String(error && error.message || error)));
  });
  if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
})();
