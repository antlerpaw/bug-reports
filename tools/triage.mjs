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
  if (/^(no|n|none|false|nie|brak|0)$/u.test(v)) return false;
  return null;
}
export function parseReport(source) {
  if (typeof source !== 'string') throw new TypeError('Report must be text.');
  const fields = { game: '', mode: '', device: '', browser: '', steps: '', expected: '', screenshot: null };
  const aliases = new Map(Object.entries(FIELD_ALIASES).flatMap(([key, names]) => names.map(n => [n.toLocaleLowerCase(), key])));
  const lines = source.split(/\r?\n/u);
  // GitHub issue forms serialize answers under level-three headings.
  if (lines.some(line => /^\s{0,3}###\s+(.+?)\s*#*\s*$/u.test(line) && aliases.has(line.replace(/^\s{0,3}###\s+/u, '').replace(/\s*#*\s*$/u, '').toLocaleLowerCase()))) {
    let key = null, answer = [];
    const flush = () => {
      if (!key) return;
      const value = answer.join('\n').trim();
      const empty = !value || /^_No response_$/iu.test(value);
      if (key === 'screenshot') {
        fields.screenshot = empty ? null : boolValue(value);
        if (!empty && fields.screenshot === null && /(?:!\[[^\]]*\]\([^)]+\)|https:\/\/github\.com\/user-attachments\/assets\/\S+)/iu.test(value)) fields.screenshot = true;
      } else fields[key] = empty ? '' : value;
    };
    for (const line of lines) {
      const heading = line.match(/^\s{0,3}###\s+(.+?)\s*#*\s*$/u);
      if (heading) { flush(); key = aliases.get(heading[1].trim().toLocaleLowerCase()) || null; answer = []; }
      else if (key) answer.push(line);
    }
    flush();
    return fields;
  }
  for (const line of lines) {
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
const WORD_RE = /[\p{L}\p{N}]+/gu;
export function normalizeReportText(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLocaleLowerCase()
    .replace(/ł/gu, 'l').replace(/[’‘`´]/gu, "'").replace(/['’]/gu, '').match(WORD_RE)?.join(' ') || '';
}
function reportTokens(report) {
  return new Set(normalizeReportText([report.title, report.game, report.mode, report.steps, report.expected, report.body].filter(Boolean).join(' ')).split(/\s+/u).filter(token => token.length > 1));
}
export function findDuplicateReports(reports, threshold = 0.65) {
  if (!Array.isArray(reports)) throw new TypeError('Reports must be an array.');
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new RangeError('threshold must be a number from 0 to 1.');
  reports.forEach((report, index) => {
    if (!report || typeof report !== 'object' || Array.isArray(report)) throw new TypeError(`Report at index ${index} must be an object.`);
  });
  const indexed = reports.map((report, index) => ({ report, index, tokens: reportTokens(report) }));
  const duplicates = [];
  for (let left = 0; left < indexed.length; left++) for (let right = left + 1; right < indexed.length; right++) {
    const a = indexed[left], b = indexed[right];
    if (!a.tokens.size || !b.tokens.size) continue;
    let shared = 0;
    for (const token of a.tokens) if (b.tokens.has(token)) shared++;
    const similarity = shared / (a.tokens.size + b.tokens.size - shared);
    if (similarity >= threshold) duplicates.push({ first: a.index, second: b.index, similarity: Number(similarity.toFixed(3)) });
  }
  return duplicates;
}
export function createDuplicateReport(reports) {
  if (!Array.isArray(reports)) throw new TypeError('Reports must be an array.');
  const items = reports.map((report, index) => {
    if (!report || typeof report !== 'object' || Array.isArray(report)) throw new TypeError(`Report at index ${index} must be an object.`);
    if (report.title != null && typeof report.title !== 'string') throw new TypeError(`Title at index ${index} must be a string.`);
    const keywords = report.keywords ?? [];
    if (!(typeof keywords === 'string' || (Array.isArray(keywords) && keywords.every(word => typeof word === 'string')))) throw new TypeError(`Keywords at index ${index} must be a string or array of strings.`);
    const title = normalizeReportText(report.title);
    const words = normalizeReportText(`${title} ${Array.isArray(keywords) ? keywords.join(' ') : keywords}`);
    return { title, tokens: new Set(words.split(' ').filter(Boolean)) };
  });
  const pairs = [];
  for (let first = 0; first < items.length; first++) for (let second = first + 1; second < items.length; second++) {
    const a = items[first], b = items[second];
    if (!a.tokens.size || !b.tokens.size) continue;
    let shared = 0;
    for (const token of a.tokens) if (b.tokens.has(token)) shared++;
    const similarity = shared / (a.tokens.size + b.tokens.size - shared);
    const sameTitle = Boolean(a.title && a.title === b.title);
    if (sameTitle || similarity >= 0.65) pairs.push({ first, second, similarity: Number(similarity.toFixed(3)), reason: sameTitle ? 'title' : 'keywords' });
  }
  return { reportCount: reports.length, pairs };
}
export function formatDuplicateReport(report, format = 'markdown') {
  if (!['markdown', 'csv', 'json'].includes(format)) throw new TypeError('format must be markdown, csv or json.');
  if (format === 'json') return JSON.stringify(report, null, 2);
  const headers = ['first_index', 'second_index', 'similarity', 'reason'];
  const rows = report.pairs.map(pair => [pair.first, pair.second, pair.similarity, pair.reason]);
  if (format === 'csv') return [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\n');
  return ['### Potential duplicate reports', '', `Reports: ${report.reportCount}; pairs: ${rows.length}. Indices start at 0.`, '', `| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map(row => `| ${row.join(' | ')} |`)].join('\n');
}
export function createAgeReport(reports, { now = new Date(), buckets = [1, 7, 30] } = {}) {
  if (!Array.isArray(reports)) throw new TypeError('Reports must be an array.');
  if (!Array.isArray(buckets) || !buckets.length || buckets.some((limit, index) => !Number.isInteger(limit) || limit <= 0 || (index > 0 && limit <= buckets[index - 1]))) {
    throw new RangeError('buckets must be strictly increasing positive integers.');
  }
  reports.forEach((report, index) => {
    if (!report || typeof report !== 'object' || Array.isArray(report)) throw new TypeError(`Report at index ${index} must be an object.`);
  });
  const at = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(at)) throw new TypeError('now must be a valid date.');
  const open = reports.map((report, index) => ({ report, index, time: new Date(report.createdAt ?? report.created ?? report.openedAt).getTime() }))
    .filter(item => !/^(closed|resolved|done|complete|completed)$/iu.test(String(item.report.status || 'open')))
    .filter(item => Number.isFinite(item.time));
  const days = item => Math.max(0, Math.floor((at - item.time) / 86400000));
  const counts = buckets.map((limit, index) => ({ days: limit, count: open.filter(item => days(item) >= (index ? buckets[index - 1] : 0) && days(item) < limit).length }));
  const oldest = [...open].sort((a, b) => a.time - b.time)[0];
  return { openCount: open.length, buckets: [...counts, { days: `${buckets.at(-1)}+`, count: open.filter(item => days(item) >= buckets.at(-1)).length }], oldest: oldest ? { index: oldest.index, ageDays: days(oldest), title: oldest.report.title || oldest.report.game || '' } : null };
}
export function createBatchSummary(reports, options = {}) {
  const duplicates = findDuplicateReports(reports, options.threshold);
  const age = createAgeReport(reports, options);
  const lines = ['### Bug report overview', `- **Reports:** ${reports.length}`, `- **Potential duplicates:** ${duplicates.length}`];
  for (const pair of duplicates) lines.push(`  - Reports ${pair.first + 1} and ${pair.second + 1} (${Math.round(pair.similarity * 100)}% token similarity)`);
  lines.push(`- **Open reports with dates:** ${age.openCount}`, `- **Age buckets:** ${age.buckets.map(bucket => `${bucket.days} days: ${bucket.count}`).join(', ')}`, `- **Oldest open:** ${age.oldest ? `${age.oldest.title || `Report ${age.oldest.index + 1}`} (${age.oldest.ageDays} days)` : 'none'}`);
  return lines.join('\n');
}
export function createBatchReport(reports, options = {}) {
  const duplicates = findDuplicateReports(reports, options.threshold);
  const details = reports.map((report, index) => {
    const fields = parseReportFields(report);
    const completeness = assessCompleteness(fields);
    return { index, title: report.title || report.game || '', labels: suggestLabels(fields), blocker: detectMobileBlocker(fields), completeness };
  });
  return { reportCount: reports.length, duplicates, age: createAgeReport(reports, options), reports: details };
}
function reportTime(report) { return new Date(report.createdAt ?? report.created ?? report.openedAt).getTime(); }
function isClosed(report) { return /^(closed|resolved|done|complete|completed)$/iu.test(String(report.status || 'open')); }
function weekStart(time) {
  const date = new Date(time);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}
export function createTrendReport(reports, { now = new Date(), weeks = 8 } = {}) {
  if (!Array.isArray(reports)) throw new TypeError('Reports must be an array.');
  reports.forEach((report, index) => {
    if (!report || typeof report !== 'object' || Array.isArray(report)) throw new TypeError(`Report at index ${index} must be an object.`);
  });
  const at = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(at)) throw new TypeError('now must be a valid date.');
  if (!Number.isInteger(weeks) || weeks < 2 || weeks > 104) throw new RangeError('weeks must be an integer from 2 to 104.');
  const currentStart = weekStart(at);
  const start = new Date(`${currentStart}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (weeks - 1) * 7);
  const bins = Array.from({ length: weeks }, (_, i) => {
    const date = new Date(start); date.setUTCDate(date.getUTCDate() + i * 7);
    return { week: date.toISOString().slice(0, 10), opened: 0, closed: 0, blockers: 0, mobile: 0 };
  });
  const ageLimits = [1, 7, 30];
  const severityOrder = ['critical', 'high', 'medium', 'low', 'unspecified'];
  const ageSeverity = [...ageLimits.map(days => ({ days, severity: Object.fromEntries(severityOrder.map(level => [level, 0])) })), { days: '30+', severity: Object.fromEntries(severityOrder.map(level => [level, 0])) }];
  const binMap = new Map(bins.map(bin => [bin.week, bin]));
  const labelsByReport = reports.map(report => suggestLabels(parseReportFields(report)));
  reports.forEach((report, index) => {
    const time = reportTime(report);
    if (!Number.isFinite(time) || time > at) return;
    const bin = binMap.get(weekStart(time));
    if (!bin) return;
    bin.opened++;
    if (isClosed(report)) bin.closed++;
    if (labelsByReport[index].includes('blocker')) bin.blockers++;
    if (labelsByReport[index].includes('mobile')) bin.mobile++;
  });
  const previous = bins.slice(0, -1).reduce((sum, bin) => sum + bin.opened, 0) / (weeks - 1);
  const latest = bins.at(-1);
  const regressions = [];
  if (previous > 0 && latest.opened >= Math.ceil(previous * 1.5) && latest.opened > previous) regressions.push({ metric: 'opened', previousWeeklyAverage: Number(previous.toFixed(2)), latest: latest.opened, ratio: Number((latest.opened / previous).toFixed(2)) });
  if (latest.blockers > 0 && bins.slice(0, -1).every(bin => bin.blockers === 0)) regressions.push({ metric: 'new_blockers', previousWeeklyAverage: 0, latest: latest.blockers, ratio: null });
  const openNow = reports.filter(report => !isClosed(report) && Number.isFinite(reportTime(report)) && reportTime(report) <= at);
  for (const report of openNow) {
    const ageDays = Math.floor((at - reportTime(report)) / 86400000);
    const bucketIndex = ageLimits.findIndex((limit, index) => ageDays >= (index ? ageLimits[index - 1] : 0) && ageDays < limit);
    const bucket = ageSeverity[bucketIndex < 0 ? ageSeverity.length - 1 : bucketIndex];
    const rawSeverity = String(report.severity ?? report.priority ?? '').trim().toLocaleLowerCase();
    const severity = /^(critical|blocker|p0|sev(?:erity)?\s*1|highest)$/u.test(rawSeverity) ? 'critical' : /^(high|p1|sev(?:erity)?\s*2)$/u.test(rawSeverity) ? 'high' : /^(medium|normal|p2|sev(?:erity)?\s*3)$/u.test(rawSeverity) ? 'medium' : /^(low|p3|sev(?:erity)?\s*4)$/u.test(rawSeverity) ? 'low' : 'unspecified';
    bucket.severity[severity]++;
  }
  return { weeks: bins, ageSeverity, totals: { opened: bins.reduce((s, b) => s + b.opened, 0), closed: bins.reduce((s, b) => s + b.closed, 0), openNow: openNow.length, blockers: openNow.reduce((s, report) => s + (suggestLabels(parseReportFields(report)).includes('blocker') ? 1 : 0), 0) }, regressions };
}
function csvCell(value) { return `"${String(value ?? '').replace(/"/gu, '""')}"`; }
export function formatTrendReport(trend, format = 'markdown') {
  if (!['markdown', 'csv'].includes(format)) throw new TypeError('format must be markdown or csv.');
  if (format === 'csv') return [['week', 'opened', 'closed', 'blockers', 'mobile', 'age_days', 'critical', 'high', 'medium', 'low', 'unspecified'], ...trend.weeks.map(({ week, opened, closed, blockers, mobile }) => [week, opened, closed, blockers, mobile, '', '', '', '', '', '']), ...trend.ageSeverity.map(bucket => ['', '', '', '', '', bucket.days, bucket.severity.critical, bucket.severity.high, bucket.severity.medium, bucket.severity.low, bucket.severity.unspecified])].map(row => row.map(csvCell).join(',')).join('\n');
  const lines = ['### Bug report trends', '', '| Week starting | Opened | Closed | Blockers | Mobile |', '| --- | ---: | ---: | ---: | ---: |', ...trend.weeks.map(bin => `| ${bin.week} | ${bin.opened} | ${bin.closed} | ${bin.blockers} | ${bin.mobile} |`), '', '#### Open reports by age and severity', '', '| Age (days) | Critical | High | Medium | Low | Unspecified |', '| --- | ---: | ---: | ---: | ---: | ---: |', ...trend.ageSeverity.map(bucket => `| ${bucket.days} | ${bucket.severity.critical} | ${bucket.severity.high} | ${bucket.severity.medium} | ${bucket.severity.low} | ${bucket.severity.unspecified} |`), '', `- **Totals:** ${trend.totals.opened} opened, ${trend.totals.closed} closed; ${trend.totals.openNow} currently open (${trend.totals.blockers} blockers).`, `- **Regression signals:** ${trend.regressions.length ? trend.regressions.map(item => item.metric === 'opened' ? `opened reports rose to ${item.latest} from a prior weekly average of ${item.previousWeeklyAverage}` : `${item.latest} new blocker(s) appeared`).join('; ') : 'none'}`];
  return lines.join('\n');
}
const SLA_LEVELS = ['critical', 'high', 'medium', 'low', 'unspecified'];
function normalizedSeverity(report) {
  const value = String(report.severity ?? report.priority ?? '').trim().toLocaleLowerCase();
  return /^(critical|blocker|p0|sev(?:erity)?\s*1|highest)$/u.test(value) ? 'critical'
    : /^(high|p1|sev(?:erity)?\s*2)$/u.test(value) ? 'high'
      : /^(medium|normal|p2|sev(?:erity)?\s*3)$/u.test(value) ? 'medium'
        : /^(low|p3|sev(?:erity)?\s*4)$/u.test(value) ? 'low' : 'unspecified';
}
export function createSlaReport(reports, { now = new Date(), targets = { critical: 4, high: 24, medium: 72, low: 168, unspecified: 72 } } = {}) {
  if (!Array.isArray(reports)) throw new TypeError('Reports must be an array.');
  reports.forEach((report, index) => {
    if (!report || typeof report !== 'object' || Array.isArray(report)) throw new TypeError(`Report at index ${index} must be an object.`);
  });
  const at = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(at)) throw new TypeError('now must be a valid date.');
  if (!targets || typeof targets !== 'object' || Array.isArray(targets)) throw new TypeError('targets must be an object of positive hour limits.');
  const normalizedTargets = Object.fromEntries(SLA_LEVELS.map(level => [level, targets[level] ?? targets.default]));
  for (const [level, hours] of Object.entries(normalizedTargets)) if (!Number.isFinite(hours) || hours <= 0) throw new RangeError(`SLA target for ${level} must be a positive number of hours.`);
  const evaluated = reports.map((report, index) => {
    const openedAt = new Date(report.createdAt ?? report.created ?? report.openedAt).getTime();
    const resolvedAt = new Date(report.closedAt ?? report.resolvedAt ?? report.completedAt).getTime();
    const isClosed = /^(closed|resolved|done|complete|completed)$/iu.test(String(report.status || 'open'));
    const validResolvedAt = isClosed && Number.isFinite(resolvedAt) && resolvedAt >= openedAt && resolvedAt <= at;
    const endAt = validResolvedAt ? resolvedAt : at;
    const severity = normalizedSeverity(report);
    const targetHours = normalizedTargets[severity];
    const elapsedHours = Number.isFinite(openedAt) && openedAt <= at ? Math.max(0, (endAt - openedAt) / 3600000) : null;
    const responseAt = new Date(report.firstResponseAt ?? report.respondedAt).getTime();
    const responseHours = Number.isFinite(openedAt) && Number.isFinite(responseAt) && responseAt >= openedAt && responseAt <= endAt ? (responseAt - openedAt) / 3600000 : null;
    return { index, id: report.id ?? report.number ?? report.url ?? report.title ?? `report-${index + 1}`, title: report.title || '', status: isClosed ? 'closed' : 'open', severity, targetHours, elapsedHours: elapsedHours === null ? null : Number(elapsedHours.toFixed(2)), resolutionBreached: elapsedHours !== null && elapsedHours > targetHours, responseHours: responseHours === null ? null : Number(responseHours.toFixed(2)), responseBreached: responseHours !== null && responseHours > targetHours };
  });
  const bySeverity = Object.fromEntries(SLA_LEVELS.map(level => {
    const rows = evaluated.filter(row => row.severity === level && row.elapsedHours !== null);
    const breaches = rows.filter(row => row.resolutionBreached).length;
    return [level, { targetHours: normalizedTargets[level], evaluated: rows.length, breaches, compliancePercent: rows.length ? Number(((rows.length - breaches) / rows.length * 100).toFixed(1)) : null }];
  }));
  const valid = evaluated.filter(row => row.elapsedHours !== null);
  const breached = valid.filter(row => row.resolutionBreached);
  return { asOf: new Date(at).toISOString(), targets: normalizedTargets, totals: { reports: reports.length, evaluated: valid.length, excluded: reports.length - valid.length, open: valid.filter(row => row.status === 'open').length, resolved: valid.filter(row => row.status === 'closed').length, resolutionBreaches: breached.length, compliancePercent: valid.length ? Number(((valid.length - breached.length) / valid.length * 100).toFixed(1)) : null, responseMeasured: valid.filter(row => row.responseHours !== null).length, responseBreaches: evaluated.filter(row => row.responseBreached).length }, bySeverity, breaches: breached.sort((a, b) => b.elapsedHours - a.elapsedHours), reports: evaluated };
}
export function formatSlaReport(sla, format = 'markdown') {
  if (!['markdown', 'csv'].includes(format)) throw new TypeError('format must be markdown or csv.');
  if (format === 'csv') return [['id', 'status', 'severity', 'target_hours', 'elapsed_hours', 'resolution_breached', 'response_hours', 'response_breached'], ...sla.reports.map(row => [row.id, row.status, row.severity, row.targetHours, row.elapsedHours, row.resolutionBreached, row.responseHours, row.responseBreached])].map(row => row.map(csvCell).join(',')).join('\n');
  const lines = ['### Bug report SLA', '', `As of ${sla.asOf}`, '', '| Severity | Target (hours) | Evaluated | Breaches | Compliance |', '| --- | ---: | ---: | ---: | ---: |'];
  for (const [severity, row] of Object.entries(sla.bySeverity)) lines.push(`| ${severity} | ${row.targetHours} | ${row.evaluated} | ${row.breaches} | ${row.compliancePercent === null ? 'n/a' : `${row.compliancePercent}%`} |`);
  lines.push('', `- **Resolution SLA:** ${sla.totals.resolutionBreaches} breaches / ${sla.totals.evaluated} evaluated; ${sla.totals.compliancePercent === null ? 'n/a' : `${sla.totals.compliancePercent}%`} compliant.`, `- **Response SLA:** ${sla.totals.responseBreaches} breaches / ${sla.totals.responseMeasured} measured.`, `- **Open / resolved:** ${sla.totals.open} / ${sla.totals.resolved}`, `- **Excluded:** ${sla.totals.excluded} reports without a usable opening date.`);
  if (sla.breaches.length) { lines.push('', '#### Resolution breaches', ''); for (const row of sla.breaches) lines.push(`- ${row.id}: ${row.elapsedHours}h against ${row.targetHours}h (${row.severity})`); }
  return lines.join('\n');
}
export function createWorkloadReport(reports, { now = new Date() } = {}) {
  if (!Array.isArray(reports)) throw new TypeError('Reports must be an array.');
  const at = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(at)) throw new TypeError('now must be a valid date.');
  const groups = new Map();
  reports.forEach((report, index) => {
    if (!report || typeof report !== 'object' || Array.isArray(report)) throw new TypeError(`Report at index ${index} must be an object.`);
    if (report.assignee != null && typeof report.assignee !== 'string') throw new TypeError(`Assignee at index ${index} must be a string or null.`);
    const assignee = report.assignee?.trim() || null;
    if (!groups.has(assignee)) groups.set(assignee, { assignee, open: 0, closed: 0, bySeverity: Object.fromEntries(SLA_LEVELS.map(level => [level, { open: 0, closed: 0 }])), oldestOpen: null });
    const group = groups.get(assignee);
    const status = isClosed(report) ? 'closed' : 'open';
    group[status]++;
    group.bySeverity[normalizedSeverity(report)][status]++;
    const rawDate = report.createdAt ?? report.created ?? report.openedAt;
    const time = rawDate == null || rawDate === '' ? NaN : new Date(rawDate).getTime();
    if (status === 'open' && Number.isFinite(time) && time <= at && (!group.oldestOpen || time < Date.parse(group.oldestOpen.createdAt))) {
      group.oldestOpen = { index, createdAt: new Date(time).toISOString(), ageDays: Math.floor((at - time) / 86400000) };
    }
  });
  return { asOf: new Date(at).toISOString(), assignees: [...groups.values()].sort ( (a, b) => a.assignee === null ? 1 : b.assignee === null ? -1 : a.assignee < b.assignee ? -1 : a.assignee > b.assignee ? 1 : 0) };
}
export function formatWorkloadReport(workload, format = 'markdown') {
  if (!['markdown', 'csv', 'json'].includes(format)) throw new TypeError('format must be markdown, csv or json.');
  if (format === 'json') return JSON.stringify(workload, null, 2);
  const headers = ['assignee', 'open', 'closed', ...SLA_LEVELS.flatMap(level => [`${level}_open`, `${level}_closed`]), 'oldest_open_index', 'oldest_open_created_at', 'oldest_open_age_days'];
  const rows = workload.assignees.map(row => [row.assignee, row.open, row.closed, ...SLA_LEVELS.flatMap(level => [row.bySeverity[level].open, row.bySeverity[level].closed]), row.oldestOpen?.index, row.oldestOpen?.createdAt, row.oldestOpen?.ageDays]);
  if (format === 'csv') return [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\n');
  const escape = value => String(value ?? '').replace(/\\/gu, '\\\\').replace(/\|/gu, '\\|').replace(/[\r\n]+/gu, ' ');
  return ['### Bug report workload', '', `As of ${workload.asOf}`, '', `| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map(row => `| ${row.map(escape).join(' | ')} |`)].join('\n');
}
const CLOSED_STATES = /^(closed|resolved|done|complete|completed)$/iu;
function snapshotKey(report, index, keyField = 'id') {
  const value = report?.[keyField] ?? report?.id ?? report?.number ?? report?.url ?? report?.title;
  if (value === undefined || value === null || String(value).trim() === '') throw new TypeError(`Report at index ${index} has no identity; provide ${keyField}, id, number, url, or title.`);
  return String(value).trim().toLocaleLowerCase();
}
function snapshotClosed(report) { return CLOSED_STATES.test(String(report.status || 'open').trim()); }
function snapshotBlocker(report) { return suggestLabels(parseReportFields(report)).includes('blocker'); }
export function compareSnapshots(previous, current, { key = 'id' } = {}) {
  if (!Array.isArray(previous) || !Array.isArray(current)) throw new TypeError('Both snapshots must be arrays of reports.');
  if (typeof key !== 'string' || !key.trim()) throw new TypeError('key must be a non-empty field name.');
  const indexSnapshot = (reports, name) => {
    const map = new Map();
    reports.forEach((report, index) => {
      if (!report || typeof report !== 'object' || Array.isArray(report)) throw new TypeError(`${name} report at index ${index} must be an object.`);
      const id = snapshotKey(report, index, key);
      if (map.has(id)) throw new TypeError(`${name} snapshot contains duplicate identity: ${id}.`);
      map.set(id, report);
    });
    return map;
  };
  const before = indexSnapshot(previous, 'Previous');
  const after = indexSnapshot(current, 'Current');
  const changes = { added: [], removed: [], closed: [], reopened: [], statusChanged: [], newBlockers: [], clearedBlockers: [] };
  for (const [id, report] of after) {
    const old = before.get(id);
    if (!old) { changes.added.push(id); if (snapshotBlocker(report)) changes.newBlockers.push(id); continue; }
    const wasClosed = snapshotClosed(old), isClosed = snapshotClosed(report);
    if (!wasClosed && isClosed) changes.closed.push(id);
    if (wasClosed && !isClosed) changes.reopened.push(id);
    if (String(old.status || 'open').toLocaleLowerCase() !== String(report.status || 'open').toLocaleLowerCase()) changes.statusChanged.push({ id, from: old.status || 'open', to: report.status || 'open' });
    if (!snapshotBlocker(old) && snapshotBlocker(report)) changes.newBlockers.push(id);
    if (snapshotBlocker(old) && !snapshotBlocker(report)) changes.clearedBlockers.push(id);
  }
  for (const id of before.keys()) if (!after.has(id)) changes.removed.push(id);
  const regressions = [];
  if (changes.newBlockers.length) regressions.push({ metric: 'new_blockers', count: changes.newBlockers.length, reports: changes.newBlockers });
  if (changes.reopened.length) regressions.push({ metric: 'reopened', count: changes.reopened.length, reports: changes.reopened });
  return { previousCount: previous.length, currentCount: current.length, changes, regressions };
}
export function formatSnapshotDiff(diff, format = 'markdown') {
  if (!['markdown', 'json'].includes(format)) throw new TypeError('format must be markdown or json.');
  if (format === 'json') return JSON.stringify(diff, null, 2);
  const labels = { added: 'Nowe', removed: 'Usunięte', closed: 'Zamknięte', reopened: 'Ponownie otwarte', newBlockers: 'Nowe blokery', clearedBlockers: 'Usunięte blokery' };
  const lines = ['### Porównanie zrzutów zgłoszeń', '', `- **Poprzedni zrzut:** ${diff.previousCount}`, `- **Bieżący zrzut:** ${diff.currentCount}`];
  for (const [key, title] of Object.entries(labels)) lines.push(`- **${title}:** ${diff.changes[key].length ? diff.changes[key].map(x => typeof x === 'string' ? x : x.id).join(', ') : 'brak'}`);
  lines.push(`- **Zmiany statusu:** ${diff.changes.statusChanged.length ? diff.changes.statusChanged.map(x => `${x.id}: ${x.from} → ${x.to}`).join('; ') : 'brak'}`);
  lines.push(`- **Sygnały regresji:** ${diff.regressions.length ? diff.regressions.map(x => `${x.metric} (${x.count})`).join(', ') : 'brak'}`);
  return lines.join('\n');
}
function parseReportFields(report) {
  return { game: report.game || '', mode: report.mode || '', device: report.device || '', browser: report.browser || '', steps: report.steps || '', expected: report.expected || '', screenshot: report.screenshot ?? null };
}
export function usage() {
  return `Usage: node tools/triage.mjs [--help] <report-file>\n       node tools/triage.mjs --batch [--format text|json] <reports.json>\n       node tools/triage.mjs --trends [--format markdown|csv|json] [--weeks N] <reports.json>\n       node tools/triage.mjs --sla [--format markdown|csv|json] <reports.json>\n       node tools/triage.mjs --workload [--format markdown|csv|json] <reports.json>\n       node tools/triage.mjs --duplikaty [--format markdown|csv|json] <reports.json>\n       node tools/triage.mjs --compare <previous.json> <current.json> [--format markdown|json] [--key FIELD]\n\nParse one Markdown or plain-text bug report, analyze batches, compare snapshots, export weekly trends or calculate SLA compliance. Use '-' to read from stdin. Snapshot identities use FIELD, id, number, url, or title. Exit codes: 0 success, 1 incomplete single report, 2 invalid arguments or unreadable input.`;
}
export async function runCli(args, io = { stdout: process.stdout, stderr: process.stderr, readFile }) {
  if (args.includes('--help') || args.includes('-h')) {
    if (args.length > 1) { io.stderr.write('Error: --help cannot be combined with other arguments.\n'); return 2; }
    io.stdout.write(`${usage()}\n`); return 0;
  }
  if (args[0] === '--batch') {
    let format = 'text';
    let file;
    if (args.length === 2) file = args[1];
    else if (args.length === 4 && args[1] === '--format') { format = args[2]; file = args[3]; }
    else { io.stderr.write(`Error: --batch expects one JSON file.\n${usage()}\n`); return 2; }
    if (!['text', 'json'].includes(format)) { io.stderr.write(`Error: nieznany format raportu: ${format}. Dozwolone formaty: text, json.\n`); return 2; }
    try {
      const content = file === '-' ? await new Promise((resolve, reject) => { let data = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => data += chunk); process.stdin.on('end', () => resolve(data)); process.stdin.on('error', reject); }) : await io.readFile(file, 'utf8');
      const reports = JSON.parse(content);
      if (!Array.isArray(reports)) throw new TypeError('JSON input must be an array of reports.');
      io.stdout.write(format === 'json' ? `${JSON.stringify(createBatchReport(reports), null, 2)}\n` : `${createBatchSummary(reports)}\n`); return 0;
    } catch (error) { io.stderr.write(`Error: cannot analyze reports: ${error.message}\n`); return 2; }
  }
  if (args[0] === '--trends') {
    let format = 'markdown', weeks = 8, file, i = 1;
    while (i < args.length) {
      if (args[i] === '--format' && args[i + 1]) { format = args[i + 1]; i += 2; }
      else if (args[i] === '--weeks' && args[i + 1]) { weeks = Number(args[i + 1]); i += 2; }
      else if (!file) { file = args[i++]; }
      else { i++; file = undefined; break; }
    }
    if (!file || !['markdown', 'csv', 'json'].includes(format) || !Number.isInteger(weeks) || weeks < 2 || weeks > 104) { io.stderr.write(`Error: invalid trends arguments.\n${usage()}\n`); return 2; }
    try {
      const content = file === '-' ? await new Promise((resolve, reject) => { let data = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => data += chunk); process.stdin.on('end', () => resolve(data)); process.stdin.on('error', reject); }) : await io.readFile(file, 'utf8');
      const reports = JSON.parse(content);
      if (!Array.isArray(reports)) throw new TypeError('JSON input must be an array of reports.');
      const trend = createTrendReport(reports, { weeks });
      io.stdout.write(`${format === 'json' ? JSON.stringify(trend, null, 2) : formatTrendReport(trend, format)}\n`); return 0;
    } catch (error) { io.stderr.write(`Error: cannot create trends: ${error.message}\n`); return 2; }
  }
  if (args[0] === '--duplikaty') {
    let format = 'markdown', file, seenFormat = false;
    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--format' && !seenFormat && args[i + 1] && !args[i + 1].startsWith('-')) { format = args[++i]; seenFormat = true; }
      else if (!file && (args[i] === '-' || !args[i].startsWith('-'))) file = args[i];
      else { io.stderr.write('Error: invalid duplicate report arguments.\n'); return 2; }
    }
    if (!file || !['markdown', 'csv', 'json'].includes(format)) { io.stderr.write('Error: invalid duplicate report arguments.\n'); return 2; }
    try {
      const content = file === '-' ? await new Promise((resolve, reject) => { let data = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => data += chunk); process.stdin.on('end', () => resolve(data)); process.stdin.on('error', reject); }) : await io.readFile(file, 'utf8');
      io.stdout.write(`${formatDuplicateReport(createDuplicateReport(JSON.parse(content)), format)}\n`); return 0;
    } catch (error) { io.stderr.write(`Error: cannot create duplicate report: ${error.message}\n`); return 2; }
  }
  if (args[0] === '--workload') {
    let format = 'markdown', file, seenFormat = false;
    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--format' && !seenFormat && args[i + 1] && !args[i + 1].startsWith('-')) { format = args[++i]; seenFormat = true; }
      else if (!file && (args[i] === '-' || !args[i].startsWith('-'))) file = args[i];
      else { io.stderr.write('Error: invalid workload arguments.\n'); return 2; }
    }
    if (!file || !['markdown', 'csv', 'json'].includes(format)) { io.stderr.write('Error: invalid workload arguments.\n'); return 2; }
    try {
      const content = file === '-' ? await new Promise((resolve, reject) => { let data = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => data += chunk); process.stdin.on('end', () => resolve(data)); process.stdin.on('error', reject); }) : await io.readFile(file, 'utf8');
      io.stdout.write(`${formatWorkloadReport(createWorkloadReport(JSON.parse(content)), format)}\n`); return 0;
    } catch (error) { io.stderr.write(`Error: cannot create workload report: ${error.message}\n`); return 2; }
  }
  if (args[0] === '--sla') {
    let format = 'markdown';
    const positional = [];
    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--format' && args[i + 1]) format = args[++i];
      else positional.push(args[i]);
    }
    if (positional.length !== 1 || !['markdown', 'csv', 'json'].includes(format)) { io.stderr.write(`Error: invalid SLA arguments.\n${usage()}\n`); return 2; }
    try {
      const content = positional[0] === '-' ? await new Promise((resolve, reject) => { let data = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => data += chunk); process.stdin.on('end', () => resolve(data)); process.stdin.on('error', reject); }) : await io.readFile(positional[0], 'utf8');
      const reports = JSON.parse(content);
      if (!Array.isArray(reports)) throw new TypeError('JSON input must be an array of reports.');
      const sla = createSlaReport(reports);
      io.stdout.write(`${format === 'json' ? JSON.stringify(sla, null, 2) : formatSlaReport(sla, format)}\n`); return 0;
    } catch (error) { io.stderr.write(`Error: cannot create SLA report: ${error.message}\n`); return 2; }
  }
  if (args[0] === '--compare') {
    let format = 'markdown', key = 'id';
    const positional = [];
    for (let i = 1; i < args.length; i++) {
      if (args[i] === '--format' && args[i + 1]) { format = args[++i]; }
      else if (args[i] === '--key' && args[i + 1]) { key = args[++i]; }
      else positional.push(args[i]);
    }
    if (positional.length !== 2 || !['markdown', 'json'].includes(format)) { io.stderr.write(`Error: invalid compare arguments.\n${usage()}\n`); return 2; }
    try {
      let stdinContent;
      const read = async file => {
        if (file === '-') {
          if (stdinContent === undefined) stdinContent = await new Promise((resolve, reject) => { let data = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => data += chunk); process.stdin.on('end', () => resolve(data)); process.stdin.on('error', reject); });
          return JSON.parse(stdinContent);
        }
        return JSON.parse(await io.readFile(file, 'utf8'));
      };
      const previous = await read(positional[0]);
      const current = await read(positional[1]);
      io.stdout.write(`${formatSnapshotDiff(compareSnapshots(previous, current, { key }), format)}\n`); return 0;
    } catch (error) { io.stderr.write(`Error: cannot compare snapshots: ${error.message}\n`); return 2; }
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
