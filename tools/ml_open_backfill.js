#!/usr/bin/env node
'use strict';
// 2026-12-11：補冰球每場的 Stake 獨贏開盤（mlOpen），給「獨贏大幅轉向」規則算同組過去戰績用。
// 來源＝永久封存 data/archive/stake_api_odds/<台灣日期>.json（前後各一天）；markets.ml.open 沒有就用最早一筆 history。
// 只補還沒有 mlOpen 的冰球場：data/analyst_results.json（結算檔）＋ data/analyst_history.json（10/13 前匯入的歷史）。
// 用法（主機，跟每輪排程互斥）：flock /tmp/sbplus-round.lock node tools/ml_open_backfill.js [--dry]
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const NhlStake = require(path.join(ROOT, 'nhl_stake_core.js'));
const { serialize } = require(path.join(ROOT, 'analyst_settle.js'));
const RESULTS = path.join(ROOT, 'data/analyst_results.json');
const HIST = path.join(ROOT, 'data/analyst_history.json');
const ARCH = path.join(ROOT, 'data/archive/stake_api_odds');
const dry = process.argv.includes('--dry');

const cache = {};
function day(d) {
  if (!(d in cache)) {
    try { cache[d] = JSON.parse(fs.readFileSync(path.join(ARCH, `${d}.json`), 'utf8')).entries || {}; } catch (_) { cache[d] = {}; }
  }
  return cache[d];
}
const shift = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const valid = (o) => o && Number(o.away) > 1 && Number(o.home) > 1;

function openFor(g) {
  const feed = { games: Object.assign({}, day(shift(g.date, -1)), day(g.date), day(shift(g.date, 1))) };
  const hit = NhlStake.findStakeGame(feed, { date: g.date, time: g.time, away: g.away, home: g.home });
  if (!hit) return null;
  const o = hit.open && hit.open.ml;
  if (valid(o)) return { away: Number(o.away), home: Number(o.home), source: 'stake' };
  const rows = (hit.game && hit.game.history) || [];   // 冰球 history 新→舊，最後一筆＝最早
  for (let i = rows.length - 1; i >= 0; i--) {
    const x = {}; for (const oc of (rows[i].ml && rows[i].ml.outcomes) || []) x[oc.side] = Number(oc.odds);
    if (valid(x)) return { away: x.away, home: x.home, source: 'stake' };
  }
  return null;
}

function fill(games) {
  let need = 0; let filled = 0;
  for (const g of Object.values(games)) {
    if (!g || g.league !== 'NHL' || g.mlOpen) continue;
    need++;
    const o = openFor(g);
    if (o) { g.mlOpen = o; filled++; }
  }
  return { need, filled };
}

const resText = fs.readFileSync(RESULTS, 'utf8'); const res = JSON.parse(resText);
const r1 = fill(res.games);
const histText = fs.readFileSync(HIST, 'utf8'); const hist = JSON.parse(histText);
const r2 = fill(hist.games);
console.log(JSON.stringify({ results: r1, history: r2, dry }));
if (dry) process.exit(0);

const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
if (r1.filled) {
  fs.writeFileSync(`${RESULTS}.bak-mlopen-${stamp}`, resText, 'utf8');
  const next = serialize(res); JSON.parse(next);
  fs.writeFileSync(`${RESULTS}.tmp`, next, 'utf8'); fs.renameSync(`${RESULTS}.tmp`, RESULTS);
}
if (r2.filled) {
  fs.writeFileSync(`${HIST}.bak-mlopen-${stamp}`, histText, 'utf8');
  // 只改 games 那一段，其餘（note、picks 排序）原樣保留（同 tools/analyst_odds_backfill.js）
  const ids = Object.keys(hist.games).sort();
  const block = `"games":{\n${ids.map((id) => `${JSON.stringify(id)}:${JSON.stringify(hist.games[id])}`).join(',\n')}\n},\n"picks"`;
  const next = histText.replace(/"games":\{[\s\S]*?\r?\n\},\r?\n"picks"/, () => block);
  if (next === histText) throw new Error('games block not replaced');
  JSON.parse(next);
  fs.writeFileSync(`${HIST}.tmp`, next, 'utf8'); fs.renameSync(`${HIST}.tmp`, HIST);
}
