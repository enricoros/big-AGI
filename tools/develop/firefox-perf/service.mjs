// The aix-failure-simulator's service with one more OpenAI Responses scenario, `gpt-5-sim-huge`: a Pro-sized research answer
// (reasoning summaries, web searches, a commentary line, code runs, then a long markdown report with tables and citations).
// Every answer differs, as real rays do. A control port sets the delivery for the next requests.
//
//   node tools/develop/firefox-perf/service.mjs [servicePort=8797] [controlPort=8798]
//   GET http://127.0.0.1:8798/?mode=fast                  big deltas, no pause (filling a Beam)
//   GET http://127.0.0.1:8798/?mode=real&pace=4&tok=1     ~tok tokens per delta, `pace` ms apart (pace=0: one burst)
//   GET http://127.0.0.1:8798/?textKB=300                 report size; also: searches, reasoning (items), files (container
//                                                         files cited early in the report: hosted-file chips while it streams)
//   GET http://127.0.0.1:8798/?batch=20                   events per network chunk, at the same event rate: a real network
//                                                         and a relay deliver several per chunk, which a client processes in one task
// Runs until stopped. Prints one line per answer served: its mode, event count, text size and pace.
import http from 'node:http';

import { DIALECTS } from '../aix-failure-simulator/lib/dialects.mjs';
import { startService } from '../aix-failure-simulator/service.mjs';

const SERVICE_PORT = Number(process.argv[2] || 8797);
const CONTROL_PORT = Number(process.argv[3] || 8798);

const state = { mode: 'fast', pace: 4, tok: 1, textKB: 150, searches: 40, reasoning: 6, files: 0, batch: 1, fastDelta: 400, requests: 0 };


// --- deterministic text ---

let seed = 1;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (items) => items[Math.floor(rand() * items.length)];
const SYSTEMS = ['PostgreSQL 17 streaming replication', 'MySQL 8.4 InnoDB Group Replication', 'SQL Server 2025 Always On', 'MongoDB 8.0 replica sets', 'CockroachDB 25.2', 'YugabyteDB 2025 YSQL', 'TiDB 8.5', 'FoundationDB 7.3', 'Cloud Spanner', 'DynamoDB global tables', 'Cosmos DB for NoSQL', 'Apache Cassandra 5.0'];
const WORDS = 'acknowledgement durability visibility replica leader quorum commit fsync WAL isolation serializable snapshot linearizable partition failover region timeout retry idempotency invariant transaction consensus raft paxos lease clock skew follower read write conflict anomaly guarantee configuration semantics'.split(' ');
const DOMAINS = ['postgresql.org/docs/17', 'dev.mysql.com/doc/refman/8.4', 'learn.microsoft.com/sql', 'mongodb.com/docs/manual', 'cockroachlabs.com/docs', 'docs.yugabyte.com', 'docs.pingcap.com/tidb', 'apple.github.io/foundationdb', 'cloud.google.com/spanner/docs', 'docs.aws.amazon.com/amazondynamodb', 'learn.microsoft.com/azure/cosmos-db', 'cassandra.apache.org/doc/5.0'];

function sentence() {
  const words = Array.from({ length: 12 + Math.floor(rand() * 18) }, () => pick(WORDS));
  words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  if (rand() < 0.3) words[3] = `\`${words[3]}\``;
  if (rand() < 0.3) words[6] = `**${words[6]}**`;
  return words.join(' ') + '.';
}
const paragraph = () => Array.from({ length: 3 + Math.floor(rand() * 4) }, sentence).join(' ');
const url = (i) => `https://${DOMAINS[i % DOMAINS.length]}/${pick(WORDS)}-${pick(WORDS)}.html`;

/** A report of at least `targetBytes`: sections with cited paragraphs, a table, a list, a numbered example */
function buildReport(targetBytes) {
  let text = '# What Does a Successful Database Write Actually Guarantee?\n\n' + paragraph() + '\n\n';
  const citations = []; // url_citation annotations over the final text
  for (let s = 0; text.length < targetBytes; s++) {
    const system = SYSTEMS[s % SYSTEMS.length];
    text += `## ${s + 1}. ${system}\n\n`;
    for (let k = 0; k < 3; k++) {
      const link = url(s);
      const cite = ` ([${DOMAINS[s % DOMAINS.length].split('/')[0]}](${link}))`;
      const body = paragraph();
      const citeStart = text.length + body.length + 1;
      text += body + cite + '\n\n';
      citations.push({ start: citeStart, end: citeStart + cite.length - 2, url: link, title: `${system} - ${pick(WORDS)}` });
    }
    text += '| Dimension | Baseline | Stronger | Ack scope | Failure model | Evidence |\n|---|---|---|---|---|---|\n';
    for (let r = 1; r <= 8; r++) text += `| D${r} | ${pick(WORDS)} ${pick(WORDS)} | ${pick(WORDS)} on \`${pick(WORDS)}\` | ${pick(WORDS)} | ${pick(WORDS)} ${pick(WORDS)} | [${r}](${url(s + r)}) |\n`;
    text += '\n';
    for (let b = 0; b < 5; b++) text += `- **${pick(WORDS)}**: ${sentence()}\n`;
    text += '\n### Analytical example\n\n';
    for (let e = 1; e <= 6; e++) text += `${e}. ${sentence()}\n`;
    text += '\n';
  }
  return { text, citations };
}


// --- the Responses stream ---

const TEMPLATE = { object: 'response', status: 'in_progress', background: false, completed_at: null, error: null, incomplete_details: null, instructions: null, max_output_tokens: 128000, model: 'gpt-6-astra', output: [], parallel_tool_calls: true, previous_response_id: null, reasoning: { effort: 'xhigh', mode: 'pro', summary: 'detailed' }, service_tier: 'flex', store: false, temperature: 1.0, text: { format: { type: 'text' }, verbosity: 'high' }, tool_choice: 'auto', tools: [{ type: 'web_search' }, { type: 'code_interpreter', container: { type: 'auto' } }], top_p: 0.98, truncation: 'disabled', usage: null, user: null, metadata: {} };
const obfuscation = () => Math.random().toString(36).slice(2, 10 + Math.floor(Math.random() * 8));
const split = (text, size) => { const out = []; for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size)); return out; };

function buildHugeAnswer(model) {
  seed = 1 + state.requests++; // a different answer each request
  const fast = state.mode === 'fast';
  const deltaChars = fast ? state.fastDelta : Math.max(1, Math.round(state.tok * 4));
  const id = 'resp_sim' + Date.now().toString(36) + state.requests;
  const created_at = Math.floor(Date.now() / 1000);
  let sequence = 0, outputIndex = 0;
  const chunks = [], outputItems = [];
  const event = (type, body) => chunks.push(`event: ${type}\ndata: ${JSON.stringify({ type, ...body, sequence_number: sequence++ })}\n\n`);
  const response = (extra) => ({ ...TEMPLATE, id, created_at, model, ...extra });

  event('response.created', { response: response({}) });
  event('response.in_progress', { response: response({}) });

  const reasoningItem = () => {
    const item_id = `rs_${id}_${outputIndex}`, output_index = outputIndex++;
    event('response.output_item.added', { item: { id: item_id, type: 'reasoning', content: [], encrypted_content: 'gAAAA' + 'x'.repeat(2000), summary: [] }, output_index });
    const summary = [];
    for (let summary_index = 0; summary_index < 2 + Math.floor(rand() * 2); summary_index++) {
      const text = `**${pick(WORDS)} ${pick(WORDS)} ${pick(WORDS)}**\n\n${paragraph()} ${paragraph()}`;
      event('response.reasoning_summary_part.added', { item_id, output_index, part: { type: 'summary_text', text: '' }, summary_index });
      for (const delta of split(text, deltaChars)) event('response.reasoning_summary_text.delta', { delta, item_id, obfuscation: obfuscation(), output_index, summary_index });
      event('response.reasoning_summary_text.done', { item_id, output_index, summary_index, text });
      event('response.reasoning_summary_part.done', { item_id, output_index, part: { type: 'summary_text', text }, summary_index });
      summary.push({ type: 'summary_text', text });
    }
    const item = { id: item_id, type: 'reasoning', content: [], encrypted_content: 'gAAAA' + 'y'.repeat(2000), summary };
    event('response.output_item.done', { item, output_index });
    outputItems.push(item);
  };

  const searchItem = (n) => {
    const item_id = `ws_${id}_${outputIndex}`, output_index = outputIndex++;
    const query = `${SYSTEMS[n % SYSTEMS.length]} ${pick(WORDS)} ${pick(WORDS)} documentation`;
    event('response.output_item.added', { item: { id: item_id, type: 'web_search_call', status: 'in_progress' }, output_index });
    event('response.web_search_call.in_progress', { item_id, output_index });
    event('response.web_search_call.searching', { item_id, output_index });
    event('response.web_search_call.completed', { item_id, output_index });
    const item = { id: item_id, type: 'web_search_call', status: 'completed', action: { type: 'search', queries: [query], query, sources: Array.from({ length: 15 + Math.floor(rand() * 20) }, (_, i) => ({ type: 'url', url: url(n + i) })) } };
    event('response.output_item.done', { item, output_index });
    outputItems.push(item);
  };

  const annotationOf = (c) => c.fileId
    ? { type: 'container_file_citation', container_id: 'cntr_sim', file_id: c.fileId, filename: c.filename, start_index: c.start, end_index: c.end }
    : { type: 'url_citation', end_index: c.end, start_index: c.start, title: c.title, url: c.url };

  const messageItem = (phase, text, citations = []) => {
    const item_id = `msg_${id}_${outputIndex}`, output_index = outputIndex++;
    event('response.output_item.added', { item: { id: item_id, type: 'message', status: 'in_progress', content: [], phase, role: 'assistant' }, output_index });
    event('response.content_part.added', { content_index: 0, item_id, output_index, part: { type: 'output_text', annotations: [], logprobs: [], text: '' } });
    let position = 0, annotation_index = 0;
    for (const delta of split(text, deltaChars)) {
      event('response.output_text.delta', { content_index: 0, delta, item_id, logprobs: [], obfuscation: obfuscation(), output_index });
      position += delta.length;
      while (annotation_index < citations.length && citations[annotation_index].end <= position)
        event('response.output_text.annotation.added', { annotation: annotationOf(citations[annotation_index]), annotation_index: annotation_index++, content_index: 0, item_id, output_index });
    }
    const annotations = citations.map(annotationOf);
    event('response.output_text.done', { content_index: 0, item_id, logprobs: [], output_index, text });
    event('response.content_part.done', { content_index: 0, item_id, output_index, part: { type: 'output_text', annotations, logprobs: [], text } });
    const item = { id: item_id, type: 'message', status: 'completed', content: [{ type: 'output_text', annotations, logprobs: [], text }], phase, role: 'assistant' };
    event('response.output_item.done', { item, output_index });
    outputItems.push(item);
  };

  const codeItem = () => {
    const item_id = `ci_${id}_${outputIndex}`, output_index = outputIndex++;
    const code = 'import pandas as pd\n' + Array.from({ length: 12 }, (_, i) => `df${i} = pd.DataFrame({"a": range(${i * 10}), "b": range(${i * 10})})`).join('\n') + '\nprint(len(df1))\n';
    event('response.output_item.added', { item: { id: item_id, type: 'code_interpreter_call', status: 'in_progress', code: '', container_id: 'cntr_sim', outputs: [] }, output_index });
    event('response.code_interpreter_call.in_progress', { item_id, output_index });
    for (const delta of split(code, deltaChars)) event('response.code_interpreter_call_code.delta', { delta, item_id, obfuscation: obfuscation(), output_index });
    event('response.code_interpreter_call_code.done', { code, item_id, output_index });
    event('response.code_interpreter_call.interpreting', { item_id, output_index });
    event('response.code_interpreter_call.completed', { item_id, output_index });
    const item = { id: item_id, type: 'code_interpreter_call', status: 'completed', code, container_id: 'cntr_sim', outputs: [{ type: 'logs', logs: '10\n' }] };
    event('response.output_item.done', { item, output_index });
    outputItems.push(item);
  };

  // research: reasoning and searches interleaved, a commentary line and code runs between them
  const searchesPerReasoning = Math.ceil(state.searches / state.reasoning);
  let searches = 0;
  for (let r = 0; r < state.reasoning; r++) {
    reasoningItem();
    if (r === 1) messageItem('commentary', 'I will verify each system against primary sources before writing the report.');
    for (let k = 0; k < searchesPerReasoning && searches < state.searches; k++) searchItem(searches++);
    if (r === 2 || r === 4) codeItem();
  }
  reasoningItem();
  const { text, citations } = buildReport(state.textKB * 1024);
  // container files the code produced, cited in the first quarter of the report
  for (let f = 0; f < state.files; f++) {
    const end = Math.floor(text.length * (f + 1) / (4 * state.files));
    citations.push({ start: end, end, fileId: `cfile_sim_${f}`, filename: `figure-${f + 1}.png` });
  }
  citations.sort((a, b) => a.end - b.end);
  messageItem('final_answer', text, citations);
  const outputTokens = Math.round(text.length / 4);
  event('response.completed', { response: response({ status: 'completed', completed_at: created_at + 60, output: outputItems, usage: { input_tokens: 4200, input_tokens_details: { cache_write_tokens: 0, cached_tokens: 0 }, output_tokens: outputTokens * 2, output_tokens_details: { reasoning_tokens: outputTokens }, total_tokens: 4200 + outputTokens * 2 } }) });

  console.log(`[huge] ${model} mode=${state.mode} events=${chunks.length} text=${(text.length / 1024).toFixed(0)}KB deltaChars=${deltaChars} pace=${fast ? 0 : state.pace}ms`);
  const batch = fast ? 1 : Math.max(1, Math.round(state.batch));
  const sent = batch === 1 ? chunks : Array.from({ length: Math.ceil(chunks.length / batch) }, (_, i) => chunks.slice(i * batch, (i + 1) * batch).join(''));
  return { stream: true, chunks: sent, pace: fast ? 0 : state.pace * batch, slow: !fast };
}

// the scenario; the catalog probes every scenario once at startup, which must not build (and count) an answer
const responses = DIALECTS.find(d => d.id === 'openai-responses');
let probed = false;
responses.scenarios['huge'] = ({ model, streaming }) => {
  if (!streaming) return null;
  if (!probed) { probed = true; return { stream: true, chunks: [], pace: 0 }; }
  return buildHugeAnswer(model);
};

const service = await startService({ port: SERVICE_PORT });
console.log(`[huge] service ${service.url} (model gpt-5-sim-huge)`);

http.createServer((req, res) => {
  const query = new URL(req.url, 'http://control').searchParams;
  for (const [key, value] of query) state[key] = value !== '' && !isNaN(+value) ? +value : value;
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(state));
}).listen(CONTROL_PORT, '127.0.0.1', () => console.log(`[huge] control http://127.0.0.1:${CONTROL_PORT}/?mode=fast|real&pace=4&tok=1&textKB=150`));
