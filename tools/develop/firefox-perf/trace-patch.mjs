// Adds a trace to a build tree: the app then logs, on `window.__aixLog`, every update a generation sends to its caller
// and every markdown parse, with times. No behavior change. For a build tree only (serve.sh <port> <ref> trace applies
// it): never commit a traced tree.
//
//   node tools/develop/firefox-perf/trace-patch.mjs <tree>
//
// Entries, `t` in ms on the page's clock (performance.now):
//   { k: 'gen', ev: 'start', ctx }                   a generation starts; ctx is its context ref (a Beam ray's id, a chat's id)
//   { k: 'gen', ev: 'partial', ctx, len, frags }     an update reaches the caller: text length, fragment count
//   { k: 'gen', ev: 'final', ctx, len, frags }       the last one
//   { k: 'md', len, h, flux, ms }                    one full markdown parse: text length, a sampled hash of the text,
//                                                    whether the block is still being written, the time it took
//   { k: 'mdlite', len }                             one render in lite mode: no parse
//   { k: 'mark', ev: 'cycle-start', cycle }          added by run.mjs and page/driver.js, not by this patch
// run.mjs and run-anybrowser.mjs save the log as aixlog.json; report.mjs reads it.
//
// Each edit is anchored on a few lines of the source and must match exactly once: when the source has moved on, the
// patch stops, names the anchor, and changes nothing. Then fix the anchor here. Prints the count of files traced.
import fs from 'node:fs';
import path from 'node:path';

const tree = process.argv[2];
if (!tree || !fs.existsSync(path.join(tree, 'src/modules/aix/client/aix.client.ts'))) { console.error('usage: trace-patch.mjs <tree>   (a checkout of this repository)'); process.exit(1); }

const LOG = '((globalThis as any).__aixLog ??= [])';
const NOW = 'Math.round(performance.now() * 10) / 10';

/** [file, [anchor, replacement][], appended] */
const EDITS = [

  ['src/modules/blocks/markdown/CustomMarkdownRenderer.tsx', [
    [`  const parseMsRef = React.useRef(0);
  const tStart = onParseCost ? performance.now() : 0;
`, `  const parseMsRef = React.useRef(0);
  const __t0 = performance.now(); // [TRACE]
  const tStart = onParseCost ? performance.now() : 0;
`],
    [`  if (onParseCost) parseMsRef.current = performance.now() - tStart;
`, `  if (onParseCost) parseMsRef.current = performance.now() - tStart;
  { // [TRACE] one entry per parse
    let h = content.length; const step = Math.max(1, (content.length / 64) | 0); for (let i = 0; i < content.length; i += step) h = (h * 31 + content.charCodeAt(i)) | 0;
    ${LOG}.push({ t: Math.round(__t0 * 10) / 10, k: 'md', len: content.length, h, flux: !!disablePreprocessor, ms: Math.round((performance.now() - __t0) * 10) / 10 });
  }
`],
  ]],

  ['src/modules/blocks/markdown/RenderMarkdown.tsx', [
    [`  const { lite, sx, ...rendererProps } = props;
`, `  const { lite, sx, ...rendererProps } = props;
  if (lite) ${LOG}.push({ t: ${NOW}, k: 'mdlite', len: props.content.length }); // [TRACE]
`],
  ]],

  // the updates as the caller of a generation receives them: past the decimation, whatever does it
  ['src/modules/aix/client/aix.client.ts', [
    [`  // streaming initial notification, for UI updates
  await onStreamingUpdate?.(dMessage, false);
`, `  // streaming initial notification, for UI updates
  __trace('start', aixContext.ref); // [TRACE]
  await onStreamingUpdate?.(dMessage, false);
`],
    [`      if (onStreamingUpdate) {
        _llToDMessageGuts(ll, dMessage);
        await onStreamingUpdate(dMessage, false);
`, `      if (onStreamingUpdate) {
        _llToDMessageGuts(ll, dMessage);
        __trace('partial', aixContext.ref, dMessage.fragments); // [TRACE]
        await onStreamingUpdate(dMessage, false);
`],
    [`  dMessage.pendingIncomplete = false;
  await onStreamingUpdate?.(dMessage, true);
`, `  dMessage.pendingIncomplete = false;
  __trace('final', aixContext.ref, dMessage.fragments); // [TRACE]
  await onStreamingUpdate?.(dMessage, true);
`],
  ], `
// [TRACE]
function __trace(ev: string, ctx: string, fragments?: readonly any[]): void {
  let len = 0;
  if (fragments) for (const f of fragments) if (f?.part?.pt === 'text') len += f.part.text.length;
  ${LOG}.push({ t: ${NOW}, k: 'gen', ctx, ev, ...(fragments ? { len, frags: fragments.length } : {}) });
}
`],

];

// all or nothing: every anchor is checked before any file is written
const count = (text, part) => text.split(part).length - 1;
const patched = [];
for (const [rel, pairs, appended = ''] of EDITS) {
  let source = fs.readFileSync(path.join(tree, rel), 'utf8');
  if (source.includes('[TRACE]')) { console.error(`trace-patch: ${rel} is traced already: nothing changed`); process.exit(1); }
  for (const [anchor, replacement] of pairs) {
    if (count(source, anchor) !== 1) { console.error(`trace-patch: anchor found ${count(source, anchor)} times in ${rel}, expected once: nothing changed\n${anchor}`); process.exit(1); }
    source = source.replace(anchor, () => replacement);
  }
  patched.push([rel, source + appended]);
}
for (const [rel, source] of patched) fs.writeFileSync(path.join(tree, rel), source);
console.log(`trace-patch: ${patched.length} files traced in ${tree}`);
