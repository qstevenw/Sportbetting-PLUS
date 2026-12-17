// nhl_final_check.js — 冰球「點球／延長結束卻一直顯示進行中」的修正（2026-12-17）
//
// 問題：玩運彩即時比分頁遇到點球大戰（有時延長賽）結束的場，會停在「第5節 3:3」，
// 沒有「比賽結束」字樣；賽果頁又常晚好幾小時才補上 → nhl_scraper 一直判成 inprogress，
// 冰球頁與分析師頁都不會自動結算（例：12/17 鯊魚@騎士，官方 4:3 點球完賽）。
//
// 做法：
//   1. finalizeFromNhlApi：只看「已開賽 ≥ 2 小時、3 天內、玩運彩仍不是完賽／延賽」的場，
//      到 NHL 官方 api-web.nhle.com 對同一組客主隊（開賽時間差 ≤ 4 小時），
//      官方 FINAL／OFF 才改成完賽，比分用官方的（含延長、點球勝方 +1 ＝ 台彩冰球規則）。
//   2. keepFinished：上一份檔案已是完賽、這次玩運彩又回報進行中／未開賽 → 保留完賽，
//      避免下一輪又被玩運彩洗回「進行中」（主機備用比分補好的場也一樣受保護）。
'use strict';
const { TEAM_ZH } = require('./nhl_bet365_core.js');

const startMs = (g) => Date.parse(`${g.date}T${String(g.time || '00:00').padStart(5, '0')}:00+08:00`);
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const DECIDED = { REG: 'REG', OT: 'OT', SO: 'SO' };

async function defaultFetchJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const zhOf = (team) => {
  const name = team && team.name && team.name.default;
  return name ? TEAM_ZH[name] || null : null;
};

function needsCheck(g, now, minAgeMs) {
  if (!g || g.status === 'finished' || g.status === 'postponed') return false;
  const t = startMs(g);
  return Number.isFinite(t) && now - t >= minAgeMs && now - t <= 3 * 86400e3;
}

async function finalizeFromNhlApi(games, { now = Date.now(), fetchJson = defaultFetchJson, minAgeMs = 2 * 3600e3, log = () => {} } = {}) {
  const targets = (games || []).filter((g) => needsCheck(g, now, minAgeMs));
  if (!targets.length) return 0;
  const cache = new Map();
  const day = async (date) => {
    if (!cache.has(date)) {
      cache.set(date, fetchJson(`https://api-web.nhle.com/v1/score/${date}`)
        .then((d) => (d && Array.isArray(d.games) ? d.games : []))
        .catch((e) => { log(`NHL 官方 ${date} 讀取失敗：${e.message}`); return []; }));
    }
    return cache.get(date);
  };
  let fixed = 0;
  for (const g of targets) {
    const t = startMs(g);
    const dates = [...new Set([ymd(t - 10 * 3600e3), ymd(t)])];   // 台灣早上開打＝美國前一天
    const pool = (await Promise.all(dates.map(day))).flat();
    const hit = pool.find((x) => zhOf(x.awayTeam) === g.away && zhOf(x.homeTeam) === g.home
      && Math.abs(Date.parse(x.startTimeUTC) - t) <= 4 * 3600e3);
    if (!hit || !['FINAL', 'OFF'].includes(hit.gameState)) continue;
    const a = Number(hit.awayTeam.score); const h = Number(hit.homeTeam.score);
    if (!Number.isFinite(a) || !Number.isFinite(h) || a === h) continue;   // 冰球終場不會平手；平手代表資料不完整，不動
    const type = hit.gameOutcome && hit.gameOutcome.lastPeriodType;
    Object.assign(g, { status: 'finished', period: '', awayScore: a, homeScore: h, decidedBy: DECIDED[type] || null, scoreSrc: 'nhl-api' });
    log(`NHL 官方補完賽：${g.officialId} ${a}:${h}${type && type !== 'REG' ? `（${type}）` : ''}`);
    fixed++;
  }
  return fixed;
}

function keepFinished(fresh, previous) {
  const done = new Map();
  for (const g of Array.isArray(previous) ? previous : []) {
    if (g && g.officialId && g.status === 'finished' && g.awayScore != null && g.homeScore != null) done.set(g.officialId, g);
  }
  let kept = 0;
  for (const g of Array.isArray(fresh) ? fresh : []) {
    const old = g && done.get(g.officialId);
    if (!old || g.status === 'finished' || g.status === 'postponed') continue;
    Object.assign(g, { status: 'finished', period: '', awayScore: old.awayScore, homeScore: old.homeScore,
      decidedBy: old.decidedBy || null, ...(old.scoreSrc ? { scoreSrc: old.scoreSrc } : {}) });
    kept++;
  }
  return kept;
}

module.exports = { finalizeFromNhlApi, keepFinished, needsCheck };
