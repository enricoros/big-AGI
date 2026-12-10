// Storage and growth probe, injected into the app page (run.mjs): who serializes or stores what, and how the page grows.
// - JSON.stringify calls >= 20 ms: length, time, and the first app frames of the caller
// - IndexedDB put / localStorage.setItem: count, bytes, time (setItem is synchronous)
// - growth: DOM elements, CSS rules (Emotion inserts one per new style), long gaps of a 50 ms timer
(() => {
  if (window.__heavy) return;
  const H = window.__heavy = { t0: performance.now(), stringify: [], idbPuts: 0, idbBytes: 0, lsWrites: 0, lsBytes: 0, lsMs: 0, lsByKey: {} };
  const callerOf = () => {
    const st = (new Error().stack || '').split('\n').slice(2).filter(l => !/probe-heavy|__heavy/.test(l));
    return st.slice(0, 4).map(l => l.replace(/@.*\/_next\/static\/chunks\//, '@').replace(/:\d+$/, '')).join(' < ');
  };
  const origStringify = JSON.stringify;
  JSON.stringify = function (value, replacer, space) {
    const t = performance.now();
    const out = origStringify.call(this, value, replacer, space);
    const ms = performance.now() - t;
    if (ms >= 20) H.stringify.push({ at: Math.round(t - H.t0), ms: Math.round(ms), len: out ? out.length : 0, caller: callerOf() });
    return out;
  };
  const origPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    H.idbPuts++;
    H.idbBytes += typeof value === 'string' ? value.length : 0;
    return origPut.call(this, value, key);
  };
  const origSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    const t = performance.now();
    origSet.call(this, key, value);
    const ms = performance.now() - t;
    H.lsWrites++; H.lsBytes += String(value).length; H.lsMs += ms;
    const k = H.lsByKey[key] ??= { n: 0, bytes: 0, ms: 0 };
    k.n++; k.bytes += String(value).length; k.ms += ms;
  };
  const cssRules = () => { let n = 0; for (const s of document.styleSheets) { try { n += s.cssRules.length; } catch { /* cross-origin */ } } return n; };
  H.read = () => ({
    elements: document.getElementsByTagName('*').length,
    cssRules: cssRules(),
    stringifyN: H.stringify.length,
    stringifyMs: H.stringify.reduce((a, x) => a + x.ms, 0),
    stringifyTop: [...H.stringify].sort((a, b) => b.ms - a.ms).slice(0, 4),
    idbPuts: H.idbPuts, idbMB: +(H.idbBytes / 1e6).toFixed(1),
    lsWrites: H.lsWrites, lsMB: +(H.lsBytes / 1e6).toFixed(1), lsMs: Math.round(H.lsMs),
    lsTop: Object.entries(H.lsByKey).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 3).map(([k, v]) => `${k}:${v.n}x/${(v.bytes / 1e6).toFixed(1)}MB/${Math.round(v.ms)}ms`),
  });
})();
