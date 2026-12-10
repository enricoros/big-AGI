// Reads the files the runs write, and prints what each holds. The kind of a file is read from its content.
//
//   node tools/develop/firefox-perf/report.mjs <file>... [--slow 300] [--gap 15]
//
//   aixlog.json, <label>-aixlog.json     a traced build's log (trace-patch.mjs), per part of the run (the fill, each cycle):
//                                        generations and the updates their callers received, markdown parses and their
//                                        cost by text size, texts parsed more than once, how soon a generation's next
//                                        update follows the parses of the previous one, the longest silences in the log
//   record.json, <label>-done.json       a recorded fill (page/probe-fill.js): renders per ray and their sizes, the blocks
//                                        of the main thread, and where the browser gave them, long tasks and sampled stacks
//   <label>-filled|done|error.json       a run-anybrowser.mjs report: its summary line
//
//   --slow <ms>   an update is slow when its parses took longer (default 300)
//   --gap <ms>    two updates are back to back when the second starts less than this after the first one's last parse
//                 ended (default 15). The log has no task boundaries: this is the closest it gets to "the same task"
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const median = (values) => values.length ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] : null;
const quantile = (values, q) => values.length ? [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(q * values.length))] : null;
const sum = (values) => values.reduce((a, b) => a + b, 0);
const max = (values, floor = -Infinity) => values.reduce((a, b) => a > b ? a : b, floor); // not Math.max(...): a log runs to 100,000s of entries
const min = (values) => values.reduce((a, b) => a < b ? a : b, Infinity);
const seconds = (ms) => (ms / 1000).toFixed(1) + ' s';
const tally = (values) => { const counts = new Map(); for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1); return counts; };


// --- a run-anybrowser.mjs report ---

/** One line for a report of page/driver.js: what to read. `file` is where the report is saved */
export function summaryLine({ label, phase, ua = '', data = {} }, file) {
  const browser = /Firefox\/\d+/.exec(ua)?.[0] ?? /Chrome\/\d+/.exec(ua)?.[0] ?? /Version\/[\d.]+ Safari/.exec(ua)?.[0] ?? 'browser';
  const three = (q) => q ? `${q.median}/${q.p90}/${q.max} ms` : '?';
  const stalls = (s) => s ? `${s.count ?? s.stalls} stalls, ${seconds(s.totalMs ?? s.stallMs ?? 0)} in all, worst ${JSON.stringify((s.worst ?? []).map(w => w.ms ?? w))} ms` : 'no stall data';
  if (phase === 'error') return `${label} [${browser}] ERROR ${data.message}`;
  if (phase === 'filled') return `${label} [${browser}] fill done in ${data.fillS} s; ${stalls(data.afterFill)}`;
  if (data.rec) return `${label} [${browser}] fill done in ${data.fillS} s${data.hidden ? ', WINDOW HIDDEN' : ''}; ${stalls(data.afterFill)}; the record: node tools/develop/firefox-perf/report.mjs ${file}`;
  return `${label} [${browser}] cycle done in ${data.cycleS} s${data.finishedAtS === null ? `, ${data.stillRunning} of ${data.maxRunning} still streaming` : ''}, first reply shows ${data.firstReplyShowsKB} KB, `
    + `task wait ${three(data.queueLatencyMs)}, timer lateness ${three(data.timerLatenessMs)} (median/p90/max), ${data.fps} fps, ${stalls(data.stalls)}`
    + (data.longTasks ? `, long tasks ${data.longTasks.count}, longest ${data.longTasks.longestMs} ms` : '')
    + (data.hiddenSamples ? `, WINDOW HIDDEN in ${data.hiddenSamples} of ${data.samples} samples: not comparable` : '');
}


// --- a recorded fill ---

function fillReport(name, fillS, rec) {
  const rays = rec.rays.filter(renders => renders.length);
  const renders = rays.map(r => r.length);
  // a late partial: a render of at least half of the final size that is not the final one
  const late = rays.map(r => r.slice(0, -1).filter(u => u.len >= 0.5 * r.at(-1).len));
  const shape = (r) => r.map(u => { const pct = 100 * u.len / (r.at(-1).len || 1); return pct < 20 ? 'S' : pct < 50 ? 'M' : pct < 100 ? 'L' : 'F'; }).join('');
  const blocks = rec.blocks ?? [];
  console.log(`== ${name}: fill ${fillS.toFixed(1)} s; rays seen ${rays.length}; renders per ray: mean ${(sum(renders) / Math.max(1, rays.length)).toFixed(2)}; rays with a late partial (at least half of the final size): ${late.filter(l => l.length).length}; late partials in all: ${sum(late.map(l => l.length))}`);
  console.log(`   blocks over 50 ms: ${blocks.length}, ${seconds(sum(blocks.map(b => b.ms)))} in all, longest ${seconds(max(blocks.map(b => b.ms), 0))}`
    + (rec.long?.length ? `; long tasks: ${rec.long.length}, ${seconds(sum(rec.long.map(x => x.ms)))} in all, longest ${max(rec.long.map(x => x.ms), 0)} ms` : '; long tasks: none reported (Chrome reports them)'));
  console.log('   renders of a ray, by size (S under 20% of the final text, M under 50%, L under 100%, F the final size): '
    + [...tally(rays.map(shape))].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k} x${n}`).join(', '));
  if (rec.prof) {
    console.log(`   sampled stacks: ${rec.prof.samples} samples; most time inclusive: ` + rec.prof.inclusiveMs.slice(0, 14).map(([fn, ms]) => `${fn} ${seconds(ms)}`).join(', '));
    console.log('   most time self: ' + rec.prof.selfMs.slice(0, 10).map(([fn, ms]) => `${fn} ${seconds(ms)}`).join(', '));
  } else console.log('   sampled stacks: not given by this browser');
}


// --- a traced build's log ---

function traceReport(name, log, slowMs, gapMs) {
  // parts: the fill up to the first mark, then one per cycle
  const parts = [{ name: 'fill', entries: [] }];
  for (const e of log)
    if (e.k === 'mark') parts.push({ name: `cycle ${e.cycle ?? parts.length}`, entries: [] });
    else parts.at(-1).entries.push(e);
  console.log(`== ${name}: ${log.length} entries`);
  for (const part of parts)
    if (part.entries.some(e => e.k === 'gen' && e.ev === 'start')) tracePart(part.name, part.entries, slowMs, gapMs);
}

function tracePart(name, entries, slowMs, gapMs) {
  // generations of this part, their updates, and the parses each update caused: those logged after it, up to the next update
  const generations = [], open = new Map();
  let current = null;
  for (const e of entries) {
    if (e.k === 'gen' && e.ev === 'start') { const g = { start: e.t, updates: [] }; generations.push(g); open.set(e.ctx, g); }
    else if (e.k === 'gen' && (e.ev === 'partial' || e.ev === 'final')) {
      const g = open.get(e.ctx);
      current = g ? { t: e.t, len: e.len ?? 0, final: e.ev === 'final', parses: [], generation: g } : null; // null: a generation of an earlier part
      if (current) g.updates.push(current);
    } else if (e.k === 'md' && current) current.parses.push(e);
  }
  const updates = generations.flatMap(g => g.updates);
  for (const u of updates) { u.parseMs = sum(u.parses.map(p => p.ms)); u.end = max(u.parses.map(p => p.t + p.ms), u.t); }
  const t0 = min(generations.map(g => g.start)), tEnd = max(entries.map(e => e.t));
  const content = updates.filter(u => u.len > 0 && !u.final);
  const perGeneration = generations.map(g => g.updates.filter(u => u.len > 0 && !u.final).length);
  console.log(` -- ${name}: ${generations.length} generations in ${seconds(tEnd - t0)}; updates to the callers: ${content.length} with text, ${updates.filter(u => !u.len && !u.final).length} before the text, ${updates.filter(u => u.final).length} final; with text, per generation: ${min(perGeneration)} to ${max(perGeneration)} (median ${median(perGeneration)})`);

  // the text each generation had applied, as the part went on
  const applied = [0.25, 0.5, 0.75, 1].map(fraction => {
    const t = t0 + fraction * (tEnd - t0), kb = generations.map(g => max(g.updates.filter(u => u.t <= t).map(u => u.len), 0) >> 10);
    return `at ${seconds(t - t0)}: ${min(kb)} to ${max(kb)} KB (median ${median(kb)})`;
  });
  console.log('    text applied per generation: ' + applied.join(', '));

  // parses
  const parses = entries.filter(e => e.k === 'md'), ms = parses.map(p => p.ms);
  console.log(`    markdown parses: ${parses.length}, ${seconds(sum(ms))} in all` + (parses.length ? `; one parse: median ${median(ms).toFixed(0)} ms, p90 ${quantile(ms, 0.9).toFixed(0)} ms, max ${max(ms).toFixed(0)} ms` : '') + `; lite renders: ${entries.filter(e => e.k === 'mdlite').length}`);
  const bySize = [25, 50, 100, 150, 200, 250, 300].map(kb => [kb, parses.filter(p => Math.abs(p.len / 1024 - kb) <= Math.max(5, kb * 0.1)).map(p => p.ms)]).filter(([, of]) => of.length);
  if (bySize.length) console.log('    median parse by text size: ' + bySize.map(([kb, of]) => `${kb} KB: ${median(of).toFixed(0)} ms (${of.length})`).join(', '));

  // the same text parsed again: same length and sampled hash, of 1 KB at least (a short text costs nothing to parse again)
  const texts = new Map();
  for (const p of parses) { if (p.len < 1024) continue; const key = `${p.len}:${p.h}`; if (!texts.has(key)) texts.set(key, []); texts.get(key).push(p.ms); }
  const repeated = [...texts].filter(([, of]) => of.length > 1);
  if (repeated.length) {
    const [most, of] = repeated.sort((a, b) => b[1].length - a[1].length)[0];
    console.log(`    texts of 1 KB or more parsed more than once: ${repeated.length}, ${sum(repeated.map(([, r]) => r.length - 1))} parses beyond the first of each, ${seconds(sum(repeated.map(([, r]) => sum(r) - max(r))))}; the most repeated: ${Number(most.split(':')[0]) >> 10} KB parsed ${of.length} times`);
  } else console.log('    texts of 1 KB or more parsed more than once: none');

  // how soon a generation's next update follows the parses of its previous one
  const gaps = [], afterSlow = [];
  for (const g of generations) {
    const own = g.updates.filter(u => u.len > 0 && !u.final);
    for (let i = 1; i < own.length; i++) { const gap = own[i].t - own[i - 1].end; gaps.push(gap); if (own[i - 1].parseMs > slowMs) afterSlow.push(gap); }
  }
  if (gaps.length) console.log(`    a generation's next update starts after the previous one's last parse ended: median ${median(gaps).toFixed(0)} ms later, soonest ${min(gaps).toFixed(0)} ms; under ${gapMs} ms (back to back): ${gaps.filter(g => g < gapMs).length} of ${gaps.length}`);
  const slow = content.filter(u => u.parseMs > slowMs);
  console.log(`    updates whose parses took over ${slowMs} ms: ${slow.length}` + (slow.length ? `, median ${median(slow.map(u => u.parseMs)).toFixed(0)} ms, max ${max(slow.map(u => u.parseMs)).toFixed(0)} ms` : '')
    + (afterSlow.length ? `; the same generation's next update then starts: median ${median(afterSlow).toFixed(0)} ms later, under ${gapMs} ms in ${afterSlow.filter(g => g < gapMs).length} of ${afterSlow.length}` : ''));

  // updates back to back, any generation
  const ordered = updates.filter(u => u.len > 0).sort((a, b) => a.t - b.t);
  let best = { ms: 0, count: 0, at: 0 }, run = null;
  for (const u of ordered) {
    if (run && u.t - run.end < gapMs) { run.end = Math.max(run.end, u.end); run.count++; }
    else run = { start: u.t, end: u.end, count: 1 };
    if (run.end - run.start > best.ms) best = { ms: run.end - run.start, count: run.count, at: run.start };
  }
  if (ordered.length) console.log(`    longest stretch of updates back to back, any generation: ${(best.ms / 1000).toFixed(2)} s, ${best.count} updates, at +${seconds(best.at - t0)}`);

  // nothing logged: a parse counts from its start
  const times = entries.map(e => e.t).sort((a, b) => a - b);
  const silences = times.slice(1).map((t, i) => [t - times[i], times[i]]).sort((a, b) => b[0] - a[0]).slice(0, 5);
  console.log('    longest silences in the log: ' + silences.map(([gap, at]) => `${(gap / 1000).toFixed(2)} s at +${seconds(at - t0)}`).join(', '));
}


// --- command line ---

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const number = (name, fallback) => { const i = argv.indexOf('--' + name); return i < 0 ? fallback : Number(argv.splice(i, 2)[1]); };
  const slowMs = number('slow', 300), gapMs = number('gap', 15);
  if (!argv.length) { console.error('usage: report.mjs <file>... [--slow 300] [--gap 15]   (aixlog.json, record.json, a run-anybrowser.mjs report)'); process.exit(1); }
  for (const file of argv) {
    const content = JSON.parse(fs.readFileSync(file, 'utf8'));
    const name = /^(aixlog|record)\.json$/.test(path.basename(file)) ? path.basename(path.dirname(path.resolve(file))) : path.basename(file, '.json');
    if (Array.isArray(content)) traceReport(name, content, slowMs, gapMs);
    else if (content.rec && typeof content.fillS === 'number') fillReport(name, content.fillS, content.rec);
    else if (content.phase) {
      console.log(summaryLine(content, file));
      if (content.data?.rec) fillReport(content.label, content.data.fillS, content.data.rec);
    } else console.log(`${file}: not a file of these tools`);
  }
}
