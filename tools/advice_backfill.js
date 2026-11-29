#!/usr/bin/env node
'use strict';
/* ============================================================
   2026-11-29 一次性補算：「今天押什麼」開賽前存檔（系統戰績）的缺口
   - 11/16～11/21：GitHub 停權，結算程式沒跑；那段 Stake／BET365 也沒人抓 → 沒有盤口，補不了。
   - 11/22～11/29：主機在跑，但分析師頁上傳失敗、主機沒有推薦 → 沒存開賽前判斷。盤口還在：
       NHL＝data/nhl_close_archive.json（Stake／BET365 開賽前最後一版＋讓分變化歷史，冰球頁也用它補異常快照）
       NBA＝data/nba_stake_odds.json（即時檔約留一週）
   做法：用跟伺服器一模一樣的判斷（analyst_settle.js 的 adviceSnapshots：主跟 BOOKIE、NBA 不設、忽略 BANKROLL、
   沒有冰球頁手動標記），只餵「開賽前登錄的推薦」（enteredAt 早於開賽、不含「賽後補登」），
   結果寫進該場的 adviceBackfill（不是 advice）→ 頁面的系統戰績照舊只算真的存檔，補算另列。
   順手補：NHL 收盤價 closing 缺的場（主機收到推薦時這些場已滾出即時賠率檔）→ 用存檔的開賽前最後一版補，標 via。
   用法（主機；鎖住每 5 分鐘那輪，避免同時寫結算檔）：
     flock /tmp/sbplus-round.lock node tools/advice_backfill.js --dry   # 只算不寫
     flock /tmp/sbplus-round.lock node tools/advice_backfill.js
   ============================================================ */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const Core = require(path.join(ROOT, 'analyst-core.js'));
const Settle = require(path.join(ROOT, 'analyst_settle.js'));
const RESULTS = path.join(ROOT, 'data/analyst_results.json');
const FROM = '2026-11-16';
const DRY = process.argv.includes('--dry');

const readJson = (rel, fb) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); } catch (e) { return fb; } };
const startMs = (g) => Date.parse(`${g.date}T${String(g.time || '00:00').padStart(5, '0')}:00+08:00`);

function main() {
  const now = Date.now();
  const results = readJson('data/analyst_results.json', null);
  const picksDoc = readJson('state/analyst_picks.json', null);
  if (!results || !picksDoc) throw new Error('讀不到結算檔或推薦檔');
  const history = readJson('data/analyst_history.json', null);
  const arch = readJson('data/nhl_close_archive.json', { games: {} });
  const nbaStake = readJson('data/nba_stake_odds.json', null);
  const stakeFeed = { games: {} }; const b365Feed = { games: {} };
  for (const [id, e] of Object.entries(arch.games || {})) { if (e && e.stake) stakeFeed.games[id] = e.stake; if (e && e.b365) b365Feed.games[id] = e.b365; }
  const feeds = { NHL: { stake: stakeFeed, b365: b365Feed }, MLB: { stake: null }, NBA: { stake: nbaStake } };
  const live = Core.livePicks(picksDoc.picks);

  // 要補的場：有推薦、已開賽、沒有真的存檔（advice）、在缺口期間
  const targets = Object.values(results.games).filter((g) => (g.league === 'NHL' || g.league === 'NBA')
    && g.date >= FROM && !g.advice && startMs(g) < now);
  const stat = {}; const S = (k) => stat[k] || (stat[k] = { 場: 0, 補算: 0, 全是賽後補登: 0, 沒有盤口: 0, 收盤價補上: 0 });
  const groups = new Map();
  for (const g of targets) {
    const k = `${g.league}|${g.date}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(g);
  }
  let wrote = 0; let closingFilled = 0; let inPlay = 0; const backfills = new Map();
  for (const [k, list] of groups) {
    const [league, date] = k.split('|');
    const schedule = { NHL: new Map(), MLB: new Map(), NBA: new Map() };
    const picks = [];
    let earliest = Infinity;
    for (const g of list) {
      const s = S(`${league} ${date}`); s.場++;
      const ms = startMs(g);
      const pre = live.filter((p) => p.officialId === g.officialId && p.status !== '賽後補登' && Date.parse(p.enteredAt || p.updatedAt || '') < ms);
      if (!pre.length) { s.全是賽後補登++; continue; }
      const row = { league, officialId: g.officialId, date: g.date, time: g.time, away: g.away, home: g.home, startMs: ms, closing: g.closing || null };
      // 盤口要在：NHL 看存檔、NBA 看即時檔；沒有就不補（不用猜的價）
      const pg = { date: g.date, time: g.time, away: g.away, home: g.home };
      let snap = null;
      if (league === 'NHL') {
        const hit = require(path.join(ROOT, 'nhl_stake_core.js')).findStakeGame(stakeFeed, pg);
        if (hit) {
          const at = Date.parse((hit.hd && hit.hd.at) || (hit.ml && hit.ml.at) || '');
          if (Number.isFinite(at) && at >= ms) inPlay++;
          snap = hit;
          if (g.closing == null) {
            const c = Settle.stakeClosing('NHL', row, stakeFeed);
            if (c) { c.via = 'nhl_close_archive'; if (!DRY) g.closing = c; row.closing = c; s.收盤價補上++; closingFilled++; }
          }
        }
      } else {
        snap = Settle.stakeClosing('NBA', row, nbaStake);
      }
      if (!snap) { s.沒有盤口++; continue; }
      schedule[league].set(g.officialId, row);
      picks.push(...pre);
      earliest = Math.min(earliest, ms);
    }
    if (!picks.length) continue;
    // 伺服器同一套判斷；now＝這批最早開賽前 1 分（只用來判斷「還沒開賽」與記時間）
    const snaps = Settle.adviceSnapshots({ picks, results, schedule, feeds, history, now: earliest - 60e3 });
    for (const [id, adv] of Object.entries(snaps)) {
      const src = league === 'NHL' ? 'nhl_close_archive' : 'nba_stake_odds';
      const out = Object.assign({}, adv, { at: new Date(now).toISOString(), src });
      backfills.set(id, out);
      if (!DRY) results.games[id].adviceBackfill = out;
      S(`${league} ${date}`).補算++; wrote++;
    }
  }
  // 補算戰績（同 analyst-advice.adviceRecord，只是讀 adviceBackfill）
  const Advice = require(path.join(ROOT, 'analyst-advice.js'));
  const view = {};
  for (const [id, adv] of backfills) view[id] = Object.assign({}, results.games[id], { advice: adv }, { closing: results.games[id].closing });
  console.log(JSON.stringify(stat, null, 0).replace(/},/g, '},\n'));
  console.log(`補算 ${wrote} 場；NHL 收盤價補上 ${closingFilled} 場；存檔最後一版晚於開賽 ${inPlay} 場`);
  const rec = Advice.adviceRecord(view, Core);
  console.log('補算戰績', JSON.stringify(rec.byLeague), JSON.stringify(rec.byRule), '−1.5', JSON.stringify(rec.alt));
  if (process.argv.includes('--list')) for (const [id, a] of backfills) { const g = results.games[id]; console.log(`${g.date} ${g.time} ${g.away}@${g.home} ${g.awayScore}-${g.homeScore} ${a.side ? `${a.side} ${a.market}${a.line ? ` ${a.line}` : ''} ${a.odds || '—'} [${a.by || 'analysts'}]` : 'skip'}`); }
  if (DRY) { console.log('（--dry：沒有寫檔）'); return; }
  const tmp = `${RESULTS}.tmp`;
  fs.writeFileSync(tmp, Settle.serialize(results), 'utf8');
  fs.renameSync(tmp, RESULTS);
  console.log('已寫入 data/analyst_results.json');
}

main();
