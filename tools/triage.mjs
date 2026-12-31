#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const LABELS = ['snake', 'puppygirl', 'mobile', 'blocker', 'triage', 'dao-vote'];
const FIELD_ALIASES = {
  game: ['game', 'gra'], mode: ['mode', 'tryb'], device: ['device', 'urzadzenie'],
  browser: ['browser', 'przegladarka'], steps: ['steps', 'kroki', 'what happened', 'co sie stalo'],
  expected: ['expected', 'oczekiwane', 'what should happen', 'co powinno sie stac'],
  screenshot: ['screenshot', 'zrzut ekranu'],
};
function cleanValue(value) { return value.trim().replace(/^\*+|\*+$/g, '').trim(); }
function boolValue(value) {
  const v = value.trim().toLocaleLowerCase();
  if (/^(yes|y|true|tak|jest|attached|zalaczony|załączony|1)$/u.test(v)) return true;
  if (/^(no|n|false|nie|brak|0)$/u.test(v)) return false;
  return null;
}
export function parseReport(source) {
  if (typeof source !== 'string') throw new TypeError('Report must be text.');
  const fields = { game: '', mode: '', device: '', browser: '', steps: '', expected: '', screenshot: null };
  const aliases = new Map(Object.entries(FIELD_ALIASES).flatMap(([key, names]) => names.map(n => [n.toLocaleLowerCase(), key])));
  for (const line of source.split(/\r?\n/u)) {
    const match = line.match(/^\s{0,3}(?:[-*]\s*)?(.*?)\s*:\s*(.*?)\s*$/u);
    if (!match) continue;
    const fieldName = match[1].trim().replace(/^\*+|\*+$/g, '').trim();
    const key = aliases.get(fieldName.toLocaleLowerCase());
    if (!key) continue;
    const value = cleanValue(match[2]);
    if (key === 'screenshot') fields.screenshot = boolValue(value);
    else fields[key] = value;
  }
  return fields;
}
export function assessCompleteness(report) {
  const required = ['game', 'mode', 'device', 'browser', 'steps', 'expected'];
  const missing = required.filter(key => !(typeof report[key] === 'string' && report[key].trim()));
  if (report.screenshot === null || report.screenshot === undefined) missing.push('screenshot');
  return { complete: missing.length === 0, missing, score: required.length + 1 - missing.length, total: required.length + 1 };
}
export function detectMobileBlocker(report) {
  const device = (report.device || '').toLocaleLowerCase();
  const body = `${report.steps || ''} ${report.expected || ''}`.toLocaleLowerCase();
  const mobile = /\b(?:phone|mobile|tablet|android|iphone|ios|telefon|komorka|komórka|smartfon)\b/u.test(device);
  const cannotPlay = /(?:cannot|can't|unable to|fails? to|does not|doesn't|nie da sie|nie można|nie mozna|nie uruchamia|nie startuje|nie widac|nie widać|unplayable|blank screen|nothing is visible|stuck before)/u.test(body);
  const playContext = /(?:start|launch|play|load|visible|render|menu|game|uruchom|gra|ekran|widac|widać|dzial|dział)/u.test(body);
  return mobile && cannotPlay && playContext;
}
export function suggestLabels(report) {
  const text = [report.game, report.mode, report.device, report.browser, report.steps, report.expected].filter(Boolean).join(' ').toLocaleLowerCase();
  const labels = new Set(['triage']);
  if (/snake/u.test(text)) labels.add('snake');
  if (/puppygirl/u.test(text)) labels.add('puppygirl');
  if (/\b(?:phone|mobile|tablet|android|iphone|ios|telefon|komorka|komórka|smartfon)\b/u.test(text)) labels.add('mobile');
  if (/\b(?:dao vote|dao-vote|needs? (?:a )?vote|decision required|wymaga decyzji|glosowanie|głosowanie)\b/u.test(text)) labels.add('dao-vote');
  if (detectMobileBlocker(report)) labels.add('blocker');
  return LABELS.filter(label => labels.has(label));
}
export function createSummary(report) {
  const completeness = assessCompleteness(report);
  const labels = suggestLabels(report);
  const title = report.game ? `**${report.game}**` : '**Unspecified game**';
  const status = completeness.complete ? 'Complete' : `Needs info: ${completeness.missing.join(', ')}`;
  const lines = [
    `### Bug triage — ${title}`,
    `- **Mode:** ${report.mode || 'not provided'}`,
    `- **Device / browser:** ${[report.device, report.browser].filter(Boolean).join(' / ') || 'not provided'}`,
    `- **Steps / observed:** ${report.steps || 'not provided'}`,
    `- **Expected:** ${report.expected || 'not provided'}`,
    `- **Screenshot:** ${report.screenshot === null ? 'not specified' : report.screenshot ? 'yes' : 'no'}`,
    `- **Completeness:** ${status} (${completeness.score}/${completeness.total})`,
    `- **Labels:** ${labels.map(x => `\`${x}\``).join(', ')}`,
  ];
  if (detectMobileBlocker(report)) lines.push('- **Priority:** mobile blocker; investigate before new mode work.');
  return lines.join('\n');
}
export function usage() {
  return `Usage: node tools/triage.mjs [--help] <report-file>\n\nParse a Markdown or plain-text bug report and print a team-ready triage summary.\nUse '-' to read from stdin. Exit codes: 0 complete report, 1 incomplete report, 2 invalid arguments or unreadable input.`;
}
export async function runCli(args, io = { stdout: process.stdout, stderr: process.stderr, readFile }) {
  if (args.includes('--help') || args.includes('-h')) {
    if (args.length > 1) { io.stderr.write('Error: --help cannot be combined with other arguments.\n'); return 2; }
    io.stdout.write(`${usage()}\n`); return 0;
  }
  if (args.length !== 1 || (args[0].startsWith('-') && args[0] !== '-')) {
    io.stderr.write(`Error: expected exactly one report file.\n${usage()}\n`); return 2;
  }
  let content;
  try {
    if (args[0] === '-') {
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      content = Buffer.concat(chunks).toString('utf8');
    } else content = await io.readFile(args[0], 'utf8');
  } catch (error) {
    io.stderr.write(`Error: cannot read report: ${error.message}\n`); return 2;
  }
  const report = parseReport(content);
  const completeness = assessCompleteness(report);
  io.stdout.write(`${createSummary(report)}\n`);
  return completeness.complete ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => {
    process.stderr.write(`Error: ${error.message}\n`); process.exitCode = 2;
  });
}
