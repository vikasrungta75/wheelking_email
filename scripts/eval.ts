/**
 * Golden-set evaluation from the command line (and CI). Runs the live extractor prompt (or --prompt file.txt)
 * over every active golden case with the configured AI provider and fails when a measure is under its minimum.
 *   npm run eval
 *   npm run eval -- --min-precision 0.85 --min-recall 0.8 --json report.json
 * In CI without an API key the provider is the offline rules engine, which still guards the pipeline and the set.
 */
import '../server/env';
import fs from 'node:fs';
import { ensureSchema, getPool } from '../server/db';
import { seedDefaults } from '../server/setup';
import { livePrompt } from '../server/pipeline/prompts';
import { evaluate, goldenCases } from '../server/quality/eval';
import { getSettings } from '../server/settings';

const arg = (name: string, d?: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
await ensureSchema();
await seedDefaults();
const s = await getSettings();
const body = arg('prompt') ? fs.readFileSync(arg('prompt')!, 'utf8') : (await livePrompt('extractor')).body;
const cases = await goldenCases();
if (cases.length < 50) console.warn(`Warning: only ${cases.length} golden cases (the target is 50 or more)`);
console.log(`Evaluating ${cases.length} cases with ${s.ai.provider}${s.ai.provider === 'offline' ? '' : ` (${s.ai.model})`}…`);
const r = await evaluate(body, cases, (n) => { if (n % 10 === 0) process.stdout.write(`  ${n}/${cases.length}\n`); });
const pct = (v: number | null) => (v == null ? 'n/a' : `${(v * 100).toFixed(1)}%`);
console.log(`precision ${pct(r.precision)} · recall ${pct(r.recall)} · F1 ${pct(r.f1)} · criticality ${pct(r.criticalityAccuracy)} · working P/R ${pct(r.workingPrecision)}/${pct(r.workingRecall)} · evidence ${pct(r.evidenceMatchRate)} · failures ${r.failures}`);
const misses = r.details.filter((d: any) => !d.pass);
for (const d of misses.slice(0, 20)) console.log(`  ${d.name}: ${d.error || [...(d.misses || []).map((x: string) => `missed ${x}`), ...(d.extras || []).map((x: string) => `extra ${x}`)].join(', ')}`);
if (arg('json')) fs.writeFileSync(arg('json')!, JSON.stringify(r, null, 2));
const offline = s.ai.provider === 'offline';
const min = { precision: Number(arg('min-precision', offline ? '0.8' : '0.85')), recall: Number(arg('min-recall', offline ? '0.7' : '0.8')), evidence: Number(arg('min-evidence', '0.9')) };
const fails: string[] = [];
if (r.precision < min.precision) fails.push(`precision ${pct(r.precision)} < ${pct(min.precision)}`);
if (r.recall < min.recall) fails.push(`recall ${pct(r.recall)} < ${pct(min.recall)}`);
if (r.evidenceMatchRate != null && r.evidenceMatchRate < min.evidence) fails.push(`evidence ${pct(r.evidenceMatchRate)} < ${pct(min.evidence)}`);
if (r.failures > Math.ceil(cases.length * 0.05)) fails.push(`${r.failures} cases failed to analyse`);
await getPool().end();
if (fails.length) { console.error(`FAILED: ${fails.join('; ')}`); process.exit(1); }
console.log('Passed');
