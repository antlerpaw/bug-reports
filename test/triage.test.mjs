import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { assessCompleteness, createSummary, detectMobileBlocker, parseReport, suggestLabels, LABELS, findDuplicateReports, createAgeReport, createBatchSummary, createTrendReport, formatTrendReport, createSlaReport, formatSlaReport, compareSnapshots, formatSnapshotDiff, createWorkloadReport, formatWorkloadReport, createDuplicateReport, formatDuplicateReport } from '../tools/triage.mjs';

const fixture = name => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const cli = (...args) => spawnSync(process.execPath, ['tools/triage.mjs', ...args], { encoding: 'utf8' });

test('parses Markdown and plain text aliases, preserving values', async () => {
  const report = parseReport(await fixture('needs-info.txt'));
  assert.equal(report.game, 'Snake 3D');
  assert.equal(report.steps, 'Open the game; it freezes.');
  assert.equal(report.expected, 'The round should begin.');
  assert.equal(report.screenshot, true);
});
test('recognizes bold labels and list formatted fields', () => {
  const report = parseReport('- **Game:** Snake 3D\n**Mode:** arcade\n- Device: desktop\nBrowser: Chromium 130\nSteps: click start\nExpected: round begins\nScreenshot: no');
  assert.equal(report.game, 'Snake 3D');
  assert.equal(report.mode, 'arcade');
  assert.equal(report.screenshot, false);
  assert.equal(assessCompleteness(report).complete, true);
});
test('rejects non-text report input', () => assert.throws(() => parseReport(null), TypeError));
test('parses GitHub issue form answers including multiline steps and an attachment', () => {
  const input = '### Game\n\nSnake 3D\n\n### Mode\n\nclassic\n\n### Device\n\nAndroid phone\n\n### Browser\n\nFirefox\n\n### What happened\n\n1. Open the game\n2. Cannot start: blank screen\n\n### What should happen\n\nGame starts\n\n### Screenshot\n\n![screen](https://example.invalid/image.png)';
  const report = parseReport(input);
  assert.equal(report.steps, '1. Open the game\n2. Cannot start: blank screen');
  assert.equal(report.screenshot, true);
  assert.equal(assessCompleteness(report).complete, true);
  assert.equal(detectMobileBlocker(report), true);
  const result = spawnSync(process.execPath, ['tools/triage.mjs', '-'], { encoding: 'utf8', input });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /mobile blocker/);
});
test('issue form empty answers and unrelated sections do not become report fields', () => {
  const report = parseReport('### Game\nSnake\n### Mode\n_No response_\n### What happened\nFirst line\nSteps: keep this line\n### Other\nDevice: phone\n### Screenshot\n_No response_');
  assert.equal(report.mode, '');
  assert.equal(report.steps, 'First line\nSteps: keep this line');
  assert.equal(report.device, '');
  assert.equal(report.screenshot, null);
  assert.equal(parseReport('### Screenshot\nnone').screenshot, false);
  assert.equal(parseReport('### Screenshot\nhttps://github.com/user-attachments/assets/abc').screenshot, true);
  assert.equal(parseReport('### Screenshot\nmaybe').screenshot, null);
});
test('scores completeness and lists every missing field', () => {
  const result = assessCompleteness(parseReport('Game: Snake 3D\nSteps: tap start'));
  assert.equal(result.complete, false);
  assert.deepEqual(result.missing, ['mode', 'device', 'browser', 'expected', 'screenshot']);
  assert.equal(result.score, 2);
  assert.equal(result.total, 7);
});
test('detects a mobile blocker from the sample report', async () => {
  const report = parseReport(await fixture('mobile-blocker.md'));
  assert.equal(detectMobileBlocker(report), true);
  assert.deepEqual(suggestLabels(report), ['puppygirl', 'mobile', 'blocker', 'triage']);
});
test('does not mark desktop issues or ordinary mobile defects as blockers', () => {
  const desktop = { device: 'desktop', steps: 'The game will not start', expected: 'start game' };
  const mobileMinor = { device: 'iPhone', steps: 'The menu color is wrong', expected: 'menu renders' };
  assert.equal(detectMobileBlocker(desktop), false);
  assert.equal(detectMobileBlocker(mobileMinor), false);
});
test('suggests only labels from the README vocabulary, with stable ordering', () => {
  const labels = suggestLabels(parseReport('Game: Snake 3D\nMode: DAO vote needed\nDevice: phone\nSteps: menu color is wrong\nExpected: readable menu'));
  assert.deepEqual(labels, ['snake', 'mobile', 'triage', 'dao-vote']);
  assert(labels.every(label => LABELS.includes(label)));
});
test('summary is compact, paste-ready and notes mobile blocker priority', async () => {
  const summary = createSummary(parseReport(await fixture('mobile-blocker.md')));
  assert.match(summary, /^### Bug triage/m);
  assert.match(summary, /Completeness:\*\* Complete \(7\/7\)/);
  assert.match(summary, /\*\*Priority:\*\* mobile blocker/);
  assert.match(summary, /`blocker`/);
});
test('--help prints usage and exits successfully', () => {
  const result = cli('--help');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage: node tools\/triage.mjs/);
});
test('CLI emits summary and returns 0 for complete report', () => {
  const result = cli('test/fixtures/mobile-blocker.md');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /mobile blocker/);
  assert.equal(result.stderr, '');
});
test('CLI returns 1 for incomplete report and explains missing fields', () => {
  const result = cli('test/fixtures/needs-info.txt');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Needs info: mode, device, browser/);
});
test('CLI rejects missing, extra and unknown arguments with status 2', () => {
  for (const args of [[], ['one', 'two'], ['--unknown']]) {
    const result = cli(...args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /expected exactly one report file/);
  }
});
test('CLI rejects help combined with another argument', () => {
  const result = cli('--help', 'file.md');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /cannot be combined/);
});
test('CLI reports unreadable input with status 2', () => {
  const result = cli('test/fixtures/no-such-report.md');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /cannot read report/);
});
test('finds near duplicate reports after title/body normalization', () => {
  const reports = [
    { title: 'Game won’t start!', steps: 'Open Snake 3D on Android; blank screen appears.' },
    { title: 'game wont start', steps: 'Open Snake 3D on Android, blank screen appears' },
  ];
  assert.deepEqual(findDuplicateReports(reports), [{ first: 0, second: 1, similarity: 1 }]);
});
test('does not report unrelated reports as duplicates', () => {
  const reports = [{ title: 'Audio crackles', steps: 'Sound breaks in desktop menu' }, { title: 'Login button missing', steps: 'Cannot submit account form' }];
  assert.deepEqual(findDuplicateReports(reports), []);
});
test('batch analyzers reject malformed reports and invalid duplicate thresholds', () => {
  for (const input of [null, 'report', []]) {
    if (Array.isArray(input)) continue;
    assert.throws(() => findDuplicateReports([input]), /Report at index 0 must be an object/);
    assert.throws(() => createAgeReport([input]), /Report at index 0 must be an object/);
  }
  assert.throws(() => findDuplicateReports([], -0.1), /threshold must be a number from 0 to 1/);
  assert.throws(() => findDuplicateReports([], 1.1), /threshold must be a number from 0 to 1/);
  assert.throws(() => findDuplicateReports([], Number.NaN), /threshold must be a number from 0 to 1/);
  assert.deepEqual(findDuplicateReports([{ title: 'same' }, { title: 'same' }], 1), [{ first: 0, second: 1, similarity: 1 }]);
});
test('age report validates increasing positive buckets and supports custom buckets', () => {
  for (const buckets of [[], [0], [-1, 7], [7, 7], [30, 7], [1.5, 7], '7,30']) {
    assert.throws(() => createAgeReport([], { buckets }), /buckets must be strictly increasing positive integers/);
  }
  const report = createAgeReport([
    { title: 'today', createdAt: '2026-12-31T00:00:00Z' },
    { title: 'three days', createdAt: '2026-12-28T00:00:00Z' },
    { title: 'ten days', createdAt: '2026-12-21T00:00:00Z' },
  ], { now: '2026-12-31T00:00:00Z', buckets: [2, 5] });
  assert.deepEqual(report.buckets, [{ days: 2, count: 1 }, { days: 5, count: 1 }, { days: '5+', count: 1 }]);
  assert.equal(report.oldest.title, 'ten days');
});
test('age report puts exact age boundaries in the next bucket and identifies oldest open', () => {
  const now = new Date('2026-12-31T00:00:00Z');
  const reports = [
    { title: 'one day', createdAt: '2026-12-30T00:00:00Z' },
    { title: 'seven days', createdAt: '2026-12-24T00:00:00Z' },
    { title: 'oldest', createdAt: '2026-11-01T00:00:00Z' },
    { title: 'closed old', createdAt: '2026-01-01T00:00:00Z', status: 'closed' },
  ];
  const result = createAgeReport(reports, { now });
  assert.deepEqual(result.buckets, [{ days: 1, count: 0 }, { days: 7, count: 1 }, { days: 30, count: 1 }, { days: '30+', count: 1 }]);
  assert.deepEqual(result.oldest, { index: 2, ageDays: 60, title: 'oldest' });
});
test('empty batch input produces zero counts and no oldest report', () => {
  assert.deepEqual(createAgeReport([], { now: '2026-12-31T00:00:00Z' }), { openCount: 0, buckets: [{ days: 1, count: 0 }, { days: 7, count: 0 }, { days: 30, count: 0 }, { days: '30+', count: 0 }], oldest: null });
  assert.match(createBatchSummary([]), /Oldest open:\*\* none/);
  assert.deepEqual(findDuplicateReports([]), []);
});
test('batch JSON format emits parseable duplicate, age, label and blocker details', () => {
  const reports = [
    { title: 'Puppygirl mobile start', createdAt: '2026-12-29T00:00:00Z', game: 'Puppygirl', device: 'Android phone', steps: 'Open game; blank screen, cannot start', expected: 'Game starts', mode: 'arcade', browser: 'Chrome', screenshot: true },
    { title: 'Puppygirl mobile start', createdAt: '2026-12-30T00:00:00Z', game: 'Puppygirl', device: 'Android phone', steps: 'Open game; blank screen, cannot start', expected: 'Game starts', mode: 'arcade', browser: 'Chrome', screenshot: true },
  ];
  const actual = spawnSync(process.execPath, ['tools/triage.mjs', '--batch', '--format', 'json', '-'], { encoding: 'utf8', input: JSON.stringify(reports) });
  assert.equal(actual.status, 0);
  const json = JSON.parse(actual.stdout);
  assert.equal(json.reportCount, 2);
  assert.equal(json.duplicates.length, 1);
  assert.equal(json.age.openCount, 2);
  assert.deepEqual(json.reports[0].labels, ['puppygirl', 'mobile', 'blocker', 'triage']);
  assert.equal(json.reports[0].blocker, true);
});
test('batch JSON format emits empty report arrays and zero age counts', () => {
  const result = spawnSync(process.execPath, ['tools/triage.mjs', '--batch', '--format', 'json', '-'], { encoding: 'utf8', input: '[]' });
  assert.equal(result.status, 0);
  const json = JSON.parse(result.stdout);
  assert.equal(json.reportCount, 0);
  assert.deepEqual(json.duplicates, []);
  assert.equal(json.age.openCount, 0);
  assert.deepEqual(json.reports, []);
});
test('batch CLI rejects an unknown format in Polish with status 2', () => {
  const result = cli('--batch', '--format', 'yaml', '-');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /nieznany format raportu: yaml/);
});
test('batch JSON includes matching duplicate pair details', () => {
  const reports = [{ title: 'Audio crackles', steps: 'Sound breaks in desktop menu' }, { title: 'Audio crackles', steps: 'Sound breaks in desktop menu' }];
  const result = spawnSync(process.execPath, ['tools/triage.mjs', '--batch', '--format', 'json', '-'], { encoding: 'utf8', input: JSON.stringify(reports) });
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout).duplicates, [{ first: 0, second: 1, similarity: 1 }]);
});
test('trend report bins by UTC week and flags volume and new blocker regressions', () => {
  const reports = [
    ...Array.from({ length: 2 }, (_, i) => ({ createdAt: `2026-12-${String(1 + i).padStart(2, '0')}T12:00:00Z`, title: 'Routine issue', steps: 'small defect' })),
    ...Array.from({ length: 4 }, (_, i) => ({ createdAt: `2026-12-${String(28 + i).padStart(2, '0')}T12:00:00Z`, game: 'Puppygirl', device: 'Android phone', steps: 'Cannot start; blank screen', expected: 'Game starts' })),
  ];
  const result = createTrendReport(reports, { now: '2027-01-01T12:00:00Z', weeks: 5 });
  assert.equal(result.weeks.length, 5);
  assert.equal(result.weeks.at(-1).opened, 4);
  assert.equal(result.weeks.at(-1).blockers, 4);
  assert.equal(result.totals.openNow, 6);
  assert.deepEqual(result.regressions.map(item => item.metric), ['opened', 'new_blockers']);
});
test('trend report groups currently open reports by age and normalized severity', () => {
  const result = createTrendReport([
    { title: 'fresh', createdAt: '2026-12-31T12:00:00Z', severity: 'P0' },
    { title: 'week old', createdAt: '2026-12-25T00:00:00Z', priority: 'High' },
    { title: 'month old', createdAt: '2026-11-30T00:00:00Z', severity: 'low' },
    { title: 'unknown', createdAt: '2026-12-31T00:00:00Z', severity: 'urgent' },
    { title: 'closed excluded', createdAt: '2026-12-01T00:00:00Z', severity: 'critical', status: 'closed' },
  ], { now: '2027-01-01T00:00:00Z', weeks: 2 });
  assert.deepEqual(result.ageSeverity, [
    { days: 1, severity: { critical: 1, high: 0, medium: 0, low: 0, unspecified: 0 } },
    { days: 7, severity: { critical: 0, high: 0, medium: 0, low: 0, unspecified: 1 } },
    { days: 30, severity: { critical: 0, high: 1, medium: 0, low: 0, unspecified: 0 } },
    { days: '30+', severity: { critical: 0, high: 0, medium: 0, low: 1, unspecified: 0 } },
  ]);
  assert.match(formatTrendReport(result), /Open reports by age and severity/);
  assert.match(formatTrendReport(result, 'csv'), /age_days/);
});
test('trend analysis rejects malformed reports and invalid dates', () => {
  assert.throws(() => createTrendReport([null]), /Report at index 0 must be an object/);
  assert.throws(() => createTrendReport([[]]), /Report at index 0 must be an object/);
  assert.throws(() => createTrendReport([], { now: 'not-a-date' }), /now must be a valid date/);
});
test('trend formatters produce Markdown and escaped CSV, including empty windows', () => {
  const trend = createTrendReport([{ title: 'A, "quoted" issue', createdAt: '2026-12-31T00:00:00Z', status: 'closed' }], { now: '2027-01-01T00:00:00Z', weeks: 2 });
  const md = formatTrendReport(trend);
  assert.match(md, /\| Week starting \| Opened \| Closed/);
  assert.match(md, /1 opened, 1 closed; 0 currently open/);
  const csv = formatTrendReport(trend, 'csv');
  assert.match(csv, /^"week","opened","closed","blockers","mobile"/);
  assert.equal(csv.split('\n').length, 7);
  assert.throws(() => formatTrendReport(trend, 'text'), TypeError);
  assert.equal(createTrendReport([], { now: '2027-01-01T00:00:00Z', weeks: 2 }).totals.openNow, 0);
});
test('trend CLI exports CSV and rejects invalid week windows', () => {
  const reports = [{ createdAt: '2026-12-31T00:00:00Z', title: 'issue' }];
  const csv = spawnSync(process.execPath, ['tools/triage.mjs', '--trends', '--format', 'csv', '--weeks', '2', '-'], { encoding: 'utf8', input: JSON.stringify(reports) });
  assert.equal(csv.status, 0);
  assert.match(csv.stdout, /^"week","opened","closed"/);
  const invalid = cli('--trends', '--weeks', '1', '-');
  assert.equal(invalid.status, 2);
});
test('snapshot comparison classifies intake, closure, reopening and blocker changes', () => {
  const previous = [
    { id: 'a', status: 'open', game: 'Snake', device: 'Android phone', steps: 'Menu color is wrong' },
    { id: 'b', status: 'open', title: 'Close me' },
    { id: 'c', status: 'closed', title: 'Reopen me' },
    { id: 'd', status: 'open', title: 'Removed report' },
  ];
  const current = [
    { id: 'a', status: 'open', game: 'Snake', device: 'Android phone', steps: 'Cannot start; blank screen', expected: 'Game starts' },
    { id: 'b', status: 'closed', title: 'Close me' },
    { id: 'c', status: 'open', title: 'Reopen me' },
    { id: 'e', status: 'open', game: 'Puppygirl', device: 'Android phone', steps: 'Cannot start; blank screen', expected: 'Game starts' },
  ];
  assert.deepEqual(compareSnapshots(previous, current), {
    previousCount: 4, currentCount: 4,
    changes: { added: ['e'], removed: ['d'], closed: ['b'], reopened: ['c'], statusChanged: [{ id: 'b', from: 'open', to: 'closed' }, { id: 'c', from: 'closed', to: 'open' }], newBlockers: ['a', 'e'], clearedBlockers: [] },
    regressions: [{ metric: 'new_blockers', count: 2, reports: ['a', 'e'] }, { metric: 'reopened', count: 1, reports: ['c'] }],
  });
});
test('snapshot comparison validates identities and supports a custom identity field', () => {
  assert.throws(() => compareSnapshots([{}], []), /no identity/);
  assert.throws(() => compareSnapshots([{ id: 'x' }, { id: 'X' }], []), /duplicate identity/);
  assert.deepEqual(compareSnapshots([{ issue: 'AP-1' }], [{ issue: 'AP-1', status: 'closed' }], { key: 'issue' }).changes.closed, ['ap-1']);
  assert.throws(() => compareSnapshots([], {}), /arrays/);
});
test('snapshot diff formats Polish Markdown and JSON and CLI reads two files', () => {
  const diff = compareSnapshots([{ id: 'one', status: 'open' }], [{ id: 'one', status: 'closed' }]);
  assert.match(formatSnapshotDiff(diff), /### Porównanie zrzutów zgłoszeń/);
  assert.match(formatSnapshotDiff(diff), /Zamknięte:\*\* one/);
  assert.deepEqual(JSON.parse(formatSnapshotDiff(diff, 'json')), diff);
  assert.throws(() => formatSnapshotDiff(diff, 'csv'), TypeError);
  const cliResult = spawnSync(process.execPath, ['tools/triage.mjs', '--compare', '-', '-', '--format', 'json'], { encoding: 'utf8', input: JSON.stringify([{ id: 'one' }]) });
  assert.equal(cliResult.status, 0);
  assert.equal(JSON.parse(cliResult.stdout).changes.added.length, 0);
});
test('SLA report evaluates resolution and first response against severity targets', () => {
  const result = createSlaReport([
    { id: 'critical-open', createdAt: '2026-12-31T00:00:00Z', severity: 'P0', firstResponseAt: '2026-12-31T03:00:00Z' },
    { id: 'high-resolved', createdAt: '2026-12-29T00:00:00Z', closedAt: '2026-12-30T00:00:00Z', status: 'closed', priority: 'high', firstResponseAt: '2026-12-29T25:00:00Z' },
    { id: 'missing-date', title: 'No intake timestamp' },
  ], { now: '2027-01-01T00:00:00Z' });
  assert.equal(result.totals.evaluated, 2);
  assert.equal(result.totals.excluded, 1);
  assert.equal(result.totals.resolutionBreaches, 1);
  assert.equal(result.totals.responseMeasured, 1);
  assert.equal(result.totals.responseBreaches, 0);
  assert.equal(result.reports[0].resolutionBreached, true);
  assert.equal(result.reports[1].elapsedHours, 24);
  assert.equal(result.bySeverity.high.compliancePercent, 100);
  assert.match(formatSlaReport(result), /Resolution breaches/);
  assert.match(formatSlaReport(result, 'csv'), /^"id","status","severity"/);
  assert.throws(() => formatSlaReport(result, 'text'), TypeError);
});
test('SLA validates dates, targets and batch rows and handles empty input', () => {
  assert.throws(() => createSlaReport([null]), /Report at index 0 must be an object/);
  assert.throws(() => createSlaReport([], { now: 'bad date' }), /now must be a valid date/);
  assert.throws(() => createSlaReport([], { targets: { critical: 0 } }), /SLA target for critical must be a positive number/);
  assert.throws(() => createSlaReport([], { targets: null }), /targets must be an object/);
  const empty = createSlaReport([], { now: '2027-01-01T00:00:00Z' });
  assert.equal(empty.totals.compliancePercent, null);
  assert.equal(empty.totals.evaluated, 0);
});
test('SLA CLI exports JSON and rejects malformed arguments', () => {
  const reports = [{ id: 'late', createdAt: '2026-12-20T00:00:00Z', severity: 'critical' }];
  const result = spawnSync(process.execPath, ['tools/triage.mjs', '--sla', '--format', 'json', '-'], { encoding: 'utf8', input: JSON.stringify(reports) });
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).totals.resolutionBreaches, 1);
  const invalid = cli('--sla', '--format', 'yaml', '-');
  assert.equal(invalid.status, 2);
  const nonArray = spawnSync(process.execPath, ['tools/triage.mjs', '--sla', '-'], { encoding: 'utf8', input: '{}' });
  assert.equal(nonArray.status, 2);
});

test('workload groups status and severity and finds oldest dated open report', () => {
  const result = createWorkloadReport([
    { assignee: 'team-a', createdAt: '2026-12-30', severity: 'P0' },
    { assignee: ' team-a ', created: '2026-12-01', priority: 'high' },
    { assignee: 'team-a', status: 'resolved', severity: 'blocker', createdAt: '2026-01-01' },
    { assignee: 'team-a', createdAt: '2028-01-01', severity: 'unknown' },
    { assignee: '', status: 'closed', severity: 'P2' },
    { assignee: null, openedAt: 'invalid', severity: 'P3' },
  ], { now: '2027-01-01T00:00:00Z' });
  assert.equal(result.assignees.length, 2);
  const [team, unassigned] = result.assignees;
  assert.equal(team.open, 3);
  assert.equal(team.closed, 1);
  assert.deepEqual(team.bySeverity.critical, { open: 1, closed: 1 });
  assert.deepEqual(team.bySeverity.high, { open: 1, closed: 0 });
  assert.deepEqual(team.bySeverity.unspecified, { open: 1, closed: 0 });
  assert.deepEqual(team.oldestOpen, { index: 1, createdAt: '2026-12-01T00:00:00.000Z', ageDays: 31 });
  assert.equal(unassigned.assignee, null);
  assert.deepEqual(unassigned.bySeverity.medium, { open: 0, closed: 1 });
  assert.deepEqual(unassigned.bySeverity.low, { open: 1, closed: 0 });
  assert.equal(unassigned.oldestOpen, null);
});
test('workload validates input and formats escaped Markdown, CSV and JSON', () => {
  assert.throws(() => createWorkloadReport({}), /array/);
  for (const row of [null, [], 1]) assert.throws(() => createWorkloadReport([row]), /index 0 must be an object/);
  assert.throws(() => createWorkloadReport([{ assignee: {} }]), /Assignee at index 0/);
  assert.throws(() => createWorkloadReport([], { now: 'invalid' }), /valid date/);
  assert.deepEqual(createWorkloadReport([], { now: '2027-01-01' }).assignees, []);
  const result = createWorkloadReport([{ assignee: 'team|"a,b"', createdAt: null }], { now: '2027-01-01' });
  assert.equal(result.assignees[0].oldestOpen, null);
  assert.match(formatWorkloadReport(result), /team\\\|"a,b"/);
  assert.match(formatWorkloadReport(result, 'csv'), /"team\|""a,b"""/);
  assert.deepEqual(JSON.parse(formatWorkloadReport(result, 'json')), result);
  assert.throws(() => formatWorkloadReport(result, 'yaml'), /format must be/);
});
test('workload CLI supports all formats, stdin and rejects invalid input', () => {
  const input = JSON.stringify([{ assignee: 'team-a', severity: 'P1' }]);
  for (const format of ['markdown', 'csv', 'json']) {
    const result = spawnSync(process.execPath, ['tools/triage.mjs', '--workload', '--format', format, '-'], { encoding: 'utf8', input });
    assert.equal(result.status, 0, result.stderr);
    if (format === 'json') assert.equal(JSON.parse(result.stdout).assignees[0].bySeverity.high.open, 1);
    else assert.match(result.stdout, /team-a/);
  }
  for (const args of [['--workload'], ['--workload', '--format', 'yaml', '-'], ['--workload', '--unknown', '-'], ['--workload', '-', 'extra'], ['--workload', '--format', 'json', '--format', 'csv', '-']]) assert.equal(cli(...args).status, 2);
  for (const input of ['{}', '[null]', '[{"assignee":42}]', 'bad json']) {
    const result = spawnSync(process.execPath, ['tools/triage.mjs', '--workload', '-'], { encoding: 'utf8', input });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /cannot create workload report/);
  }
});


test('duplicate report compares normalized titles and keyword overlap without empty matches', () => {
  const result = createDuplicateReport([
    { title: 'Błąd ekranu!', keywords: ['android', 'menu'] },
    { title: 'BLAD ekranu', keywords: ['desktop'] },
    { title: 'menu android', keywords: 'blad ekranu' },
    { title: 'Sound issue' }, {}, {},
  ]);
  assert.deepEqual(result.pairs, [
    { first: 0, second: 1, similarity: 0.4, reason: 'title' },
    { first: 0, second: 2, similarity: 1, reason: 'keywords' },
  ]);
  assert.deepEqual(createDuplicateReport([]), { reportCount: 0, pairs: [] });
  for (const rows of [{}, [null], [[]], [{ title: 3 }], [{ keywords: [3] }]]) assert.throws(() => createDuplicateReport(rows));
});
test('duplicate report exports all formats and validates CLI arguments and input', () => {
  const input = JSON.stringify([{ title: 'Blank screen' }, { title: 'blank screen!' }]);
  for (const format of ['markdown', 'csv', 'json']) {
    const result = spawnSync(process.execPath, ['tools/triage.mjs', '--duplikaty', '--format', format, '-'], { encoding: 'utf8', input });
    assert.equal(result.status, 0, result.stderr);
    if (format === 'json') assert.deepEqual(JSON.parse(result.stdout).pairs, [{ first: 0, second: 1, similarity: 1, reason: 'title' }]);
    else assert.match(result.stdout, /first_index/);
  }
  assert.throws(() => formatDuplicateReport(createDuplicateReport([]), 'yaml'));
  for (const args of [['--duplikaty'], ['--duplikaty', '--format', 'yaml', '-'], ['--duplikaty', '--unknown'], ['--duplikaty', '-', 'extra'], ['--duplikaty', '--format', 'json', '--format', 'csv', '-']]) assert.equal(cli(...args).status, 2);
  for (const input of ['{}', '[null]', 'bad json']) {
    const result = spawnSync(process.execPath, ['tools/triage.mjs', '--duplikaty', '-'], { encoding: 'utf8', input });
    assert.equal(result.status, 2);
  }
});
