'use strict';
// 「今天押什麼」共用判斷（analyst-advice.js）與結算程式的存檔／戰績（2026-11-15）
const assert = require('node:assert/strict');
const test = require('node:test');

const Core = require('../analyst-core.js');
const NhlStake = require('../nhl_stake_core.js');
const NhlBet365 = require('../nhl_bet365_core.js');
const Advice = require('../analyst-advice.js');
const { adviceSnapshots, lineMovesSnapshots } = require('../analyst_settle.js');

const deps = { Core, NhlStake, NhlBet365 };
const START = Date.parse('2026-11-16T00:00:00Z');   // 台灣 11/16 08:00
const NOW = START - 3600e3;
const nbaGame = { league: 'NBA', officialId: 'NBA_20261116_DAL@MIN', date: '2026-11-16', time: '08:00', away: '獨行俠', home: '灰狼', startMs: START };
const nbaFeed = { updated: new Date(NOW).toISOString(), matches: [{
  officialId: 'NBA_20261116_DAL@MIN', away: '獨行俠', home: '灰狼', scheduledStart: new Date(START).toISOString(),
  moneyline: { away: 2.6, home: 1.52 }, favorite: 'home', line: 5.5, handicapOdds: { away: 1.9, home: 1.9 }, observedAt: new Date(NOW).toISOString(),
  history: [{ observedAt: new Date(NOW - 86400e3).toISOString(), favorite: 'home', line: 5, moneyline: { away: 2.5, home: 1.55 } }],
}] };
const pick = (analyst, side, extra = {}) => ({ analyst, officialId: nbaGame.officialId, league: 'NBA', date: nbaGame.date, time: nbaGame.time,
  away: nbaGame.away, home: nbaGame.home, layer: 'card', side, market: 'ML', line: 0, ...extra });

test('decide：NBA 兩人同邊沒人反對 → 押、帶 Stake 現價與市場移動', () => {
  const dec = Advice.decide({ g: nbaGame, all: [pick('APE', 'home'), pick('MONEY', 'home')], core: null, L: { ann: [] },
    feeds: { NBA: { stake: nbaFeed } }, deps });
  assert.deepEqual([dec.a.tier, dec.a.side, dec.q.pick.market, dec.q.odds], ['bet', 'home', 'ML', 1.52]);
  assert.equal(dec.move.team, 'home');
  assert.equal(dec.move.pp, Math.round((1 / 1.52 - 1 / 1.55) * 1000) / 10);
  const frozen = Advice.freeze(dec, 'T');
  assert.deepEqual([frozen.tier, frozen.side, frozen.market, frozen.line, frozen.odds, frozen.by], ['bet', 'home', 'ML', 0, 1.52, 'analysts']);
  assert.ok(Advice.sameAdvice(frozen, Object.assign({}, frozen, { at: 'U' })));
});

test('decide：NBA 押冷門獨贏 → 跳過；只有一位 → 跳過', () => {
  const dog = Advice.decide({ g: nbaGame, all: [pick('APE', 'away'), pick('MONEY', 'away')], core: null, L: { ann: [] }, feeds: { NBA: { stake: nbaFeed } }, deps });
  assert.deepEqual([dog.a.tier, dog.a.side, dog.q], ['skip', null, null]);
  const one = Advice.decide({ g: nbaGame, all: [pick('APE', 'home')], core: null, L: { ann: [] }, feeds: { NBA: { stake: nbaFeed } }, deps });
  assert.equal(one.a.tier, 'skip');
});

test('adviceSnapshots：只替還沒開賽的場存檔；用預設設定（忽略 BANKROLL）', () => {
  const picks = [pick('APE', 'home'), pick('MONEY', 'home'), pick('BANKROLL', 'away')];
  const schedule = { NHL: new Map(), MLB: new Map(), NBA: new Map([[nbaGame.officialId, nbaGame]]) };
  const feeds = { NHL: {}, MLB: {}, NBA: { stake: nbaFeed } };
  const out = adviceSnapshots({ picks, results: { games: {} }, schedule, feeds, history: { games: {}, picks: [] }, now: NOW });
  assert.deepEqual(Object.keys(out), [nbaGame.officialId]);
  assert.deepEqual([out[nbaGame.officialId].tier, out[nbaGame.officialId].side], ['bet', 'home']);
  const after = adviceSnapshots({ picks, results: { games: {} }, schedule, feeds, history: { games: {}, picks: [] }, now: START + 60e3 });
  assert.deepEqual(after, {});
});

/* ---------- NBA 規則 5b：至少兩家縮小（2026-12-03） ---------- */
const iso = (ms) => new Date(ms).toISOString();
const shrinkFeeds = () => ({
  stake: { matches: [Object.assign({}, nbaFeed.matches[0], { line: 5.5,
    history: [{ observedAt: iso(NOW - 86400e3), favorite: 'home', line: 9.5, moneyline: { away: 3.2, home: 1.35 } }] })] },
  b365: { matches: [{ officialId: nbaGame.officialId, away: nbaGame.away, home: nbaGame.home, scheduledStart: iso(START),
    observedAt: iso(NOW), favorite: 'home', markets: { hd: { favorite: 'home', line: 5.5 } },
    history: [{ observedAt: iso(NOW - 86400e3), favorite: 'home', markets: { hd: { favorite: 'home', line: 9 } } },
      { observedAt: iso(START + 600e3), favorite: 'away', markets: { hd: { favorite: 'away', line: 1 } } }] }] },   // 開賽後那筆不算
  taiwan: { [nbaGame.officialId]: [{ t: iso(NOW - 86400e3), hdFav: null, hdVal: null }, { t: iso(NOW - 72000e3), hdFav: 'home', hdVal: 8.5 },
    { t: iso(NOW), hdFav: 'home', hdVal: 6.5 }] },
});

test('nbaLineMoves：三平台各自開盤→現在（只取開賽前）；資料檔沒有就用結算檔存的', () => {
  const lm = Advice.nbaLineMoves(nbaGame, { NBA: shrinkFeeds() }, null, deps);
  assert.deepEqual(lm, {
    stake: { openFav: 'home', openLine: 9.5, closeFav: 'home', closeLine: 5.5 },
    bet365: { openFav: 'home', openLine: 9, closeFav: 'home', closeLine: 5.5 },
    taiwan: { openFav: 'home', openLine: 8.5, closeFav: 'home', closeLine: 6.5 },
  });
  const stored = Advice.nbaLineMoves(Object.assign({}, nbaGame, { lineMoves: { stake: null, bet365: lm.bet365, taiwan: lm.taiwan } }), { NBA: {} }, null, deps);
  assert.deepEqual(stored, { stake: null, bet365: lm.bet365, taiwan: lm.taiwan });
  assert.equal(Advice.nbaLineMoves(nbaGame, { NBA: {} }, null, deps), null);
  assert.equal(Advice.nbaLineMoves(Object.assign({}, nbaGame, { league: 'NHL' }), { NBA: shrinkFeeds() }, null, deps), null);
});

test('decide：NBA 三家縮小、熱門有人推 → 押熱門獨贏（Stake 現價）', () => {
  const dec = Advice.decide({ g: nbaGame, all: [pick('APE', 'home', { market: 'SPREAD', line: -5.5 }), pick('MONEY', 'away')], core: null, L: { ann: [] },
    feeds: { NBA: shrinkFeeds() }, deps });
  assert.deepEqual([dec.a.tier, dec.a.side, dec.a.by, dec.q.pick.market, dec.q.odds], ['bet', 'home', 'lineShrink', 'ML', 1.52]);
  assert.equal(Advice.freeze(dec, 'T').by, 'lineShrink');
});

test('lineMovesSnapshots：只存還沒開賽的 NBA 場、沒變不重寫', () => {
  const schedule = { NHL: new Map(), MLB: new Map(), NBA: new Map([[nbaGame.officialId, nbaGame]]) };
  const feeds = { NHL: {}, MLB: {}, NBA: shrinkFeeds() };
  const results = { games: { [nbaGame.officialId]: { league: 'NBA', officialId: nbaGame.officialId } } };
  const out = lineMovesSnapshots({ results, schedule, feeds, now: NOW });
  assert.deepEqual(Object.keys(out), [nbaGame.officialId]);
  assert.equal(out[nbaGame.officialId].taiwan.closeLine, 6.5);
  const same = { games: { [nbaGame.officialId]: Object.assign({}, results.games[nbaGame.officialId], { lineMoves: out[nbaGame.officialId] }) } };
  assert.deepEqual(lineMovesSnapshots({ results: same, schedule, feeds, now: NOW }), {});
  assert.deepEqual(lineMovesSnapshots({ results, schedule, feeds, now: START + 60e3 }), {});
});

test('adviceRecord：用存檔判斷結算（存檔時的價）、跳過另計、−1.5 可加與否分開', () => {
  const games = {
    A: { league: 'NHL', date: '2026-11-16', final: true, awayScore: 1, homeScore: 4, advice: { side: 'home', market: 'ML', line: 0, odds: 1.6, by: 'spot', alt: { line: -1.5, odds: 2.2, ok: true } } },
    B: { league: 'NHL', date: '2026-11-17', final: true, awayScore: 3, homeScore: 2, advice: { side: 'home', market: 'ML', line: 0, odds: 1.8, by: 'analysts' } },
    C: { league: 'NBA', date: '2026-11-16', final: true, awayScore: 100, homeScore: 90, advice: { tier: 'skip' } },
    D: { league: 'NHL', date: '2026-11-18', final: false, advice: { side: 'away', market: 'ML', line: 0, odds: 2 } },
  };
  const r = Advice.adviceRecord(games, Core);
  assert.equal(r.since, '2026-11-16');
  assert.deepEqual([r.all.n, r.all.w, r.all.skip], [2, 1, 1]);
  assert.equal(Math.round(r.all.profit * 100) / 100, -0.4);
  assert.deepEqual([r.byRule.spot.w, r.byRule.analysts.w], [1, 0]);
  assert.deepEqual([r.alt.ok.n, r.alt.ok.w], [1, 1]);
  assert.equal(r.byLeague.NBA.skip, 1);
});
