// Which React components render in each commit: the React Profiler's question, on a production build (run.mjs --renders).
// Installed before React loads, as a minimal DevTools hook: React calls onCommitFiberRoot on every commit. A fiber rendered in this
// commit when its PerformedWork flag (1) is set; subtrees React did not touch keep the same child pointer as their
// alternate and are skipped, as React DevTools does.
(() => {
  const R = window.__renders = { on: false, commits: 0, updates: new Map(), mounts: new Map(), why: new Map(), raysPerCommit: new Map(), frames: 0, dirtyFrames: 0, dirty: false };
  const nameOf = (f) => {
    const t = f.type;
    if (typeof t === 'function') return t.displayName || t.name || null;
    if (t && typeof t === 'object') return t.displayName || t.render?.displayName || t.render?.name || t.type?.displayName || t.type?.name || null;
    return null;
  };
  const bump = (map, key, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
  const LIB = /^(Insertion|Styled\(.*\)|Box|Tooltip|Popper|IconButton|Chip|VariantColorProvider|Typography|Sheet|Avatar|SvgIcon|Component|ListItemButton|ListItem|List|Button|Link|Divider|CircularProgress|Portal|\(anonymous\))$/;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers: new Map(),
    inject(renderer) { const id = this.renderers.size + 1; this.renderers.set(id, renderer); return id; },
    checkDCE() {}, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      if (!R.on) return;
      R.commits++; R.dirty = true;
      let rays = 0;
      const stack = [root.current];
      while (stack.length) {
        const f = stack.pop();
        const alt = f.alternate;
        if ((f.flags & 1) && (f.tag === 0 || f.tag === 1 || f.tag === 11 || f.tag === 14 || f.tag === 15)) {
          const name = nameOf(f) ?? '(anonymous)';
          bump(alt ? R.updates : R.mounts, name);
          // why an app component rendered again: the props that changed identity, or none (its own state, a context, or a parent without memo)
          if (alt && !LIB.test(name)) {
            const a = alt.memoizedProps ?? {}, b = f.memoizedProps ?? {};
            const changed = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]);
            bump(R.why, name + ': ' + (changed.length ? changed.sort().join(',') : (a === b ? '(same props object: state or context)' : '(no prop changed: parent rendered, no memo)')));
          }
          if (name === 'BeamRay' && alt) rays++;
        }
        if (!alt || f.child !== alt.child) for (let c = f.child; c; c = c.sibling) stack.push(c);
      }
      bump(R.raysPerCommit, rays);
    },
  };
  // frames in which a commit landed: each needs style, layout and paint
  const frame = () => { R.frames++; if (R.dirty) { R.dirtyFrames++; R.dirty = false; } requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
  R.start = () => { R.commits = 0; R.updates.clear(); R.mounts.clear(); R.why.clear(); R.raysPerCommit.clear(); R.frames = 0; R.dirtyFrames = 0; R.on = true; };
  R.stop = () => {
    R.on = false;
    const top = (map) => [...map].sort((a, b) => b[1] - a[1]).slice(0, 45);
    return { commits: R.commits, frames: R.frames, dirtyFrames: R.dirtyFrames, raysPerCommit: [...R.raysPerCommit].sort((a, b) => a[0] - b[0]), updates: top(R.updates), mounts: top(R.mounts), why: [...R.why].sort((a, b) => b[1] - a[1]).slice(0, 60) };
  };
})();
