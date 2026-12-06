'use strict';
// 永久盤口存檔（odds_archive.js，2026-12-07）
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('../odds_archive.js');

const iso = (h) => new Date(Date.UTC(2026, 11, 5, h)).toISOString();

test('unionRows：冰球新→舊的順序保留；同時間同一列以新版為準', () => {
  const old = [{ at: iso(3), hd: 'B' }, { at: iso(2), hd: 'A' }, { at: iso(1), hd: 'A' }];
  const cur = [{ at: iso(4), hd: 'C' }, { at: iso(3), hd: 'B2' }];
  const u = A.unionRows(old, cur);
  assert.deepEqual(u.map((r) => r.hd), ['C', 'B2', 'A', 'A']);
});

test('unionRows：籃球舊→新的順序保留；不同來源同時間都留', () => {
  const old = [{ observedAt: iso(1), provider: 'x', line: 5 }, { observedAt: iso(2), provider: 'x', line: 6 }];
  const cur = [{ observedAt: iso(2), provider: 'y', line: 7 }, { observedAt: iso(3), provider: 'x', line: 8 }];
  assert.deepEqual(A.unionRows(old, cur).map((r) => r.line), [5, 6, 7, 8]);
});

test('mergeEntry：即時檔被從空檔重來（12/06 事故）→ 舊歷史不掉、現值用新的、開盤用最早的', () => {
  const old = { fixtureId: 9, ml: 'old', hdLinesOpen: { at: iso(1), lines: 'open-real' },
    history: [{ at: iso(3), hd: 'B' }, { at: iso(1), hd: 'A' }], lastPregameAt: iso(3) };
  const cur = { fixtureId: 9, ml: 'new', hdLinesOpen: { at: iso(5), lines: 'open-restart' },
    history: [{ at: iso(5), hd: 'C' }], lastPregameAt: iso(5) };
  const m = A.mergeEntry(old, cur);
  assert.equal(m.ml, 'new');
  assert.equal(m.hdLinesOpen.lines, 'open-real');
  assert.deepEqual(m.history.map((r) => r.hd), ['C', 'B', 'A']);
  assert.deepEqual(A.mergeEntry(m, cur), m, '重跑不變');
});

test('mergeEntry：存檔比較新時不被舊快照蓋掉（補歷史時順序顛倒也安全）', () => {
  const newer = { line: 8, history: [{ observedAt: iso(1), line: 5 }, { observedAt: iso(4), line: 8 }] };
  const older = { line: 5, history: [{ observedAt: iso(1), line: 5 }] };
  const m = A.mergeEntry(newer, older);
  assert.equal(m.line, 8);
  assert.equal(m.history.length, 2);
});

test('mergeEntry：賽程比分沒有歷史 → 新值覆蓋、空值不蓋舊比分；台彩序列是陣列 → 聯集', () => {
  const m = A.mergeEntry({ officialId: 'X', status: 'finished', awayScore: 3, homeScore: 2 }, { officialId: 'X', status: 'finished', awayScore: null, time: '08:00' });
  assert.deepEqual([m.awayScore, m.homeScore, m.time], [3, 2, '08:00']);
  assert.equal(A.mergeEntry([{ t: iso(1), hdVal: 1.5 }], [{ t: iso(2), hdVal: 2.5 }]).length, 2);
});

test('dayOf：各來源的鍵都算成台灣日期', () => {
  assert.equal(A.dayOf('NHL_20261205_鯊魚@島人_0800', { officialId: 'NHL_20261205_鯊魚@島人_0800' }), '2026-12-05');
  assert.equal(A.dayOf('NBA_20261130_BOS@SA', { scheduledStart: '2026-11-30T00:30:00Z' }), '2026-11-30');
  const st = Date.parse('2026-12-04T23:00:00Z');                                   // 台灣 12/05 07:00
  assert.equal(A.dayOf(`${st}-a-b`, { startTime: st }), '2026-12-05');
  assert.equal(A.dayOf(`${st}|Away|Home`, { away: 'Away' }), '2026-12-05');
  assert.equal(A.dayOf('x', { date: '2026-12-01' }), '2026-12-01');
  assert.equal(A.dayOf('x', {}), null);
});

test('entriesOf：最上層就是場次的台彩序列略過 updated；陣列型賽程用 officialId', () => {
  assert.deepEqual(A.entriesOf(A.SOURCES.nba_lottery_series, { updated: 'x', NBA_20261130_A: [{ t: iso(1) }] }).map(([k]) => k), ['NBA_20261130_A']);
  assert.deepEqual(A.entriesOf(A.SOURCES.nba_pregame, { games: [{ officialId: 'NBA_20261130_A' }, { x: 1 }] }).map(([k]) => k), ['NBA_20261130_A']);
});

test('mergeIntoArchive：寫日檔、重跑不寫、補回的 -restored- 鍵併進同一場', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oddsarch-'));
  const st = Date.parse('2026-12-04T23:00:00Z');
  const g = { fixtureId: 77, startTime: st, history: [{ at: iso(1), hd: 'A' }] };
  let r = A.mergeIntoArchive(root, 'stake_api_odds', [[`${st}-a-b`, g]], 'T1');
  assert.deepEqual([r.changed, r.added], [1, 1]);
  r = A.mergeIntoArchive(root, 'stake_api_odds', [[`${st}-a-b`, g]], 'T2');
  assert.equal(r.changed, 0);
  r = A.mergeIntoArchive(root, 'stake_api_odds', [[`${st}-restored-77`, { ...g, history: [{ at: iso(2), hd: 'B' }] }]], 'T3');
  assert.deepEqual([r.changed, r.added], [1, 0]);
  const day = JSON.parse(fs.readFileSync(path.join(root, 'data/archive/stake_api_odds/2026-12-05.json'), 'utf8'));
  assert.deepEqual(Object.keys(day.entries), [`${st}-a-b`]);
  assert.equal(day.entries[`${st}-a-b`].history.length, 2);
  fs.rmSync(root, { recursive: true, force: true });
});

test('runLive：壞掉的即時檔整份略過，存檔不動', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oddsarch-'));
  fs.mkdirSync(path.join(root, 'data'));
  fs.writeFileSync(path.join(root, 'data/stake_api_odds.json'), '{"games":{');
  fs.writeFileSync(path.join(root, 'data/nba_pregame.json'), JSON.stringify({ games: [{ officialId: 'NBA_20261130_A@B', awayScore: 1 }] }));
  const res = A.runLive(root, 'T');
  assert.equal(res.stake_api_odds, 'unreadable (skipped)');
  assert.equal(res.nba_pregame.changed, 1);
  fs.rmSync(root, { recursive: true, force: true });
});
