// Stake is blocked for the Oracle host (Japan IP -> HTTP 451), so this PC (Taiwan IP) scrapes Stake
// and pushes the results to the host, which publishes the site. Every 5 min via SBP-Local-Stake-Push.
// 1) 2026-12-15: scrape NHL/NBA schedules + scores from playsport here (host IP is Cloudflare-blocked, see SCORES);
//    this also refreshes the local nhl/nba pregame files the Stake scripts use for start times
// 1b) 2026-11-29: also pull the host's latest copy of the three odds files. While this PC was offline the
//     GitHub fallback (ops/oracle/fallback_dispatch.sh) kept them up to date on the host; the scrapers append
//     to the previous file's history, so starting from the host copy keeps those records. If any of the three
//     cannot be pulled, skip this round instead of running on stale local copies (that would overwrite them).
// 2) run stake_api_odds.js (NHL), nba_stake_odds.js and nba_bet365_odds.js locally
// 3) upload the output files to /opt/sbplus/data on the host (installed only after the host verified every sha1)
// 4) 2026-11-29: after the upload, touch /opt/sbplus/.ops_state/pc_heartbeat so the host knows
//    this PC is online and does not call the GitHub fallback.
// 2026-12-06 fix (12/03 22:12 bet365 NBA, 12/06 11:49 Stake NHL): the old upload `cat > .f.tmp && mv` installed a
//    half file when the connection dropped mid-upload (remote cat sees EOF and exits 0), and two overlapping uploads
//    shared one tmp name. The host file became invalid JSON, the GitHub fallback then started from an empty file and
//    wiped days of odds history. Now: unique temp name + sha1 check on the host before mv; if the host copy of an odds
//    file is ever invalid JSON, continue from this PC's last good local copy (and the upload repairs the host).
// 2026-12-18 (user: 「修連線問題」): about 1 in 10 SSH connections to the host times out, and this script used ~20
//    per round (one per file + heartbeats), so most rounds lost something. Now each step uses ONE connection
//    (common.js pullFiles / pushFiles) with retries: ~7 connections per round. Same rules as before: a step whose
//    download fails is skipped (never run on stale local copies); the heartbeat is touched in the same connection
//    as the upload, i.e. only after the files are installed. Host address: runner.local.json (not in git).
//    Old version: stake_push.js.bak-20261218b.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { APP, logger, runNode, ssh, pullFiles, pushFiles } = require('./common');

const log = logger('stake_push');
const DATA = '/opt/sbplus/data';
const OPS = '/opt/sbplus/.ops_state';
// 2026-12-15: playsport.cc (玩運彩) put the host's IP behind a Cloudflare challenge from 10:55 TW (host curl 403
// "Just a moment...", its stealth browser fails to solve it) → NHL/NBA schedules + scores froze and auto-settle stopped.
// This PC's Taiwan IP still gets 200 with plain curl, so the two score scrapers run here as well. For each league:
// pull EVERY file its scraper reads and writes from the host first (lottery series / season games accumulate history
// there); if the pull fails, skip that league this round. Upload on success, then touch .ops_state/pc_scores_<lg>;
// host round.sh skips its own scraper while that file is < 10 min old, so only one side writes these files.
const SCORES = [
  { lg: 'nhl', script: 'nhl_scraper.js', limit: 150, files: ['nhl_pregame.json', 'nhl_lottery_series.json', 'nhl_games.json'] },
  { lg: 'nba', script: 'nba_scraper.js', limit: 180, files: ['nba_pregame.json', 'nba_lottery_series.json'] },
];
// bet365 also refuses the Japan IP (official site 0 games on the host, 2026-11-22 02:05), so NBA bet365 runs here too.
const PUSH = ['stake_api_odds.json', 'nba_stake_odds.json', 'nba_bet365_odds.json'];

function install(f, buf) {
  const dest = path.join(APP, 'data', f);
  fs.writeFileSync(dest + '.pull.tmp', buf);
  fs.renameSync(dest + '.pull.tmp', dest);
}

function localValid(f) {
  try { JSON.parse(fs.readFileSync(path.join(APP, 'data', f), 'utf8')); return true; } catch (_) { return false; }
}

// Upload APP/data/<files> in one connection; files whose local copy is not valid JSON are left out (and logged).
// `after` runs on the host only once every file is installed. Returns { ok, all } (all = no file was left out).
function upload(files, after) {
  const list = [];
  for (const f of files) {
    const data = fs.readFileSync(path.join(APP, 'data', f));
    try { JSON.parse(data.toString('utf8')); list.push({ rel: f, data }); } catch (e) {
      log(`skip upload ${f} (local file invalid JSON: ${e.message.slice(0, 80)})`);
    }
  }
  if (!list.length) return { ok: false, all: false };
  const all = list.length === files.length;
  return { ok: pushFiles(DATA, list, { after: typeof after === 'function' ? after(all) : after, log }), all };
}

async function scores() {
  for (const s of SCORES) {
    try {
      const got = pullFiles(DATA, s.files, { log });
      for (const f of s.files) JSON.parse(got.get(f).toString('utf8'));
      for (const f of s.files) install(f, got.get(f));
    } catch (e) { log(`pull for ${s.script} failed -> skip ${s.lg} scores this round (${e.message})`); continue; }
    const r = await runNode(log, s.script, s.limit);
    if (!r.ok) { log(`skip upload ${s.lg} scores (scrape failed)`); continue; }
    // heartbeat only when every file of the league was uploaded (as before)
    upload(s.files, (all) => (all ? `mkdir -p ${OPS} && touch ${OPS}/pc_scores_${s.lg}` : ''));
  }
}

// 2026-12-07 (user: keep ALL data): off-site copy of the host's daily backups (/opt/sbplus/backup/daily, made by
// ops/oracle/daily_backup.sh) into D:\sbplus-backup\daily. One missing file per round, sha1-checked, never deleted.
const BACKUP_DIR = 'D:/sbplus-backup/daily';
function pullDailyBackup() {
  try {
    const ls = ssh('cd /opt/sbplus/backup/daily 2>/dev/null && sha1sum *.tar.gz 2>/dev/null', { log });
    if (ls.status !== 0 && !String(ls.stdout || '').trim()) return;
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const rows = String(ls.stdout || '').split('\n').map((s) => s.trim().split(/\s+/)).filter((x) => x.length === 2 && /^[\w-]+\.tar\.gz$/.test(x[1]));
    const todo = rows.find(([, f]) => !fs.existsSync(path.join(BACKUP_DIR, f)));
    if (!todo) return;
    const [want, f] = todo;
    const r = ssh(`cat /opt/sbplus/backup/daily/${f}`, { timeoutMs: 300e3, log });
    if (r.status !== 0 || !r.stdout) { log(`backup pull ${f} FAILED`); return; }
    const got = crypto.createHash('sha1').update(r.stdout).digest('hex');
    if (got !== want) { log(`backup pull ${f} sha1 mismatch (cut off?) -> retry next round`); return; }
    fs.writeFileSync(path.join(BACKUP_DIR, f + '.part'), r.stdout);
    fs.renameSync(path.join(BACKUP_DIR, f + '.part'), path.join(BACKUP_DIR, f));
    log(`backup pulled ${f} (${r.stdout.length} B)`);
  } catch (e) { log(`backup pull error ${e.message}`); }
}

(async () => {
  log('----- stake push start');
  await scores();
  let got;
  try { got = pullFiles(DATA, PUSH, { log }); } catch (e) {
    log(`pull host ${PUSH.join(', ')} FAILED -> skip this round (${e.message})`);
    log('----- stake push end');
    return;
  }
  for (const f of PUSH) {
    const buf = got.get(f);
    try { JSON.parse(buf.toString('utf8')); } catch (e) {
      // Host copy reachable but not valid JSON → it is broken; keep going from the local copy (last good) so it gets repaired.
      if (localValid(f)) { log(`host ${f} is INVALID JSON (${e.message.slice(0, 80)}) -> continue from local copy`); continue; }
      log(`pull host ${f} FAILED -> skip this round (${e.message})`);
      log('----- stake push end');
      return;
    }
    install(f, buf);
    log(`pulled host ${f} (${buf.length} B)`);
  }
  const a = await runNode(log, 'stake_api_odds.js', 240);
  const b = await runNode(log, 'nba_stake_odds.js', 180);
  const c = await runNode(log, 'nba_bet365_odds.js', 300);
  const ok = [];
  for (const [done, f] of [[a.ok, PUSH[0]], [b.ok, PUSH[1]], [c.ok, PUSH[2]]]) {
    if (done) ok.push(f); else log(`skip upload ${f} (scrape failed)`);
  }
  if (ok.length) {
    const up = upload(ok, `mkdir -p ${OPS} && touch ${OPS}/pc_heartbeat`);
    log(up.ok ? 'heartbeat ok' : 'heartbeat not sent (upload failed)');
  }
  pullDailyBackup();
  log('----- stake push end');
})();
