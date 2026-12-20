'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const m = require('../nba_stake_quarters.js');

const mk = (q, line, o, u, status = 'active') => ({ name: `${['1st', '2nd', '3rd', '4th'][q - 1]} Quarter - Total`, status, specifiers: `quarternr=${q}|total=${line}`, outcomes: [{ name: `Over ${line}`, odds: o, active: true }, { name: `Under ${line}`, odds: u, active: true }] });
const body = (...ms) => ({ groups: [{ name: 'main', markets: [] }, { name: 'quarters', markets: ms.map((x) => [x]) }] });
const game = (over) => ({ officialId: 'NBA_20990101_BOS@ATL', start: Date.UTC(2098, 11, 31, 20), away: '塞爾提克', home: '老鷹', qAway: [], qHome: [], period: 0, clock: '0.0', state: 'pre', statusName: 'STATUS_SCHEDULED', ...over });

test('只取單節總分大小，不收單隊大小', () => {
  const team = { ...mk(1, 29.5, 1.8, 1.9), name: '1st Quarter - Brooklyn Nets total' };
  assert.deepStrictEqual(m.parseQuarterTotals(body(mk(1, 57.5, 1.79, 1.89), team, mk(4, 51.5, 1.85, 1.85))), {
    1: { line: 57.5, o: 1.79, u: 1.89, act: true }, 4: { line: 51.5, o: 1.85, u: 1.85, act: true } });
  assert.strictEqual(m.parseQuarterTotals(body(mk(1, 57.5, 1.79, 1.89, 'deactivated')))[1].act, false);
  assert.strictEqual(m.parseQuarterTotals(body(mk(1, 55.5, 1.5, 2.4), mk(1, 57.5, 1.85, 1.85)))[1].line, 57.5);
});

test('盤口只加不改、沒變不重複；判定用開賽前最後一盤，沒開過就留空', () => {
  const e = { quarters: {} };
  const add = (b, t) => m.addObservation(e, m.parseQuarterTotals(b), t);
  assert.strictEqual(add(body(mk(1, 57.5, 1.8, 1.9), mk(2, 55.5, 1.8, 1.9)), 1), 2);
  assert.strictEqual(add(body(mk(1, 57.5, 1.8, 1.9), mk(2, 55.5, 1.8, 1.9)), 2), 0);
  assert.strictEqual(add(body(mk(1, 56.5, 1.8, 1.9)), 3), 1);
  Object.assign(e, { qAway: [20, 30, 20, 20], qHome: [20, 37, 21, 22] });
  const s = m.summarize(e);
  assert.deepStrictEqual([s.quarters.q1.line, s.quarters.q4.line, s.pattern], [56.5, null, '小大？？']);
});

test('整場流程：賽前收盤口 → 場中完全不抓 → 完賽補比分與判定', async () => {
  const file = path.join(m.DIR, '2099-01-01.json');
  fs.rmSync(file, { force: true });
  let g = game(), oddsCalls = 0;
  let markets = body(mk(1, 55.5, 1.85, 1.85), mk(2, 54.5, 1.85, 1.85), mk(3, 53.5, 1.85, 1.85), mk(4, 49.5, 1.85, 1.85));
  const request = async (e) => { if (e.startsWith('/odds/')) { oddsCalls++; return markets; } return e.endsWith('/nba') ? { schedule: [{ fixtures: [{ slug: 's1', name: 'Atlanta Hawks - Boston Celtics', date: g.start }] }] } : { schedule: [] }; };
  const run = (now) => m.collectOnce({ now, request, espn: async () => [g] });
  try {
    assert.strictEqual((await run(g.start - 3600e3)).rows, 4);
    markets = body(mk(1, 40.5, 1.85, 1.85));
    g = game({ state: 'in', statusName: 'STATUS_IN_PROGRESS', period: 1, clock: '5:00', qAway: [10], qHome: [8] });
    assert.strictEqual((await run(g.start + 600e3)).rows, 0);
    g = game();                                                  // ESPN 還沒更新、但已過開賽時間
    assert.strictEqual((await run(g.start + 60e3)).rows, 0);
    assert.strictEqual(oddsCalls, 1);
    g = game({ state: 'post', statusName: 'STATUS_FINAL', period: 4, qAway: [25, 25, 30, 25], qHome: [25, 25, 30, 20] });
    await run(g.start + 9000e3);
    const e = JSON.parse(fs.readFileSync(file, 'utf8')).entries['NBA_20990101_BOS@ATL'];
    assert.deepStrictEqual([e.summary.pattern, e.summary.quarters.q4.line, e.quarters.q1.length], ['小小大小', 49.5, 1]);
  } finally { fs.rmSync(file, { force: true }); }
});

test('電腦與 GitHub 兩份合併：列取聯集不重複、只增不減、完賽用合併後的盤重新判定', () => {
  const r = (t, line, src) => ({ t: `2026-12-21T0${t}:00:00.000Z`, line, o: 1.85, u: 1.85, act: true, ...(src ? { src } : {}) });
  const pc = { date: '2026-12-21', updated: '2026-12-21T01:00:00.000Z', entries: {
    A: { officialId: 'A', quarters: { q1: [r(1, 57.5)], q2: [r(1, 55.5)] } },
    B: { officialId: 'B', quarters: { q1: [r(1, 50.5)] } } } };
  const gh = { date: '2026-12-21', updated: '2026-12-21T03:00:00.000Z', entries: {
    A: { officialId: 'A', quarters: { q1: [r(1, 57.5), r(2, 57.5), r(3, 58.5, 'github')], q4: [r(3, 53.5, 'github')] },
      qAway: [30, 30, 30, 30], qHome: [30, 20, 20, 20], status: 'finished' },
    C: { officialId: 'C', quarters: { q1: [r(2, 60.5, 'github')] } } } };
  const m1 = m.mergeDay(pc, gh), m2 = m.mergeDay(gh, pc);
  assert.deepStrictEqual(Object.keys(m1.entries).sort(), ['A', 'B', 'C']);
  assert.deepStrictEqual(m1.entries.A.quarters.q1.map((x) => x.line), [57.5, 58.5]);   // 01:00 與 02:00 同盤只留一列
  assert.deepStrictEqual(m1.entries.A.quarters.q2.map((x) => x.line), [55.5]);         // 電腦有、GitHub 沒有 → 保留
  assert.strictEqual(m1.entries.A.summary.pattern, '大小？小');                          // 60>58.5（GitHub 的盤）、50<55.5（電腦的盤）、Q3 沒盤、50<53.5
  assert.deepStrictEqual(m1.entries.A.quarters, m2.entries.A.quarters);
  assert.strictEqual(m1.updated, '2026-12-21T03:00:00.000Z');
  assert.strictEqual(m.mergeDay(null, gh), gh);
});
