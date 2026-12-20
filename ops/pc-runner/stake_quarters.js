// 2026-12-20: collect Stake NBA quarter totals before tip-off (user: 「抓開賽前的第四節盤口就好，不要高頻率抓」).
// Task SBP-Local-Stake-Quarters runs this every 15 min: one pass over games that have not started, results for games
// that finished, then send the changed day files to the host (data/archive, covered by its daily backup).
// 2026-12-21 (user: when this PC is offline GitHub must take over, as every other Stake job in this project does):
//   · files are MERGED on the host (ops/oracle/merge_quarters.js, under flock), never overwritten, because GitHub's
//     fallback-stake.yml also sends its rows there while this PC is away; the merged result comes back and is saved here.
//   · after a successful pass the same connection touches /opt/sbplus/.ops_state/pc_quarters. The host's
//     fallback_dispatch.sh asks GitHub to collect quarter lines when that file is older than 25 min.
'use strict';
const fs = require('fs');
const path = require('path');
const { APP, LOGDIR, logger, ssh, sha1, errText } = require('./common');
const { DIR, collectOnce } = require(path.join(APP, 'nba_stake_quarters.js'));

const log = logger('stake_quarters');
const STATE = path.join(LOGDIR, 'stake_quarters_uploaded.json');
const MERGE = 'flock -w 60 /tmp/sbplus-quarters.lock node /opt/sbplus/ops/oracle/merge_quarters.js';
const HEARTBEAT = 'mkdir -p /opt/sbplus/.ops_state && touch /opt/sbplus/.ops_state/pc_quarters';

function sendChanged(passOk) {
  let done = {};
  try { done = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (_) {}
  const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)) : [];
  const list = files.map((f) => ({ day: f.slice(0, 10), rel: `nba_stake_quarters/${f}`, data: fs.readFileSync(path.join(DIR, f)) }))
    .filter((x) => done[x.rel] !== sha1(x.data));
  if (!list.length && !passOk) return;
  const bundle = Object.fromEntries(list.map((x) => [x.day, JSON.parse(x.data.toString('utf8'))]));
  const r = ssh(`${MERGE}${passOk ? ` && ${HEARTBEAT}` : ''}`, { input: JSON.stringify(bundle), timeoutMs: 120e3, log });
  if (r.status !== 0) { log(`merge FAILED ${list.map((x) => x.day).join(', ') || '(none)'}: ${errText(r) || 'ssh exit ' + r.status}`); return; }
  const merged = JSON.parse(r.stdout.toString('utf8') || '{}');
  for (const [day, doc] of Object.entries(merged)) {
    const file = path.join(DIR, `${day}.json`), text = `${JSON.stringify(doc)}\n`;
    fs.writeFileSync(`${file}.tmp`, text); fs.renameSync(`${file}.tmp`, file);
    done[`nba_stake_quarters/${day}.json`] = sha1(Buffer.from(text));
  }
  fs.writeFileSync(STATE, JSON.stringify(done));
  log(`${list.length ? 'merged on host ' + list.map((x) => x.day).join(', ') : 'nothing new'}${passOk ? '; heartbeat ok' : '; pass failed, heartbeat NOT sent'}`);
}

(async () => {
  let ok = false;
  try {
    const s = await collectOnce();
    ok = true;
    log(`games ${s.games} new rows ${s.rows} unmatched ${s.unmatched}${s.failed.length ? ' FAILED ' + s.failed.join(' ; ') : ''}`);
  } catch (e) { log(`pass failed: ${e.message}`); process.exitCode = 1; }
  sendChanged(ok);
})();
