// Playsport expert picks (明牌) for one league (nhl|nba), run on this PC and uploaded to the Oracle host.
// Usage: node picks.js nhl     (Task Scheduler SBP-Local-Picks-NHL / -NBA, every 5 min, IgnoreNew)
//
// 2026-12-15 (user chose 「明牌改由電腦抓」 in the cloud chat): playsport.cc Cloudflare-blocks the host IP since
// 10:55 TW (host roster 186→0, safety valve refused to write). This PC's Taiwan IP still works, so the PC scrapes and
// the host stays the ONLY publisher (the old local Firebase publish is not used). Same idea as pc_scores_<lg>:
//   1) pull the host's state strictly (lastw, picks file, whitelist, this + last month archive); any failure → skip tick
//   2) expert_alarm.js decides whether this tick scrapes (identical to ops/oracle/picks.sh)
//   3) expert_picks.js → upload every file whose content changed (sha1-checked install) + lastw → host publish.sh
//   Heartbeat /opt/sbplus/.ops_state/pc_picks_<lg>: host picks.sh skips while it is < 10 min old. Touched at the end
//   of every good tick; set 60 min into the future before a long scrape so the host does not start its own run
//   meanwhile; set 11 min into the past when the scrape fails so the host may try.
// 2026-12-18 (user: 「修連線問題」): the pull is ONE connection (common.js pullFiles) instead of five, and the upload of
//   changed files + lastw + heartbeat is ONE connection (pushFiles: nothing is installed unless every sha1 matches);
//   ssh's own failures are retried. Host address: runner.local.json (not in git). Old version: picks.js.bak-20261218b.
// Old version (local Firebase publish): picks.js.bak-20261215.
'use strict';
const fs = require('fs');
const path = require('path');
const { APP, logger, runNode, ssh: hostSsh, pullFiles, pushFiles, sha1, errText } = require('./common');

const lg = process.argv[2];
if (!['nhl', 'nba'].includes(lg)) { console.error('need league nhl|nba'); process.exit(2); }
const log = logger('picks_' + lg);
const R = '/opt/sbplus';
const ST = path.join(APP, '.ops_state');
fs.mkdirSync(ST, { recursive: true });

function ssh(cmd, input, timeoutMs = 120e3) {
  return hostSsh(cmd, { input, timeoutMs, log });
}

// Write a pulled file locally (temp + rename) and return its sha1; no data (host has no such file) → remove the local
// copy too, so a stale local file is never uploaded, and return null.
function install(data, local) {
  if (!data) { fs.rmSync(local, { force: true }); return null; }
  fs.mkdirSync(path.dirname(local), { recursive: true });
  fs.writeFileSync(local + '.pull.tmp', data);
  fs.renameSync(local + '.pull.tmp', local);
  return sha1(data);
}

function heartbeat(when) {   // when: '' = now, else a `touch -d` expression such as '+60 minutes'
  const r = ssh(`mkdir -p ${R}/.ops_state && touch ${when ? `-d '${when}' ` : ''}${R}/.ops_state/pc_picks_${lg}`);
  if (r.status !== 0) log(`heartbeat FAILED ${errText(r)}`);
}

function twMonth(offset) {
  const d = new Date(Date.now() + 8 * 3600e3);
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + offset);
  return d.toISOString().slice(0, 7);
}

(async () => {
  // 1) host state → local (one connection; the two archives and lastw may not exist yet)
  const files = [
    { rel: `data/expert_picks_${lg}.json` },
    { rel: 'data/expert_whitelist.json' },
    { rel: `data/expert_archive/${twMonth(0)}-${lg}.json`, optional: true },
    { rel: `data/expert_archive/${twMonth(-1)}-${lg}.json`, optional: true },
  ];
  const lastRel = `.ops_state/lastw_${lg}`;
  const lastFile = path.join(ST, 'lastw_' + lg);
  try {
    const got = pullFiles(R, files.filter((f) => !f.optional).map((f) => f.rel),
      { optional: [...files.filter((f) => f.optional).map((f) => f.rel), lastRel], log });
    for (const f of files) if (got.has(f.rel)) JSON.parse(got.get(f.rel).toString('utf8'));
    for (const f of files) f.sha = install(got.get(f.rel), path.join(APP, f.rel));
    install(got.get(lastRel), lastFile);
  } catch (e) { log(`pull FAILED -> skip this tick (${e.message})`); return; }

  let last = '';
  try { last = fs.readFileSync(lastFile, 'utf8').trim(); } catch (_) {
    try { last = JSON.parse(fs.readFileSync(path.join(APP, `data/expert_picks_${lg}.json`), 'utf8')).updated || ''; } catch (_) {}
  }

  // 2) alarm
  const alarm = await runNode(() => {}, 'expert_alarm.js', 60, {}, [`--league=${lg}`, `--after=${last}`]);
  let w;
  try { w = JSON.parse(alarm.stdout.trim().split(/\r?\n/).filter(Boolean).pop()); } catch (e) {
    log(`alarm failed: ${e.message}`); return;
  }
  log(`wave=${w.label} mode=${w.mode} deep=${w.deep} sleep=${w.sleepSec}s`);
  if (w.mode === 'skip' || w.sleepSec > 290) { heartbeat(''); return; }
  heartbeat('+60 minutes');
  if (w.sleepSec > 0) await new Promise((r) => setTimeout(r, w.sleepSec * 1000));

  // 3) scrape → upload changed files (+ lastw + heartbeat, one connection) → publish on the host
  const r = await runNode(log, 'expert_picks.js', 2700, { EP_LEAGUE: lg, EP_MODE: String(w.mode), EP_DEEP: String(w.deep) });
  if (!r.ok) { log(`WARN ${lg} picks failed, next tick will retry`); heartbeat('-11 minutes'); return; }
  let valid = true, changed = 0;
  const out = [];
  for (const f of files) {
    const local = path.join(APP, f.rel);
    if (!fs.existsSync(local)) continue;
    const data = fs.readFileSync(local);
    if (sha1(data) === f.sha) continue;
    changed++;
    try { JSON.parse(data.toString('utf8')); out.push({ rel: f.rel, data }); } catch (e) {
      log(`skip upload ${f.rel} (local file invalid JSON)`); valid = false;
    }
  }
  fs.writeFileSync(lastFile, new Date().toISOString().replace(/\.\d+Z$/, 'Z') + '\n');
  if (!valid) {   // as before: upload what is good, but no lastw/heartbeat, so the next tick tries again
    if (out.length) pushFiles(R, out, { log });
    log('WARN some uploads failed; lastw not sent, next tick retries');
    return;
  }
  out.push({ rel: lastRel, data: fs.readFileSync(lastFile) });
  if (!pushFiles(R, out, { after: `mkdir -p ${R}/.ops_state && touch ${R}/.ops_state/pc_picks_${lg}`, log })) {
    log('WARN some uploads failed; lastw not sent, next tick retries');
    return;
  }
  if (changed) {
    const p = ssh(`bash ${R}/ops/oracle/publish.sh`, undefined, 700e3);
    log(`host publish: ${String(p.stdout || '').trim().split('\n').pop() || errText(p)}`);
  }
})();
