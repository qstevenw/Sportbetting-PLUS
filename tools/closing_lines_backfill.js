#!/usr/bin/env node
'use strict';
// 2026-12-11：補冰球收盤副盤價（closing.lines：熱門 +1.5、−2.5…），讓這類票算得出報酬。
// API 模式的 Stake 檔從沒寫 hdLines，但 rawMarkets 有全部讓分線；開賽後 Stake 檔不再更新，最後一份就是收盤。
// 來源依序：data/nhl_close_archive.json（每場開賽前最後一份）→ 永久封存 data/archive/stake_api_odds/<台灣日期>.json（前後一天）。
// 只補「已有 closing、還沒有 lines」的冰球場。用法（主機）：flock /tmp/sbplus-round.lock node tools/closing_lines_backfill.js [--dry]
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const NhlStake = require(path.join(ROOT, 'nhl_stake_core.js'));
const { serialize } = require(path.join(ROOT, 'analyst_settle.js'));
const RESULTS = path.join(ROOT, 'data/analyst_results.json');
const CLOSE = path.join(ROOT, 'data/nhl_close_archive.json');
const ARCH = path.join(ROOT, 'data/archive/stake_api_odds');
const dry = process.argv.includes('--dry');

const startMs = (g) => Date.parse(`${g.date}T${String(g.time || '00:00').padStart(5, '0')}:00+08:00`);
const pregame = (game, g) => { const at = Date.parse(game && game.lastPregameAt); return !Number.isFinite(at) || at < startMs(g); };

let closeById = new Map();
try {
  const j = JSON.parse(fs.readFileSync(CLOSE, 'utf8'));
  closeById = new Map(Object.values(j.games || {}).filter((x) => x && x.pregame && x.stake).map((x) => [x.pregame.officialId, x.stake]));
} catch (_) { /* 沒有就只用封存 */ }
const cache = {};
function day(d) {
  if (!(d in cache)) {
    try { cache[d] = JSON.parse(fs.readFileSync(path.join(ARCH, `${d}.json`), 'utf8')).entries || {}; } catch (_) { cache[d] = {}; }
  }
  return cache[d];
}
const shift = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

function linesFor(id, g) {
  const c = closeById.get(id);
  if (c && pregame(c, g)) { const l = NhlStake.handicapLines(c); if (l.length) return { lines: l, from: 'close_archive' }; }
  const feed = { games: Object.assign({}, day(shift(g.date, -1)), day(g.date), day(shift(g.date, 1))) };
  const hit = NhlStake.findStakeGame(feed, { date: g.date, time: g.time, away: g.away, home: g.home });
  if (hit && pregame(hit.game, g)) { const l = NhlStake.handicapLines(hit.game); if (l.length) return { lines: l, from: 'archive' }; }
  return null;
}

const text = fs.readFileSync(RESULTS, 'utf8'); const res = JSON.parse(text);
const stat = { need: 0, close_archive: 0, archive: 0 };
for (const [id, g] of Object.entries(res.games)) {
  if (!g || g.league !== 'NHL' || !g.closing || (Array.isArray(g.closing.lines) && g.closing.lines.length)) continue;
  stat.need++;
  const r = linesFor(id, g);
  if (r) { g.closing.lines = r.lines; stat[r.from]++; }
}
console.log(JSON.stringify(Object.assign(stat, { dry })));
if (dry || !(stat.close_archive + stat.archive)) process.exit(0);
const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
fs.writeFileSync(`${RESULTS}.bak-lines-${stamp}`, text, 'utf8');
const next = serialize(res); JSON.parse(next);
fs.writeFileSync(`${RESULTS}.tmp`, next, 'utf8'); fs.renameSync(`${RESULTS}.tmp`, RESULTS);
