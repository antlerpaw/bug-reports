import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { assessCompleteness, createSummary, detectMobileBlocker, parseReport, suggestLabels, LABELS } from '../tools/triage.mjs';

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
