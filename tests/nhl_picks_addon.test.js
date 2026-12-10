'use strict';
// 冰球明牌：受讓單要本季勝率 70%+ 才算（2026-12-11），其他盤照 60%
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : stub()), apply: () => stub() });
  const ctx = { module: { exports: {} }, console, setTimeout() {}, setInterval() {}, clearTimeout() {}, fetch: () => new Promise(() => {}), localStorage: { getItem: () => null, setItem() {} }, document: stub() };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'nhl-picks-addon.js'), 'utf8'), ctx);
  return ctx.module.exports;
}

test('NHL 受讓明牌 70% 以下不算，讓分／獨贏 60% 照算', () => {
  const E = load();
  const it = { type: 'match', away: '騎士', home: '參議員', gameTime: '08:00', hdFav: 'home' };
  const pk = (uid, team, wp, market = 'hd') => ({ uid, league: 'nhl', date: '2026-12-12', time: '08:00', away: '騎士', home: '參議員', market, team, wp, tier: 'formal' });
  const all = [pk('a', '騎士', 65), pk('b', '騎士', 70), pk('c', '參議員', 61), pk('d', '騎士', 62, 'ml')];
  const got = [...E.picksForCard(it, '2026-12-12', all)].map((p) => p.uid);
  assert.deepEqual(got, ['b', 'c', 'd']);
  const rows = [...E.aggregate(it, E.picksForCard(it, '2026-12-12', all)).rows];
  assert.deepEqual(rows.map((r) => [String(r.opt), Number(r.list.length)]), [['mlAway', 1], ['hdGive', 1], ['hdRecv', 1]]);
});
