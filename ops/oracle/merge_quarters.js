#!/usr/bin/env node
'use strict';
/* Stake 單節大小盤日檔合併寫入主機（2026-12-21，使用者：電腦斷線要改由 GitHub 雲端抓）
   電腦（SBP-Local-Stake-Quarters，每 15 分）與 GitHub 備援（fallback-stake.yml）各自接著不同時間點的檔案抓，
   直接覆蓋會蓋掉對方的盤口紀錄 → 兩邊都送來這裡，用 nba_stake_quarters.js 的 mergeDay 合併（只增不減）。
   stdin：{ "YYYY-MM-DD": 日檔, ... }；stdout：合併後同樣格式（電腦拿回去存本機）。
   呼叫端要包 flock /tmp/sbplus-quarters.lock，免得兩邊同時寫。 */
const fs = require('fs');
const path = require('path');
const APP = process.env.SBPLUS_APP || '/opt/sbplus';
const { DIR, mergeDay } = require(path.join(APP, 'nba_stake_quarters.js'));

const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('需要 {日期: 日檔}');
for (const [day, doc] of Object.entries(input)) {
  if (!/^20\d\d-[01]\d-[0-3]\d$/.test(day)) throw new Error(`日期格式不對：${day}`);
  if (!doc || typeof doc !== 'object' || !doc.entries || typeof doc.entries !== 'object') throw new Error(`${day} 不是單節盤日檔`);
}
fs.mkdirSync(DIR, { recursive: true });
const out = {};
for (const [day, doc] of Object.entries(input)) {
  const file = path.join(DIR, `${day}.json`);
  let old = null;
  try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const merged = mergeDay(old, doc);
  const text = `${JSON.stringify(merged)}\n`;
  if (!old || text !== `${JSON.stringify(old)}\n`) { fs.writeFileSync(`${file}.tmp`, text); fs.renameSync(`${file}.tmp`, file); }
  out[day] = merged;
}
process.stdout.write(JSON.stringify(out));
