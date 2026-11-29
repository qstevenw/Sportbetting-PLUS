#!/usr/bin/env node
// 2026-11-29：分析師頁（analysts.html）把推薦存在新 GitHub 倉庫 qstevenw/Sportbetting-PLUS 的 state/analyst_picks.json
// （舊帳號停權後，頁面原本的上傳一直失敗，11/22 起主機收不到推薦 → 「今天押什麼」系統戰績停擺）。
// round.sh 每輪在 analyst_settle.js 之前跑這支：拉下 GitHub 那份，和主機這份合併（同一張票取 updatedAt 較新者；
// 刪除是 deleted 標記，合併不會把刪掉的票救回來），內容有變才寫檔（暫存檔＋改名）。GitHub 讀不到就保留主機這份、照常結算。
// 公開倉庫不帶權杖也能讀（每小時 60 次上限，這裡每 5 分鐘 1 次）。
'use strict';
const fs = require('fs');
const path = require('path');

const APP = process.env.SBPLUS_APP || path.resolve(__dirname, '../..');
const Core = require(path.join(APP, 'analyst-core.js'));
const REPO = process.env.PICKS_REPO || 'qstevenw/Sportbetting-PLUS';
const REL = 'state/analyst_picks.json';
const FILE = path.join(APP, REL);

const ANALYSTS = (Core.ANALYSTS || []).concat(Core.WATCH || []);
const order = (p) => [p.date, p.league, p.time || '', p.officialId, ANALYSTS.indexOf(p.analyst), p.layer].join('|');
const canon = (p) => JSON.stringify(Object.keys(p).sort().reduce((o, k) => { o[k] = p[k]; return o; }, {}));
const sameSet = (a, b) => a.length === b.length && JSON.stringify(a.map(canon).sort()) === JSON.stringify(b.map(canon).sort());

function serialize(list) {
  const sorted = list.slice().sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  return `{"version":1,"updatedAt":"${new Date().toISOString()}","picks":[\n${sorted.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`;
}

async function fetchRemote() {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${REL}?ref=main`, {
    headers: { Accept: 'application/vnd.github.raw', 'User-Agent': 'sbplus-host', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(30e3),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const doc = JSON.parse(await r.text());
  if (!doc || !Array.isArray(doc.picks)) throw new Error('格式不對（沒有 picks 陣列）');
  return doc.picks;
}

async function main() {
  let local = [];
  try { local = JSON.parse(fs.readFileSync(FILE, 'utf8')).picks || []; } catch (e) { console.log(`WARN 主機推薦檔讀不到（${e.message}），只用 GitHub 那份`); }
  let remote;
  try { remote = await fetchRemote(); } catch (e) { console.log(`WARN 從 GitHub 拉推薦失敗（${e.message}），沿用主機這份`); return; }
  const merged = Core.mergePicks(local, remote);
  if (sameSet(merged, local)) { console.log(`INFO 推薦沒變（${local.length} 筆）`); return; }
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(`${FILE}.tmp`, serialize(merged), 'utf8');
  fs.renameSync(`${FILE}.tmp`, FILE);
  console.log(`OK 推薦更新：主機 ${local.length}、GitHub ${remote.length} → 合併 ${merged.length} 筆`);
}

if (require.main === module) main().catch((e) => { console.log(`WARN 拉推薦出錯：${e && e.message}`); });
module.exports = { serialize, sameSet };
