'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'nba.html'), 'utf8');

function loadLineMove(doc) {
  const start = source.indexOf('const BB_PLATFORMS = ');
  const end = source.indexOf('function collectCrossTab(leagueFilter){', start);
  assert.ok(start >= 0 && end > start, '找不到讓分級距原始程式');
  const sandbox = { doc, window: {}, nbaSeriesCache: {}, seriesCache: {} };
  vm.runInNewContext(`${source.slice(start, end)}
this.api = { bbPlatformLine, bbMoveGroup, bbSnapScore, collectLineMoves, BB_GROUPS };`, sandbox);
  return sandbox.api;
}

const line = (openFav, openLine, closeFav, closeLine, closeTotal = 220.5) => ({ openFav, openLine, closeFav, closeLine, closeTotal, points: 2 });

test('分組：加深／縮小以 2 分為界，1.5 分以內算微調，讓分方不同算換邊', () => {
  const { bbMoveGroup } = loadLineMove({});
  assert.equal(bbMoveGroup(line('home', 5.5, 'home', 7.5)), 'deeper');
  assert.equal(bbMoveGroup(line('home', 5.5, 'home', 3.5)), 'shallower');
  assert.equal(bbMoveGroup(line('home', 5.5, 'home', 7)), 'small');
  assert.equal(bbMoveGroup(line('home', 5.5, 'home', 4)), 'small');
  assert.equal(bbMoveGroup(line('home', 5.5, 'home', 5.5)), 'small');
  assert.equal(bbMoveGroup(line('home', 1.5, 'away', 1.5)), 'swap');
  assert.equal(bbMoveGroup(null), null);
});

test('開收盤：取第一筆與最後一筆有效讓分，收盤大小分取最後一筆', () => {
  const { bbPlatformLine } = loadLineMove({});
  const result = bbPlatformLine([
    { at: '2026-10-03T10:00:00Z', fav: 'home', line: 3.5, total: 229.5 },
    { at: '2026-10-03T12:00:00Z', fav: null, line: NaN, total: NaN },
    { at: '2026-10-03T22:00:00Z', fav: 'home', line: 2.5, total: 228.5 },
  ]);
  assert.equal(result.openFav, 'home');
  assert.equal(result.openLine, 3.5);
  assert.equal(result.closeLine, 2.5);
  assert.equal(result.closeTotal, 228.5);
  assert.equal(bbPlatformLine([]), null);
});

test('統計：熱門用獨贏熱門，讓分過盤用該平台收盤線，NBA／WNBA 分開', () => {
  const doc = {
    boards: { '2026-10-08': { items: [
      { id: 'NBA_A', settled: { awayScore: 100 }, lineSnap: { stake: line('home', 5.5, 'home', 7.5, 210.5), taiwan: line('home', 5.5, 'home', 6.5, 212.5), mlFav: 'home' } },
      { id: 'WNBA_B', settled: { awayScore: 80 }, lineSnap: { stake: line('away', 3.5, 'away', 3.5), mlFav: 'away' } },
    ] } },
    games: [
      { sid: 'NBA_A', league: 'NBA', awayScore: 100, homeScore: 107, totBasis: 211.5 },
      { sid: 'WNBA_B', league: 'WNBA', awayScore: 80, homeScore: 70, totBasis: 160.5 },
    ],
  };
  const { collectLineMoves } = loadLineMove(doc);
  const nba = collectLineMoves('NBA');
  assert.equal(nba.total, 1);
  const deeper = nba.out.stake.deeper;
  assert.deepEqual([deeper.n, deeper.fw, deeper.fwN], [1, 1, 1]);   // 主隊熱門贏 7 分
  assert.deepEqual([deeper.cov, deeper.covN], [0, 1]);              // 讓 7.5 沒過
  assert.deepEqual([deeper.ov, deeper.ovN], [0, 1]);                // 207 < 210.5
  assert.equal(nba.out.taiwan.small.cov, 1);                        // 台彩收盤讓 6.5 → 過盤
  const detail = deeper.games[0];                                   // 點列展開的明細
  assert.equal(deeper.games.length, 1);
  assert.equal(detail.move, '主讓5.5 → 主讓7.5');
  assert.deepEqual([detail.hd, detail.tot, detail.fv], ['nocover', 'under', 'home']);
  const wnba = collectLineMoves('WNBA');
  assert.equal(wnba.total, 1);
  assert.equal(wnba.out.stake.small.fw, 1);
});

test('BET365 紀錄的大小放在 markets.total 也讀得到（之前只讀 markets.ou，BET365 大小被漏掉）', () => {
  const doc = {};
  const start = '2026-10-11T06:30:00+08:00';
  const history = [
    { observedAt: '2026-10-10T01:00:00Z', favorite: 'home', markets: { hd: { favorite: 'home', line: 2.5 }, total: { line: 219.5 } } },
    { observedAt: '2026-10-10T20:00:00Z', favorite: 'home', markets: { hd: { favorite: 'home', line: 4.5 }, total: { line: 218.5 } } },
  ];
  const source = fs.readFileSync(path.join(__dirname, '..', 'nba.html'), 'utf8');
  const s = source.indexOf('const BB_PLATFORMS = ');
  const e = source.indexOf('function collectCrossTab(leagueFilter){', s);
  const sandbox = { doc, nbaSeriesCache: {}, seriesCache: {},
    window: { __nbaOddsIntegration: { gameFor: (_m, k) => (k === 'bet365' ? { history } : null) } } };
  vm.runInNewContext(`${source.slice(s, e)}\nthis.snap = bbLineSnap({ league: 'NBA', officialId: 'X', date: '2026-10-11', time: '06:30' });`, sandbox);
  assert.equal(sandbox.snap.bet365.closeTotal, 218.5);
  assert.equal(sandbox.snap.bet365.openLine, 2.5);
  assert.equal(sandbox.snap.bet365.closeLine, 4.5);
  void start;
});

// 2026-12-03 使用者要求：大小分基準與多平台組合（幾家加深／縮小／換邊）也要在卡片上有快速總結
const lineT = (openFav, openLine, closeFav, closeLine, openTotal, closeTotal) => ({ openFav, openLine, closeFav, closeLine, openTotal, closeTotal, points: 2 });
function comboDoc() {
  // A：三家都加深、熱門主隊贏 10 分（台彩讓 7.5 → 過盤）、總分 230 > 台彩 225.5
  // B：Stake、台彩縮小、BET365 微調、熱門客隊輸（台彩讓 2.5）
  // C：只有一個平台有盤口 → 不進組合
  return {
    boards: { '2026-11-30': { items: [
      { id: 'A', settled: { awayScore: 110 }, lineSnap: { mlFav: 'home',
        stake: lineT('home', 5.5, 'home', 8.5, 222.5, 225.5), bet365: lineT('home', 5.5, 'home', 7.5), taiwan: lineT('home', 5.5, 'home', 7.5, 220.5, 225.5) } },
      { id: 'B', settled: { awayScore: 100 }, lineSnap: { mlFav: 'away',
        stake: lineT('away', 5.5, 'away', 2.5, 230.5, 230.5), bet365: lineT('away', 4.5, 'away', 4.5), taiwan: lineT('away', 5.5, 'away', 2.5, 229.5, 227.5) } },
      { id: 'C', settled: { awayScore: 90 }, lineSnap: { mlFav: 'home', stake: lineT('home', 1.5, 'home', 4.5, 210.5, 210.5) } },
    ] } },
    games: [
      { sid: 'A', league: 'NBA', awayTeam: '客A', homeTeam: '主A', awayScore: 110, homeScore: 120, totBasis: 225.5 },
      { sid: 'B', league: 'NBA', awayTeam: '客B', homeTeam: '主B', awayScore: 100, homeScore: 105, totBasis: 227.5 },
      { sid: 'C', league: 'NBA', awayTeam: '客C', homeTeam: '主C', awayScore: 90, homeScore: 100, totBasis: 210.5 },
    ],
  };
}

test('多平台組合：按幾家加深／縮小／換邊分組，讓分與大小用台彩收盤線，至少兩平台才算', () => {
  const { collectLineMoves } = loadLineMove(comboDoc());
  const r = collectLineMoves('NBA');
  assert.equal(r.comboTotal, 2);
  const d3 = r.combo['deeper:3'];
  assert.deepEqual([d3.n, d3.fw, d3.fwN, d3.cov, d3.covN, d3.ov, d3.ovN], [1, 1, 1, 1, 1, 1, 1]);
  assert.equal(d3.games[0].pat, 'Stake加深・BET365加深・台彩加深');
  const s2 = r.combo['shallower:2'];
  assert.deepEqual([s2.n, s2.fw, s2.fwN, s2.cov, s2.covN], [1, 0, 1, 0, 1]);   // 熱門客隊輸、台彩讓 2.5 沒過
  assert.equal(r.combo['deeper:1'].n, 0);                                     // C 只有一個平台，不算
  assert.equal(r.combo['shallower:1'].n, 0);
  // 常態：A 在 6–9.5 級距（1 勝 1 場）、B 在 ≤2.5 級距（0 勝 1 場）
  assert.equal(d3.exp, 1);
  assert.equal(s2.exp, 0);
});

test('大小分基準：各平台開盤→收盤分上調／微調／下調，開大用該平台自己的收盤大小', () => {
  const { collectLineMoves } = loadLineMove(comboDoc());
  const r = collectLineMoves('NBA');
  assert.deepEqual([r.tot.taiwan.up.n, r.tot.taiwan.up.ov], [1, 1]);         // A：220.5→225.5，230 開大
  assert.deepEqual([r.tot.taiwan.down.n, r.tot.taiwan.down.ov, r.tot.taiwan.down.ovN], [1, 0, 1]);   // B：229.5→227.5（−2 算下調），205 開小
  assert.deepEqual([r.tot.stake.flat.n, r.tot.stake.up.n], [2, 1]);          // Stake：B 沒變、C 沒變＝微調；A 222.5→225.5＝上調
});

test('卡片：每個平台多一行大小分基準，三平台下方列出組合結論與常態', () => {
  const doc = comboDoc();
  const source = fs.readFileSync(path.join(__dirname, '..', 'nba.html'), 'utf8');
  const s = source.indexOf('const BB_PLATFORMS = ');
  const e = source.indexOf('function collectCrossTab(leagueFilter){', s);
  const sandbox = { doc, window: {}, nbaSeriesCache: {}, seriesCache: {} };
  vm.runInNewContext(`${source.slice(s, e)}
this.info = bbCardLineInfo({ league: 'NBA', officialId: 'A', date: '2026-11-30', time: '08:00', away: '客A', home: '主A' }, doc.boards['2026-11-30'].items[0]);`, sandbox);
  const info = sandbox.info;
  assert.equal(info.taiwan.tot.move.text, '220.5→225.5');
  assert.equal(info.taiwan.tot.move.group, '上調');
  assert.equal(info.taiwan.tot.stats.n, 1);
  assert.equal(info.taiwan.tot.stats.pills[0].text, '大 100%');
  assert.equal(info.bet365.tot, undefined);                                    // BET365 沒有大小紀錄就不顯示
  assert.equal(info.combo.length, 1);
  assert.equal(info.combo[0].label, '3家加深');
  assert.equal(info.combo[0].n, 1);
  assert.equal(info.combo[0].base, '熱門常態 100%');
  assert.match(info.combo[0].title, /3 個平台有盤口、其中 3 家加深/);
});
