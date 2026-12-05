// Main-thread stall probe, injected into the app page (run.mjs, page/driver.js). A 50 ms timer chain: a gap past 150 ms is the thread held,
// by one long task or by tasks back to back (the profile's LongTask markers tell which). Each stall is also a UserTiming
// measure, so it shows in the profile.
(() => {
  if (window.__probe) return;
  const p = window.__probe = { t0: performance.now(), stalls: [], maxGap: 0, ticks: 0, frames: 0, maxFrame: 0 };
  let last = performance.now();
  (function tick() {
    setTimeout(() => {
      const now = performance.now(), gap = now - last - 50;
      p.ticks++;
      if (gap > p.maxGap) p.maxGap = gap;
      if (gap > 150) {
        p.stalls.push({ at: Math.round(last - p.t0), ms: Math.round(gap) });
        try { performance.measure('probe-stall-' + Math.round(gap) + 'ms', { start: last, end: now }); } catch { /* old engines */ }
      }
      last = now;
      tick();
    }, 50);
  })();
  let lastFrame = performance.now();
  (function frame() {
    requestAnimationFrame(() => {
      const now = performance.now(), d = now - lastFrame;
      p.frames++;
      if (d > p.maxFrame) p.maxFrame = d;
      lastFrame = now;
      frame();
    });
  })();
  p.read = (sinceMs = 0) => {
    const s = p.stalls.filter(x => x.at >= sinceMs);
    return { elapsedMs: Math.round(performance.now() - p.t0), ticks: p.ticks, frames: p.frames, maxGapMs: Math.round(p.maxGap), maxFrameMs: Math.round(p.maxFrame), stalls: s.length, stallMs: s.reduce((a, x) => a + x.ms, 0), worst: [...s].sort((a, b) => b.ms - a.ms).slice(0, 8) };
  };
})();
