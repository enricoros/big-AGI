// Fill probe, injected into the app page before the fill (run.mjs --record, run-anybrowser.mjs --mode fill): what each
// ray showed and when (every rendered size of every Beam card), the blocks of the main thread seen by a 10 ms timer, and
// where the browser has them (Chrome) long tasks and sampled stacks. Read after the fill; report.mjs prints it.
// The sampled stacks need the page served with `Document-Policy: js-profiling` (run-anybrowser.mjs sets it).
(() => {
  if (window.__rec) return;
  const t0 = performance.now(), now = () => Math.round(performance.now() - t0);
  const R = window.__rec = { rays: new Map(), blocks: [], long: [], profiler: null };
  const dirty = new Set();
  new MutationObserver((records) => {
    for (const r of records) { const el = r.target.nodeType === 1 ? r.target : r.target.parentElement; const card = el && el.closest && el.closest('[role="beam-card"]'); if (card) dirty.add(card); }
    const t = now();
    for (const card of dirty) { const len = card.textContent.length; let log = R.rays.get(card); if (!log) R.rays.set(card, log = []); if (!log.length || log[log.length - 1].len !== len) log.push({ t, len }); }
    dirty.clear();
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
  let last = performance.now();
  (function tick() { setTimeout(() => { const n = performance.now(), gap = n - last - 10; if (gap > 50) R.blocks.push({ at: Math.round(last - t0), ms: Math.round(gap) }); last = n; tick(); }, 10); })();
  if (PerformanceObserver.supportedEntryTypes?.includes('longtask')) new PerformanceObserver(list => { for (const e of list.getEntries()) R.long.push({ at: Math.round(e.startTime - t0), ms: Math.round(e.duration) }); }).observe({ entryTypes: ['longtask'] });
  else R.long = null; // Firefox and Safari report no long tasks
  try { R.profiler = new Profiler({ sampleInterval: 10, maxBufferSize: 200000 }); } catch { R.profiler = null; }
  R.read = async () => {
    let prof = null;
    if (R.profiler) {
      const trace = await R.profiler.stop(); const incl = new Map(), self = new Map();
      const name = (f) => (f.name || '(anonymous)') + (f.resourceId != null ? '' : ' [native]');
      for (const s of trace.samples) {
        if (s.stackId == null) continue;
        const seen = new Set(); let id = s.stackId, leaf = true;
        while (id != null) { const st = trace.stacks[id], n = name(trace.frames[st.frameId]); if (leaf) { self.set(n, (self.get(n) || 0) + 1); leaf = false; } if (!seen.has(n)) { seen.add(n); incl.set(n, (incl.get(n) || 0) + 1); } id = st.parentId; }
      }
      const top = (m, k) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map(([n, c]) => [n, c * 10]);
      prof = { samples: trace.samples.length, inclusiveMs: top(incl, 60), selfMs: top(self, 30) };
    }
    const cards = [...document.querySelectorAll('[role="beam-card"]')];
    return { rays: cards.map(c => R.rays.get(c) || []), blocks: R.blocks, long: R.long, prof };
  };
})();
